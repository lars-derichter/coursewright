const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { setImmediate } = require('node:timers/promises');
const path = require('path');
const readline = require('readline');
const { Writable } = require('stream');

const log = require('../../../cli/logger');
const { answered } = require('../../helpers/answered');
const { cliProject, page } = require('../../helpers/cli-project');
const { fakeResponse } = require('../../helpers/canvas-mock');
const { filesCourse } = require('../../helpers/files-course');

/**
 * The Canvas half of `test/cli/line-break-names.test.js`: what the four sync
 * commands say of a file and a folder with a line break in their name, in each
 * thing a run can do to them, and what `init` and the resets say of a name that
 * Canvas gives them. Every name goes on with `zz` behind it.
 */
const skip = process.platform === 'win32' && 'no such name on Windows';

const A = '01-a\nzz';
const B = '02-b\nzz';
const ONE = `${A}/01-one\nzz.md`;
const TWO = `${A}/02-two\nzz.md`;
const THREE = `${A}/03-three\nzz.md`;
const PDF = `${B}/02-pdf\nzz.md`;
const DOC = `${B}/_files/doc\nzz.pdf`;
const TARGET = '%0Azz';

const typed = (type, more = '') =>
  `---\ntitle: "${type}\\nzz"\ncanvas_type: ${type}\n${more}published: true\n---\n\nHi\n`;

const COURSE = {
  [ONE]: page('One', `![x](_files/pic${TARGET}.png)`),
  [TWO]: page('Two', `[x](01-one${TARGET}.md)`),
  [THREE]: page('Three', 'Hi'),
  [`${A}/_files/pic\nzz.png`]: 'PNG',
  [`${B}/01-sub\nzz/01-in\nzz.md`]: page('In', 'Hi'),
  [PDF]: typed('file', 'file_ref: "_files/doc\\nzz.pdf"\n'),
  [DOC]: 'PDF',
  [`${B}/03-task\nzz.md`]: typed('assignment', 'points_possible: 5\n'),
};

/** No line of `output` starts in the middle of a name. */
function assertWhole(output) {
  const cut = output.split('\n').filter((line) => /^\s*zz/.test(line));
  assert.deepEqual(cut, [], output);
}

/** A run, with no line of it that starts in the middle of a name. */
async function whole(course, command, options = {}) {
  const output = await course.run(command, options);
  assertWhole(output);
  return output;
}

/** `replies` typed one at a time: a line that comes before its question is lost. */
function answers(t, replies) {
  const original = Object.getOwnPropertyDescriptor(process, 'stdin');
  const typing = async function* () {
    for (const reply of replies) {
      yield `${reply}\n`;
      await setImmediate();
    }
  };
  Object.defineProperty(process, 'stdin', {
    configurable: true,
    get: () => Readable.from(typing()),
  });
  t.after(() => Object.defineProperty(process, 'stdin', original));
}

async function pushed(t, more = {}) {
  const course = filesCourse(t, { ...COURSE, ...more });
  await whole(course, 'push');
  return course;
}

