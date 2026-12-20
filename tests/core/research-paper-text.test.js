'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { htmlToPages, pdfToPages, pdfToPagesWith, findQuote } = require('../../packages/core/src/research/paper-text');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'papers');
const TWO_PAGES = path.join(FIXTURES, 'two-pages.pdf');

test('a number stays with its multiplier over a line break', () => {
  const lead = 'The number of examples was 3';
  assert.equal(findQuote([lead + '\n万'], lead).ok, false);
  const tail = '万 examples in the training set';
  assert.equal(findQuote(['3\n' + tail], tail).ok, false);
});

test('HTML scripts stay separate through formatting and long spaces take linear time', () => {
  const start = performance.now();
  const pages = htmlToPages('a' + ' '.repeat(50000) + 'x<sup>2</sup><!-- note --><b>3</b>');
  assert.ok(performance.now() - start < 1500);
  assert.deepEqual(pages, ['a x^2 3']);
  assert.deepEqual(htmlToPages('x<sub>i</sub><i>j</i>'), ['x_i j']);
});
test('soft hyphens at the end take linear time', () => {
  const start = performance.now();
  assert.equal(findQuote(['a' + '\u00ad'.repeat(4e6)], 'some text long enough to count').ok, false);
  assert.ok(performance.now() - start < 2000);
});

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
    'we freeze the pretrained weights which were learned the model\'s update stays lowrank and generalise well',
    'We freeze the pre-trained weights, which were "learned"; the model\'s update stays low-rank, and generalise well',
    'WE FREEZE THE PRE-TRAINED WEIGHTS WHICH WERE LEARNED THE MODEL\u2019S UPDATE STAYS LOW-RANK AND GENERALISE WELL',
    'We   freeze the pre-trained weights, which were learned; the model\u2019s update stays low-rank, and generalise\n\nwell',
  ]) assert.equal(found(page, q), true, q);
  assert.equal(found(['A soft\u00adhyphen and a zero\u200bwidth space are not part of the words here'], 'a softhyphen and a zerowidth space are not part of the words'), true);
  assert.equal(found(['x \u2013 y \u2014 z are three different letters in this long sentence'], 'x - y \u2014 z are three different letters in this long sentence'), true);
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
    ['in this paper we study a non-trivial extension of the method here', 'in this paper we study a non', false],
    ['we study a non-trivial extension of the method here', 'non-trivial extension of the method here', true],
    ['we study a non-trivial extension of the method here', 'nontrivial extension of the method here', true],
    ['a model that is unable to learn the task from few examples', 'able to learn the task from few examples', false],
    ['we study the weights, but the well\u2014known result is very old and often tested', 'known result is very old and often tested', true], // an em dash separates words
  ];
  for (const [page, quote, ok] of EDGES) assert.ok(!/too short/.test(findQuote([page], quote).why), `too short to test anything: ${quote}`);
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

