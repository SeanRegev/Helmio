// @ts-check
'use strict';

// The quote check: is this quote really in the paper's text?
// A wrong "found" is worse than a wrong "not found", so everything is kept and compared, except a short
// list of harmless differences. When in doubt, refuse: the agent can copy the quote again.
//
// Ignored: case, ligatures and full-width forms (NFKC); which white space and how much (a line or page
// break is a space); a hyphen between two letters, also with a line break after it (low-\nrank = low-rank
// = lowrank); soft hyphens and zero-width characters; the shape of quotation marks, apostrophes and
// dashes; full stops, commas, semicolons, colons and quotation marks where no digit, sign or symbol is
// next to them (also not across white space).
// Kept: every other character. `<=` `>=` `!=` equal the single signs; superscripts and subscripts are
// marked, so 10^5, 10⁵ and 105 are three things.
// A match must start and end at a word boundary of the original, not right after or before a hyphen
// inside a word, and not inside a number (its sign, currency, point, space-grouped part or percent sign).

const MIN_CHARS = 20;
const MAX_QUOTE = 2000;
const MAX_TEXT = 5e6;
const CACHE_SIZE = 4;

const SUP = '\uE010';
const SUB = '\uE011';

const IGN = 0; // control, format and private characters: dropped, transparent
const SPACE = 1;
const LETTER = 2;
const MARK = 3;
const DIGIT = 4;
const DROP = 5; // . , ; : and quotation marks: dropped unless a digit, sign or symbol is next to them
const DASH = 6;
const OTHER = 7; // kept as it is

const START = 1; // a word of the original may start here
const END = 2; // a word of the original may end here

/** Characters of the DROP kind, and the one form each is compared as. */
const DROP_AS = new Map();
for (const [chars, as] of /** @type {[string, string][]} */ ([
  ['.\u3002', '.'], [',\u3001\u060c', ','], [';\u061b', ';'], [':', ':'],
  ["'\u2018\u2019\u201a\u201b`", "'"], ['"\u201c\u201d\u201e\u201f\u00ab\u00bb\u2039\u203a', '"'],
])) for (const ch of chars) DROP_AS.set(/** @type {number} */ (ch.codePointAt(0)), as);
const DASHES = new Set([0x2d, 0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0xfe58, 0xfe63, 0xff0d, 0x5be]);

const asciiKind = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  asciiKind[c] = c < 32 || c === 127 ? IGN : OTHER;
  if (c >= 65 && c <= 90) asciiKind[c] = LETTER;
  if (c >= 97 && c <= 122) asciiKind[c] = LETTER;
  if (c >= 48 && c <= 57) asciiKind[c] = DIGIT;
  if (DROP_AS.has(c)) asciiKind[c] = DROP;
  if (c === 0x2d) asciiKind[c] = DASH;
}
for (const c of [9, 10, 11, 12, 13, 32]) asciiKind[c] = SPACE;

/** @type {Map<number, number>} */
const kindCache = new Map();
/** @param {number} cp */
function classify(cp) {
  if (cp === 0xe010 || cp === 0xe011) return OTHER;
  if (cp === 0xfeff) return IGN;
  const ch = String.fromCodePoint(cp);
  if (/\s/u.test(ch)) return SPACE;
  if (/[\p{Cf}\p{Co}\p{Cc}]/u.test(ch)) return IGN;
  if (DROP_AS.has(cp)) return DROP;
  if (DASHES.has(cp)) return DASH;
  if (/\p{L}/u.test(ch)) return LETTER;
  if (/\p{M}/u.test(ch)) return MARK;
  if (/\p{N}/u.test(ch)) return DIGIT;
  return OTHER;
}
/** @param {number} cp */
function kindOf(cp) {
  if (cp < 128) return asciiKind[cp];
  let k = kindCache.get(cp);
  if (k === undefined) {
    k = classify(cp);
    if (kindCache.size < 20000) kindCache.set(cp, k);
  }
  return k;
}

// Scripts written without spaces between words: a quote may start or end between two characters of them.
const SPACELESS = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** @param {number} a @param {number} b */
const spaceless = (a, b) => a > 127 && b > 127 && SPACELESS.test(String.fromCodePoint(a)) && SPACELESS.test(String.fromCodePoint(b));

