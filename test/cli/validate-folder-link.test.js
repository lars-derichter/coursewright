const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * A link to a folder of the course. What each comes to was read off builds with
 * Docusaurus 3.10, which takes such a link for an address of the website: it
 * stops unless a page has that address. A folder with a number has none under
 * its name, since the website drops the number.
 */

const TREE = {
  'course/index.md': '---\ntitle: Home\nslug: /\n---\n\nHi\n',
  'course/02-next/01-my three.md': page('Three'),
  'course/02-next/02-sub/01-deep.md': page('Deep'),
  'course/03-own/index.md': page('Own'),
  'course/plain/index.md': page('Plain'),
  'course/empty/_files/a.txt': 'a',
  'course/01-a/_files/a.txt': 'b',
  'course/v1.2/01-x.md': page('X'),
};

const validate = (t, body, file = '01-one.md') => {
  const { output } = cliProject(t, {
    ...TREE,
    [`course/01-a/${file}`]: page('One', body),
  }).run('validate');
  return output
    .split('\n')
    .filter((line) => line.includes('✗ ') && line.includes(` 01-a/${file}:`));
};

const FORMS = {
  inline: (address) => `[s](${address})`,
  'behind a reference': (address) => `[s][r]\n\n[r]: ${address}`,
  'in a tag': (address) => `<a href="${address}">s</a>`,
};

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

for (const [form, write] of Object.entries(FORMS)) {
  describe(`validate: a link to a folder, ${form}`, () => {
    for (const [address, instead] of [
      ['../02-next/', '[text](../02-next/01-my%20three.md)'],
      ['../02-next', '[text](../02-next/01-my%20three.md)'],
      ['../02-next/02-sub/#part', '[text](../02-next/02-sub/01-deep.md)'],
      ['../03-own/?q=1', '[text](../03-own/index.md)'],
      ['../v1.2/', '[text](../v1.2/01-x.md)'],
      ['./', '[text](01-one.md)'],
      ['_files/', 'a file in it.'],
    ]) {
      it(`is an error that says what to link to: ${address}`, (t) => {
        const errors = validate(t, write(address));
        assert.equal(errors.length, 1, errors.join('\n'));
        assert.ok(
          errors[0].includes(`broken link to "${address}": that is a folder`),
          errors[0],
        );
        assert.ok(errors[0].includes(instead), errors[0]);
      });
    }

    for (const address of ['../', '..', '../plain/', '../plain']) {
      it(`passes where a page has that address: ${address}`, (t) => {
        assert.deepEqual(validate(t, write(address)), []);
      });
    }

    it('names a folder in other capitals', (t) => {
      const errors = validate(t, write('../02-Next/'));
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.match(
        errors[0],
        /"\.\.\/02-Next\/" has other capitals than the name on disk, 02-next\. .* Write it as \.\.\/02-next\/$/,
      );
    });
  });
}

describe('validate: the other ways to name a folder', () => {
  for (const [what, body] of [
    ['an inline image', '![s](../02-next/)'],
    ['an image behind a reference', '![s][r]\n\n[r]: ../02-next/'],
  ]) {
    it(`is an error for ${what}`, (t) => {
      const errors = validate(t, body);
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.match(errors[0], /"\.\.\/02-next\/" is a folder and no image/);
    });
  }

  for (const [what, body, file] of [
    ['an image in a tag', '<img src="../02-next/">'],
    ['a new tab', '<a href="../02-next/" target="_blank">s</a>'],
    ['a definition nothing uses', 'Hi\n\n[r]: ../02-next/'],
    ['code', '`[s](../02-next/)`'],
    ['a tag in an .mdx page', '<a href="../02-next/">s</a>', '01-one.mdx'],
  ]) {
    it(`says nothing where the build does not stop: ${what}`, (t) => {
      assert.deepEqual(validate(t, body, file), []);
    });
  }

  it('is an error in an .mdx page', (t) => {
    const errors = validate(t, '[s](../02-next/)', '01-one.mdx');
    assert.equal(errors.length, 1, errors.join('\n'));
  });
});

it('a push does not refuse a page for a link to course/ itself', async (t) => {
  const course = filesCourse(t, { '01-a/01-one.md': page('One', '[h](../)') });
  const output = await course.run('push');
  assert.doesNotMatch(output, /resolves outside course/);
  assert.match(course.canvas.page('one').body, /href="\.\.\/"/);
});
