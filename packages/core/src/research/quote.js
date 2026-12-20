// @ts-check
'use strict';

// The quote check: is this quote really in the paper's text?
// A wrong "found" is worse than a wrong "not found", so everything is kept and compared, except a short
// list of harmless differences, and a match may only start and end at a short list of safe places.
// When in doubt, refuse: the agent can copy the quote again.
//
// Ignored: case; ligatures, full-width and half-width forms, Arabic presentation forms, mathematical
// alphabets, the ellipsis and the space characters (they fold to the plain form); which white space and how
// much (a line or page break is a space); soft hyphens, zero-width characters and direction marks; a hyphen or
// en dash between two words of two letters or more, also with a line break after it (low-\nrank = low-rank =
// lowrank); the shape of quotation marks, apostrophes and dashes; full stops, commas, semicolons, colons and
// quotation marks next to white space, a bracket, an em dash or an end of the text, where no digit, sign or
// symbol is next to them either (also not across white space).
// Kept: every other character, and every other compatibility character, with a mark (2ᵏ is not 2k).
// `<=` `>=` `!=` equal the single signs; superscripts and subscripts are marked: 10^5, 10⁵ and 105 differ.

const MIN_CHARS = 20;
const MAX_QUOTE = 2000;
const MAX_QUOTE_RAW = 8000;
const MAX_TEXT = 5e6;
const CACHE_UNITS = 8e6;

// Marks inserted by the preparation (private use characters; any that the text has itself are escaped).
const SUP = '\uE010';
const SUB = '\uE011';
const GAP = '\uE012'; // an ignored character between two digits
const ESC = '\uE013';
const COMPAT = '\uE014'; // the next character is a compatibility form that is not folded

const IGN = 0; // soft hyphen, zero-width and direction characters: dropped
const SPACE = 1;
const LETTER = 2;
const MARK = 3;
const DIGIT = 4;
const DROP = 5; // . , ; : and quotation marks: dropped next to white space, a bracket or an em dash
const DASH = 6;
const OTHER = 7; // kept as it is
const EMDASH = 8;

const BAD_START = 1; // the match would start inside a word cut by a hyphen
const BAD_END = 2;

/** Characters of the DROP kind, and the one form each is compared as. */
const DROP_AS = new Map();
for (const [chars, as] of /** @type {[string, string][]} */ ([
  ['.\u3002', '.'], [',\u3001\u060c', ','], [';\u061b', ';'], [':', ':'],
  ["'\u2018\u2019\u201a\u201b`\u05f3", "'"], ['"\u201c\u201d\u201e\u201f\u00ab\u00bb\u2039\u203a\u05f4', '"'],
])) for (const ch of chars) DROP_AS.set(/** @type {number} */ (ch.codePointAt(0)), as);
const SINGLE_QUOTES = new Set([0x27, 0x2018, 0x2019, 0x201a, 0x201b, 0x60, 0x5f3]);
const DASHES = new Set([0x2d, 0x2010, 0x2011, 0x2012, 0x2013, 0x2015, 0x2212, 0xfe58, 0xfe63, 0xff0d, 0x5be]);
const HYPHENS = new Set([0x2d, 0x2010, 0x2011, 0x2013]); // between two words these are ignored
const OPEN_BRACKETS = new Set([...'([{\u27e8\u27e6\u27ea\u2308\u230a\u2329\u3008\u300a\u300c\u300e\u3010\u3014\u3016\u3018\u301a'].map((c) => /** @type {number} */ (c.codePointAt(0))));
const CLOSE_BRACKETS = new Set([...')]}\u27e9\u27e7\u27eb\u2309\u230b\u232a\u3009\u300b\u300d\u300f\u3011\u3015\u3017\u3019\u301b'].map((c) => /** @type {number} */ (c.codePointAt(0))));
const SENTENCE_PUNCT = new Set([...'.,;:!?\u3002\u3001\u060c\u061b\u061f'].map((c) => /** @type {number} */ (c.codePointAt(0))));

