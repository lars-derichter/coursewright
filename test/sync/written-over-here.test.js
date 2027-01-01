const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const { filesCourse } = require('../helpers/files-course');
const { placesApart } = require('../helpers/lock-lines');

/**
 * The file here of a file item, when Canvas has another version of it: what a
 * run that takes that one says of the file it wrote over. The item is named by
 * its wrapper, which nothing was written to.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const MODULE = '{ "label": "Start", "customProps": { "published": true } }\n';
const ITEM = '01-start/04-word.md';
const DOCX = '01-start/_files/word.docx';
const TREE = {
  '01-start/_category_.json': MODULE,
  [ITEM]:
    '---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/word.docx\n' +
    'published: true\n---\n',
  [DOCX]: 'old',
};
const DONE = 'Written over here with the file on Canvas';
const AHEAD = 'Would be written over here with the file on Canvas';

/** Somebody uploads another version in Canvas, over the one that is there. */
async function theirs(bytes, { folder = '01-start/_files', name } = {}) {
  const body = new FormData();
  body.append('file', new Blob([bytes]), name ?? 'word.docx');
  await fetch(
    `https://canvas.example.com/upload?folder=${encodeURIComponent(folder)}` +
      `&name=${name ?? 'word.docx'}`,
    { method: 'POST', body },
  );
}

/** Somebody gives the item another title in Canvas. */
async function retitled(course) {
  const { canvas_module_id: module, items } =
    course.state().modules['01-start'];
  await fetch(
    `https://canvas.example.com/api/v1/courses/4242/modules/${module}/items/` +
      items[ITEM].module_item_id,
    {
      method: 'PUT',
      body: JSON.stringify({ module_item: { title: 'Word, second edition' } }),
    },
  );
}

/** The section under a title, its lines and what is said below them. */
function section(text, title) {
  const lines = text.split('\n');
  const start = lines.indexOf(title);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && !line.startsWith(' '));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

/** The dry run and the run of a command, which say the same. */
async function bothOf(course, command, options = {}) {
  const dry = await course.run(command, { ...options, dryRun: true });
  assert.deepEqual(course.canvas.writes(), []);
  const asked = course.canvas.requests().length;
  const out = await course.run(command, options);
  assert.equal(process.exitCode, 0, out);
  // The run has the download of the file, and the preview has not.
  assert.ok(asked < course.canvas.requests().length);
  assert.deepEqual(placesApart(dry, out), []);
  return { dry, out };
}

const WHICH =
  /^ {2}- 01-start\/_files\/word\.docx, for 01-start\/04-word\.md: /;

