'use strict';
// Sleep (core/sleep.js): an idle agent's process ends and comes back with the same conversation, and never when that
// could lose something. The fake Claude's Stop names no background tasks (like an old Claude), so tests post one that does.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { startCore, postHook, tempHome, rmrf, waitFor, REPO, FIXTURES, claudeCmd, argvLog } = require('./helpers');
const { Sleep, SLEEPING, keysOnly, wakes, splitEnters, showsRemoteControl, remoteControlOnDisk } = require('../../packages/core/src/sleep');
const { descendants, below, parseWindows, parsePs, elapsedSeconds } = require('../../packages/core/src/procs');

const pause = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const FAKE_CODEX = `"${process.execPath}" "${path.join(REPO, 'tests', 'fake-codex.js')}"`;
const asleep = (/** @type {any} */ s) => s.state === 'stopped' && s.detail === SLEEPING && !s.running;
const agentOf = async (core, id) => (await core.client.call('agents.list')).find((r) => r.agent.id === id).agent;
const quietStop = async (core, id, extra = {}) => postHook(core, id, 'Stop', { session_id: (await agentOf(core, id)).sessionId, background_tasks: [], session_crons: [], ...extra });

/** A core whose agents sleep after 300 ms, with one Claude agent that has finished a turn. */
async function withAgent(t, opts = {}) {
  const core = await startCore({ claude: claudeCmd(path.join(FIXTURES, 'wrapped-claude.js')), ...opts, env: { CC_SLEEP_MS: '300', ...(opts.env || {}) } });
  t.after(() => core.dispose());
  const space = await core.space();
  const a = await core.client.call('agents.create', { spaceId: space.id, name: 'one', prompt: 'hi' });
  await core.waitStatus(a.id, (s) => s.state === 'idle' && s.counts.turns === 1);
  return { core, a };
}

// ---- pure parts ------------------------------------------------------------------------------

test('what counts as typing: text and Enter do; focus, mouse, arrow keys and a terminal\'s own answers do not', () => {
  for (const d of ['a', '\r', 'שלום', '\x1b[200~pasted\x1b[201~', '\x1b[Ix']) assert.equal(wakes(d), true, JSON.stringify(d));
  for (const d of ['', '\x1b[I', '\x1b[O', '\x1b[<64;10;5M', '\x1b[A', '\x1bOB', '\x1b', '\x1b[?1;2c', '\x1b[>0;276;0c', '\x1b[12;40R', '\x1b[?2026;2$y',
    '\x1b]11;rgb:0e0e/0e0e/2323\x1b\\', '\x1bP1$r0m\x1b\\', '\x1b[?1u']) assert.equal(wakes(d), false, JSON.stringify(d));
  assert.equal(keysOnly('\x1b[Ihi\x1b[O'), 'hi');
});

test('typed text is sent prompt by prompt; an Enter inside a paste is not an Enter', () => {
  assert.deepEqual(splitEnters('one\rtwo'), [{ text: 'one', enter: true }, { text: 'two', enter: false }]);
  assert.deepEqual(splitEnters('\x1b[200~a\rb\x1b[201~\r'), [{ text: '\x1b[200~a\rb\x1b[201~', enter: true }]);
  assert.deepEqual(splitEnters(''), []);
});

test('Remote Control is read off the screen, also when Claude moves the cursor instead of writing spaces', () => {
  assert.ok(showsRemoteControl('  \x1b[2m/rc\x1b[1Cactive\x1b[0m'));
  assert.ok(showsRemoteControl('/remote-control is active · Continue here'));
  assert.ok(!showsRemoteControl('? for shortcuts'));
});

test('Remote Control is also found in Claude\'s settings and in the conversation, since this start', (t) => {
  const dir = tempHome();
  t.after(() => rmrf(dir));
  const transcript = path.join(dir, 't.jsonl');
  const env = { CLAUDE_CONFIG_DIR: dir };
  const entry = (/** @type {number} */ at) => JSON.stringify({ type: 'system', subtype: 'bridge_status', timestamp: new Date(at).toISOString() });
  fs.writeFileSync(transcript, `${entry(1000)}\n{"type":"user","message":"what is \\"bridge_status\\"?"}\n`);
  assert.equal(remoteControlOnDisk(env, transcript, 5000), false, 'only before this start, or only talked about');
  fs.appendFileSync(transcript, `${entry(9000)}\n`);
  assert.equal(remoteControlOnDisk(env, transcript, 5000), true);
  fs.writeFileSync(transcript, '');
  fs.writeFileSync(path.join(dir, '.claude.json'), '{ "remoteControlAtStartup": true }');
  assert.equal(remoteControlOnDisk(env, transcript, 5000), true);
});

