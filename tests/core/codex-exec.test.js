// @ts-check
'use strict';
// Research Codex agents run as `codex exec --json` (codex-exec.js). Never the real Codex: tests/fake-codex-exec.js
// prints the JSON lines.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ExecSession, execArgs, execEvents, logLine, findRollout, SCREEN_ONLY } = require('../../packages/core/src/codex-exec');
const { Core } = require('../../packages/core/src/core');
const { fixture, job } = require('./research-fixture');
const { REPO, tempHome, rmrf, waitFor } = require('./helpers');

const FAKE = path.join(REPO, 'tests', 'fake-codex-exec.js');

test('execArgs: root options, then exec with --json and read-only, then the prompt; resume names the session', () => {
  const extra = ['--disable', 'shell_tool', '-c', 'web_search="disabled"'];
  const start = execArgs({ model: 'gpt-x', effort: 'high' }, { resume: false, prompt: '-read this', extra });
  assert.deepEqual(start, [...extra, '--disable', 'goals', '-c', 'approval_policy="never"', 'exec', '--json', '--skip-git-repo-check',
    '--sandbox', 'read-only', '--model', 'gpt-x', '-c', 'model_reasoning_effort="high"', '--', '-read this']);
  const sid = '0199a213-81c0-7800-8aa1-bbab2a035a53';
  const again = execArgs({ sessionId: sid }, { resume: true, prompt: 'next' });
  assert.deepEqual(again.slice(again.indexOf('exec')), ['exec', '--json', '--skip-git-repo-check', '--sandbox', 'read-only', 'resume', sid, '--', 'next']);
  for (const a of [start, again]) {
    for (const flag of SCREEN_ONLY) assert.ok(!a.includes(flag), `${flag} is screen-only`);
    assert.ok(!a.some((x) => /^hooks\./.test(x)), 'no hooks');
  }
  assert.throws(() => execArgs({}, { resume: true, prompt: 'x' }), /No Codex session/);
  assert.equal(execArgs({}, { resume: false, prompt: '' }).at(-1), 'Continue.');
});

test('execEvents: JSON lines become the hook events Helmio already reads', () => {
  const turn = { last: '', error: '' };
  const sid = '0199a213-81c0-7800-8aa1-bbab2a035a53';
  assert.deepEqual(execEvents({ type: 'thread.started', thread_id: sid }, turn), [{ event: 'SessionStart', payload: { session_id: sid, source: 'startup' } }]);
  assert.deepEqual(execEvents({ type: 'turn.started' }, turn, 'go'), [{ event: 'UserPromptSubmit', payload: { prompt: 'go' } }]);
  const call = { id: 'i1', type: 'mcp_tool_call', server: 'helmio', tool: 'search_papers', arguments: { query: 'lora' } };
  assert.deepEqual(execEvents({ type: 'item.started', item: call }, turn), [{ event: 'PreToolUse',
    payload: { tool_name: 'mcp__helmio__search_papers', tool_input: { query: 'lora' }, tool_use_id: 'i1' } }]);
  assert.deepEqual(execEvents({ type: 'item.completed', item: { ...call, status: 'failed', error: { message: 'no' } } }, turn)[0].payload.tool_response,
    { is_error: true, error: 'no' });
  assert.deepEqual(execEvents({ type: 'item.completed', item: { ...call, status: 'completed' } }, turn)[0].payload.tool_response, {});
  assert.deepEqual(execEvents({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'Found 3.' } }, turn), []);
  assert.deepEqual(execEvents({ type: 'turn.completed' }, turn), [{ event: 'Stop', payload: { last_assistant_message: 'Found 3.' } }]);
  assert.deepEqual(execEvents({ type: 'error', message: 'rate limited' }, turn), []);
  assert.equal(turn.error, 'rate limited');
  const failed = { last: '', error: '' };
  assert.equal(execEvents({ type: 'turn.failed', error: { message: 'boom' } }, failed)[0].event, 'Stop');
  assert.equal(failed.error, 'boom');
  assert.equal(execEvents({ type: 'turn.failed', error: { message: 'boom' } }, failed)[0].payload.error, 'boom', 'the runner tells it from a finished turn');
  assert.deepEqual(execEvents({ type: 'item.started', item: { id: 'r', type: 'reasoning' } }, turn), []);
  assert.deepEqual(execEvents({ type: 'something.new' }, turn), []);
  assert.deepEqual(execEvents(null, turn), []);
});

