const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { filesCourse } = require('../helpers/files-course');

/**
 * A symbolic link in `course/` at a name a pull writes to. The scanner skips a
 * link, so the planner takes the name for a free one, and a write follows the
 * link to wherever it leads. Nothing is written through one or in its place:
 * the item is refused, and the rest of the run goes on.
 */

const PAGES = [
  { page_id: 1, url: 'one', title: 'One', body: '<p>From Canvas</p>' },
  { page_id: 2, url: 'two', title: 'Two', body: '<p>Second</p>' },
];
const pageItem = (id, title, extra = {}) => ({
  id,
  title,
  type: 'Page',
  page_url: title.toLowerCase(),
  published: true,
  ...extra,
});
const moduleOf = (items) => [{ id: 10, name: 'A', published: true, items }];
const SECRET = 'not part of the course';

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

/** A folder beside the course with one file, and what is in it afterwards. */
function outside(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-outside-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'secret.md'), SECRET);
  return {
    dir,
    untouched() {
      assert.deepEqual(fs.readdirSync(dir), ['secret.md']);
      assert.equal(
        fs.readFileSync(path.join(dir, 'secret.md'), 'utf8'),
        SECRET,
      );
    },
  };
}

function linkedCourse(t, name, target, onCanvas, type = 'file') {
  const course = filesCourse(t, {}, onCanvas);
  const link = course.path(name);
  fs.mkdirSync(path.dirname(link), { recursive: true });
  try {
    fs.symlinkSync(target, link, type);
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    return null; // Windows, for a user who may not make links.
  }
  return { ...course, kept: () => assert.equal(fs.readlinkSync(link), target) };
}

const refusedAt = (output, name) =>
  assert.match(
    output,
    new RegExp(`${name.replace(/[.]/g, '\\.')}[^\n]* is a symbolic link`),
  );

for (const command of ['pull', 'sync']) {
  describe(`${command}: a link at the name of a new item`, () => {
    for (const [where, leadsTo] of [
      ['to a file outside the course', 'secret.md'],
      ['that leads nowhere', 'gone.md'],
    ]) {
      it(`leaves a link ${where}, and writes the other items`, async (t) => {
        const other = outside(t);
        const course = linkedCourse(
          t,
          '01-a/01-one.md',
          path.join(other.dir, leadsTo),
          {
            pages: PAGES,
            modules: moduleOf([pageItem(11, 'One'), pageItem(12, 'Two')]),
          },
        );
        if (!course) return t.skip('no right to make a link');
        for (let run = 0; run < 2; run += 1) {
          const output = await course.run(command, {}, { fails: true });
          refusedAt(output, '01-a/01-one.md');
          course.kept();
          other.untouched();
          assert.match(course.read('01-a/02-two.md'), /Second/);
          const { items } = course.state().modules['01-a'];
          assert.deepEqual(Object.keys(items), ['01-a/02-two.md']);
          assert.deepEqual(course.canvas.writes(), []);
        }
      });
    }

    it('leaves a link at the name of a module folder', async (t) => {
      const other = outside(t);
      const course = linkedCourse(
        t,
        '01-a',
        other.dir,
        { pages: PAGES, modules: moduleOf([pageItem(11, 'One')]) },
        'dir',
      );
      if (!course) return t.skip('no right to make a link');
      const output = await course.run(command, {}, { fails: true });
      refusedAt(output, '01-a');
      course.kept();
      other.untouched();
      assert.deepEqual(course.state().modules, {});
    });

    it('leaves a link at the name of a subsection', async (t) => {
      const other = outside(t);
      const course = linkedCourse(
        t,
        '01-a/01-part',
        other.dir,
        {
          pages: PAGES,
          modules: moduleOf([
            { id: 13, title: 'Part', type: 'SubHeader', published: true },
            pageItem(11, 'One', { indent: 1 }),
          ]),
        },
        'dir',
      );
      if (!course) return t.skip('no right to make a link');
      const output = await course.run(command, {}, { fails: true });
      refusedAt(output, '01-a/01-part');
      course.kept();
      other.untouched();
      assert.deepEqual(course.state().modules['01-a'].items, {});
    });
  });
}

describe('pull: a link at the name of a downloaded file', () => {
  const FILE = { id: 77, folder: 'x', name: 'plan.pdf', bytes: 'from Canvas' };
  const embedding = {
    files: [FILE],
    pages: [
      {
        ...PAGES[0],
        body: '<p><a href="https://canvas.example.com/courses/4242/files/77">x</a></p>',
      },
    ],
    modules: moduleOf([pageItem(11, 'One')]),
  };
  const asItem = {
    files: [FILE],
    modules: moduleOf([
      {
        id: 14,
        title: 'plan.pdf',
        type: 'File',
        content_id: 77,
        published: true,
      },
    ]),
  };
  for (const [what, onCanvas] of [
    ['a page embeds', embedding],
    ['a file item stands for', asItem],
  ]) {
    for (const [where, leadsTo] of [
      ['to a file outside the course', 'secret.md'],
      ['that leads nowhere', 'gone.md'],
      ['that leads nowhere in the course', null],
    ]) {
      it(`leaves a link ${where}, for one ${what}`, async (t) => {
        const other = outside(t);
        const course = linkedCourse(
          t,
          '01-a/_files/plan.pdf',
          leadsTo ? path.join(other.dir, leadsTo) : 'gone.pdf',
          onCanvas,
        );
        if (!course) return t.skip('no right to make a link');
        const output = await course.run('pull', {}, { fails: true });
        refusedAt(output, '01-a/_files/plan.pdf');
        course.kept();
        other.untouched();
        assert.deepEqual(course.state().files, {});
      });
    }
  }

  // Nothing has to be written, so the link may stand for the file.
  it('uses a link to the same bytes elsewhere in the course', async (t) => {
    const course = linkedCourse(
      t,
      '01-a/_files/plan.pdf',
      path.join('..', '..', '_files', 'plan.pdf'),
      embedding,
    );
    if (!course) return t.skip('no right to make a link');
    course.write('_files/plan.pdf', FILE.bytes);
    const output = await course.run('pull');
    assert.doesNotMatch(output, /symbolic/);
    course.kept();
    assert.match(course.read('01-a/01-one.md'), /\(\.\/_files\/plan\.pdf\)/);
  });
});
