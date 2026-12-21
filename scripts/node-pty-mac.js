// @ts-check
'use strict';
/**
 * Two things node-pty 1.1.0 gets wrong for macOS. Its spawn-helper starts every terminal's program, but
 *   - it is published without the execute permission (fixed after `npm ci`: scripts/postinstall.js), and
 *   - in an app, node-pty adds ".unpacked" to a path that has it already (fixed in the app: scripts/after-pack.js).
 */
const fs = require('fs');
const path = require('path');

/** @param {string} ptyDir node_modules/node-pty */
function makeHelperRunnable(ptyDir) {
  for (const arch of ['arm64', 'x64']) {
    const file = path.join(ptyDir, 'prebuilds', `darwin-${arch}`, 'spawn-helper');
    if (fs.existsSync(file)) fs.chmodSync(file, 0o755);
  }
}

const WRONG = "helperPath.replace('app.asar', 'app.asar.unpacked')";
const RIGHT = "helperPath.replace(/app\\.asar(?!\\.unpacked)/, 'app.asar.unpacked')";

/** @param {string} source lib/unixTerminal.js @returns {string} */
function fixHelperPath(source) {
  if (source.includes(RIGHT)) return source;
  if (!source.includes(WRONG)) throw new Error('node-pty looks up spawn-helper in another way now: check scripts/node-pty-mac.js');
  return source.replace(WRONG, () => RIGHT);
}

module.exports = { makeHelperRunnable, fixHelperPath };
