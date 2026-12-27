const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const {
  acquireLock,
  isAlive,
  lockFileFor,
  releaseLock,
} = require('../../lib/project/lock');
const { registerLockPolicies, takesLock } = require('../../cli/project-lock');
const { LOCK_POLICY: CANVAS_LOCK_POLICY } = require('../../cli/canvas');
const { RefusalError } = require('../../lib/errors');

const LOCK_MODULE = path.join(__dirname, '../../lib/project/lock.js');

let dir;
let file;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-lock-'));
  file = path.join(dir, '.canvas-sync.lock');
});

afterEach(() => {
  releaseLock(file);
  fs.rmSync(dir, { recursive: true, force: true });
});

/** A lock file as another process would have left it. */
function writeHolder(fields = {}) {
  const data = {
    pid: 999999,
    host: os.hostname(),
    command: 'push',
    started_at: '2026-12-09T10:00:00.000Z',
    token: 'theirs',
    ...fields,
  };
  fs.writeFileSync(file, JSON.stringify(data), 'utf8');
  return data;
}

/**
 * Run a script in a child process with the lock module loaded, collecting its
 * output and exit status. `ready` resolves when the child prints READY.
 */
function child(script) {
  const proc = spawn(
    process.execPath,
    ['-e', `const lock = require(${JSON.stringify(LOCK_MODULE)});\n${script}`],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  let out = '';
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  proc.stdout.on('data', (chunk) => {
    out += chunk;
    if (out.includes('READY')) resolveReady();
  });
  proc.stderr.on('data', (chunk) => {
    out += chunk;
  });
  const done = new Promise((resolve) => {
    proc.on('exit', (code, signal) => resolve({ code, signal, out }));
  });
  return { proc, ready, done };
}

describe('the sync state file’s lock', () => {
  it('lives beside the sync state', () => {
    assert.equal(
      lockFileFor(path.join(dir, '.canvas-sync.json')),
      path.join(dir, '.canvas-sync.lock'),
    );
  });

  it('records who holds it, and removes the file on release', () => {
    const release = acquireLock({ command: 'push', file });
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(data.pid, process.pid);
    assert.equal(data.command, 'push');
    assert.equal(data.host, os.hostname());
    assert.ok(!Number.isNaN(Date.parse(data.started_at)));
    release();
    assert.equal(fs.existsSync(file), false);
  });

  it('refuses while a live process holds it, naming the command', () => {
    const before = writeHolder({ command: 'pull' });
    assert.throws(
      () => acquireLock({ command: 'push', file, isAlive: () => true }),
      (err) =>
        err instanceof RefusalError &&
        /`npx coursewright pull`/.test(err.message) &&
        /pid 999999/.test(err.message) &&
        err.message.includes(file),
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), before);
  });

  it('takes over a lock whose process is gone', () => {
    writeHolder();
    const release = acquireLock({
      command: 'push',
      file,
      isAlive: () => false,
    });
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
    release();
  });

  it('refuses on a lock taken on another computer, whose pid means nothing here', () => {
    writeHolder({ host: 'some-other-host' });
    assert.throws(
      () => acquireLock({ command: 'push', file, isAlive: () => false }),
      (err) =>
        err instanceof RefusalError &&
        /another computer/.test(err.message) &&
        /some-other-host/.test(err.message),
    );
  });

  it('refuses on an unreadable lock written a moment ago, and takes over an old one', () => {
    fs.writeFileSync(file, '', 'utf8');
    assert.throws(
      () => acquireLock({ command: 'push', file }),
      (err) => err instanceof RefusalError && /a moment ago/.test(err.message),
    );
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(file, old, old);
    const release = acquireLock({ command: 'push', file });
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
    release();
  });

  it('is re-entrant within one process', () => {
    const outer = acquireLock({ command: 'setup', file });
    const inner = acquireLock({ command: 'init', file });
    inner();
    assert.equal(fs.existsSync(file), true, 'the outer hold still has it');
    outer();
    assert.equal(fs.existsSync(file), false);
  });

  it('leaves alone a lock that is no longer the one it wrote', () => {
    const release = acquireLock({ command: 'push', file });
    // Deleted by hand and taken by another run in the meantime.
    const theirs = writeHolder();
    release();
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), theirs);
  });

  it('tells a live pid from a gone one', () => {
    assert.equal(isAlive(process.pid), true);
    assert.equal(isAlive(0), false);
    assert.equal(isAlive(undefined), false);
  });
});

