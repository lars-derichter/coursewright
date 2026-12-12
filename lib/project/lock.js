const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { RefusalError } = require('../errors');
const { PROJECT_ROOT } = require('../../cli/project-root');
const { syncFilePath } = require('./sync-file');

/**
 * One command at a time per project, for the commands that write.
 *
 * A push and a pull run side by side in two terminals each load
 * `.canvas-sync.json`, work for a minute, and save it: the second save wins and
 * the first run's ids are gone, so its Canvas objects are created again on the
 * next push. An item command renaming files under a push that is halfway
 * through has the push upload a path that no longer exists, or record a row
 * under a key nothing holds. The VS Code extension already runs its own CLI
 * calls one after another (`createSerialQueue` in its `runner.js`), but that
 * queue knows nothing about a terminal, a second window or a script, so the
 * fence has to sit in the files both of them share.
 *
 * The lock is a file beside the sync state, created with `wx` so that exactly
 * one process can make it, and holding the pid, the host, the command and when
 * it started, which is what the refusal tells the author. It is released when
 * the command finishes, on `exit`, and on the signals a terminal sends, and a
 * lock whose pid is no longer alive on this host is stale and taken over: a
 * crash, a `kill -9` or a closed laptop lid must not leave the project shut
 * until somebody finds the file.
 *
 * Two things it cannot tell, and refuses on rather than guesses: a lock written
 * on another host (a repository on a shared drive), whose pid means nothing
 * here, and a pid the system has since given to an unrelated process. Both end
 * with the message naming the file to delete.
 */

const LOCK_NAME = '.canvas-sync.lock';

/**
 * A lock file with no readable content is either one a crash cut short or one
 * another process is writing this very moment. Younger than this, it is taken
 * for the second.
 */
const FRESH_UNREADABLE_MS = 10_000;

/**
 * The sync state file of the project, whose sibling the lock is. The lock
 * belongs to the project rather than to the sync: every command that writes
 * the course tree takes it, and a course that never syncs has the same lock
 * file beside where the sync state would be. The name stays
 * `.canvas-sync.lock`, which a 1.x sync holds too (`cli/migrate.js`).
 */
const SYNC_FILE = syncFilePath(PROJECT_ROOT);

/** The lock file for a given sync state file: its sibling. */
function lockFileFor(syncFile = SYNC_FILE) {
  return path.join(path.dirname(syncFile), LOCK_NAME);
}

/** What this process holds, keyed by lock file. */
const held = new Map();

let handlersInstalled = false;

/**
 * Whether a pid is a live process on this host. `kill(pid, 0)` sends nothing
 * and only asks; EPERM means it exists and belongs to someone else.
 */
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === 'EPERM';
  }
}

function readLock(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return { gone: true };
    throw err;
  }
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === 'object') return { raw, data };
  } catch {
    // Unreadable: see FRESH_UNREADABLE_MS.
  }
  return { raw, data: null };
}

/**
 * Release every lock this process holds. Synchronous on purpose: it runs from
 * the `exit` event, where nothing asynchronous gets a turn.
 */
function releaseAll() {
  for (const file of [...held.keys()]) releaseLock(file);
}

function onSignal(signal) {
  releaseAll();
  // The listener replaced the default action, which is to die, so the exit
  // has to be made here, with the status a shell expects for that signal.
  process.exit(128 + (os.constants.signals[signal] || 0));
}

function installHandlers() {
  if (handlersInstalled) return;
  handlersInstalled = true;
  process.on('exit', releaseAll);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(signal, onSignal);
  }
}

function uninstallHandlers() {
  if (!handlersInstalled || held.size > 0) return;
  handlersInstalled = false;
  process.removeListener('exit', releaseAll);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.removeListener(signal, onSignal);
  }
}

function describeHolder(data) {
  const parts = [`pid ${data.pid}`];
  if (data.host && data.host !== os.hostname()) parts.push(`on ${data.host}`);
  if (data.started_at) parts.push(`started ${data.started_at}`);
  return parts.join(', ');
}

