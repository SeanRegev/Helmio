// @ts-check
'use strict';
/**
 * Codex for research agents, without its screen: one `codex exec --json` process per turn.
 *
 * Why: in screen mode Codex 0.179 adds tools no setting removes (mcp__codex_tui__* can start or message other
 * Codex sessions, plus read_mcp_resource, view_image, ...). `codex exec --json` has none of them.
 *
 * ExecSession looks like an AgentTerminal to core.js (running, pid, write, send, resize, kill, dispose,
 * screenText, the 'data' and 'exit' events), so Stop, the scrollback and the agent's view work unchanged.
 * What it does comes from the JSON lines on stdout: execEvents() turns each one into the hook events Helmio
 * already handles (SessionStart, UserPromptSubmit, PreToolUse, PostToolUse, Stop), and logLine() into one
 * readable line of the agent's log. Never the real Codex in tests: tests/fake-codex-exec.js prints the lines.
 */
const { EventEmitter } = require('events');
const childProcess = require('child_process'); // looked up at each call, so tests can watch spawn
const fs = require('fs');
const path = require('path');

/** Root options a research Codex keeps in exec mode as well (see delegate.js launchFor). */
const EXEC_FLAGS = ['--json', '--skip-git-repo-check', '--sandbox', 'read-only'];
/** What screen mode needs and exec mode must never get. */
const SCREEN_ONLY = ['--no-alt-screen', '--no-daemon', '--ask-for-approval', '-a'];
const LOG_TEXT_MAX = 300;

/**
 * The arguments of one turn. Root options (the --disable list and the -c tables from launchFor) go before `exec`,
 * the exec options after it, and the prompt last.
 * @param {{model?: string, effort?: string, sessionId?: string}} agent
 * @param {{resume: boolean, prompt: string, extra?: string[]}} opts
 * @returns {string[]}
 */
function execArgs(agent, opts) {
  const args = [...(opts.extra || []), '--disable', 'goals', '-c', 'approval_policy="never"', 'exec', ...EXEC_FLAGS];
  if (agent.model) args.push('--model', agent.model);
  if (agent.effort) args.push('-c', `model_reasoning_effort=${JSON.stringify(agent.effort)}`);
  if (opts.resume) {
    if (!agent.sessionId) throw new Error('No Codex session to resume.');
    args.push('resume', agent.sessionId);
  }
  args.push('--', opts.prompt || 'Continue.');
  return args;
}

const str = (/** @type {any} */ v) => (typeof v === 'string' ? v : '');
const short = (/** @type {string} */ s, n = LOG_TEXT_MAX) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** The tool an exec item stands for, in the names Helmio's status and log use. @param {any} item */
function toolOf(item) {
  switch (item.type) {
    case 'mcp_tool_call': return { name: `mcp__${str(item.server) || 'mcp'}__${str(item.tool) || 'tool'}`, input: item.arguments && typeof item.arguments === 'object' ? item.arguments : {} };
    case 'command_execution': return { name: 'Bash', input: { command: str(item.command) } };
    case 'web_search': return { name: 'WebSearch', input: { query: str(item.query) } };
    case 'file_change': {
      const files = Array.isArray(item.changes) ? item.changes.map((/** @type {any} */ c) => str(c && c.path)).filter(Boolean) : [];
      return { name: 'Edit', input: { file_path: files[0] || '', files } };
    }
    default: return null;
  }
}

/** Did this item fail? @param {any} item */
function itemFailed(item) {
  return item.status === 'failed' || Boolean(item.error) || (item.type === 'command_execution' && typeof item.exit_code === 'number' && item.exit_code !== 0);
}

/**
 * One JSON line of `codex exec --json` as hook events. `turn` carries what one turn has seen so far
 * (the last message, for Stop). Unknown lines give no event.
 * @param {any} ev @param {{last: string, error: string}} turn @param {string} [prompt] the turn's prompt
 * @returns {{event: string, payload: any}[]}
 */
function execEvents(ev, turn, prompt = '') {
  if (!ev || typeof ev !== 'object') return [];
  const item = ev.item && typeof ev.item === 'object' ? ev.item : null;
  switch (ev.type) {
    case 'thread.started': return [{ event: 'SessionStart', payload: { session_id: str(ev.thread_id), source: 'startup' } }];
    case 'turn.started': return [{ event: 'UserPromptSubmit', payload: { prompt } }];
    case 'item.started': {
      const t = item && toolOf(item);
      return t ? [{ event: 'PreToolUse', payload: { tool_name: t.name, tool_input: t.input, tool_use_id: str(item.id) } }] : [];
    }
    case 'item.completed': {
      if (!item) return [];
      if (item.type === 'agent_message') { turn.last = str(item.text); return []; }
      if (item.type === 'error') { turn.error = str(item.message); return []; }
      const t = toolOf(item);
      if (!t) return [];
      const failed = itemFailed(item);
      const response = failed ? { is_error: true, error: str(item.error && item.error.message) || str(item.error) } : {};
      return [{ event: 'PostToolUse', payload: { tool_name: t.name, tool_input: t.input, tool_use_id: str(item.id), tool_response: response } }];
    }
    case 'turn.completed': return [{ event: 'Stop', payload: { last_assistant_message: turn.last } }];
    case 'turn.failed':
      turn.error = str(ev.error && ev.error.message) || 'The turn failed.';
      return [{ event: 'Stop', payload: { last_assistant_message: turn.last, error: turn.error } }];
    case 'error': turn.error = str(ev.message) || 'Codex reported an error.'; return [];
    default: return [];
  }
}