/** @param {number} cp */
function isIgnored(cp) {
  return cp === 0xad || (cp >= 0x200b && cp <= 0x200f) || (cp >= 0x202a && cp <= 0x202e) || cp === 0x2060 || (cp >= 0x2066 && cp <= 0x2069) || cp === 0xfeff;
}

const asciiKind = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
  asciiKind[c] = OTHER;
  if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122)) asciiKind[c] = LETTER;
  if (c >= 48 && c <= 57) asciiKind[c] = DIGIT;
  if (DROP_AS.has(c)) asciiKind[c] = DROP;
  if (c === 0x2d) asciiKind[c] = DASH;
}
for (const c of [9, 10, 11, 12, 13, 32]) asciiKind[c] = SPACE;

/** @type {Map<number, number>} */
const kindCache = new Map();
/** @param {number} cp */
function classify(cp) {
  if (isIgnored(cp)) return IGN;
  const ch = String.fromCodePoint(cp);
  if (/\s/u.test(ch)) return SPACE;
  if (DROP_AS.has(cp)) return DROP;
  if (cp === 0x2014) return EMDASH;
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
    if (kindCache.size < 200000) kindCache.set(cp, k);
  }
  return k;
}

// Scripts written without spaces between words: a quote may start or end between two characters of them.
const SPACELESS = /[\p{Script_Extensions=Han}\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}\p{Script_Extensions=Thai}\p{Script_Extensions=Lao}\p{Script_Extensions=Khmer}\p{Script_Extensions=Myanmar}]/u;
/** @type {Map<number, boolean>} */
const spacelessCache = new Map();
/** @param {number} cp */
function isSpaceless(cp) {
  if (cp < 0x0e00) return false;
  let v = spacelessCache.get(cp);
  if (v === undefined) {
    const k = kindOf(cp);
    v = (k === LETTER || k === MARK) && SPACELESS.test(String.fromCodePoint(cp));
    if (spacelessCache.size < 200000) spacelessCache.set(cp, v);
  }
  return v;
}

const LINE_BREAK = new Set([10, 13, 11, 12, 0x85, 0x2028, 0x2029]);

/**
 * What the preparation does with one character that is not ASCII.
 * @typedef {{ before: string, becomesMark: boolean, length: number }} CharInfo
 */
/** @type {Map<number, CharInfo>} */
const infoCache = new Map();
/** @param {number} cp @returns {CharInfo} */
function infoOf(cp) {
  let info = infoCache.get(cp);
  if (info) return info;
  const ch = String.fromCodePoint(cp);
  const nk = ch.normalize('NFKC');
  let before = '';
  if (cp >= 0xe010 && cp <= 0xe014) before = ESC;
  else if (nk !== ch && nk !== ch.normalize('NFC')) {
    // a compatibility character: only these fold to the plain form, all others keep a mark
    if (cp === 0xb2 || cp === 0xb3 || cp === 0xb9 || (cp >= 0x2070 && cp <= 0x207f)) before = SUP;
    else if (cp >= 0x2080 && cp <= 0x209f) before = SUB;
    else if (!(
      (cp >= 0xfb00 && cp <= 0xfb06) || (cp >= 0xfb13 && cp <= 0xfb17) || cp === 0x132 || cp === 0x133
      || (cp >= 0xfb50 && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff) || (cp >= 0xff00 && cp <= 0xffef)
      || (cp >= 0x1d400 && cp <= 0x1d7ff) || cp === 0x2026 || cp === 0xb5 || /\s/u.test(ch)
    )) before = COMPAT;
  }
  info = { before, becomesMark: /^\p{M}/u.test(nk), length: nk.length };
  if (infoCache.size < 200000) infoCache.set(cp, info);
  return info;
}

/**
 * A text in the form it is compared in: compatibility characters marked or folded, runs of combining marks
 * (also those that only become marks under NFKC) cut to 4, then NFKC. Done first, on text of any size.
 * @param {string} text
 * @param {number} limit
 * @returns {string | null} null when the text is longer than `limit` after NFKC
 */
