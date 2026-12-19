// @ts-check
'use strict';

// The core's own text of a paper, and the check that a quote is really in it.
// Pure apart from loading pdfjs-dist: no network, no core.
// A wrong "found" is worse than a wrong "not found", so the check is strict.

const MIN_CHARS = 20;
const PART_MAX = 6000;
const PDF_TIMEOUT_MS = 60000;

// Marks kept while comparing, so removing separators cannot turn 1.5 into 15 or -3 into 3.
const DOT = '\uE000';
const COMMA = '\uE001';
const RANGE = '\uE002';
const MINUS = '\uE003';
const PERCENT = '\uE004';
const PLUS = '\uE005';
// After one of these a number goes on, so a quote cannot end right before it.
const MARKS_BEFORE_DIGIT = new Set([DOT, COMMA, RANGE]);
// Before a number these change its value, so a quote cannot start right after them.
const MARKS_BEFORE_NUMBER = new Set([DOT, COMMA, RANGE, MINUS, PLUS]);

/**
 * Text as compared: Unicode NFKC, lower case, only letters and digits of any script,
 * plus the marks above where a separator belongs to a number.
 * @param {string} text
 */
function normalize(text) {
  return String(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(\d)([.,])(?=\d)/g, (_m, d, p) => d + (p === '.' ? DOT : COMMA))
    .replace(/(\d)[-\u2010-\u2015\u2212](?=\d)/g, `$1${RANGE}`)
    .replace(/(^|[^\p{L}\p{N}])[-\u2212\u2013\u2014](?=\d)/gu, `$1${MINUS}`)
    .replace(/(^|[^\p{L}\p{N}])\+(?=\d)/gu, `$1${PLUS}`)
    .replace(/(\d)\s*%/g, `$1${PERCENT}`)
    .replace(/[^\p{L}\p{N}\uE000-\uE005]/gu, '');
}

/** @param {string | undefined} ch */
const isDigit = (ch) => ch !== undefined && /\p{Nd}/u.test(ch);

/**
 * Is `quote` in the paper's text? Words, numbers and their order must match exactly after
 * normalising. A quote over a page break counts on the page where it starts.
 * @param {string[]} pages
 * @param {string} quote
 * @returns {{ ok: boolean, page: number, why: string }}
 */
function findQuote(pages, quote) {
  if (typeof quote !== 'string' || !Array.isArray(pages)) return { ok: false, page: 0, why: 'no quote or no paper text' };
  const q = normalize(quote);
  const letters = q.replace(/[\uE000-\uE005]/g, '');
  if ([...letters].length < MIN_CHARS) return { ok: false, page: 0, why: `quote is too short to prove anything (at least ${MIN_CHARS} letters and digits)` };

  let text = '';
  /** @type {number[]} */
  const starts = [];
  for (const p of pages) {
    starts.push(text.length);
    text += normalize(typeof p === 'string' ? p : '');
  }

  const first = q[0];
  const last = q[q.length - 1];
  for (let at = text.indexOf(q); at !== -1; at = text.indexOf(q, at + 1)) {
    // A number must not be only a piece of a longer one (12 inside 125, 12.5 or -12).
    if (isDigit(first) && at > 0 && (isDigit(text[at - 1]) || MARKS_BEFORE_NUMBER.has(text[at - 1]))) continue;
    const next = text[at + q.length];
    if (isDigit(last) && next !== undefined && (isDigit(next) || MARKS_BEFORE_DIGIT.has(next) || next === PERCENT)) continue;
    let page = 1;
    for (let i = 0; i < starts.length; i++) if (starts[i] <= at) page = i + 1;
    return { ok: true, page, why: '' };
  }
  return { ok: false, page: 0, why: 'not found in the paper text' };
}

/**
 * Text of a PDF, one string per page. A damaged or hostile file gives [] and never throws.
 * Script evaluation in the PDF is switched off.
 * @param {Buffer | Uint8Array} buffer
 * @returns {Promise<string[]>}
 */
async function pdfToPages(buffer) {
  /** @type {any} */
  let task = null;
  /** @type {any} */
  let timer = null;
  try {
    if (!buffer || !buffer.length) return [];
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    task = pdfjs.getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      enableXfa: false,
      disableFontFace: true,
      useSystemFonts: false,
      verbosity: 0,
    });
    const work = (async () => {
      const doc = await task.promise;
      /** @type {string[]} */
      const out = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        out.push(content.items.map((/** @type {any} */ it) => (it.str || '') + (it.hasEOL ? '\n' : '')).join(''));
        page.cleanup();
      }
      return out;
    })();
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), PDF_TIMEOUT_MS);
      timer.unref?.();
    });
    return await Promise.race([work, limit]);
  } catch {
    return [];
  } finally {
    if (timer) clearTimeout(timer);
    try { await task?.destroy(); } catch { /* nothing to free */ }
  }
}

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** @param {string} s */
function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ' ';
    }
    return NAMED[/** @type {keyof typeof NAMED} */ (e.toLowerCase())] ?? m;
  });
}

/**
 * Text of an HTML page. HTML has no pages: it is split at headings into parts of at most 6,000 characters.
 * Scripts and styles are dropped.
 * @param {string} html
 * @returns {string[]}
 */
function htmlToPages(html) {
  if (typeof html !== 'string') return [];
  const BREAK = '\u0001';
  const text = decodeEntities(
    html
      .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
      .replace(/<(head|script|style|noscript|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
      .replace(/<h[1-6]\b[^>]*>/gi, `${BREAK}`)
      .replace(/<\/?(?:p|div|br|li|ul|ol|tr|table|section|article|figure|figcaption|blockquote|h[1-6])\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, ' '),
  );
  /** @type {string[]} */
  const parts = [];
  for (const section of text.split(BREAK)) {
    let rest = section.replace(/[ \t\f\v\r]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n').trim();
    while (rest.length > PART_MAX) {
      let cut = rest.lastIndexOf('\n', PART_MAX);
      if (cut < PART_MAX / 2) cut = rest.lastIndexOf(' ', PART_MAX);
      if (cut < PART_MAX / 2) cut = PART_MAX;
      parts.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) parts.push(rest);
  }
  return parts;
}

module.exports = { htmlToPages, pdfToPages, findQuote };
