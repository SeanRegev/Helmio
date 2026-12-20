// @ts-check
'use strict';

// The core's own text of a paper: PDF and HTML to text by page, and (from quote.js) the quote check.
// No network, no core. Papers are untrusted: a PDF is read in a child process that can be killed,
// HTML in one linear pass.

const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { findQuote } = require('./quote');

const PART_MAX = 6000;
const HTML_MAX = 5e6;
const PDF_MAX_INPUT = 40 * 1024 * 1024;
const PDF_TIMEOUT_MS = 60000;
const PDF_MAX_PAGES = 500;
const PDF_MAX_CHARS = 5e6;
const PDF_MAX_OUTPUT = 64 * 1024 * 1024;
const PDF_PARALLEL = 2;
const PDF_CHILD = path.join(__dirname, 'pdf-child.js');

/** @type {Set<import('node:child_process').ChildProcess>} */
const live = new Set();
let waiting = /** @type {(() => void)[]} */ ([]);
let running = 0;
let exitHooked = false;

/** One PDF at a time per slot: at most PDF_PARALLEL run, the rest wait. @returns {Promise<() => void>} */
function takeSlot() {
  return new Promise((resolve) => {
    const go = () => { running++; resolve(() => { running--; waiting.shift()?.(); }); };
    if (running < PDF_PARALLEL) go(); else waiting.push(go);
  });
}

/**
 * Like pdfToPages, with the limits and the child script as options (for tests).
 * The PDF is read by a child process (this program's own Node, with ELECTRON_RUN_AS_NODE), with a memory
 * limit, only the environment it needs, and killed on timeout or when its output passes the limit.
 * Every failure gives []. No child stays alive, also when this process ends.
 * @param {Buffer | Uint8Array} buffer
 * @param {{ timeoutMs?: number, script?: string, maxPages?: number, maxChars?: number, maxOutput?: number }} [opts]
 * @returns {Promise<string[]>}
 */
async function pdfToPagesWith(buffer, opts = {}) {
  if (!buffer || !buffer.length || buffer.length > PDF_MAX_INPUT) return [];
  const release = await takeSlot();
  try {
    return await new Promise((resolve) => {
      /** @type {Buffer[]} */
      const chunks = [];
      let size = 0;
      let child = /** @type {import('node:child_process').ChildProcess | null} */ (null);
      let timer = /** @type {any} */ (null);
      let failed = false;
      const kill = () => { failed = true; try { child?.kill('SIGKILL'); } catch { /* already gone */ } };
      try {
        const env = /** @type {NodeJS.ProcessEnv} */ ({ ELECTRON_RUN_AS_NODE: '1' });
        for (const k of ['SystemRoot', 'windir', 'TEMP', 'TMP', 'TMPDIR']) if (process.env[k]) env[k] = process.env[k];
        child = spawn(process.execPath, ['--max-old-space-size=512', opts.script || PDF_CHILD, String(opts.maxPages ?? PDF_MAX_PAGES), String(opts.maxChars ?? PDF_MAX_CHARS), String((opts.timeoutMs ?? PDF_TIMEOUT_MS) + 3000)], {
          env, cwd: os.tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
        });
      } catch {
        resolve([]);
        return;
      }
      live.add(child);
      if (!exitHooked) {
        exitHooked = true;
        process.on('exit', () => { for (const c of live) { try { c.kill('SIGKILL'); } catch { /* gone */ } } });
      }
      const limit = opts.maxOutput ?? PDF_MAX_OUTPUT;
      child.stdout?.on('data', (c) => {
        size += c.length;
        if (size > limit) { kill(); return; }
        chunks.push(c);
      });
      child.stdin?.on('error', () => {}); // the child may be gone before it has read everything
      child.on('error', () => { failed = true; });
      timer = setTimeout(kill, opts.timeoutMs ?? PDF_TIMEOUT_MS);
      // Resolve only when the child is gone: none stays alive after the call.
      child.on('close', () => {
        clearTimeout(timer);
        live.delete(/** @type {any} */ (child));
        if (failed) { resolve([]); return; }
        try {
          const pages = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          resolve(Array.isArray(pages) && pages.every((p) => typeof p === 'string') ? pages : []);
        } catch { resolve([]); }
      });
      child.stdin?.end(Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength));
    });
  } catch {
    return [];
  } finally {
    release();
  }
}

