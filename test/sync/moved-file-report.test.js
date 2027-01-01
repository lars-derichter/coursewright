const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file whose folder here is another one than on Canvas is moved when a file of
 * its name goes up where it was (`clearPlace` in `lib/sync/apply.js`). Nobody
 * asked for that by name, so the run says it, and its preview does (S-69 of the
 * engine review).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, ref) => `---\ntitle: ${title}\n---\n\n![d](${ref})\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: true\n---\n`;

const OLD = '01-start/_files/plan.png';
const MOVED = '02-next/_files/plan.png';
const DONE = 'Moved to another folder on Canvas';
const AHEAD = 'Would be moved to another folder on Canvas';

/** The lines under a title of the report. */
function under(title, output) {
  const lines = output.split('\n');
  const start = lines.indexOf(title);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith('  '));
  return end < 0 ? rest : rest.slice(0, end);
}

/** `plan.png` went along to another module, and a new one is in its place. */
async function displaced(t, asItem = false) {
  const show = asItem ? wrapper : page;
  const course = filesCourse(t, {
    '01-start/01-one.md': show('One', '_files/plan.png'),
    [OLD]: 'old',
    '02-next/01-two.md': page('Two', '_files/other.png'),
    '02-next/_files/other.png': 'other',
  });
  await course.run('push');
  course.move('01-start/01-one.md', '02-next/02-one.md');
  course.move(OLD, MOVED);
  course.write('01-start/01-new.md', page('New', '_files/plan.png'));
  course.write(OLD, 'new');
  return course;
}

describe('a file a run moves to another folder on Canvas', () => {
  for (const asItem of [false, true]) {
    const what = asItem ? 'a file item' : 'a page';
    it(`is named by the run and before it, for ${what}`, async (t) => {
      const course = await displaced(t, asItem);
      const line = (did) =>
        `  - ${MOVED}: ${did} from 01-start/_files to 02-next/_files there, ` +
        `because ${OLD} goes up where it ${did === 'went' ? 'was' : 'is'}`;
      for (const [command, options] of [
        ['status', {}],
        ['push', { dryRun: true }],
        ['sync', { dryRun: true }],
      ]) {
        const [first, note, ...more] = under(
          AHEAD,
          await course.run(command, options),
        );
        assert.equal(first, line('would go'), command);
        assert.match(note, /links to it keep working/);
        assert.deepEqual(more, []);
      }
      assert.deepEqual(course.canvas.writes(), []);

      const done = await course.run('push');
      assert.equal(under(DONE, done)[0], line('went'), done);
      assert.ok(course.canvas.fileList().includes(MOVED));
      assert.doesNotMatch(await course.run('push'), /another folder on Canvas/);
    });
  }

  it('is said to be of a module that `-m` leaves out', async (t) => {
    const course = await displaced(t);
    // The page and its image went over in a run of their own module.
    course.remove('01-start/01-new.md');
    course.remove(OLD);
    await course.run('push');
    course.write('01-start/01-new.md', page('New', '_files/plan.png'));
    course.write(OLD, 'new');
    const only = { module: ['01-start'] };
    const said =
      /plan\.png: (?:would go|went) .*\. 02-next is not in this run: nothing but the folder of this file changes there$/;
    const ahead = await course.run('push', { ...only, dryRun: true });
    assert.match(under(AHEAD, ahead)[0] ?? ahead, said);
    const done = await course.run('push', only);
    assert.match(under(DONE, done)[0] ?? done, said);
    assert.ok(course.canvas.fileList().includes(MOVED));
  });

  it('is not named by a pull, which moves nothing there', async (t) => {
    const course = await displaced(t);
    assert.doesNotMatch(
      await course.run('pull', { dryRun: true }),
      /another folder on Canvas/,
    );
  });
});

describe('a file a run moves and then deletes', () => {
  const item = (title, ref, published) =>
    `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: ${published}\n---\n`;
  const category = (position) =>
    JSON.stringify({
      label: `M${position}`,
      position,
      customProps: { published: true },
    });

  /** Two file items swap their binaries, and the one that made place is over. */
  async function swapped(t) {
    const course = filesCourse(t, {
      '01-start/_category_.json': category(1),
      '02-next/_category_.json': category(2),
      '01-start/01-basics.md':
        '---\ntitle: Basics\npublished: true\n---\n\n[c](../02-next/_files/c.docx)\n',
      '01-start/02-word.md': item('Word', '../02-next/_files/c.docx', false),
      '02-next/_files/c.docx': 'c',
      '01-start/_files/own.docx': 'own',
      '02-next/02-word.md': item('Next', '../01-start/_files/own.docx', false),
    });
    await course.run('push');
    course.write('01-start/02-word.md', item('Word', '_files/own.docx', false));
    course.write('02-next/02-word.md', item('Next', '_files/c.docx', true));
    return course;
  }

  it('is not named as moved, by the run nor before it', async (t) => {
    const course = await swapped(t);
    const ahead = await course.run('push', { dryRun: true });
    assert.deepEqual(under(AHEAD, ahead), [], ahead);
    assert.deepEqual(course.canvas.writes(), []);

    const done = await course.run('push');
    const deleted = course.canvas
      .writes()
      .filter(({ method }) => method === 'DELETE')
      .map(({ url }) => new URL(url).pathname)
      .filter((each) => /\/files\/\d+$/.test(each));
    assert.equal(deleted.length, 1, done);
    assert.deepEqual(under(DONE, done), [], done);
    assert.doesNotMatch(done, /c-1\.docx/);
    assert.equal(process.exitCode, 0);
  });
});

describe('a file a run gives another name in the folder it is in', () => {
  // Two file items in two modules change places between two binaries of one
  // folder, so neither file goes to another one.
  const NEXT = '02-next/_files/next.png';
  const OTHER = '02-next/_files/other.png';
  const RENAMED = 'Given another name on Canvas';
  const WOULD_RENAME = 'Would be given another name on Canvas';

  async function changedPlaces(t) {
    const course = filesCourse(t, {
      '01-start/01-one.md': wrapper('One', '../02-next/_files/next.png'),
      '02-next/01-two.md': wrapper('Two', '_files/other.png'),
      [NEXT]: 'next',
      [OTHER]: 'other',
    });
    await course.run('push');
    course.write('01-start/01-one.md', wrapper('One', `../${OTHER}`));
    course.write('02-next/01-two.md', wrapper('Two', '_files/next.png'));
    return course;
  }

  it('is named with both names, and not as moved', async (t) => {
    const course = await changedPlaces(t);
    const line = (went) =>
      new RegExp(
        `^ {2}- 02-next/_files/(\\w+)\\.png: ${went} from the name (\\w+)\\.png ` +
          'to \\1(?:-1)?\\.png there, because 02-next/_files/\\2\\.png goes up ' +
          'under that name$',
      );
    for (const [command, options] of [
      ['status', {}],
      ['push', { dryRun: true }],
    ]) {
      const out = await course.run(command, options);
      assert.deepEqual(under(AHEAD, out), [], command);
      assert.match(under(WOULD_RENAME, out)[0] ?? out, line('would go'));
    }

    const out = await course.run('push');
    assert.deepEqual(under(DONE, out), []);
    const [first, ...rest] = under(RENAMED, out);
    assert.match(first ?? out, line('went'));
    assert.match(rest.at(-1), /Two files of one name do not fit in one folder/);
    assert.match(rest.at(-1), /The links to it keep working\.$/);
  });
});