test('logLine: one plain line per step', () => {
  assert.equal(logLine({ type: 'item.started', item: { type: 'mcp_tool_call', tool: 'get_paper', arguments: { paperId: 'arxiv:1' } } }), '→ get_paper {"paperId":"arxiv:1"}');
  assert.equal(logLine({ type: 'item.completed', item: { type: 'mcp_tool_call', tool: 'get_paper', status: 'completed' } }), '✓ get_paper');
  assert.equal(logLine({ type: 'item.completed', item: { type: 'mcp_tool_call', tool: 'get_paper', status: 'failed', error: { message: 'gone' } } }), '✗ get_paper failed: gone');
  assert.equal(logLine({ type: 'item.completed', item: { type: 'agent_message', text: 'Hi\nthere' } }), 'Codex: Hi there');
  assert.equal(logLine({ type: 'turn.failed', error: { message: 'x' } }), 'Turn failed: x');
  assert.equal(logLine({ type: 'item.completed', item: { type: 'reasoning', text: 'secret thoughts' } }), '');
});

test('findRollout: finds Codex\'s session file by its id, newest days only', (t) => {
  const home = tempHome();
  t.after(() => rmrf(home));
  const sid = '0199a213-81c0-7800-8aa1-bbab2a035a53';
  const dir = path.join(home, 'sessions', '2026', '12', '21');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `rollout-2026-12-21T10-00-00-${sid}.jsonl`), '');
  assert.equal(findRollout(home, sid), path.join(dir, `rollout-2026-12-21T10-00-00-${sid}.jsonl`));
  assert.equal(findRollout(home, 'not-an-id'), '');
  assert.equal(findRollout(path.join(home, 'none'), sid), '');
});

/** An ExecSession on the fake, collecting its hook events and log. */
function session(t, prompt, opts = {}) {
  const home = tempHome();
  const logFile = path.join(home, 'args.log');
  /** @type {{prompt: string, resume: boolean}[]} */
  const turns = [];
  const s = new ExecSession({
    file: process.execPath,
    args: (p, r) => { turns.push({ prompt: p, resume: r }); return [FAKE, ...execArgs({ sessionId: s.sessionId }, { resume: r, prompt: p })]; },
    cwd: home, env: { ...process.env, CC_FAKE_EXEC_LOG: logFile }, prompt, ...opts,
  });
  /** @type {string[]} */
  const events = [];
  let log = '';
  s.on('hook', (e) => events.push(e));
  s.on('data', (d) => { log += d; });
  /** @type {number|null} */
  let exit = null;
  s.on('exit', (c) => { exit = c; });
  t.after(() => { s.kill(); rmrf(home); });
  return { s, events, log: () => log, exit: () => exit, turns, args: () => fs.readFileSync(logFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) };
}

