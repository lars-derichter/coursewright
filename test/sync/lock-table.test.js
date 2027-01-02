const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What becomes of the file a file item goes to, for every combination of what
 * its wrapper says, how the file it leaves is on Canvas, what is there already,
 * and the command: 162 cells. `test/sync/retargeted-lock.test.js` looks closely
 * at the ones with a story; this is the whole of the rule, so a change to one
 * cell shows which others it moved.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

/** The file the wrapper names next, in the order of the cells below. */
const TARGETS = [
  'new',
  'on a page, open',
  'on a page, locked by hand',
  'locked by hand, with no row',
  'of a published file item',
  'of an unpublished file item',
];

/**
 * What the wrapper says, the file it leaves (`agrees`: as the wrapper says;
 * `flipped`: locked or opened in Canvas since; `other`: another file item on it
 * says the opposite, which a sync has settled), the command, and a cell for each
 * target.
 *
 * A cell is the file the item is on after the run, `O`pen or `c`losed; the
 * wrapper after it, `t`rue, `f`alse or without the key; and where the report
 * names the file: with the `p`air of file items on it, as closed for an
 * unpublished file `i`tem, as `l`eft locked, or not at all. A `pull` moves no
 * item, so its cells are about the file the item was on.
 */
const TABLE = [
  ['true', 'agrees', 'push', 'Ot. Ot. ctl ctl Ot. ctp'],
  ['true', 'agrees', 'sync', 'Ot. Ot. cfl cfl Ot. cfp'],
  ['true', 'agrees', 'pull', 'Ot. Ot. Ot. Ot. Ot. Ot.'],
  ['true', 'flipped', 'push', 'Ot. Ot. ctl ctl Ot. ctp'],
  ['true', 'flipped', 'sync', 'cfi cfi cfi cfi cfpi cfi'],
  ['true', 'flipped', 'pull', 'cf. cf. cf. cf. cf. cf.'],
  ['true', 'other', 'push', 'cf. cfi cfi cf. cfp cf.'],
  ['true', 'other', 'sync', 'cf. cfi cfi cf. cfp cf.'],
  ['true', 'other', 'pull', 'cf. cf. cf. cf. cf. cf.'],
  ['false', 'agrees', 'push', 'cf. cfi cfi cf. cfp cf.'],
  ['false', 'agrees', 'sync', 'cf. cfi cfi cf. cfp cf.'],
  ['false', 'agrees', 'pull', 'cf. cf. cf. cf. cf. cf.'],
  ['false', 'flipped', 'push', 'cf. cfi cfi cf. cfp cfp'],
  ['false', 'flipped', 'sync', 'Ot. Ot. cfl cfl Ot. cfp'],
  ['false', 'flipped', 'pull', 'Ot. Ot. Ot. Ot. Ot. Ot.'],
  ['false', 'other', 'push', 'cf. cfi cfi cf. cfp cf.'],
  ['false', 'other', 'sync', 'cf. cfi cfi cf. cfp cf.'],
  ['false', 'other', 'pull', 'cf. cf. cf. cf. cf. cf.'],
  ['nothing', 'agrees', 'push', 'c-. c-i c-i c-. c-p c-.'],
  ['nothing', 'agrees', 'sync', 'c-. c-i c-i c-. c-p c-.'],
  ['nothing', 'agrees', 'pull', 'c-. c-. c-. c-. c-. c-.'],
  ['nothing', 'flipped', 'push', 'c-. c-i c-i c-. c-p c-p'],
  ['nothing', 'flipped', 'sync', 'Ot. Ot. c-l c-l Ot. cfp'],
  ['nothing', 'flipped', 'pull', 'Ot. Ot. Ot. Ot. Ot. Ot.'],
  ['nothing', 'other', 'push', 'c-. c-i c-i c-. c-p c-.'],
  ['nothing', 'other', 'sync', 'c-. c-i c-i c-. c-p c-.'],
  ['nothing', 'other', 'pull', 'c-. c-. c-. c-. c-. c-.'],
];

const FIRST = '01-start/_files/first.docx';
const SECOND = '01-start/_files/second.docx';
const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const OTHER = '01-start/03-other.md';
const SHARING = '01-start/04-sharing.md';

const page = (...refs) =>
  '---\ntitle: Basics\npublished: true\n---\n\n' +
  `Text ${refs.map((ref) => `[x](_files/${ref}.docx)`).join(' ')}\n`;
