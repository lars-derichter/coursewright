const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A published file item that comes to a file which only an unpublished file
 * item of the course had closed, and that closing item goes in a later run. The
 * file stays closed in both runs (decision 28 of the review): no mark says
 * afterwards whose lock it was. So the first run names the item that closes the
 * file and what opens it, where it used to say that somebody may have locked it
 * in Canvas on purpose, and the run that takes the item off says that the file
 * is locked all the same.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const CLOSER = '01-start/01-closer.md';
const ITEM = '01-start/02-item.md';
const LOCKED = 'Locked on Canvas, and left locked with a file item on it';
const WOULD =
  'Locked on Canvas, and would be left locked with a file item on it';

const wrapper = (title, ref, published) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${published}\n---\n`;
const saidIn = (course) => /^published: (\w+)$/m.exec(course.read(ITEM))[1];
const rowOf = (course, item) => course.state().modules['01-start'].items[item];
/** What the report has under a title, as one line. */
const under = (out, title) => {
  const lines = out.split('\n');
  const from = lines.indexOf(title);
  if (from < 0) return null;
  const to = lines.findIndex((line, i) => i > from && !line.startsWith(' '));
  return lines.slice(from + 1, to < 0 ? undefined : to).join(' ');
};
const requests = (course) =>
  course.canvas
    .writes()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

/** The closer's wrapper gone here, and the item pointed at its file. */
async function moved(t, more = {}) {
  const course = filesCourse(t, {
    '01-start/_category_.json':
      '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
    [CLOSER]: wrapper('Closer', 'closed', false),
    [ITEM]: wrapper('Item', 'first', true),
    '01-start/_files/closed.docx': 'closed',
    '01-start/_files/first.docx': 'first',
    ...more,
  });
  await course.run('push');
  const { canvas_id: file, module_item_id: closer } = rowOf(course, CLOSER);
  course.remove(CLOSER);
  course.write(ITEM, wrapper('Item', 'closed', true));
  return { course, file, closer };
}

describe('a file that an unpublished file item of the course closes', () => {
  for (const command of ['push', 'sync']) {
    it(`is named with that item by the ${command} that brings another to it`, async (t) => {
      const { course, file } = await moved(t);
      const out = await course.run(command);
      assert.equal(process.exitCode, 0, out);
      assert.equal(course.canvas.file(file).published, false);
      const said = under(out, LOCKED);
      assert.match(said, new RegExp(`closed.docx \\(Canvas file ${file}\\)`));
      assert.match(said, /01-start\/02-item\.md is on it now/);
      assert.match(said, /01-start\/01-closer\.md closes it/);
      assert.doesNotMatch(out, /somebody may have locked it/);
      assert.match(said, /`npx coursewright publish 01-start\/02-item\.md`/);
    });

    it(`is announced with that item by a dry run of the ${command}`, async (t) => {
      const { course } = await moved(t);
      const out = await course.run(command, { dryRun: true });
      const said = under(out, WOULD);
      assert.match(said, /01-start\/01-closer\.md closes it/);
      assert.match(said, /`--prune-canvas`/);
      assert.doesNotMatch(out, /somebody may have locked it/);
    });
  }

  it('is named with a command that takes a name with a space', async (t) => {
    const spaced = '01-start/03-item two.md';
    const { course } = await moved(t, {
      [spaced]: wrapper('Item two', 'second', true),
      '01-start/_files/second.docx': 'second',
    });
    course.write(ITEM, wrapper('Item', 'first', true));
    course.write(spaced, wrapper('Item two', 'closed', true));
    const quote = process.platform === 'win32' ? '"' : "'";
    const said = under(await course.run('push'), LOCKED);
    assert.ok(
      said.includes(
        `\`npx coursewright publish ${quote}${spaced}${quote}\`, then sync`,
      ),
      said,
    );
  });

  it('is still locked after the push that takes that item off, which says so', async (t) => {
    const { course, file, closer } = await moved(t);
    await course.run('push');
    const dry = await course.run('push', { pruneCanvas: true, dryRun: true });
    assert.match(under(dry, WOULD), /01-start\/02-item\.md is on it/);

    const out = await course.run('push', { pruneCanvas: true });
    assert.equal(process.exitCode, 0, out);
    assert.deepEqual(requests(course), [
      `DELETE /api/v1/courses/4242/modules/1000/items/${closer}`,
    ]);
    assert.equal(course.canvas.file(file).published, false);
    const said = under(out, LOCKED);
    assert.match(said, new RegExp(`closed.docx \\(Canvas file ${file}\\)`));
    assert.match(said, /01-start\/02-item\.md is on it/);
    assert.match(said, /`npx coursewright publish 01-start\/02-item\.md`/);
    assert.doesNotMatch(out, /somebody may have locked it/);
    // The run after it takes nothing off, and names nothing.
    assert.equal(under(await course.run('push'), LOCKED), null);
  });

  it('is named by a sync that takes that item off after a push', async (t) => {
    const { course, file } = await moved(t);
    await course.run('push');
    const out = await course.run('sync', { pruneCanvas: true });
    assert.equal(course.canvas.file(file).published, false);
    assert.equal(saidIn(course), 'false');
    const said = under(out, LOCKED);
    assert.match(said, /01-start\/02-item\.md is on it/);
    assert.match(said, /`published: false` here/);
  });

  it('is opened by what the report says', async (t) => {
    for (const command of ['push', 'sync']) {
      const { course, file } = await moved(t);
      await course.run(command);
      if (command === 'push') await course.run('sync');
      assert.equal(saidIn(course), 'false');
      course.write(ITEM, course.read(ITEM).replace('false', 'true'));
      await course.run('sync');
      assert.equal(course.canvas.file(file).published, true, command);
      mock.restoreAll();
    }
    // Or with the closer taken off in the run that brings the item to it.
    const { course, file } = await moved(t);
    const out = await course.run('push', { pruneCanvas: true });
    assert.equal(course.canvas.file(file).published, true);
    assert.equal(under(out, LOCKED), null);
  });

  it('is not named for an item that is gone or that somebody else closed', async (t) => {
    // Deleted in Canvas, so nothing of the course closes the file any more:
    // the item opens it.
    const { course, file, closer } = await moved(t);
    course.canvas.dropItem(closer);
    await course.run('push');
    assert.equal(course.canvas.file(file).published, true);
    mock.restoreAll();

    // Published, and its file locked by hand: that lock is not the item's.
    const other = await moved(t, {
      [CLOSER]: wrapper('Closer', 'closed', true),
    });
    other.course.canvas.file(other.file).published = false;
    const out = await other.course.run('push');
    assert.match(under(out, LOCKED), /somebody may have locked it/);
    assert.doesNotMatch(out, /01-closer\.md closes it/);
  });
});
