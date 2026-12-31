const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../../helpers/files-course');
const { buildReport } = require('../../../cli/canvas/report');

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });
const page = (title, body = 'Text.', published = true) =>
  `---\ntitle: ${title}\npublished: ${published}\n---\n\n${body}\n`;

const TREE = {
  '01-start/_category_.json': category('Start', 1),
  '01-start/01-one.md': page('One'),
  '01-start/02-two.md': page('Two'),
  '01-start/03-three.md': page('Three'),
  '02-next/_category_.json': category('Next', 2),
  '02-next/01-four.md': page('Four'),
  '02-next/02-five.md': page('Five'),
};

/** What stands under a title of the report, up to the next one. */
function under(title, output) {
  const lines = output.split('\n');
  const start = lines.indexOf(title);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith('  '));
  return end < 0 ? rest : rest.slice(0, end);
}

const rowOf = (course, itemPath) =>
  course.state().modules[itemPath.split('/')[0]].items[itemPath];

/** The author's work of a morning, one change of each kind. */
function fiveChanges(course) {
  course.write('01-start/01-one.md', page('One', 'Other text.'));
  course.write('01-start/02-two.md', page('Two', 'Text.', false));
  course.write('01-start/04-new.md', page('New'));
  course.move('02-next/02-five.md', '01-start/05-five.md');
  course.remove('02-next/01-four.md');
}

describe('the names under a count', () => {
  for (const command of ['push', 'sync']) {
    it(`are the same in a dry run, a status and a ${command}`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      fiveChanges(course);
      const wanted = [
        '    - 01-start/01-one.md: updated',
        '    - 01-start/02-two.md: unpublished',
        '    - 01-start/04-new.md: created',
        '    - 01-start/05-five.md: moved from 02-next',
      ];
      const names = (lines) => lines.filter((line) => /^ {4}/.test(line));
      const dry = under(
        'Would apply',
        await course.run(command, { dryRun: true }),
      );
      const status = await course.run('status');
      const done = under('Applied', await course.run(command));
      assert.equal(process.exitCode, 0);
      for (const lines of [dry, done]) {
        assert.deepEqual(names(lines).slice(0, 4), wanted, lines.join('\n'));
      }
      assert.deepEqual(done, dry);
      assert.ok(status.includes(wanted.join('\n')), status);
    });
  }

  it('are of the files here in a pull', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.canvas.editPage(rowOf(course, '01-start/02-two.md').page_url, {
      body: '<p>By a colleague.</p>',
    });
    const wanted = ['  Locally: 1 item updated', '    - 01-start/02-two.md'];
    const dry = await course.run('pull', { dryRun: true });
    assert.deepEqual(under('Would apply', dry), wanted, dry);
    const done = await course.run('pull');
    assert.deepEqual(under('Applied', done), wanted, done);
  });

  it('say of a file that a run renames what it is called on either side of it', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const first = rowOf(course, '01-start/01-one.md');
    course.canvas.moveItem(first.module_item_id, 4);
    const dry = under(
      'Would apply',
      await course.run('pull', { dryRun: true }),
    );
    assert.ok(
      dry.includes('    - 01-start/01-one.md: renamed to 01-start/03-one.md'),
      dry.join('\n'),
    );
    const done = under('Applied', await course.run('pull'));
    assert.ok(
      done.includes(
        '    - 01-start/03-one.md: renamed from 01-start/01-one.md',
      ),
      done.join('\n'),
    );
  });

  it('name the items of a module that a prune deletes whole', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.remove('02-next');
    const flags = { pruneCanvas: true };
    const wanted = [
      '    - 02-next: module deleted',
      '    - 02-next/01-four.md: out of the module, and still in the course',
      '    - 02-next/02-five.md: out of the module, and still in the course',
    ];
    const dry = await course.run('push', { ...flags, dryRun: true });
    assert.deepEqual(under('Would apply', dry).slice(1, 4), wanted, dry);
    assert.ok(
      dry.includes(
        '  - 02-next (the module)\n' + `${wanted.slice(1).join('\n')}\n`,
      ),
      dry,
    );
    const done = await course.run('push', flags);
    assert.deepEqual(under('Applied', done).slice(1, 4), wanted, done);
  });

  it('name the files of a folder that a prune deletes whole', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const { canvas_module_id: id } = course.state().modules['02-next'];
    course.canvas.dropModule(id);
    const dry = await course.run('pull', { pruneLocal: true, dryRun: true });
    assert.ok(
      dry.includes(
        '  - 02-next/ (the whole folder)\n' +
          '    - 02-next/01-four.md\n    - 02-next/02-five.md\n',
      ),
      dry,
    );
  });
});

describe('the list of names', () => {
  const nothing = {
    orphans: { canvas: [], local: [] },
    pending: { renames: [], outside: [] },
  };
  const updates = (count) =>
    Array.from({ length: count }, (_, n) => ({
      type: 'update-canvas-item',
      folder: '01-a',
      itemPath: `01-a/${String(n + 1).padStart(2, '0')}-x.md`,
    }));
  const report = (actions, options) =>
    buildReport({ ...nothing, actions }, options).slice(2);

  it('stops at twenty, and says how to have the rest', () => {
    const lines = report(updates(23));
    assert.equal(lines[0], '  Canvas: 23 items updated');
    assert.equal(lines.length, 22);
    assert.equal(lines[20], '    - 01-a/20-x.md');
    assert.equal(lines[21], '    and 3 more; `--verbose` lists them all');
  });

  it('has them all with `--verbose`, and with twenty', () => {
    assert.equal(report(updates(23), { verbose: true }).length, 24);
    assert.equal(report(updates(20)).length, 21);
  });

  it('counts for each side apart', () => {
    const here = updates(21).map((action) => ({
      ...action,
      type: 'update-local-item',
    }));
    const lines = report([...updates(21), ...here]);
    assert.equal(lines.filter((line) => /and 1 more/.test(line)).length, 2);
  });

  it('has one line for what several actions do to one item', () => {
    const about = { folder: '01-a', itemPath: '01-a/01-x.md' };
    assert.deepEqual(
      report([
        { type: 'update-canvas-item', ...about },
        { type: 'move-canvas-item', ...about, fromFolder: '02-b' },
        { type: 'publish-canvas-item', ...about, published: true },
      ]),
      [
        '  Canvas: 1 item updated, 1 item moved, 1 item published',
        '    - 01-a/01-x.md: updated, moved from 02-b and published',
      ],
    );
  });

  it('is in the order of the course', () => {
    const lines = report([
      { type: 'create-canvas-item', folder: '02-b', itemPath: '02-b/01-y.md' },
      { type: 'update-canvas-module', folder: '01-a' },
      { type: 'update-canvas-item', folder: '01-a', itemPath: '01-a/10-x.md' },
      { type: 'update-canvas-item', folder: '01-a', itemPath: '01-a/02-x.md' },
    ]);
    assert.deepEqual(lines.slice(1), [
      '    - 01-a: module updated',
      '    - 01-a/02-x.md: updated',
      '    - 01-a/10-x.md: updated',
      '    - 02-b/01-y.md: created',
    ]);
  });
});
