// @ts-check
'use strict';
/**
 * The processes below one of our agents, with the time each one started. sleep.js asks for them before it ends a
 * Codex, which does not say whether a command it started still runs. Read when needed, never polled.
 */
const { execFile } = require('child_process');
const fs = require('fs');

/** @typedef {{pid: number, ppid: number, name: string, startedAt: number}} Proc */

const TIMEOUT_MS = 15_000;
/** Linux reports start times in ticks of 1/100 s on every platform Node runs on. */
const TICKS = 100;
const WINDOWS_QUERY = "Get-CimInstance Win32_Process | ForEach-Object { $t = 0; if ($_.CreationDate) { $t = ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }; \"$($_.ProcessId) $($_.ParentProcessId) $t $($_.Name)\" }";

/** @param {string} etime ps: [[days-]hours:]minutes:seconds @returns {number} seconds, NaN when unreadable */
function elapsedSeconds(etime) {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime);
  return m ? Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3]) * 60 + Number(m[4]) : NaN;
}

/** @param {string} text lines of "pid ppid startedAtMs name" (Windows) @returns {Proc[]} */
function parseWindows(text) {
  return text.split(/\r?\n/).flatMap((l) => {
    const m = /^(\d+) (\d+) (\d+) (.*)$/.exec(l.trim());
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), startedAt: Number(m[3]), name: m[4] }] : [];
  });
}

/** @param {string} text `ps -axo pid=,ppid=,etime=,comm=` @param {number} now @returns {Proc[]} */
function parsePs(text, now) {
  return text.split('\n').flatMap((l) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(l);
    return m ? [{ pid: Number(m[1]), ppid: Number(m[2]), startedAt: now - elapsedSeconds(m[3]) * 1000, name: m[4].split('/').pop() || '' }] : [];
  });
}

/** @returns {Proc[]} */
function readLinux() {
  const boot = Number((/^btime (\d+)$/m.exec(fs.readFileSync('/proc/stat', 'utf8')) || [])[1]) * 1000;
  const out = [];
  for (const dir of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(dir)) continue;
    try {
      const text = fs.readFileSync(`/proc/${dir}/stat`, 'utf8');
      const end = text.lastIndexOf(')'); // the name may hold spaces and brackets
      const f = text.slice(end + 2).split(' ');
      if (f[0] === 'Z') continue;
      out.push({ pid: Number(dir), ppid: Number(f[1]), name: text.slice(text.indexOf('(') + 1, end), startedAt: boot + (Number(f[19]) * 1000) / TICKS });
    } catch { /* it ended meanwhile */ }
  }
  return out;
}

/** @param {string} file @param {string[]} args @returns {Promise<string>} */
function run(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (e, out) => (e ? reject(e) : resolve(String(out))));
  });
}

/** Every process below pid. @param {Proc[]} all @param {number} pid @returns {Proc[]} */
function below(all, pid) {
  const out = [];
  const seen = new Set([pid]);
  const queue = all.filter((p) => p.pid === pid);
  for (let parent = queue.shift(); parent; parent = queue.shift()) {
    for (const p of all) {
      // Windows keeps the number of a parent that is gone, and may give it to a new process: a child is never older.
      if (p.ppid !== parent.pid || seen.has(p.pid) || p.startedAt < parent.startedAt) continue;
      seen.add(p.pid);
      out.push(p);
      queue.push(p);
    }
  }
  return out;
}

/**
 * @param {number} pid @param {NodeJS.Platform} [platform]
 * @returns {Promise<Proc[]|null>} null: could not tell
 */
async function descendants(pid, platform = process.platform) {
  try {
    const all = platform === 'win32' ? parseWindows(await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_QUERY]))
      : platform === 'linux' ? readLinux()
        : parsePs(await run('ps', ['-axo', 'pid=,ppid=,etime=,comm=']), Date.now());
    return all.some((p) => p.pid === pid) ? below(all, pid) : null;
  } catch {
    return null;
  }
}

module.exports = { descendants, below, parseWindows, parsePs, elapsedSeconds };
