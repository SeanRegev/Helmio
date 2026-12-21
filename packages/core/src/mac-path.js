// @ts-check
'use strict';
/**
 * PATH on macOS. An app opened from Finder or the Dock gets only the system folders, not the ones the user's shell
 * adds (Homebrew, ~/.local/bin, nvm), so `claude` and `codex` would not be found. Ask the login shell for its PATH.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const MARK = '__HELMIO_PATH__';

/** What the shell printed between the marks; its startup files may print too. @param {string} out */
function parseShellPath(out) {
  const m = new RegExp(`${MARK}\\r?\\n(.*)\\r?\\n${MARK}`).exec(out);
  return m ? m[1].trim() : '';
}

/** Join PATH values, first one first, each folder once. @param {...string} values */
function mergePaths(...values) {
  return [...new Set(values.flatMap((v) => v.split(':')).filter(Boolean))].join(':');
}

/** @param {NodeJS.ProcessEnv} env @returns {string} '' when the shell gives no answer in time */
function askShell(env) {
  let shell = env.SHELL;
  if (!shell) try { shell = os.userInfo().shell || ''; } catch { /* no user entry */ }
  const clean = { ...env };
  delete clean.ELECTRON_RUN_AS_NODE; // the core's own; an Electron program in a startup file must not get it
  const r = spawnSync(shell || '/bin/zsh', ['-i', '-l', '-c', `echo ${MARK}; /usr/bin/printenv PATH; echo ${MARK}`], {
    encoding: 'utf8', env: clean, timeout: 5000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'ignore'],
  });
  return parseShellPath(r.stdout || '');
}

/**
 * Give env the PATH of the user's shell, then its own folders, then the usual install folders that exist.
 * @param {NodeJS.ProcessEnv} env
 */
function useShellPath(env) {
  const home = env.HOME || os.homedir();
  const usual = [path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'].filter((d) => fs.existsSync(d));
  env.PATH = mergePaths(askShell(env), env.PATH || '', usual.join(':'));
}

/** The installed app's core on macOS, before anything is started from it. @param {NodeJS.ProcessEnv} env @param {NodeJS.Platform} [platform] */
function prepareMacEnv(env, platform = process.platform) {
  if (platform !== 'darwin' || !env.ELECTRON_RUN_AS_NODE) return; // from a terminal (development) env is complete
  if (!env.CC_NO_SYSTEM_PATH) useShellPath(env);
  // Finder gives no language either; without one, programs in the terminals fall back to ASCII. Terminal.app sets it too.
  if (!env.LANG && !env.LC_ALL && !env.LC_CTYPE) env.LANG = 'en_US.UTF-8';
}

module.exports = { parseShellPath, mergePaths, useShellPath, prepareMacEnv };