test('process lists: Windows and ps output, and only true children', () => {
  assert.deepEqual(parseWindows('10 1 5000 codex.exe\r\n11 10 6000 npm test.exe\r\n\r\n'), [
    { pid: 10, ppid: 1, startedAt: 5000, name: 'codex.exe' }, { pid: 11, ppid: 10, startedAt: 6000, name: 'npm test.exe' }]);
  assert.equal(elapsedSeconds('2-01:00:05'), 2 * 86400 + 3605);
  assert.equal(elapsedSeconds('01:05'), 65);
  assert.deepEqual(parsePs('  7  1 00:10 /usr/bin/node\n', 100_000), [{ pid: 7, ppid: 1, startedAt: 90_000, name: 'node' }]);
  const p = (pid, ppid, startedAt) => ({ pid, ppid, startedAt, name: 'x' });
  // 13 is older than its "parent" 10: Windows reused the number
  assert.deepEqual(below([p(10, 1, 50), p(11, 10, 60), p(12, 11, 70), p(13, 10, 5), p(14, 2, 90)], 10).map((x) => x.pid), [11, 12]);
});

test('descendants: a child we start is found, with its start time', async (t) => {
  const from = Date.now();
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  t.after(() => child.kill());
  await pause(300);
  const list = await descendants(process.pid);
  assert.ok(list, 'the processes can be listed here');
  const me = list.find((p) => p.pid === child.pid);
  assert.ok(me, 'the child is in the list');
  assert.ok(Math.abs(me.startedAt - from) < 5000, `started ${me.startedAt - from} ms from now`);
  assert.equal(await descendants(2 ** 30), null, 'an unknown process: cannot tell');
});

// ---- who may not sleep (a stub core) -----------------------------------------------------------

/** @param {any} [o] */
function stub(o = {}) {
  const core = /** @type {any} */ (new EventEmitter());
  const agent = { id: 'a', sessionId: 'S', provider: o.provider, ...(o.agent || {}) };
  Object.assign(core, {
    env: { CC_SLEEP_MS: '10' }, stopped: [],
    agents: new Map([['a', agent], ...(o.agents || [])]),
    status: new Map([['a', { agentId: 'a', state: 'idle', history: [[1, 'idle']], subagents: { running: 0, total: 0 }, ...(o.status || {}) }]]),
    rt: new Map([['a', { hookSinceLaunch: true, transcriptPath: __filename, ...(o.rt || {}) }]]),
    terms: new Map([['a', { running: true, pid: 1, screenText: () => o.screen || '' }]]),
    scrollbacks: new Map(), restartPending: new Set(),
    tasks: { tasks: new Map((o.tasks || []).map((/** @type {any} */ x, /** @type {number} */ i) => [i, x])) },
    delegate: { look: () => ({ done: o.done !== false }) },
    uiSettings: () => o.settings || {},
    agentsStop: (/** @type {any} */ p, /** @type {string} */ d) => { core.stopped.push([p.id, d]); },
  });
  const sleep = new Sleep(core, { descendants: async () => (o.procs === undefined ? [] : typeof o.procs === 'function' ? o.procs() : o.procs) });
  sleep.onHook('a', 'SessionStart', { source: 'startup', session_id: 'S', permission_mode: 'default' });
  sleep.onHook('a', 'UserPromptSubmit', { session_id: 'S', permission_mode: 'default' });
  sleep.onHook('a', 'Stop', { session_id: 'S', permission_mode: 'default', ...(o.provider === 'codex' ? {} : { background_tasks: [], session_crons: [] }), ...(o.stop || {}) });
  return { core, sleep };
}

