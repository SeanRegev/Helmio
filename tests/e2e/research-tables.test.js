// @ts-check
'use strict';
/** End-to-end: the job tables on the Plan and Research pages, against the dev mock core (which uses the real score function). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempHome, rmrf } = require('../core/helpers');
const { connectRpc, testEnv } = require('./helpers');
const { startMockCore } = require('../../packages/app/src/renderer/dev/mock-core');
const { launchApp } = require('../../packages/app/src/renderer/dev/cdp');
const { levelRow, weigh } = require('../../packages/core/src/orchestrate/choose');

const OUT = process.env.CC_SHOT_DIR || path.join(__dirname, '..', '..', 'test-results');
const ready = { claude: { ok: true, why: '' }, codex: { ok: true, why: '' } };
/** What the score function says for a level, as the table must show it. @param {number} level */
function expected(level) {
  const { pick, scores, lower } = weigh({ row: levelRow(null, level), tools: ready, usage: {} });
  const text = (/** @type {any} */ n) => (n < 1 ? n.toFixed(2) : n.toFixed(1));
  return { who: /** @type {any} */ (pick).tool === 'claude' ? 'Claude' : 'Codex', claude: text(scores.claude), codex: text(scores.codex), lower };
}
const ROW = `(() => { const r = document.querySelector('.rs-job'); if (!r) return null; const t = (s) => r.querySelector(s)?.textContent;
  return { who: t('.c-who strong'), claude: t('.c-claude .rs-num'), codex: t('.c-codex .rs-num'), lower: [...r.querySelectorAll('.lower')].map((c) => c.className.match(/c-(claude|codex)/)[1]).join() }; })()`;

/** Text that runs out of its cell, cells that overlap, and text under 4.5:1. */
const LOOK = `(() => {
  const rgba = (c) => { const p = (/rgba?\\(([^)]+)\\)/.exec(c) || [])[1]; if (!p) return [0, 0, 0, 0]; const n = p.split(/[ ,\\/]+/).filter(Boolean).map(Number); return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const bg = (el) => { const l = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3]) l.unshift(c); if (c[3] >= 1) break; } return l.reduce((b, c) => over(c, b), [255, 255, 255, 1]); };
  const seen = [...document.querySelectorAll('.rs-body :is(h2, h3, p, small, strong, th, dt, dd, .rs-num, .rs-badge, .rs-link, .btn)')].filter((e) => e.textContent.trim() && e.checkVisibility());
  const low = seen.map((e) => { const b = bg(e), a = lum(over(rgba(getComputedStyle(e).color), b)), z = lum(b); return [e.textContent.slice(0, 40), (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05)]; }).filter((x) => x[1] < 4.5);
  const bad = [];
  for (const tr of document.querySelectorAll('.rs-table tr')) {
    const cells = [...tr.children].filter((c) => c.checkVisibility());
    cells.forEach((c, i) => {
      if (c.scrollWidth > c.clientWidth + 1) bad.push(c.className + ' is cut: ' + c.textContent);
      if (i && cells[i - 1].getBoundingClientRect().right > c.getBoundingClientRect().left + 0.5) bad.push(cells[i - 1].className + ' overlaps ' + c.className);
    });
  }
  const body = document.querySelector('.rs-body');
  return { low, bad, sideways: body.scrollWidth > body.clientWidth + 1 };
})()`;

for (const [theme, size] of [['dark', '1024x768'], ['light', '1024x768'], ['dark', '1440x900']]) {
  test(`plan and research tables in ${theme} at ${size}: a new level changes the scores, and the started job keeps them`, { timeout: 90000 }, async (t) => {
    const home = tempHome();
    fs.writeFileSync(path.join(home, 'ui-settings.json'), JSON.stringify({ theme }));
    const mock = await startMockCore({ home, static: true });
    /** @type {any} */ let app;
    t.after(async () => { await app?.close(); await mock.close(); rmrf(home); });
    app = await launchApp({ env: testEnv({ ccHome: home }), size });
    const good = async (/** @type {string} */ what) => {
      await app.screenshot(path.join(OUT, `research-${what}-${theme}-${size}.png`));
      assert.deepEqual(await app.evaluate(LOOK), { low: [], bad: [], sideways: false }, what);
    };
    const shows = (/** @type {any} */ want) => app.waitFor(`JSON.stringify(${ROW}) === ${JSON.stringify(JSON.stringify(want))}`);
    await app.waitFor(`document.getElementById('research-switch')?.disabled === false`, 20000);
    await app.click('#research-switch');
    await app.waitFor(`!!document.getElementById('research-name')`);

    // a project needs a name
    await app.click('#research-create');
    await app.waitFor(`document.querySelector('.rs-create [role="alert"]').textContent === 'Give this project a name.'`);
    assert.equal(mock.calls.filter((/** @type {any} */ c) => c.method === 'research.create').length, 0);
    await app.insertText('Sleep');
    await app.click('#research-create');
    await app.waitFor(`document.querySelector('#research-question')?.value === 'Why sleep?'`);
    await good('question');
    await app.click('#approve-question');

    // the plan: the numbers of the score function, and new ones at once when the level changes
    await app.waitFor(`!!document.querySelector('.rs-table.plan')`);
    await shows(expected(4));
    const text = await app.evaluate(`document.querySelector('.rs-body').textContent`);
    assert.ok(text.includes('The lower score wins'));
    assert.ok(text.includes('The check goes to the other tool'));
    for (const level of [5, 1, 3]) {
      await app.evaluate(`(() => { const s = document.querySelector('.research-level'); s.value = '${level}'; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
      await shows(expected(level));
    }
    assert.equal(await app.evaluate(`document.querySelector('.rs-more').checkVisibility()`), false, 'details are closed at first');
    await app.click('#job-more-1');
    assert.equal(await app.evaluate(`document.querySelector('.rs-more').checkVisibility()`), true);
    assert.equal(await app.evaluate(`document.querySelector('[aria-label="Reason for the level of job 1"]').value`), 'Compare studies');
    await good('plan');
    await app.click('#approve-plan');

    // the live table: the state, and the pick with its scores as they were when the job started
    await app.waitFor(`document.querySelector('.rs-table.live .rs-badge')?.textContent.includes('running')`);
    await shows(expected(3));
    await good('running');

    await app.waitFor(`!!document.querySelector('#research-again')`);
    await good('results');
    await app.click('#page-papers');
    await app.waitFor(`document.querySelector('.rs-badge.info')?.textContent.includes('Skim')`);
    await good('papers');

    // a new round started elsewhere (another window, the lead): the user is on Papers, and the question needs them
    assert.equal(await app.evaluate('window.__cc.snapshot().page'), 'papers');
    const other = await connectRpc(mock);
    try { await other.call('research.again', { id: '1' }); } finally { other.close(); }
    await app.waitFor(`!!document.querySelector('#research-question')`);
    assert.equal(await app.evaluate('window.__cc.snapshot().page'), 'question');
  });
}
