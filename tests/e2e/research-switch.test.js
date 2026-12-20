// @ts-check
'use strict';
/** End-to-end: the Research switch beside the logo, against the dev mock core. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tempHome, rmrf } = require('../core/helpers');
const { testEnv } = require('./helpers');
const { startMockCore } = require('../../packages/app/src/renderer/dev/mock-core');
const { launchApp, sleep } = require('../../packages/app/src/renderer/dev/cdp');

const OUT = process.env.CC_SHOT_DIR || path.join(__dirname, '..', '..', 'test-results');

/** @param {any} t @param {{size?: string, theme?: string}} [o] */
async function boot(t, o = {}) {
  const home = tempHome();
  if (o.theme) fs.writeFileSync(path.join(home, 'ui-settings.json'), JSON.stringify({ theme: o.theme }));
  const mock = await startMockCore({ home, static: true });
  /** @type {any} */ let app;
  t.after(async () => { await app?.close(); await mock.close(); rmrf(home); });
  app = await launchApp({ env: testEnv({ ccHome: home }), size: o.size || '1280x800' });
  await app.waitFor(`document.querySelectorAll('.agent-card').length >= 5 && !document.getElementById('research-switch').disabled`, 20000);
  const snap = () => app.evaluate('window.__cc.snapshot()');
  const pages = () => app.evaluate(`[...document.querySelectorAll('#page-nav .page-btn')].map((b) => b.dataset.page)`);
  const mode = (/** @type {boolean} */ on) => app.waitFor(`window.__cc.snapshot().research === ${on} && document.getElementById('research-switch').getAttribute('aria-checked') === '${on}'`);
  /** What the switch saved. The app shows the new mode before the core has the call, so give it a moment. */
  const saves = async () => {
    await sleep(300);
    return mock.calls.filter((/** @type {any} */ c) => c.method === 'spaces.update').map((/** @type {any} */ c) => [c.params.id, c.params.settings.research]);
  };
  const project = async (/** @type {string} */ name) => {
    await app.waitFor(`!!document.getElementById('research-name')`);
    await app.click('#research-name');
    await app.evaluate(`document.getElementById('research-name').focus()`);
    await app.insertText(name);
    await app.click('#research-create');
    await app.waitFor(`document.querySelector('#research-question')?.value === 'Why sleep?'`);
  };
  return { app, mock, home, snap, pages, mode, saves, project };
}

test('on and off: the pages change, the last page of each mode comes back, and the keyboard works', { timeout: 90000 }, async (t) => {
  const { app, snap, pages, mode, saves } = await boot(t);
  const coding = ['agents', 'inbox', 'tasks', 'library', 'tools', 'dashboards'];
  assert.equal((await snap()).research, false, 'off by default');
  assert.deepEqual(await pages(), coding);
  await app.view('tasks');
  await app.waitFor(`window.__cc.snapshot().view === 'tasks'`);

  assert.equal(await app.evaluate(`document.getElementById('research-switch').getAttribute('role')`), 'switch');
  await app.evaluate(`document.getElementById('research-switch').focus()`);
  await app.press('Enter');
  await mode(true);
  assert.equal(await app.evaluate('document.activeElement.id'), 'research-switch');
  assert.deepEqual(await pages(), ['question', 'plan', 'research', 'results', 'papers']);
  assert.equal(await app.evaluate(`document.querySelectorAll('#layout-switch, #new-agent').length`), 0, 'coding controls are hidden');
  assert.equal(await app.evaluate(`document.querySelectorAll('#new-research, #usage-meter, #btn-menu').length`), 3);
  await app.waitFor(`!!document.getElementById('research-create')`); // no project yet: the start form

  // a page that is not reached yet opens and says what comes first
  await app.click('#page-plan');
  await app.waitFor(`document.querySelector('.research-view').textContent.includes('Start a research project first.')`);
  assert.equal((await snap()).page, 'plan');

  await app.click('#research-switch');
  await mode(false);
  assert.equal((await snap()).view, 'tasks');
  assert.deepEqual(await pages(), coding);
  await app.click('#research-switch');
  await mode(true);
  assert.equal((await snap()).page, 'plan', 'the last research page');
  assert.deepEqual(await saves(), [['cc-dashboard', true], ['cc-dashboard', null], ['cc-dashboard', true]]);
});