function prepareText(text, limit) {
  const len = text.length;
  const buf = new Uint16Array(len * 2 + 8);
  let o = 0;
  let run = 0;
  let total = 0;
  for (let i = 0; i < len;) {
    const c = text.charCodeAt(i);
    if (c < 128) { buf[o++] = c; i++; run = 0; if (++total > limit) return null; continue; }
    const cp = /** @type {number} */ (text.codePointAt(i));
    const info = infoOf(cp);
    i += cp > 0xffff ? 2 : 1;
    if (info.becomesMark || kindOf(cp) === MARK) { if (++run > 4) continue; } else run = 0;
    total += info.length;
    if (total > limit) return null;
    if (info.before) buf[o++] = info.before.charCodeAt(0);
    if (cp > 0xffff) { buf[o++] = 0xd800 + ((cp - 0x10000) >> 10); buf[o++] = 0xdc00 + ((cp - 0x10000) & 0x3ff); } else buf[o++] = cp;
  }
  let s = '';
  for (let i = 0; i < o; i += 8192) s += String.fromCharCode.apply(null, /** @type {any} */ (buf.subarray(i, Math.min(o, i + 8192))));
  s = s.normalize('NFKC');
  return s.length > limit ? null : s;
}

/**
 * @typedef {{ s: string, flags: Uint8Array, rawFirst: Int32Array, rawLast: Int32Array, cps: Int32Array, kinds: Uint8Array, pageAt: number[] }} Prepared
 */

