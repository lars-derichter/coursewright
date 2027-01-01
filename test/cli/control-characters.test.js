const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * A control character in an address, which `%00` and the like put there. A
 * terminal swallows it, breaks the line on it or obeys it, so a message shows
 * it as an escape.
 */

const PAGE = '01-a/01-one.md';
const raw = (text) => /(?!\n)\p{Cc}/u.test(text);

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('a control character in an address', () => {
  for (const [escape, shown] of [
    ['%00', '\\u0000'],
    ['%09', '\\u0009'],
    ['%0A', '\\u000a'],
    ['%0D', '\\u000d'],
    ['%1B[31m', '\\u001b[31m'],
    ['%7F', '\\u007f'],
  ]) {
    it(`is an escape in validate and check-links: ${escape}`, (t) => {
      const { run } = cliProject(t, {
        [`course/${PAGE}`]: page('One', `![x](_files/pic.png${escape})`),
      });
      for (const [command, line] of [
        ['validate', `not found: 01-a/_files/pic.png${shown}\n`],
        // `check-links` names a file as the system writes its path.
        [
          'check-links',
          `no such file: ${path.join('course', '01-a', '_files', 'pic.png')}${shown})\n`,
        ],
      ]) {
        const { status, output } = run(command);
        assert.equal(status, 1);
        assert.ok(output.includes(line), output);
        assert.ok(!raw(output), JSON.stringify(output));
      }
    });
  }

  it('is an escape in every other message of validate', (t) => {
    const { run } = cliProject(t, {
      [`course/${PAGE}`]: page(
        'One',
        [
          '[a](gone%00.md)',
          '![b](/img/no%0A.png)',
          '[c](../../secret%1B.pdf)',
          '[d][r]',
          '<a href="../../raw\u0002.pdf">e</a>',
          '<video src="_files/film\u0001.mp4"></video>',
          '[r]: _files/ref%07.pdf',
        ].join('\n\n'),
      ),
      'course/01-a/02-file.md':
        '---\ntitle: Two\ncanvas_type: file\nfile_ref: "_files/ref\\0.pdf"\n---\n',
      'course/01-a/03-quiz.md':
        '---\ntitle: Three\ncanvas_type: quiz\nquiz_ref: "evaluations/quiz\\e.zip"\n---\n',
    });
    const { output } = run('validate');
    for (const shown of [
      'resolved: 01-a/gone\\u0000.md',
      'static/ has no img/no\\u000a.png',
      // As the page has it, which is with the escape the author typed.
      'referenced file ../../secret%1B.pdf resolves outside course/',
      'referenced file ../../raw\\u0002.pdf resolves outside course/',
      '_files/film\\u0001.mp4',
      'file_ref not found: _files/ref\\u0000.pdf',
      'quiz_ref not found: evaluations/quiz\\u001b.zip',
    ]) {
      assert.ok(output.includes(shown), `${shown}\n${output}`);
    }
    assert.ok(!raw(output), JSON.stringify(output));
  });

  it('leaves the lines of a message about YAML as they are', (t) => {
    const { run } = cliProject(t, {
      [`course/${PAGE}`]: '---\ntitle: "One\npublished: true\n---\n\nHi\n',
    });
    const { status, output } = run('validate');
    assert.equal(status, 1);
    assert.doesNotMatch(output, /\\u000a/);
  });

  // A file can have one in its own name, which no `%` escape is needed for.
  const BROKEN = '02-b\nb';
  const NAMED = `01-a/02-tw\no\u001b[31m.md`;
  const noSuchName = {
    skip: process.platform === 'win32' && 'no file name there holds one',
  };

  it(
    'is an escape in the name of a file, in validate and check-links',
    noSuchName,
    (t) => {
      const { run } = cliProject(t, {
        [`course/${PAGE}`]: page('One', 'Hi'),
        [`course/${NAMED}`]: page('Two', '[x](gone.md)'),
        'course/01-a/03-b\nad.md': '---\ntitle: "Three\n---\n\nHi\n',
        [`course/${BROKEN}/01-one.md`]: page('One', 'Hi'),
      });
      const validated = run('validate').output;
      for (const shown of [
        '  ✗ 01-a/02-tw\\u000ao\\u001b[31m.md: broken link to "gone.md"',
        '  ✗ 01-a/03-b\\u000aad.md:2: the frontmatter is not valid YAML',
        '  ⚠ 02-b\\u000ab: the module is unpublished',
      ]) {
        assert.ok(validated.includes(shown), `${shown}\n${validated}`);
      }
      assert.doesNotMatch(validated, /^(?:b|o|ad)/m);
      const checked = run('check-links').output;
      assert.ok(
        checked.includes(
          '  course/01-a/02-tw\\u000ao\\u001b[31m.md:6  gone.md',
        ),
        checked,
      );
      assert.ok(!raw(checked), JSON.stringify(checked));
    },
  );

  it(
    'is an escape in the name of a file, in the report of a sync',
    noSuchName,
    async (t) => {
      const course = filesCourse(t, {
        [PAGE]: page('One', 'Hi'),
        [NAMED]: page('Two', 'Hi'),
        [`${BROKEN}/01-one.md`]: page('One', 'Hi'),
      });
      for (const command of ['status', 'push', 'status']) {
        const output = await course.run(command);
        assert.match(output, / {2}- 02-b\\u000ab/, output);
        assert.doesNotMatch(output, /^b/m, output);
        assert.ok(!raw(output), JSON.stringify(output));
      }
    },
  );

  it('is an escape in what a push says', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page(
        'One',
        '![x](_files/pic%0A.png) ![y](/img/logo\u0007.png) [z](/plan\u001b.pdf)',
      ),
      '01-a/02-two.md': page('Two', '![x](../../key\u0007%0A.png)'),
    });
    const output = await course.run('push', {}, { fails: true });
    assert.match(output, /file not found: 01-a\/_files\/pic\\u000a\.png/);
    assert.match(output, /\/img\/logo\\u0007\.png/);
    assert.match(output, /\/plan\\u001b\.pdf/);
    // The address as the page has it: `%0A` is typed there, not a newline.
    assert.match(output, /key\\u0007%0A\.png resolves outside course\//);
    assert.ok(!raw(output), JSON.stringify(output));
  });
});
