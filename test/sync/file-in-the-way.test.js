const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A file on Canvas in the place that an upload goes to, which nothing in the
 * sync state names: a colleague put it there. Canvas keeps one file of a name in
 * a folder, so the upload takes its place, and the report says which file that
 * was. For a file that was locked and that a page shows or a published file item
 * is on, the line about its lock says so.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-basics.md';
const ITEM = '01-start/02-word.md';
const NEW_ITEM = '01-start/03-new.md';
const PNG = '01-start/_files/plan.png';
const DOCX = '01-start/_files/plan.docx';

const page = (text = 'Text', published = true) =>
  `---\ntitle: Basics\npublished: ${published}\n---\n\n${text}\n`;
const wrapper = (ref, published, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page(),
  [ITEM]: wrapper('old.docx', false),
  '01-start/_files/old.docx': 'old',
};

/** A course on Canvas with a colleague's file in the place of a binary. */
async function withTheirs(t, ref, { bytes, published = true }) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const { id } = course.canvas.addFile({
    folder: '01-start/_files',
    name: ref.split('/').pop(),
    bytes,
    published,
  });
  course.write(ref, 'mine');
  return { course, id };
}

/** What is under the heading about such files, or null without one. */
function namesakes(output) {
  const [, tense, lines] =
    /^A file of that name (is|was) on Canvas already\n((?: {2}.*\n?)+)/m.exec(
      `${output}\n`,
    ) ?? [];
  return lines === undefined ? null : { tense, lines };
}

/** The two previews of a run, each with no write, and then the run. */
async function inBothTenses(course, command) {
  const previews = [];
  for (const [name, options] of [
    ['status', {}],
    [command, { dryRun: true }],
  ]) {
    const output = await course.run(name, options);
    assert.deepEqual(course.canvas.writes(), []);
    previews.push(namesakes(output));
  }
  assert.deepEqual(previews[0], previews[1]);
  const output = await course.run(command);
  assert.equal(process.exitCode, 0, output);
  return { ahead: previews[0], said: namesakes(output), output };
}

