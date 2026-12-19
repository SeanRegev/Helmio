'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { htmlToPages, pdfToPages, pdfToPagesWith, findQuote } = require('../../packages/core/src/research/paper-text');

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

// Word boundaries, comparison signs, and digits split by a space.
const found = (pages, quote) => findQuote(pages, quote).ok;
test('a quote starts and ends at a word of the page, not inside one', () => {
  assert.equal(found(['A model is able to learn the task from few examples and more.'], 'able to learn the task from few examples'), true);
  assert.equal(found(['A model is unable to learn the task from few examples and more.'], 'able to learn the task from few examples'), false);
  assert.equal(found(['the model generalises well to new data'], 'the model generalises well'), true);
  assert.equal(found(['the model generalises well to new data'], 'the model generalis'), false);
  assert.equal(found(['the model generalises well to new data'], 'ing that the model generalis'), false);
});
test('comparison signs change the meaning', () => {
  const q = (s) => `the effect was significant with p ${s} 0.05 in all runs`;
  for (const [a, b] of [['<', '>'], ['\u2264', '\u2265'], ['=', '\u2260'], ['<', '<='], ['\u00b1', '='], ['<=', '>=']]) {
    assert.equal(found([q(a)], q(a)), true, a);
    assert.equal(found([q(a)], q(b)), false, `${a} vs ${b}`);
    assert.equal(found([q(b)], q(a)), false, `${b} vs ${a}`);
  }
  assert.equal(found([q('<=')], q('\u2264')), true);
  assert.equal(found([q('>=')], q('\u2265')), true);
  assert.equal(found([q('!=')], q('\u2260')), true);
});
test('digits apart by a space are not one number', () => {
  const q = (n) => `the final model had ${n} layers in total and trained`;
  assert.equal(found([q('12 5')], q('12 5')), true);
  assert.equal(found([q('12 5')], q('125')), false);
  assert.equal(found([q('125')], q('12 5')), false);
  assert.equal(found([q('12\n5')], q('12 5')), true);
  assert.equal(found(['the final model had 12', '5 layers in total and trained'], q('12 5')), true);
  assert.equal(found(['the final model had 12', '5 layers in total and trained'], q('125')), false);
});
test('text without spaces can be quoted from its middle; Hebrew follows word boundaries', () => {
  const zh = ['我们冻结预训练模型的权重，并向每一层注入可训练的低秩分解矩阵，从而大幅减少参数量。'];
  assert.equal(found(zh, '预训练模型的权重，并向每一层注入可训练的低秩分解'), true);
  assert.equal(found(zh, '预训练模型的权重，并向每一层注入可训练的高秩分解'), false);
  const ja = ['私たちは事前学習済みの重みを固定し、低ランクの行列を各層に注入する方法を提案する。'];
  assert.equal(found(ja, '学習済みの重みを固定し、低ランクの行列を各層に注入'), true);
  assert.equal(found(ja, '学習済みの重みを固定し、高ランクの行列を各層に注入'), false);
  const he = ['אנחנו מקפיאים את המשקלים המאומנים מראש ומוסיפים מטריצות בדרגה נמוכה'];
  assert.equal(found(he, 'מקפיאים את המשקלים המאומנים מראש ומוסיפים'), true);
  assert.equal(found(he, 'קפיאים את המשקלים המאומנים מראש ומוסיפים'), false);
  assert.equal(found(he, 'מקפיאים את המשקלים המאומנים מראש ומוסיפי'), false);
});

// A hostile paper must not block the core's event loop.
test('a PDF worker that never finishes is ended, gives [] and the event loop keeps running', async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 20);
  const started = Date.now();
  const pages = await pdfToPagesWith(fs.readFileSync(TWO_PAGES), { timeoutMs: 400, workerFile: path.join(FIXTURES, 'hang-worker.js') });
  clearInterval(timer);
  assert.deepEqual(pages, []);
  assert.ok(Date.now() - started < 3000);
  assert.ok(ticks >= 5, `the event loop was blocked (${ticks} ticks)`);
});
test('a PDF is read up to the page limit', async () => {
  assert.equal((await pdfToPagesWith(fs.readFileSync(TWO_PAGES), { maxPages: 1 })).length, 1);
  assert.equal((await pdfToPagesWith(fs.readFileSync(TWO_PAGES), { maxChars: 10 })).length, 1);
});
test('a missing worker file gives []', async () => {
  assert.deepEqual(await pdfToPagesWith(fs.readFileSync(TWO_PAGES), { workerFile: path.join(FIXTURES, 'nope.js') }), []);
});
test('hostile HTML is read in linear time', () => {
  for (const html of ['<'.repeat(2e6), '<script'.repeat(3e5), '<p'.repeat(1e6), '<!--'.repeat(5e5), '&a'.repeat(1e6), '<script>'.repeat(2.5e5)]) {
    const t = Date.now();
    htmlToPages(html);
    assert.ok(Date.now() - t < 2000, `took ${Date.now() - t} ms for ${html.slice(0, 12)}`);
  }
  assert.ok(htmlToPages('<p>' + 'x '.repeat(4e6) + '</p>').join('').length <= 5e6);
});
test('an over-long quote is refused', () => {
  const long = 'word '.repeat(500);
  const r = findQuote([long], long);
  assert.equal(r.ok, false);
  assert.match(r.why, /too long/);
});