// Round 2: characters that stay, edges as a list of safe places, dashes, line breaks.
const DIFFERENT_2 = [
  ['12\u00ad15', '1215'], ['12\u200b15', '1215'], ['\uf02d3', '3'], ['1\u20642', '12'], ['x\u2062y', 'xy'], ['a\u0001b', 'ab'],
  ['2\u1d4f', '2k'], ['X\u1d40', 'XT'], ['5\u2460', '51'], ['1\u00bd', '11/2'], ['\u2122', 'TM'], ['\u2113', 'l'],
  ['x\u2212y', 'xy'], ['x-y', 'xy'], ['x\u2013y', 'xy'], ['layer\u2014which', 'layerwhich'], ['not,able', 'notable'],
  ["we're", 'were'], ["model's", 'models'], ['a.b', 'ab'], ['not;able', 'notable'], ['5 \u20ac', '5'], ['1.2 \u00d7 10\u2075', '1.2'],
  ['GPT-4', 'GPT4'], ['\u2212\u2212 3', '3'],
];
test('round 2: characters that stay, and dashes and punctuation inside words', () => {
  for (const [a, b] of DIFFERENT_2) {
    assert.equal(found([sent(a)], sent(b)), false, `page ${JSON.stringify(a)} quote ${JSON.stringify(b)}`);
    assert.equal(found([sent(b)], sent(a)), false, `page ${JSON.stringify(b)} quote ${JSON.stringify(a)}`);
  }
  const SAME_2 = [
    ['pre-trained', 'pretrained'], ['pre\u2013trained', 'pretrained'], ['layer\u2014which', 'layer \u2014 which'], ['layer \u2014 which', 'layer\u2014which'],
    ['GPT-\n4', 'GPT-4'], ['gener\u00ad\nalise', 'generalise'], ['soft\u00adhyphen', 'softhyphen'], ['zero\u200bwidth', 'zerowidth'],
    ['\u05e6\u05d4\u05f4\u05dc', '\u05e6\u05d4"\u05dc'], ['\u201cquoted\u201d', '"quoted"'], ['don\u2019t', "don't"], ['\ufb01nd', 'find'], ['\uff21\uff22', 'AB'],
    ['wait\u2026 what', 'wait... what'], ['a\u00a0b', 'a b'], ['\ud835\udc00\ud835\udc01', 'AB'], ['\u0627\ufe8d', '\u0627\u0627'],
  ];
  for (const [a, b] of SAME_2) assert.equal(found([sent(a)], sent(b)), true, `${JSON.stringify(a)} ${JSON.stringify(b)}`);
  assert.equal(found(['\u6211\u4eec\u51bb\u7ed3\u9884\u8bad\u7ec3\n\u6a21\u578b\u7684\u6743\u91cd\uff0c\u5e76\u5411\u6bcf\u4e00\u5c42\u6ce8\u5165\u4f4e\u79e9\u5206\u89e3'], '\u6211\u4eec\u51bb\u7ed3\u9884\u8bad\u7ec3\u6a21\u578b\u7684\u6743\u91cd\uff0c\u5e76\u5411\u6bcf\u4e00\u5c42\u6ce8\u5165\u4f4e\u79e9\u5206\u89e3'), true);
});
test('round 2: the edges of a match are a list of safe places', () => {
  const E = [
    [sent('1.2 \u00d7 10\u2075'), 'reported value in the study was 1.2', false],
    [sent('5 \u20ac'), 'reported value in the study was 5', false],
    [sent('\u2212 $5'), '$5 on the held out test set', false],
    [sent('\u2212 .5'), '.5 on the held out test set', false],
    [sent('\u2212 (3)'), '(3) on the held out test set', false],
    [sent('\u2213 3'), '3 on the held out test set', false],
    [sent('\u2212(3)'), '3) on the held out test set', false],
    [sent('\u2212 x'), 'x on the held out test set', false],
    [sent('\u2212x'), 'x on the held out test set', false],
    [sent('a - bit'), 'bit on the held out test set', true],
    [sent('a \u2013 bit'), 'bit on the held out test set', true],
    [sent('a \u2014 bit'), 'bit on the held out test set', true],
    [sent('p < 5'), '5 on the held out test set', false],
    ['in all runs we use weights\u0301 and more words here', 'in all runs we use weights', false],
    ['in all runs we use weights\u00b2 and more words here', 'in all runs we use weights', false],
    ['in all runs we use weights^2 and more words here', 'in all runs we use weights', false],
    ['in all runs we use weights_i and more words here', 'in all runs we use weights', false],
    ["in all runs we use the model's weights and more", 'in all runs we use the model', false],
    ['in all runs we use the model$ weights and more', 'in all runs we use the model', false],
    ['in all runs we use the model% weights and more', 'in all runs we use the model', false],
    ['in all runs we use the model\u2031 weights and more', 'in all runs we use the model', false],
    ['in all runs we use the model-based weights and more', 'in all runs we use the model', false],
    ['in all runs we use the model/weights and more words', 'in all runs we use the model', false],
    ['as it was clearly shown by Smith[3] and others in the study', 'as it was clearly shown by Smith', true],
    ['as it was clearly shown by Smith(2020) and others in the study', 'as it was clearly shown by Smith', true],
    ['as it was clearly shown by Smith12(3) and others in the study', 'as it was clearly shown by Smith12', false],
    ['as it was clearly shown by the layer\u2014which is frozen', 'as it was clearly shown by the layer', true],
    ['as it was clearly shown by the layer\u2014which is frozen', 'which is frozen and so on', false],
    ['as it was clearly shown by the layer\u2014which is frozen here for all steps', 'which is frozen here for all steps', true],
    ['as it was clearly shown by the layer \u2014 which is frozen here for all steps', 'which is frozen here for all steps', true],
    ['in all runs we use the BERT\u6a21\u578b for all our experiments here', '\u6a21\u578b for all our experiments here', true],
    ['we all use the very same \u6a21\u578b\u6a21\u578bBERT for all our experiments here', 'we all use the very same \u6a21\u578b\u6a21\u578b', true],
    ['\u6a21\u578bBERT\u6a21\u578b for all our experiments here we use', 'BERT\u6a21\u578b for all our experiments here', true],
    ['the total number of runs here is 12 and then 5 and then 7 follow here', 'the total number of runs here is 12', true],
    ['the total number of runs here is 12, 5, and then 7 follow here', 'the total number of runs here is 12', true],
    ['the total number of runs here is 12,5 and then 7 follow here', 'the total number of runs here is 12', false],
    ['it was very clearly (see 12) and then more words follow here', 'it was very clearly (see 12)', true],
    ['it was very clearly "quoted" and then more words follow here', 'it was very clearly "quoted"', true],
    ['we fine-tune the pre-\ntrained model for words here', 'trained model for words here', false],
  ];
  for (const [page, quote, ok] of E) assert.ok(findQuote([page], quote).why !== 'quote is too short to prove anything (at least 20 letters and digits)', `too short to test anything: ${quote}`);
  for (const [page, quote, ok] of E) assert.equal(found([page], quote), ok, `${JSON.stringify(quote)} in ${JSON.stringify(page)}`);
});
const SENTENCES = [
  'LoRA freezes the pre-trained weights and injects trainable rank decomposition matrices [3].',
  'Accuracy rose from 71.4% to 78.9% (p < 0.01) on the held-out test set.',
  'We set \u03b1 = 0.5 and \u03b2 \u2265 0.1 for all experiments, following Smith et al. (2020).',
  'The model has 175B parameters; training took 3.14 \u00d7 10\u00b2\u00b3 FLOPs.',
  'Results are reported as mean \u00b1 std over 5 seeds (n = 5).',
  'The learning rate was swept over 1e-4 to 1e-3, and 3e-4 worked best.',
  'Fine-tuning all layers is memory-intensive: see Table 2, rows 3\u20135, for details.',
  'The method generalises well \u2014 even to unseen tasks \u2014 without any extra data.',
  'In Section 4.2, we show that rank r = 8 suffices (Figure 3).',
  'Latency dropped by 2.5\u00d7 on a single GPU (an NVIDIA A100 with 40 GB).',
  'The dataset contains 1,024 examples, of which 12.5% were held out.',
  '\u201cWe find that low-rank updates are enough,\u201d the authors write.',
  'Equation (7) shows that the gradient is bounded by \u03b5 > 0.',
  'The perplexity was 5.2 versus 5.9 for the baseline, a gap of 0.7.',
  'Each layer uses H = 12 heads and d = 768 hidden units.',
  'See Vaswani et al. [12] and Devlin et al. [4] for the architecture.',
  'The cost is O(n\u00b2) in the sequence length but O(n) in memory.',
  'Temperature was set to 0.7 and top-p to 0.95 at inference time.',
  'Adding 0.5% noise reduced accuracy by 3 points (from 91 to 88).',
  '\u05d0\u05e0\u05d7\u05e0\u05d5 \u05de\u05e7\u05e4\u05d9\u05d0\u05d9\u05dd \u05d0\u05ea \u05d4\u05de\u05e9\u05e7\u05dc\u05d9\u05dd \u05d4\u05de\u05d0\u05d5\u05de\u05e0\u05d9\u05dd \u05de\u05e8\u05d0\u05e9 \u05d5\u05de\u05d5\u05e1\u05d9\u05e4\u05d9\u05dd \u05de\u05d8\u05e8\u05d9\u05e6\u05d5\u05ea \u05d1\u05d3\u05e8\u05d2\u05d4 \u05e0\u05de\u05d5\u05db\u05d4.',
  '\u6211\u4eec\u51bb\u7ed3\u9884\u8bad\u7ec3\u6a21\u578b\u7684\u6743\u91cd\uff0c\u5e76\u5411\u6bcf\u4e00\u5c42\u6ce8\u5165\u53ef\u8bad\u7ec3\u7684\u4f4e\u79e9\u5206\u89e3\u77e9\u9635\u3002',
  '\u79c1\u305f\u3061\u306f\u4e8b\u524d\u5b66\u7fd2\u6e08\u307f\u306e\u91cd\u307f\u3092\u56fa\u5b9a\u3057\u3001\u4f4e\u30e9\u30f3\u30af\u306e\u884c\u5217\u3092\u5404\u5c64\u306b\u6ce8\u5165\u3059\u308b\u3002',
  'The weights W \u2208 \u211d^{d\u00d7k} are decomposed as W = BA, where B \u2208 \u211d^{d\u00d7r}.',
  'Training cost about $4,500 or \u20ac4,100 per run, a 30% saving.',
  'The gener-\nalisation gap shrinks as the pre-\ntrained model grows larger (see footnote\u00b9).',
];
test('25 ordinary sentences in the style of real papers are found when copied correctly', () => {
  assert.equal(SENTENCES.length, 25);
  for (const s of SENTENCES) {
    const page = ['Some earlier text of the paper. ' + s + ' Some later text follows here.'];
    assert.equal(found(page, s), true, s);
    assert.equal(found(page, s.replace(/-\n/g, '-').replace(/\n/g, ' ')), true, s);
  }
});
test('a property: a piece of a sentence is found only when it starts and ends at a safe place', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % n; };
  const VOC = ['model', 'reached', 'accuracy', 'weights', 'Smith,', '(see', 'data)', '[3]', '12', '3.5', '1,000', '95%', '\u22123', '$5', '\u20ac20', '10\u2075',
    '\u00d7', '<', '=', '\u2212', '\u00b1', '+', 'of', 'the', 'training', 'after', 'rank,', 'with', 'about', 'and', 'loss', '(3)', '.5', '-', '\u2014', 'x'];
  const digit = /\p{N}/u;
  const dashOrSign = /[\p{Pd}\p{Sm}\u2212+]/u;
  const prefix = 'Some earlier text of the paper.'.split(' ');
  const suffix = 'Later text follows here.'.split(' ');
  let foundCount = 0;
  let refusedCount = 0;
  for (let n = 0; n < 3000; n++) {
    const body = [];
    for (let k = 0; k < 14; k++) body.push(VOC[rnd(VOC.length)]);
    const all = prefix.concat(body, suffix);
    const a = prefix.length + rnd(8);
    const b = a + 4 + rnd(Math.max(1, prefix.length + body.length - a - 3));
    if (b > prefix.length + body.length) continue;
    const piece = all.slice(a, b);
    const quote = piece.join(' ');
    if ((quote.match(/\p{L}/gu) || []).length < 20) continue;
    const L = all[a - 1];
    const T = piece[0];
    const E = piece[piece.length - 1];
    const R = all[b];
    const lastL = L[L.length - 1];
    let startSafe;
    const startsGroup = /^[\p{N}\p{Sc}.,(\[{)\]}"'\u201c]/u.test(T);
    if (/^\p{L}/u.test(T)) startSafe = lastL !== '\u2212';
    else if (startsGroup) startSafe = /\p{L}/u.test(lastL) || '.,;:!?)]}'.includes(lastL) || L === '\u2014';
    else startSafe = !(digit.test(lastL) || dashOrSign.test(lastL));
    const lastE = E[E.length - 1];
    let endSafe = true;
    if (digit.test(lastE)) endSafe = /^[\p{L}.,;:!?()\[\]{}"'\u201c\u201d\u2014]/u.test(R[0]);
    const expected = startSafe && endSafe;
    const page = [all.join(' ')];
    assert.equal(found(page, quote), expected, `${JSON.stringify(quote)} in ${JSON.stringify(all.join(' '))}`);
    if (expected) foundCount++; else refusedCount++;
  }
  assert.ok(foundCount > 200 && refusedCount > 50, `${foundCount} found, ${refusedCount} refused`);
});