describe('the lock across processes', () => {
  it('is released when the process exits without releasing it', async () => {
    const { done } = child(
      `lock.acquireLock({ command: 'push', file: ${JSON.stringify(file)} });\n` +
        `throw new Error('crashed mid-run');`,
    );
    const { code } = await done;
    assert.notEqual(code, 0);
    assert.equal(fs.existsSync(file), false);
  });

  // Windows has no SIGINT to send a child: `kill('SIGINT')` there ends the
  // process outright, so no handler runs and there is no 130 to see.
  it(
    'is released on Ctrl-C, and the process still exits as interrupted',
    {
      skip:
        process.platform === 'win32' &&
        'Windows cannot deliver SIGINT to a child',
    },
    async () => {
      const { proc, ready, done } = child(
        `lock.acquireLock({ command: 'push', file: ${JSON.stringify(file)} });\n` +
          `console.log('READY');\nsetInterval(() => {}, 1000);`,
      );
      await ready;
      assert.equal(fs.existsSync(file), true);
      proc.kill('SIGINT');
      const { code } = await done;
      assert.equal(code, 130);
      assert.equal(fs.existsSync(file), false);
    },
  );

  it('is taken over from a process killed outright', async () => {
    const { proc, ready, done } = child(
      `lock.acquireLock({ command: 'pull', file: ${JSON.stringify(file)} });\n` +
        `console.log('READY');\nsetInterval(() => {}, 1000);`,
    );
    await ready;
    proc.kill('SIGKILL');
    await done;
    assert.equal(fs.existsSync(file), true, 'SIGKILL runs no handler');
    const release = acquireLock({ command: 'push', file });
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pid, process.pid);
    release();
  });

  it('lets exactly one of several processes started together have it', async () => {
    // The one that has it keeps it until its input closes, which is when all
    // five have said how it went: on a slow machine the last may start seconds
    // after the first.
    const runs = Array.from({ length: 5 }, () =>
      child(
        `try {\n` +
          `  lock.acquireLock({ command: 'push', file: ${JSON.stringify(file)} });\n` +
          `  console.log('GOT, READY');\n` +
          `  process.stdin.resume();\n` +
          `} catch (err) {\n` +
          `  console.log(err.name + ', READY');\n` +
          `}`,
      ),
    );
    await Promise.all(runs.map((run) => Promise.race([run.ready, run.done])));
    for (const run of runs) run.proc.stdin.end();
    const results = await Promise.all(runs.map((run) => run.done));
    const got = results.filter((result) => result.out.includes('GOT'));
    const refused = results.filter((result) =>
      result.out.includes('RefusalError'),
    );
    assert.equal(got.length, 1, results.map((r) => r.out).join('\n'));
    assert.equal(refused.length, 4);
    assert.equal(fs.existsSync(file), false);
  });
});

describe('which runs take the lock', () => {
  it('locks the writing commands and leaves previews and readers alone', () => {
    // The Canvas commands' rows reach the table when the Canvas module
    // registers, which a test that never starts the CLI does by hand.
    registerLockPolicies(CANVAS_LOCK_POLICY);
    assert.equal(takesLock('push', {}), true);
    assert.equal(takesLock('push', { dryRun: true }), false);
    assert.equal(takesLock('sync', { dryRun: true }), false);
    assert.equal(takesLock('pull', {}), true);
    assert.equal(takesLock('rename-item', {}), true);
    assert.equal(takesLock('reset-sync-state', {}), true);
    assert.equal(takesLock('status', {}), false);
    assert.equal(takesLock('export', {}), false);
    assert.equal(takesLock('a-command-nobody-classified', {}), true);
  });

  it('refuses a second, different answer for a command', () => {
    registerLockPolicies(CANVAS_LOCK_POLICY);
    assert.throws(
      () => registerLockPolicies({ status: 'locks' }),
      /already classifies "status"/,
    );
  });
});
