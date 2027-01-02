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

    /** What it says of a state with these rows in one module. */
    async function ofRows(items, files = {}) {
      const out = noWrites();
      withState({ schema_version: 4, modules: { '01-a': { items } }, files });
      assert.equal(await reset('n\n'), 'settled');
      assert.equal(out.unlink.mock.callCount(), 0);
      return said(out);
    }
    const on = (type, more) => ({
      canvas_type: type,
      canvas_id: 7001,
      module_item_id: 5001,
      ...more,
    });

    it('names an item that a run was cut off with', async () => {
      const all = await ofRows({
        '01-a/01-one.md': on('page'),
        '01-a/02-hand.md': on('file', { next_file: 7002, next_sha256: 'x' }),
        '01-a/03-two.md': on('page', { left_item: 5009 }),
      });
      assert.match(
        all,
        /can be in the module twice:\n {2}- 01-a\/02-hand\.md\n {2}- 01-a\/03-two\.md\n/,
      );
      assert.match(all, /Run a sync first/);
      assert.doesNotMatch(all, /01-one/);
    });

    it('names a new file item that a run was cut off with apart', async () => {
      const all = await ofRows({
        '01-a/02-hand.md': {
          canvas_type: 'file',
          canvas_id: 7002,
          next_file: 7002,
          next_sha256: 'x',
        },
      });
      assert.doesNotMatch(all, /twice/);
      assert.match(
        all,
        /before it had the item in the module:\n {2}- 01-a\/02-hand\.md \(Canvas file 7002\)\n/,
      );
      assert.match(all, /take the item out if it is there/);
    });

    it('names a page that a run could not put in its module', async () => {
      const all = await ofRows({
        '01-a/01-one.md': {
          canvas_type: 'page',
          page_url: 'one',
          title: 'One',
        },
        // Found again by its name and its folder.
        '01-a/02-hand.md': { canvas_type: 'file', canvas_id: 7001 },
        // Linked by hand, and never on Canvas.
        '01-a/03-two.md': { canvas_type: 'page' },
      });
      assert.match(
        all,
        /put it in the module:\n {2}- 01-a\/01-one\.md: page "One"\n/,
      );
      assert.match(all, /makes a second one/);
      assert.doesNotMatch(all, /02-hand|03-two/);
    });

    it('names a page that a create without an answer may have made', async () => {
      const out = noWrites();
      withState({
        schema_version: 4,
        modules: {},
        unanswered_creates: {
          '01-a': true,
          '01-a/01-one.md': { type: 'page', title: 'One', seen: [] },
          '01-a/02-link.md': true,
        },
      });
      assert.equal(await reset('n\n'), 'settled');
      assert.equal(out.unlink.mock.callCount(), 0);
      const all = said(out);
      assert.match(
        all,
        /may be there, in no module:\n {2}- 01-a\/01-one\.md: page "One"\n/,
      );
      assert.match(all, /the next push makes a second one\. Run a sync first/);
      assert.doesNotMatch(all, /02-link/);
    });

    it('names an item on a file that was locked before it came', async () => {
      const all = await ofRows({
        '01-a/02-hand.md': on('file', { published: false, lock_found: true }),
        '01-a/03-own.md': on('file', { published: false }),
      });
      assert.match(
        all,
        /before the item came to it:\n {2}- 01-a\/02-hand\.md \(Canvas file 7001\)\n/,
      );
      assert.match(all, /it can open the file to students/);
      assert.doesNotMatch(all, /03-own/);
    });

    it('names a file that has another name on Canvas', async () => {
      const all = await ofRows(
        {
          '01-a/02-hand.md': on('file', { canvas_name: 'g-1.docx' }),
          // Under that number because two files of the course traded places.
          '01-a/03-own.md': on('file', {
            canvas_name: 'h-1.docx',
            aside: true,
          }),
        },
        {
          '01-a/_files/d.docx': { canvas_file_id: 1, canvas_name: 'd-1.docx' },
          '01-a/_files/e.docx': { canvas_file_id: 2 },
        },
      );
      assert.match(
        all,
        /somebody else has their own:\n {2}- 01-a\/_files\/d\.docx: "d-1\.docx" on Canvas\n {2}- 01-a\/02-hand\.md: "g-1\.docx" on Canvas\n/,
      );
      assert.match(all, /over the file of somebody else/);
      assert.doesNotMatch(all, /h-1\.docx/);
      assert.doesNotMatch(all, /e\.docx/);
    });

    it('names the place of a file somebody locked that a run is to lock', async () => {
      const out = noWrites();
      withState({
        schema_version: 4,
        modules: {
          '01-a': {
            items: {
              '01-a/02-hand.md': on('file', { locked_place: 'g.docx' }),
              '01-a/03-own.md': on('file'),
            },
          },
        },
        locked_places: { '01-a/_files/new.docx': 'new.docx' },
      });
      assert.equal(await reset('n\n'), 'settled');
      assert.equal(out.unlink.mock.callCount(), 0);
      const all = said(out);
      assert.match(
        all,
        /had locked in Canvas:\n {2}- 01-a\/_files\/new\.docx\n {2}- g\.docx, for 01-a\/02-hand\.md\n {2}The sync state is what makes the next push or sync lock what goes up there, and this deletes it: students could open it then\. Run a sync first, or lock those files in the Files area of the course after the next push\./,
      );
      assert.doesNotMatch(all, /03-own/);
    });

    it('says nothing of a mark that costs nothing', async () => {
      const all = await ofRows({
        '01-a/01-one.md': on('page', {
          relink: true,
          rename_asked: true,
          earlier_ids: [1],
        }),
      });
      assert.doesNotMatch(all, /01-one/);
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
