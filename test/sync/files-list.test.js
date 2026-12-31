const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * The runs that read the list of the course's files, which costs a request for
 * every hundred of them: the ones `docs/architecture.md` names, and no other.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-page.md';
const ITEM = '01-start/02-word.md';
const OTHER = '01-start/03-other.md';
const page = (...refs) =>
  '---\ntitle: Page\npublished: true\n---\n\n' +
  `${refs.map((ref) => `[x](_files/${ref}.docx)`).join(' ')}\n`;
const wrapper = (ref, published = true, title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${ref}.docx\n` +
  `published: ${published}\n---\n`;
const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [PAGE]: page('a'),
  [ITEM]: wrapper('b'),
  '01-start/_files/a.docx': 'a',
  '01-start/_files/b.docx': 'b',
  '01-start/_files/c.docx': 'c',
};

const lists = (course) => course.canvas.count('GET', /\/courses\/\d+\/files\?/);

/** A pushed course, changed by `edit`, and how often a run reads the list. */
async function reads(t, edit, command, options, tree = TREE) {
  const course = filesCourse(t, tree);
  await course.run('push');
  await edit(course);
  await course.run(command, options);
  assert.equal(process.exitCode, 0);
  return lists(course);
}

describe('the list of the files of the course', () => {
  for (const [what, edit, times, previewed, tree] of [
    ['with nothing to do', () => {}, 0, 0],
    [
      'when a page sends two files the state does not know',
      (course) => {
        course.write(PAGE, page('a', 'c', 'd'));
        course.write('01-start/_files/d.docx', 'd');
      },
      1,
      1,
    ],
    [
      'when a page sends new contents of a file it has sent',
      (course) => course.write('01-start/_files/a.docx', 'a2'),
      0,
      0,
    ],
    [
      'when a file item sends new contents',
      (course) => course.write('01-start/_files/b.docx', 'b2'),
      0,
      0,
    ],
    [
      'for two new published file items',
      (course) => {
        course.write(OTHER, wrapper('c', true, 'Other'));
        course.write('01-start/04-more.md', wrapper('d', true, 'More'));
        course.write('01-start/_files/d.docx', 'd');
      },
      1,
      1,
    ],
    [
      'for a new file item on a file a page has sent',
      (course) =>
        course.write('01-start/04-more.md', wrapper('a', true, 'More')),
      0,
      0,
    ],
    [
      'for two new unpublished file items',
      (course) => {
        course.write(OTHER, wrapper('c', false, 'Other'));
        course.write('01-start/04-more.md', wrapper('d', false, 'More'));
        course.write('01-start/_files/d.docx', 'd');
      },
      1,
      1,
    ],
    [
      'when a published item goes to a file the state does not know',
      (course) => course.write(ITEM, wrapper('c')),
      1,
      1,
    ],
    [
      'when it goes to a file that only another file item has sent',
      (course) => course.write(ITEM, wrapper('c')),
      0,
      0,
      { ...TREE, [OTHER]: wrapper('c', true, 'Other') },
    ],
    [
      'when it goes to the file of an item whose wrapper is gone here',
      (course) => {
        course.remove(OTHER);
        course.write(ITEM, wrapper('c'));
      },
      1,
      1,
      { ...TREE, [OTHER]: wrapper('c', true, 'Other') },
    ],
    [
      'when it goes to a file a page has sent',
      (course) => course.write(ITEM, wrapper('a')),
      0,
      0,
    ],
    [
      // Decision 72: a locked file with these bytes may be in the place.
      'when an unpublished item goes to a file the state does not know',
      (course) => course.write(ITEM, wrapper('c', false)),
      1,
      1,
      { ...TREE, [ITEM]: wrapper('b', false) },
    ],
    [
      'when it goes to a file that the state knows',
      (course) => course.write(ITEM, wrapper('a', false)),
      0,
      0,
      { ...TREE, [ITEM]: wrapper('b', false) },
    ],
    [
      // Decision 74: a file that somebody locked may be in the place.
      'when an item goes to another file and is published in the same run',
      (course) => course.write(ITEM, wrapper('c')),
      1,
      1,
      { ...TREE, [ITEM]: wrapper('b', false) },
    ],
    [
      // The file of the two is moved out of the way, and named after the binary
      // of the one that goes. The preview goes through the plan twice for it.
      'when one of two unpublished items goes to a file that a page has sent',
      (course) => {
        course.write('01-start/_files/c.docx', 'c2');
        course.write(OTHER, wrapper('a', false, 'Other'));
      },
      0,
      0,
      {
        ...TREE,
        [ITEM]: wrapper('c', false),
        [OTHER]: wrapper('c', false, 'Other'),
      },
    ],
  ]) {
    it(`is read ${times === 0 ? 'by no run' : 'once'} ${what}`, async (t) => {
      for (const [command, options, expected] of [
        ['push', {}, times],
        ['sync', {}, times],
        ['push', { dryRun: true }, previewed],
        ['status', {}, previewed],
        ['pull', {}, 0],
      ]) {
        const found = await reads(t, edit, command, options, tree);
        assert.equal(found, expected, `${command} ${JSON.stringify(options)}`);
        mock.restoreAll();
      }
    });
  }

  it('is read once by a preview and by the run after an upload without an answer', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(OTHER, wrapper('c', false, 'Other'));
    await course.unanswered('push', 2);
    process.exitCode = 0;
    await course.run('status');
    assert.equal(lists(course), 1);
    await course.run('push');
    assert.equal(lists(course), 1);
    await course.run('push');
    assert.equal(lists(course), 0);
  });
});
