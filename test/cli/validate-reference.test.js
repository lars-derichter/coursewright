const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');

/**
 * A link that takes its address from a definition, `[plan][r]` with
 * `[r]: _files/plan.pdf`, when that address starts from the page. What each
 * comes to was read off builds with Docusaurus 3.10: the website follows such a
 * link to a page, and stops as on a broken link when it leads to any other file,
 * the file being there or not. An image written that way is to the website the
 * same image written inline (`src/plugins/remark-reference-images.js`).
 */

const FILES = {
  'course.config.yml': 'title: Test\n',
  // What will not sync is said in a course that uses Canvas alone.
  '.canvas-sync.json': '{}',
  'course/01-intro/02-other.md': '---\ntitle: Other\n---\n\nHi\n',
  'course/01-intro/03-tabs.mdx': '---\ntitle: Tabs\n---\n\nHi\n',
  'course/01-intro/04-data.csv': 'a,b',
  'course/01-intro/05-r&d.md': '---\ntitle: R&D\n---\n\nHi\n',
  'course/01-intro/_files/plan.pdf': 'pdf',
  'course/01-intro/_files/my plan.pdf': 'pdf',
  'course/01-intro/_files/pic.png': 'png',
  'course/01-intro/_files/r&d.png': 'png',
  'course/01-intro/_files/café.png': 'png',
  'course/02-next/01-three.md': '---\ntitle: Three\n---\n\nHi\n',
};

function validate(t, body, file = '01-one.md', { onCanvas = true } = {}) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-reference-')),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const page = `---\ntitle: One\n---\n\n${body}\n`;
  for (const [name, text] of Object.entries({
    ...FILES,
    [`course/01-intro/${file}`]: page,
  })) {
    if (!onCanvas && name === '.canvas-sync.json') continue;
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }
  const course = path.join(dir, 'course');
  const found = validateModules(scanCourse(course), course, dir);
  // What is said of the page under test: the other files of the course are
  // there to be linked to, and a file nothing links to has a warning of its own.
  const ofPage = (lines) =>
    lines.filter((line) => /^[^:]+/.exec(line)[0] === `01-intro/${file}`);
  return { errors: ofPage(found.errors), warnings: ofPage(found.warnings) };
}

/** For a course without Canvas. */
const WEBSITE = { onCanvas: false };

/** A message without the line behind the name of its page. */
const withoutLine = (message) => message.replace(/^([^:]+):\d+: /, '$1: ');

/**
 * An image written that way is the inline one to the website, so each has the
 * errors of the other: the build stops on both where it stops on one. This one
 * names the line of the definition as well, which is where the address is.
 */
