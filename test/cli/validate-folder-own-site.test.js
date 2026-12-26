const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * A link to a folder in a project whose website has pages `validate` does not
 * read: those of a `docusaurus.config.js` of its own, which may give any page
 * any address, and those in `src/pages`. Built with Docusaurus 3.10, a page
 * `src/pages/02-next.md` is what `[s](../02-next/)` leads to, and a
 * configuration that keeps the numbers gives `03-own/index.md` the address
 * `/03-own/`: the build takes both links, so neither can be an error.
 */

const TREE = {
  'course/index.md': '---\ntitle: Home\nslug: /\n---\n\nHi\n',
  'course/01-a/01-one.md': page('One', '[s](../02-next/) ![i](../02-next/)'),
  'course/02-next/01-three.md': page('Three'),
};

const validate = (t, files) => {
  const { status, output } = cliProject(t, { ...TREE, ...files }).run(
    'validate',
  );
  const lines = (mark) =>
    output.split('\n').filter((line) => line.includes(`${mark} 01-a/`));
  return { status, errors: lines('✗'), warnings: lines('⚠') };
};

describe('validate: a link to a folder, in a website with pages of its own', () => {
  for (const [what, files, named] of [
    [
      'a configuration of its own',
      { 'docusaurus.config.js': 'module.exports = {};\n' },
      'docusaurus.config.js',
    ],
    [
      'a configuration in TypeScript',
      { 'docusaurus.config.ts': 'export default {};\n' },
      'docusaurus.config.ts',
    ],
    ['pages in src/pages', { 'src/pages/02-next.md': '# Next\n' }, 'src/pages'],
  ]) {
    it(`is a warning that names what it did not read: ${what}`, (t) => {
      const { errors, warnings } = validate(t, files);
      const about = warnings.filter((line) => line.includes('"../02-next/"'));
      assert.equal(about.length, 1, warnings.join('\n'));
      assert.ok(about[0].includes(named), about[0]);
      assert.ok(about[0].includes('[text](../02-next/01-three.md)'), about[0]);
      // An image that is a folder stops every build.
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.match(errors[0], /is a folder and no image/);
    });
  }

  it('stays an error in a website that has none', (t) => {
    const { errors, warnings } = validate(t, {
      'src/css/own.css': 'a {}\n',
    });
    assert.equal(errors.length, 2, errors.join('\n'));
    assert.deepEqual(
      warnings.filter((line) => line.includes('02-next')),
      [],
    );
  });
});
