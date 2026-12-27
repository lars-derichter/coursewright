const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const fs = require('fs');
const path = require('path');

const { runFor, spawnFor } = require('./helpers/process-tree');
const { tempDir } = require('./helpers/temp-dir');

/**
 * A process that starts another, as the CLI starts Docusaurus, says so and
 * waits for good. The other one ignores a SIGTERM and holds the output.
 */
const STARTS_ANOTHER = `
  const { spawn } = require('child_process');
  const other = \`process.on('SIGTERM', () => {});
    console.log('other ' + process.pid);
    setInterval(() => {}, 1000);\`;
  spawn(process.execPath, ['-e', other], { stdio: 'inherit' });
  setInterval(() => {}, 1000);`;

/** A test's context, ended by hand. */
function aTest() {
  const hooks = [];
  return {
    after: (hook) => hooks.push(hook),
    end: () => hooks.forEach((hook) => hook()),
  };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('a child that a test starts', () => {
  for (const [how, left] of [
    ['', false],
    [', also when it is gone itself', true],
  ]) {
    const orphan =
      left && process.platform === 'win32' && 'Windows cannot find an orphan';
    it(
      `is ended with what it started when the test ends${how}`,
      { skip: orphan },
      async (t) => {
        const context = aTest();
        t.after(context.end);
        const child = spawnFor(context, process.execPath, [
          '-e',
          STARTS_ANOTHER,
        ]);
        const closed = new Promise((resolve) => child.on('close', resolve));
        const pid = await new Promise((resolve) => {
          let out = '';
          child.stdout.on('data', (chunk) => {
            out += chunk;
            const said = /other (\d+)\s/.exec(out);
            if (said) resolve(Number(said[1]));
          });
        });
        if (left) {
          const exited = new Promise((resolve) => child.on('exit', resolve));
          child.kill('SIGKILL');
          await exited;
          assert.ok(alive(pid));
        }
        context.end();
        // Nothing holds its output any more, so the other one is gone too.
        await closed;
      },
    );
  }

  it('is ended with what it started when it runs out of time', async (t) => {
    const args = ['-e', STARTS_ANOTHER];
    await assert.rejects(
      runFor(t, process.execPath, args, { timeout: 1 }),
      /did not end within 1 ms and was killed/,
    );
  });

  it('does not wait for what it could not end when it runs out of time', async (t) => {
    // In a session of its own the other one is out of reach, as on Windows one
    // is whose parent is gone. It holds the output, and a process that waited
    // for it to let go stayed after its last test. This one goes when the
    // file does, so that the test leaves nothing behind.
    const held = path.join(tempDir('cw-process-tree-'), 'held');
    fs.writeFileSync(held, '');
    t.after(() => fs.rmSync(held, { force: true }));
    const other = `setInterval(() => {
      if (!require('fs').existsSync(${JSON.stringify(held)})) process.exit();
    }, 100);`;
    const startsOutOfReach = `
      require('child_process').spawn(
        process.execPath,
        ['-e', ${JSON.stringify(other)}],
        { stdio: 'inherit', detached: true },
      );
      setInterval(() => {}, 1000);`;
    // A test of its own, in a process of its own: whether that one ends is
    // the question. It gives the two the time to start.
    const aTestOfItsOwn = `
      const { runFor } = require(${JSON.stringify(
        require.resolve('./helpers/process-tree'),
      )});
      const hooks = [];
      const args = ['-e', ${JSON.stringify(startsOutOfReach)}];
      runFor({ after: (hook) => hooks.push(hook) }, process.execPath, args, {
        timeout: 2000,
      }).catch(() => {
        hooks.forEach((hook) => hook());
        console.log('out of time');
      });`;
    const run = await runFor(t, process.execPath, ['-e', aTestOfItsOwn], {
      timeout: 30000,
    });
    assert.equal(run.stdout, 'out of time\n', run.stderr);
  });
});
