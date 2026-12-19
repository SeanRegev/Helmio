// @ts-check
'use strict';

// The core's own text of a paper, and the check that a quote is really in it.
// No network, no core. A wrong "found" is worse than a wrong "not found", so the check is strict.
// Papers are untrusted: a PDF is read in a worker thread that can be ended, HTML in one linear pass.

const path = require('node:path');
const { Worker } = require('node:worker_threads');

const MIN_CHARS = 20;
const MAX_QUOTE = 2000;
const PART_MAX = 6000;
const HTML_MAX = 5e6;
const PDF_TIMEOUT_MS = 60000;
const PDF_MAX_PAGES = 500;
const PDF_MAX_CHARS = 5e6;
const PDF_WORKER = path.join(__dirname, 'pdf-worker.js');

// Marks kept while comparing, so that removing separators cannot make different things equal.
const DOT = '\uE000';
const COMMA = '\uE001';
const RANGE = '\uE002';
const MINUS = '\uE003';
const PERCENT = '\uE004';
const PLUS = '\uE005';
const GAP = '\uE006'; // only white space between two digits: 12 5 is not 125
const LT = '\uE007';
const GT = '\uE008';
const LE = '\uE009';
const GE = '\uE00A';
const EQ = '\uE00B';
const NE = '\uE00C';
const PM = '\uE00D';
const IS_MARK = /[\uE000-\uE00D]/g;
// After one of these a number goes on, so a quote cannot end right before it.
const MARKS_BEFORE_DIGIT = new Set([DOT, COMMA, RANGE]);
// Before a number these change its value, so a quote cannot start right after them.
const MARKS_BEFORE_NUMBER = new Set([DOT, COMMA, RANGE, MINUS, PLUS]);

const WORD = /[\p{L}\p{N}\p{M}]/u;
const ALNUM = /[\p{L}\p{N}]/u;
const MARK = /\p{M}/u;
const DIGIT = /\p{Nd}/u;
const SPACE = /\s/u;
// Scripts written without spaces between words: a quote may start or end between two characters of them.
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** @param {string | undefined} ch */
const isDigit = (ch) => ch !== undefined && DIGIT.test(ch);

/**
 * Text as compared: Unicode NFKC, lower case, only letters and digits of any script, plus the marks above.
 * Also says, for every kept character, whether a word of the original starts / ends there.
 * @param {string[]} cps code points of NFKC text
 * @param {number[]} [offsets] positions in cps whose place in the output is wanted
 */
function scan(cps, offsets = []) {
  const n = cps.length;
  /** @type {string[]} */ const out = [];
  /** @type {boolean[]} */ const startOk = [];
  /** @type {boolean[]} */ const endOk = [];
  /** @type {number[]} */ const at = new Array(n + 1);
  /** @param {number} i */
  const before = (i) => { let j = i - 1; while (j >= 0 && MARK.test(cps[j])) j--; return j >= 0 ? cps[j] : undefined; };
  /** @param {number} i */
  const after = (i) => { let j = i + 1; while (j < n && MARK.test(cps[j])) j++; return j < n ? cps[j] : undefined; };
  /** @param {string} ch @param {number} i */
  const emit = (ch, i) => {
    const c = cps[i];
    const p = before(i);
    const x = after(i);
    const s = p === undefined || !WORD.test(p) || (SPACELESS.test(p) && SPACELESS.test(c));
    const e = x === undefined || !WORD.test(x) || (SPACELESS.test(x) && SPACELESS.test(c));
    for (const unit of ch) { out.push(unit); startOk.push(s); endOk.push(e); }
  };
  /** @param {number} i  last non-space character before i, if white space came between */
  const digitBeforeGap = (i) => {
    let j = i - 1;
    let space = false;
    while (j >= 0 && SPACE.test(cps[j])) { space = true; j--; }
    return space && j >= 0 && isDigit(cps[j]);
  };
  for (let i = 0; i < n; i++) {
    at[i] = out.length;
    const c = cps[i];
    const prev = cps[i - 1];
    const next = cps[i + 1];
    if (MARK.test(c)) continue;
    if (ALNUM.test(c)) {
      if (isDigit(c) && digitBeforeGap(i)) emit(GAP, i);
      emit(c.toLowerCase(), i);
      continue;
    }
    switch (c) {
      case '.': case ',':
        if (isDigit(prev) && isDigit(next)) emit(c === '.' ? DOT : COMMA, i);
        break;
      case '-': case '\u2010': case '\u2011': case '\u2012': case '\u2013': case '\u2014': case '\u2015': case '\u2212':
        if (isDigit(prev) && isDigit(next)) emit(RANGE, i);
        else if ((c === '-' || c === '\u2212' || c === '\u2013' || c === '\u2014') && isDigit(next) && (prev === undefined || !ALNUM.test(prev))) emit(MINUS, i);
        break;
      case '+':
        if (isDigit(next) && (prev === undefined || !ALNUM.test(prev))) emit(PLUS, i);
        break;
      case '%': {
        let j = i - 1;
        while (j >= 0 && SPACE.test(cps[j])) j--;
        if (j >= 0 && isDigit(cps[j])) emit(PERCENT, i);
        break;
      }
      case '<': case '>': case '!':
        if (next === '=') { emit(c === '<' ? LE : c === '>' ? GE : NE, i); i++; at[i] = out.length; }
        else if (c !== '!') emit(c === '<' ? LT : GT, i);
        break;
      case '=': emit(EQ, i); break;
      case '\u2264': emit(LE, i); break;
      case '\u2265': emit(GE, i); break;
      case '\u2260': emit(NE, i); break;
      case '\u00b1': emit(PM, i); break;
      default: break;
    }
  }
  at[n] = out.length;
  return { s: out.join(''), startOk, endOk, pageAt: offsets.map((o) => at[o]) };
}

