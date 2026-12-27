const fs = require('fs');
const { setTimeout: sleep } = require('node:timers/promises');

const { brokenUploadAt } = require('../canvas/files');

/**
 * How long after an upload broke off a file it was reading may still be open, in
 * milliseconds. Nothing in Node.js closes it sooner: cancelling the stream of a
 * Blob that `fs.openAsBlob` made, or stopping the request, leaves the file open
 * for some seconds. Measured on Windows 11 with Node.js 26: 3 to 4
 * seconds after a request that failed, and 8.4 for the longest of any read that
 * stopped halfway.
 */
const HELD_MS = 15000;

/** How long to wait between two tries. The event loop has to turn as well. */
const PAUSE_MS = 250;

/** What Windows answers when a file, or one below a folder, is open. */
const REFUSED = new Set(['EPERM', 'EACCES', 'EBUSY']);

/**
 * `fs.renameSync`, which waits for a file that an upload of this run holds.
 *
 * Windows renames no folder above an open file and puts nothing over one. An
 * upload that arrives closes its file, so a rename waits only after one that
 * broke off, until `HELD_MS` after that, and only when it is refused. Any other
 * refusal is thrown at once, and so is this one when the time is over.
 *
 * @param {string} from
 * @param {string} to
 */
async function renameWhenFree(from, to) {
  for (;;) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const left = (brokenUploadAt() ?? -Infinity) + HELD_MS - Date.now();
      if (process.platform !== 'win32') throw err;
      if (!REFUSED.has(err.code) || left <= 0) throw err;
      await sleep(Math.min(PAUSE_MS, left));
    }
  }
}

module.exports = { HELD_MS, renameWhenFree };
