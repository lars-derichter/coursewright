const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What a run with a prune flag holds back is held back in its dry run as well,
 * and each line of what stays says why, whether a flag was given or not (S-70 of
 * the engine review, and the live check of 27 December).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body = 'Text.') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: true\n---\n`;

/** A report from its first section on, in the words of a preview. */
const reportOf = (output) =>
  output
    .slice(output.search(/^(?:Applied|Would apply)$/m))
    .replace(/^Applied/, 'Would apply');
const lineOf = (output, itemPath) =>
  output.split('\n').find((line) => line.startsWith(`  - ${itemPath}: `));

const drop = (course, itemPath) =>
  course.canvas.dropItem(
    course.state().modules[itemPath.split('/')[0]].items[itemPath]
      .module_item_id,
  );

const TREE = {
  '01-a/01-one.md': page('One'),
  '01-a/02-sub/01-two.md': page('Two'),
};

describe('a subfolder that a prune leaves for what no sync reads', () => {
  const HELD = {
    '01-a/02-sub/_draft.md': 'x',
    '01-a/02-sub/deep/notes.md': 'y',
  };
  async function held(t) {
    const course = filesCourse(t, { ...TREE, ...HELD });
    await course.run('push');
    drop(course, '01-a/02-sub');
    drop(course, '01-a/02-sub/01-two.md');
    return course;
  }

  it('is held back in the dry run as in the run', async (t) => {
    const course = await held(t);
    const flags = { pruneLocal: true };
    const dry = await course.run('pull', { ...flags, dryRun: true });
    assert.equal(process.exitCode, 1);
    assert.match(
      dry,
      /Locally: 1 item deleted\n {4}- 01-a\/02-sub\/01-two\.md/,
    );
    assert.doesNotMatch(dry, /1 subfolder/);
    assert.match(
      dry,
      /02-sub \(folder-not-empty\): .*02-sub\/_draft\.md, 01-a\/02-sub\/deep\//,
    );
    assert.match(
      lineOf(dry, '01-a/02-sub'),
      /\(left alone: it holds 01-a\/02-sub\/_draft\.md, 01-a\/02-sub\/deep\/, which no sync reads\)$/,
    );

    const done = await course.run('pull', flags);
    assert.equal(reportOf(done), reportOf(dry));
    assert.equal(course.read('01-a/02-sub/_draft.md'), 'x');
  });

  it('is not said to go with `--prune-local`', async (t) => {
    const course = await held(t);
    for (const command of ['status', 'push']) {
      const output = await course.run(command);
      assert.match(
        lineOf(output, '01-a/02-sub'),
        /`--prune-local` leaves the folder while it holds 01-a\/02-sub\/_draft\.md, 01-a\/02-sub\/deep\/\)$/,
      );
      assert.match(
        output,
        /`npx coursewright sync --prune-local` is what deletes these, but not one that a line gives a reason for/,
      );
    }
  });

  it('is said to stay while its pages are on Canvas', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    drop(course, '01-a/02-sub');
    const output = await course.run('push', { dryRun: true });
    assert.match(
      lineOf(output, '01-a/02-sub'),
      /\(only its text header is gone from Canvas, and `--prune-local` leaves the folder while it holds 01-a\/02-sub\/01-two\.md\)$/,
    );
    assert.match(output, / {2}Nothing was deleted; each line says why\./);
    assert.doesNotMatch(output, /is what deletes these/);
  });
});

describe('a folder that a prune leaves for what uses its files', () => {
  it('names each file, and gives the reason on every line', async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': page('One', '![x](../02-b/_files/shown.png)'),
      '01-a/02-held.md': wrapper('Held', '../02-b/_files/held.pdf'),
      '02-b/01-two.md': page('Two'),
      '02-b/_files/shown.png': 's',
      '02-b/_files/held.pdf': 'h',
    });
    await course.run('push');
    course.canvas.dropModule(course.state().modules['02-b'].canvas_module_id);
    const flags = { pruneLocal: true };
    for (const options of [{ ...flags, dryRun: true }, flags]) {
      const output = await course.run('sync', options);
      assert.match(
        output,
        /02-b \(shown-elsewhere\): 02-b holds 02-b\/_files\/held\.pdf, which 01-a\/02-held\.md names in `file_ref`, and 02-b\/_files\/shown\.png, which 01-a\/01-one\.md shows; /,
      );
      assert.match(
        lineOf(output, '02-b'),
        /\(left alone: 02-b\/_files\/held\.pdf and 02-b\/_files\/shown\.png are used outside it\)$/,
      );
      assert.match(
        lineOf(output, '02-b/01-two.md'),
        /\(left alone with its folder\)$/,
      );
    }
  });
});

describe('an item of a module that a prune leaves on Canvas', () => {
  it('has a reason on its own line', async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': page('One'),
      '02-b/01-two.md': page('Two'),
    });
    await course.run('push');
    const id = course.state().modules['02-b'].canvas_module_id;
    await fetch(
      `https://canvas.example.com/api/v1/courses/4242/modules/${id}/items`,
      {
        method: 'POST',
        body: JSON.stringify({
          module_item: { type: 'SubHeader', title: 'Theirs' },
        }),
      },
    );
    course.remove('02-b');
    const output = await course.run('push', { pruneCanvas: true });
    assert.match(lineOf(output, '02-b'), /; left alone: .*Theirs/);
    assert.match(
      lineOf(output, '02-b/01-two.md'),
      /; left alone with its module\)$/,
    );
  });
});

describe('a file with changes git has no copy of', () => {
  it('has that on its line when a prune leaves it', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    drop(course, '01-a/01-one.md');
    const output = await course.run('pull', {
      pruneLocal: true,
      gitDirty: {
        available: true,
        paths: new Set(['01-a/01-one.md']),
        files: new Set(['01-a/01-one.md']),
        reason: null,
      },
    });
    assert.match(
      lineOf(output, '01-a/01-one.md'),
      /\(left alone: it has uncommitted changes\)$/,
    );
  });
});
