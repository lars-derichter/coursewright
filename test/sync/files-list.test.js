const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * The runs that ask what is in the place an upload goes to, the ones
 * `docs/architecture.md` names and no other: by the list of the course's files,
 * where that is one page, and by the folder where it is longer.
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

/** What a run asked about the files in a place, in order. */
function asked(course) {
  return course.canvas
    .requests()
    .filter(({ method }) => method === 'GET')
    .map(({ url }) => new URL(url))
    .filter(({ pathname }) =>
      /\/(?:courses\/4242\/files$|folders\b)/.test(pathname),
    )
    .map(({ pathname, search }) =>
      decodeURIComponent(pathname)
        .replace('/api/v1/courses/4242/', '')
        .replace(/^\/api\/v1\/folders\/\d+/, 'folder')
        .concat(/[?&]page=\d/.test(search) ? ' on' : ''),
    );
}

/** Files that are no concern of the course here, in a folder of their own. */
const others = (count) => ({
  files: Array.from({ length: count }, (_, n) => ({
    id: 100000 + n,
    folder: 'elsewhere',
    name: `f${n}.txt`,
    bytes: 'x',
  })),
});
const PLACE = 'folders/by_path/01-start/_files';
const NEW_ITEM = (published) => (course) =>
  course.write(OTHER, wrapper('c', published, 'Other'));

describe('the place of an upload in a course with more files than one page', () => {
  const RUNS = [
    ['push', {}],
    ['sync', {}],
    ['push', { dryRun: true }],
    ['status', {}],
  ];
  for (const [what, edit, expected] of [
    ['with nothing to do', () => {}, []],
    [
      'for a new unpublished file item',
      NEW_ITEM(false),
      ['files', PLACE, 'folder/files'],
    ],
    [
      'for a new published file item',
      NEW_ITEM(true),
      ['files', PLACE, 'folder/files'],
    ],
    [
      'for two of them in one folder',
      (course) => {
        NEW_ITEM(true)(course);
        course.write('01-start/04-more.md', wrapper('d', false, 'More'));
        course.write('01-start/_files/d.docx', 'd');
      },
      ['files', PLACE, 'folder/files'],
    ],
    [
      'for a page that sends two files the state does not know',
      (course) => {
        course.write(PAGE, page('a', 'c', 'd'));
        course.write('01-start/_files/d.docx', 'd');
      },
      ['files', PLACE, 'folder/files'],
    ],
    [
      'for a folder that is not on Canvas yet',
      (course) => {
        course.write('02-next/_category_.json', '{ "label": "Next" }\n');
        course.write('02-next/01-word.md', wrapper('n', true));
        course.write('02-next/_files/n.docx', 'n');
        course.write('02-next/02-more.md', wrapper('o', false, 'More'));
        course.write('02-next/_files/o.docx', 'o');
      },
      ['files', 'folders/by_path/02-next/_files'],
    ],
  ]) {
    it(`is asked of its folder, once ${what}`, async (t) => {
      for (const [command, options] of RUNS) {
        const course = filesCourse(t, TREE, others(450));
        await course.run('push');
        edit(course);
        await course.run(command, options);
        assert.equal(process.exitCode, 0);
        assert.deepEqual(
          asked(course),
          expected,
          `${command} ${JSON.stringify(options)}`,
        );
        mock.restoreAll();
      }
    });
  }

  for (const [modules, files, pages] of [
    // Four pages more, or two requests for each of the modules.
    [1, 450, 1],
    [2, 450, 5],
    [3, 450, 5],
    [40, 3000, 31],
    // The list says it all in one request.
    [40, 0, 1],
  ]) {
    it(`is read from ${pages} pages with ${modules} new modules and ${files} files`, async (t) => {
      const tree = Object.fromEntries(
        Array.from({ length: modules }, (_, n) =>
          String(n + 1).padStart(2, '0'),
        )
          .map((n) => [
            [`${n}-m/_category_.json`, `{ "label": "M ${n}" }\n`],
            [`${n}-m/01-word.md`, wrapper(`w${n}`, true)],
            [`${n}-m/_files/w${n}.docx`, `w ${n}`],
          ])
          .flat(),
      );
      const course = filesCourse(t, tree, others(files));
      for (const [command, options] of [
        ['status', {}],
        ['push', { dryRun: true }],
        ['push', {}],
      ]) {
        await course.run(command, options);
        assert.equal(lists(course), pages, command);
        assert.equal(
          course.canvas.count('GET', /\/folders\/by_path\//),
          pages === 1 && files > 0 ? modules : 0,
        );
      }
    });
  }

  for (const [bytes, compared] of [
    ['c', 1],
    ['theirs', 0],
  ]) {
    for (const [what, edit] of [
      ['a new published file item', NEW_ITEM(true)],
      ['a new unpublished file item', NEW_ITEM(false)],
      ['a page', (course) => course.write(PAGE, page('a', 'c'))],
      ['a published item', (course) => course.write(ITEM, wrapper('c'))],
    ]) {
      it(`has the locked file that ${what} meets there, with ${bytes} in it`, async (t) => {
        const course = filesCourse(t, TREE, others(450));
        await course.run('push');
        const theirs = course.canvas.addFile({
          folder: '01-start/_files',
          name: 'c.docx',
          bytes,
          published: false,
        });
        // One of that name in another folder is not the one that is asked for.
        course.canvas.addFile({
          folder: 'elsewhere',
          name: 'c.docx',
          bytes,
          published: false,
        });
        edit(course);
        const preview = await course.run('status');
        const out = await course.run('push');
        assert.equal(process.exitCode, 0, out);
        assert.equal(course.canvas.file(theirs.id).published, false);
        assert.equal(course.canvas.file(theirs.id).bytes.toString(), 'c');
        assert.equal(course.canvas.count('GET', /\/download\//), compared);
        if (!what.includes('unpublished')) {
          assert.match(preview, /and would be left locked/);
          assert.match(out, /and left locked/);
        }
      });
    }
  }

  it('leaves the file unsent when Canvas will not list the folder', async (t) => {
    const course = filesCourse(t, TREE, others(450));
    await course.run('push');
    NEW_ITEM(true)(course);
    course.canvas.failList('folder');
    const out = await course.run('push');
    assert.equal(process.exitCode, 1);
    assert.match(
      out,
      /01-start\/_files\/c\.docx was not uploaded: Canvas would not list the files of that folder/,
    );
    assert.deepEqual(course.canvas.uploads, []);
  });

  it('has the file of an upload that got no answer, which is locked', async (t) => {
    const course = filesCourse(t, TREE, others(450));
    await course.run('push');
    NEW_ITEM(false)(course);
    await course.unanswered('push', 2);
    process.exitCode = 0;
    await course.run('status');
    assert.deepEqual(asked(course), ['files', PLACE, 'folder/files']);
    const out = await course.run('push');
    assert.match(out, /Locked on Canvas after all/);
    assert.deepEqual(asked(course), ['files', PLACE, 'folder/files']);
    assert.deepEqual(course.canvas.uploads, [], 'the file is there');
  });
});
