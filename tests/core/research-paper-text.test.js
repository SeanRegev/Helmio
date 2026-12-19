'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { htmlToPages, pdfToPages, findQuote } = require('../../packages/core/src/research/paper-text');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'papers');
const TWO_PAGES = path.join(FIXTURES, 'two-pages.pdf');

test('a quote is found across line breaks, hyphens, ligatures and case', () => {
  const pages = ['Intro.', 'We ﬁne-tune only the low-\nrank  update, and freeze\nthe pre-trained weights.'];
  assert.deepEqual(findQuote(pages, 'we fine-tune only the low-rank update, and freeze the pre-trained weights'), { ok: true, page: 2, why: '' });
});
test('a quote over a page break is found on its first page', () => {
  assert.equal(findQuote(['the last words of this page', 'go on at the next page'], 'words of this page go on at the next').page, 1);
});
test('one changed word or number is not the same quote', () => {
  const pages = ['Accuracy rose by 12 points on the test set after training.'];
  assert.equal(findQuote(pages, 'Accuracy rose by 21 points on the test set after training.').ok, false);
  assert.equal(findQuote(pages, 'Accuracy fell by 12 points on the test set after training.').ok, false);
});
test('a quote that is too short proves nothing', () => {
  assert.match(findQuote(['the model is good'], 'the model').why, /too short/);
});
test('a quote that is not in the paper is not found, with page 0', () => {
  const r = findQuote(['some other text that is long enough'], 'a sentence nobody wrote in this paper');
  assert.equal(r.ok, false);
  assert.equal(r.page, 0);
  assert.match(r.why, /not found/);
});
test('removing separators does not make different numbers equal', () => {
  const quote = (n) => `The accuracy of the final model was ${n} on the test set`;
  const page = (n) => [quote(n)];
  for (const [a, b] of [['1.5', '15'], ['1,5', '15'], ['1.5', '1,5'], ['-3', '3'], ['\u22123', '3'], ['12%', '12'], ['1-2', '12']]) {
    assert.equal(findQuote(page(a), quote(b)).ok, false, `${a} must not match ${b}`);
    assert.equal(findQuote(page(b), quote(a)).ok, false, `${b} must not match ${a}`);
  }
  assert.equal(findQuote(page('1.5'), quote('1.5')).ok, true);
  assert.equal(findQuote(page('-3'), quote('-3')).ok, true);
  assert.equal(findQuote(page('12%'), quote('12%')).ok, true);
});
test('a number at the edge of a quote is not a piece of a longer number', () => {
  assert.equal(findQuote(['the accuracy of the model rose by 125'], 'the accuracy of the model rose by 12').ok, false);
  assert.equal(findQuote(['the accuracy of the model rose by 12.5'], 'the accuracy of the model rose by 12').ok, false);
  assert.equal(findQuote(['the accuracy was 19 and the model rose again soon'], '9 and the model rose again soon').ok, false);
  assert.equal(findQuote(['the accuracy of the model rose by 12'], 'the accuracy of the model rose by 12').ok, true);
});
test('findQuote copes with empty or odd input', () => {
  assert.equal(findQuote([], 'a quote that is long enough to count').ok, false);
  assert.equal(findQuote(['text'], '').ok, false);
  assert.equal(findQuote(/** @type {any} */ (null), /** @type {any} */ (null)).ok, false);
});
test('PDF and HTML give text by page; a damaged PDF gives none', async () => {
  assert.equal((await pdfToPages(fs.readFileSync(TWO_PAGES))).length, 2);
  assert.deepEqual(await pdfToPages(Buffer.from('not a pdf')), []);
  assert.ok(!htmlToPages('<script>x()</script><p>Hello &amp; bye</p>').join('').includes('x()'));
});
test('the PDF text can be quoted, on the right page', async () => {
  const pages = await pdfToPages(fs.readFileSync(TWO_PAGES));
  assert.equal(findQuote(pages, 'Accuracy rose by 12 points on the test set').page, 2);
  assert.equal(findQuote(pages, 'freeze the pre-trained weights and inject low-rank').page, 1);
});
test('a truncated PDF and an empty buffer give no pages and do not throw', async () => {
  const pdf = fs.readFileSync(TWO_PAGES);
  assert.deepEqual(await pdfToPages(pdf.subarray(0, 200)), []);
  assert.deepEqual(await pdfToPages(Buffer.alloc(0)), []);
  assert.deepEqual(await pdfToPages(/** @type {any} */ (null)), []);
});
test('HTML is split at headings, long parts are cut, entities are decoded', () => {
  const html = fs.readFileSync(path.join(FIXTURES, 'arxiv.html'), 'utf8');
  const pages = htmlToPages(html);
  assert.equal(pages.length, 2);
  assert.match(pages[0], /pre-trained weights & inject/);
  assert.match(pages[1], /^Results/);
  assert.ok(!pages.join('').includes('alert'));
  assert.ok(!pages.join('').includes('color:red'));
  const long = htmlToPages(`<h1>A</h1><p>${'word '.repeat(3000)}</p>`);
  assert.ok(long.length >= 3);
  assert.ok(long.every((p) => p.length <= 6000));
  assert.deepEqual(htmlToPages(''), []);
  assert.deepEqual(htmlToPages(/** @type {any} */ (null)), []);
});