// Never slow.
test('round 2: no input makes the preparation slow', () => {
  let x = timed(() => findQuote(['a' + '\uff9e\u0301'.repeat(200000) + ' and more text of the paper'], 'the quote is long enough to count'));
  assert.ok(x.ms < 1000, `${x.ms} ms`);
  console.log(`  200,000 halfwidth voiced marks plus acute: ${x.ms} ms`);
  // every code point that becomes a combining mark under NFKC is cut in runs
  const becomes = [];
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const ch = String.fromCodePoint(cp);
    if (!/^\p{M}/u.test(ch.normalize('NFKC'))) continue;
    becomes.push(ch);
  }
  assert.ok(becomes.includes('\uff9e') && becomes.includes('\uff9f'));
  const t = Date.now();
  for (const ch of becomes) {
    const r = findQuote(['a' + ch.repeat(300) + ' and more text of the paper'], 'the quote is long enough to count');
    assert.equal(r.ok, false);
  }
  assert.ok(Date.now() - t < 20000, `${becomes.length} code points took ${Date.now() - t} ms`);
  console.log(`  ${becomes.length} code points that become marks: ${Date.now() - t} ms`);
  x = timed(() => findQuote(['x'], 'y'.repeat(8001)));
  assert.ok(x.ms < 50 && /too long/.test(x.r.why));
  // 5 million characters with more than 20,000 different code points
  let big = '';
  for (let i = 0; i < 5e6 / 8; i++) big += String.fromCodePoint(0x4e00 + (i % 25000)).repeat(1) + 'abcdefg';
  x = timed(() => findQuote([big.slice(0, 5e6)], 'the quote is long enough to count'));
  assert.ok(x.ms < 2000, `5M with 25,000 code points took ${x.ms} ms`);
  console.log(`  5 million characters, 25,000 different code points: ${x.ms} ms`);
});