describe('a file on Canvas that an upload takes the place of', () => {
  const sends = {
    'a page': (course) => course.write(PAGE, page('![Plan](_files/plan.png)')),
    'a page nobody sees': (course) =>
      course.write(PAGE, page('![Plan](_files/plan.png)', false)),
    'a new file item': (course) =>
      course.write(NEW_ITEM, wrapper('plan.png', true, 'New')),
    'a file item that goes to it': (course) =>
      course.write(ITEM, wrapper('plan.png', true)),
  };
  for (const command of ['push', 'sync']) {
    for (const [what, edit] of Object.entries(sends)) {
      it(`is named with the id it had, for ${what} in a ${command}`, async (t) => {
        const { course, id } = await withTheirs(t, PNG, { bytes: 'a plan' });
        edit(course);
        const { ahead, said } = await inBothTenses(course, command);
        assert.equal(ahead.tense, 'is');
        assert.match(
          ahead.lines,
          new RegExp(
            `^ {2}- 01-start/_files/plan\\.png, for 01-start/\\S+\\.md; it ` +
              `would take the place of Canvas file ${id}\\n`,
          ),
        );
        assert.match(ahead.lines, /give it another name in the Files area/);
        assert.equal(said.tense, 'was');
        const [, now] = new RegExp(
          `^ {2}- 01-start/_files/plan\\.png \\(Canvas file (\\d+)\\), for ` +
            `01-start/\\S+\\.md; it took the place of Canvas file ${id}\\n`,
        ).exec(said.lines);
        assert.equal(course.canvas.file(now).bytes.toString(), 'mine');
        assert.match(said.lines, /what it held is gone from Canvas/);
        // And it is the course's own from then on.
        course.write(PNG, 'mine again');
        assert.equal(namesakes(await course.run(command)), null);
      });
    }
  }

  it('is said to be locked with an unpublished file item', async (t) => {
    const { course, id } = await withTheirs(t, DOCX, { bytes: 'a plan' });
    course.write(NEW_ITEM, wrapper('plan.docx', false, 'New'));
    const { ahead, said } = await inBothTenses(course, 'push');
    assert.match(
      ahead.lines,
      new RegExp(`the place of Canvas file ${id}, and would be locked\\n`),
    );
    assert.match(
      said.lines,
      new RegExp(`the place of Canvas file ${id}, and is locked now\\n`),
    );
  });

  it('is a condition where only its size is known', async (t) => {
    const hangs = /, if that file has other contents than here\n/;
    const other = await withTheirs(t, PNG, { bytes: 'hers' });
    other.course.write(PAGE, page('![Plan](_files/plan.png)'));
    const first = await inBothTenses(other.course, 'push');
    assert.match(first.ahead.lines, hangs);
    assert.ok(first.said);

    mock.restoreAll();
    const same = await withTheirs(t, PNG, { bytes: 'mine' });
    same.course.write(PAGE, page('![Plan](_files/plan.png)'));
    const second = await inBothTenses(same.course, 'push');
    assert.match(second.ahead.lines, hangs);
    // Canvas kept the file, and nothing of it is gone.
    assert.equal(second.said, null);
  });

  // The live run's 1c J and N: the file was locked and the item is unpublished.
  for (const [what, bytes, ahead, said] of [
    [
      'of the same size',
      'mine',
      'Canvas file ID would stay locked, and the contents here would go over it if it has others',
      'it had the contents of here already, and stays locked',
    ],
    [
      'with other contents',
      'theirs',
      'it would take the place of Canvas file ID, and would stay locked',
      'it took the place of Canvas file ID, and stays locked',
    ],
  ]) {
    for (const [item, at] of [
      ['a new file item', NEW_ITEM],
      ['one that goes to it', ITEM],
    ]) {
      it(`is named when it was locked, ${what}, for ${item}`, async (t) => {
        const { course, id } = await withTheirs(t, DOCX, {
          bytes,
          published: false,
        });
        course.write(at, wrapper('plan.docx', false));
        const both = await inBothTenses(course, 'push');
        const has = (lines, line) =>
          assert.ok(lines.includes(`; ${line.replace('ID', id)}\n`), lines);
        has(both.ahead.lines, ahead);
        has(both.said.lines, said);
        // Rule 1: what somebody locked stays locked.
        const row = course.state().modules['01-start'].items[at];
        assert.equal(course.canvas.file(row.canvas_id).published, false);
        assert.doesNotMatch(both.output, /left locked/);
      });
    }
  }

  it('is in the line about its lock where a page shows it', async (t) => {
    const { course, id } = await withTheirs(t, DOCX, {
      bytes: 'theirs',
      published: false,
    });
    course.write(PAGE, page('[Plan](_files/plan.docx)'));
    const { ahead, said, output } = await inBothTenses(course, 'push');
    assert.equal(ahead, null);
    assert.equal(said, null);
    assert.ok(
      output.includes(
        `, on ${PAGE}, and the contents here went over it (it was Canvas file ${id})\n`,
      ),
      output,
    );
  });

  it('has a number in the line of a file item that comes to a locked one', async (t) => {
    // A colleague locked the file of one item. That item goes to another
    // binary, and another item comes to the first, in one run.
    const [FIRST, OTHER] = ['01-start/05-first.md', '01-start/09-other.md'];
    const course = filesCourse(t, {
      ...TREE,
      [FIRST]: wrapper('ta.docx', true, 'First'),
      [OTHER]: wrapper('tc.docx', true, 'Other'),
      '01-start/_files/ta.docx': 'the first',
      '01-start/_files/tb.docx': 'second',
      '01-start/_files/tc.docx': 'third',
    });
    await course.run('push');
    const locked = course.state().modules['01-start'].items[FIRST].canvas_id;
    course.canvas.file(locked).published = false;
    course.write(FIRST, wrapper('tb.docx', true, 'First'));
    course.write(OTHER, wrapper('ta.docx', true, 'Other'));

    const out = await course.run('push');
    const line = out
      .split('\n')
      .find((each) => each.startsWith('  - 01-start/_files/ta.docx'));
    assert.match(line, /; 01-start\/09-other\.md is on it now/);
    assert.doesNotMatch(out, /undefined/);
    assert.match(
      line,
      new RegExp(
        `the contents here went over it \\(it was Canvas file ${locked}\\)$`,
      ),
    );
  });

  it('is no file of the course itself, nor one in another folder', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [PAGE]: page('![Plan](_files/plan.png)'),
      [PNG]: 'mine',
      '01-start/_files/new/other.png': 'other',
    });
    await course.run('push');
    course.canvas.addFile({ folder: 'hers', name: 'other.png', bytes: 'x' });
    course.write(PNG, 'mine as well');
    course.write(
      PAGE,
      page('![Plan](_files/plan.png) ![More](_files/new/other.png)'),
    );
    const { ahead, said } = await inBothTenses(course, 'push');
    assert.equal(ahead, null);
    assert.equal(said, null);
  });

  it('asks which folder that is, and nothing else', async (t) => {
    const { course } = await withTheirs(t, PNG, { bytes: 'a plan' });
    const folders = () => course.canvas.count('GET', /\/folders\//);
    course.write('01-start/_files/free.png', 'free');
    course.write(PAGE, page('![Free](_files/free.png)'));
    await course.run('push');
    assert.equal(folders(), 0);
    course.write(PAGE, page('![Plan](_files/plan.png)'));
    await course.run('push', { dryRun: true });
    assert.equal(folders(), 1);
    await course.run('push');
    assert.equal(folders(), 1);
    assert.equal(course.canvas.count('GET', /\/courses\/\d+\/files\?/), 1);
  });

  it('is uploaded over all the same when Canvas will not say', async (t) => {
    const { course } = await withTheirs(t, PNG, { bytes: 'a plan' });
    course.write(PAGE, page('![Plan](_files/plan.png)'));
    const allow = course.refuseReads(/\/folders\/by_path/);
    const output = await course.run('push');
    allow();
    assert.equal(process.exitCode, 0, output);
    assert.equal(namesakes(output), null);
    assert.equal(course.canvas.uploads.length, 1);
  });

  it('is said under `--quiet`, since nothing else says it', () => {
    const { quietSections } = require('../../cli/canvas/report');
    const title = 'A file of that name was on Canvas already';
    assert.deepEqual(quietSections(['Applied', '  x', title, '  - y']), [
      title,
      '  - y',
    ]);
  });
});
