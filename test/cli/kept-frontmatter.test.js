const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * What an author wrote between the fences stays as they wrote it when a command
 * changes the page below it, or one key (defect m of the review of phase 6):
 * the comments, the order of the keys, the quotes. The block below is in the
 * form Prettier leaves, which every page a command writes gets.
 */

const HEAD = [
  '---',
  '# Week 1, after the intro',
  'published: true',
  'title: "Loops: the basics"',
  'tags: [first, "second"] # for the search',
  'code: "007"',
  'due_at: 2026-10-01',
  '# keep this for next year',
  '# canvas_type: assignment',
  '---',
  '',
].join('\n');
const BODY = '\nFirst part.\n\nSecond part.\n';
const ONE = 'course/01-a/01-loops.md';

const course = (t, form = (text) => text) =>
  cliProject(t, {
    [ONE]: form(HEAD + BODY),
    'course/01-a/02-more.md': page('More', 'More text.'),
  });
/** `split-item` behind the first paragraph. */
const SPLIT = ['split-item', '--file', ONE, '--line', '13', '--title', 'Rest'];
const crlf = (text) => text.replace(/\n/g, '\r\n');
const retitled = (text, title) =>
  text.replace('title: "Loops: the basics"', `title: ${title}`);

describe('the frontmatter of a page a command changes', () => {
  for (const [name, form] of [
    ['LF', (text) => text],
    ['CRLF', crlf],
    ['CRLF behind a byte order mark', (text) => `\uFEFF${crlf(text)}`],
  ]) {
    it(`is kept by split-item in both halves (${name})`, (t) => {
      const { run, read } = course(t, form);
      const { status, output } = run(...SPLIT);
      assert.equal(status, 0, output);
      assert.equal(read(ONE), form(`${HEAD}\nFirst part.\n`));
      assert.equal(
        read('course/01-a/02-rest.md'),
        form(`${retitled(HEAD, 'Rest')}\nSecond part.\n`).replace('\uFEFF', ''),
      );
    });
  }

  it('is kept by merge-items in the page that stays', (t) => {
    const { run, read } = course(t);
    const { status, output } = run(
      ...['merge-items', '--target', ONE, '--yes'],
      ...['--source', 'course/01-a/02-more.md'],
    );
    assert.equal(status, 0, output);
    assert.equal(read(ONE), `${HEAD}${BODY}\n## More\n\nMore text.\n`);
  });

  it('is kept by rename-item, but for the title', (t) => {
    const { run, read } = course(t);
    const { status, output } = run(
      'rename-item',
      '--path',
      ONE,
      '--name',
      'It',
    );
    assert.equal(status, 0, output);
    assert.equal(read('course/01-a/01-it.md'), retitled(HEAD, 'It') + BODY);
  });

  it('is kept by publish, but for the key', (t) => {
    const { run, read } = course(t);
    const { status, output } = run('unpublish', ONE);
    assert.equal(status, 0, output);
    assert.equal(
      read(ONE),
      HEAD.replace('published: true', 'published: false') + BODY,
    );
  });

  it('is made anew when the title is on no line of its own', (t) => {
    const { run, write, read } = course(t);
    write(
      ONE,
      `---\ntitle: >\n  Loops\n  and more\npublished: true\n---\n${BODY}`,
    );
    const { status, output } = run(...SPLIT.with(4, '9'));
    assert.equal(status, 0, output);
    assert.match(read(ONE), /^---\ntitle: >\n {2}Loops\n {2}and more\n/);
    assert.equal(
      read('course/01-a/02-rest.md'),
      '---\ntitle: Rest\npublished: true\n---\n\nSecond part.\n',
    );
  });

  it('is added to a page without any, in the second half', (t) => {
    const { run, write, read } = course(t);
    write(ONE, 'First part.\n\nSecond part.\n');
    const { status, output } = run(...SPLIT.with(4, '2'));
    assert.equal(status, 0, output);
    assert.equal(read(ONE), 'First part.\n');
    assert.equal(
      read('course/01-a/02-rest.md'),
      '---\ntitle: Rest\n---\n\nSecond part.\n',
    );
  });
});