/**
 * One form for the whole text, and for each character of it where it came from in the original.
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

  // The nearest character before / after that is not a mark or a dropped one.
  const prevBase = new Int32Array(n);
  const nextBase = new Int32Array(n);
  let last = -1;
  for (let i = 0; i < n; i++) { prevBase[i] = last; if (kinds[i] !== MARK && kinds[i] !== IGN) last = i; }
  last = n;
  for (let i = n - 1; i >= 0; i--) { nextBase[i] = last; if (kinds[i] !== MARK && kinds[i] !== IGN) last = i; }
  // Once, for every position: the next character that is not white space or dropped, and how many line breaks
  // and plain spaces lie before it. Every look-ahead below is a lookup in these, so the pass stays linear.
  const nextVis = new Int32Array(n);
  const lineBreaks = new Int32Array(n + 1);
  const plainSpaces = new Int32Array(n + 1);
  last = n;
  for (let i = n - 1; i >= 0; i--) { nextVis[i] = last; if (kinds[i] !== SPACE && kinds[i] !== IGN) last = i; }
  for (let i = 0; i < n; i++) {
    lineBreaks[i + 1] = lineBreaks[i] + (LINE_BREAK.has(cps[i]) ? 1 : 0);
    plainSpaces[i + 1] = plainSpaces[i] + (kinds[i] === SPACE && !LINE_BREAK.has(cps[i]) ? 1 : 0);
  }
  /** Does the white space from i to j contain a line break? @param {number} from @param {number} to */
  const hasBreak = (from, to) => lineBreaks[to] - lineBreaks[from] > 0;
  /** Only line breaks (no plain space) from `from` to `to`? @param {number} from @param {number} to */
  const onlyBreaks = (from, to) => plainSpaces[to] - plainSpaces[from] === 0 && hasBreak(from, to);
  /** Where the run of white space and dropped characters that position i is in starts. */
  const runStart = new Int32Array(n);
  for (let i = 0; i < n; i++) runStart[i] = (kinds[i] === SPACE || kinds[i] === IGN) && i > 0 && (kinds[i - 1] === SPACE || kinds[i - 1] === IGN) ? runStart[i - 1] : i;
  /** Is the white space run that starts at `st` one that is ignored (a line break in a script without spaces)? @param {number} st */
  const ignoredBreak = (st) => {
    const e = nextVis[st];
    const p = prevBase[st];
    const both = p >= 0 && e < n && hasBreak(st, e) && isSpaceless(cps[p]) && isSpaceless(cps[e]) && kinds[p] === LETTER && kinds[e] === LETTER;
    const beside = st > 0 && e < n && onlyBreaks(st, e) && (isSpaceless(cps[st - 1]) || isSpaceless(cps[e]));
    return both || beside;
  };
  // Letters in a row (marks do not break the row): a hyphen is ignored only between rows of two or more.
  const rowBefore = new Int32Array(n);
  const rowAfter = new Int32Array(n);
  for (let i = 0; i < n; i++) if (kinds[i] === LETTER) { const p = prevBase[i]; rowBefore[i] = p >= 0 && kinds[p] === LETTER ? rowBefore[p] + 1 : 1; }
  for (let i = n - 1; i >= 0; i--) if (kinds[i] === LETTER) { const q = nextBase[i]; rowAfter[i] = q < n && kinds[q] === LETTER ? rowAfter[q] + 1 : 1; }
  // For a dropped sign: what stands next to it across white space and other dropped signs (0 nothing, 1 a
  // letter, 2 anything else), and whether the run of dropped signs it is in touches white space, a bracket,
  // an em dash or an end of the text.
  const leftC = new Uint8Array(n);
  const rightC = new Uint8Array(n);
  const touchL = new Uint8Array(n);
  const touchR = new Uint8Array(n);
  /** @param {number} j */
  const safeNeighbour = (j) => j < 0 || j >= n || (kinds[j] === SPACE && !ignoredBreak(runStart[j])) || kinds[j] === EMDASH || OPEN_BRACKETS.has(cps[j]) || CLOSE_BRACKETS.has(cps[j]);
  let c = 0;
  for (let i = 0; i < n; i++) {
    leftC[i] = c;
    const k = kinds[i];
    if (k === DROP) touchL[i] = i > 0 && kinds[i - 1] === DROP ? touchL[i - 1] : safeNeighbour(i - 1) ? 1 : 0;
    if (k === LETTER || k === MARK) c = 1;
    else if (k !== SPACE && k !== DROP && k !== IGN) c = 2;
  }
  c = 0;
  for (let i = n - 1; i >= 0; i--) {
    rightC[i] = c;
    const k = kinds[i];
    if (k === DROP) touchR[i] = i + 1 < n && kinds[i + 1] === DROP ? touchR[i + 1] : safeNeighbour(i + 1) ? 1 : 0;
    if (k === LETTER || k === MARK) c = 1;
    else if (k !== SPACE && k !== DROP && k !== IGN) c = 2;
  }

  let cap = n + 16;
  let out = new Uint16Array(cap);
  let flags = new Uint8Array(cap);
  let rawFirst = new Int32Array(cap);
  let rawLast = new Int32Array(cap);
  let len = 0;
  let noStart = false;
  let skipSpace = false; // right after an em dash: white space is not kept
  /** @type {number[]} */
  const pageAt = [];
  let page = 0;

  /** @param {number} extra */
  const ensure = (extra) => {
    if (len + extra <= cap) return;
    cap = Math.max(cap * 2, len + extra);
    const o2 = new Uint16Array(cap); o2.set(out); out = o2;
    const f2 = new Uint8Array(cap); f2.set(flags); flags = f2;
    const a2 = new Int32Array(cap); a2.set(rawFirst); rawFirst = a2;
    const b2 = new Int32Array(cap); b2.set(rawLast); rawLast = b2;
  };
  /** @param {string} str @param {number} first @param {number} lastIdx */
  const emit = (str, first, lastIdx) => {
    ensure(str.length);
    skipSpace = false;
    for (let u = 0; u < str.length; u++) {
      out[len] = str.charCodeAt(u);
      flags[len] = u === 0 && noStart ? BAD_START : 0;
      rawFirst[len] = first;
      rawLast[len] = lastIdx;
      len++;
    }
    noStart = false;
  };
  /** @param {number} at */
  const emitSpace = (at) => {
    if (skipSpace || len === 0 || out[len - 1] === 32) return;
    ensure(1);
    out[len] = 32; flags[len] = 0; rawFirst[len] = at; rawLast[len] = at;
    len++;
  };
  /** A word is cut here by something that is not part of it: nothing may start after or end before it. */
  const cutByHyphen = () => {
    if (len > 0) flags[len - 1] |= BAD_END;
    noStart = true;
  };

  for (let i = 0; i < n; i++) {
    while (page < pageCp.length && pageCp[page] <= i) { pageAt.push(len); page++; }
    const k = kinds[i];
    const cp = cps[i];
    if (k === IGN) {
      const p = prevBase[i];
      const q = nextBase[i];
      // soft hyphen and a line break between two letters join the word
      if (cp === 0xad && p >= 0 && kinds[p] === LETTER) {
        const j = nextVis[i];
        if (j < n && kinds[j] === LETTER && hasBreak(i + 1, j)) { cutByHyphen(); i = j - 1; continue; }
      }
      // between two digits, even an ignored character leaves a mark
      if (p >= 0 && kinds[p] === DIGIT && q < n && kinds[q] === DIGIT && p === i - 1 && !(len > 0 && out[len - 1] === GAP.charCodeAt(0))) emit(GAP, i, i);
      continue;
    }
    if (k === SPACE) {
      const j = nextVis[i];
      // a line break between two characters of a script without spaces is ignored; so is one that is the only
      // white space between such a character and any character next to it (its punctuation, Latin, digits)
      if (!ignoredBreak(i)) emitSpace(i);
      i = j - 1;
      continue;
    }
    if (k === DROP) {
      if ((touchL[i] || touchR[i]) && leftC[i] !== 2 && rightC[i] !== 2) continue;
      emit(/** @type {string} */ (DROP_AS.get(cp)), i, i);
      continue;
    }
    if (k === EMDASH) {
      if (len > 0 && out[len - 1] === 32) len--;
      emit('\u2014', i, i);
      skipSpace = true;
      continue;
    }
    if (k === DASH) {
      const p = prevBase[i];
      const q = nextBase[i];
      const letterBefore = p >= 0 && kinds[p] === LETTER;
      const j = nextVis[i];
      const broke = j > i + 1 && hasBreak(i + 1, j);
      // between two words of two letters or more, a hyphen or en dash is ignored, with or without a line break
      if (HYPHENS.has(cp) && letterBefore && rowBefore[p] >= 2) {
        if (q < n && kinds[q] === LETTER && rowAfter[q] >= 2) { cutByHyphen(); continue; }
        if (broke && j < n && kinds[j] === LETTER && rowAfter[j] >= 2) { cutByHyphen(); i = j - 1; continue; }
      }
      emit('-', i, i);
      // a hyphen and a line break next to a digit or a single letter is the hyphen alone: GPT-\n4, k-\nmeans, 3-\n5
      if (HYPHENS.has(cp) && broke && j < n) {
        if ((p >= 0 && (kinds[p] === DIGIT || (kinds[p] === LETTER && rowBefore[p] === 1))) || kinds[j] === DIGIT || (kinds[j] === LETTER && rowAfter[j] === 1)) i = j - 1;
      }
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
  return { s, flags: flags.subarray(0, len), rawFirst, rawLast, cps, kinds, pageAt };
}

/** @type {{ pages: string[], prepared: Prepared | null }[]} */
const cache = [];

/**
 * The prepared form of a pages array. The last few are kept (up to a total size); an entry is used only if
 * every page is still the same string, so a changed array is never answered from an old form.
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
  /** @type {string[]} */
  const texts = [];
  let left = MAX_TEXT;
  for (const p of pages) {
    const t = prepareText(typeof p === 'string' ? p : '', left);
    if (t === null) { left = -1; break; }
    texts.push(t);
    left -= t.length + 1;
  }
  const prepared = left < 0 ? null : prepare(texts);
  cache.unshift({ pages: pages.slice(), prepared });
  let units = 0;
  for (let i = 0; i < cache.length; i++) {
    units += cache[i].prepared ? cache[i].prepared?.s.length ?? 0 : 0;
    if (units > CACHE_UNITS && i > 0) { cache.length = i; break; }
  }
  if (cache.length > 4) cache.length = 4;
  return prepared;
}