describe('validateModules: an image behind a reference', () => {
  for (const [what, address, message] of [
    ['a missing file in _files/', '_files/no.png', 'referenced file not found'],
    ['a missing file beside the page', 'no.png', 'referenced file not found'],
    [
      'a missing file of another module',
      '../02-next/_files/no.png',
      'referenced file not found',
    ],
    [
      'a missing file with an escaped space',
      '<_files/no%20pic.png>',
      'referenced file not found',
    ],
    ['a missing file without an extension', 'no', 'referenced file not found'],
    ['a file in other capitals', '_files/PIC.png', 'has other capitals'],
    ['a % that does not decode', '_files/100%.png', 'malformed image address'],
    ['a missing page', '09-gone.md', 'broken image "09-gone.md"'],
    ['a missing file in static/', '/img/no.png', 'static/ has no img/no.png'],
    ['a folder', '../02-next/', 'is a folder and no image'],
  ]) {
    for (const file of ['01-one.md', '05-more.mdx']) {
      for (const onCanvas of [true, false]) {
        it(`is the error of an inline one for ${what}, in ${file}, ${onCanvas ? 'with' : 'without'} Canvas`, (t) => {
          const { errors } = validate(t, `![a][R]\n\n[r]: ${address}`, file, {
            onCanvas,
          });
          assert.equal(errors.length, 1, errors.join('\n'));
          assert.ok(errors[0].includes(message), errors[0]);
          assert.ok(errors[0].startsWith(`01-intro/${file}:7: `), errors[0]);
          const inline = validate(t, `![a](${address})`, file, { onCanvas });
          assert.deepEqual(errors.map(withoutLine), inline.errors);
        });
      }
    }
  }

  for (const [what, body, line] of [
    ['in the short form', '![r]\n\n[r]: no.png', 7],
    ['in the collapsed form', '![r][]\n\n[r]: no.png', 7],
    ['with a title', '![a][r]\n\n[r]: no.png "Title"', 7],
    ['in a quote', '> ![a][r]\n\n[r]: no.png', 7],
    ['in a list item', '- ![a][r]\n\n  [r]: no.png', 7],
    ['with its definition in a quote', '![a][r]\n\n> [r]: no.png', 7],
    ['with its definition above it', '[r]: no.png\n\n![a][r]', 5],
    ['behind the first of two', '![a][r]\n\n[r]: no.png\n[r]: on.png', 7],
    ['with its address on the next line', '![a][r]\n\n[r]:\n  no.png', 7],
    ['below an example in code', '`[r]: no.png`\n\n![a][r]\n\n[r]: no.png', 9],
    ['for a definition two images use', '![a][r] ![b][r]\n\n[r]: no.png', 7],
    // No one line for an address that is typed twice.
    ['beside the same image inline', '![a][r] ![b](no.png)\n\n[r]: no.png'],
    ['beside another spelling', '![a][r] ![b](./no.png)\n\n[r]: no.png'],
  ]) {
    it(`is one error ${what}`, (t) => {
      assert.deepEqual(validate(t, body).errors, [
        `01-intro/01-one.md${line ? `:${line}` : ''}: referenced file not found: 01-intro/no.png`,
      ]);
    });
  }

  it('stands beside the error of a link that shares the definition', (t) => {
    const found = validate(t, '[a][r] and ![b][r]\n\n[r]: _files/no.png');
    assert.equal(found.errors.length, 2, found.errors.join('\n'));
    assert.match(found.errors[0], /does not follow a link to a file behind/);
    assert.match(found.errors[1], /referenced file not found/);
  });

  for (const [what, body] of [
    ['a file that is there', '![a][r]\n\n[r]: _files/pic.png'],
    ['a web address', '![a][r]\n\n[r]: https://example.org/no.png'],
    ['a definition no image uses', 'Hi\n\n[r]: _files/no.png'],
    ['an image in a code span', '`![a][r]`\n\n[r]: _files/no.png'],
  ]) {
    it(`has no error for ${what}`, (t) => {
      assert.deepEqual(validate(t, body).errors, []);
    });
  }

  it('leaves one out of course/ to the error its definition has', (t) => {
    const { errors } = validate(t, '![a][r]\n\n[r]: ../../key.png');
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(
      errors[0],
      /^01-intro\/01-one\.md:7: reference-style definition .* outside course\//,
    );
  });
});