test('each space remembers its own switch, also after a reload and a restart', { timeout: 120000 }, async (t) => {
  const { app, home, snap, mode, saves } = await boot(t);
  await app.click('#research-switch');
  await mode(true);
  await app.click('.space[data-space="storefront"]');
  await mode(false);
  assert.equal((await snap()).view, 'grid');
  await app.click('.space[data-space="cc-dashboard"]');
  await mode(true);
  assert.equal((await snap()).view, 'research');
  await app.waitFor(`document.documentElement.dataset.mode === 'research'`);
  await app.send('Page.reload'); // not location.reload(): main.js blocks every navigation that the page itself starts
  await app.waitFor(`performance.getEntriesByType('navigation')[0].type === 'reload' && window.__cc.snapshot().currentSpace === 'cc-dashboard'`, 20000);
  await mode(true);
  assert.equal((await snap()).view, 'research');
  assert.equal((await saves()).length, 1, 'only the click saved anything');

  // a restart of the app: the switch is saved with the space, not in the window
  await app.close();
  const again = await launchApp({ env: testEnv({ ccHome: home }), size: '1280x800' });
  try {
    await again.waitFor(`document.querySelector('.space[data-space="cc-dashboard"]')`, 20000);
    await again.click('.space[data-space="cc-dashboard"]');
    await again.waitFor(`window.__cc.snapshot().research && window.__cc.snapshot().view === 'research'`);
    await again.click('.space[data-space="storefront"]');
    await again.waitFor(`!window.__cc.snapshot().research`);
  } finally { await again.close(); }
});

test('shortcuts: Ctrl+Shift+R turns it on, a coding page turns to coding without changing the saved switch', { timeout: 90000 }, async (t) => {
  const { app, snap, mode, saves } = await boot(t);
  await app.press('r', { ctrl: true, shift: true, code: 'KeyR' });
  await mode(true);
  await app.press('g', { ctrl: true, shift: true, code: 'KeyG' });
  await mode(false);
  assert.equal((await snap()).view, 'grid');
  await app.click('.space[data-space="cc-dashboard"]');
  await mode(true);
  await app.press('t', { ctrl: true, code: 'KeyT' });
  await app.waitFor(`!!document.getElementById('research-create')`);
  assert.equal(await app.evaluate(`document.querySelectorAll('[data-modal]').length`), 0, 'New research, not the New agent dialog');
  assert.deepEqual(await saves(), [['cc-dashboard', true]]);
});

test('agents keep running, and "need you" turns to the agent in both modes', { timeout: 120000 }, async (t) => {
  const { app, mock, snap, mode, saves, project } = await boot(t);
  await app.click('.agent-card[data-agent="fix-flaky-tests"]');
  await app.waitFor(`document.querySelector('.tab[data-agent="fix-flaky-tests"].active')`);
  await app.click('#research-switch');
  await mode(true);
  assert.equal(await app.evaluate(`document.querySelectorAll('.agent-card').length`), 0, 'no coding agents in the list');

  // a coding agent needs the user while the switch is on
  mock.setStatus('etl-retry', { state: 'idle' });
  await app.waitFor(`document.querySelector('.needs-pill')?.textContent.startsWith('1 ')`);
  await app.click('.needs-pill');
  await mode(false);
  assert.equal((await snap()).view, 'terminals');
  await app.waitFor(`document.querySelector('.tab[data-agent="refactor-auth"].active')`);

  // a research agent needs the user while the switch is off
  await app.click('.space[data-space="cc-dashboard"]');
  await mode(true);
  await project('Sleep');
  const leads = await app.evaluate(`[...document.querySelectorAll('.agent-card')].map((c) => c.dataset.agent)`);
  assert.equal(leads.length, 1, 'only the research agent');
  assert.match(await app.evaluate(`document.querySelector('.project-item.on').textContent`), /^Sleep/);
  await app.click('#research-switch');
  await mode(false);
  await sleep(900); // the mock sets a new agent idle after 700 ms
  mock.setStatus('refactor-auth', { state: 'idle' });
  mock.setStatus(leads[0], { state: 'needs_you', message: 'Which age group?' });
  await app.waitFor(`document.querySelector('.agent-card.st-needs_you')?.dataset.agent === ${JSON.stringify(leads[0])}`);
  await app.click('.needs-pill');
  await mode(true);
  await app.waitFor(`document.querySelector('.tab.active')?.dataset.agent === ${JSON.stringify(leads[0])}`);
  assert.equal((await snap()).view, 'terminals');

  const touched = mock.calls.filter((/** @type {any} */ c) => /^agents\.(stop|remove|resume|send|update|interrupt)$|^research\.(pause|continue)$/.test(c.method));
  assert.deepEqual(touched, [], 'a switch never touches an agent');
  assert.deepEqual((await saves()).map((/** @type {any} */ s) => s[1]), [true, null], 'only the two clicks on the switch were saved');
});

