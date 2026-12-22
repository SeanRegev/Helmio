// @ts-check
'use strict';
// macOS: the app offers to move itself out of a disk image or a translocated copy (main/mac-install.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { offerMove, runsFromTemporaryPlace } = require('../../packages/app/src/main/mac-install.js');

const DMG = '/Volumes/Helmio 0.9.0/Helmio.app/Contents/MacOS/Helmio';
const MOVED = '/private/var/folders/ab/T/AppTranslocation/1234/d/Helmio.app/Contents/MacOS/Helmio';
const HOME = '/Applications/Helmio.app/Contents/MacOS/Helmio';

/** @param {any} [o] */
function run(o = {}) {
  /** @type {string[]} */ const did = [];
  const app = { isPackaged: true, moveToApplicationsFolder: () => { did.push('move'); if (o.fails) throw new Error('no'); return true; }, ...(o.app || {}) };
  const dialog = { showMessageBoxSync: () => { did.push('ask'); return o.answer || 0; }, showErrorBox: () => did.push('error') };
  return { result: offerMove({ app, dialog, execPath: DMG, env: {}, platform: 'darwin', ...(o.deps || {}) }), did };
}

test('only a place that goes away', () => {
  assert.deepEqual([DMG, MOVED, HOME, '/Users/me/Applications/Helmio.app/Contents/MacOS/Helmio'].map(runsFromTemporaryPlace), [true, true, false, false]);
});

test('asks, moves, and starts nothing when it moved', () => {
  assert.deepEqual(run(), { result: true, did: ['ask', 'move'] });
  assert.deepEqual(run({ answer: 1 }), { result: false, did: ['ask'] });
  assert.deepEqual(run({ fails: true }), { result: false, did: ['ask', 'move', 'error'] });
});

test('does not ask from Applications, in development, in tests or on another system', () => {
  for (const o of [{ deps: { execPath: HOME } }, { app: { isPackaged: false } }, { deps: { env: { CC_HOME: '/x' } } }, { deps: { platform: 'win32' } }]) assert.deepEqual(run(o).did, []);
});
