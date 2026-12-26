const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  EDITED,
  PAGE,
  RESAVED,
  TASK,
  recorded,
  resave,
  syncedCourse,
} = require('../helpers/resaved-course');
const {
  canvasFingerprint,
  canvasMarkdownFingerprint,
} = require('../../lib/sync/fingerprint');

/**
 * A page opened in Canvas's rich content editor and saved without a change
 * comes back in other HTML (S-35 of the engine review). The bodies in
 * `test/fixtures/rce-save/` are three pages as the API returned them before
 * and after such a save, recorded on a live course; `embeds` is a player and a
 * frame out of a fourth (`rce-save-2`), whose attributes the editor reorders.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE_READS = /\/pages\/basics$/;

describe('a body saved unchanged in the Canvas editor', () => {
  const page = (name) => ({
    item: { title: 'P', indent: 0 },
    content: { title: 'P', body: recorded(name) },
  });

  for (const name of RESAVED) {
    it(`gives another canvas_hash and the same markdown hash (${name})`, () => {
      const before = page(`before-${name}`);
      const after = page(`after-${name}`);
      assert.notEqual(
        canvasFingerprint(before, 'page'),
        canvasFingerprint(after, 'page'),
      );
      assert.equal(
        canvasMarkdownFingerprint(before, 'page'),
        canvasMarkdownFingerprint(after, 'page'),
      );
    });
  }

  it('gives another markdown hash once a word was added', () => {
    assert.notEqual(
      canvasMarkdownFingerprint(page(`before-${EDITED}`), 'page'),
      canvasMarkdownFingerprint(page(`after-${EDITED}`), 'page'),
    );
  });

  it('is the same for an assignment and a discussion, each in its own field', () => {
    for (const [type, field] of [
      ['assignment', 'description'],
      ['discussion', 'message'],
    ]) {
      const hashes = (name) => {
        const sources = {
          item: { title: 'P', indent: 0 },
          content: { title: 'P', [field]: recorded(name) },
        };
        return [
          canvasFingerprint(sources, type),
          canvasMarkdownFingerprint(sources, type),
        ];
      };
      const [before, after] = ['before', 'after'].map((state) =>
        hashes(`${state}-${RESAVED[0]}`),
      );
      assert.notEqual(after[0], before[0], type);
      assert.equal(after[1], before[1], type);
      assert.notEqual(
        hashes(`after-${EDITED}`)[1],
        hashes(`before-${EDITED}`)[1],
        type,
      );
    }
  });

  it('has no markdown hash for a type without a body', () => {
    const item = { title: 'L', indent: 0, external_url: 'https://e.org' };
    for (const type of ['file', 'quiz', 'sub_header', 'external_url']) {
      assert.equal(canvasMarkdownFingerprint({ item }, type), null);
    }
  });

  for (const name of ['sync', 'pull']) {
    it(`is no change to ${name}, which writes neither side`, async (t) => {
      const course = syncedCourse(t);
      const had = [course.read(PAGE), course.read(TASK)];
      resave(course.canvas);

      const printed = await course.run(name);

      assert.deepEqual([course.read(PAGE), course.read(TASK)], had);
      assert.deepEqual(course.canvas.writes(), []);
      assert.doesNotMatch(printed, /Applied|updated/);
      assert.equal(process.exitCode, 0);
    });
  }

  it('is no change to a page whose tags are here as they were', async (t) => {
    // Written by an earlier version: the row and the file know the tags as
    // Canvas stored them then.
    const course = syncedCourse(t, { body: 'embeds' });
    const text = `---\ntitle: Basics\npublished: true\n---\n\n${recorded('before-embeds')}`;
    course.setRow(PAGE, {
      canvas_markdown_hash: 'a'.repeat(64),
      local_hash: course.write(PAGE, text),
    });

    await course.run('sync');

    assert.equal(course.read(PAGE), text);
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is recorded, so the next run reads no page again', async (t) => {
    const course = syncedCourse(t);
    const had = course.row(PAGE);
    resave(course.canvas);
    await course.run('sync');
    assert.equal(course.canvas.count('GET', PAGE_READS), 1);

    const row = course.row(PAGE);
    assert.notEqual(row.canvas_hash, had.canvas_hash);
    assert.equal(row.canvas_markdown_hash, had.canvas_markdown_hash);
    assert.equal(
      row.canvas_updated_at,
      course.canvas.page('basics').updated_at,
    );
    assert.equal(row.synced_at, had.synced_at, 'nothing was synced');

    await course.run('sync');
    assert.equal(course.canvas.count('GET', PAGE_READS), 0);
  });

  for (const conflict of ['newest', 'canvas', 'ask']) {
    it(`leaves an edit made here to be pushed, --conflict ${conflict}`, async (t) => {
      const course = syncedCourse(t);
      course.append(PAGE, '\nAdded here.\n');
      course.append(TASK, '\nAdded here.\n');
      resave(course.canvas);

      const printed = await course.run('sync', { conflict });

      assert.doesNotMatch(printed, /[Cc]onflict/);
      assert.match(course.read(PAGE), /Added here/);
      assert.match(course.read(TASK), /Added here/);
      assert.match(course.canvas.page('basics').body, /Added here/);
      assert.match(course.canvas.assignment(601).description, /Added here/);
      assert.equal(process.exitCode, 0);
    });
  }

  it('leaves a page deleted here an orphan, not a decision', async (t) => {
    const course = syncedCourse(t);
    course.remove(PAGE);
    resave(course.canvas);
    const printed = await course.run('status');
    assert.match(printed, /Orphaned on Canvas/);
    assert.doesNotMatch(printed, /Needs a decision/);
  });
});

describe('an edit made in the Canvas editor', () => {
  it('is pulled, although the editor rewrote the rest as well', async (t) => {
    const course = syncedCourse(t, { body: EDITED });
    resave(course.canvas, EDITED);
    await course.run('pull');
    assert.match(course.read(PAGE), / Checked\./);
    assert.match(course.read(TASK), / Checked\./);
  });

  it('is a conflict with an edit made here', async (t) => {
    const course = syncedCourse(t, { body: EDITED });
    course.append(PAGE, '\nAdded here.\n');
    resave(course.canvas, EDITED);
    const printed = await course.run('sync', { conflict: 'local' });
    assert.match(printed, /Conflict/);
  });

  it('is seen when it changed a setting and no word', async (t) => {
    const course = syncedCourse(t);
    course.canvas.editAssignment(601, {
      description: recorded(`after-${RESAVED[1]}`),
      points_possible: 20,
    });
    await course.run('pull');
    assert.match(course.read(TASK), /points_possible: 20/);
  });

  it('is still owed to a page whose download failed', async (t) => {
    // A pull that could not fetch an embedded file marks the row, so that the
    // next one tries again although the body has not changed.
    const course = syncedCourse(t);
    course.setRow(PAGE, { canvas_hash: 'incomplete:abc' });
    await course.run('pull');
    assert.doesNotMatch(course.read(PAGE), /Written here/);
  });

  it('reads an editor save as a change until it was recorded', async (t) => {
    const course = syncedCourse(t, { markdownHash: false });
    resave(course.canvas);
    const printed = await course.run('status');
    assert.match(printed, /2 items updated/);
  });
});

describe('what a write records', () => {
  it('is the markdown hash of what Canvas holds, after a push and a pull', async (t) => {
    const course = syncedCourse(t, { body: EDITED });
    course.append(TASK, '\nAdded here.\n');
    course.canvas.editPage('basics', { body: recorded(`after-${EDITED}`) });
    await course.run('sync');

    const live = (content, item, type) =>
      canvasMarkdownFingerprint({ item, content }, type);
    const [pageItem, taskItem] = course.canvas.items(10);
    assert.equal(
      course.row(PAGE).canvas_markdown_hash,
      live(course.canvas.page('basics'), pageItem, 'page'),
    );
    assert.equal(
      course.row(TASK).canvas_markdown_hash,
      live(course.canvas.assignment(601), taskItem, 'assignment'),
    );
  });
});