// PDF text: raised and lowered text, and a child that ends by itself.
test('a PDF with a raised and a lowered character reads 10^5 and x_i', async () => {
  const pages = await pdfToPages(fs.readFileSync(path.join(FIXTURES, 'script.pdf')));
  assert.equal(pages.length, 1);
  assert.match(pages[0], /Value 10\^5 and x_i end of line\./);
  assert.equal(found(pages, 'Value 10^5 and x_i end of line.'), true);
  assert.equal(found(pages, 'Value 105 and xi end of line.'), false);
});
test('a child that blocks forever ends itself, from another thread', async () => {
  const { spawn } = require('node:child_process');
  const t = Date.now();
  const code = await new Promise((resolve) => {
    const c = spawn(process.execPath, [path.join(FIXTURES, 'guard-child.js')], { stdio: 'ignore', windowsHide: true });
    c.on('close', (k) => resolve(k));
  });
  assert.ok(Date.now() - t < 5000, `${Date.now() - t} ms`);
  assert.notEqual(code, 0);
  assert.ok(Date.now() - t >= 300, 'it must have run until its own limit');
});
test('HTML round 2: comments and other tags add nothing, </sup> leaves a mark, entities have no prototype', () => {
  const j = (h) => htmlToPages(h).join(' ');
  assert.match(j('<p>un<!-- note -->able</p>'), /unable/);
  assert.match(j('<p>un<strike>able</strike> and un<nobr>able</nobr></p>'), /unable and unable/);
  assert.match(j('<p>x<sup>2</sup>y and x<sub>i</sub>j, then 10<sup>5</sup>.</p>'), /x\^2 y and x_i j, then 10\^5\./);
  assert.match(j('<p>&constructor; &__proto__; &toString; &amp;</p>'), /&constructor; &__proto__; &toString; &/);
});

