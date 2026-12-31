const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { parseFrontmatter } = require('../../lib/convert/frontmatter');
const { fileItemHash } = require('../../lib/sync/gather');

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const WRAPPER = '01-week/02-picture.md';
const BINARY = '01-week/_files/a.png';
const wrapper = (ref, { title = 'Picture', published = true } = {}) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: ${published}\n---\n`;
const treeWith = (ref, said) => ({
  '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
  '01-week/01-page.md': '---\ntitle: Page\npublished: true\n---\n\nText.\n',
  [BINARY]: 'one',
  [WRAPPER]: wrapper(ref, said),
});

/** The typed form, and the same path as it is typed with forward slashes. */
const REFS = {
  '_files\\a.png': '_files/a.png',
  '..\\01-week\\_files\\a.png': '../01-week/_files/a.png',
};

const rowOf = (course) => course.state().modules['01-week']?.items?.[WRAPPER];
const fileOf = (course) => course.canvas.file(rowOf(course).canvas_id);

/** What a run did on Canvas and here, without the ids and times it was given. */
function outcome(course, output) {
  const { local_hash: hash, ...row } = rowOf(course) ?? {};
  return {
    exitCode: process.exitCode,
    writes: course.canvas
      .writes()
      .map(({ method, url }) => `${method} ${new URL(url).pathname}`),
    files: course.canvas.fileList(),
    bytes: course.read(BINARY),
    hashed: typeof hash,
    type: row.canvas_type,
    published: row.published,
    output,
  };
}

for (const [typed, plain] of Object.entries(REFS)) {
  describe(`file_ref: ${typed}`, () => {
    for (const [what, commands] of Object.entries({
      'a push, and one of new contents': ['push', 'edit', 'push', 'status'],
      'a sync, and one of new contents': ['sync', 'edit', 'sync', 'status'],
      'a dry run and a status before the first push': ['dry', 'status'],
      'a pull of a file replaced on Canvas': ['push', 'replace', 'pull'],
      'a sync of a file replaced on Canvas': ['push', 'replace', 'sync'],
    })) {
      it(`does under ${what} what forward slashes do`, async (t) => {
        const steps = {
          edit: (course) => course.write(BINARY, 'two'),
          replace(course) {
            const id = rowOf(course).canvas_id;
            const { folder, name } = course.canvas.file(id);
            const by = course.canvas.addFile({
              folder,
              name,
              bytes: 'theirs',
              published: true,
            });
            course.canvas.replaceFile(id, by.id ?? by);
          },
        };
        const found = [];
        for (const ref of [plain, typed]) {
          process.exitCode = 0;
          const course = filesCourse(t, treeWith(ref));
          const all = [];
          for (const step of commands) {
            if (steps[step]) {
              steps[step](course);
              continue;
            }
            const output = await course.run(step === 'dry' ? 'push' : step, {
              dryRun: step === 'dry' || undefined,
            });
            all.push(outcome(course, output));
          }
          found.push(all);
        }
        const [expected, actual] = found;
        assert.equal(expected.at(-1).exitCode, 0, expected.at(-1).output);
        assert.deepEqual(actual, expected);
      });
    }

    it('goes up as the file it names', async (t) => {
      const course = filesCourse(t, treeWith(typed));
      await course.run('push');
      assert.equal(process.exitCode, 0);
      assert.equal(fileOf(course).folder, '01-week/_files');
      assert.equal(fileOf(course).bytes.toString(), 'one');
    });

    it('has forward slashes once a pull writes the wrapper', async (t) => {
      const course = filesCourse(t, treeWith(typed));
      await course.run('push');
      course.canvas.retitleItem(rowOf(course).module_item_id, 'Another title');
      await course.run('pull');
      const { title, file_ref: ref } = parseFrontmatter(
        course.read(WRAPPER),
      ).data;
      assert.equal(title, 'Another title');
      assert.equal(ref, plain);
      assert.ok(!course.has('01-week/_files/picture'), 'no second binary');
    });

    it('is left as typed where a pull has nothing to write in it', async (t) => {
      const course = filesCourse(t, treeWith(typed));
      await course.run('push');
      await course.run('pull');
      assert.equal(course.read(WRAPPER), wrapper(typed));
    });
  });
}

describe('the hash of a wrapper typed with forward slashes', () => {
  // What a state pushed before has: another value sends every file item again.
  it('is what it was', (t) => {
    const course = filesCourse(t, treeWith('_files/a.png'));
    assert.equal(
      fileItemHash(course.read(WRAPPER), course.path(WRAPPER)),
      'a66706ebdfad053e95e951c3fefa45b0877a2cde313ea0d64ec644c71b2d0022',
    );
  });
});

describe('a quiz_ref typed with a backslash', () => {
  it('is named with forward slashes in what a push says to import', async (t) => {
    const course = filesCourse(t, {
      ...treeWith('_files/a.png'),
      '01-week/03-test.md':
        '---\ntitle: Test\ncanvas_type: quiz\n' +
        'quiz_ref: evaluations\\2526\\test-1.zip\npublished: true\n---\n',
    });
    const output = await course.run('push');
    assert.match(output, /evaluations\/2526\/test-1\.zip/);
    assert.doesNotMatch(output, /evaluations\\/);
  });
});