describe('the file here that the one on Canvas is written over', () => {
  it('is named when it changed on both sides, with where the old one is', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    await theirs('from a colleague');
    course.write(DOCX, 'edited here');

    const { dry, out } = await bothOf(course, 'pull');
    assert.equal(course.read(DOCX), 'from a colleague');
    const [line, tail, ...rest] = section(out, DONE);
    assert.match(line, WHICH);
    assert.match(line, /: with "word\.docx" \(Canvas file \d+\)$/);
    assert.equal(tail, '  The last commit has the version that was here.');
    assert.deepEqual(rest, []);
    assert.deepEqual(section(dry, AHEAD), [
      line,
      '  The last commit has the version that is here now.',
    ]);
    assert.match(
      out,
      /04-word\.md: Canvas won, .* The version of 01-start\/_files\/word\.docx that was here is in git\./,
    );
    assert.match(
      dry,
      /The version of 01-start\/_files\/word\.docx that is here is in git\./,
    );
  });

  for (const command of ['pull', 'sync']) {
    it(`is named by a ${command} when it changed on Canvas alone`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      await theirs('from a colleague');
      const status = await course.run('status');
      const { dry, out } = await bothOf(course, command);
      assert.match(section(out, DONE)[0], WHICH);
      assert.deepEqual(section(status, AHEAD), section(dry, AHEAD));
    });
  }

  it('is named when a page shows it as well', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '01-start/01-page.md':
        '---\ntitle: Page\npublished: true\n---\n\n[w](_files/word.docx)\n',
    });
    await course.run('push');
    await theirs('from a colleague');
    const { dry, out } = await bothOf(course, 'pull');
    assert.match(section(out, DONE)[0], WHICH);
    assert.match(section(dry, AHEAD)[0], WHICH);
  });

  it('is not named when it is the file of a page, and another one on Canvas', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '01-start/01-page.md':
        '---\ntitle: Page\npublished: true\n---\n\n[w](_files/word.docx)\n',
      '01-start/_files/other.docx': 'the other',
      [ITEM]: TREE[ITEM].replace('word.docx', 'other.docx'),
    });
    await course.run('push');
    // Brought to the file of the page here, and retitled in Canvas.
    course.write(ITEM, TREE[ITEM]);
    await retitled(course);
    const { dry, out } = await bothOf(course, 'pull');
    assert.equal(course.read(DOCX), 'old');
    assert.match(out, /is the binary of another Canvas file/);
    assert.equal(section(out, DONE), null);
    assert.equal(section(dry, AHEAD), null);
  });

  it('is named when Canvas got a new title alone and the file changed here', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    await retitled(course);
    course.write(DOCX, 'edited here');

    const { dry, out } = await bothOf(course, 'pull');
    assert.equal(course.read(DOCX), 'old');
    assert.match(section(out, DONE)[0], WHICH);
    assert.match(section(dry, AHEAD)[0], WHICH);
  });

  it('is not named when it stays as it is', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    await retitled(course);

    const { dry, out } = await bothOf(course, 'pull');
    assert.match(course.read(ITEM), /Word, second edition/);
    assert.equal(section(out, DONE), null);
    assert.equal(section(dry, AHEAD), null);
  });

  for (const [bytes, is] of [
    ['new', true],
    ['old', false],
  ]) {
    it(`hangs on the contents in a preview where the size is the same: ${bytes}`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      await theirs(bytes);
      await retitled(course);
      const { dry, out } = await bothOf(course, 'pull');
      assert.match(
        section(dry, AHEAD)[0],
        /, if that file has other contents than here$/,
      );
      assert.equal(section(out, DONE) !== null, is);
    });
  }

  it('is named by itself when it has no file item beside it', async (t) => {
    const bare = '01-start/02-word.docx';
    const course = filesCourse(t, {
      '01-start/_category_.json': MODULE,
      [bare]: 'old',
    });
    await course.run('push');
    await theirs('from a colleague', {
      folder: '01-start',
      name: '02-word.docx',
    });
    const { dry, out } = await bothOf(course, 'pull');
    assert.equal(course.read(bare), 'from a colleague');
    assert.match(
      section(out, DONE)[0],
      /^ {2}- 01-start\/02-word\.docx: with "02-word\.docx" \(Canvas file \d+\)$/,
    );
    assert.deepEqual(section(dry, AHEAD)[0], section(out, DONE)[0]);
  });

  it('is not said to be in git when `--force` wrote over what git has not', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    await theirs('from a colleague');
    course.write(DOCX, 'never committed');
    const gitDirty = {
      available: true,
      paths: new Set([DOCX, '01-start/_files', '01-start']),
      files: new Set([DOCX]),
      reason: null,
    };

    // The question of `--force`, answered as a pipe answers it.
    const { stdin } = process;
    t.after(() =>
      Object.defineProperty(process, 'stdin', {
        value: stdin,
        configurable: true,
      }),
    );
    Object.defineProperty(process, 'stdin', {
      value: Readable.from(['y\n']),
      configurable: true,
    });
    const { dry, out } = await bothOf(course, 'pull', {
      gitDirty,
      force: true,
    });
    assert.equal(section(out, DONE).length, 1);
    assert.match(
      section(out, DONE)[0],
      /; git has no copy of the version that was here$/,
    );
    assert.match(
      section(dry, AHEAD)[0],
      /; git has no copy of the version that is here now$/,
    );
    assert.match(
      out,
      /Git has no copy of the version of 01-start\/_files\/word\.docx that was here\./,
    );
    assert.doesNotMatch(`${dry}\n${out}`, /is in git\.|last commit/);
  });
});