test('a quiet, finished agent may sleep; anything it could lose keeps it awake', () => {
  assert.equal(stub().sleep.blocker('a'), '');
  assert.equal(stub({ provider: 'codex' }).sleep.blocker('a'), '');
  const cases = {
    'custom program': { provider: 'custom' },
    working: { status: { state: 'working' } },
    'needs you': { status: { state: 'needs_you' } },
    'subagents run': { status: { subagents: { running: 1, total: 1 } } },
    'hooks not trusted': { provider: 'codex', rt: { hookSinceLaunch: false } },
    'no Codex session id': { provider: 'codex', agent: { sessionId: '' } },
    'other session (/clear)': { stop: { session_id: 'T' } },
    'no transcript': { rt: { transcriptPath: '/no/such/file' } },
    'mode changed': { stop: { permission_mode: 'plan' } },
    'old Claude: background unknown': { stop: { background_tasks: undefined } },
    'background command': { stop: { background_tasks: [{ id: 'b', type: 'shell', status: 'running' }] } },
    'scheduled job': { stop: { session_crons: [{ id: 'c' }] } },
    'remote control': { screen: '/rc active' },
    'kept awake': { settings: { keepAwake: ['a'] } },
    'its task runs': { tasks: [{ state: 'running', agentId: 'a' }] },
    'its task is reviewed': { tasks: [{ state: 'review', agentId: 'a' }] },
    'it reviews': { tasks: [{ state: 'review', agentId: 'z', reviewerId: 'a' }] },
    'an agent it started works': { agents: [['b', { id: 'b', createdBy: 'a' }]], done: false },
  };
  for (const [name, o] of Object.entries(cases)) assert.notEqual(stub(o).sleep.blocker('a'), '', name);
  assert.equal(stub({ tasks: [{ state: 'ready', agentId: 'a' }] }).sleep.blocker('a'), '', 'a task that waits for Merge needs no process');
});

test('unsent text and slash commands keep it awake until the next prompt; answering a permission prompt does not', () => {
  const after = (/** @type {string[]} */ keys, status = {}) => {
    const { sleep, core } = stub();
    core.status.set('a', { ...core.status.get('a'), ...status });
    for (const k of keys) sleep.onKeys('a', k);
    core.status.set('a', { ...core.status.get('a'), state: 'idle', permission: undefined });
    return sleep;
  };
  assert.match(after(['h', 'i']).blocker('a'), /unsent/);
  assert.match(after(['\x1b[A']).blocker('a'), /unsent/, 'arrow up brings back an older prompt');
  assert.match(after(['/model', '\r']).blocker('a'), /unsent/);
  assert.equal(after(['\x1b[I', '\x1b[O']).blocker('a'), '', 'focus is not a key');
  assert.equal(after(['1'], { state: 'needs_you', permission: true }).blocker('a'), '');
  const sent = after(['go', '\r', 'more']);
  sent.onHook('a', 'UserPromptSubmit', { session_id: 'S' });
  sent.onHook('a', 'Stop', { session_id: 'S', background_tasks: [], session_crons: [] });
  assert.match(sent.blocker('a'), /unsent/, 'typed after the Enter');
  const rc = after(['/rc', '\r', 'go', '\r']);
  rc.onHook('a', 'UserPromptSubmit', { session_id: 'S' });
  rc.onHook('a', 'Stop', { session_id: 'S', background_tasks: [], session_crons: [] });
  assert.match(rc.blocker('a'), /Remote Control/);
});

test('off by default; on, only after the set time', () => {
  const { core, sleep } = stub({ settings: {} });
  core.env = {};
  sleep.tick(Date.now());
  assert.deepEqual(core.stopped, []);
  core.uiSettings = () => ({ sleepMinutes: 10 });
  core.status.get('a').history = [[Date.now() - 9 * 60_000, 'idle']];
  sleep.tick(Date.now() + 6000);
  assert.deepEqual(core.stopped, [], '9 minutes');
  core.status.get('a').history = [[Date.now() - 11 * 60_000, 'idle']];
  sleep.tick(Date.now() + 12_000);
  assert.deepEqual(core.stopped, [['a', SLEEPING]]);
});

test('Codex: a command started after the first prompt keeps it awake, its own helpers do not', async () => {
  const run = async (/** @type {any} */ procs) => {
    const { core, sleep } = stub({ provider: 'codex', procs });
    await pause(20); // idle since the test's history, prompt a moment ago
    await sleep.trySleep('a', 1);
    return core.stopped.length;
  };
  const p = (/** @type {string} */ name, /** @type {number} */ startedAt) => ({ pid: 9, ppid: 1, name, startedAt });
  assert.equal(await run([]), 1);
  assert.equal(await run([p('node', Date.now() - 60_000), p('codex-code-mode-host', Date.now() + 60_000)]), 1);
  assert.equal(await run([p('npm', Date.now() + 60_000)]), 0);
  assert.equal(await run(null), 0, 'processes could not be listed');
});

test('Codex: a key pressed while we look at its processes stops the sleep', async () => {
  const { core, sleep } = stub({ provider: 'codex', procs: () => { sleep.onKeys('a', 'x'); return []; } });
  await sleep.trySleep('a', 1);
  assert.deepEqual(core.stopped, []);
});

// ---- with a real core ----------------------------------------------------------------------------

