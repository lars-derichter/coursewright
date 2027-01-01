const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const log = require('../../cli/logger');
const { filesCourse } = require('../helpers/files-course');

/**
 * An item that a run refuses, for a file outside `course/` or for a binary it
 * cannot read. A preview counted it with what it would do, and a run then did
 * nothing for it and exited 1.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  log.configure();
  process.exitCode = 0;
});

const page = (title, body = title) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const fileItem = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: true\n---\n`;

const OUT = '01-week/01-one.md';
const TREE = {
  [OUT]: page('One'),
  '01-week/02-two.md': page('Two'),
  '01-week/_files/course.docx': 'course',
};

async function pushed(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  fs.writeFileSync(course.path('../outside.docx'), 'outside');
  return course;
}

/** What came under the heading of the errors, a run's or a preview's. */
const errorsOf = (output) => {
  const [, after = ''] = output.split(/^\[\w+\] \d+ errors?.*:$/m);
  return after.split('\n').filter((line) => line.startsWith('  - '));
};
const PREVIEWS = [
  ['status', {}, 'sync'],
  ['push', { dryRun: true }, 'push'],
  ['sync', { dryRun: true }, 'sync'],
];

/** Every preview names the errors the push then has, and counts none of them. */
async function previewsAndRun(course, { counted = [] } = {}) {
  const said = [];
  for (const [command, options, metBy] of PREVIEWS) {
    process.exitCode = 0;
    const output = await course.run(command, options);
    assert.equal(process.exitCode, 1, command);
    assert.ok(
      output.includes(`[${command}] 1 error that a ${metBy} would meet:`),
      output,
    );
    const named = output
      .split('\n')
      .filter((line) => line.startsWith('    - '))
      .map((line) => line.slice(6));
    assert.deepEqual(named, counted, command);
    if (counted.length === 0) {
      assert.match(output, /Nothing would be applied\. See the errors below\./);
      assert.doesNotMatch(output, /agree\.|already in sync|already holds/);
    }
    assert.deepEqual(course.canvas.writes(), [], command);
    said.push(errorsOf(output));
  }
  process.exitCode = 0;
  const run = await course.run('push');
  assert.equal(process.exitCode, 1);
  for (const errors of said) assert.deepEqual(errors, errorsOf(run));
  return said[0];
}

describe('an item that a run refuses', () => {
  it('is no update in a preview, for a file outside `course/`', async (t) => {
    const course = await pushed(t);
    course.write(OUT, page('One', '[Outside](../../outside.docx)'));
    const [line] = await previewsAndRun(course);
    assert.match(
      line,
      /^ {2}- 01-week\/01-one\.md: The file \.\.\/\.\.\/outside\.docx resolves outside course\/.* Nothing is pushed for this item\.$/,
    );
  });

  it('has the address as the page has it, in every form', async (t) => {
    const course = await pushed(t);
    for (const [body, typed] of [
      ['![Out](../../out%20side.png)', '../../out%20side.png'],
      ['![Out][o]\n\n[o]: ../../o.png', '../../o.png'],
      ['<img src="./../../o.png">', './../../o.png'],
      [
        '<picture><source srcset="../../o.png"><img src="https://a.b/c.png"></picture>',
        '../../o.png',
      ],
    ]) {
      course.write(OUT, page('One', body));
      const [line] = await previewsAndRun(course);
      assert.ok(line.includes(`: The file ${typed} resolves outside`), line);
    }
  });

  it('is no create in a preview, and what goes on is counted', async (t) => {
    const course = await pushed(t);
    course.write(
      '01-week/03-new.md',
      page('New', '[Outside](../../outside.docx)'),
    );
    course.write('01-week/02-two.md', page('Two', 'Edited'));
    await previewsAndRun(course, { counted: ['01-week/02-two.md'] });
  });

  it('is no create in a preview, for a file item without its binary', async (t) => {
    const course = await pushed(t);
    course.write('01-week/03-new.md', fileItem('New', '_files/none.docx'));
    const [line] = await previewsAndRun(course);
    assert.match(line, /^ {2}- 01-week\/03-new\.md: ENOENT/);
  });

  it('is named under `--quiet` as well', async (t) => {
    const course = await pushed(t);
    course.write(OUT, page('One', '[Outside](../../outside.docx)'));
    log.configure({ quiet: true });
    const output = await course.run('push', { dryRun: true });
    assert.match(output, /1 error that a push would meet:\n {2}- 01-week/);
    assert.doesNotMatch(output, /Would apply/);
  });

  it('costs no request more than the item without the file', async (t) => {
    const course = await pushed(t);
    course.write(OUT, page('One', 'Edited'));
    await course.run('push', { dryRun: true });
    const without = course.canvas.requests().length;
    course.write(OUT, page('One', '[Outside](../../outside.docx)'));
    await course.run('push', { dryRun: true });
    assert.equal(course.canvas.requests().length, without);
  });
});