describe('validateModules: a link behind a reference, from the page', () => {
  for (const [what, body, address] of [
    ['a file in _files/', '[a][r]\n\n[r]: _files/plan.pdf', '_files/plan.pdf'],
    ['a file item of the module', '[a][r]\n\n[r]: 04-data.csv', '04-data.csv'],
    [
      'a file that is not there',
      '[a][r]\n\n[r]: _files/no.pdf',
      '_files/no.pdf',
    ],
    ['the short form', '[r]\n\n[r]: ./_files/plan.pdf', './_files/plan.pdf'],
    [
      'an escaped space and a place in the file',
      '[a][r]\n\n[r]: _files/my%20plan.pdf#page=2',
      '_files/my%20plan.pdf#page=2',
    ],
    [
      'a link in a table',
      '| a |\n| --- |\n| [a][r] |\n\n[r]: _files/plan.pdf',
      '_files/plan.pdf',
    ],
  ]) {
    it(`is an error with the form that works: ${what}`, (t) => {
      const { errors } = validate(t, body);
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.ok(
        errors[0].startsWith(
          `01-intro/01-one.md: broken link to "${address}": the website ` +
            'does not follow a link to a file behind a reference',
        ),
        errors[0],
      );
      assert.ok(errors[0].endsWith(`[text](${address})`), errors[0]);
    });
  }

  it('says it once for a file, and not as a warning besides', (t) => {
    const body = '[a][r] and [b][r]\n\n[r]: _files/plan.pdf';
    const { errors, warnings } = validate(t, body);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.deepEqual(
      warnings.filter((line) => /will not sync/.test(line)),
      [],
    );
  });

  it('has no warning for an image that shares the definition', (t) => {
    // A push sends the image as an inline one, and the error is about the link.
    const body = '[a][r] and ![b][r]\n\n[r]: _files/pic.png';
    const { errors, warnings } = validate(t, body);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /broken link to "_files\/pic\.png": the website/);
    assert.deepEqual(
      warnings.filter((line) => /will not sync/.test(line)),
      [],
    );
  });

  it('leaves one that leads out of course/ to the error it has', (t) => {
    const { errors } = validate(t, '[a][r]\n\n[r]: ../../sources/key.pdf');
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /reference-style definition .* outside course\//);
  });

  // The build refuses the definition itself, so a link need not use it.
  for (const file of ['01-one.md', '05-more.mdx']) {
    for (const [what, body, address] of [
      [
        'a file',
        '[a][r]\n\n[r]: ../../sources/key.pdf',
        '../../sources/key.pdf',
      ],
      ['a page', '[a][r]\n\n[r]: ../../secret.md', '../../secret.md'],
      ['an image', '![a][r]\n\n[r]: ../../key.png', '../../key.png'],
      ['a file no link uses', 'Hi\n\n[r]: ../../secret.md', '../../secret.md'],
      ['a file under its alias', 'Hi\n\n[r]: @site/key.pdf', '@site/key.pdf'],
      ['a used one under its alias', '[r]\n\n[r]: @site/k.pdf', '@site/k.pdf'],
      ['a path out of static/', 'Hi\n\n[r]: /../key.pdf', '/../key.pdf'],
    ]) {
      it(`is one error when it leads out of course/ to ${what}, in ${file}`, (t) => {
        const { errors } = validate(t, body, file);
        assert.equal(errors.length, 1, errors.join('\n'));
        // The line of the definition, whether anything on the page uses it.
        assert.ok(
          errors[0].startsWith(
            `01-intro/${file}:7: reference-style definition ${address} resolves ` +
              'outside course/',
          ),
          errors[0],
        );
      });
    }
  }

  it('names the line of the definition beside a link with that address', (t) => {
    const body = '[a][r] ![b](../../key.png)\n\nMore.\n\n[r]: ../../key.png';
    const { errors } = validate(t, body);
    assert.match(errors.join('\n'), /01-one\.md:9: reference-style definition/);
  });

  it('names the line of one that nothing uses, each its own', (t) => {
    const body =
      'A paragraph\nof two lines, with [a][r].\n\n' +
      '[r]: ../../key.png\n[s]: ../../sources/key.pdf\n\n' +
      '> [t]: ../../secret.md';
    for (const text of [body, body.replaceAll('\n', '\r\n')]) {
      const { errors } = validate(t, text);
      assert.deepEqual(
        errors.map(
          (line) => /^[^ ]+ reference-style definition [^ ]+/.exec(line)[0],
        ),
        [
          '01-intro/01-one.md:8: reference-style definition ../../key.png',
          '01-intro/01-one.md:9: reference-style definition ../../sources/key.pdf',
          '01-intro/01-one.md:11: reference-style definition ../../secret.md',
        ],
      );
    }
  });

  it('names the first line of an address that two definitions have', (t) => {
    const body = 'Hi\n\n[r]: ../../key.png\n\n[s]: ../../key.png';
    const { errors } = validate(t, body);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /01-one\.md:7: reference-style definition/);
  });

  it('says nothing of a definition in an .mdx page the build takes', (t) => {
    const body =
      'Hi\n\n[a]: 09-gone.md\n[b]: _files/no.png\n[c]: ../02-next/\n[d]: ../';
    const { errors, warnings } = validate(t, body, '05-more.mdx');
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1, warnings.join('\n'));
  });

  it('is an error when it leads to a page that is not there', (t) => {
    const { errors } = validate(t, '[a][r]\n\n[r]: 09-gone.md#part');
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /broken link to "09-gone\.md#part" \(resolved: /);
  });

  it('names a page in other capitals', (t) => {
    const { errors } = validate(t, '[a][r]\n\n[r]: 02-Other.md');
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /"02-Other\.md" has other capitals/);
  });

  it('passes to a page, which the website follows', (t) => {
    const body =
      '[a][r] and [b][s] and [t]\n\n' +
      '[r]: 02-other.md\n[s]: ../02-next/01-three.md#hi\n[t]: ./02-other.md';
    const { errors, warnings } = validate(t, body);
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('passes with the `&` of a name typed as `&amp;`, as inline', (t) => {
    for (const body of [
      '[a](05-r&amp;d.md) ![b](_files/r&amp;d.png)',
      '[a][r] ![b][s]\n\n[r]: 05-r&amp;d.md\n[s]: <_files/r&#38;d.png>',
    ]) {
      assert.deepEqual(validate(t, body, '01-one.md', WEBSITE), {
        errors: [],
        warnings: [],
      });
    }
  });

  it('passes with a letter typed by its name in HTML, as inline', (t) => {
    const at = '_files/caf&eacute;.png';
    for (const body of [
      `![a](${at}) [b](${at}) <img src="${at}" alt="c">`,
      `![a][r]\n\n[r]: ${at}`,
    ]) {
      assert.deepEqual(validate(t, body, '01-one.md', WEBSITE), {
        errors: [],
        warnings: [],
      });
    }
  });

  it('names the page that is not there by its name', (t) => {
    const { errors } = validate(t, '[a][r]\n\n[r]: gone&amp;d.md');
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /broken link to "gone&d\.md"/);
  });

  it('warns for one that leads to an .mdx page, as for an inline one', (t) => {
    const { errors, warnings } = validate(t, '[a][r]\n\n[r]: 03-tabs.mdx');
    assert.deepEqual(errors, []);
    assert.equal(
      warnings.filter((line) => /links to an \.mdx page/.test(line)).length,
      1,
      warnings.join('\n'),
    );
  });

  it('is read in an .mdx page as well', (t) => {
    const { errors } = validate(
      t,
      '[a][r] and [b][s] and ![c][i]\n\n' +
        '[r]: _files/plan.pdf\n[s]: 09-gone.md\n[i]: _files/pic.png',
      '05-more.mdx',
    );
    assert.equal(errors.length, 2, errors.join('\n'));
    assert.match(errors[0], /05-more\.mdx: broken link to "_files\/plan\.pdf"/);
    assert.match(errors[1], /05-more\.mdx: broken link to "09-gone\.md"/);
  });

  for (const [what, body] of [
    ['an image, which the website shows', '![a][r]\n\n[r]: _files/pic.png'],
    ['a definition nothing uses', 'Text\n\n[r]: _files/plan.pdf'],
  ]) {
    // A push sends the image as it sends an inline one, and nothing of a
    // definition that no link and no image uses.
    it(`has no warning that it will not sync for ${what}`, (t) => {
      const { errors, warnings } = validate(t, body);
      assert.deepEqual(errors, []);
      assert.deepEqual(
        warnings.filter((line) => /will not sync/.test(line)),
        [],
      );
    });
  }

  for (const [what, body] of [
    ['an address on the web', '[a][r]\n\n[r]: https://example.org/plan.pdf'],
    ['a mail address', '[a][r]\n\n[r]: mailto:me@example.org'],
    ['a place in the page', '[a][r]\n\n[r]: #part'],
    ['a reference in code', '`[a][r]`\n\n    [r]: _files/plan.pdf'],
    ['a link written inline', '[a](_files/plan.pdf)'],
  ]) {
    it(`says nothing about ${what}`, (t) => {
      const { errors, warnings } = validate(t, body);
      assert.deepEqual(errors, []);
      assert.deepEqual(warnings, []);
    });
  }
});
