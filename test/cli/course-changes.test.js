const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const log = require('../../cli/logger');
const {
  addCourseChangeListener,
  applyRenames,
} = require('../../cli/course-changes');
const { seedPrettierConfig } = require('../helpers/prettier-config');

/**
 * `applyRenames` is where every item and module command ends: the listeners
 * hear what was renamed, the links at a removed entry are warned about, and
 * the course is relinked, in that order. No Canvas code is loaded here. The
 * listener in these tests is a stand-in, which is the point of the registry:
 * the core works the same whoever listens, and when nobody does.
 */
describe('applyRenames and the course-change listeners', () => {
  let repoDir;
  let courseDir;
  let detach;
  const at = (...parts) => path.join(courseDir, ...parts);

  function write(rel, text) {
    const file = path.join(repoDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  }
  const read = (rel) => fs.readFileSync(path.join(repoDir, rel), 'utf8');

  /**
   * `02-gone.md` deleted and `03-kept.md` renumbered into its place, with a
   * page that links at both, as `delete-item` leaves the disk.
   */
  function deletedAndRenumbered() {
    write(
      'course/01-mod/01-links.md',
      '---\ntitle: Links\n---\n\n[gone](02-gone.md) and [kept](03-kept.md).\n',
    );
    write('course/01-mod/02-kept.md', '---\ntitle: Kept\n---\n\nKept.\n');
    return [
      {
        fromDir: at('01-mod'),
        deleted: '02-gone.md',
        renames: [{ from: '03-kept.md', to: '02-kept.md' }],
      },
    ];
  }

  beforeEach(() => {
    repoDir = seedPrettierConfig(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cw-course-changes-')),
    );
    courseDir = path.join(repoDir, 'course');
    detach = null;
    mock.method(log, 'info', () => {});
  });

  afterEach(() => {
    if (detach) detach();
    mock.restoreAll();
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  it('relinks the course when nobody listens', async () => {
    const batches = deletedAndRenumbered();

    const result = await applyRenames(batches, { courseDir });

    assert.equal(result.moved, 0);
    assert.deepEqual(result.relinked, ['course/01-mod/01-links.md']);
    assert.match(read('course/01-mod/01-links.md'), /\[kept\]\(02-kept\.md\)/);
  });

  it('hands a listener the batches, the tag and what it does not read itself', async () => {
    const batches = deletedAndRenumbered();
    const heard = [];
    detach = addCourseChangeListener({
      renamed: (change) => {
        heard.push(change);
        return 3;
      },
    });

    const result = await applyRenames(batches, {
      courseDir,
      tag: 'delete-item',
      file: '/somewhere/.canvas-sync.json',
    });

    assert.equal(heard.length, 1);
    assert.equal(heard[0].batches, batches);
    assert.equal(heard[0].courseDir, courseDir);
    assert.equal(heard[0].tag, 'delete-item');
    assert.equal(heard[0].file, '/somewhere/.canvas-sync.json');
    assert.equal(result.moved, 3, 'what the listeners moved is reported');
  });

  it('keeps `removed` and `mergedInto` to itself', async () => {
    // They say which links to warn about, which is the core's work. A listener
    // learns what was deleted from the batch's `deleted`.
    const batches = deletedAndRenumbered();
    let heard;
    detach = addCourseChangeListener({ renamed: (change) => (heard = change) });
    mock.method(log, 'warn', () => {});

    await applyRenames(batches, {
      courseDir,
      removed: at('01-mod', '02-gone.md'),
      mergedInto: at('01-mod', '01-links.md'),
    });

    assert.equal('removed' in heard, false);
    assert.equal('mergedInto' in heard, false);
  });

  it('stops hearing once detached, and skips a listener with no `renamed`', async () => {
    const batches = deletedAndRenumbered();
    let calls = 0;
    const stop = addCourseChangeListener({ renamed: () => (calls += 1) });
    const stopOther = addCourseChangeListener({});
    await applyRenames(batches, { courseDir });
    stop();
    stop();
    await applyRenames(batches, { courseDir });
    stopOther();
    assert.equal(calls, 1);
  });

  it('tells the listeners before it warns about links or relinks', async () => {
    // A listener keeps a record by path (the sync state's does), and the files
    // have already moved. The link walk and the relink open every markdown
    // file in the course, so a run can end in either; the record has to be
    // right before that, or it names the deleted entry's Canvas object at the
    // path the survivor now has.
    const batches = deletedAndRenumbered();
    const order = [];
    detach = addCourseChangeListener({
      renamed: () => {
        order.push(
          /\(03-kept\.md\)/.test(read('course/01-mod/01-links.md'))
            ? 'listener, links not yet rewritten'
            : 'listener, after the relink',
        );
      },
    });
    mock.method(log, 'warn', (line) => order.push(line));

    await applyRenames(batches, {
      courseDir,
      tag: 'delete-item',
      removed: at('01-mod', '02-gone.md'),
    });

    assert.deepEqual(order, [
      'listener, links not yet rewritten',
      '[delete-item] course/01-mod/01-links.md: 1 link to 01-mod/02-gone.md, which was deleted',
    ]);
    assert.match(read('course/01-mod/01-links.md'), /\[gone\]\(02-gone\.md\)/);
    assert.match(read('course/01-mod/01-links.md'), /\[kept\]\(02-kept\.md\)/);
  });

  it('has told the listeners by the time the link walk fails', async () => {
    // `exports/toc.md` as a folder is a TOC the walk cannot read.
    const batches = deletedAndRenumbered();
    fs.mkdirSync(path.join(repoDir, 'exports', 'toc.md'), { recursive: true });
    let told = false;
    detach = addCourseChangeListener({ renamed: () => (told = true) });

    await assert.rejects(
      applyRenames(batches, {
        courseDir,
        removed: at('01-mod', '02-gone.md'),
      }),
    );

    assert.equal(told, true);
  });

  it('names where the content went when the removed entry was merged', async () => {
    const batches = deletedAndRenumbered();
    const warned = mock.method(log, 'warn', () => {});

    await applyRenames(batches, {
      courseDir,
      tag: 'merge-items',
      removed: at('01-mod', '02-gone.md'),
      mergedInto: at('01-mod', '03-kept.md'),
    });

    assert.deepEqual(
      warned.mock.calls.map((call) => call.arguments[0]),
      [
        '[merge-items] course/01-mod/01-links.md: 1 link to 01-mod/02-gone.md, whose content now lives in 01-mod/02-kept.md',
      ],
    );
  });

  it('warns about nothing when the command removed nothing', async () => {
    const batches = deletedAndRenumbered();
    const warned = mock.method(log, 'warn', () => {});
    await applyRenames(batches, { courseDir });
    assert.equal(warned.mock.callCount(), 0);
  });

  it('stops before the links when a listener refuses', async () => {
    const batches = deletedAndRenumbered();
    const before = read('course/01-mod/01-links.md');
    detach = addCourseChangeListener({
      renamed: () => {
        throw new Error('the record could not be loaded');
      },
    });
    const warned = mock.method(log, 'warn', () => {});

    await assert.rejects(
      applyRenames(batches, {
        courseDir,
        removed: at('01-mod', '02-gone.md'),
      }),
      /the record could not be loaded/,
    );

    assert.equal(warned.mock.callCount(), 0);
    assert.equal(read('course/01-mod/01-links.md'), before);
  });
});
