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

// Its own time limit, a little over the core's: it ends itself even if the core was killed (see child-guard.js).
require('./child-guard').endSelfAfter(Number(process.argv[4]) || 65000);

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

/**
 * The text of one page. Text clearly smaller than the item before it on the same line, and raised, gets a ^
 * before the run (10^5, 10^-5), and lowered a _ (x_i): without a mark an agent would read 105 and xi. One mark per
 * run, not one per item. Only this simple
 * case; other layouts stay as pdfjs gives them.
 * @param {any[]} items
 */
function pageText(items) {
  let text = '';
  /** @type {{ size: number, y: number } | null} */
  let ref = null; // the last item on the base line
  let level = 0; // 1 raised, -1 lowered, 0 on the base line
  for (const it of items) {
    const str = it.str || '';
    if (str.trim()) {
      const size = Math.hypot(it.transform?.[2] || 0, it.transform?.[3] || 0) || it.height || 0;
      const y = it.transform?.[5] || 0;
      let now = 0;
      if (ref && size > 0 && size < ref.size * 0.85) {
        if (y - ref.y > ref.size * 0.15) now = 1;
        else if (ref.y - y > ref.size * 0.1) now = -1;
      }
      // one mark where the level changes; back on the base line a letter or digit that follows directly gets a space
      if (now !== level) {
        if (now !== 0) text += now > 0 ? '^' : '_';
        else if (/^[\p{L}\p{N}]/u.test(str) && text && !/\s$/.test(text)) text += ' ';
      }
      level = now;
      if (now === 0) ref = { size, y };
    }
    text += str + (it.hasEOL ? '\n' : '');
    if (it.hasEOL) { ref = null; level = 0; }
  }
  return text;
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
    let text = pageText(content.items);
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
