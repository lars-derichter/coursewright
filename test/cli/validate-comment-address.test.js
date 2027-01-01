const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * `[plan](<!-- todo -->)`: the website takes the angle brackets of the comment
 * for those around an address, looks for a file named `!-- todo --`, and its
 * build stops. Read off builds with Docusaurus 3.10.
 */

const PAGE = '01-a/01-one.md';

/** What is said of a course with that page and `02-two.md` beside it. */
function found(body, { onCanvas = true, page = PAGE, config = '' } = {}) {
  const dir = tempDir('cw-comment-address-');
  const files = {
    'course.config.yml': `title: Test\n${config}`,
    'course/01-a/02-two.md': '---\ntitle: Two\n---\n\nText.\n',
    [`course/${page}`]: `---\ntitle: One\n---\n\n${body}\n`,
  };
  if (onCanvas) files['.canvas-sync.json'] = '{}';
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  return validateModules(scanCourse(courseDir), courseDir, dir);
}

const errors = (...args) => found(...args).errors;

const message = (comment, what = 'a link', page = PAGE) =>
  `${page}: the address of ${what} is a comment, ${comment}, and the website ` +
  'build stops on it. Write the address where the comment stands, or take the ' +
  'brackets away.';

describe('a link with a comment for an address', () => {
  for (const [what, body, comment = '<!-- todo -->'] of [
    ['inline', '[plan](<!-- todo -->)'],
    ['with a title', '[plan](<!-- todo --> "Plan")'],
    ['in a quote', '> [plan](<!-- todo -->)'],
    ['in a list item', '- [plan](<!-- todo -->)\n- b'],
    ['in a file with Windows line ends', 'Text\r\n[plan](<!-- todo -->)\r\n'],
    ['behind a full reference', '[plan][r]\n\n[r]: <!-- todo -->'],
    ['behind a collapsed reference', '[r][]\n\n[r]: <!-- todo -->'],
    ['behind a shortcut reference', '[r]\n\n[r]: <!-- todo -->'],
    ['that names a page', '[plan](<!-- 03-plan.md -->)', '<!-- 03-plan.md -->'],
    [
      'that names a file, behind a reference',
      '[r]\n\n[r]: <!-- plan.pdf -->',
      '<!-- plan.pdf -->',
    ],
    ['with a % that does not decode', '[a](<!-- 50% -->)', '<!-- 50% -->'],
    ['with a #', '[a](<!-- #12 -->)', '<!-- #12 -->'],
    ['below a comment', '<!-- a\n\nb -->\n\n[plan](<!-- todo -->)'],
  ]) {
    it(`is one error ${what}`, () => {
      assert.deepEqual(errors(body), [message(comment)]);
    });
  }

  it('is one error of an image, and names it so', () => {
    assert.deepEqual(errors('![plan](<!-- todo -->)'), [
      message('<!-- todo -->', 'an image'),
    ]);
  });

  it('is one error of an image behind a reference, and names it so', () => {
    const both = found('![plan][r]\n\n[r]: <!-- todo -->', {
      onCanvas: false,
    });
    // With the line of the definition, which is where the comment is.
    assert.deepEqual(both.errors, [
      message('<!-- todo -->', 'an image', '01-a/01-one.md:7'),
    ]);
    assert.deepEqual(both.warnings, []);
  });

  it('is an error for each link', () => {
    assert.deepEqual(
      errors(
        '[a](<!-- one -->) [b](<!-- two -->) [c](<!-- two -->)\n\n' +
          '[d][r] [e][r]\n\n[r]: <!-- three -->',
      ),
      ['one', 'two', 'two', 'three', 'three'].map((word) =>
        message(`<!-- ${word} -->`),
      ),
    );
  });

  it('is an error in a course without Canvas and on a page of the website alone', () => {
    const body = '[plan](<!-- todo -->)';
    assert.deepEqual(errors(body, { onCanvas: false }), [
      message('<!-- todo -->'),
    ]);
    assert.deepEqual(errors(body, { page: '01-a/03-three.mdx' }), [
      message('<!-- todo -->', 'a link', '01-a/03-three.mdx'),
    ]);
  });
});

describe('a comment that is the address of no link', () => {
  for (const [what, body] of [
    ['in a code span', '`[plan](<!-- todo -->)`'],
    ['in a fence', '```md\n[plan](<!-- todo -->)\n\n[r]: <!-- todo -->\n```'],
    ['in an indented block of code', 'Text.\n\n    [plan](<!-- todo -->)'],
    ['in a comment', '<!-- [plan](<!-- todo -->) -->'],
    [
      'in a comment over empty lines',
      '<!--\n\n[plan][r]\n\n[r]: <!-- todo -->',
    ],
    ['behind an escaped bracket', '\\[plan](<!-- todo -->)'],
    ['in a definition nobody uses', 'Text.\n\n[r]: <!-- todo -->'],
    ['behind a link', '[two](02-two.md) <!-- todo -->'],
  ]) {
    it(`says nothing of one ${what}`, () => {
      assert.deepEqual(errors(body), []);
    });
  }
});

