// node-pty 1.1 is a Node-API addon: the same binary works under Node (development, tests) and
// Electron (the packaged app), so no rebuild step is needed. Windows and macOS use its prebuilt binaries.
'use strict';
const path = require('path');
const { makeHelperRunnable } = require('./node-pty-mac');

if (process.platform === 'darwin') makeHelperRunnable(path.join(__dirname, '..', 'node_modules', 'node-pty'));