/**
 * Text of a PDF, one string per page (at most 500 pages and 5 million characters). A damaged or
 * hostile file gives [] and never throws. Script evaluation in the PDF is switched off.
 * @param {Buffer | Uint8Array} buffer
 * @returns {Promise<string[]>}
 */
function pdfToPages(buffer) {
  return pdfToPagesWith(buffer);
}

const NAMED = Object.assign(Object.create(null), {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  le: '\u2264', ge: '\u2265', ne: '\u2260', minus: '\u2212', plusmn: '\u00b1', times: '\u00d7',
  ndash: '\u2013', mdash: '\u2014', hellip: '\u2026', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
});

/** @param {string} s */
function decodeEntities(s) {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-f]{1,8}|#\d{1,8}|[a-z]{1,32});/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 1 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const BLOCK = new Set(['p', 'div', 'br', 'li', 'ul', 'ol', 'tr', 'table', 'section', 'article', 'figure', 'figcaption', 'blockquote', 'pre', 'hr', 'dd', 'dt', 'dl']);
// Tags inside a line of text: they add nothing, so un<b>able</b> is unable. Every other tag gives a space.
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'big', 'cite', 'code', 'data', 'del', 'dfn', 'em', 'font', 'i', 'ins', 'kbd', 'mark', 'nobr', 'q', 's', 'samp', 'small', 'span', 'strike', 'strong', 'time', 'tt', 'u', 'var', 'wbr']);
const SKIP = new Set(['head', 'script', 'style', 'noscript', 'template', 'annotation', 'annotation-xml']);
// MathML: what to put before the child with that number of these tags.
const MATH_MARK = { msup: ['', '^'], mover: ['', '^'], msub: ['', '_'], munder: ['', '_'], msubsup: ['', '_', '^'], mfrac: ['', '/'] };

/**
 * Text of an HTML page. HTML has no pages: it is split at headings into parts of at most 6,000
 * characters. Scripts, styles and comments are dropped. One pass over at most 5 million characters.
 * @param {string} html
 * @returns {string[]}
 */