/**
 * To the website's parser this is no link: it shows the brackets as text, the
 * comment gone from between them. Its build passes, so it is a warning, as
 * what else shows students something its author did not mean.
 */
describe('a comment beside an address', () => {
  const said = (where, comment, what = 'a link', page = PAGE) =>
    `${page}: a comment, ${comment}, stands ${where} the address of ${what}, ` +
    `so the website makes ${what.replace(/^an?/, 'no')} of it and shows the ` +
    'brackets as text. Take the comment out of the parentheses.';
  const before = (...args) => said('before', ...args);
  const behind = (...args) => said('behind', ...args);
  const OLD = '<!-- old.md -->';
  /** The warnings about such a comment, and that nothing is an error. */
  const warned = (...args) => {
    const { errors: failed, warnings } = found(...args);
    assert.deepEqual(failed, []);
    return warnings.filter((line) => /the address of an? /.test(line));
  };

  for (const [what, body, comment = OLD] of [
    ['alone', `[two](${OLD} 02-two.md)`],
    ['behind a space', `[two]( ${OLD} 02-two.md)`],
    ['with no space behind it', `[two](${OLD}02-two.md)`],
    ['before a title too', `[two](${OLD} 02-two.md "Two")`],
    ['before an address in angle brackets', `[two](${OLD} <02-two.md>)`],
    ['in a quote', `> [two](${OLD} 02-two.md)`],
    ['in a list item', `- One\n- [two](${OLD} 02-two.md)`],
    [
      'with parentheses in it',
      '[two](<!-- old(1).md --> 02-two.md)',
      '<!-- old(1).md -->',
    ],
    ['with a `>` in it', '[two](<!-- a > b --> 02-two.md)', '<!-- a > b -->'],
    ['over two lines', '[two](<!-- a\nb --> 02-two.md)', '<!-- a b -->'],
  ]) {
    it(`is one warning ${what}`, () => {
      for (const text of [body, body.replaceAll('\n', '\r\n')]) {
        assert.deepEqual(warned(text), [before(comment)]);
        assert.deepEqual(warned(text, { onCanvas: false }), [before(comment)]);
      }
    });
  }

  for (const [what, body, comment = OLD] of [
    ['alone', `[two](02-two.md ${OLD})`],
    ['with no space before it', `[two](02-two.md${OLD})`],
    ['behind a title', `[two](02-two.md "Two" ${OLD})`],
    ['behind an address in angle brackets', `[two](<02-two.md> ${OLD})`],
    ['in a quote', `> [two](02-two.md ${OLD})`],
    ['with a parenthesis in it', '[two](02-two.md <!-- ) -->)', '<!-- ) -->'],
    ['over two lines', '[two](02-two.md <!-- a\nb -->)', '<!-- a b -->'],
  ]) {
    it(`is one warning behind the address, ${what}`, () => {
      for (const text of [body, body.replaceAll('\n', '\r\n')]) {
        assert.deepEqual(warned(text), [behind(comment)]);
        assert.deepEqual(warned(text, { onCanvas: false }), [behind(comment)]);
      }
    });
  }

  it('is one of an image, and on a page of the website alone', () => {
    const png = '_files/plan.png';
    assert.deepEqual(warned(`![plan](${OLD} ${png})`), [
      before(OLD, 'an image'),
    ]);
    // Behind the address the file is looked for as well, and is not there.
    const after = found(`![plan](${png} ${OLD})`);
    assert.deepEqual(after.errors, [
      `${PAGE}: referenced file not found: 01-a/${png}`,
    ]);
    assert.deepEqual(
      after.warnings.filter((line) => line.includes('the address of an image')),
      [behind(OLD, 'an image')],
    );
    const page = '01-a/03-three.mdx';
    assert.deepEqual(warned(`[two](${OLD} 02-two.md)`, { page }), [
      before(OLD, 'a link', page),
    ]);
  });

  it('is a warning for each link, and beside one whose address it is', () => {
    const both = found(
      `[a](${OLD} 02-two.md) [b](02-two.md ${OLD}) [c](${OLD})`,
    );
    assert.deepEqual(both.errors, [message(OLD)]);
    assert.deepEqual(
      both.warnings.filter((line) => /the address of a link\b/.test(line)),
      [before(OLD), behind(OLD)],
    );
  });

  // The address behind a comment is read as the comment. Before one it is the
  // address that was typed, so its file is looked for like that of a link.
  it('still has the page looked for that stands before it', () => {
    const { errors: failed, warnings } = found(`[two](03-gone.md ${OLD})`);
    assert.deepEqual(failed, [
      `${PAGE}: broken link to "03-gone.md" (resolved: 01-a/03-gone.md)`,
    ]);
    assert.deepEqual(
      warnings.filter((line) => /the address of a link\b/.test(line)),
      [behind(OLD)],
    );
  });

  for (const [what, body] of [
    ['in a code span', `\`[two](${OLD} 02-two.md)\``],
    ['in a fence', `\`\`\`md\n[two](${OLD} 02-two.md)\n\`\`\``],
    ['in an indented block of code', `Text.\n\n    [two](${OLD} 02-two.md)`],
    ['in a comment', `<!-- [two](${OLD} 02-two.md)`],
    ['behind an escaped bracket', `\\[two](${OLD} 02-two.md)`],
    ['behind the parentheses of a link', `[two](02-two.md) ${OLD}`],
    ['in the title of a link', `[two](02-two.md "Two ${OLD}")`],
    ['behind an address in a code span', `\`[two](02-two.md ${OLD})\``],
    ['behind an address in a comment', `<!-- [two](02-two.md ${OLD}`],
  ]) {
    it(`is nothing ${what}`, () => {
      assert.deepEqual(warned(body), []);
    });
  }
});

