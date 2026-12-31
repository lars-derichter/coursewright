const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { filesCourse } = require('../helpers/files-course');

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const TREE = {
  '01-start/_category_.json': '{ "label": "Start", "position": 1 }\n',
  '01-start/01-page.md':
    '---\ntitle: Page\n---\n\n[x](_files/course.docx) ![y](_files/a%5Cb.png)\n',
  '01-start/_files/course.docx': 'ours',
  '02-next/_category_.json': '{ "label": "Next", "position": 2 }\n',
  '02-next/01-page.md': '---\ntitle: Next\n---\n\nText.\n',
};

describe('a name with a backslash in a course that syncs', () => {
  // No disk of Windows holds one: there `write` makes a folder of it.
  const skip = process.platform === 'win32';
  for (const [what, name] of [
    ['a page', '01-start/02-a\\b.md'],
    ['a folder', '01-start/02-sub\\x/01-in.md'],
    ['a binary', '01-start/_files/a\\b.png'],
  ]) {
    for (const [command, options] of [
      ['status', {}],
      ['push', {}],
      ['push', { dryRun: true }],
      ['push', { module: '02-next' }],
      ['sync', {}],
      ['pull', { yes: true }],
    ]) {
      it(
        `stops ${command} ${JSON.stringify(options)} before a request: ${what}`,
        { skip },
        async (t) => {
          const course = filesCourse(t, TREE);
          await course.run('push', { module: '02-next' });
          const before = course.state();
          course.write(name, 'x');
          const named = name.replace(/\/01-in\.md$/, '');
          await assert.rejects(
            () => course.run(command, options),
            (err) => {
              assert.equal(err.name, 'RefusalError');
              assert.ok(
                err.message.includes(`course/${named}: a backslash in`),
              );
              assert.match(err.message, /Rename it, then run again\.$/);
              return true;
            },
          );
          assert.deepEqual(course.canvas.requests(), []);
          assert.deepEqual(course.state(), before);
        },
      );
    }
  }
});

/** A `file_ref` typed on Windows is a path there, and so it is everywhere. */
describe('a file_ref typed with a backslash', () => {
  const wrapper = (ref, published = true) =>
    `---\ntitle: Word\ncanvas_type: file\nfile_ref: ${ref}\npublished: ${published}\n---\n`;
  const ITEM = '01-start/02-word.md';
  // Outside Windows the disk knows no folder under that name.
  const skip = process.platform !== 'win32';

  it('names the file that a / would name, for what is planned of it', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [ITEM]: wrapper('_files/course.docx'),
    });
    await course.run('push');
    course.write(ITEM, wrapper('_files\\course.docx'));
    const { gatherLocal } = require('../../lib/sync/gather');
    const local = gatherLocal({ courseDir: course.path('') });
    const item = local.modules[0].items.find(
      ({ itemPath }) => itemPath === ITEM,
    );
    assert.equal(item.binaryPath, '01-start/_files/course.docx');
    // The binary is in use: nothing calls it an orphan.
    const status = await course.run('status', {});
    assert.doesNotMatch(status, /Orphaned/);
    assert.ok(fs.existsSync(course.path('01-start/_files/course.docx')));
  });

  it('goes up as that file', { skip }, async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      [ITEM]: wrapper('_files\\course.docx'),
    });
    await course.run('push');
    assert.equal(process.exitCode, 0);
    const { canvas_id: id } = course.state().modules['01-start'].items[ITEM];
    assert.equal(course.canvas.file(id).folder, '01-start/_files');
  });
});