const LINE_BREAK = new Set([10, 13, 11, 12, 0x85, 0x2028, 0x2029]);

/**
 * A text in the form it is compared in: runs of combining marks cut to 4, superscripts and subscripts
 * marked, then NFKC. Done before anything else, on text of any size.
 * @param {string} text
 */
function prepareText(text) {
  return text
    .replace(/[\uE010\uE011]/g, '')
    .replace(/(\p{M}{4})\p{M}+/gu, '$1')
    .replace(/[\u00b2\u00b3\u00b9\u2070-\u209f]/g, (c) => (c >= '\u2080' ? SUB : SUP) + c)
    .normalize('NFKC');
}

/**
 * @typedef {{ s: string, flags: Uint8Array, pageAt: number[] }} Prepared
 */

/**
 * One form for the whole text, and for each character of it whether a word of the original may start / end there.
 * @param {string[]} texts already through prepareText; joined by a line break
 * @returns {Prepared}
 */
function prepare(texts) {
  let units = 0;
  for (const t of texts) units += t.length + 1;
  const cps = new Int32Array(units);
  /** @type {number[]} */
  const pageCp = [];
  let n = 0;
  texts.forEach((t, p) => {
    pageCp.push(n);
    for (let i = 0; i < t.length;) {
      const cp = /** @type {number} */ (t.codePointAt(i));
      i += cp > 0xffff ? 2 : 1;
      cps[n++] = cp;
    }
    if (p < texts.length - 1) cps[n++] = 10;
  });
  const kinds = new Uint8Array(n);
  for (let i = 0; i < n; i++) kinds[i] = kindOf(cps[i]);

  // The nearest character before / after that is not a mark or a dropped one: for word boundaries.
  const prevBase = new Int32Array(n);
  const nextBase = new Int32Array(n);
  let last = -1;
  for (let i = 0; i < n; i++) { prevBase[i] = last; if (kinds[i] !== MARK && kinds[i] !== IGN) last = i; }
  last = n;
  for (let i = n - 1; i >= 0; i--) { nextBase[i] = last; if (kinds[i] !== MARK && kinds[i] !== IGN) last = i; }
  // What stands next to a dropped sign, across white space and other dropped signs: 0 nothing, 1 a letter, 2 anything else.
  const leftC = new Uint8Array(n);
  const rightC = new Uint8Array(n);
  let c = 0;
  for (let i = 0; i < n; i++) {
    leftC[i] = c;
    const k = kinds[i];
    if (k === LETTER || k === MARK) c = 1;
    else if (k !== SPACE && k !== DROP && k !== IGN) c = 2;
  }
  c = 0;
  for (let i = n - 1; i >= 0; i--) {
    rightC[i] = c;
    const k = kinds[i];
    if (k === LETTER || k === MARK) c = 1;
    else if (k !== SPACE && k !== DROP && k !== IGN) c = 2;
  }

  const out = new Uint16Array(n * 3 + 4);
  const flags = new Uint8Array(n * 3 + 4);
  let len = 0;
  let noStart = false;
  /** @type {number[]} */
  const pageAt = [];
  let page = 0;

  /** @param {number} first @param {number} lastIdx */
  const boundaries = (first, lastIdx) => {
    let f = 0;
    const p = prevBase[first];
    if (p < 0 || (kinds[p] !== LETTER && kinds[p] !== DIGIT) || spaceless(cps[p], cps[first])) f |= START;
    const q = nextBase[lastIdx];
    if (q >= n || (kinds[q] !== LETTER && kinds[q] !== DIGIT) || spaceless(cps[q], cps[lastIdx])) f |= END;
    if (noStart) { f &= ~START; noStart = false; }
    return f;
  };
  /** @param {string} str @param {number} first @param {number} lastIdx */
  const emit = (str, first, lastIdx) => {
    const f = boundaries(first, lastIdx);
    for (let u = 0; u < str.length; u++) {
      out[len] = str.charCodeAt(u);
      flags[len] = (u === 0 ? f & START : 0) | (u === str.length - 1 ? f & END : 0);
      len++;
    }
  };
  const emitSpace = () => {
    if (len > 0 && out[len - 1] === 32) return;
    out[len] = 32;
    flags[len] = START | END;
    len++;
  };
  /** The word is cut here by a hyphen that is not part of it: nothing may start after or end before it. */
  const cutByHyphen = () => {
    if (len > 0) flags[len - 1] &= ~END;
    noStart = true;
  };

  for (let i = 0; i < n; i++) {
    while (page < pageCp.length && pageCp[page] <= i) { pageAt.push(len); page++; }
    const k = kinds[i];
    const cp = cps[i];
    if (k === IGN) continue;
    if (k === SPACE) { emitSpace(); continue; }
    if (k === DROP) {
      if (leftC[i] === 2 || rightC[i] === 2) emit(/** @type {string} */ (DROP_AS.get(cp)), i, i);
      continue;
    }
    if (k === DASH) {
      const p = prevBase[i];
      const letterBefore = p >= 0 && kinds[p] === LETTER; // only marks and dropped characters can lie between
      let j = i + 1;
      let broke = false;
      while (j < n && (kinds[j] === SPACE || kinds[j] === IGN)) { if (LINE_BREAK.has(cps[j])) broke = true; j++; }
      const nx = nextBase[i];
      if (letterBefore && nx < n && kinds[nx] === LETTER) { cutByHyphen(); continue; }
      if (letterBefore && broke && j < n && kinds[j] === LETTER) { cutByHyphen(); i = j - 1; continue; }
      emit('-', i, i);
      continue;
    }
    if (k === LETTER) { emit(String.fromCodePoint(cp).toLowerCase(), i, i); continue; }
    if (k === OTHER) {
      const nxt = i + 1 < n ? cps[i + 1] : -1;
      if (cp === 0x3c && nxt === 0x3d) { emit('\u2264', i, i + 1); i++; continue; }
      if (cp === 0x3e && nxt === 0x3d) { emit('\u2265', i, i + 1); i++; continue; }
      if (cp === 0x21 && nxt === 0x3d) { emit('\u2260', i, i + 1); i++; continue; }
      if (cp === 0x3d && nxt === 0x338) { emit('\u2260', i, i + 1); i++; continue; }
      if (cp === 0x2a7d || cp === 0x2266) { emit('\u2264', i, i); continue; }
      if (cp === 0x2a7e || cp === 0x2267) { emit('\u2265', i, i); continue; }
    }
    emit(String.fromCodePoint(cp), i, i);
  }
  while (page < pageCp.length) { pageAt.push(len); page++; }

  let s = '';
  for (let i = 0; i < len; i += 8192) s += String.fromCharCode.apply(null, /** @type {any} */ (out.subarray(i, Math.min(len, i + 8192))));
  return { s, flags: flags.subarray(0, len), pageAt };
}