/** One readable line of the agent's log for a JSON line, or '' for nothing to show. @param {any} ev */
function logLine(ev) {
  if (!ev || typeof ev !== 'object') return '';
  const item = ev.item && typeof ev.item === 'object' ? ev.item : null;
  switch (ev.type) {
    case 'thread.started': return `Session ${str(ev.thread_id)}`;
    case 'turn.started': return 'Working…';
    case 'item.started': {
      const t = item && toolOf(item);
      if (!t) return '';
      const detail = short(JSON.stringify(t.input), 160);
      return `→ ${item.type === 'mcp_tool_call' ? str(item.tool) : t.name} ${detail === '{}' ? '' : detail}`.trimEnd();
    }
    case 'item.completed': {
      if (!item) return '';
      if (item.type === 'agent_message') return `Codex: ${short(str(item.text), 2000)}`;
      if (item.type === 'reasoning') return '';
      if (item.type === 'error') return `Error: ${short(str(item.message))}`;
      const t = toolOf(item);
      if (!t) return '';
      return itemFailed(item) ? `✗ ${item.type === 'mcp_tool_call' ? str(item.tool) : t.name} failed${item.error ? `: ${short(str(item.error.message) || str(item.error))}` : ''}`
        : `✓ ${item.type === 'mcp_tool_call' ? str(item.tool) : t.name}`;
    }
    case 'turn.completed': return 'Turn ended.';
    case 'turn.failed': return `Turn failed: ${short(str(ev.error && ev.error.message) || 'no reason given')}`;
    case 'error': return `Error: ${short(str(ev.message))}`;
    default: return '';
  }
}

/**
 * Codex's own record of a session (its rollout file), for usage and limits: <CODEX_HOME>/sessions/YYYY/MM/DD/rollout-…-<id>.jsonl.
 * Only the newest days are looked at. '' if not found.
 * @param {string} home @param {string} threadId
 */
function findRollout(home, threadId) {
  if (!home || !/^[0-9a-f-]{36}$/i.test(threadId)) return '';
  const root = path.join(home, 'sessions');
  const dirs = (/** @type {string} */ d) => { try { return fs.readdirSync(d).filter((n) => /^\d+$/.test(n)).sort().reverse(); } catch { return []; } };
  let looked = 0;
  for (const y of dirs(root)) for (const m of dirs(path.join(root, y))) for (const d of dirs(path.join(root, y, m))) {
    if (++looked > 3) return '';
    const dir = path.join(root, y, m, d);
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    const hit = names.find((n) => n.endsWith(`${threadId}.jsonl`));
    if (hit) return path.join(dir, hit);
  }
  return '';
}

/** Ends a process and what it started (on Windows, cmd.exe or node start codex as a child). @param {number} pid */
function killTree(pid) {
  if (!pid) return;
  if (process.platform === 'win32') {
    try { childProcess.spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {}); } catch { /* gone */ }
  } else {
    try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ }
  }
}

/**
 * A research Codex session. Each turn is one process; `interactive` (the lead) keeps the session open between
 * turns and takes typed lines as the next message; a job ends with its one turn.
 */
class ExecSession extends EventEmitter {
  /**
   * @param {{file: string, args: (prompt: string, resume: boolean) => (string[]|string), cwd: string, env: NodeJS.ProcessEnv,
   *   scrollback?: {push: (s: string) => void}, interactive?: boolean, prompt?: string, resume?: boolean, intro?: string}} spec
   *   args: the command line of a turn (array, or on Windows a ready-made string, as spawnSpec gives it)
   */
  constructor(spec) {
    super();
    this.spec = spec;
    this.running = true;
    this.killed = false;
    /** @type {number|null} */
    this.exitCode = null;
    this.pid = 0;
    this.cols = 120;
    this.rows = 32;
    this.bracketedPaste = false;
    /** @type {import('child_process').ChildProcess|null} */
    this.child = null;
    /** Messages typed while a turn runs: sent as the next turn. @type {string[]} */
    this.pending = [];
    this.typed = '';
    this.turn = { last: '', error: '' };
    this.lastError = '';
    /** Codex's thread id, from thread.started. */
    this.sessionId = '';
    this.resumable = Boolean(spec.resume);
    // core.flushScreen writes to this; there is no screen to parse.
    this.screen = { write: (/** @type {string} */ _d, /** @type {() => void} */ cb) => { if (cb) cb(); }, dispose() {} };
    if (spec.intro) this.print(spec.intro);
    const first = spec.prompt || '';
    // Resumed without a message: the lead waits for the user; nothing to run yet.
    if (first || !spec.interactive) setImmediate(() => this.runTurn(first, Boolean(spec.resume)));
  }

