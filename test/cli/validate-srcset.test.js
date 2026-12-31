const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * What `validate` says of an `<img srcset>`: Canvas stores the image without it
 * and keeps the `srcset` of a `<source>` (measured on 27 December 2026,
 * `p8-g2-probe-api`).
 */

const COURSE = {
  'course/01-a/_category_.json': JSON.stringify({
    customProps: { published: true },
  }),
  'course/01-a/_files/a.png': 'a',
  'course/01-a/_files/b.png': 'b',
};
const ON_CANVAS = {
  '.canvas-sync.json': JSON.stringify({
    schema_version: 4,
    course_id: 42,
    modules: {},
  }),
};
const IMAGE = '<img src="_files/a.png" srcset="_files/b.png 2x" alt="A">';

/** The warnings about it, of a course whose one page has this text. */
function warned(t, body, files = ON_CANVAS) {
  const { run } = cliProject(t, {
    ...COURSE,
    ...files,
    'course/01-a/01-one.md': page('One', body),
  });
  const { status, output } = run('validate');
  assert.equal(status, 0, output);
  return output.split('\n').filter((line) => /drops the srcset/.test(line));
}

describe('an <img srcset> in a course that uses Canvas', () => {
  it('gets one warning for the page, with the line and what to write', (t) => {
    const found = warned(t, `Text.\n\n${IMAGE}\n\n${IMAGE}`);
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(
      found[0],
      /01-a\/01-one\.md:8: Canvas drops the srcset of an <img>, .* write <picture><source srcset="…"><img src="…"><\/picture>\./,
    );
  });

  it('gets it for an address on the web and inside a <picture> too', (t) => {
    const other =
      '<img src="_files/a.png" srcset="https://example.org/b.png 2x" alt="A">';
    assert.equal(warned(t, other).length, 1);
    assert.equal(warned(t, `<picture>${IMAGE}</picture>`).length, 1);
  });

  it('gets none where Canvas keeps it, and none for an example', (t) => {
    const picture =
      '<picture><source srcset="_files/b.png 2x"><img src="_files/a.png" alt="A"></picture>';
    const body = `${picture}\n\n\`${IMAGE}\`\n\n\`\`\`html\n${IMAGE}\n\`\`\`\n\n<img src="_files/a.png" srcset="" alt="A">`;
    assert.deepEqual(warned(t, body), []);
  });

  it('gets none for one in an indented block of code, or in a comment', (t) => {
    for (const body of [
      `Text:\n\n    ${IMAGE}`,
      `- a\n\n      ${IMAGE}`,
      `> \`\`\`\n> ${IMAGE}\n> \`\`\``,
      `<!--\n${IMAGE}\n\n${IMAGE}\n-->`,
    ]) {
      assert.deepEqual(warned(t, body), [], body);
    }
  });

  it('gets it with the line of the one that shows, below such an example', (t) => {
    const body = `Text:\n\n    ${IMAGE}\n\n<div>\n    ${IMAGE}\n</div>`;
    const found = warned(t, body);
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], /01-one\.md:11: Canvas drops/);
  });
});

describe('an <img srcset> in a course that does not use Canvas', () => {
  it('gets none: the website shows it', (t) => {
    assert.deepEqual(warned(t, IMAGE, {}), []);
  });
});
