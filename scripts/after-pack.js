// @ts-check
'use strict';
/** electron-builder afterPack hook: finish the macOS app before it goes into the disk image. */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { makeHelperRunnable, fixHelperPath } = require('./node-pty-mac');

/** @param {any} context electron-builder's AfterPackContext */
module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const pty = path.join(app, 'Contents', 'Resources', 'app.asar.unpacked', 'node_modules', 'node-pty');
  makeHelperRunnable(pty);
  const file = path.join(pty, 'lib', 'unixTerminal.js');
  fs.writeFileSync(file, fixHelperPath(fs.readFileSync(file, 'utf8')));
  // No Apple certificate yet. Macs with Apple silicon refuse an app without any signature ("is damaged"), so sign it
  // ad hoc ("-"). macOS still asks the user once, see README. Last step: any later change breaks the signature.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