describe('a line break in a name, in what a sync says', { skip }, () => {
  afterEach(() => {
    log.configure();
    mock.restoreAll();
    process.exitCode = 0;
  });

  it('is an escape in a push of what is wrong with a page', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t, {
      [`${A}/05-w\nzz.mdx`]: page('W', 'Hi'),
      [`${A}/06-links\nzz.md`]: page(
        'Links\\u000azz',
        `[w](05-w${TARGET}.mdx) ![g](_files/gone${TARGET}.png) ![r](/r${TARGET}.png)`,
      ),
      [`${A}/07-link\nzz.md`]: typed('external_url'),
      [`${A}/08-tool\nzz.md`]: typed(
        'external_tool',
        'external_url: "https://tool.example.com/x"\n',
      ),
      [`${A}/09-tool\nzz.md`]: typed('external_tool'),
      [`${A}/10-quiz\nzz.md`]: typed('quiz', 'quiz_ref: "q\\nzz.zip"\n'),
      [`${A}/11-file\nzz.md`]: typed('file'),
      [`${A}/12-file\nzz.md`]: typed('file', 'file_ref: "gone\\nzz.pdf"\n'),
      [`${A}/13-out\nzz.md`]: page('Out', `![x](../../../out${TARGET}.png)`),
      [`${A}/14-untitled\nzz.md`]: 'Hi\n',
      [`${A}/15-odd\nzz.md`]: typed('odd'),
      [`${A}/16-js\nzz.md`]: typed('external_url', 'external_url: "x\\nzz"\n'),
      [`${A}/sub\nzz/deep\nzz/01-x.md`]: page('X', 'Hi'),
    });
    await whole(course, 'status');
  });

  it('stays the name itself in the sync state, on Canvas and on disk', async (t) => {
    const course = filesCourse(t, COURSE);
    await whole(course, 'push');
    const sent = course.canvas.writes();
    const { modules, files } = course.state();
    assert.deepEqual(Object.keys(modules).sort(), [A, B]);
    assert.ok(Object.hasOwn(modules[A].items, ONE));
    assert.ok(Object.hasOwn(files, `${A}/_files/pic\nzz.png`));
    assert.ok(course.canvas.fileList().some((file) => file.endsWith(DOC)));
    assert.ok(
      sent.some(({ body }) => body?.module?.name === 'A\nzz'),
      'the name of a module is sent as it is',
    );

    course.canvas.editPage('three', { body: '<p>New</p>' });
    await whole(course, 'pull');
    assert.match(course.read(THREE), /New/);
    assert.deepEqual(course.folders(), [A, B]);

    // The escape is for a line of output and nowhere else.
    const kept = JSON.stringify([course.state(), sent, course.folders()]);
    assert.doesNotMatch(kept, /u000a/);
  });

  it('is an escape when a page cannot be read', async (t) => {
    const course = await pushed(t);
    course.write(TWO, '---\ntitle: "x\n---\n\nHi\n');
    await assert.rejects(course.run('status'), {
      message: /course\/01-a\\u000azz\/02-two\\u000azz\.md:2: /,
    });
  });

  it('is an escape when a page, an item and a module are gone here', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    course.remove(ONE);
    course.remove(`${A}/_files/pic\nzz.png`);
    await whole(course, 'status', { pruneCanvas: true });
    await whole(course, 'push', { pruneCanvas: true });
    course.remove(PDF);
    await whole(course, 'push', { pruneCanvas: true });
    course.remove(B);
    await whole(course, 'status');
    await whole(course, 'push', { pruneCanvas: true });
    await whole(course, 'push', { module: ['none\nzz'] });
  });

  it('is an escape when they are gone on Canvas', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    const { modules } = course.state();
    const items = modules[A].items;
    course.canvas.dropItem(items[ONE].module_item_id);
    await whole(course, 'pull');
    await whole(course, 'pull', { pruneLocal: true });
    course.canvas.dropModule(modules[B].canvas_module_id);
    course.write(`${B}/_files/loose\nzz.txt`, 'Hi');
    await whole(course, 'sync');
    await whole(course, 'sync', { pruneLocal: true });
  });

  it('is an escape when they changed on Canvas, over work git does not have', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    course.canvas.editPage('three', { body: '<p>New</p>' });
    course.canvas.editPage('two', { body: '<p>New</p>', title: 'Twice' });
    const file = course.canvas.addFile({
      folder: 'x',
      name: 'doc\nzz.pdf',
      bytes: 'NEW',
    });
    course.canvas.repointFile(
      course.state().modules[B].items[PDF].canvas_id,
      file.id,
    );
    const dirty = new Set([THREE, DOC]);
    const gitDirty = {
      available: true,
      paths: dirty,
      files: dirty,
      reason: null,
    };
    await whole(course, 'pull', { gitDirty });
    await whole(course, 'pull');
  });

  it('is an escape when they are renamed and put in another order', async (t) => {
    log.configure({ verbose: true });
    const course = await pushed(t);
    const items = () => course.state().modules[A].items;
    course.canvas.moveItem(items()[THREE].module_item_id, 1);
    await whole(course, 'status');
    await whole(course, 'pull');
    course.move(PDF, `${B}/04-pdf\nzz.md`);
    course.move(DOC, `${B}/_files/new\nzz.pdf`);
    course.write(
      `${B}/04-pdf\nzz.md`,
      typed('file', 'file_ref: "_files/new\\nzz.pdf"\n'),
    );
    course.move(A, '03-a\nzz');
    await whole(course, 'status');
    await whole(course, 'push', { reorder: true });
  });

  it('is an escape in every question', async (t) => {
    const course = await pushed(t);
    const { items } = course.state().modules[A];
    const ask = {
      interactive: true,
      yes: false,
      conflict: 'ask',
      order: 'ask',
    };
    // Changed on both sides, renamed, and in another order on both sides.
    course.canvas.editPage('two', { body: '<p>There</p>' });
    course.write(TWO, page('Two', 'Here'));
    course.move(DOC, `${B}/_files/new\nzz.pdf`);
    course.remove(PDF);
    course.write(
      `${B}/04-pdf\nzz.md`,
      typed('file', 'file_ref: "_files/new\\nzz.pdf"\n'),
    );
    course.canvas.moveItem(items[THREE].module_item_id, 1);
    course.move(ONE, `${A}/09-one\nzz.md`);
    answers(t, ['skip', 'skip', 'n', 'n']);
    const output = await whole(course, 'sync', ask);
    for (const asked of [
      /Both sides of 01-a\\u000azz\/02-two\\u000azz\.md changed/,
      /01-a\\u000azz was reordered on both sides/,
      /02-pdf\\u000azz\.md is gone and .*04-pdf\\u000azz\.md is new/,
    ]) {
      assert.match(output, asked);
    }

    course.canvas.editPage('three', { body: '<p><cite>Canvas</cite></p>' });
    answers(t, ['n']);
    assert.match(
      await whole(course, 'pull', ask),
      /03-three\\u000azz\.md: the page on Canvas holds/,
    );
  });

  it('is an escape in everything about the lock of a file', async (t) => {
    log.configure({ verbose: true });
    const KEY = `${B}/05-key\nzz.md`;
    const KEY_FILE = `${B}/_files/key\nzz.pdf`;
    const key = (published, ref = 'key') =>
      `---\ntitle: "Key\\nzz"\ncanvas_type: file\n` +
      `file_ref: "_files/${ref}\\nzz.pdf"\npublished: ${published}\n---\n`;
    const course = await pushed(t);
    const said = [];
    const says = async (command, options) => {
      said.push(await whole(course, command, options));
    };
    /** The same while Canvas will not list the files of the course. */
    const saysUnlisted = async (command, options) => {
      const { fetch } = global;
      global.fetch = (url, init = {}) =>
        /\/courses\/4242\/files\?/.test(url) && (init.method ?? 'GET') === 'GET'
          ? Promise.resolve(fakeResponse({ message: 'no' }, { status: 403 }))
          : fetch(url, init);
      await says(command, options);
      global.fetch = fetch;
    };
    course.write(KEY, key(false));
    course.write(KEY_FILE, 'KEY');

    // No answer to the upload, and then neither a list nor a lock.
    const { output } = await course.unanswered('push', 2);
    assertWhole(output);
    assert.match(output, /key\\u000azz\.pdf went to Canvas .* no answer/);
    await says('status');
    await saysUnlisted('push', { module: ['01'] });
    assert.match(said.at(-1), /key\\u000azz\.pdf may be open on Canvas/);
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await says('push', { module: ['01'] });
    assert.match(said.at(-1), /key\\u000azz\.pdf is open on Canvas as file/);
    await says('push');

    // The same bytes again, whose lock Canvas refuses, and refuses again.
    const row = () => course.state().modules[B].items[KEY];
    const state = course.state();
    state.modules[B].items[KEY].local_hash = 'sha256:other';
    course.setState(state);
    course.canvas.refuseDownloads();
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await says('push');
    course.canvas.failNext('PUT', /\/files\/\d+$/);
    await says('push', { module: ['01'] });
    assert.match(said.at(-1), /key\\u000azz\.pdf is open on Canvas as file/);
    await says('push', { module: ['01'] });
    await says('push');
    course.canvas.refuseDownloads(false);

    // To a file somebody locked, which a dry run cannot ask about.
    const locked = course.canvas.addFile({
      folder: `${B}/_files`,
      name: 'locked\nzz.pdf',
      bytes: 'LOCKED',
    });
    locked.published = false;
    course.write(`${B}/_files/locked\nzz.pdf`, 'LOCKED');
    course.write(KEY, key(true));
    await says('push');
    course.write(KEY, key(true, 'locked'));
    await saysUnlisted('push', { dryRun: true });
    assert.match(said.at(-1), /Whether .*locked\\u000azz\.pdf is locked/);
    await says('status');
    await says('sync');
    assert.equal(row().canvas_id, locked.id);

    // Off it again, with the file it leaves renamed in Canvas and the delete of
    // its module item refused, so that the next run comes back to both.
    course.write(KEY, key(true));
    course.canvas.failNext('DELETE', /\/items\/\d+$/);
    await says('push');
    course.canvas.file(locked.id).name = 'theirs\nzz.pdf';
    await says('status', { pruneCanvas: true });
    await says('push', { pruneCanvas: true });
    course.write(KEY, key(false));
    course.write(
      ONE,
      page('One', `[x](../02-b${TARGET}/_files/key${TARGET}.pdf)`),
    );
    await says('push');
    course.remove(KEY);
    await says('push', { dryRun: true, pruneCanvas: true });
    await says('push', { pruneCanvas: true });
    process.exitCode = 0;
  });

  it('is an escape in what a run finds out of place', async (t) => {
    const course = await pushed(t, {
      [`${A}/_category_.json`]: JSON.stringify({
        customProps: { unpublished_files: ['04-gone\nzz.pdf'] },
      }),
    });
    course.move(TWO, `${A}/__cw_order_02-two\nzz.md`);
    await whole(course, 'status');
    await whole(course, 'push');
    course.move(TWO, `${A}/__cw_order_02-two\nzz.md`);
    course.write(TWO, page('Two', 'Again'));
    await whole(course, 'push');
  });
});

