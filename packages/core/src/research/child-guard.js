// @ts-check
'use strict';

// Ends this process by itself after a time limit, from another thread, so that even a process that
// blocks its own event loop cannot stay alive when the process that started it is gone.

const { Worker } = require('node:worker_threads');

/** @param {number} ms */
function endSelfAfter(ms) {
  const guard = new Worker("const { workerData } = require('node:worker_threads'); setTimeout(() => process.kill(process.pid, 'SIGKILL'), workerData);", { eval: true, workerData: ms });
  guard.unref(); // does not keep a process that has finished alive
}

module.exports = { endSelfAfter };
