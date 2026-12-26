const fs = require('fs');

/**
 * Loaded into every test file by `npm test` (`--require`), before the file
 * itself. It keeps a list of the folders the file makes with `mkdtemp`, and
 * fails the file when one is still there as its process ends: Node then
 * reports the file as failed, under the folders this names.
 *
 * It counts what the tests themselves made and nothing else, so another
 * program that writes to the temp directory meanwhile cannot fail a run, and
 * neither can a command a test starts as a process of its own.
 */

const made = new Set();
const noted = (dir) => {
  made.add(dir);
  return dir;
};

const { mkdtempSync, mkdtemp } = fs;
const mkdtempPromise = fs.promises.mkdtemp;

fs.mkdtempSync = function (...args) {
  return noted(mkdtempSync.apply(this, args));
};
fs.mkdtemp = function (...args) {
  const done = args.pop();
  return mkdtemp.call(this, ...args, (error, dir) => {
    if (!error) noted(dir);
    done(error, dir);
  });
};
fs.promises.mkdtemp = async function (...args) {
  return noted(await mkdtempPromise.apply(this, args));
};

process.on('exit', () => {
  const left = [...made].filter((dir) => fs.existsSync(dir));
  if (left.length === 0) return;
  process.stderr.write(
    `temp-guard: this file left ${left.length} folder(s) behind in the temp ` +
      'directory. Remove each in `t.after`, or make it with `tempDir` from ' +
      `test/helpers/temp-dir.js:\n${left.map((dir) => `  ${dir}`).join('\n')}\n`,
  );
  process.exitCode = 1;
});
