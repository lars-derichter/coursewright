const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { filesCourse } = require('../helpers/files-course');

/**
 * What a command holds back stands under a heading that is true of it, and a
 * change in Canvas that no file here has a place for is not counted as one of a
 * file here (the live checks of 26 and 27 December).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body = 'Text.', published = true) =>
  `---\ntitle: ${title}\npublished: ${published}\n---\n\n${body}\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: true\n---\n`;

const TREE = {
  '01-a/_category_.json': JSON.stringify({
    label: 'A',
    customProps: { published: true },
  }),
  '01-a/01-one.md': page('One'),
  '01-a/02-file.md': wrapper('Doc', '_files/doc.pdf'),
  '01-a/_files/doc.pdf': 'doc',
  '01-a/03-notes.txt': 'notes',
};

async function pushed(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  return course;
}
const rowOf = (course, itemPath) =>
  course.state().modules['01-a'].items[itemPath];
const change = (url, body) =>
  fetch(`https://canvas.example.com/api/v1/${url}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
const titles = (output) =>
  output.split('\n').filter((line) => /apply$|^Applied|^Left alone/.test(line));

describe('what a command does not write', () => {
  /** One change on each side. */
  async function bothSides(t) {
    const course = await pushed(t);
    const { module_item_id: id } = rowOf(course, '01-a/01-one.md');
    course.canvas.publishItem(id, false);
    course.write('01-a/04-new.md', page('New'));
    return course;
  }

  it('is what a sync would do, under `status`', async (t) => {
    const output = await (await bothSides(t)).run('status');
    assert.deepEqual(titles(output), ['A sync would apply']);
    assert.match(output, /Canvas: 1 item created\n {4}- 01-a\/04-new\.md/);
    assert.match(
      output,
      /Locally: 1 item marked unpublished\n {4}- 01-a\/01-one\.md/,
    );
  });

  it('is named by its side, under a push and a pull', async (t) => {
    const course = await bothSides(t);
    const dryRun = true;
    assert.deepEqual(titles(await course.run('push', { dryRun })), [
      'Would apply',
      'Left alone in course/ (this command writes to Canvas only)',
    ]);
    assert.deepEqual(titles(await course.run('pull', { dryRun })), [
      'Would apply',
      'Left alone on Canvas (this command writes to course/ only)',
    ]);
  });
});

describe('what a push or a pull leaves alone', () => {
  const said = (output) =>
    /^Left alone [^]*?(?=\n\n|\n?$(?![^]))/m
      .exec(output)?.[0]
      .split('\n')
      .slice(1);

  /** A page unpublished on one side, and here a new one beside it. */
  async function waiting(t, side) {
    const course = await pushed(t);
    if (side === 'canvas') {
      const { module_item_id: id } = rowOf(course, '01-a/01-one.md');
      course.canvas.publishItem(id, false);
      return course;
    }
    course.write('01-a/01-one.md', page('One', 'Text.', false));
    course.write('01-a/04-new.md', page('New'));
    return course;
  }

  for (const dryRun of [true, false]) {
    it(`is said as it is on each side by a ${dryRun ? 'dry run' : 'run'}`, async (t) => {
      const there = await waiting(t, 'canvas');
      assert.deepEqual(said(await there.run('push', { dryRun })), [
        '  Locally: 1 item unpublished on Canvas and published here',
        '    - 01-a/01-one.md',
        '  A `sync` or a `pull` would write `published: false` here, as it is ' +
          'on Canvas.',
      ]);
      const here = await waiting(t, 'here');
      assert.deepEqual(said(await here.run('pull', { dryRun })), [
        '  Canvas: 1 item not created, 1 item published on Canvas and ' +
          'unpublished here',
        '    - 01-a/01-one.md: published on Canvas and unpublished here',
        '    - 01-a/04-new.md: not created',
        '  Only a `sync` or a `push` changes that on Canvas.',
      ]);
    });
  }

  it('says of an item moved here that a pull did not move it on Canvas', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '02-b/_category_.json': JSON.stringify({
        label: 'B',
        customProps: { published: true },
      }),
      '02-b/01-two.md': page('Two'),
    });
    await course.run('push');
    fs.renameSync(course.path('02-b/01-two.md'), course.path('01-a/05-two.md'));
    assert.deepEqual(said(await course.run('pull')), [
      '  Canvas: 1 item not moved',
      '    - 01-a/05-two.md: not moved from 02-b',
    ]);
  });
});

describe('a change in Canvas that no file here has a place for', () => {
  const CHANGES = {
    'a file renamed in Files': (course) =>
      change(`files/${rowOf(course, '01-a/02-file.md').canvas_id}`, {
        name: 'renamed.pdf',
      }),
    'another title for a file without a wrapper': (course) => {
      const { canvas_module_id: id } = course.state().modules['01-a'];
      const { module_item_id: item } = rowOf(course, '01-a/03-notes.txt');
      return change(`courses/4242/modules/${id}/items/${item}`, {
        module_item: { title: 'Other' },
      });
    },
  };
  for (const [name, make] of Object.entries(CHANGES)) {
    it(`is no update of a file: ${name}`, async (t) => {
      const course = await pushed(t);
      const before = JSON.stringify(Object.keys(TREE).map(course.read));
      await make(course);
      const itemPath = name.includes('without')
        ? '01-a/03-notes.txt'
        : '01-a/02-file.md';
      const said =
        '  Sync state: 1 row updated\n' +
        `    - ${itemPath}: changed in Canvas in a way that changes no file here`;
      assert.ok((await course.run('status')).includes(said));
      const pushes = await course.run('push', { dryRun: true });
      assert.match(pushes, /Canvas already holds everything in course\//);
      for (const command of ['pull', 'sync']) {
        const dry = await course.run(command, { dryRun: true });
        assert.ok(dry.includes(`Would apply\n${said}`), dry);
      }
      const done = await course.run('pull');
      assert.ok(done.includes(`Applied\n${said}`), done);
      assert.doesNotMatch(done, /Locally:/);
      assert.equal(JSON.stringify(Object.keys(TREE).map(course.read)), before);
      assert.match(
        await course.run('pull'),
        /course\/ already holds everything in Canvas/,
      );
    });
  }

  it('is one when Canvas has other contents or another title', async (t) => {
    const course = await pushed(t);
    const { canvas_module_id: id } = course.state().modules['01-a'];
    const { module_item_id: item } = rowOf(course, '01-a/02-file.md');
    await change(`courses/4242/modules/${id}/items/${item}`, {
      module_item: { title: 'Other' },
    });
    assert.match(
      await course.run('pull', { dryRun: true }),
      /Locally: 1 item updated\n {4}- 01-a\/02-file\.md$/m,
    );
    assert.match(await course.run('pull'), /Locally: 1 item updated/);
    assert.match(String(course.read('01-a/02-file.md')), /title: Other/);
  });
});
