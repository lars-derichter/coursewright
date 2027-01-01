const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { lockLines } = require('../helpers/lock-lines');

/**
 * Whose lock a line of the report is about: an unpublished file item of the
 * course is named, as far as the sync state knew it, and a file that a run opens
 * is named with the item that opened it (the live checks of 26 and 27 December).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const wrapper = (title, name, published) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${name}\n` +
  `published: ${published}\n---\n`;
const moduleFile = (published) =>
  `{ "label": "A", "position": 1, "customProps": { "published": ${published} } }\n`;

const CLOSER = '01-a/01-closer.md';
const ITEM = '01-a/02-item.md';
const FILE = '01-a/_files/key.docx';
const PRUNE = { pruneCanvas: true };
const DRY = { dryRun: true };

/** A file that the closer keeps from students, with a page that shows it. */
async function closed(t, { published = true, more = {} } = {}) {
  const course = filesCourse(t, {
    '01-a/_category_.json': moduleFile(published),
    [CLOSER]: wrapper('Closer', 'key.docx', false),
    [ITEM]: wrapper('Item', 'own.docx', true),
    '01-a/03-page.md': page('Page', '[key](_files/key.docx)'),
    [FILE]: 'key',
    '01-a/_files/own.docx': 'own',
    ...more,
  });
  await course.run('push');
  return course;
}
const isOpen = (course) =>
  course.canvas.file(course.state().files[FILE].canvas_file_id).published;

/** What stands under the heading that starts with these words, or null. */
function under(output, heading) {
  const lines = output.split('\n');
  const at = lines.findIndex((line) => line.startsWith(heading));
  if (at < 0) return null;
  const end = lines.findIndex((line, index) => index > at && line === '');
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
}

describe('a locked file that a published file item opens', () => {
  const WOULD = 'Would be opened on Canvas for a published file item here';
  const DID = 'Opened on Canvas for a published file item here';

  it('is named with the item when the author publishes it', async (t) => {
    const course = await closed(t);
    course.write(CLOSER, wrapper('Closer', 'key.docx', true));
    const line = new RegExp(
      '^ {2}- 01-a/_files/key\\.docx \\(Canvas file \\d+\\), on ' +
        '01-a/03-page\\.md; 01-a/01-closer\\.md opens it\\n',
    );
    for (const [command, options] of [
      ['status', {}],
      ['push', DRY],
      ['sync', DRY],
    ]) {
      const output = await course.run(command, options);
      assert.match(under(output, WOULD) ?? output, line, command);
    }
    const output = await course.run('push');
    assert.match(under(output, DID) ?? output, line);
    assert.equal(isOpen(course), true);
    assert.equal(under(await course.run('push'), DID), null);
  });

  it('is named when it comes to it as the closer goes', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = await closed(t);
      course.remove(CLOSER);
      course.write(ITEM, wrapper('Item', 'key.docx', true));
      const line =
        /key\.docx \(Canvas file \d+\), on .*; 01-a\/02-item\.md opens it$/m;
      const dry = await course.run(command, { ...PRUNE, ...DRY });
      assert.match(under(dry, WOULD) ?? dry, line, command);
      const output = await course.run(command, PRUNE);
      assert.match(under(output, DID) ?? output, line, command);
      assert.equal(isOpen(course), true);
      mock.restoreAll();
    }
  });

  for (const bytes of ['key', 'other bytes']) {
    it(`is named by the run after one that died with it: ${bytes}`, async (t) => {
      const other = '02-b/01-other.md';
      const course = filesCourse(t, {
        '01-a/_category_.json': moduleFile(true),
        '02-b/_category_.json': moduleFile(true),
        '01-a/03-page.md': page('Page', 'Text.'),
        '02-b/02-page.md': page('Other page', 'Text.'),
        [other]: wrapper('Other', 'key.docx', false).replace(
          '_files',
          '../01-a/_files',
        ),
        [FILE]: 'key',
      });
      await course.run('push');
      course.remove(other);
      course.write(ITEM, wrapper('Item', 'key.docx', true));
      // Its file is on its row, and it has no place in the module yet.
      await course.die('push', 1, PRUNE, { lost: true });
      course.write(FILE, bytes);
      const lines = [
        under(await course.run('push', { ...PRUNE, ...DRY }), WOULD),
        under(await course.run('push', PRUNE), DID),
      ];
      assert.equal(process.exitCode, 0);
      for (const line of lines) {
        assert.match(
          line ?? '(no section)',
          /^ {2}- 01-a\/_files\/key\.docx \(Canvas file \d+\); 01-a\/02-item\.md opens it\n/,
        );
      }
    });
  }

  it('is not one that was open, or that is new', async (t) => {
    const course = await closed(t);
    course.write('01-a/04-new.md', wrapper('New', 'new.docx', true));
    course.write('01-a/_files/new.docx', 'new');
    course.write('01-a/_files/own.docx', 'own, edited');
    for (const options of [DRY, {}]) {
      const output = await course.run('push', options);
      assert.doesNotMatch(output, /pened on Canvas/);
    }
  });
});

