const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { filesCourse } = require('../helpers/files-course');

/**
 * On Windows a file whose upload broke off stays open for some seconds. No
 * folder above it can be renamed until then, and nothing can be put over it,
 * and the run that lost the upload goes on with exactly that. These run
 * anywhere: the platform and what `fs.renameSync` answers are stood in for, as
 * they were measured on Windows 11.
 */

const { platform } = process;
const onPlatform = (value) =>
  Object.defineProperty(process, 'platform', { value });

beforeEach(() => {
  process.exitCode = 0;
  onPlatform('win32');
});
afterEach(() => {
  mock.restoreAll();
  onPlatform(platform);
  process.exitCode = 0;
});

const category = (label, position) =>
  `{ "label": "${label}", "position": ${position}, "customProps": { "published": true } }\n`;
const page = (title, body = 'Text.') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;

/**
 * Have the next upload break off, and its file stay open from then on: `times`
 * renames of something above it, or over it, are refused.
 */
function holdAfterUpload(file, times) {
  const live = global.fetch;
  const rename = fs.renameSync;
  const seen = { refused: 0, held: false };
  global.fetch = async (url, init = {}) => {
    if (!seen.held && new URL(url).pathname === '/upload') {
      seen.held = true;
      throw new TypeError('fetch failed');
    }
    return live(url, init);
  };
  mock.method(fs, 'renameSync', (from, to) => {
    const touches = file.startsWith(`${from}${path.sep}`) || to === file;
    if (seen.held && touches && seen.refused < times) {
      seen.refused += 1;
      const err = new Error(
        `EPERM: operation not permitted, rename '${from}' -> '${to}'`,
      );
      throw Object.assign(err, { code: 'EPERM', syscall: 'rename' });
    }
    return rename(from, to);
  });
  seen.stop = () => {
    global.fetch = live;
  };
  return seen;
}

describe('A run on Windows that lost an upload', () => {
  it('waits for the folder above the file, and renumbers it', async (t) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      '01-start/01-intro.md': page('Intro'),
      '01-start/02-part/_category_.json': category('Part', 2),
      '01-start/02-part/01-doc.pdf': 'a',
      '01-start/02-part/02-inside.md': page('Inside'),
      '01-start/03-more.md': page('More'),
    });
    await course.run('push');
    const { items } = course.state().modules['01-start'];
    course.canvas.moveItem(items['01-start/03-more.md'].module_item_id, 1);
    course.write('01-start/02-part/01-doc.pdf', 'b');
    const seen = holdAfterUpload(course.path('01-start/02-part/01-doc.pdf'), 2);

    const output = await course.run('sync', { order: 'canvas' });
    seen.stop();

    assert.equal(seen.refused, 2);
    assert.equal(process.exitCode, 1, 'for the upload');
    assert.doesNotMatch(output, /EPERM|reorder-local-module failed/);
    assert.deepEqual(course.entries('01-start'), [
      '01-more.md',
      '02-intro.md',
      '03-part',
      '_category_.json',
    ]);

    process.exitCode = 0;
    await course.run('sync');
    assert.equal(process.exitCode, 0);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('waits before it puts the file of Canvas over it', async (t) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': category('Start', 1),
      '01-start/01-basics.md': page('Basics', '[C](_files/course.docx).'),
      '01-start/02-word.md':
        '---\ntitle: Word\ncanvas_type: file\n' +
        'file_ref: _files/course.docx\npublished: true\n---\n',
      '01-start/_files/course.docx': 'a',
    });
    await course.run('push');
    const row = course.state().modules['01-start'].items['01-start/02-word.md'];
    const held = course.canvas.file(row.canvas_id);
    const replacement = course.canvas.addFile({
      folder: `${held.folder}-x`,
      name: 'course.docx',
      bytes: 'c',
    });
    course.canvas.repointFile(held.id, replacement.id);
    course.write('01-start/_files/course.docx', 'b');
    course.write(
      '01-start/01-basics.md',
      page('Basics', 'New text. [C](_files/course.docx).'),
    );
    const seen = holdAfterUpload(course.path('01-start/_files/course.docx'), 2);

    const output = await course.run('sync', { conflict: 'canvas' });
    seen.stop();

    assert.equal(seen.refused, 2);
    assert.doesNotMatch(output, /EPERM|update-local-item failed/);
    assert.equal(course.read('01-start/_files/course.docx'), 'c');
  });
});

describe('renameWhenFree', () => {
  /** The module as a new process has it, with no upload that broke off. */
  function fresh({ broke }) {
    const files = require.resolve('../../lib/canvas/files');
    const held = require.resolve('../../lib/sync/held-rename');
    const kept = [files, held].map((id) => [id, require.cache[id]]);
    delete require.cache[held];
    require.cache[files] = {
      ...require.cache[files],
      exports: { brokenUploadAt: () => broke },
    };
    try {
      return require('../../lib/sync/held-rename');
    } finally {
      for (const [id, module] of kept) require.cache[id] = module;
    }
  }
  const refuse = (code) => {
    const seen = { tries: 0 };
    mock.method(fs, 'renameSync', () => {
      seen.tries += 1;
      throw Object.assign(new Error(`${code}: no`), { code });
    });
    return seen;
  };

  for (const [what, broke, code, system] of [
    ['no upload broke off', null, 'EPERM', 'win32'],
    ['the refusal is another one', 0, 'ENOENT', 'win32'],
    ['this is no Windows', 0, 'EPERM', 'darwin'],
  ]) {
    it(`waits for nothing when ${what}`, async () => {
      onPlatform(system);
      const { renameWhenFree } = fresh({ broke: broke ?? null });
      mock.method(Date, 'now', () => 1000);
      const seen = refuse(code);
      await assert.rejects(renameWhenFree('a', 'b'), { code });
      assert.equal(seen.tries, 1);
    });
  }

  it('gives up once the file should have been closed', async () => {
    const { HELD_MS, renameWhenFree } = fresh({ broke: 1 });
    const seen = refuse('EPERM');
    let now = 1;
    mock.method(Date, 'now', () => (now += HELD_MS / 3));
    await assert.rejects(renameWhenFree('a', 'b'), { code: 'EPERM' });
    assert.equal(seen.tries, 3);
  });
});
