const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { buildReport, printErrors } = require('../../cli/canvas/report');
const { filesCourse } = require('../helpers/files-course');

/**
 * The names the report of a run gives the files of a module that the run
 * renumbered. An entry the executor skipped had the new one and every other the
 * old, which was on no file any more when the author read it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body = 'x', key = 'published: true\n') =>
  `---\ntitle: ${title}\n${key}---\n\n${body}\n`;
const FOLDER = JSON.stringify({ customProps: { published: true } });

/**
 * A module in step whose last item Canvas then put first, so that the next run
 * gives every file in it another number.
 */
async function reordered(t, extra = {}) {
  const course = filesCourse(t, {
    '01-intro/_category_.json': FOLDER,
    '01-intro/01-start.md': page('Start'),
    '01-intro/02-part/_category_.json': FOLDER,
    '01-intro/02-part/01-page.md': page('Page'),
    '01-intro/03-more.md': page('More'),
    ...extra,
  });
  await course.run('push');
  const { items } = course.state().modules['01-intro'];
  const idOf = (itemPath) => items[itemPath].module_item_id;
  course.canvas.moveItem(idOf('01-intro/03-more.md'), 1);
  return { course, idOf };
}

describe('the paths in the report of a run that renumbered a module', () => {
  it('are the new ones with the old beside them, for an orphan', async (t) => {
    const { course, idOf } = await reordered(t);
    course.canvas.dropItem(idOf('01-intro/02-part/01-page.md'));
    const output = await course.run('sync');

    assert.equal(course.has('01-intro/03-part/04-page.md'), true);
    assert.match(
      output,
      /Orphaned locally.*\n {2}- 01-intro\/03-part\/04-page\.md \(was 01-intro\/02-part\/01-page\.md\): page "Page"/,
    );
  });

  it('are the same for what the planner skipped', async (t) => {
    const { course } = await reordered(t);
    const { page_url: url } =
      course.state().modules['01-intro'].items['01-intro/01-start.md'];
    course.canvas.page(url).body = '<p>theirs</p>';
    course.canvas.page(url).updated_at = '2030-01-01T00:00:00Z';
    const output = await course.run('sync', {
      gitDirty: {
        available: true,
        paths: new Set(['01-intro/01-start.md']),
        files: new Set(['01-intro/01-start.md']),
        reason: null,
      },
    });

    assert.equal(course.has('01-intro/02-start.md'), true);
    assert.match(
      output,
      /Skipped\n {2}- 01-intro\/02-start\.md \(was 01-intro\/01-start\.md\) \(git-dirty\)/,
    );
  });

  it('are the same for what the executor skipped, before the renumber', async (t) => {
    const { course } = await reordered(t);
    const { page_url: url } =
      course.state().modules['01-intro'].items['01-intro/01-start.md'];
    course.canvas.page(url).body = '<p>theirs</p>';
    course.canvas.page(url).updated_at = '2030-01-01T00:00:00Z';
    // Saved in an editor while the run was reading Canvas.
    const file = course.path('01-intro/01-start.md');
    const live = global.fetch;
    global.fetch = async (...args) => {
      fs.writeFileSync(file, page('Start', 'mine'));
      return live(...args);
    };
    const output = await course.run('pull');
    global.fetch = live;

    assert.equal(course.has('01-intro/02-start.md'), true);
    assert.match(
      output,
      /\n {2}- 01-intro\/02-start\.md \(was 01-intro\/01-start\.md\) \(changed-since-read\)/,
    );
  });

  it('are the old ones in a preview, which renames nothing', async (t) => {
    const { course, idOf } = await reordered(t);
    course.canvas.dropItem(idOf('01-intro/02-part/01-page.md'));
    const output = await course.run('status');
    assert.match(output, /\n {2}- 01-intro\/02-part\/01-page\.md: page "Page"/);
    assert.doesNotMatch(output, /\(was /);
  });

  // A subfolder and a file in it that change places with their neighbours, one
  // level after the other, as `reorderLocalModule` lands them.
  const renames = [
    [
      { from: '01-a/01-x', to: '01-a/02-x' },
      { from: '01-a/02-y.md', to: '01-a/01-y.md' },
    ],
    [
      { from: '01-a/02-x/01-one.md', to: '01-a/02-x/02-one.md' },
      { from: '01-a/02-x/02-two.md', to: '01-a/02-x/01-two.md' },
    ],
  ];
  const MOVED = '01-a/02-x/02-one.md (was 01-a/01-x/01-one.md)';
  const empty = {
    actions: [],
    orphans: { canvas: [], local: [] },
    pending: { renames: [] },
  };

  it('follow a rename in a renamed folder, for what a delete left', () => {
    const lines = buildReport(
      {
        ...empty,
        orphans: {
          canvas: [],
          local: [
            {
              kind: 'item',
              itemPath: '01-a/01-x/01-one.md',
              canvasType: 'page',
              title: 'One',
              pruned: true,
            },
          ],
        },
      },
      {
        applied: [],
        renames,
        pruneLocal: true,
        kept: [
          {
            itemPath: '01-a/01-x/01-one.md',
            why: 'its file was gone already',
            gone: true,
          },
        ],
      },
    );
    assert.ok(lines.includes(`  - ${MOVED}: page "One"`), lines.join('\n'));
  });

  it('give a file the run made the one name it ever had', () => {
    const lines = buildReport(empty, {
      applied: [
        {
          type: 'create-local-item',
          itemPath: '01-a/01-x/01-one.md',
          targetPath: '01-a/02-x/02-one.md',
        },
      ],
      renames,
      verbose: true,
    });
    assert.ok(lines.includes('    + 01-a/02-x/02-one.md'), lines.join('\n'));
  });

  it('are the same in the list of errors', () => {
    const said = mock.method(console, 'error', () => {});
    printErrors(
      [
        {
          action: { type: 'x', itemPath: '01-a/01-x/01-one.md' },
          error: 'refused',
        },
      ],
      { tag: 'sync', renames },
    );
    const text = said.mock.calls.map((call) => call.arguments.join(' '));
    assert.ok(text.includes(`  - ${MOVED}: refused`), text.join('\n'));
  });
});

describe('a file a prune was to delete and somebody had deleted already', () => {
  it('has a heading whose advice works', async (t) => {
    const course = filesCourse(t, {
      '01-intro/_category_.json': FOLDER,
      '01-intro/01-start.md': page('Start'),
      '01-intro/02-more.md': page('More'),
    });
    await course.run('push');
    const { items } = course.state().modules['01-intro'];
    course.canvas.dropItem(items['01-intro/02-more.md'].module_item_id);

    const live = global.fetch;
    global.fetch = async (...args) => {
      if (course.has('01-intro/02-more.md')) {
        course.remove('01-intro/02-more.md');
      }
      return live(...args);
    };
    const output = await course.run('sync', { pruneLocal: true });
    global.fetch = live;
    assert.match(
      output,
      /\nGone on both sides .*\n {2}- 01-intro\/02-more\.md: page "More"\n/,
    );
    assert.doesNotMatch(output, /Orphaned locally|failed/);
    assert.equal(process.exitCode, 0);

    course.write('01-intro/02-more.md', page('More'));
    await course.run('push');
    const { canvas_module_id: id } = course.state().modules['01-intro'];
    assert.deepEqual(course.canvas.titles(id), ['Start', 'More']);
  });
});
