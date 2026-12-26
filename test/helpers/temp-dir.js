const { after } = require('node:test');
const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Folders in the temp directory for the tests of one file, removed when the
 * last of them is done. A helper that builds a course for every test has no
 * test context to hang a removal on, and a run of the suite left some five
 * hundred folders behind that way. `temp-guard.js` fails a file that leaves
 * one.
 */

const made = [];

// Node runs each test file in a process of its own, so this is that file's
// one hook, after its last test.
after(() => {
  for (const dir of made.splice(0)) {
    // Windows can hold a file a moment longer than the test that closed it.
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    });
  }
});

/**
 * A new folder whose name starts with `prefix`.
 *
 * @param {string} prefix
 * @returns {string} Its absolute path.
 */
function tempDir(prefix) {
  return removedAfter(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
}

/** Have a folder that was made some other way removed with them. */
function removedAfter(dir) {
  made.push(dir);
  return dir;
}

module.exports = { removedAfter, tempDir };