test('a job: start, a tool call, the turn end, then the process ends', async (t) => {
  const x = session(t, 'read');
  await waitFor(() => x.exit() !== null, { what: 'exit' });
  assert.equal(x.exit(), 0);
  assert.deepEqual(x.events, ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  assert.match(String(x.s.sessionId), /^[0-9a-f-]{36}$/);
  assert.equal(x.s.running, false);
  assert.match(x.log(), /→ search_papers \{"query":"low-rank adaptation"\}/);
  assert.match(x.log(), /✓ search_papers/);
  assert.match(x.log(), /Codex: Done: read/);
  assert.doesNotMatch(x.log(), /Thinking/, 'reasoning stays out of the log');
  x.s.write('typed keys\r');
  assert.doesNotMatch(x.log(), /typed keys/, 'a job\'s log is read-only');
});

test('a failed tool call and a failed turn: Stop, then an error with the reason', async (t) => {
  const x = session(t, 'fail');
  await waitFor(() => x.exit() !== null, { what: 'exit' });
  assert.equal(x.exit(), 1);
  assert.deepEqual(x.events, ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  assert.equal(x.s.lastError, 'The model stopped.');
  assert.match(x.log(), /✗ search_papers failed: Paper search failed\./);
  assert.match(x.log(), /Turn failed: The model stopped\./);
});

test('an error line: the session ends with that error', async (t) => {
  const x = session(t, 'error');
  await waitFor(() => x.exit() !== null, { what: 'exit' });
  assert.equal(x.exit(), 1);
  assert.equal(x.s.lastError, 'Not signed in. Run codex login.');
  assert.match(x.log(), /Error: Not signed in/);
});

test('stop ends the running process', async (t) => {
  const x = session(t, 'wait');
  await waitFor(() => x.events.includes('UserPromptSubmit'), { what: 'turn start' });
  assert.ok(x.s.pid > 0);
  x.s.kill();
  await waitFor(() => x.exit() !== null, { what: 'exit after stop', timeout: 15000 });
  assert.equal(x.s.running, false);
  assert.ok(!x.events.includes('Stop'), 'no turn end: it was stopped');
});

test('the lead: typed lines are the next message, sent with exec resume <session id>', async (t) => {
  const x = session(t, 'hello', { interactive: true });
  await waitFor(() => x.events.filter((e) => e === 'Stop').length === 1, { what: 'first turn' });
  await waitFor(() => !x.s.child, { what: 'first process gone' });
  assert.equal(x.s.running, true, 'the lead stays open between turns');
  const sid = x.s.sessionId;
  x.s.write('and mo');
  x.s.write('re\x7f\x7fre\r');
  await waitFor(() => x.events.filter((e) => e === 'Stop').length === 2, { what: 'second turn' });
  assert.deepEqual(x.turns, [{ prompt: 'hello', resume: false }, { prompt: 'and more', resume: true }]);
  const second = x.args()[1];
  assert.deepEqual(second.slice(second.indexOf('resume')), ['resume', sid, '--', 'and more']);
  assert.equal(x.s.sessionId, sid, 'the same conversation');
  assert.match(x.log(), /You: and more/);
  x.s.kill();
  await waitFor(() => x.exit() !== null, { what: 'exit' });
});

test('the lead resumed without a message waits; a message sent during a turn runs after it', async (t) => {
  const x = session(t, '', { interactive: true, resume: true });
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(x.turns.length, 0, 'nothing runs until the user writes');
  x.s.sessionId = '0199a213-81c0-7800-8aa1-bbab2a035a53';
  x.s.send('first');
  x.s.send('second');
  await waitFor(() => x.events.filter((e) => e === 'Stop').length === 2, { what: 'both turns' });
  assert.deepEqual(x.turns.map((u) => u.prompt), ['first', 'second']);
  assert.ok(x.turns.every((u) => u.resume));
});

test('core: a research Codex job feeds status, session id and log from its JSON lines', async (t) => {
  const { core, home, create, call } = fixture(t);
  const { claudeCmd } = require('./helpers');
  core.env.CC_CODEX = claudeCmd(FAKE);
  core.coreUrl = 'http://127.0.0.1:1';
  const p = create();
  call('approveQuestion', { id: p.id, text: 'Why?' });
  call('setPlan', { id: p.id, jobs: [job()] });
  const a = core.agentsCreate({ spaceId: p.spaceId, provider: 'codex', role: { id: 'worker' }, name: 'Job', prompt: 'read', mode: 'plan' },
    { research: { projectId: p.id, part: 'job', jobId: 'a' } });
  /** @type {string[]} */
  const seen = [];
  const orig = core.handleHook.bind(core);
  core.handleHook = (id, e, pl) => { if (id === a.id) seen.push(e); return orig(id, e, pl); };
  Core.prototype.launch.call(core, a, { resume: false });
  await waitFor(() => core.status.get(a.id)?.state === 'exited', { what: 'job ended', timeout: 15000 });
  assert.deepEqual(seen, ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop']);
  assert.match(a.sessionId, /^[0-9a-f-]{36}$/, 'the session id is kept for resume');
  assert.equal(core.status.get(a.id)?.counts.tools, 1);
  const log = core.agentsAttach({ id: a.id }).replay;
  assert.match(log, /without its own screen/);
  assert.match(log, /→ search_papers/);
  const args = fs.readFileSync(path.join(home, 'codex-exec-args.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(args[0].includes('exec') && args[0].includes('--json'));
  // Resume runs `codex exec resume <session id>`.
  Core.prototype.launch.call(core, a, { resume: true, prompt: 'go on' });
  await waitFor(() => fs.readFileSync(path.join(home, 'codex-exec-args.log'), 'utf8').trim().split('\n').length === 2, { what: 'resume' });
  const again = JSON.parse(fs.readFileSync(path.join(home, 'codex-exec-args.log'), 'utf8').trim().split('\n')[1]);
  assert.deepEqual(again.slice(again.indexOf('resume')), ['resume', a.sessionId, '--', 'go on']);
  await waitFor(() => core.status.get(a.id)?.state === 'exited', { what: 'resumed job ended', timeout: 15000 });
});

test('core: stopping a research Codex job ends its process and shows stopped', async (t) => {
  const { core, create, call } = fixture(t);
  const { claudeCmd } = require('./helpers');
  core.env.CC_CODEX = claudeCmd(FAKE);
  core.coreUrl = 'http://127.0.0.1:1';
  const p = create();
  call('approveQuestion', { id: p.id, text: 'Why?' });
  call('setPlan', { id: p.id, jobs: [job()] });
  const a = core.agentsCreate({ spaceId: p.spaceId, provider: 'codex', role: { id: 'worker' }, name: 'Job', prompt: 'wait here', mode: 'plan' },
    { research: { projectId: p.id, part: 'job', jobId: 'a' } });
  Core.prototype.launch.call(core, a, { resume: false });
  await waitFor(() => core.status.get(a.id)?.state === 'working', { what: 'working', timeout: 15000 });
  core.agentsStop({ id: a.id });
  await waitFor(() => !core.isRunning(a.id) && core.status.get(a.id)?.state === 'stopped', { what: 'stopped', timeout: 15000 });
});

test('core: a research Codex lead never sleeps: between turns it has no process to end', async (t) => {
  const { core, home, create } = fixture(t);
  const { claudeCmd } = require('./helpers');
  core.env.CC_CODEX = claudeCmd(FAKE);
  core.coreUrl = 'http://127.0.0.1:1';
  const p = create();
  const a = core.agentsCreate({ spaceId: p.spaceId, provider: 'codex', role: { id: 'worker' }, name: 'Lead', prompt: 'hello', mode: 'plan' },
    { research: { projectId: p.id, part: 'lead' } });
  Core.prototype.launch.call(core, a, { resume: false });
  await waitFor(() => core.status.get(a.id)?.state === 'idle' && !core.terms.get(a.id).child, { what: 'the turn to end', timeout: 15000 });
  core.rt.get(a.id).transcriptPath = path.join(home, 'codex-exec-args.log'); // any file: its record is on disk
  assert.equal(core.terms.get(a.id).pid, 0);
  assert.match(core.sleep.blocker(a.id), /no process/);
});

test('core: Codex outside research still starts in screen mode', (t) => {
  const { core, create } = fixture(t);
  core.coreUrl = 'http://127.0.0.1:1';
  const p = create();
  let seen = null;
  t.mock.method(require('node-pty'), 'spawn', (/** @type {string} */ file) => { seen = file; throw Error('captured'); });
  const a = core.agentsCreate({ spaceId: p.spaceId, provider: 'codex', role: { id: 'worker' }, name: 'Coder', prompt: 'fix it' });
  Core.prototype.launch.call(core, a, { resume: false });
  assert.ok(seen, 'a pseudo terminal, as before');
  assert.ok(!(core.terms.get(a.id) instanceof ExecSession));
});
