const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/** `validate` and `check-links` on C-38 of the engine review. */

const FILES = {
  'course/01-a/02-my two.md': page('Two'),
  'course/01-a/_files/my plan.pdf': 'pdf',
  'course/01-a/_files/pic.png': 'png',
};
const withPage = (t, body) =>
  cliProject(t, { ...FILES, 'course/01-a/01-one.md': page('One', body) });

describe('an address with an escape or a query', () => {
  it('is the file it names, in markdown and in HTML', (t) => {
    const { run } = withPage(
      t,
      [
        '[a](_files/my%20plan.pdf) ![b](_files/pic.png?raw=1)',
        '[c](02-my%20two.md?x=1#part) [d](_files/my%20plan.pdf?a#page=2)',
        '<a href="_files/my%20plan.pdf?download=1">e</a>',
        '<img src="_files/pic.png?raw=1"> <a href="02-my%20two.md?x">f</a>',
      ].join('\n\n'),
    );
    for (const command of ['validate', 'check-links']) {
      const { status, output } = run(command);
      assert.equal(status, 0, output);
      assert.doesNotMatch(output, /not found|broken link|nothing references/);
    }
  });

  it('is reported by the name that is not there', (t) => {
    const { run } = withPage(
      t,
      '[a](_files/no%20plan.pdf?x=1)\n\n<a href="02-no%20two.md?x">b</a>',
    );
    const { output } = run('validate');
    assert.match(output, /file not found: 01-a\/_files\/no plan\.pdf\n/);
    assert.match(output, /broken link to .* \(resolved: 01-a\/02-no two\.md\)/);
    assert.match(run('check-links').output, /no such file: .*no plan\.pdf\)/);
  });
});

describe('an escape that does not decode', () => {
  it('is one error that says what to type, as the build fails on it', (t) => {
    const { run } = withPage(t, '[a](_files/50%.pdf) ![b](50%.png)');
    const { status, output } = run('validate');
    assert.equal(status, 1);
    const errors = output.split('\n').filter((line) => line.includes('✗'));
    assert.equal(errors.length, 2, output);
    for (const error of errors) {
      assert.match(
        error,
        /malformed (?:link|image address) "[^"]*50%\..*write the sign % itself/,
      );
    }
  });
});
