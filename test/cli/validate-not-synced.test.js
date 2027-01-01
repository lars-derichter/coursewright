const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * What `validate` says of a page that is right on the website and in an export,
 * and that a push sends otherwise. It is no matter in a course that has nothing
 * to push (`lib/project/canvas-in-use.js`).
 */

const PLAYER = '<video src="_files/clip.mp4"></video>';

/** The warnings of a course whose one page has this text. */
function warnings(body, { onCanvas }) {
  const dir = tempDir('cw-not-synced-');
  const files = {
    'course.config.yml': 'title: Test\n',
    'course/01-a/01-one.md': `---\ntitle: One\n---\n\n${body}\n`,
    'course/01-a/_files/clip.mp4': 'clip',
    'course/01-a/_files/a.png': 'a',
    'course/01-a/_files/LICENCE': 'text',
  };
  if (onCanvas) files['.canvas-sync.json'] = '{}';
  // Named on a page beside the one under test, so that neither is a stray.
  files['course/01-a/02-two.md'] =
    '---\ntitle: Two\n---\n\n![A](_files/a.png) [Clip](_files/clip.mp4) ' +
    '[Licence](_files/LICENCE)\n';
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  const found = validateModules(scanCourse(courseDir), courseDir, dir);
  assert.deepEqual(found.errors, []);
  return found.warnings;
}

describe('what a push sends otherwise than the website shows it', () => {
  for (const [what, body, said] of [
    ['a player in HTML', PLAYER, /raw HTML <video src=/],
    [
      'a link to a file behind a definition',
      '[Licence][r]\n\n[r]: _files/LICENCE',
      /\[r\]: /,
    ],
    ['a footnote', 'A claim.[^1]\n\n[^1]: The source.', /footnotes show on/],
  ]) {
    it(`is a warning for ${what} in a course that uses Canvas alone`, () => {
      const there = warnings(body, { onCanvas: true });
      assert.equal(there.length, 1, there.join('\n'));
      assert.match(there[0], said);
      assert.deepEqual(warnings(body, { onCanvas: false }), []);
    });
  }
});

// A push sends an image behind a reference as it sends an inline one.
describe('an image behind a definition in a course that uses Canvas', () => {
  it('has no warning', () => {
    const body = '![A][r]\n\n[r]: _files/a.png';
    assert.deepEqual(warnings(body, { onCanvas: true }), []);
  });
});

describe('a player in HTML in a course that uses Canvas', () => {
  for (const [what, body] of [
    ['a comment', `<!-- ${PLAYER} -->`],
    ['a comment over more lines', `A\n\n<!--\n${PLAYER}\n\nB\n-->\n\nC`],
    ['a comment in a sentence', `Watch <!-- ${PLAYER} --> this.`],
    ['a comment in a block of HTML', `<div>\n<!-- ${PLAYER} -->\n</div>`],
    ['a code span', `Avoid \`${PLAYER}\`.`],
    ['a code block', `\`\`\`html\n${PLAYER}\n\`\`\`\n\n    ${PLAYER}`],
  ]) {
    it(`has no warning in ${what}`, () => {
      assert.deepEqual(warnings(body, { onCanvas: true }), []);
    });
  }

  it('has none in a comment nothing closes, which has its own', () => {
    const found = warnings(`A\n\n<!-- later\n\n${PLAYER}`, { onCanvas: true });
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], /nothing closes the comment that starts here/);
  });

  for (const [what, body, also] of [
    ['after a comment', `<!-- a --> ${PLAYER}\n\n<!-- b -->`],
    ['between two', `<!-- a -->\n\n${PLAYER}\n\n<!-- b -->`],
    [
      'after a <!-- typed in a sentence',
      `A <!-- b\n\n${PLAYER}\n\n<!-- c -->`,
      // Which is text on the website, and has a warning of its own.
      /the `<!--` here starts no comment/,
    ],
    [
      'in a sentence, a list, a quote',
      `A ${PLAYER}\n\n- ${PLAYER}\n\n> ${PLAYER}`,
    ],
    ['in a table', `| A |\n| --- |\n| ${PLAYER} |`],
    ['over two lines', '<video controls\n  src="_files/clip.mp4"></video>'],
  ]) {
    it(`keeps its warning ${what}`, () => {
      const all = warnings(body, { onCanvas: true });
      const found = all.filter((message) => !also?.test(message));
      assert.equal(all.length - found.length, also ? 1 : 0, all.join('\n'));
      assert.equal(found.length, 1, found.join('\n'));
      assert.match(found[0], /raw HTML <video src="_files\/clip\.mp4"> will/);
    });
  }
});
