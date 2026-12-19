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

// Everything is kept and compared, except a short list of harmless differences.
const sent = (x) => `The reported value in the study was ${x} on the held out test set`;
const DIFFERENT = [
  ['12, 5', '125'], ['12 - 5', '125'], ['12/5', '125'], ['12 (5)', '125'], ['12-\n15', '1215'], ['1:2', '12'],
  ['5 \u00d7 10', '510'], ['10^5', '105'], ['10\u2075', '105'], ['10\u2075', '10^5'], ['1\u00b75', '15'], ['1. 5', '15'],
  ['p < .5', 'p < 5'], ['.5', '5'], ['\u2212 3', '3'], ['\u2212$5', '$5'], ['\u2212(3)', '3'], ['\u2212x', 'x'],
  ['\u2a7d', '\u2a7e'], ['\u2266', '\u2267'], ['\u226a', '\u226b'], ['\u2272', '\u2273'], ['\u226e', ''], ['\u2248', ''],
  ['\u2208', '\u2209'], ['\u2191', '\u2193'], ['5\u2030', '5'], ['5\u066a', '5'], ['$5', '\u20ac5'],
  ['atypical', 'a typical'], ['notable', 'not able'], ['1,000', '1000'], ['3.5', '3,5'], ['12 500', '12500'], ['3-4', '34'],
  ['x \u2264 5', 'x \u2265 5'], ['x < 5', 'x \u2264 5'], ['5\u00b0', '5'], ['10\u2075', '10\u2085'], ['x = 5', 'x \u2260 5'], ['5 %', '5'], ['+5', '5'], ['\u00b15', '5'],
];
test('each pair differs in one digit, sign or symbol: neither is found in the other', () => {
  for (const [a, b] of DIFFERENT) {
    assert.equal(found([sent(a)], sent(b)), false, `page ${JSON.stringify(a)} quote ${JSON.stringify(b)}`);
    assert.equal(found([sent(b)], sent(a)), false, `page ${JSON.stringify(b)} quote ${JSON.stringify(a)}`);
  }
});
test('the same text is found, also with only the harmless differences', () => {
  const SAME = [
    ['12 500', '12 500'], ['12 500', '12\n500'], ['x \u2264 5', 'x <= 5'], ['x \u2265 5', 'x >= 5'], ['x \u2260 5', 'x != 5'], ['x \u2264 5', 'x \u2a7d 5'],
    ['x \u2264 5', 'x \u2266 5'], ['x \u2265 5', 'x \u2267 5'], ['10\u2075', '10\u2075'], ['\u22123', '-3'], ['\u22123', '\u20133'], ['5\u2030', '5\u2030'],
    ['p < .5', 'p < .5'], ['$5', '$5'], ['3.5', '3.5'], ['\uff11\uff12', '12'],
  ];
  for (const [a, b] of SAME) assert.equal(found([sent(a)], sent(b)), true, `${JSON.stringify(a)} ${JSON.stringify(b)}`);
  const page = ['We freeze the pre-trained weights, which were \u201clearned\u201d; the model\u2019s update stays low-\nrank, and gener-\nalise well.'];
  for (const q of [
    'we freeze the pretrained weights which were learned the models update stays lowrank and generalise well',
    'We freeze the pre-trained weights, which were "learned"; the model\'s update stays low-rank, and generalise well',
    'WE FREEZE THE PRE-TRAINED WEIGHTS WHICH WERE LEARNED THE MODEL\u2019S UPDATE STAYS LOW-RANK AND GENERALISE WELL',
    'We   freeze the pre-trained weights, which were learned; the model\u2019s update stays low-rank, and generalise\n\nwell',
  ]) assert.equal(found(page, q), true, q);
  assert.equal(found(['A soft\u00adhyphen and a zero\u200bwidth space are not part of the words here'], 'a softhyphen and a zerowidth space are not part of the words'), true);
  assert.equal(found(['x \u2013 y \u2014 z are three different letters in this long sentence'], 'x - y - z are three different letters in this long sentence'), true);
  assert.equal(found(['The pretrained model and the pre-trained model are one thing here, as we say'], 'the pre-trained model and the pretrained model are one thing here'), true);
});
test('a quote may not start or end inside a word or a number', () => {
  const EDGES = [
    [sent('12 500'), 'reported value in the study was 12', false],
    [sent('12 500'), '500 on the held out test set', false],
    [sent('12 500'), 'reported value in the study was 12 500', true],
    [sent('\u2212 3 points'), '3 points on the held out test set', false],
    [sent('\u2212 3 points'), 'was \u2212 3 points on the held out test set', true],
    [sent('.5'), '5 on the held out test set', false],
    [sent('0.5'), '5 on the held out test set', false],
    [sent('12.5%'), 'reported value in the study was 12', false],
    [sent('12.5%'), 'reported value in the study was 12.5', false],
    [sent('12.5%'), 'reported value in the study was 12.5%', true],
    [sent('\u2212(3)'), '3) on the held out test set', false],
    [sent('\u2212x'), 'x on the held out test set', false],
    [sent('$5'), '5 on the held out test set', false],
    [sent('12/5'), '5 on the held out test set', false],
    [sent('10\u2075'), 'reported value in the study was 10', false],
    [sent('10\u2075'), '5 on the held out test set', false],
    [sent('x'), 'ported value in the study was x on the held', false],
    ['we study a non-trivial extension of the method here', 'trivial extension of the method here', false],
    ['we study a non-trivial extension of the method here', 'we study a non', false],
    ['we study a non-trivial extension of the method here', 'non-trivial extension of the method here', true],
    ['we study a non-trivial extension of the method here', 'nontrivial extension of the method here', true],
    ['a model that is unable to learn the task from few examples', 'able to learn the task from few examples', false],
    ['we study the weights, but the well\u2014known result is old', 'known result is old', false], // a dash between two letters is a hyphen inside a word
  ];
  for (const [page, quote, ok] of EDGES) assert.equal(found([page], quote), ok, `${quote}`);
});
test('Arabic is quoted at word boundaries', () => {
  const ar = ['\u0642\u0645\u0646\u0627 \u0628\u062a\u062c\u0645\u064a\u062f \u0623\u0648\u0632\u0627\u0646 \u0627\u0644\u0646\u0645\u0648\u0630\u062c \u0627\u0644\u0645\u062f\u0631\u0628 \u0645\u0633\u0628\u0642\u0627 \u0648\u0625\u0636\u0627\u0641\u0629 \u0645\u0635\u0641\u0648\u0641\u0627\u062a \u0645\u0646\u062e\u0641\u0636\u0629 \u0627\u0644\u0631\u062a\u0628\u0629'];
  assert.equal(found(ar, ar[0].slice(5)), true);
  assert.equal(found(ar, ar[0].slice(6)), false);
  assert.equal(found(ar, ar[0].slice(0, -1)), false);
});
test('a property: one changed, removed or added digit, sign or letter is never found', () => {
  let seed = 20261219;
  const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
  const words = ['the', 'model', 'reached', 'accuracy', 'of', 'after', 'training', 'with', 'rank', 'weights', 'frozen', 'and', 'loss', 'fell', 'by'];
  const nums = ['12', '3.5', '0.05', '1,000', '45', '7', '\u22123', '10^5', '99.9%', '$20', '8 \u00d7 8'];
  const ops = ['<', '>', '=', '\u2264', '\u2265', '+', '/', '\u00b1'];
  const SIGNS = '<>=\u2264\u2265\u2260+-\u2212/\u00b1\u00d7$%^()';
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  let tried = 0;
  for (let n = 0; n < 400; n++) {
    const parts = [];
    for (let k = 0; k < 9; k++) {
      parts.push(words[rnd(words.length)]);
      if (rnd(2)) parts.push(nums[rnd(nums.length)]);
      if (rnd(3) === 0) parts.push(ops[rnd(ops.length)]);
    }
    const quote = parts.join(' ');
    const page = ['Some earlier text of the paper. ' + quote + ' And more text follows here.'];
    assert.equal(found(page, quote), true, quote);
    const chars = [...quote];
    const keptAt = [];
    chars.forEach((c, i) => { if (/[0-9a-z]/.test(c) || SIGNS.includes(c)) keptAt.push(i); });
    const i = keptAt[rnd(keptAt.length)];
    const c = chars[i];
    const pool = /[0-9]/.test(c) ? '0123456789' : /[a-z]/.test(c) ? letters : SIGNS;
    let other = pool[rnd(pool.length)];
    if (other === c) other = pool[(pool.indexOf(c) + 1) % pool.length];
    const variants = [chars.slice(0, i).concat(other, chars.slice(i + 1)), chars.slice(0, i).concat(chars.slice(i + 1)), chars.slice(0, i).concat(other, chars.slice(i))]
      .map((v) => v.join(''));
    // Removing the first or last kept character leaves a true part of the text.
    if (i === keptAt[0] || i === keptAt[keptAt.length - 1]) variants.splice(1, 1);
    for (const v of variants) {
      if (v.replace(/\s+/g, ' ').trim() === quote) continue;
      tried++;
      assert.equal(found(page, v), false, `quote ${JSON.stringify(quote)} changed to ${JSON.stringify(v)}`);
    }
  }
  assert.ok(tried > 1000);
});

