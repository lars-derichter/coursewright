const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * An address in other capitals than the file it names (defect h of the review
 * of phase 6). macOS and Windows open it all the same; the website is built on
 * Linux, and a Canvas file name counts its capitals. `validate` compares with
 * the names the folder has, so these tests read the same on every system.
 */

const TREE = {
  'course/01-a/02-two.md': page('Two', 'Hi'),
  'course/01-a/03-tabs.mdx': page('Tabs', 'Hi'),
  'course/01-a/_files/photo.jpg': 'jpg',
  'course/01-a/_files/Sub/plan.pdf': 'pdf',
  'course/02-b/_files/other.jpg': 'jpg',
  'course/01-a/_files/my pic.jpg': 'jpg',
  'static/Docs/Upper.PDF': 'pdf',
  'static/Docs/Upper case.PDF': 'pdf',
};

const validate = (t, body, more = {}) =>
  cliProject(t, {
    ...TREE,
    'course/01-a/01-one.md': page('One', body),
    ...more,
  }).run('validate');

describe('validate: the case of an address', () => {
  for (const [body, written, onDisk, typed] of [
    [
      '![p](_files/Photo.JPG)',
      '_files/Photo.JPG',
      '01-a/_files/photo.jpg',
      '_files/photo.jpg',
    ],
    [
      '![p](_Files/photo.jpg)',
      '_Files/photo.jpg',
      '01-a/_files/photo.jpg',
      '_files/photo.jpg',
    ],
    [
      '![p](_files/My%20Pic.jpg)',
      '_files/My%20Pic.jpg',
      '01-a/_files/my pic.jpg',
      '_files/my%20pic.jpg',
    ],
    [
      '<a href="_files/sub/plan.pdf?x=1">p</a>',
      '_files/sub/plan.pdf?x=1',
      '01-a/_files/Sub/plan.pdf',
      '_files/Sub/plan.pdf',
    ],
    [
      '![p](../02-B/_files/other.jpg)',
      '../02-B/_files/other.jpg',
      '02-b/_files/other.jpg',
      '../02-b/_files/other.jpg',
    ],
    ['[p](02-Two.md)', '02-Two.md', '01-a/02-two.md', '02-two.md'],
    ['[p](03-Tabs.mdx#a)', '03-Tabs.mdx#a', '01-a/03-tabs.mdx', '03-tabs.mdx'],
    [
      '[p](/Docs/upper%20case.pdf)',
      '/Docs/upper%20case.pdf',
      '/Docs/Upper case.PDF',
      '/Docs/Upper%20case.PDF',
    ],
    [
      '<img src="/docs/Upper.PDF">',
      '/docs/Upper.PDF',
      '/Docs/Upper.PDF',
      '/Docs/Upper.PDF',
    ],
    [
      '[p](/01-A/02-two.md)',
      '/01-A/02-two.md',
      '/01-a/02-two.md',
      '/01-a/02-two.md',
    ],
    [
      '[p](@site/static/docs/Upper.PDF)',
      '@site/static/docs/Upper.PDF',
      '@site/static/Docs/Upper.PDF',
      '@site/static/Docs/Upper.PDF',
    ],
  ]) {
    it(`is an error in ${body}, with the address to type`, (t) => {
      const { status, output } = validate(t, body);
      assert.equal(status, 1, output);
      const said = output.split('\n').filter((line) => /capitals/.test(line));
      assert.equal(said.length, 1, output);
      assert.ok(
        said[0].includes(
          `"${written}" has other capitals than the file, which is ${onDisk}. `,
        ),
        said[0],
      );
      assert.ok(said[0].endsWith(` Write it as ${typed}`), said[0]);
      assert.doesNotMatch(output, /not found|broken link/);
      assert.match(output, /\b1 error/);
      // What it says to type is right.
      const again = validate(t, body.replace(written, typed));
      assert.equal(again.status, 0, again.output);
    });
  }

  it('is an error in a file_ref and in a quiz_ref', (t) => {
    const { status, output } = validate(t, 'Hi', {
      'course/01-a/04-file.md':
        '---\ntitle: F\ncanvas_type: file\nfile_ref: _files/Photo.jpg\n---\n',
      'course/01-a/05-quiz.md':
        '---\ntitle: Q\ncanvas_type: quiz\nquiz_ref: evaluations/Q.zip\n---\n',
      'evaluations/q.zip': 'zip',
    });
    assert.equal(status, 1, output);
    assert.match(
      output,
      /04-file\.md: .*"_files\/Photo\.jpg" has .* Write it as _files\/photo\.jpg\n/,
    );
    assert.match(
      output,
      /05-quiz\.md: .*"evaluations\/Q\.zip" has .* Write it as evaluations\/q\.zip\n/,
    );
  });

  it('says nothing about the spelling the disk has', (t) => {
    const { status, output } = validate(
      t,
      '![p](_files/photo.jpg) [q](_files/Sub/plan.pdf) [r](02-two.md) ' +
        '[s](../01-a/_files/photo.jpg) [t](/Docs/Upper.PDF)',
    );
    assert.equal(status, 0, output);
    assert.doesNotMatch(output, /capitals/);
  });

  it('still calls a file that is not there missing', (t) => {
    const { output } = validate(t, '![p](_files/gone.jpg) [q](/gone.pdf)');
    assert.match(output, /referenced file not found: 01-a\/_files\/gone\.jpg/);
    assert.match(output, /static\/ has no gone\.pdf/);
  });
});

describe('the reader of names on disk', () => {
  it('reads a folder once', (t) => {
    const { diskNames } = require('../../lib/paths/disk-names');
    const { dir } = cliProject(t, TREE);
    const read = t.mock.method(fs, 'readdirSync');
    const names = diskNames();
    const root = `${dir}/course`;
    for (let i = 0; i < 5; i++) {
      assert.equal(
        names(root, '01-a/_files/PHOTO.jpg'),
        '01-a/_files/photo.jpg',
      );
      assert.equal(names(root, '01-a/_files/gone.jpg'), null);
    }
    assert.equal(read.mock.callCount(), 3);
  });
});