/**
 * Is `quote` in the paper's text? Words, numbers, signs and their order must match exactly after
 * normalising, and the quote must start and end at word boundaries of the page.
 * A quote over a page break counts on the page where it starts.
 * @param {string[]} pages
 * @param {string} quote
 * @returns {{ ok: boolean, page: number, why: string }}
 */
function findQuote(pages, quote) {
  if (typeof quote !== 'string' || !Array.isArray(pages)) return { ok: false, page: 0, why: 'no quote or no paper text' };
  if (quote.length > MAX_QUOTE) return { ok: false, page: 0, why: `quote is too long (at most ${MAX_QUOTE} characters)` };
  const q = scan(Array.from(quote.normalize('NFKC'))).s;
  if ([...q.replace(IS_MARK, '')].length < MIN_CHARS) return { ok: false, page: 0, why: `quote is too short to prove anything (at least ${MIN_CHARS} letters and digits)` };

  const texts = pages.map((p) => (typeof p === 'string' ? p : '').normalize('NFKC'));
  /** @type {string[]} */
  const cps = [];
  /** @type {number[]} */
  const offsets = [];
  texts.forEach((t, i) => {
    offsets.push(cps.length);
    for (const ch of t) cps.push(ch);
    if (i < texts.length - 1) cps.push('\n');
  });
  const { s: text, startOk, endOk, pageAt } = scan(cps, offsets);

  const first = q[0];
  const last = q[q.length - 1];
  for (let at = text.indexOf(q); at !== -1; at = text.indexOf(q, at + 1)) {
    if (!startOk[at] || !endOk[at + q.length - 1]) continue;
    // A number must not be only a piece of a longer one (12 inside 125, 12.5 or -12).
    if (isDigit(first) && at > 0 && (isDigit(text[at - 1]) || MARKS_BEFORE_NUMBER.has(text[at - 1]))) continue;
    const next = text[at + q.length];
    if (isDigit(last) && next !== undefined && (isDigit(next) || MARKS_BEFORE_DIGIT.has(next) || next === PERCENT)) continue;
    let page = 1;
    for (let i = 0; i < pageAt.length; i++) if (pageAt[i] <= at) page = i + 1;
    return { ok: true, page, why: '' };
  }
  return { ok: false, page: 0, why: 'not found in the paper text' };
}

/**
 * Like pdfToPages, with the limits as options (for tests).
 * The PDF is read in a worker thread, so a file that blocks or eats memory costs the core nothing:
 * the worker is ended on timeout, and every failure gives [].
 * @param {Buffer | Uint8Array} buffer
 * @param {{ timeoutMs?: number, workerFile?: string, maxPages?: number, maxChars?: number }} [opts]
 * @returns {Promise<string[]>}
 */