  /** A line in the log. @param {string} text */
  print(text) {
    const data = `${text.replace(/\r?\n/g, '\r\n')}\r\n`;
    if (this.spec.scrollback) this.spec.scrollback.push(data);
    this.emit('data', data);
  }

  /** @param {string} prompt @param {boolean} resume */
  runTurn(prompt, resume) {
    if (!this.running || this.child) return;
    this.turn = { last: '', error: '' };
    let args;
    try { args = this.spec.args(prompt, resume); } catch (e) { this.fail(/** @type {Error} */ (e).message); return; }
    /** @type {import('child_process').SpawnOptions} */
    const o = { cwd: this.spec.cwd, env: this.spec.env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true };
    let list = /** @type {string[]} */ (args);
    if (typeof args === 'string') { list = [args]; Object.assign(o, { windowsVerbatimArguments: true, argv0: `"${this.spec.file}"` }); }
    let child;
    try { child = childProcess.spawn(this.spec.file, list, o); } catch (e) { this.fail(/** @type {Error} */ (e).message); return; }
    this.child = child;
    this.pid = child.pid || 0;
    this.emit('turn', prompt);
    let buf = '';
    /** @type {any} */ (child.stdout).setEncoding('utf8');
    /** @type {any} */ (child.stdout).on('data', (/** @type {string} */ d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (line) this.onLine(line, prompt);
      }
    });
    let errText = '';
    /** @type {any} */ (child.stderr).setEncoding('utf8');
    /** @type {any} */ (child.stderr).on('data', (/** @type {string} */ d) => { errText = (errText + d).slice(-2000); });
    let closed = false;
    const close = (/** @type {number|null} */ code) => {
      if (closed) return;
      closed = true;
      if (buf.trim()) this.onLine(buf.trim(), prompt);
      this.child = null;
      this.pid = 0;
      if (code && !this.killed && !this.turn.error) this.turn.error = short(errText) || `Codex ended with code ${code}.`;
      if (this.turn.error) { this.lastError = this.turn.error; if (!this.killed) this.print(`Error: ${this.turn.error}`); }
      if (this.killed) return this.end(code === null ? -1 : code);
      if (!this.spec.interactive) return this.end(code === null ? -1 : code);
      this.resumable = this.resumable || Boolean(this.sessionId);
      this.emit('turn-end', code);
      const next = this.pending.shift();
      if (next !== undefined) this.runTurn(next, this.resumable);
    };
    // A program that cannot start sends 'error' and may never send 'close'.
    child.on('error', (e) => { this.turn.error = e.message; if (!child.pid) close(-1); });
    child.on('close', close);
  }

  /** @param {string} line @param {string} prompt */
  onLine(line, prompt) {
    let ev;
    try { ev = JSON.parse(line); } catch { this.print(line); return; }
    if (ev && ev.type === 'thread.started' && typeof ev.thread_id === 'string') this.sessionId = ev.thread_id;
    const text = logLine(ev);
    if (text) this.print(text);
    for (const h of execEvents(ev, this.turn, prompt)) this.emit('hook', h.event, h.payload);
  }

  /** @param {string} message */
  fail(message) {
    this.lastError = message;
    this.print(`Error: ${message}`);
    if (!this.spec.interactive) this.end(-1);
  }

  /** @param {number} code */
  end(code) {
    if (!this.running) return;
    this.running = false;
    this.exitCode = code;
    this.emit('exit', code);
  }

  /** Typed keys. A research job's log is read-only; the lead takes a line and Enter as its next message. @param {string} data */
  write(data) {
    if (!this.spec.interactive || !this.running) return;
    for (const ch of String(data).replace(/\x1b\[[0-9;?]*[A-Za-z~]/g, '')) {
      if (ch === '\r' || ch === '\n') {
        const text = this.typed.trim();
        this.typed = '';
        this.emit('data', '\r\n');
        if (text) this.send(text);
      } else if (ch === '\x7f' || ch === '\b') {
        if (this.typed) { this.typed = this.typed.slice(0, -1); this.emit('data', '\b \b'); }
      } else if (ch >= ' ') {
        this.typed += ch;
        this.emit('data', ch);
      }
    }
  }

  /** The next message: now, or after the turn that runs. @param {string} text */
  send(text) {
    if (!this.running) return;
    this.print(`You: ${text}`);
    if (this.child) this.pending.push(text);
    else this.runTurn(text, this.resumable || Boolean(this.sessionId));
  }

  /** No screen: nothing to resize. @param {number} cols @param {number} rows */
  resize(cols, rows) { this.cols = cols; this.rows = rows; }

  /** There is no screen with prompts on it. */
  screenText() { return ''; }

  kill() {
    if (!this.running || this.killed) return;
    this.killed = true;
    if (this.child && this.child.pid) killTree(this.child.pid);
    else this.end(-1);
  }

  dispose() { this.removeAllListeners('turn'); }
}

module.exports = { ExecSession, execArgs, execEvents, logLine, findRollout, EXEC_FLAGS, SCREEN_ONLY };
