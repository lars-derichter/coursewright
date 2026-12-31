const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What Canvas has and nothing here uses can be gone here, still be here, or be
 * what an earlier run did not get to delete. The report says which of them each
 * line is (the live checks of 26 and 27 December).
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

const PICTURE = '01-a/_files/a.png';
const TREE = {
  '01-a/01-one.md': page('One', '![x](_files/a.png)'),
  '01-a/02-two.md': page('Two'),
  [PICTURE]: 'a',
  '02-b/01-three.md': page('Three'),
};
const lineOf = (output, itemPath) =>
  output.split('\n').find((line) => line.startsWith(`  - ${itemPath}`)) ??
  output;
const TITLE = 'Orphaned on Canvas (nothing in course/ uses it any more)';

describe('an orphan on Canvas', () => {
  it('is said to be gone here when it is', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.remove('01-a/02-two.md');
    course.remove('02-b');
    course.write('01-a/01-one.md', page('One'));
    course.remove(PICTURE);
    await course.run('push');
    const output = await course.run('status');
    assert.ok(output.includes(`${TITLE}\n`), output);
    assert.match(
      lineOf(output, '01-a/02-two.md'),
      /: page "Two", at \S+ \(gone here\)$/,
    );
    assert.match(
      lineOf(output, '02-b/01-three.md'),
      /: page "Three", at \S+ \(gone here\)$/,
    );
    assert.match(
      lineOf(output, '02-b: '),
      /: module "B" \(1 item\), at \S+ \(gone here\)$/,
    );
    assert.match(
      lineOf(output, PICTURE),
      /: embedded file "a\.png", which nothing embeds any more, at \S+ \(gone here\)$/,
    );
  });

  it('is said to be here still when only the page lost it', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write('01-a/01-one.md', page('One'));
    await course.run('push');
    for (const command of ['status', 'push', 'sync']) {
      const output = await course.run(command);
      assert.match(
        lineOf(output, PICTURE),
        /: embedded file "a\.png", which nothing embeds any more, at \S+ \(the file here stays\)$/,
      );
      assert.doesNotMatch(output, /gone (?:here|locally)/);
    }
    const asked = await course.run('push', { pruneCanvas: true, dryRun: true });
    assert.match(
      asked,
      /- 01-a\/_files\/a\.png \("a\.png"\); the file here stays$/m,
    );
    await course.run('push', { pruneCanvas: true });
    assert.equal(String(course.read(PICTURE)), 'a');
  });

  it('is not said to be gone here in a folder the run skips', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.remove('01-a/02-two.md');
    course.write('01-a/03-sub/deep/02-two.md', page('Two'));
    const line = lineOf(await course.run('status'), '01-a/02-two.md');
    assert.match(line, /: page "Two", at .*is still here, in a folder/);
  });
});
