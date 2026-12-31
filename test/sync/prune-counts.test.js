const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What a prune says it deleted is what it deleted: not a file that was gone
 * already, and of a module that it left the pages and files in the course (S-79
 * of the engine review, and the live checks of 25 and 27 December).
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
const of = (title, type, field) =>
  `---\ntitle: ${title}\ncanvas_type: ${type}\n${field}\npublished: true\n---\n`;

/** The lines under a heading, up to the next blank one. */
const under = (output, heading) =>
  (output.split(`${heading}\n`)[1] ?? output).split('\n\n')[0].split('\n');
const headingOf = (options) => (options.dryRun ? 'Would apply' : 'Applied');

const PRUNES = [
  ['push', { pruneCanvas: true, dryRun: true }],
  ['push', { pruneCanvas: true }],
  ['sync', { pruneCanvas: true, dryRun: true }],
  ['sync', { pruneCanvas: true }],
];
const named = (command, { dryRun }) =>
  `${command}${dryRun ? ' --dry-run' : ''}`;

describe('a file that Canvas lost before the prune', () => {
  const A = '01-a/_files/a.png';
  const B = '01-a/_files/b.png';
  const unused = async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': page('One', '![x](_files/a.png) ![y](_files/b.png)'),
      [A]: 'a',
      [B]: 'b',
    });
    await course.run('push');
    course.write('01-a/01-one.md', page('One'));
    await course.run('push');
    course.canvas.dropFile(course.state().files[A].canvas_file_id);
    return course;
  };

  for (const [command, options] of PRUNES) {
    it(`is not counted as deleted (${named(command, options)})`, async (t) => {
      const course = await unused(t);
      const output = await course.run(command, options);
      assert.deepEqual(under(output, headingOf(options)), [
        '  Canvas: 1 file deleted',
        `    - ${B}`,
        '  Sync state: 1 row dropped',
        `    - ${A}: gone from Canvas already`,
      ]);
      assert.ok(
        output.includes(
          `  - ${A} ("a.png"); the file here stays; gone from Canvas already\n`,
        ),
        output,
      );
    });
  }

  it('is said to be gone already by a status', async (t) => {
    const course = await unused(t);
    const output = await course.run('status');
    assert.match(
      output,
      /_files\/a\.png: .*\(the file here stays; gone from Canvas already, so a prune only takes its entry out of the sync state\)$/m,
    );
    assert.match(output, /_files\/b\.png: .*\(the file here stays\)$/m);
  });
});

describe('a module that a prune deletes', () => {
  for (const [command, options] of PRUNES) {
    it(`says what stays in the course (${named(command, options)})`, async (t) => {
      const course = filesCourse(t, {
        '01-a/01-one.md': page('One'),
        '02-b/01-two.md': page('Two'),
        '02-b/02-doc.md': of('Doc', 'file', 'file_ref: _files/d.pdf'),
        '02-b/03-link.md': of(
          'Link',
          'external_url',
          'external_url: https://example.com/',
        ),
        '02-b/04-more/01-three.md': page('Three'),
        '02-b/_files/d.pdf': 'd',
      });
      await course.run('push');
      course.remove('02-b');
      const output = await course.run(command, options);
      const fates = [
        '    - 02-b/01-two.md: out of the module, and still in the course',
        '    - 02-b/02-doc.md: out of the module, and still in the course',
        '    - 02-b/03-link.md: gone with the module',
        '    - 02-b/04-more: gone with the module',
        '    - 02-b/04-more/01-three.md: out of the module, and still in the course',
      ];
      assert.ok(
        output.includes(`  - 02-b (the module)\n${fates.join('\n')}\n`),
        output,
      );
      assert.deepEqual(under(output, headingOf(options)), [
        '  Canvas: 1 module deleted',
        '    - 02-b: module deleted',
        ...fates,
        '    No later run names what is still in the course: delete it in Canvas if nobody wants it.',
      ]);
      if (options.dryRun) return;
      assert.ok(course.canvas.fileList().includes('02-b/_files/d.pdf'));
      assert.doesNotMatch(await course.run('status'), /02-b/);
    });
  }
});

describe('the sentence below a list of orphans', () => {
  const NO_UNDO = /Canvas has no undo/;
  const closing = (output) =>
    output.split('\n').find((line) => line.includes('Nothing was deleted'));

  it('says of files here nothing about Canvas', async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': page('One'),
      '01-a/02-two.md': page('Two'),
    });
    await course.run('push');
    const { items } = course.state().modules['01-a'];
    course.canvas.dropItem(items['01-a/02-two.md'].module_item_id);
    for (const [command, flag] of [
      ['pull', '--prune-local'],
      ['sync', '--prune-local'],
      ['push', 'npx coursewright sync --prune-local'],
      ['status', 'npx coursewright sync --prune-local'],
    ]) {
      const output = await course.run(command);
      assert.match(output, /Orphaned locally/, command);
      assert.equal(
        closing(output),
        `  Nothing was deleted. \`${flag}\` is what deletes these.`,
      );
      assert.doesNotMatch(output, NO_UNDO, command);
    }
  });

  it('names a flag that the command has, or the command that has it', async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': page('One'),
      '01-a/02-two.md': page('Two'),
    });
    await course.run('push');
    course.remove('01-a/02-two.md');
    for (const [command, flag, warns] of [
      ['pull', 'npx coursewright sync --prune-canvas', false],
      ['sync', '--prune-canvas', true],
      ['push', '--prune-canvas', true],
      ['status', 'npx coursewright sync --prune-canvas', true],
    ]) {
      const output = await course.run(command);
      assert.match(output, /Orphaned on Canvas/, command);
      assert.equal(
        closing(output),
        `  Nothing was deleted. \`${flag}\` is what deletes these.`,
      );
      assert.equal(NO_UNDO.test(output), warns, command);
    }
  });
});
