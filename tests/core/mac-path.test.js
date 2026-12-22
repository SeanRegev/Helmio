'use strict';
// PATH on macOS for an app opened from Finder (core/mac-path.js). The shells here are scripts, so it runs on Linux too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { tempHome, rmrf } = require('./helpers');
const { parseShellPath, mergePaths, useShellPath, prepareMacEnv } = require('../../packages/core/src/mac-path');

const skip = process.platform === 'win32' && 'a POSIX shell';
/** @param {any} t @param {string} body */
function shell(t, body) {
  const home = tempHome();
  t.after(() => rmrf(home));
  const file = path.join(home, 'myshell');
  fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return { home, file };
}

test('the PATH is read between the marks, whatever the startup files print', () => {
  assert.equal(parseShellPath('Welcome!\n__HELMIO_PATH__\n/a:/b\n__HELMIO_PATH__\nbye'), '/a:/b');
  assert.equal(parseShellPath('nothing'), '');
  assert.equal(mergePaths('/a:/b', '', '/b:/c'), '/a:/b:/c');
});

test('the shell\'s folders come first, then ours, then ~/.local/bin', { skip }, (t) => {
  // called as: myshell -i -l -c <command>
  const { home, file } = shell(t, 'echo "Welcome!"\nPATH="/from/shell:/usr/bin" exec /bin/sh -c "$4"');
  fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true });
  const env = { SHELL: file, HOME: home, PATH: '/usr/bin:/bin' };
  useShellPath(env);
  assert.deepEqual(env.PATH.split(':').slice(0, 4), ['/from/shell', '/usr/bin', '/bin', path.join(home, '.local', 'bin')]);
});

test('a shell that fails leaves our own folders', { skip }, (t) => {
  const { home, file } = shell(t, 'exit 1');
  const env = { SHELL: file, HOME: home, PATH: '/usr/bin:/bin' };
  useShellPath(env);
  assert.ok(env.PATH.startsWith('/usr/bin:/bin'));
});

test('only the installed Mac app asks the shell; a missing language becomes UTF-8, a set one stays', { skip }, (t) => {
  const { home, file } = shell(t, 'PATH="/from/shell" exec /bin/sh -c "$4"');
  const run = (/** @type {any} */ extra, /** @type {NodeJS.Platform} */ platform = 'darwin') => {
    const env = { SHELL: file, HOME: home, PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', ...extra };
    prepareMacEnv(env, platform);
    return [env.PATH.startsWith('/from/shell'), env.LANG];
  };
  assert.deepEqual(run({}), [true, 'en_US.UTF-8']);
  assert.deepEqual(run({ LANG: 'he_IL.UTF-8' }), [true, 'he_IL.UTF-8']);
  assert.deepEqual(run({ CC_NO_SYSTEM_PATH: '1' }), [false, 'en_US.UTF-8']);
  assert.deepEqual(run({ ELECTRON_RUN_AS_NODE: '' }), [false, undefined]);
  assert.deepEqual(run({}, 'linux'), [false, undefined]);
});
