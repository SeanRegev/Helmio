// @ts-check
'use strict';
/**
 * Less memory (REAL core, fake Claude): the terminals of hidden tabs are closed and come back with their text, and an
 * idle agent sleeps, says so everywhere, and wakes when the user types in its terminal. Temp CC_HOME.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const h = require('./helpers');
const { postHook } = require('../core/helpers');
const { launchApp } = require('../../packages/app/src/renderer/dev/cdp.js');

const skip = h.missingPieces();

test('hidden tabs give their terminals back; an idle agent sleeps and wakes when typed in', { skip: skip || false, timeout: 120000 }, async (t) => {
  const ccHome = h.makeCcHome();
  const dir = path.join(ccHome, 'proj');
  fs.mkdirSync(dir, { recursive: true });
  /** @type {any[]} */ const closers = [];
  t.after(async () => { for (const c of closers.reverse()) { try { await c(); } catch { /* best effort */ } } h.removeCcHome(ccHome); });
  const core = await h.startCore({ ccHome, name: 'sleep', env: { CC_SLEEP_MS: '500' } });
  closers.push(() => core.stop());
  const rpc = await h.connectRpc(core.info);
  closers.push(() => rpc.close());
  const space = await rpc.call('spaces.add', { path: dir, name: 'Proj' });
  /** @type {any[]} */ const agents = [];
  for (const name of ['a1', 'a2', 'a3', 'a4', 'a5']) agents.push(await rpc.call('agents.create', { spaceId: space.id, name, prompt: `job of ${name}` }));
  const row = async (/** @type {string} */ id) => (await rpc.call('agents.list')).find((/** @type {any} */ r) => r.agent.id === id);
  const app = await launchApp({ env: h.testEnv({ ccHome }), size: '1280x800' });
  closers.push(() => app.close());
  await app.waitFor(`document.querySelector('.space[data-space="${space.id}"]')`, 20000);
  await app.click(`.space[data-space="${space.id}"]`);

  const live = async () => (await app.evaluate('window.__cc.liveTerminals()')).sort();
  const text = (/** @type {string} */ id) => `(window.__cc.termText(${JSON.stringify(id)}) || '')`;
  for (const a of agents) {
    await app.click(`.agent-card[data-agent="${a.id}"]`);
    await app.waitFor(`/FAKE CLAUDE READY/.test(${text(a.id)})`, 10000);
  }
  assert.equal(await app.evaluate(`document.querySelectorAll('.tab').length`), 5);
  assert.deepEqual(await live(), agents.slice(2).map((a) => a.id).sort(), 'the one on screen and the two before it');
  const first = agents[0].id;
  await app.click(`.tab[data-agent="${first}"]`);
  await app.waitFor(`/FAKE CLAUDE READY/.test(${text(first)})`, 10000);
  assert.deepEqual(await live(), [first, agents[3].id, agents[4].id].sort());

  // This fake does not say what runs in the background, so it never sleeps on its own; now it says "nothing".
  await h.waitUntil(async () => (await row(first)).status.state === 'idle', 'the agent to be done');
  await postHook({ info: core.info }, first, 'Stop', { session_id: agents[0].sessionId, background_tasks: [], session_crons: [] });
  await app.waitFor(`/Sleeping/.test(document.querySelector('.pane .state-chip').textContent)`, 10000);
  await h.waitUntil(async () => !(await row(first)).running, 'its process to end'); // it says Sleeping right away; Windows ends the process a moment later
  assert.match(String(await app.evaluate(`document.querySelector('.agent-card[data-agent="${first}"]').textContent`)), /Sleeping · type to wake it/);
  assert.match(String(await app.evaluate(`[...document.querySelectorAll('.pane button')].map((b) => b.textContent).join('|')`)), /Wake/);

  // Leaving and coming back replays the old text: that alone must not wake it.
  for (const a of [...agents.slice(1), agents[0]]) { await app.click(`.tab[data-agent="${a.id}"]`); await h.sleep(150); }
  await app.waitFor(`/FAKE CLAUDE READY/.test(${text(first)})`, 10000);
  await h.sleep(500);
  assert.equal((await row(first)).running, false, 'still asleep');

  await app.evaluate(`document.querySelector('.pane .xterm-helper-textarea').focus()`);
  await app.insertText('good morning');
  await app.press('Enter');
  await app.waitFor(`/GOT: good morning/.test(${text(first)})`, 20000);
  assert.equal((await row(first)).agent.sessionId, agents[0].sessionId, 'the same conversation');

  // The switch, and one agent that is left out of it.
  await app.press(',', { ctrl: true, code: 'Comma', keyCode: 188 });
  await app.waitFor(`document.querySelector('#set-sleep [data-value="10"]')`, 5000);
  assert.equal(await app.evaluate(`document.querySelector('#set-sleep .seg.on').dataset.value`), '0', 'off by default');
  await app.click('#set-sleep [data-value="10"]');
  const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(ccHome, 'ui-settings.json'), 'utf8')); } catch { return {}; } };
  await h.waitUntil(() => saved().sleepMinutes === 10, 'the setting to be saved');
  await app.click('#set-close');
  const menu = (/** @type {string} */ action) => app.evaluate(`(() => { document.querySelector('.agent-card[data-agent="${first}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 })); document.querySelector('.ctx-menu [data-action="${action}"]').click(); })()`);
  await menu('keep-awake');
  await h.waitUntil(() => (saved().keepAwake || []).includes(first), 'keep awake');
  await menu('keep-awake');
  await h.waitUntil(() => saved().keepAwake.length === 0, 'let it sleep again');
});