/** @param {number} cp */
const isDigitCp = (cp) => cp < 128 ? cp >= 48 && cp <= 57 : kindOf(cp) === DIGIT;
/** @param {number} cp */
const isDashCp = (cp) => { const k = kindOf(cp); return k === DASH || k === EMDASH || /\p{Pd}/u.test(String.fromCodePoint(cp)); };
/** @param {number} cp */
const isMathSign = (cp) => cp === 0x2b || /\p{Sm}/u.test(String.fromCodePoint(cp));
/** @param {number} cp */
const isCurrencyCp = (cp) => /\p{Sc}/u.test(String.fromCodePoint(cp));
/** @param {number} cp */
const isQuoteCp = (cp) => DROP_AS.has(cp) && !SENTENCE_PUNCT.has(cp);

/** The code's own marks, and the raised and lowered marks of the text. @param {number} cp */
const isCodeMark = (cp) => (cp >= 0xe010 && cp <= 0xe014) || cp === 0x5e || cp === 0x5f;
const CJK_NUMBER_WORDS = new Set([...'\u4e07\u5104\u4ebf\u5343\u767e\u5341\u5146'].map((c) => /** @type {number} */ (c.codePointAt(0))));
const LOOK = 64; // how far a look-behind or look-ahead goes over white space and dropped characters

