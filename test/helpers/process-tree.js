const cp = require('child_process');

/**
 * Children of a test that start processes of their own, ended with all of them
 * when the test ends. A test that ran out of time ended the CLI and left the
 * Docusaurus it had started running for hours.
 */

/**
 * How long a run may take that should end by itself. It is there for a run
 * that hangs, and no slow machine should reach it.
 */
const LAST_RESORT_MS = 5 * 60 * 1000;

/** End a process and all it started. Off Windows it has to lead a group. */
function killTree(pid, signal = 'SIGKILL') {
  if (process.platform === 'win32') {
    // Killing a Windows process orphans its children rather than taking them
    // with it, so the tree has to be named explicitly.
    cp.spawnSync('taskkill', ['/F', '/T', '/PID', String(pid)], {
      stdio: 'ignore',
      windowsHide: true,
    });
    return;
  }
  // Spawned detached, so the child leads its own process group and a negative
  // pid reaches the whole group.
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone, which is the outcome this wanted.
    }
  }
}

/** The children whose test has not ended yet. */
const running = new Set();

function endTree(child) {
  if (!running.delete(child) || child.pid === undefined) return;
  // A group outlives its leader, so what it left behind is ended as well. On
  // Windows nothing leads from a process that is gone to what it started.
  const gone = child.exitCode !== null || child.signalCode !== null;
  if (process.platform === 'win32' && gone) return;
  killTree(child.pid);
}

// In a group of its own a child is out of reach of a Ctrl+C in the terminal,
// so a run that is stopped halfway takes it along itself.
process.on('exit', () => running.forEach(endTree));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(1));
}

/**
 * Start a child that is ended with everything under it when the test is.
 *
 * @param {import('node:test').TestContext} t
 * @param {string} command
 * @param {string[]} args
 * @param {import('child_process').SpawnOptions} [options]
 * @returns {import('child_process').ChildProcess}
 */
function spawnFor(t, command, args, options = {}) {
  const child = cp.spawn(command, args, {
    ...options,
    detached: process.platform !== 'win32',
    windowsHide: true,
  });
  running.add(child);
  t.after(() => endTree(child));
  return child;
}

/**
 * Run one to its end, and to the end of what it started: until nothing holds
 * its output any more.
 *
 * @returns {Promise<{status: number|null, stdout: string, stderr: string}>}
 */
function runFor(t, command, args, options = {}) {
  const { timeout = LAST_RESORT_MS, ...rest } = options;
  const child = spawnFor(t, command, args, {
    ...rest,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      endTree(child);
      // What that did not reach still holds the output: on Windows a process
      // whose parent is gone, or one started while the tree was being read.
      // Left open, it kept this process waiting for it after its last test.
      child.stdout.destroy();
      child.stderr.destroy();
      reject(
        new Error(
          `${[command, ...args].join(' ')} did not end within ${timeout} ms ` +
            `and was killed. It printed:\n${stdout}${stderr}`,
        ),
      );
    }, timeout);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (status) => {
      clearTimeout(timer);
      resolve({ status, stdout, stderr });
    });
  });
}

module.exports = { LAST_RESORT_MS, killTree, runFor, spawnFor };