describe('the unpublished file item that had a file locked', () => {
  const HAD = /01-a\/01-closer\.md had it locked/;
  const HAS = /01-a\/01-closer\.md has it locked/;

  it('is named when the run opens the file', async (t) => {
    const course = await closed(t);
    course.remove(CLOSER);
    const dry = await course.run('push', { ...PRUNE, ...DRY });
    assert.match(under(dry, 'Would unlock on Canvas'), HAS);
    const output = await course.run('push', PRUNE);
    assert.match(under(output, 'Unlocked on Canvas'), HAD);
    assert.equal(isOpen(course), true);
  });

  it('is named with each other one that had', async (t) => {
    const second = '01-a/04-second.md';
    const course = await closed(t, {
      more: { [second]: wrapper('Second', 'key.docx', false) },
    });
    course.remove(CLOSER);
    course.remove(second);
    const output = await course.run('push', PRUNE);
    assert.match(
      output,
      /key\.docx; 01-a\/01-closer\.md and 01-a\/04-second\.md had it locked$/m,
    );
  });

  it('is named when only a hidden page shows the file', async (t) => {
    const course = await closed(t, { published: false });
    course.remove(CLOSER);
    const dry = await course.run('push', { ...PRUNE, ...DRY });
    assert.match(under(dry, 'Locked on Canvas, and would be left'), HAS);
    const output = await course.run('push', PRUNE);
    assert.match(under(output, 'Locked on Canvas, and left locked'), HAD);
    assert.equal(isOpen(course), false);
  });

  it('is named in a pull, which opens nothing', async (t) => {
    const course = await closed(t);
    const { items } = course.state().modules['01-a'];
    course.canvas.dropItem(items[CLOSER].module_item_id);
    const output = await course.run('pull', { pruneLocal: true });
    assert.match(under(output, 'Locked on Canvas, and left locked'), HAD);
    assert.equal(isOpen(course), false);
  });

  it('is named when it leaves after the other item came, and so is the lock', async (t) => {
    const course = await closed(t);
    course.remove(CLOSER);
    course.write(ITEM, wrapper('Item', 'key.docx', true));
    await course.run('push');
    const dry = await course.run('push', { ...PRUNE, ...DRY });
    assert.match(under(dry, 'Locked on Canvas, and would be left'), HAS);
    const output = await course.run('push', PRUNE);
    assert.match(under(output, 'Locked on Canvas, and left locked'), HAD);
    assert.match(
      output,
      /Unlinked 01-a\/01-closer\.md: the file stays in Canvas, still placed in "A", and is still locked there\.$/m,
    );
    assert.equal(isOpen(course), false);
  });

  it('is off the file that opens, when new contents went over it as well', async (t) => {
    // The contents give the file another id on Canvas, and the lock on it is
    // the closer's still: the item that is on the file now says it is open.
    const course = await closed(t);
    course.remove(CLOSER);
    course.write(ITEM, wrapper('Item', 'key.docx', true));
    course.write(FILE, 'key, edited');
    const opens =
      /key\.docx \(Canvas file \d+\), on 01-a\/03-page\.md; 01-a\/02-item\.md opens it$/m;
    for (const [options, heading] of [
      [DRY, 'Would be opened on Canvas for a published file item here'],
      [{}, 'Opened on Canvas for a published file item here'],
    ]) {
      const output = await course.run('push', { ...PRUNE, ...options });
      assert.match(under(output, heading) ?? output, opens);
      assert.doesNotMatch(output, /eft locked|somebody may have locked/);
    }
    assert.equal(isOpen(course), true);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('hangs on no contents of a file that the run deletes first', async (t) => {
    const course = filesCourse(t, {
      '01-a/_category_.json': moduleFile(true),
      '01-a/03-page.md': page('Page', '[own](_files/own.docx)'),
      [CLOSER]: wrapper('Closer', 'key.docx', false),
      [ITEM]: wrapper('Item', 'key.docx', false),
      [FILE]: 'key',
      '01-a/_files/own.docx': 'own',
      '01-a/_files/new.docx': 'new',
    });
    await course.run('push');
    // It leaves the file and comes back, while the other item goes and takes
    // the file along.
    course.write(ITEM, wrapper('Item', 'own.docx', true));
    await course.run('push', PRUNE);
    course.write(CLOSER, wrapper('Closer', 'new.docx', false));
    course.write(ITEM, wrapper('Item', 'key.docx', true));
    const previews = [
      await course.run('push', { ...PRUNE, ...DRY }),
      await course.run('status'),
    ];
    const out = await course.run('push', PRUNE);
    assert.equal(process.exitCode, 0);
    // The file on Canvas now is a new one, of a published item: nobody's lock
    // is on it, so it is open and no line is about it.
    const { canvas_id: id } = course.state().modules['01-a'].items[ITEM];
    assert.equal(course.canvas.file(id).published, true);
    assert.deepEqual(lockLines(out), []);
    for (const preview of previews) {
      assert.doesNotMatch(preview, /if that file has/);
      assert.deepEqual(lockLines(preview), []);
    }
  });
});

describe('the line of a file item that is unlinked', () => {
  it('says that its file is open when the run opened it', async (t) => {
    const course = filesCourse(t, {
      '01-a/_category_.json': moduleFile(true),
      [CLOSER]: wrapper('Closer', 'key.docx', false),
      [ITEM]: wrapper('Item', 'key.docx', true),
      [FILE]: 'key',
    });
    await course.run('push');
    course.remove(CLOSER);
    assert.match(
      await course.run('push', PRUNE),
      /Unlinked 01-a\/01-closer\.md: the file stays in Canvas, still placed in "A"\. 01-a\/02-item\.md is on that file and says `published: true`, so students can open it\.$/m,
    );
  });

  it('says nothing of a lock where there is none', async (t) => {
    const course = filesCourse(t, {
      '01-a/_category_.json': moduleFile(true),
      [CLOSER]: wrapper('Closer', 'key.docx', true),
      [ITEM]: wrapper('Item', 'key.docx', true),
      [FILE]: 'key',
    });
    await course.run('push');
    course.remove(CLOSER);
    assert.match(
      await course.run('push', PRUNE),
      /Unlinked 01-a\/01-closer\.md: the file stays in Canvas, still placed in "A"\.$/m,
    );
  });

  // The other item on the file is what keeps it on Canvas, and it can leave the
  // file in the same run: for another binary, or unlinked as well.
  for (const published of [true, false]) {
    it(`says that no module has the file once the other item left it too: published ${published}`, async (t) => {
      const course = filesCourse(t, {
        '01-a/_category_.json': moduleFile(true),
        [CLOSER]: wrapper('Closer', 'key.docx', published),
        [ITEM]: wrapper('Item', 'key.docx', published),
        [FILE]: 'key',
        '01-a/_files/own.docx': 'own',
      });
      await course.run('push');
      const { canvas_id: id } = course.state().modules['01-a'].items[ITEM];
      course.remove(CLOSER);
      course.write(ITEM, wrapper('Item', 'own.docx', published));
      const out = await course.run('push', PRUNE);
      assert.equal(process.exitCode, 0);
      // It is on Canvas, and on no module item.
      assert.ok(course.canvas.file(id));
      const items = course.canvas.items(
        course.state().modules['01-a'].canvas_module_id,
      );
      assert.ok(items.every((item) => item.content_id !== id));
      // The announcement before the run says "still placed", which it is then.
      assert.doesNotMatch(out, /Unlinked [^\n]*still placed in/);
      assert.match(
        out,
        new RegExp(
          'Unlinked 01-a/01-closer\\.md: the file stays in Canvas, in no ' +
            'module now: this run took it out of "A" as well' +
            (published ? '\\.$' : ', and is still locked there\\.$'),
          'm',
        ),
      );
    });
  }
});
