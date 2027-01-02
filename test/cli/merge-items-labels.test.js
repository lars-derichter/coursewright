const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * `merge-items` puts two pages into one, and a page has one definition for a
 * label and one text for a footnote: the first of two wins. So two pages that
 * define one label for two addresses are not merged.
 */

const merge = (source, target) => [
  ...['merge-items', '--yes', '--source', `course/${source}`],
  ...['--target', `course/${target}`],
];
const ONE = '01-a/01-one.md';
const TWO = '01-a/02-two.md';

describe('merge-items: two pages that define one label', () => {
  it('refuses two addresses under one label, naming both lines', (t) => {
    const { refuses } = cliProject(t, {
      [`course/${ONE}`]: page('One', '![p][r]\n\n[r]: _files/p.png'),
      [`course/${TWO}`]: page('Two', '![q][R]\n\nMore.\n\n[R]: _files/q.png'),
      'course/01-a/_files/p.png': 'p',
      'course/01-a/_files/q.png': 'q',
    });
    refuses(
      merge(TWO, ONE),
      /both define the label \[r\][^]*course\/01-a\/01-one\.md:8: \[r\]: _files\/p\.png\n\s+course\/01-a\/02-two\.md:10: \[R\]: _files\/q\.png\n[^]*Nothing was changed/,
    );
  });

  it('merges where both give the label one address', (t) => {
    const { run, read } = cliProject(t, {
      [`course/${ONE}`]: page('One', '![p][r]\n\n[r]: _files/p.png'),
      [`course/${TWO}`]: page('Two', '![again][r]\n\n[r]: _files/p.png'),
      'course/01-a/_files/p.png': 'p',
    });
    const { status, output } = run(...merge(TWO, ONE));
    assert.equal(status, 0, output);
    assert.match(read(`course/${ONE}`), /!\[p\]\[r\][^]*!\[again\]\[r\]/);
  });

  it('refuses one footnote label for two notes', (t) => {
    const { refuses } = cliProject(t, {
      [`course/${ONE}`]: page('One', 'A claim.[^1]\n\n[^1]: The first note.'),
      [`course/${TWO}`]: page('Two', 'Another.[^1]\n\n[^1]: The second note.'),
    });
    refuses(
      merge(TWO, ONE),
      /both define the footnote \[\^1\][^]*01-one\.md:8: \[\^1\]: The first note\.\n\s+course\/01-a\/02-two\.md:8: \[\^1\]: The second note\./,
    );
  });

  it('refuses a definition that would make a link of text in the other page', (t) => {
    const { refuses } = cliProject(t, {
      [`course/${ONE}`]: page('One', 'See [the plan] of last year.'),
      [`course/${TWO}`]: page('Two', '[The plan]: _files/plan.pdf'),
      'course/01-a/_files/plan.pdf': 'p',
    });
    refuses(
      merge(TWO, ONE),
      /\[The plan\] is text in course\/01-a\/01-one\.md[^]*course\/01-a\/02-two\.md:6: \[The plan\]: _files\/plan\.pdf\n[^]*Nothing was changed/,
    );
  });
});