/** @type {{ pages: string[], prepared: Prepared | null }[]} */
const cache = [];

/**
 * The prepared form of a pages array. The last few are kept; an entry is used only if every page is
 * still the same string, so a changed array is never answered from an old form.
 * @param {string[]} pages
 * @returns {Prepared | null} null when the text is over the limit
 */
function preparedPages(pages) {
  for (let i = 0; i < cache.length; i++) {
    const e = cache[i];
    if (e.pages.length === pages.length && e.pages.every((p, k) => p === pages[k])) {
      cache.splice(i, 1);
      cache.unshift(e);
      return e.prepared;
    }
  }
  const texts = pages.map((p) => prepareText(typeof p === 'string' ? p : ''));
  let total = 0;
  for (const t of texts) total += t.length;
  const prepared = total > MAX_TEXT ? null : prepare(texts);
  cache.unshift({ pages: pages.slice(), prepared });
  if (cache.length > CACHE_SIZE) cache.length = CACHE_SIZE;
  return prepared;
}

const SIGNS = '-+\u00b1';
/** @param {string | undefined} ch */
const isDigit = (ch) => ch !== undefined && /\p{N}/u.test(ch);
/** @param {string | undefined} ch */
const isLetterOrDigit = (ch) => ch !== undefined && /[\p{L}\p{N}]/u.test(ch);
/** @param {string | undefined} ch */
const isCurrency = (ch) => ch !== undefined && /\p{Sc}/u.test(ch);