test('an edit stays when you look at another page', { timeout: 90000 }, async (t) => {
  const { app, mode, project } = await boot(t);
  await app.click('#research-switch');
  await mode(true);
  await project('Sleep');
  await app.evaluate(`(() => { const q = document.getElementById('research-question'); q.focus(); q.select(); })()`);
  await app.insertText('My own words');
  await app.click('#page-papers');
  await app.waitFor(`document.querySelector('.research-view').textContent.includes('Reading list')`);
  await app.click('#page-question');
  await app.waitFor(`document.querySelector('#research-question')?.value === 'My own words'`);
});

/** The top bar's parts and the contrast of the text that research mode adds. */
const LOOK = `(() => {
  const rgba = (c) => { const p = (/rgba?\\(([^)]+)\\)/.exec(c) || [])[1]; if (!p) return [0, 0, 0, 0]; const n = p.split(/[ ,\\/]+/).filter(Boolean).map(Number); return [n[0], n[1], n[2], n.length > 3 ? n[3] : 1]; };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const bg = (el) => { const l = []; for (let e = el; e; e = e.parentElement) { const c = rgba(getComputedStyle(e).backgroundColor); if (c[3]) l.unshift(c); if (c[3] >= 1) break; } return l.reduce((b, c) => over(c, b), [255, 255, 255, 1]); };
  const low = [...document.querySelectorAll('.mode-switch span, .page-label, .project-name, .project-state, #new-research span, .btn.primary')].filter((e) => e.textContent.trim() && e.checkVisibility()).map((e) => { const b = bg(e), a = lum(over(rgba(getComputedStyle(e).color), b)), z = lum(b); return [e.textContent, (Math.max(a, z) + 0.05) / (Math.min(a, z) + 0.05)]; }).filter((x) => x[1] < 4.5);
  const parts = ['.brand-mark', '#research-switch', '#crumb', '#tabs', '#usage-meter', '.needs-pill', '#btn-menu'].map((s) => [s, document.querySelector(s)]).filter((x) => x[1]).map(([s, e]) => { const r = e.getBoundingClientRect(); return { s, left: r.left, right: r.right, top: r.top, bottom: r.bottom }; });
  const nav = document.getElementById('page-nav').getBoundingClientRect();
  const rows = new Set([...document.querySelectorAll('.page-btn')].map((b) => Math.round(b.getBoundingClientRect().top))).size;
  return { low, parts, rows, width: innerWidth, navRight: nav.right, cut: [...document.querySelectorAll('.page-label')].filter((l) => l.getBoundingClientRect().right > nav.right).map((l) => l.textContent), accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() };
})()`;

for (const theme of ['dark', 'light']) {
  test(`research mode fits at 1024 px and is readable in ${theme}, with its own accent`, { timeout: 90000 }, async (t) => {
    const { app, mode, project } = await boot(t, { size: '1024x768', theme });
    await app.waitFor(`document.documentElement.dataset.theme === '${theme}'`);
    const off = await app.evaluate(LOOK);
    await app.click('#research-switch');
    await mode(true);
    await project('Sleep');
    const on = await app.evaluate(LOOK);
    await app.screenshot(path.join(OUT, `research-switch-${theme}-1024.png`));
    assert.notEqual(on.accent, off.accent);
    for (const [what, r] of /** @type {Array<[string, any]>} */ ([['off', off], ['on', on]])) {
      assert.equal(r.width, 1024);
      assert.equal(r.rows, 1, `${what}: the pages stay on one row`);
      assert.deepEqual(r.cut, [], `${what}: no page name is cut`);
      assert.deepEqual(r.low, [], `${what}: text under 4.5:1`);
      for (let i = 1; i < r.parts.length; i++) assert.ok(r.parts[i - 1].right <= r.parts[i].left + 0.5, `${what}: ${r.parts[i - 1].s} overlaps ${r.parts[i].s}`);
      for (const p of r.parts) assert.ok(p.top >= -0.5 && p.bottom <= 44.5, `${what}: ${p.s} stays inside the bar`);
    }
  });
}
