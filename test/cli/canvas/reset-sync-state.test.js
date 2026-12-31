const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { Readable } = require('stream');

// Set required env vars before requiring anything that loads the client.
process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const resetSyncState = require('../../../cli/canvas/reset-sync-state');

afterEach(() => {
  mock.restoreAll();
});

/**
 * Run `resetSyncState` against a stdin holding exactly `input`, and never let it
 * wait longer than it should.
 *
 * The defect this covers is a promise that never settles, which as a test is a
 * timeout rather than a failure — so the wait is raced explicitly and the answer
 * is which of the two won. The timer is unref'd, so a run that settles properly
 * does not pay for it.
 */
async function reset(input) {
  const original = Object.getOwnPropertyDescriptor(process, 'stdin');
  const fake = Readable.from(input === null ? [] : [input]);
  fake.isTTY = false;
  Object.defineProperty(process, 'stdin', { value: fake, configurable: true });
  try {
    return await Promise.race([
      resetSyncState().then(() => 'settled'),
      new Promise((resolve) => setTimeout(() => resolve('hung'), 500).unref()),
    ]);
  } finally {
    Object.defineProperty(process, 'stdin', original);
  }
}

describe('npx coursewright reset-sync-state', () => {
  /**
   * Nothing may reach the working tree. The command has no injection points and
   * deletes the real `.canvas-sync.json`, so the writes are stubbed to throw:
   * a cancelled run must not make one, and a test must never be the thing that
   * empties the repository's own sync state.
   */
  function noWrites() {
    const forbid = (name) => () => {
      throw new Error(`a cancelled reset must not call ${name}`);
    };
    return {
      log: mock.method(console, 'log', () => {}),
      unlink: mock.method(fs, 'unlinkSync', forbid('unlinkSync')),
      write: mock.method(fs, 'writeFileSync', forbid('writeFileSync')),
    };
  }

  it('cancels rather than hanging when nothing can answer', async () => {
    // `rl.question`'s callback never fires once stdin reaches EOF, so a question
    // that waits only for it never settles: the run stops mid-question with the
    // event loop drained and the process exits 0, having deleted nothing and
    // said nothing about it. `cb24bbc` fixed that class of defect for twelve
    // commands and `122bd72` for `confirm`; this one built its own readline and
    // was reached by neither.
    const out = noWrites();

    const outcome = await reset(null);

    assert.equal(
      outcome,
      'settled',
      'a question the input stream cannot answer has to resolve, not hang',
    );
    assert.equal(out.unlink.mock.callCount(), 0);
    assert.match(
      out.log.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
      /Cancelled/,
      'cancelling is the safe answer to a destructive question, and it is said',
    );
  });

  it('cancels on a plain no', async () => {
    const out = noWrites();

    const outcome = await reset('n\n');

    assert.equal(outcome, 'settled');
    assert.equal(out.unlink.mock.callCount(), 0);
    assert.match(
      out.log.mock.calls.map((call) => call.arguments.join(' ')).join('\n'),
      /Cancelled/,
    );
  });

  describe('with a file the last run could not lock', () => {
    // Only the sync state says that the next run is to lock it
    // (`pending_locks`), so deleting the state leaves the file open for good.
    const { SYNC_FILE } = require('../../../lib/sync/state');
    const withState = (state) => {
      const read = fs.readFileSync;
      mock.method(fs, 'readFileSync', (file, ...rest) =>
        file === SYNC_FILE ? JSON.stringify(state) : read(file, ...rest),
      );
    };
    const said = (out) =>
      out.log.mock.calls.map((call) => call.arguments.join(' ')).join('\n');

    it('names it before the question', async () => {
      const out = noWrites();
      withState({
        schema_version: 3,
        modules: {},
        pending_locks: { 7001: 'solutions.pdf', 7002: 'key.docx' },
      });

      assert.equal(await reset('n\n'), 'settled');

      const all = said(out);
      assert.match(all, /solutions\.pdf \(Canvas file 7001\)/);
      assert.match(all, /key\.docx \(Canvas file 7002\)/);
      assert.match(all, /Files area of the course/);
      assert.equal(out.unlink.mock.callCount(), 0);
    });

    it('names a new file whose upload got no answer', async () => {
      const out = noWrites();
      withState({
        schema_version: 4,
        modules: {},
        unanswered_uploads: {
          '01-intro/_files/key.docx': {
            name: 'key.docx',
            folder: '01-intro/_files',
          },
        },
      });

      assert.equal(await reset('n\n'), 'settled');

      const all = said(out);
      assert.match(
        all,
        /01-intro\/_files\/key\.docx \(if its upload arrived\)/,
      );
      assert.match(all, /Files area of the course/);
      assert.equal(out.unlink.mock.callCount(), 0);
    });

    it('names a file that an earlier run was still to open', async () => {
      // `pending_unlocks`: the run took the unpublished file item off and was
      // cut before it opened the file. It stays closed, and without the state
      // no run opens it or says that it is.
      const out = noWrites();
      withState({
        schema_version: 4,
        modules: {},
        pending_unlocks: {
          7003: { name: 'plan.docx', updated_at: '2026-12-27T19:24:37Z' },
        },
      });

      assert.equal(await reset('n\n'), 'settled');

      const all = said(out);
      assert.match(all, /plan\.docx \(Canvas file 7003\)/);
      assert.match(all, /Students cannot open it/);
      assert.match(all, /publish the file in the Files area of the course/);
      assert.doesNotMatch(all, /could not lock/);
      assert.equal(out.unlink.mock.callCount(), 0);
    });

    it('names the old file of an item that no run deleted yet', async () => {
      // `left_files`: no row names it, so no later run would list it.
      const out = noWrites();
      withState({
        schema_version: 4,
        modules: {},
        left_files: {
          7004: { name: 'old.docx', folder_id: 300 },
          7005: { name: 'older\u001b[2J.docx', closed: true },
        },
      });

      assert.equal(await reset('n\n'), 'settled');

      const all = said(out);
      assert.match(
        all,
        /the old ones are still on Canvas:\n {2}- old\.docx \(Canvas file 7004\)/,
      );
      assert.match(all, /older.*\(Canvas file 7005\)/);
      assert.ok(!all.includes('\u001b'));
      assert.match(
        all,
        /sync --prune-canvas` first, or delete them in the Files/,
      );
      assert.doesNotMatch(all, /could not lock|cut off/);
      assert.equal(out.unlink.mock.callCount(), 0);
    });

    it('says nothing of it for a state without one', async () => {
      const out = noWrites();
      withState({ schema_version: 3, modules: {} });

      assert.equal(await reset('n\n'), 'settled');

      assert.doesNotMatch(said(out), /Canvas file/);
    });

    it('does not stop on a state it cannot read', async () => {
      const out = noWrites();
      const read = fs.readFileSync;
      mock.method(fs, 'readFileSync', (file, ...rest) =>
        file === SYNC_FILE ? '{ not json' : read(file, ...rest),
      );

      assert.equal(await reset('n\n'), 'settled');
      assert.match(said(out), /Cancelled/);
    });
  });
});