/**
 * May a match of `m` characters at `at` start and end there?
 * @param {Prepared} t @param {number} at @param {number} m
 */
function edgesOk(t, at, m) {
  const { s, flags } = t;
  if (!(flags[at] & START) || !(flags[at + m - 1] & END)) return false;
  const first = s[at];
  const last = s[at + m - 1];
  const p1 = s[at - 1];
  const p2 = s[at - 2];
  const n1 = s[at + m];
  const n2 = s[at + m + 1];
  if (p1 !== undefined) {
    // right behind a sign: -x, or the minus of a number (A—which, a dash between two words, is fine)
    if (SIGNS.includes(p1) && !(isLetterOrDigit(p2) && !isDigit(first))) return false;
    if (p1 === '(' && p2 !== undefined && SIGNS.includes(p2)) return false;
    if (isDigit(first)) {
      if (!' ([{"\''.includes(p1)) return false;
      if (p1 === ' ' && p2 !== undefined && (isDigit(p2) || SIGNS.includes(p2) || '.,'.includes(p2) || isCurrency(p2))) return false;
    }
  }
  if (isDigit(last) && n1 !== undefined) {
    if (isDigit(n1)) return false;
    if ('.,/:\u2044'.includes(n1) && isDigit(n2)) return false;
    if ('%\u2030\u066a^\u2044'.includes(n1) || n1 === SUP || n1 === SUB) return false;
    if (n1 === '-' && isDigit(n2)) return false;
    if (n1 === ' ' && n2 !== undefined && (isDigit(n2) || '%\u2030\u066a'.includes(n2))) return false;
  }
  return true;
}

/**
 * Is `quote` in the paper's text? Page text and quote are both brought to one form (see the top of the
 * file) and compared character by character. A quote over a page break counts on the page where it starts.
 * @param {string[]} pages
 * @param {string} quote
 * @returns {{ ok: boolean, page: number, why: string }}
 */
function findQuote(pages, quote) {
  if (typeof quote !== 'string' || !Array.isArray(pages)) return { ok: false, page: 0, why: 'no quote or no paper text' };
  const tooLong = { ok: false, page: 0, why: `quote is too long (at most ${MAX_QUOTE} characters)` };
  if (quote.length > 100000) return tooLong;
  const qt = prepareText(quote);
  if (qt.length > MAX_QUOTE) return tooLong;
  const q = prepare([qt]).s.replace(/^ +| +$/g, '');
  if ((q.match(/[\p{L}\p{N}]/gu) || []).length < MIN_CHARS) return { ok: false, page: 0, why: `quote is too short to prove anything (at least ${MIN_CHARS} letters and digits)` };

  const t = preparedPages(pages);
  if (!t) return { ok: false, page: 0, why: `paper text is too long to check (over ${MAX_TEXT} characters)` };

  // Linear search (Knuth-Morris-Pratt): the paper is untrusted.
  const m = q.length;
  const fail = new Int32Array(m);
  for (let i = 1, k = 0; i < m; i++) {
    while (k > 0 && q.charCodeAt(i) !== q.charCodeAt(k)) k = fail[k - 1];
    if (q.charCodeAt(i) === q.charCodeAt(k)) k++;
    fail[i] = k;
  }
  const s = t.s;
  for (let i = 0, k = 0; i < s.length; i++) {
    while (k > 0 && s.charCodeAt(i) !== q.charCodeAt(k)) k = fail[k - 1];
    if (s.charCodeAt(i) === q.charCodeAt(k)) k++;
    if (k === m) {
      const at = i - m + 1;
      if (edgesOk(t, at, m)) {
        let lo = 0;
        let hi = t.pageAt.length - 1;
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (t.pageAt[mid] <= at) lo = mid; else hi = mid - 1; }
        return { ok: true, page: lo + 1, why: '' };
      }
      k = fail[k - 1];
    }
  }
  return { ok: false, page: 0, why: 'not found in the paper text' };
}

module.exports = { findQuote };
