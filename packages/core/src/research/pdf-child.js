// @ts-check
'use strict';

// Reads the text of a PDF in a child process of its own, so that a hostile file can only cost this process.
// Takes the PDF on stdin, and maxPages and maxChars as arguments. Writes a JSON array of page texts to
// stdout, nothing else. Any failure writes [] (or nothing: the core takes that as a failure too).
//
// The memory limit (--max-old-space-size, set by the core) does not cover ArrayBuffers, where pdfjs keeps
// images and fonts, so the process also watches its own resident memory between pages and stops above 1 GB.
// What that does not catch: one single page that needs more than that on its own; the core's timeout and
// output limit, and the operating system, are what is left for that.

const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

// Nothing but the JSON may reach stdout, and pdfjs warns on the console about a missing canvas.
console.log = console.warn = console.info = () => {};
// pdfjs would load the optional native canvas package, which is not needed for text and can crash.
const load = Module._load;
Module._load = function (request, ...rest) {
  if (typeof request === 'string' && request.startsWith('@napi-rs/canvas')) throw new Error('canvas is not used for text');
  return load.call(this, request, ...rest);
};

const MAX_INPUT = 40 * 1024 * 1024;
const MAX_RSS = 1024 * 1024 * 1024;

/**
 * The character maps folder of pdfjs-dist. In the built app this file is in app.asar.unpacked while pdfjs-dist
 * stays inside app.asar, where require.resolve does not look; import() does, so walk up and try both.
 * @returns {string}
 */
function cmapDir() {
  for (let dir = __dirname, prev = ''; dir !== prev; prev = dir, dir = path.dirname(dir)) {
    for (const base of [dir, dir.replace('app.asar.unpacked', 'app.asar')]) {
      const candidate = path.join(base, 'node_modules', 'pdfjs-dist', 'cmaps');
      if (fs.existsSync(candidate)) return candidate + path.sep;
    }
  }
  return '';
}

/** @returns {Promise<Buffer>} */
function readStdin() {
  return new Promise((resolve, reject) => {
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    process.stdin.on('data', (c) => {
      size += c.length;
      if (size > MAX_INPUT) { reject(new Error('too big')); return; }
      chunks.push(c);
    });
    process.stdin.on('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.on('error', reject);
  });
}

async function run() {
  const maxPages = Number(process.argv[2]) || 500;
  const maxChars = Number(process.argv[3]) || 5e6;
  const data = await readStdin();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const cmaps = cmapDir();
  const task = pdfjs.getDocument({
    data: new Uint8Array(data),
    isEvalSupported: false, // no script evaluation
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    ...(cmaps ? { cMapUrl: cmaps, cMapPacked: true } : {}), // Chinese, Japanese and Korean text
    verbosity: 0,
  });
  const doc = await task.promise;
  /** @type {string[]} */
  const pages = [];
  let chars = 0;
  const last = Math.min(doc.numPages, maxPages);
  for (let n = 1; n <= last && chars < maxChars && process.memoryUsage().rss < MAX_RSS; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let text = content.items.map((/** @type {any} */ it) => (it.str || '') + (it.hasEOL ? '\n' : '')).join('');
    if (chars + text.length > maxChars) text = text.slice(0, maxChars - chars);
    chars += text.length;
    pages.push(text);
    page.cleanup();
  }
  return pages;
}

run().then(
  (pages) => process.stdout.write(JSON.stringify(pages), () => process.exit(0)),
  () => process.stdout.write('[]', () => process.exit(0)),
);