/**
 * May a match from unit `at`, `m` units long, start and end there? The page must have a safe place there:
 * list of safe places, everything else is refused.
 * @param {Prepared} t @param {number} at @param {number} m
 */
function edgesOk(t, at, m) {
  const { flags, cps, kinds, rawFirst, rawLast } = t;
  if (flags[at] & BAD_START || flags[at + m - 1] & BAD_END) return false;
  return startOk(cps, kinds, rawFirst[at]) && endOk(cps, kinds, rawLast[at + m - 1]);
}

/**
 * @param {Int32Array} cps @param {Uint8Array} kinds @param {number} first index of the first character of the match
 */
function startOk(cps, kinds, first) {
  const n = kinds.length;
  const cF = cps[first];
  const kF = kinds[first];
  // the nearest character before that is not dropped; -2 when too far (refuse)
  let p = first - 1;
  for (let steps = 0; p >= 0 && kinds[p] === IGN; p--) if (++steps > LOOK) return false;
  if (p < 0) return true;
  const cp = cps[p];
  const kp = kinds[p];
  if ((isSpaceless(cF) || isSpaceless(cp)) && (kp === LETTER || kp === MARK || kp === DIGIT)) {
    // a number is not cut from its CJK number word (3万)
    return !(kp === DIGIT && CJK_NUMBER_WORDS.has(cF));
  }
  // A number, currency sign, decimal point, bracket or quotation mark starts something that a sign before it
  // would change: the visible character before it (through white space, opening brackets and quotation marks)
  // may only be a letter, sentence punctuation, a closing bracket, an em dash with white space after it, or nothing.
  const group = kF === DIGIT || isCurrencyCp(cF) || cF === 0x2e || cF === 0x2c || OPEN_BRACKETS.has(cF) || CLOSE_BRACKETS.has(cF) || isQuoteCp(cF);
  /** @param {boolean} strictOther */
  const through = (strictOther) => {
    let j = p;
    for (let steps = 0; j >= 0 && (kinds[j] === SPACE || kinds[j] === IGN || OPEN_BRACKETS.has(cps[j]) || (group && isQuoteCp(cps[j]))); j--) if (++steps > LOOK) return false;
    if (j < 0) return true;
    const v = cps[j];
    const kv = kinds[j];
    if (kv === DIGIT && CJK_NUMBER_WORDS.has(cF)) return false;
    if (group) {
      if (kv === LETTER || kv === MARK) return true;
      if (SENTENCE_PUNCT.has(v) || CLOSE_BRACKETS.has(v)) return true;
      return v === 0x2014 && j + 1 < n && kinds[j + 1] === SPACE;
    }
    if (kF === LETTER) return v !== 0x2212;
    return !strictOther || !(kv === DIGIT || isDashCp(v) || isMathSign(v));
  };
  if (kp === SPACE || OPEN_BRACKETS.has(cp)) return through(true);
  if (CLOSE_BRACKETS.has(cp) || cp === 0x2014) return group ? through(true) : true;
  if (isQuoteCp(cp)) {
    // a quotation mark that stands in a word (we're) is not a place to start
    let pp = p - 1;
    for (let steps = 0; pp >= 0 && kinds[pp] === IGN; pp--) if (++steps > LOOK) return false;
    if (pp >= 0 && (kinds[pp] === LETTER || kinds[pp] === DIGIT || kinds[pp] === MARK)) return false;
    return group ? through(true) : true;
  }
  return false;
}

