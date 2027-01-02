const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * `split-item` cuts a page in two at a line, and a definition stands once in a
 * page, mostly at its end: `[r]: _files/p.png` for `![p][r]`, and the text of a
 * footnote. Each half keeps the ones it uses, or its link is text and its note
 * a bare `[^1]`.
 */

const PAGE = 'course/01-a/01-page.md';
const NEW = 'course/01-a/02-two.md';
const split = (line) => [
  ...['split-item', '--file', PAGE, '--line', String(line)],
  ...['--title', 'Two'],
];

describe('split-item: a definition that both halves use', () => {
  it('is in both halves when it stood at the end', (t) => {
    const body =
      'Top ![p][r] and [s].\n\n## Two\n\nAlso ![p][R] here.\n\n' +
      '[r]: _files/p.png\n[s]: https://example.org/ "S"\n[t]: https://example.org/t';
    const { run, read } = cliProject(t, {
      [PAGE]: page('Page', body),
      'course/01-a/_files/p.png': 'p',
    });
    // The frontmatter and the line after it are five lines: this is "## Two".
    const { status, output } = run(...split(7));
    assert.equal(status, 0, output);
    const first = read(PAGE);
    assert.match(first, /^\[r\]: _files\/p\.png$/m);
    assert.match(first, /^\[s\]: https:\/\/example\.org\/ "S"$/m);
    assert.doesNotMatch(first, /^\[t\]:/m);
    assert.match(read(NEW), /^\[r\]: _files\/p\.png$/m);
    assert.match(output, /01-page\.md.*\[r\], \[s\]/);
    const checked = run('validate');
    assert.equal(checked.status, 0, checked.output);
  });

  it('is in the second half when it stood in the first', (t) => {
    const body =
      'Top ![p][r].\n\n[r]: _files/p.png\n\n## Two\n\nAlso ![p][r] here.';
    const { run, read } = cliProject(t, {
      [PAGE]: page('Page', body),
      'course/01-a/_files/p.png': 'p',
    });
    const { status, output } = run(...split(9));
    assert.equal(status, 0, output);
    assert.match(read(NEW), /^\[r\]: _files\/p\.png$/m);
    const checked = run('validate');
    assert.equal(checked.status, 0, checked.output);
  });

  it('wins in the second half over one there that it won over before', (t) => {
    const body =
      'Top ![p][r].\n\n[r]: _files/p.png\n\n## Two\n\nAlso ![p][r] here.\n\n' +
      '[r]: _files/q.png';
    const { run, read } = cliProject(t, {
      [PAGE]: page('Page', body),
      'course/01-a/_files/p.png': 'p',
      'course/01-a/_files/q.png': 'q',
    });
    const { status, output } = run(...split(9));
    assert.equal(status, 0, output);
    const second = read(NEW);
    assert.ok(
      second.indexOf('[r]: _files/p.png') >= 0 &&
        second.indexOf('[r]: _files/p.png') <
          second.indexOf('[r]: _files/q.png'),
      second,
    );
  });

  it('leaves a half alone that uses none of the other', (t) => {
    const body = 'Top.\n\n## Two\n\nAlso ![p][r] here.\n\n[r]: _files/p.png';
    const { run, read } = cliProject(t, {
      [PAGE]: page('Page', body),
      'course/01-a/_files/p.png': 'p',
    });
    const { status, output } = run(...split(7));
    assert.equal(status, 0, output);
    assert.doesNotMatch(read(PAGE), /\[r\]/);
    assert.doesNotMatch(output, /definition/);
  });
});

describe('split-item: a footnote that the other half holds', () => {
  it('is in the first half too, with every line of it', (t) => {
    const body =
      'A claim.[^1] And one more.[^b]\n\n## Two\n\nAnother.[^1]\n\n' +
      '[^1]: The note,\n    on two lines.\n\n    And a second paragraph.\n\n' +
      '[^b]: See [the site][s].\n\n[s]: https://example.org/';
    const { run, read } = cliProject(t, { [PAGE]: page('Page', body) });
    const { status, output } = run(...split(7));
    assert.equal(status, 0, output);
    const first = read(PAGE);
    // Prettier puts a note of two paragraphs under its label.
    assert.match(first, /^\[\^1\]:\n {4}The note,\n {4}on two lines\.$/m);
    assert.match(first, /^ {4}And a second paragraph\.$/m);
    assert.match(first, /^\[\^b\]: See \[the site\]\[s\]\.$/m);
    // The note brought a link along, and that one its definition.
    assert.match(first, /^\[s\]: https:\/\/example\.org\/$/m);
    assert.match(read(NEW), /^\[\^1\]:\n {4}The note,/m);
    assert.match(output, /01-page\.md.*\[\^1\], \[\^b\]/);
  });
});
