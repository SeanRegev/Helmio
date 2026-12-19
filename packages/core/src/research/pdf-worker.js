// @ts-check
'use strict';

// Reads the text of a PDF in a worker thread, so a hostile file cannot block the core's event loop.
// Gets { data, maxPages, maxChars } and posts back an array of page texts; any failure posts [].

const { parentPort, workerData } = require('node:worker_threads');

// pdfjs would load the optional native canvas package, which crashes the process when its thread ends.
// Text needs no canvas, so it is kept out.
const Module = require('node:module');
const load = Module._load;
Module._load = function (request, ...rest) {
  if (typeof request === 'string' && request.startsWith('@napi-rs/canvas')) throw new Error('canvas is not used for text');
  return load.call(this, request, ...rest);
};

// pdfjs warns about the missing canvas on the console; nobody reads that from a worker.
console.log = console.warn = () => {};

async function run() {
  const { data, maxPages, maxChars } = workerData;
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data,
    isEvalSupported: false, // no script evaluation
    enableXfa: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  const doc = await task.promise;
  /** @type {string[]} */
  const pages = [];
  let chars = 0;
  const last = Math.min(doc.numPages, maxPages);
  for (let n = 1; n <= last && chars < maxChars; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    let text = content.items.map((/** @type {any} */ it) => (it.str || '') + (it.hasEOL ? '\n' : '')).join('');
    if (chars + text.length > maxChars) text = text.slice(0, maxChars - chars);
    chars += text.length;
    pages.push(text);
    page.cleanup();
  }
  await task.destroy();
  return pages;
}

run().then((pages) => parentPort?.postMessage(pages), () => parentPort?.postMessage([]));