function htmlToPages(html) {
  if (typeof html !== 'string') return [];
  if (html.length > HTML_MAX) return []; // never turn a partial number into a complete one
  const src = html;
  let lower = src.toLowerCase();
  if (lower.length !== src.length) lower = src.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32)); // same length
  const BREAK = '\u0001';
  const n = src.length;
  /** @type {string[]} */
  const pieces = [];
  /** @type {{ name: string, kids: number }[]} */
  const math = []; // the open MathML elements
  let afterScript = false;
  let glue = false; // right after a ^ _ / of a formula: no white space from tags
  /** @param {string} p */
  const add = (p) => {
    if (!p) return;
    if (afterScript) {
      if (/^[\p{L}\p{N}&]/u.test(p)) pieces.push(' ');
      afterScript = false;
    }
    if (glue) {
      if (/^[ \t\n\r]*$/.test(p)) return;
      p = p.replace(/^[ \t\n\r]+/, '');
      glue = false;
    }
    pieces.push(p);
  };
  /** @param {string} m */
  const addMark = (m) => {
    while (pieces.length && /^[ \t\n\r]*$/.test(pieces[pieces.length - 1])) pieces.pop();
    if (pieces.length) pieces[pieces.length - 1] = pieces[pieces.length - 1].trimEnd();
    afterScript = false;
    pieces.push(m);
    glue = true;
  };
  let gt = -2; // the next '>' at or after the scan position, searched for at most once per position
  let i = 0;
  let textFrom = 0;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt === -1) break;
    const c1 = lower.charCodeAt(lt + 1);
    if (!((c1 >= 97 && c1 <= 122) || c1 === 47 || c1 === 33 || c1 === 63)) { i = lt + 1; continue; } // a lone "<" is text
    i = lt;
    if (lower.startsWith('<!--', i)) {
      add(src.slice(textFrom, lt)); // a comment adds nothing
      const end = src.indexOf('-->', i + 4);
      i = end === -1 ? n : end + 3;
      textFrom = i;
      continue;
    }
    let j = i + 1;
    const closing = src[j] === '/';
    if (closing) j++;
    const nameStart = j;
    while (j < n) { const c = lower.charCodeAt(j); if ((c >= 97 && c <= 122) || (c >= 48 && c <= 57) || c === 45) j++; else break; }
    const name = lower.slice(nameStart, j);
    const declaration = src[i + 1] === '!' || src[i + 1] === '?'; // <!doctype ...>, <?xml ...?>
    if (declaration) j = i + 2;
    else if (!name || name.charCodeAt(0) < 97) { i = lt + 1; continue; }
    add(src.slice(textFrom, lt));
    if (gt < j) { gt = src.indexOf('>', j); if (gt === -1) gt = Infinity; }
    if (gt === Infinity) { i = n; textFrom = n; break; } // an unclosed tag swallows the rest
    i = gt + 1;
    textFrom = i;
    if (!declaration && !closing && SKIP.has(name)) {
      const end = lower.indexOf(`</${name}`, i);
      if (end === -1) { i = n; textFrom = n; break; }
      i = end;
      textFrom = end; // the closing tag is read next as an ordinary tag
      add(' ');
      continue;
    }
    if (!declaration && math.length < 10000) {
      if (!closing) {
        const parent = math[math.length - 1];
        if (parent) { const m = /** @type {Record<string, string[]>} */ (MATH_MARK)[parent.name]?.[parent.kids++]; if (m) addMark(m); }
        if ((name === 'math' || parent) && src.charCodeAt(gt - 1) !== 47) math.push({ name, kids: 0 });
      } else if (math.length) {
        let d = math.length - 1;
        while (d >= 0 && math[d].name !== name && math.length - d <= 16) d--;
        if (d >= 0 && math[d].name === name) math.length = d;
      }
    }
    if (declaration) add(' ');
    else if (/^h[1-6]$/.test(name)) add(closing ? '\n' : BREAK);
    else if (name === 'sup' || name === 'sub') {
      // 10<sup>5</sup> is 10^5; a letter or digit right after the closing tag would run into it
      if (!closing) addMark(name === 'sup' ? '^' : '_');
      else afterScript = true;
    } else if (BLOCK.has(name)) add('\n');
    else if (!INLINE.has(name)) add(' '); // table cells, formula parts and the like are separate
  }
  if (textFrom < n) add(src.slice(textFrom));
  const text = decodeEntities(pieces.join(''));
  /** @type {string[]} */
  const parts = [];
  for (const section of text.split(BREAK)) {
    const clean = section.replace(/[ \t\f\v\r]+/g, ' ').replace(/ *\n[ \n]*/g, '\n').trim();
    let from = 0;
    while (clean.length - from > PART_MAX) {
      // Look for a place to cut only in the last half of this window.
      const end = from + PART_MAX;
      let cut = end;
      for (let k = end; k > from + PART_MAX / 2; k--) { if (clean[k] === '\n') { cut = k; break; } }
      if (cut === end) for (let k = end; k > from + PART_MAX / 2; k--) { if (clean[k] === ' ') { cut = k; break; } }
      const part = clean.slice(from, cut).trim();
      if (part) parts.push(part);
      from = cut;
    }
    const rest = clean.slice(from).trim();
    if (rest) parts.push(rest);
  }
  return parts;
}

module.exports = { htmlToPages, pdfToPages, pdfToPagesWith, findQuote };