function refuse(file, data, why) {
  const command =
    data && data.command ? `\`npx coursewright ${data.command}\`` : '';
  throw new RefusalError(
    (data
      ? `Another command is running in this project: ${command} ` +
        `(${describeHolder(data)}).`
      : `Another command is starting in this project: ${file} was created ` +
        'a moment ago and is still being written.') +
      ' Two commands that write the sync state or the course folder at the ' +
      'same time can lose each other’s ids, so this one stops instead.\n' +
      'Wait for that command to finish and run this one again.' +
      (why ? ` ${why}` : '') +
      ` If nothing is running, delete ${file} and try again.`,
  );
}

/**
 * Take the project lock for a command, or refuse.
 *
 * Re-entrant within one process: taking a lock this process already holds
 * succeeds and needs one more release, so a command that calls another as a
 * function (`setup` calls `init`) does not lock itself out.
 *
 * @param {object} options
 * @param {string} options.command  - Named in another run's refusal.
 * @param {string} [options.file]   - The lock file; defaults beside `.canvas-sync.json`.
 * @param {Function} [options.isAlive] - Injection point for tests.
 * @param {Function} [options.now]     - Injection point for tests.
 * @returns {Function} Releases the lock.
 * @throws {RefusalError} When a live process holds it.
 */
function acquireLock(options) {
  const {
    command,
    file = lockFileFor(),
    isAlive: alive = isAlive,
    now = () => Date.now(),
  } = options;

  const mine = held.get(file);
  if (mine) {
    mine.depth += 1;
    return () => releaseLock(file);
  }

  const token = crypto.randomBytes(8).toString('hex');
  const content =
    JSON.stringify(
      {
        pid: process.pid,
        host: os.hostname(),
        command,
        started_at: new Date(now()).toISOString(),
        token,
      },
      null,
      2,
    ) + '\n';

  // A few passes at most: a stale lock cleared, or one released between the
  // `wx` and the read, sends the loop round again. Running out of passes means
  // other processes keep taking it in between, which is a live holder.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let fd;
    try {
      fd = fs.openSync(file, 'wx');
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      const found = readLock(file);
      if (found.gone) continue;
      const { raw, data } = found;
      if (!data) {
        const age = now() - fs.statSync(file).mtimeMs;
        if (age < FRESH_UNREADABLE_MS) refuse(file, null);
      } else if (data.host && data.host !== os.hostname()) {
        refuse(
          file,
          data,
          'It was taken on another computer, so whether it is still ' +
            'running cannot be checked from here.',
        );
      } else if (alive(data.pid)) {
        refuse(file, data);
      }
      // Stale. Cleared only if it is still the file just read, so that two
      // runs clearing the same stale lock cannot delete the one the faster of
      // them has written since.
      const again = readLock(file);
      if (!again.gone && again.raw === raw) fs.rmSync(file, { force: true });
      continue;
    }
    try {
      fs.writeSync(fd, content);
    } finally {
      fs.closeSync(fd);
    }
    held.set(file, { token, depth: 1 });
    installHandlers();
    return () => releaseLock(file);
  }
  const last = readLock(file);
  refuse(file, last.data);
  return null; // unreachable: refuse throws
}

/**
 * Give up one hold on the lock; the last one removes the file, but only while
 * it is still the file this process wrote. A lock somebody deleted by hand and
 * another run has since taken is theirs, not ours to remove.
 */
function releaseLock(file = lockFileFor()) {
  const mine = held.get(file);
  if (!mine) return;
  mine.depth -= 1;
  if (mine.depth > 0) return;
  held.delete(file);
  try {
    const { data } = readLock(file);
    if (data && data.token === mine.token) fs.rmSync(file, { force: true });
  } catch {
    // Nothing to do at exit about a lock file that cannot be read: the next
    // run finds this pid dead and takes it over.
  }
  uninstallHandlers();
}

module.exports = {
  LOCK_NAME,
  acquireLock,
  isAlive,
  lockFileFor,
  releaseAll,
  releaseLock,
};