const wrapper = (ref, published, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `${published === 'nothing' ? '' : `published: ${published}\n`}---\n`;
const saidIn = (course) =>
  /^published: (\w+)$/m.exec(course.read(ITEM))?.[1] ?? 'nothing';
const rowOf = (course) => course.state().modules['01-start'].items[ITEM];

/** The course of a cell, up to the moment the command runs. */
async function courseOf(t, says, old, target) {
  const opposite = says === 'true' ? 'false' : 'true';
  const wrapped = /^of an? (un)?published/.exec(target);
  const course = filesCourse(t, {
    '01-start/_category_.json':
      '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
    [PAGE]: page(...(target.startsWith('on a page') ? ['second'] : [])),
    [ITEM]: wrapper('first', says),
    [FIRST]: 'first',
    [SECOND]: 'second',
    ...(old === 'other' && {
      [SHARING]: wrapper('first', opposite, 'Sharing'),
    }),
    ...(wrapped && { [OTHER]: wrapper('second', !wrapped[1], 'Other') }),
  });
  await course.run('push');
  if (old === 'other') await course.run('sync');
  if (old === 'flipped') {
    course.canvas.file(rowOf(course).canvas_id).published = says !== 'true';
  }
  if (target === 'on a page, locked by hand') {
    const { canvas_file_id: id } = course.state().files[SECOND];
    course.canvas.file(id).published = false;
  }
  if (target === 'locked by hand, with no row') {
    course.canvas.addFile({
      folder: '01-start/_files',
      name: 'second.docx',
      bytes: 'second',
      published: false,
    });
  }
  course.write(ITEM, wrapper('second', saidIn(course)));
  return course;
}

/** The cell a run gave. */
function cellOf(course, out) {
  const file = course.canvas.file(rowOf(course).canvas_id);
  const named = [
    ['p', 'Closed with another file item on the same file'],
    ['i', 'Locked on Canvas for an unpublished file item here'],
    ['l', 'Locked on Canvas, and left locked with a file item on it'],
  ].filter(([, title]) => out.split('\n').includes(title));
  return (
    (file.published === false ? 'c' : 'O') +
    { true: 't', false: 'f', nothing: '-' }[saidIn(course)] +
    (named.map(([letter]) => letter).join('') || '.')
  );
}

describe('a file item that goes to another file', () => {
  for (const [says, old, command, cells] of TABLE) {
    it(`says ${says}, its old file ${old}, ${command}`, async (t) => {
      const expected = cells.split(' ');
      for (const [i, target] of TARGETS.entries()) {
        const course = await courseOf(t, says, old, target);
        const cell = cellOf(course, await course.run(command));
        assert.equal(cell, expected[i], target);
        assert.equal(process.exitCode, 0, target);
        // The row says published while the wrapper does, also where Canvas has
        // the item unpublished: the next run then reads a lock set in Canvas.
        assert.equal(rowOf(course).published, cell[1] === 't', target);

        // The two sides end alike, with the file as it was left.
        await course.run('sync');
        assert.deepEqual(command === 'pull' ? [] : course.canvas.writes(), []);
        await course.run('sync');
        assert.deepEqual(course.canvas.writes(), [], target);
        if (command === 'pull') continue;
        const settled = cellOf(course, '');
        assert.equal(settled[0], cell[0], target);
        assert.equal(settled[1] === 't', settled[0] === 'O', target);
        assert.match(await course.run('status'), /Nothing to do/, target);
        mock.restoreAll();
      }
    });
  }
});

/**
 * The same for two file items that trade their binaries, which a cell above has
 * no column for: each comes to the file the other one leaves. What the first
 * says and how its file is on Canvas as above, what the other one says, whose
 * file is as it says, and the command. A cell is a pair: the file of the other
 * item after the run, which has the binary the first one had, and the file of
 * the first.
 *
 * The rows that say `true` and `flipped` are the ones somebody locked a file
 * for: the binary of that file is locked after a `push` and a `sync`, on the
 * item that comes to it, whatever becomes of the item that leaves. So they are
 * where it is the file of the other one (`other flipped`).
 */
const TRADES = [
  ['true', 'agrees', 'true', 'push', 'Ot. Ot.'],
  ['true', 'agrees', 'true', 'sync', 'Ot. Ot.'],
  ['true', 'agrees', 'true', 'pull', 'Ot. Ot.'],
  ['true', 'agrees', 'false', 'push', 'cf. Ot.'],
  ['true', 'agrees', 'false', 'sync', 'cf. Ot.'],
  ['true', 'agrees', 'false', 'pull', 'cf. Ot.'],
  ['true', 'flipped', 'true', 'push', 'ctl Ot.'],
  ['true', 'flipped', 'true', 'sync', 'cfl cfi'],
  ['true', 'flipped', 'true', 'pull', 'Ot. cf.'],
  ['true', 'flipped', 'false', 'push', 'cf. Ot.'],
  ['true', 'flipped', 'false', 'sync', 'cf. cfi'],
  ['true', 'flipped', 'false', 'pull', 'cf. cf.'],
  ['false', 'agrees', 'true', 'push', 'Ot. cf.'],
  ['false', 'agrees', 'true', 'sync', 'Ot. cf.'],
  ['false', 'agrees', 'true', 'pull', 'Ot. cf.'],
  ['false', 'agrees', 'false', 'push', 'cf. cf.'],
  ['false', 'agrees', 'false', 'sync', 'cf. cf.'],
  ['false', 'agrees', 'false', 'pull', 'cf. cf.'],
  ['false', 'flipped', 'true', 'push', 'Ot. cf.'],
  ['false', 'flipped', 'true', 'sync', 'Ot. Ot.'],
  ['false', 'flipped', 'true', 'pull', 'Ot. Ot.'],
  ['false', 'flipped', 'false', 'push', 'cf. cf.'],
  ['false', 'flipped', 'false', 'sync', 'cf. Ot.'],
  ['false', 'flipped', 'false', 'pull', 'cf. Ot.'],
  // The file of the other one is the flipped one, and that of the first agrees.
  // Where somebody locked it and both say `true`, both are closed: the locked
  // file stays and gets other contents, and the ones it had go up with the first.
  ['true', 'other flipped', 'true', 'push', 'ctl ctl'],
  ['true', 'other flipped', 'true', 'sync', 'cfl cfl'],
  ['true', 'other flipped', 'true', 'pull', 'cf. Ot.'],
  ['true', 'other flipped', 'false', 'push', 'cf. Ot.'],
  ['true', 'other flipped', 'false', 'sync', 'Ot. Ot.'],
  ['true', 'other flipped', 'false', 'pull', 'Ot. Ot.'],
  ['false', 'other flipped', 'true', 'push', 'ctl cf.'],
  ['false', 'other flipped', 'true', 'sync', 'cfl cf.'],
  ['false', 'other flipped', 'true', 'pull', 'cf. cf.'],
  ['false', 'other flipped', 'false', 'push', 'cf. cf.'],
  ['false', 'other flipped', 'false', 'sync', 'Ot. cf.'],
  ['false', 'other flipped', 'false', 'pull', 'Ot. cf.'],
];

/** The cell of one of the two: its file, its wrapper, and the line with its binary. */
function tradeCellOf(course, out, itemPath, ref) {
  const row = course.state().modules['01-start'].items[itemPath];
  const file = course.canvas.file(row.canvas_id);
  const said = /^published: (\w+)$/m.exec(course.read(itemPath))?.[1];
  const lines = out.split('\n');
  const names = (title) => {
    const rest = lines.slice(lines.indexOf(title) + 1);
    const end = rest.findIndex((line) => !line.startsWith('  '));
    return (
      lines.includes(title) &&
      rest
        .slice(0, end < 0 ? undefined : end)
        .some((line) => line.startsWith(`  - 01-start/_files/${ref}.docx`))
    );
  };
  const named = [
    ['p', 'Closed with another file item on the same file'],
    ['i', 'Locked on Canvas for an unpublished file item here'],
    ['l', 'Locked on Canvas, and left locked with a file item on it'],
  ].filter(([, title]) => names(title));
  return (
    (file.published === false ? 'c' : 'O') +
    { true: 't', false: 'f' }[said] +
    (named.map(([letter]) => letter).join('') || '.')
  );
}

describe('two file items that trade their binaries', () => {
  for (const [says, old, other, command, cells] of TRADES) {
    it(`the first says ${says}, its file ${old}, the other says ${other}, ${command}`, async (t) => {
      const course = filesCourse(t, {
        '01-start/_category_.json':
          '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
        [ITEM]: wrapper('first', says),
        [OTHER]: wrapper('second', other, 'Other'),
        [FIRST]: 'first',
        [SECOND]: 'second',
      });
      await course.run('push');
      if (old === 'flipped') {
        course.canvas.file(rowOf(course).canvas_id).published = says !== 'true';
      }
      if (old === 'other flipped') {
        const { items } = course.state().modules['01-start'];
        course.canvas.file(items[OTHER].canvas_id).published = other !== 'true';
      }
      // By the bytes, whichever of the two somebody locked: what that file
      // held is in no file of the course that a student can open, under any
      // name. A cell alone does not say so, since `ctl Ot.` has a file open.
      const theirs =
        (old === 'flipped' && says === 'true' && 'first') ||
        (old === 'other flipped' && other === 'true' && 'second');
      const openWith = (bytes) =>
        course.canvas.uploads
          .map(({ id }) => course.canvas.file(id))
          .filter((file) => file && file.published !== false)
          .filter((file) => String(file.bytes) === bytes)
          .map((file) => file.name);
      course.write(ITEM, wrapper('second', says));
      course.write(OTHER, wrapper('first', other, 'Other'));
      const out = await course.run(command);
      const cellsOf = (text) =>
        [
          tradeCellOf(course, text, OTHER, 'first'),
          tradeCellOf(course, text, ITEM, 'second'),
        ].join(' ');
      assert.equal(cellsOf(out), cells);
      assert.equal(process.exitCode, 0);
      assert.deepEqual(openWith(theirs), []);

      // The two sides end alike, with each file as it was left: what is closed
      // says so here, and nothing is opened on the way.
      await course.run('sync');
      assert.deepEqual(command === 'pull' ? [] : course.canvas.writes(), []);
      await course.run('sync');
      assert.deepEqual(course.canvas.writes(), []);
      assert.match(await course.run('status'), /Nothing to do/);
      assert.deepEqual(openWith(theirs), []);
      if (command === 'pull') return;
      const settled = cellsOf('').split(' ');
      for (const [i, cell] of cells.split(' ').entries()) {
        assert.equal(settled[i][0], cell[0]);
        assert.equal(settled[i][1] === 't', settled[i][0] === 'O');
      }
    });
  }
});