// Round 3
test('round 3: soft hyphens, zero-width characters, white space and hyphens in long runs stay linear', () => {
  const cases = {
    'a + 4M soft hyphens + 1': 'a' + '\u00ad'.repeat(4e6) + '1',
    'a + 4M zero-width spaces + 1': 'a' + '\u200b'.repeat(4e6) + '1',
    'a + 4M spaces + 1': 'a' + ' '.repeat(4e6) + '1',
    'a + 4M hyphens + 1': 'a' + '-'.repeat(4e6) + '1',
    'a + 4M hyphens and soft hyphens': 'a' + '-\u00ad'.repeat(2e6) + '1',
    'a + 5,990 soft hyphens + 1 + newline, to 5M': ('a' + '\u00ad'.repeat(5990) + '1\n').repeat(Math.floor(5e6 / 5993)),
  };
  for (const [name, text] of Object.entries(cases)) {
    const x = timed(() => findQuote([text], 'the quote is long enough to count'));
    assert.ok(x.ms < 2000, `${name} took ${x.ms} ms`);
    console.log(`  ${name}: ${x.ms} ms`);
  }
});
test('round 3: HTML table cells are separate; formulas get ^ _ /; annotations are left out', () => {
  const j = (h) => htmlToPages(h).join(' ');
  assert.match(j('<table><tr><td>12</td><td>5</td></tr></table>'), /12 5/);
  assert.match(j('<p>un<abbr>able</abbr> <nobr>to</nobr> <strike>learn</strike> <time>now</time> <q>x</q></p>'), /unable to learn now x/);
  assert.match(j('<p>a<label>b</label>c <input>d</p>'), /a b c d/);
  assert.match(j('<math><msup><mi>x</mi><mn>2</mn></msup></math>'), /\bx\^2\b/);
  assert.match(j('<math><msub><mi>x</mi><mi>i</mi></msub></math>'), /\bx_i\b/);
  assert.match(j('<math><msubsup><mi>x</mi><mi>i</mi><mn>2</mn></msubsup></math>'), /\bx_i\^2\b/);
  assert.match(j('<math><mover><mi>x</mi><mo>^</mo></mover><munder><mi>y</mi><mi>k</mi></munder></math>'), /x\^\^ ?y_k/);
  assert.match(j('<math><mfrac><mi>a</mi><mi>b</mi></mfrac></math>'), /\ba\/b\b/);
  assert.match(j('<math><mi>a</mi><mo>+</mo><mi>b</mi></math>'), /a \+ b/);
  const t = j('<math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^{2} secret</annotation></semantics></math><p>after</p>');
  assert.ok(!/secret|x\^\{2\}/.test(t) && /after/.test(t), t);
  const t2 = j('<math><semantics><mi>x</mi><annotation-xml encoding="MathML-Content"><apply><power/>hidden</apply></annotation-xml></semantics></math><p>after</p>');
  assert.ok(!/hidden/.test(t2) && /after/.test(t2), t2);
});
test('round 3: edges past white space are lists of safe neighbours', () => {
  const lead = 'the total number of runs here was';
  const E = [
    // the match ends in a digit: only a letter, . , ; : ! ?, a bracket, a quotation mark, an em dash or the end may follow
    [`${lead} 12 - and more words`, `${lead} 12`, false],
    [`${lead} 12 $5 and more words`, `${lead} 12`, false],
    [`${lead} 12 % and more words`, `${lead} 12`, false],
    [`${lead} 12 = 3 and more words`, `${lead} 12`, false],
    [`${lead} 12 < 3 and more words`, `${lead} 12`, false],
    [`${lead} 12 \u00d7 3 and more words`, `${lead} 12`, false],
    [`${lead} 12 /3 and more words`, `${lead} 12`, false],
    [`${lead} 12 ^2 and more words`, `${lead} 12`, false],
    [`${lead} 12 apples and more words`, `${lead} 12`, true],
    [`${lead} 12 . And more words`, `${lead} 12`, true],
    [`${lead} 12 , and more words`, `${lead} 12`, true],
    [`${lead} 12 (see) and more words`, `${lead} 12`, true],
    [`${lead} 12 [3] and more words`, `${lead} 12`, true],
    [`${lead} 12 "x" and more words`, `${lead} 12`, true],
    [`${lead} 12 \u2014 and more words`, `${lead} 12`, true],
    [`${lead} 12`, `${lead} 12`, true],
    // the match ends in a letter: anything but ^ _ a superscript, a subscript or the code's marks
    [`${lead} x ^2 and more words`, `${lead} x`, false],
    [`${lead} x _i and more words`, `${lead} x`, false],
    [`${lead} x \u00b2 and more words`, `${lead} x`, false],
    [`${lead} x \u2082 and more words`, `${lead} x`, false],
    [`${lead} x = 3 and more words`, `${lead} x`, true],
    [`${lead} x 3 and more words`, `${lead} x`, true],
    [`${lead} x \u2212 3 and more words`, `${lead} x`, true],
    // the match starts with a digit, currency, point, bracket or quotation mark
    [`${lead} \u2014 3 apples in all the long time`, '3 apples in all the long time', true],
    [`${lead}\u20143 apples in all the long time`, '3 apples in all the long time', false],
    [`${lead} \u2212 3 apples in all the long time`, '3 apples in all the long time', false],
    [`${lead} \u00d7 3 apples in all the long time`, '3 apples in all the long time', false],
    [`${lead} = 3 apples in all the long time`, '3 apples in all the long time', false],
    [`${lead} % 3 apples in all the long time`, '3 apples in all the long time', false],
    [`${lead} $ 3 apples in all the long time`, '3 apples in all the long time', false],
    [`${lead} 12 3 apples in all the long time`, '3 apples in all the long time', false],
    [`${lead} a 3 apples in all the long time`, '3 apples in all the long time', true],
    [`${lead} a. 3 apples in all the long time`, '3 apples in all the long time', true],
    [`${lead} a) 3 apples in all the long time`, '3 apples in all the long time', true],
    [`${lead} a: (3 apples in all the long time)`, '(3 apples in all the long time)', true],
    [`${lead} \u2212 (3 apples in all the long time)`, '(3 apples in all the long time)', false],
    [`${lead} \u2212 "3 apples in all the long time"`, '"3 apples in all the long time"', false],
    [`${lead} a "3 apples in all the long time"`, '"3 apples in all the long time"', true],
    [`${lead} $3 apples in all the long time`, '$3 apples in all the long time', true],
    [`${lead} \u2212 $3 apples in all the long time`, '$3 apples in all the long time', false],
    [`${lead} \u2212 .5 apples in all the long time`, '.5 apples in all the long time', false],
    ['3 apples in all the long time', '3 apples in all the long time', true],
    // starts with a letter: as in round 2
    [`${lead} \u2212 x apples in all the long time`, 'x apples in all the long time', false],
    [`${lead} - x apples in all the long time`, 'x apples in all the long time', true],
  ];
  for (const [page, quote, ok] of E) assert.ok(!/too short/.test(findQuote([page], quote).why), `too short: ${quote}`);
  for (const [page, quote, ok] of E) assert.equal(found([page], quote), ok, `${JSON.stringify(quote)} in ${JSON.stringify(page)}`);
});
test('round 3: small rules', () => {
  const zh = (s) => [s];
  assert.equal(found(zh('\u6211\u4eec\u4f7f\u7528\u6a21\u578b\uff0c\n\u6743\u91cd\u88ab\u51bb\u7ed3\u5e76\u4e14\u4fdd\u6301\u4e0d\u53d8\u800c\u4e14\u53ea\u8bad\u7ec3\u5f88\u5c11\u7684\u53c2\u6570'), '\u6211\u4eec\u4f7f\u7528\u6a21\u578b\uff0c\u6743\u91cd\u88ab\u51bb\u7ed3\u5e76\u4e14\u4fdd\u6301\u4e0d\u53d8\u800c\u4e14\u53ea\u8bad\u7ec3\u5f88\u5c11\u7684\u53c2\u6570'), true);
  assert.equal(found(zh('\u6211\u4eec\u90fd\u7528BERT\n\u6a21\u578b\u6765\u505a\u5404\u79cd\u5404\u6837\u4e0d\u540c\u7684\u5b9e\u9a8c\u5e76\u4e14\u5f97\u5230\u5f88\u597d\u7684\u7ed3\u679c'), '\u6211\u4eec\u90fd\u7528BERT\u6a21\u578b\u6765\u505a\u5404\u79cd\u5404\u6837\u4e0d\u540c\u7684\u5b9e\u9a8c\u5e76\u4e14\u5f97\u5230\u5f88\u597d\u7684\u7ed3\u679c'), true);
  assert.equal(found(zh('\u6211\u4eec\u90fd\u7528BERT \u6a21\u578b\u6765\u505a\u5404\u79cd\u5404\u6837\u4e0d\u540c\u7684\u5b9e\u9a8c\u5e76\u4e14\u5f97\u5230\u5f88\u597d\u7684\u7ed3\u679c'), '\u6211\u4eec\u90fd\u7528BERT\u6a21\u578b\u6765\u505a\u5404\u79cd\u5404\u6837\u4e0d\u540c\u7684\u5b9e\u9a8c\u5e76\u4e14\u5f97\u5230\u5f88\u597d\u7684\u7ed3\u679c'), false);
  for (const [a, b] of [['12-\nlayer', '12-layer'], ['4-\nbit', '4-bit'], ['T5-\nbase', 'T5-base'], ['k-\nmeans', 'k-means'], ['3\u2013\n5', '3-5']]) {
    assert.equal(found([sent(a)], sent(b)), true, `${JSON.stringify(a)} = ${b}`);
  }
  assert.equal(found([sent('k-\nmeans')], sent('kmeans')), false);
  assert.equal(found([sent('12-\nlayer')], sent('12layer')), false);
  assert.equal(found(['in this paper we carefully study a 12-\nlayer model of the whole network'], 'in this paper we carefully study a 12-'), false);
  assert.equal(found(['in this paper we carefully study a 12-layer model of the whole network'], 'in this paper we carefully study a 12-'), false);
  const p = '\u4e3a\u4e86\u5b8c\u6210\u8fd9\u9879\u7814\u7a76\u6211\u4eec\u5728\u5b9e\u9a8c\u4e2d\u603b\u5171\u4f7f\u7528\u4e863\u4e07\u4e2a\u4e0d\u540c\u7684\u8bad\u7ec3\u6837\u672c';
  assert.equal(found([p], '\u4e3a\u4e86\u5b8c\u6210\u8fd9\u9879\u7814\u7a76\u6211\u4eec\u5728\u5b9e\u9a8c\u4e2d\u603b\u5171\u4f7f\u7528\u4e863'), false);
  assert.equal(found([p], '\u4e3a\u4e86\u5b8c\u6210\u8fd9\u9879\u7814\u7a76\u6211\u4eec\u5728\u5b9e\u9a8c\u4e2d\u603b\u5171\u4f7f\u7528\u4e863\u4e07'), true);
  assert.equal(found([p], '\u4e07\u4e2a\u4e0d\u540c\u7684\u8bad\u7ec3\u6837\u672c\u5e76\u4e14\u8fdb\u884c\u4e86\u5404\u79cd\u5404\u6837\u7684\u5b9e\u9a8c'), false);
  assert.equal(found([sent('5 \u00b5m')], sent('5 \u03bcm')), true);
  assert.equal(found([sent('5 \u03bcm')], sent('5 \u00b5m')), true);
});
test('a PDF with a minus and a digit in two fonts raised, and lowered: one mark per run', async () => {
  const pages = await pdfToPages(fs.readFileSync(path.join(FIXTURES, 'script2.pdf')));
  assert.equal(pages.length, 1);
  assert.match(pages[0], /Rate 10\^-5\s+per step/);
  assert.match(pages[0], /Value 87\.5_\+3 ok/);
  const again = await pdfToPages(fs.readFileSync(path.join(FIXTURES, 'script.pdf')));
  assert.match(again[0], /Value 10\^5 and x_i end of line\./);
});