/**
 * `[r]: <!-- old.md --> 02-two.md`: to the website's parser that line is no
 * definition, so it shows the line as text, the comment gone from it, and
 * `[plan][r]` as text as well. Its build passes, so this is a warning too.
 */
describe('a comment in a definition', () => {
  const said = (comment, label = 'r') =>
    `${PAGE}: a comment, ${comment}, stands in the definition [${label}], so ` +
    'the website reads no definition there: it shows the line as text, and ' +
    `what uses [${label}] as text too. Take the comment out of that line.`;
  const OLD = '<!-- old.md -->';
  /** The warnings about such a comment, and that nothing is an error. */
  const warned = (...args) => {
    const { errors: failed, warnings } = found(...args);
    assert.deepEqual(failed, []);
    return warnings.filter((line) => line.includes('stands in the definition'));
  };

  for (const [what, body, comment = OLD, label = 'r'] of [
    ['before its address', `[plan][r]\n\n[r]: ${OLD} 02-two.md`],
    ['behind its address', `[plan][r]\n\n[r]: 02-two.md ${OLD}`],
    ['behind its title', `[plan][r]\n\n[r]: 02-two.md "Two" ${OLD}`],
    ['with no space beside it', `[plan][r]\n\n[r]:${OLD}02-two.md`],
    ['that nothing uses', `Text.\n\n[r]: ${OLD} 02-two.md`],
    ['in a quote', `[plan][r]\n\n> [r]: ${OLD} 02-two.md`],
    ['in a list item', `[plan][r]\n\n- [r]: ${OLD} 02-two.md`],
    ['behind three spaces', `[plan][r]\n\n   [r]: ${OLD} 02-two.md`],
    ['over two lines', '[r]: 02-two.md <!-- a\nb -->', '<!-- a b -->'],
    [
      'with a second comment behind it',
      `[r]: ${OLD} 02-two.md <!-- the plan -->`,
    ],
    [
      'with a label of two words',
      `[the plan]: ${OLD} 02-two.md`,
      OLD,
      'the plan',
    ],
  ]) {
    it(`is one warning ${what}`, () => {
      for (const text of [body, body.replaceAll('\n', '\r\n')]) {
        assert.deepEqual(warned(text), [said(comment, label)]);
        assert.deepEqual(warned(text, { onCanvas: false }), [
          said(comment, label),
        ]);
      }
    });
  }

  it('is one on a page of the website alone, and one for each line', () => {
    const page = '01-a/03-three.mdx';
    const both = `[r]: ${OLD} 02-two.md\n\n[s]: 02-two.md ${OLD}`;
    assert.deepEqual(warned(both, { page }), [
      said(OLD).replace(PAGE, page),
      said(OLD, 's').replace(PAGE, page),
    ]);
  });

  for (const [what, body] of [
    ['below the definition', `[plan][r]\n\n[r]: 02-two.md\n${OLD}`],
    ['right under text, where no definition starts', `Text\n[r]: ${OLD} x.md`],
    ['in a code span', `\`[r]: ${OLD} 02-two.md\``],
    ['in a fence', `\`\`\`md\n[r]: ${OLD} 02-two.md\n\`\`\``],
    ['in an indented block of code', `Text.\n\n    [r]: ${OLD} 02-two.md`],
    ['in a comment', `<!--\n[r]: ${OLD} 02-two.md`],
    ['in a footnote', `Text.[^1]\n\n[^1]: ${OLD} A note.`],
    ['behind text that is no address', `[r]: two words ${OLD}`],
  ]) {
    it(`is nothing ${what}`, () => {
      assert.deepEqual(warned(body), []);
    });
  }
});