// A hostile paper must not block the core, or take it down.
const timed = (fn) => { const t = Date.now(); const r = fn(); return { ms: Date.now() - t, r }; };
const PDF = () => fs.readFileSync(TWO_PAGES);
test('a PDF child that hangs is killed, gives [] and the event loop keeps running', async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks++; }, 20);
  const started = Date.now();
  const pages = await pdfToPagesWith(PDF(), { timeoutMs: 500, script: path.join(FIXTURES, 'hang-child.js') });
  clearInterval(timer);
  assert.deepEqual(pages, []);
  assert.ok(Date.now() - started < 5000);
  assert.ok(ticks >= 5, `the event loop was blocked (${ticks} ticks)`);
});
test('a PDF child that crashes, one that writes too much, one that is missing: all give []', async () => {
  assert.deepEqual(await pdfToPagesWith(PDF(), { script: path.join(FIXTURES, 'crash-child.js') }), []);
  const t = Date.now();
  assert.deepEqual(await pdfToPagesWith(PDF(), { script: path.join(FIXTURES, 'flood-child.js'), maxOutput: 1e6 }), []);
  assert.ok(Date.now() - t < 20000);
  assert.deepEqual(await pdfToPagesWith(PDF(), { script: path.join(FIXTURES, 'nope.js') }), []);
});
test('a PDF over 40 MB is refused before a process starts; at most 2 run at a time', async () => {
  const t = Date.now();
  assert.deepEqual(await pdfToPagesWith(Buffer.alloc(41 * 1024 * 1024, 1)), []);
  assert.ok(Date.now() - t < 1000);
  const all = await Promise.all([1, 2, 3, 4, 5].map(() => pdfToPages(PDF())));
  assert.ok(all.every((p) => p.length === 2));
});
test('a PDF is read up to the page and character limits', async () => {
  assert.equal((await pdfToPagesWith(PDF(), { maxPages: 1 })).length, 1);
  assert.equal((await pdfToPagesWith(PDF(), { maxChars: 10 })).length, 1);
  assert.equal((await pdfToPagesWith(PDF(), { maxChars: 10 }))[0].length, 10);
});
test('the PDF reader is given the character maps for Chinese, Japanese and Korean', () => {
  const dir = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'cmaps');
  assert.ok(fs.existsSync(path.join(dir, 'UniJIS-UTF16-H.bcmap')));
  assert.match(fs.readFileSync(path.join(__dirname, '..', '..', 'packages', 'core', 'src', 'research', 'pdf-child.js'), 'utf8'), /cMapUrl: cmaps, cMapPacked: true/);
});
test('hostile HTML is read in linear time', () => {
  const cases = {
    '5 million <': '<'.repeat(5e6),
    '<script without end': '<script'.repeat(6e5),
    '<p without end': '<p'.repeat(2.5e6),
    '<!-- without end': '<!--'.repeat(1.2e6),
    '&a': '&a'.repeat(2.5e6),
    '<script> without end': '<script>'.repeat(6e5),
    '5 million letters, no white space': 'x'.repeat(5e6),
    'many sup': '<sup>'.repeat(1e6),
  };
  for (const [name, html] of Object.entries(cases)) {
    const { ms } = timed(() => htmlToPages(html));
    assert.ok(ms < 2000, `${name} took ${ms} ms`);
    console.log(`  html ${name}: ${ms} ms`);
  }
  assert.ok(htmlToPages('<p>' + 'x '.repeat(4e6) + '</p>').join('').length <= 5e6);
});
test('HTML: inline tags add nothing, sup and sub leave a mark, more entities are decoded', () => {
  const text = htmlToPages('<p>It was un<b>able</b> to learn <em>the</em> task, and 10<sup>5</sup> x<sub>i</sub> &le; 3 &ne; 4 &minus;1 &plusmn;2 &times;5 &ndash; &hellip; &ldquo;a&rdquo;</p><p>next</p>').join(' ');
  assert.match(text, /unable to learn the task/);
  assert.match(text, /10\^5 x_i/);
  assert.match(text, /\u2264 3 \u2260 4 \u22121 \u00b12 \u00d75 \u2013 \u2026 \u201ca\u201d/);
  assert.equal(found(htmlToPages('<p>We study that an agent is un<b>able</b> to learn the task from few examples</p>'), 'able to learn the task from few examples'), false);
  assert.equal(found(htmlToPages('<p>The reported value in the study was 10<sup>5</sup> on the test set</p>'), 'The reported value in the study was 105 on the test set'), false);
});
test('findQuote limits: refused with a reason, and fast', () => {
  const long = 'word '.repeat(500);
  assert.match(findQuote([long], long).why, /too long/);
  const big = ['a'.repeat(5e6 / 2), 'b'.repeat(5e6 / 2 + 10)];
  const r = findQuote(big, 'the quote is long enough to count');
  assert.equal(r.ok, false);
  assert.match(r.why, /too long to check/);
  // 5 million characters, a quote of 2,000 that nearly matches everywhere
  const page = ['a'.repeat(5e6 - 10)];
  const quote = 'a'.repeat(1999) + 'b';
  let x = timed(() => findQuote(page, quote));
  assert.equal(x.r.ok, false);
  assert.ok(x.ms < 8000, `5 million characters took ${x.ms} ms`);
  console.log(`  findQuote on 5 million characters: ${x.ms} ms`);
  x = timed(() => findQuote(page, quote));
  assert.ok(x.ms < 1500, `a second quote on the same pages took ${x.ms} ms`);
  console.log(`  second quote on the same pages: ${x.ms} ms`);
  // 100,000 alternating combining marks, in a page and in a quote
  const marks = 'e' + '\u0301\u0316'.repeat(50000);
  x = timed(() => findQuote(['some text of the paper ' + marks + ' and more text follows'], 'some text of the paper e'));
  assert.ok(x.ms < 2000, `combining marks took ${x.ms} ms`);
  x = timed(() => findQuote(['some text of the paper and more text follows'], 'some text of the paper ' + marks));
  assert.ok(x.ms < 2000);
  x = timed(() => findQuote(['\u200b-'.repeat(2.4e6)], 'the quote is long enough to count'));
  assert.ok(x.ms < 8000, `ignorable characters took ${x.ms} ms`);
  x = timed(() => findQuote(['.'.repeat(5e6 - 1)], 'the quote is long enough to count'));
  assert.ok(x.ms < 8000, `5 million dots took ${x.ms} ms`);
});
test('the prepared pages are not used again after the array changed', () => {
  const pages = ['The model uses a low rank update of the weights in every layer.'];
  assert.equal(found(pages, 'model uses a low rank update of the weights'), true);
  pages[0] = 'The model uses a high rank update of the weights in every layer.';
  assert.equal(found(pages, 'model uses a low rank update of the weights'), false);
  pages.push('and another page');
  assert.equal(found(pages, 'model uses a high rank update of the weights in every layer and another page'), true);
});