/**
 * Two lines about the file of a file item that no other test here reaches, with
 * each character `visible` is for. The logger escapes the last two in whatever
 * it prints; a line break it has to leave, so the name is escaped where the line
 * is made.
 */
describe('a character a terminal obeys, in a line about the file of an item', () => {
  afterEach(() => {
    log.configure();
    mock.restoreAll();
    process.exitCode = 0;
  });

  const START = '01-start';
  const category = {
    [`${START}/_category_.json`]:
      '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  };
  const wrapper = (title, name) =>
    `---\ntitle: ${title}\ncanvas_type: file\n` +
    `file_ref: ${JSON.stringify(`_files/${name}`)}\npublished: true\n---\n`;
  const rowOf = (course, item) => course.state().modules[START].items[item];

  for (const [what, odd, shown, skipped] of [
    ['a line break', '\n', '\\u000a', skip],
    ['an escape sequence', '\u001b[31m', '\\u001b[31m', skip],
    // A name NTFS takes as well.
    ['a mark that turns the text around', '\u202e', '\\u202e', false],
  ]) {
    const FIRST = `${START}/01-first${odd}zz.md`;
    const [A_NAME, B_NAME] = [`a${odd}zz.docx`, `b${odd}zz.docx`];
    // A line break is in every output: `whole` looks for a name cut in two.
    const reaches = (output) => odd !== '\n' && output.includes(odd);

    it(
      `is an escape where a \`file_ref\` names the binary of another file: ${what}`,
      { skip: skipped },
      async (t) => {
        const course = filesCourse(t, {
          ...category,
          [FIRST]: wrapper('First', A_NAME),
          [`${START}/02-second.md`]: wrapper('Second', B_NAME),
          [`${START}/_files/${A_NAME}`]: 'the bytes of a',
          [`${START}/_files/${B_NAME}`]: 'the bytes of b',
        });
        await course.run('push');
        course.canvas.file(rowOf(course, FIRST).canvas_id).name =
          'renamed.docx';
        course.write(FIRST, wrapper('First', B_NAME));

        const output = await whole(course, 'pull');

        assert.ok(
          output.includes(
            `${START}/01-first${shown}zz.md: its \`file_ref\` names ` +
              `${START}/_files/b${shown}zz.docx, which is the binary of another`,
          ),
          output,
        );
        assert.ok(!reaches(output), 'none of it reaches the terminal');
        assert.equal(
          course.read(`${START}/_files/${B_NAME}`),
          'the bytes of b',
        );
      },
    );

    it(
      `is an escape where a prune deletes a file an earlier run left: ${what}`,
      { skip: skipped },
      async (t) => {
        const ITEM = `${START}/02-word.md`;
        // A push of the item to its second file that dies as it sends the
        // delete of the first, as in `test/sync/left-file.test.js`.
        let course;
        for (
          let at = 1, died = '';
          !/^DELETE .*\/files\//.test(died);
          at += 1
        ) {
          assert.ok(at < 20, 'the run makes that write');
          mock.restoreAll();
          course = filesCourse(t, {
            ...category,
            [ITEM]: wrapper('Word', A_NAME),
            [`${START}/_files/${A_NAME}`]: 'first',
            [`${START}/_files/second.docx`]: 'second',
          });
          await course.run('push');
          course.write(ITEM, wrapper('Word', 'second.docx'));
          died = (await course.die('push', at, {}, { lost: true })) ?? '';
        }
        const [left] = Object.keys(course.state().left_files);
        log.configure({ verbose: true });

        const output = await whole(course, 'push', { pruneCanvas: true });

        assert.ok(
          output.includes(
            `Deleted Canvas file ${left} ("a${shown}zz.docx"), which an earlier`,
          ),
          output,
        );
        assert.ok(!reaches(output), 'none of it reaches the terminal');
        assert.equal(course.canvas.file(left), undefined);
      },
    );
  }
});

describe('a line break in a name on Canvas, in what the others say', () => {
  afterEach(() => {
    log.configure();
    mock.restoreAll();
    process.exitCode = 0;
  });

  const NAMED = {
    name: 'Loops\nzz',
    course_code: 'LP\nzz',
    term: { name: 'Term\nzz' },
  };
  const homework = (id, more) => ({ id, name: `Task ${id}\nzz`, ...more });
  const onCanvas = {
    course: NAMED,
    modules: [{ id: 1, name: 'One\nzz', position: 1, items: [] }],
    pages: [{ page_id: 2, url: 'one', title: 'One\nzz', body: '' }],
    assignments: [
      homework(3, { has_submitted_submissions: true }),
      homework(4),
      homework(5, { is_quiz_assignment: true, quiz_id: 9 }),
      homework(6, {
        is_quiz_lti_assignment: true,
        has_submitted_submissions: false,
      }),
    ],
    files: [{ id: 7, folder: 'x', name: 'doc\nzz.pdf', bytes: 'PDF' }],
  };

  /** What readline writes: the question, and nothing of the test runner's. */
  function questions() {
    const asked = [];
    const { createInterface } = readline;
    const output = new Writable({
      write(chunk, encoding, done) {
        asked.push(String(chunk));
        done();
      },
    });
    mock.method(readline, 'createInterface', (given) =>
      createInterface({ ...given, output }),
    );
    return asked;
  }

  it('is an escape in reset-canvas', async (t) => {
    log.configure({ verbose: true });
    const course = filesCourse(t, {}, onCanvas);
    const preview = await whole(course, 'reset-canvas', { dryRun: true });
    for (const id of [3, 4, 5, 6]) {
      assert.match(preview, new RegExp(`- Task ${id}\\\\u000azz \\(`));
    }

    const wrong = await whole(course, 'reset-canvas', {
      confirmCourse: 'Other\nzz',
    });
    assert.match(
      wrong,
      /names "Other\\u000azz", and .* is \d+, "Loops\\u000azz"/,
    );
    assert.deepEqual(course.canvas.writes(), []);

    // The name is confirmed as the question shows it.
    const asked = questions();
    answers(t, ['Loops\\u000azz']);
    const output = await whole(course, 'reset-canvas');
    assert.match(output, /"Loops\\u000azz" \(LP\\u000azz, Term\\u000azz\)/);
    assert.match(asked.join(''), /name of the course, "Loops\\u000azz": /);
    for (const gone of [
      /module: One\\u000azz/,
      /page: One\\u000azz/,
      /assignment: Task 3\\u000azz/,
      /Skipped assignment: Task 5\\u000azz/,
      /file: doc\\u000azz\.pdf/,
    ]) {
      assert.match(output, gone);
    }
    assert.equal(course.canvas.page('one'), undefined);
  });

  it('is an escape in reset-canvas when Canvas refuses a deletion', async (t) => {
    const course = filesCourse(t, {}, onCanvas);
    const { fetch } = global;
    global.fetch = (url, options = {}) =>
      options.method === 'DELETE'
        ? Promise.resolve(fakeResponse({ message: 'no' }, { status: 403 }))
        : fetch(url, options);
    t.after(() => {
      global.fetch = fetch;
    });
    const output = await whole(course, 'reset-canvas', {
      confirmCourse: '4242',
    });
    for (const kept of [
      /delete page "One\\u000azz"/,
      /delete assignment "Task 3\\u000azz"/,
      /delete file "doc\\u000azz\.pdf"/,
    ]) {
      assert.match(output, kept);
    }
  });

  it('is an escape in reset-sync-state', (t) => {
    const { runWith } = cliProject(t, {
      '.canvas-sync.json': JSON.stringify({
        schema_version: 4,
        modules: {},
        pending_locks: { 7001: 'solutions\nzz.pdf' },
        unanswered_uploads: { '01-a/_files/key\nzz.pdf': {} },
      }),
    });
    const { output, status } = runWith({ input: 'y\n' }, 'reset-sync-state');
    assertWhole(output);
    assert.match(output, /- solutions\\u000azz\.pdf \(Canvas file 7001\)/);
    assert.match(output, /- 01-a\/_files\/key\\u000azz\.pdf \(if/);
    assert.match(output, /Deleted \.canvas-sync\.json/);
    assert.equal(status, 0);
  });

  it(
    'is an escape in publish and unpublish, of a file with two items',
    { skip },
    (t) => {
      const item = (published) =>
        typed('file', 'file_ref: "_files/doc\\nzz.pdf"\n').replace(
          'published: true',
          `published: ${published}`,
        );
      const { run } = cliProject(t, {
        '.canvas-sync.json': JSON.stringify({ schema_version: 4, modules: {} }),
        [`course/${B}/_category_.json`]: '{ "label": "B", "position": 1 }',
        [`course/${B}/01-one\nzz.md`]: item(false),
        [`course/${B}/02-two\nzz.md`]: item(false),
        [`course/${DOC}`]: 'PDF',
      });
      const path = `course/${B}/01-one\nzz.md`;
      const opened = run('publish', path).output;
      assertWhole(opened);
      assert.match(
        opened,
        /doc\\u000azz\.pdf stays closed .* until 02-b\\u000azz\/02-two\\u000azz\.md/,
      );
      run('publish', '--all');
      const closed = run('unpublish', path).output;
      assertWhole(closed);
      assert.match(
        closed,
        /This closes 02-b\\u000azz\/_files\/doc\\u000azz\.pdf/,
      );
    },
  );

  it('is an escape in init', async (t) => {
    const { dir } = cliProject(t, {
      '.env': 'CANVAS_COURSE_ID="45\\nzz"\n',
    });
    const output = await answered(dir, ['init'], {
      preload: [path.join(__dirname, '../../helpers/canvas-preload.js')],
      env: { CW_TEST_CANVAS: JSON.stringify({ courses: { 45: NAMED } }) },
      answers: ['https://canvas.example.com', 'token', '45\u202e', '45', 'n'],
    });
    assertWhole(output);
    assert.match(output, /CANVAS_COURSE_ID=45\\u000azz, which is not/);
    assert.match(output, /"45\\u202e" is not a Canvas course ID/);
    assert.match(output, /: "Loops\\u000azz" \(LP\\u000azz, Term\\u000azz\)/);
  });

  it('is asked of every command of Canvas', (t) => {
    const { run } = cliProject(t, {
      '.canvas-sync.json': JSON.stringify({ schema_version: 4, modules: {} }),
    });
    const [, listed] = run('--help').stdout.split(/^Canvas:$/m);
    assert.deepEqual(
      [...listed.matchAll(/^ {2}([a-z][a-z-]+)(?= )/gm)]
        .map(([, name]) => name)
        .sort(),
      [
        ...['init', 'pull', 'push', 'reset-canvas', 'reset-sync-state'],
        ...['status', 'sync'],
      ],
    );
  });
});
