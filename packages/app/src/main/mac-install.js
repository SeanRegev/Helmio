// @ts-check
'use strict';
/**
 * macOS: Helmio must run from a folder that stays. Opened from the disk image, or from Downloads (macOS then runs a
 * hidden read-only copy, "app translocation"), its files go away later, while the core and the agents' hooks still
 * run from them. So the app offers to move itself to Applications first.
 */

/** @param {string} execPath */
function runsFromTemporaryPlace(execPath) {
  return execPath.startsWith('/Volumes/') || execPath.includes('/AppTranslocation/');
}

/**
 * @param {{app: any, dialog: any, execPath?: string, env?: NodeJS.ProcessEnv, platform?: NodeJS.Platform}} deps
 * @returns {boolean} true: the app is restarting from Applications, start nothing here
 */
function offerMove({ app, dialog, execPath = process.execPath, env = process.env, platform = process.platform }) {
  if (platform !== 'darwin' || !app.isPackaged || env.CC_HOME || !runsFromTemporaryPlace(execPath)) return false;
  const choice = dialog.showMessageBoxSync({
    type: 'question', buttons: ['Move to Applications', 'Not now'], defaultId: 0, cancelId: 1,
    message: 'Move Helmio to the Applications folder?',
    detail: 'Your agents keep running after you close the window, so Helmio has to stay in one place.',
  });
  if (choice !== 0) return false;
  try {
    return app.moveToApplicationsFolder();
  } catch (e) {
    dialog.showErrorBox('Helmio could not be moved', `Drag Helmio to the Applications folder in Finder, then open it there.\n\n${/** @type {any} */ (e).message}`);
    return false;
  }
}

module.exports = { runsFromTemporaryPlace, offerMove };
