'use strict';
// Contract v5 groundwork (lead): spaces.update works and persists; tasks.* and worktree.* are routed (tracks A, B
// fill them in, and update these expectations when they do).
const test = require('node:test');
const assert = require('node:assert/strict');
const { startCore, tempHome, rmrf } = require('./helpers');

test('spaces.update: merges and validates settings, null removes, persists across a restart', async (t) => {
  const home = tempHome();
  const dir = tempHome();
  let core = await startCore({ home });
  t.after(async () => { await core.stop(); rmrf(home); rmrf(dir); });
  const space = await core.client.call('spaces.add', { path: dir });
  const s1 = await core.client.call('spaces.update', { id: space.id, settings: { testCommand: ' npm test ', maxAgents: 2 } });
  assert.deepEqual(s1.settings, { testCommand: 'npm test', maxAgents: 2 });
  const s2 = await core.client.call('spaces.update', { id: space.id, settings: { maxAgents: null, mcp: { idx: { command: 'npx', args: ['x'] } } } });
  assert.deepEqual(s2.settings, { testCommand: 'npm test', mcp: { idx: { command: 'npx', args: ['x'] } } });
  const rows = [1, 2, 3, 4, 5].map((i) => ({ model: i < 3 ? 'haiku' : 'sonnet', effort: 'low', worktree: i > 1, reviewer: '' }));
  const s3 = await core.client.call('spaces.update', { id: space.id, settings: { difficulty: rows } });
  assert.equal(s3.settings.difficulty.length, 5);
  for (const bad of [{ maxAgents: 0 }, { maxAgents: 1.5 }, { testCommand: 3 }, { difficulty: [] }, { difficulty: rows.map((r) => ({ ...r, effort: 'huge' })) },
    { mcp: { 'bad name': { command: 'x' } } }, { mcp: { ok: {} } }, { colour: 'red' }]) {
    await assert.rejects(core.client.call('spaces.update', { id: space.id, settings: bad }), (e) => e.code === 'bad_request', JSON.stringify(bad));
  }
  await assert.rejects(core.client.call('spaces.update', { id: 'nope', settings: {} }), (e) => e.code === 'not_found');
  await assert.rejects(core.client.call('spaces.update', { id: space.id, settings: 'x' }), (e) => e.code === 'bad_request');
  await core.stop();
  core = await startCore({ home });
  const listed = (await core.client.call('spaces.list')).find((/** @type {any} */ s) => s.id === space.id);
  assert.equal(listed.settings.testCommand, 'npm test');
});

test('spaces.update: each space keeps its own Research switch, also after a restart; null and a missing value are off', async (t) => {
  const home = tempHome();
  const dirs = [tempHome(), tempHome()];
  let core = await startCore({ home });
  t.after(async () => { await core.stop(); rmrf(home); dirs.forEach((d) => rmrf(d)); });
  const [a, b] = [await core.client.call('spaces.add', { path: dirs[0] }), await core.client.call('spaces.add', { path: dirs[1] })];
  const set = (/** @type {string} */ id, /** @type {any} */ research) => core.client.call('spaces.update', { id, settings: { research } });
  assert.equal((await set(a.id, true)).settings.research, true);
  for (const bad of ['on', 1, {}]) await assert.rejects(set(b.id, bad), (e) => e.code === 'bad_request');
  await core.stop();
  core = await startCore({ home });
  const read = async () => { const list = await core.client.call('spaces.list'); return [a, b].map((s) => list.find((/** @type {any} */ x) => x.id === s.id).settings); };
  assert.deepEqual(await read(), [{ research: true }, undefined]);
  await set(a.id, null);
  assert.deepEqual(await read(), [undefined, undefined]);
});

test('tasks.* and worktree.* are routed; agents.create checks worktree', async (t) => {
  const dir = tempHome();
  const core = await startCore();
  t.after(async () => { await core.dispose(); rmrf(dir); });
  assert.deepEqual(await core.client.call('tasks.list', {}), []);
  const space = await core.client.call('spaces.add', { path: dir });
  await assert.rejects(core.client.call('worktree.diff', { agentId: 'nobody' }), (e) => e.code === 'not_found');
  await assert.rejects(core.client.call('agents.create', { spaceId: space.id, name: 'w', worktree: 5 }), (e) => e.code === 'bad_request');
  // Track B: tasks.* are built (tests/core/tasks*.test.js); unknown ids are not_found, bad input bad_request.
  await assert.rejects(core.client.call('tasks.create', { spaceId: 'nope', title: 'x' }), (e) => e.code === 'not_found');
  await assert.rejects(core.client.call('tasks.create', { spaceId: space.id, title: '' }), (e) => e.code === 'bad_request');
  for (const m of ['tasks.update', 'tasks.cancel', 'tasks.retry', 'tasks.merge']) {
    await assert.rejects(core.client.call(m, { id: 'x', title: 'x' }), (e) => e.code === 'not_found', m);
  }
  const task = await core.client.call('tasks.create', { spaceId: space.id, title: 'x' });
  assert.equal(task.difficulty, 3);
  assert.equal((await core.client.call('tasks.list', { spaceId: space.id }))[0].id, task.id);
  assert.deepEqual(await core.client.call('tasks.list', { spaceId: 'other' }), []);
});
