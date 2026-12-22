// @ts-check
'use strict';
/**
 * Sleep: the process of an agent that has been Done for a while is ended to free its memory, and started again with
 * the same conversation when the user types, sends a message or presses Wake. Off unless "Put idle agents to sleep"
 * is set (ui-settings.json: sleepMinutes; keepAwake lists the agents that never sleep).
 *
 * A sleeping agent is a stopped one whose status.detail is SLEEPING. That way the contract (protocol.js) needs no new
 * state, and everything that copes with a stopped agent copes with a sleeping one.
 *
 * Ending a process loses whatever only it knows. So blocker() names the reason to leave an agent alone, and
 * "cannot tell" is a reason too.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ERRORS } = require('../../shared/protocol');
const { RpcError } = require('./errors');
const { descendants } = require('./procs');

const SLEEPING = 'Sleeping';
const CHECK_MS = 5000;
/** Listing processes is slow on Windows: after a "no", ask again this much later. */
const RECHECK_MS = 60_000;
/** After the woken program says it is ready, its input line needs a moment. */
const READY_MS = 400;
const ENTER_MS = 150; // Enter must come apart from the text, see terminal.js
/** Text typed to wake an agent is dropped when it takes longer than this to be ready. */
const WAKE_MS = 120_000;
const PENDING_MAX = 200_000;