function pdfToPagesWith(buffer, opts = {}) {
  return new Promise((resolve) => {
    /** @type {Worker | null} */
    let worker = null;
    /** @type {any} */
    let timer = null;
    let done = false;
    /** @param {string[]} pages */
    const finish = (pages) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      // Answer only when the worker is really gone: none stays alive after the call.
      if (worker) worker.terminate().then(() => resolve(pages), () => resolve(pages));
      else resolve(pages);
    };
    try {
      if (!buffer || !buffer.length) return finish([]);
      worker = new Worker(opts.workerFile || PDF_WORKER, {
        workerData: { data: new Uint8Array(buffer), maxPages: opts.maxPages ?? PDF_MAX_PAGES, maxChars: opts.maxChars ?? PDF_MAX_CHARS },
        resourceLimits: { maxOldGenerationSizeMb: 512 },
      });
      worker.unref(); // never keeps the core alive; it dies with the process
      // A worker that is done ends by itself (ending a busy one is only for timeouts and errors).
      let result = /** @type {string[]} */ ([]);
      worker.on('message', (m) => { if (Array.isArray(m) && m.every((p) => typeof p === 'string')) result = m; });
      worker.on('error', () => finish([]));
      worker.on('exit', () => finish(result));
      timer = setTimeout(() => finish([]), opts.timeoutMs ?? PDF_TIMEOUT_MS);
    } catch {
      finish([]);
    }
  });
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

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** @param {string} s */
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]{1,8}|#\d{1,8}|[a-z]{1,32});/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 1 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    return NAMED[/** @type {keyof typeof NAMED} */ (e.toLowerCase())] ?? m;
  });
}

const BLOCK = new Set(['p', 'div', 'br', 'li', 'ul', 'ol', 'tr', 'table', 'section', 'article', 'figure', 'figcaption', 'blockquote']);
const SKIP = new Set(['head', 'script', 'style', 'noscript', 'template']);

/**
 * Text of an HTML page. HTML has no pages: it is split at headings into parts of at most 6,000
 * characters. Scripts, styles and comments are dropped. One pass over at most 5 million characters.
 * @param {string} html
 * @returns {string[]}
 */
function htmlToPages(html) {
  if (typeof html !== 'string') return [];
  const src = html.length > HTML_MAX ? html.slice(0, HTML_MAX) : html;
  const lower = src.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32)); // same length
  const BREAK = '\u0001';
  const n = src.length;
  /** @type {string[]} */
  const pieces = [];
  let gt = -2; // the next '>' at or after the scan position, found at most once per position
  let i = 0;
  let textFrom = 0;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt === -1) break;
    const c1 = lower.charCodeAt(lt + 1);
    if (!((c1 >= 97 && c1 <= 122) || c1 === 47 || c1 === 33 || c1 === 63)) { i = lt + 1; continue; } // a lone "<" is text
    i = lt;
    if (lower.startsWith('<!--', i)) {
      pieces.push(src.slice(textFrom, lt), ' ');
      const end = src.indexOf('-->', i + 4);
      i = end === -1 ? n : end + 3;
      textFrom = i;
      continue;
    }
    let j = i + 1;
    const closing = src[j] === '/';
    if (closing) j++;
    const nameStart = j;
    while (j < n && /[a-z0-9]/.test(lower[j])) j++;
    const name = lower.slice(nameStart, j);
    const declaration = src[i + 1] === '!' || src[i + 1] === '?'; // <!doctype ...>, <?xml ...?>
    if (declaration) j = i + 2;
    else if (!name || !/[a-z]/.test(name[0])) { i = lt + 1; continue; } // a lone "<" is text
    pieces.push(src.slice(textFrom, lt));
    if (gt < j) { gt = src.indexOf('>', j); if (gt === -1) gt = Infinity; }
    if (gt === Infinity) { i = n; textFrom = n; break; } // an unclosed tag swallows the rest
    i = gt + 1;
    textFrom = i;
    if (!declaration && !closing && SKIP.has(name)) {
      const end = lower.indexOf(`</${name}`, i);
      if (end === -1) { i = n; textFrom = n; break; }
      i = end;
      textFrom = end; // the closing tag is read next as an ordinary tag
      pieces.push(' ');
      continue;
    }
    if (declaration) pieces.push(' ');
    else if (/^h[1-6]$/.test(name)) pieces.push(closing ? '\n' : BREAK);
    else pieces.push(BLOCK.has(name) ? '\n' : ' ');
  }
  if (textFrom < n) pieces.push(src.slice(textFrom));
  const text = decodeEntities(pieces.join(''));
  /** @type {string[]} */
  const parts = [];
  for (const section of text.split(BREAK)) {
    const clean = section.replace(/[ \t\f\v\r]+/g, ' ').replace(/ *\n[ \n]*/g, '\n').trim();
    let from = 0;
    while (clean.length - from > PART_MAX) {
      let cut = clean.lastIndexOf('\n', from + PART_MAX);
      if (cut < from + PART_MAX / 2) cut = clean.lastIndexOf(' ', from + PART_MAX);
      if (cut < from + PART_MAX / 2) cut = from + PART_MAX;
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