/**
 * @param {Int32Array} cps @param {Uint8Array} kinds @param {number} last index of the last character of the match
 */
function endOk(cps, kinds, last) {
  const n = kinds.length;
  const cL = cps[last];
  const kL = kinds[last];
  let q = last + 1;
  for (let steps = 0; q < n && kinds[q] === IGN; q++) if (++steps > LOOK) return false;
  if (q >= n) return true;
  const c = cps[q];
  const k = kinds[q];
  if ((isSpaceless(cL) || isSpaceless(c)) && (k === LETTER || k === MARK || k === DIGIT)) {
    return !(kL === DIGIT && CJK_NUMBER_WORDS.has(c));
  }
  /** The next visible character after white space and dropped characters; -1 when none, -2 when too far. @param {number} from */
  const visible = (from) => {
    let j = from;
    for (let steps = 0; j < n && (kinds[j] === SPACE || kinds[j] === IGN); j++) if (++steps > LOOK) return -2;
    return j < n ? j : -1;
  };
  if (k === SPACE) {
    const j = visible(q);
    // a hyphen that joins the next line is not a place to end
    if (j !== -2 && (cL === 0x2d || cL === 0x2010 || cL === 0x2011 || cL === 0x2013)) {
      const end = j === -1 ? n : j;
      for (let x = q; x < end; x++) if (LINE_BREAK.has(cps[x])) return false;
    }
    if (j === -2) return false;
    if (j === -1) return true;
    const v = cps[j];
    if (kL === DIGIT) {
      const kv = kinds[j];
      if (CJK_NUMBER_WORDS.has(v)) return false;
      return kv === LETTER || SENTENCE_PUNCT.has(v) || OPEN_BRACKETS.has(v) || CLOSE_BRACKETS.has(v) || isQuoteCp(v) || v === 0x2014;
    }
    if (kL === LETTER || kL === MARK) return !isCodeMark(v);
    return true;
  }
  if (c === 0x2014) return true;
  if (SENTENCE_PUNCT.has(c) || CLOSE_BRACKETS.has(c) || isQuoteCp(c)) {
    let f = q + 1;
    for (let steps = 0; f < n && kinds[f] === IGN; f++) if (++steps > LOOK) return false;
    if (f < n && kinds[f] === DIGIT) return false;
    // an apostrophe in a word (model's) is not a place to end
    if (SINGLE_QUOTES.has(c) && f < n && (kinds[f] === LETTER || kinds[f] === MARK)) return false;
    return true;
  }
  if ((c === 0x5b || c === 0x28) && kL === LETTER) return true;
  return false;
}

/**
 * Is `quote` in the paper's text? Page text and quote are both brought to one form (see the top of the
 * file) and compared character by character; the match must start and end at a safe place of the page.
 * A quote over a page break counts on the page where it starts.
 * @param {string[]} pages
 * @param {string} quote
 * @returns {{ ok: boolean, page: number, why: string }}
 */
function findQuote(pages, quote) {
  if (typeof quote !== 'string' || !Array.isArray(pages)) return { ok: false, page: 0, why: 'no quote or no paper text' };
  const tooLong = { ok: false, page: 0, why: `quote is too long (at most ${MAX_QUOTE} characters)` };
  if (quote.length > MAX_QUOTE_RAW) return tooLong;
  const qt = prepareText(quote, MAX_QUOTE);
  if (qt === null) return tooLong;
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