test('Claude: sleeps when nothing runs, ignores a terminal\'s reports, and typing continues the same conversation', async (t) => {
  const { core, a } = await withAgent(t);
  await pause(900);
  assert.equal((await core.status(a.id)).state, 'idle', 'this Claude did not say what runs in the background: awake');
  await quietStop(core, a.id);
  await core.waitStatus(a.id, asleep, 'asleep');
  await core.client.call('agents.input', { id: a.id, data: '\x1b[I' });
  await core.client.call('agents.input', { id: a.id, data: '\x1b[?1;2c' });
  await pause(200);
  assert.ok(asleep(await core.status(a.id)), 'opening its tab does not wake it');
  for (const ch of ['h', 'e', 'l', 'l', 'o', '\r']) await core.client.call('agents.input', { id: a.id, data: ch });
  await core.waitStatus(a.id, (s) => s.lastPrompt === 'hello' && s.state === 'idle', 'the typed prompt');
  const starts = argvLog(core.home).map((x) => (Array.isArray(x) ? x : x.argv || x.args));
  assert.equal(starts.length, 2);
  assert.equal(starts[1][starts[1].indexOf('--resume') + 1], a.sessionId);
  assert.ok(!starts[1].includes('hi'), 'the first prompt is not sent again');
});

test('agents.send wakes it; Resume wakes it without a prompt; Stop makes it a stopped agent', async (t) => {
  const { core, a } = await withAgent(t);
  await quietStop(core, a.id);
  await core.waitStatus(a.id, asleep, 'asleep');
  await core.client.call('agents.send', { id: a.id, text: 'next job' });
  await core.waitStatus(a.id, (s) => s.lastPrompt === 'next job' && s.state === 'idle', 'the message');
  await quietStop(core, a.id);
  await core.waitStatus(a.id, asleep, 'asleep again');
  await core.client.call('agents.resume', { id: a.id });
  // Nothing was asked since, so it may sleep again on its own.
  await core.waitStatus(a.id, (s) => s.running, 'awake', 10000);
  await core.waitStatus(a.id, asleep, 'asleep a third time');
  await core.client.call('agents.stop', { id: a.id });
  const s = await core.status(a.id);
  assert.equal(s.state, 'stopped');
  assert.notEqual(s.detail, SLEEPING);
  await assert.rejects(core.client.call('agents.input', { id: a.id, data: 'x' }), /not running/);
});

test('a prompt typed right as it falls asleep is not lost', async (t) => {
  const { core, a } = await withAgent(t);
  core.client.on('agent.status', (s) => { if (s.detail === SLEEPING && s.lastPrompt === 'hi') core.client.call('agents.input', { id: a.id, data: 'quick\r' }).catch(() => {}); });
  await quietStop(core, a.id);
  await core.waitStatus(a.id, (s) => s.lastPrompt === 'quick', 'the prompt', 15000);
});

test('sleep survives a restart of the core; a lost conversation is never started over', async (t) => {
  const home = tempHome();
  t.after(() => rmrf(home));
  const { core, a } = await withAgent(t, { home });
  await quietStop(core, a.id);
  await core.waitStatus(a.id, asleep, 'asleep');
  await core.stop();
  const again = await startCore({ home });
  t.after(() => again.dispose());
  assert.ok(asleep(await again.status(a.id)));
  const file = path.join(home, `transcript-${a.sessionId}.jsonl`);
  fs.renameSync(file, `${file}.away`);
  await assert.rejects(again.client.call('agents.input', { id: a.id, data: 'hey\r' }), /not found/);
  assert.equal((await again.status(a.id)).detail, '', 'shown as stopped');
});

test('Codex: sleeps and resumes its own session', async (t) => {
  const core = await startCore({ env: { CC_CODEX: FAKE_CODEX, CC_SLEEP_MS: '300' } });
  t.after(() => core.dispose());
  const space = await core.space();
  const a = await core.client.call('agents.create', { spaceId: space.id, name: 'cx', provider: 'codex', prompt: 'run the tests' });
  await core.waitStatus(a.id, asleep, 'asleep', 30000);
  const sid = (await agentOf(core, a.id)).sessionId;
  await core.client.call('agents.input', { id: a.id, data: 'T' });
  await core.waitStatus(a.id, (s) => s.state === 'idle' && s.running, 'awake, without waiting for the stuck timer', 8000);
  const log = await waitFor(() => { const l = fs.readFileSync(path.join(core.home, 'codex-args.log'), 'utf8').trim().split('\n'); return l.length === 2 && JSON.parse(l[1]); }, { what: 'the second start' });
  assert.equal(log[0], 'resume');
  assert.equal(log[log.length - 1], sid);
});