const PASTE = /\x1b\[200~[\s\S]*?(?:\x1b\[201~|$)/g;
/**
 * What a terminal sends by itself: focus in and out, mouse, and its answers to questions, which it also gives
 * when an old screen is replayed.
 */
const REPORTS = /\x1b\[[IO]|\x1b\[<[\d;]*[Mm]|\x1b\[M[\s\S]{3}|\x1b\[[?>=]?[\d;]*(?:c|n|R|\$y|t)|\x1b\[\?\d+u|\x1b[P\]_][\s\S]*?(?:\x07|\x1b\\)/g;
const OTHER_KEYS = /\x1b\[[\d;]*[A-Za-z~]|\x1bO.|\x1b[\s\S]?/g;

/** Input without the terminal's own reports. @param {string} data */
const keysOnly = (data) => (data.includes('\x1b') ? data.replace(REPORTS, '') : data);

/** Is this someone typing (not an arrow key, a click or a report)? @param {string} data */
function wakes(data) {
  return /[^\x00-\x1f\x7f]|[\r\n]/.test(keysOnly(data).replace(OTHER_KEYS, (m) => (m === '\x1b[200~' ? 'p' : '')));
}

/** Typed text as the prompts to send, each with its Enter, and a rest without. @param {string} text */
function splitEnters(text) {
  /** @type {Array<{text: string, enter: boolean}>} */
  const out = [];
  let cur = '';
  for (const t of text.match(/\x1b\[200~[\s\S]*?\x1b\[201~|\r|[^\r\x1b]+|\x1b/g) || []) {
    if (t === '\r') { out.push({ text: cur, enter: true }); cur = ''; } else cur += t;
  }
  if (cur) out.push({ text: cur, enter: false });
  return out;
}

/** "/rc active" in Claude's footer, or the line it prints. Its screen moves the cursor instead of writing spaces. @param {string} text */
function showsRemoteControl(text) {
  const t = text.replace(/\x1b\[[\d;?]*[A-Za-z]/g, '').replace(/\s+/g, '');
  return /\/rcactive|remote-controlisactive/i.test(t);
}

/**
 * Remote Control that is not on screen: turned on for every session in Claude's own settings, or noted in the
 * conversation since the process started. Reads whole files, so only right before a sleep.
 * @param {NodeJS.ProcessEnv} env @param {string} transcript @param {number} since
 */
function remoteControlOnDisk(env, transcript, since) {
  const dir = env.CLAUDE_CONFIG_DIR;
  const files = dir ? [path.join(dir, '.claude.json'), path.join(dir, 'settings.json')]
    : [path.join(os.homedir(), '.claude.json'), path.join(os.homedir(), '.claude', 'settings.json')];
  for (const f of files) {
    try { if (/"remoteControlAtStartup"\s*:\s*true/.test(fs.readFileSync(f, 'utf8'))) return true; } catch { /* no such file */ }
  }
  return fs.readFileSync(transcript, 'utf8').split('\n').some((l) => {
    if (!l.includes('"bridge_status"')) return false;
    try { const e = JSON.parse(l); return e.subtype === 'bridge_status' && !(Date.parse(e.timestamp) < since); } catch { return true; }
  });
}

/**
 * What is known about one process of an agent (forgotten at the next launch).
 * @typedef {Object} Live
 * @property {number} lastInput     when the user last pressed a key in it
 * @property {boolean} draft        keys since the last Enter: there may be unsent text
 * @property {boolean} entered      Enter was pressed and no prompt followed (yet): a slash command, a menu
 * @property {string} line          the line being typed, to notice /rc
 * @property {boolean} remote       Remote Control was turned on
 * @property {string} sid           the session its last hook named (/clear starts another)
 * @property {string} firstMode     permission mode of its first hook
 * @property {string} mode          and of its last one (Shift+Tab changes it)
 * @property {number|null} background  Claude's background tasks and scheduled jobs; null: not known
 * @property {number} firstPromptAt
 * @property {number} checkAt       do not look at its processes before this
 */
/** @returns {Live} */
const newLive = () => ({ lastInput: 0, draft: false, entered: false, line: '', remote: false, sid: '', firstMode: '', mode: '', background: null, firstPromptAt: 0, checkAt: 0 });

class Sleep {
  /** @param {any} core @param {{descendants?: typeof descendants}} [deps] */
  constructor(core, deps = {}) {
    this.core = core;
    this.descendants = deps.descendants || descendants;
    /** @type {Map<string, Live>} */
    this.live = new Map();
    /** @type {Map<string, {text: string, at: number, timer: NodeJS.Timeout|null}>} agents being woken, and what was typed meanwhile */
    this.waking = new Map();
    /** @type {Set<string>} */
    this.checking = new Set();
    this.lastCheck = 0;
    core.on('broadcast', (/** @type {string} */ event, /** @type {any} */ data) => { if (event === 'agent.status') this.onStatus(data); });
  }

  /** @param {string} id @returns {Live} */
  of(id) {
    let l = this.live.get(id);
    if (!l) { l = newLive(); this.live.set(id, l); }
    return l;
  }

  // ---- what the core tells us ----------------------------------------------------------------

  /** @param {string} id */
  onLaunch(id) { this.live.set(id, newLive()); }

  /** @param {string} id */
  onRemove(id) {
    this.live.delete(id);
    this.forget(id);
  }

  /** @param {string} id @param {string} event @param {any} payload */
  onHook(id, event, payload) {
    const p = payload && typeof payload === 'object' ? payload : {};
    if (p.agent_id) return; // a subagent's; status.subagents counts those
    const l = this.of(id);
    if (typeof p.session_id === 'string' && p.session_id) l.sid = p.session_id;
    if (typeof p.permission_mode === 'string' && p.permission_mode) {
      l.mode = p.permission_mode;
      l.firstMode = l.firstMode || l.mode;
    }
    if (event === 'SessionStart' && (p.source === 'startup' || p.source === 'resume')) l.background = 0;
    if (event === 'UserPromptSubmit') {
      l.firstPromptAt = l.firstPromptAt || Date.now();
      l.entered = false;
      l.background = null;
    }
    if (event === 'Stop') {
      l.background = Array.isArray(p.background_tasks) ? p.background_tasks.length + (Array.isArray(p.session_crons) ? p.session_crons.length : 0) : null;
    }
  }

  /** Keys the user sent to a running agent. @param {string} id @param {string} data */
  onKeys(id, data) {
    const keys = keysOnly(data);
    if (!keys) return;
    const l = this.of(id);
    l.lastInput = Date.now();
    const s = this.core.status.get(id);
    if (s && s.state === 'needs_you' && s.permission) return; // an answer, not a message
    const text = keys.replace(PASTE, 'p');
    const last = text.lastIndexOf('\r');
    l.draft = last < 0 || last < text.length - 1;
    if (last >= 0) l.entered = true;
    for (const part of text.split(/(\r)/)) {
      if (part !== '\r') { l.line = (l.line + part).slice(-200); continue; }
      if (/^\s*\/(rc|remote)/.test(l.line)) l.remote = true;
      l.line = '';
    }
  }

  // ---- going to sleep ------------------------------------------------------------------------

  /** Idle time before sleep, 0 = never. CC_SLEEP_MS is for tests. */
  idleMs() {
    const test = Number(this.core.env.CC_SLEEP_MS);
    if (test > 0) return test;
    const m = this.core.uiSettings().sleepMinutes;
    return Number.isFinite(m) && m > 0 ? m * 60_000 : 0;
  }

  /** Tests, with their short sleep time, also ask again sooner. */
  recheckMs() { return Number(this.core.env.CC_SLEEP_MS) > 0 ? 1000 : RECHECK_MS; }

  /** Core.tick. @param {number} now */
  tick(now) {
    if (now - this.lastCheck < Math.min(CHECK_MS, Number(this.core.env.CC_SLEEP_MS) || CHECK_MS)) return;
    this.lastCheck = now;
    const ms = this.idleMs();
    if (!ms) return;
    for (const id of [...this.core.terms.keys()]) {
      if (!this.checking.has(id) && this.idleSince(id) + ms <= now && !this.blocker(id)) this.trySleep(id, ms);
    }
  }

  /** @param {string} id */
  idleSince(id) {
    const s = this.core.status.get(id);
    const last = s && s.history && s.history[s.history.length - 1];
    return Math.max((last && last[0]) || Date.now(), this.of(id).lastInput);
  }

  /** Why this agent may not sleep, or ''. @param {string} id @returns {string} */
  blocker(id) {
    const { core } = this;
    const a = core.agents.get(id);
    const s = core.status.get(id);
    const r = core.rt.get(id);
    const term = core.terms.get(id);
    if (!a || !s || !r || !term || !term.running) return 'not running';
    if (a.provider === 'custom') return 'its conversation cannot be resumed';
    if (a.research && a.provider === 'codex') return 'it has no process between its turns'; // codex-exec.js
    if (s.state !== 'idle') return 'not done';
    if (s.subagents && s.subagents.running > 0) return 'its subagents work';
    if (this.waking.has(id) || core.restartPending.has(id)) return 'it is starting';
    const keep = core.uiSettings().keepAwake;
    if (Array.isArray(keep) && keep.includes(id)) return 'the user keeps it awake';
    if (!r.hookSinceLaunch) return 'it reports no status';
    const l = this.of(id);
    if (l.draft || l.entered) return 'there may be unsent text';
    if (!a.sessionId || l.sid !== a.sessionId) return 'its conversation is not the one we would resume';
    if (!r.transcriptPath || !fs.existsSync(r.transcriptPath)) return 'its conversation is not on disk';
    if (l.mode !== l.firstMode) return 'its permission mode was changed'; // a resume would start with the first one
    if (a.provider !== 'codex') {
      if (l.background === null) return 'it does not say if something runs in the background';
      if (l.background > 0) return 'something runs in the background';
      const sb = core.scrollbacks.get(id);
      if (l.remote || showsRemoteControl(term.screenText()) || (sb && showsRemoteControl(sb.toString()))) return 'Remote Control is on';
    }
    for (const t of core.tasks.tasks.values()) {
      if ((t.state === 'running' || t.state === 'review') && (t.agentId === id || t.reviewerId === id)) return 'it works on a task';
    }
    if (a.createdBy !== undefined && a.createdBy !== '' && !core.delegate.look(id).done) return 'its turn is not over';
    for (const c of core.agents.values()) if (c.createdBy === id && !core.delegate.look(c.id).done) return 'an agent it started works';
    return '';
  }

  /** @param {string} id @param {number} ms */
  async trySleep(id, ms) {
    const { core } = this;
    const term = core.terms.get(id);
    const l = this.of(id);
    if (Date.now() < l.checkAt) return;
    if (core.agents.get(id).provider !== 'codex') {
      const r = core.rt.get(id);
      let remote = true;
      try { remote = remoteControlOnDisk(core.env, r.transcriptPath, r.launchAt); } catch { /* cannot tell */ }
      if (remote) { l.checkAt = Date.now() + this.recheckMs(); return; }
    } else {
      l.checkAt = Date.now() + this.recheckMs();
      this.checking.add(id);
      let procs = null;
      try { procs = await this.descendants(term.pid); } finally { this.checking.delete(id); }
      // Codex and its MCP servers start before the first prompt; what came later may be a command that still runs.
      if (!procs || !l.firstPromptAt || procs.some((p) => p.startedAt > l.firstPromptAt && !/^(codex|conhost)/i.test(p.name))) return;
      // Things may have changed while we looked.
      if (core.terms.get(id) !== term || this.blocker(id) || this.idleSince(id) + ms > Date.now()) return;
    }
    core.agentsStop({ id }, SLEEPING);
  }

  // ---- waking up -----------------------------------------------------------------------------

  /** @param {string} id */
  isSleeping(id) {
    const s = this.core.status.get(id);
    return Boolean(s && s.state === 'stopped' && s.detail === SLEEPING);
  }

  /**
   * Input for an agent that sleeps or is waking: wakes it, and keeps the text until it is ready.
   * @param {string} id @param {string} data
   * @returns {boolean} false: not ours, send it to the process
   */
  input(id, data) {
    let w = this.waking.get(id);
    if (!w && !this.isSleeping(id)) return false;
    if (w) {
      const s = this.core.status.get(id);
      if (s && s.state === 'needs_you') return false; // a start screen asks something: the keys answer it
    } else {
      if (!wakes(data)) return true;
      const a = this.core.agents.get(id);
      const r = this.core.rt.get(id);
      // Without its conversation a launch would run the agent's first prompt again.
      if (!a.sessionId || !r || !r.transcriptPath || !fs.existsSync(r.transcriptPath)) {
        this.core.update(id, (/** @type {any} */ st) => ({ status: { ...st, detail: '', updatedAt: Date.now() } }));
        throw new RpcError(ERRORS.NOT_RUNNING, 'its conversation was not found, so it cannot be woken');
      }
      w = { text: '', at: Date.now(), timer: null };
      this.waking.set(id, w);
      this.core.agentsResume({ id });
      if (!this.waking.has(id)) return true; // it could not start, and its terminal says why
    }
    const keys = keysOnly(data);
    // The Enter or space that only woke it is not a message.
    if ((w.text || keys.trim()) && w.text.length + keys.length <= PENDING_MAX) w.text += keys;
    return true;
  }

  /** agents.send to a sleeping agent. @param {string} id @param {string} text @returns {boolean} */
  send(id, text) {
    if (!this.waking.has(id) && !this.isSleeping(id)) return false;
    return this.input(id, `${/[\r\n]/.test(text) ? `\x1b[200~${text}\x1b[201~` : text}\r`);
  }

  /** @param {any} st AgentStatus */
  onStatus(st) {
    const w = this.waking.get(st.agentId);
    if (!w) return;
    if (st.state === 'exited' || (st.state === 'stopped' && !this.isSleeping(st.agentId))) this.forget(st.agentId);
    else if (st.state === 'idle' && !w.timer) {
      w.timer = setTimeout(() => this.deliver(st.agentId, w), READY_MS);
      w.timer.unref();
    }
  }

  /** @param {string} id @param {{text: string, at: number, timer: NodeJS.Timeout|null}} w */
  deliver(id, w) {
    if (this.waking.get(id) !== w) return;
    w.timer = null;
    const s = this.core.status.get(id);
    if (!s || s.state === 'starting' || s.state === 'needs_you') return; // the next idle tries again
    this.waking.delete(id);
    const term = this.core.terms.get(id);
    if (!w.text || !term || !term.running) return;
    if (Date.now() - w.at > WAKE_MS) {
      const a = this.core.agents.get(id);
      this.core.notify(`${a ? a.name : id} is awake`, 'It took long to start, so what you typed was not sent.', id, 'info');
      return;
    }
    this.onKeys(id, w.text);
    for (const part of splitEnters(w.text)) {
      term.enqueue(async () => {
        term.rawWrite(part.text);
        if (!part.enter) return;
        await new Promise((r) => setTimeout(r, ENTER_MS));
        term.rawWrite('\r');
        await new Promise((r) => setTimeout(r, ENTER_MS));
      });
    }
  }

  /** @param {string} id */
  forget(id) {
    const w = this.waking.get(id);
    if (w && w.timer) clearTimeout(w.timer);
    this.waking.delete(id);
  }
}

module.exports = { Sleep, SLEEPING, keysOnly, wakes, splitEnters, showsRemoteControl, remoteControlOnDisk };
