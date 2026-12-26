const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { answered } = require('./helpers/answered');

describe('a run of the CLI that a test types its answers into', () => {
  it('is stopped when it does not end, with what it printed', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-answered-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const pidFile = path.join(dir, 'pid');
    // In front of the CLI, and as far as the run gets: it says something and
    // then waits for good, as a command does on a question nobody answers.
    const hangs = path.join(dir, 'hangs.js');
    fs.writeFileSync(
      hangs,
      `const fs = require('fs');
       fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
       fs.writeSync(1, 'So far\\n');
       Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);\n`,
    );
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };

    const started = Date.now();
    await assert.rejects(
      answered(dir, ['validate'], { preload: [hangs], limit: 2000 }),
      { message: 'validate never ended:\nSo far\n' },
    );
    // Its own limit, and not the half minute a test gets without one.
    assert.ok(Date.now() - started < 20000);

    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    for (let waited = 0; alive(pid) && waited < 10000; waited += 50) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(!alive(pid), 'the run was left running');
  });
});
