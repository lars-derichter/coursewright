const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { resolveRelativeLink } = require('../../lib/convert/link-resolver');
const {
  buildRenameMap,
  relinkFileRef,
  relinkMarkdown,
  relinkToc,
} = require('../../lib/convert/relink');
const { findLinksTo } = require('../../lib/convert/relink-files');
const { rewriteCrossLinks } = require('../../lib/export/preprocess');
const { cliProject, page } = require('../helpers/cli-project');

/**
 * An address with an accented letter in the other Unicode form than the file it
 * names: `é` as one character, or as an `e` with a loose accent. macOS opens
 * the one for the other, Linux and Docusaurus do not. These tests read the same
 * on every system: what a folder lists is compared, not what the disk opens.
 */

const ONE = 'caf\u00e9';
const LOOSE = 'cafe\u0301';
const FORMS = [
  ['a loose accent, to a file with one character', LOOSE, ONE],
  ['one character, to a file with a loose accent', ONE, LOOSE],
];

describe('nameIn', () => {
  it('finds a name in either form, its own first', () => {
    const { nameIn } = require('../../lib/paths/unicode-form');
    assert.equal(nameIn(new Set([ONE]), LOOSE), ONE);
    assert.equal(nameIn(new Map([[LOOSE, 1]]), ONE), LOOSE);
    assert.equal(nameIn({ [ONE]: 1, [LOOSE]: 1 }, LOOSE), LOOSE);
    assert.equal(nameIn(new Set([ONE]), 'cafe'), undefined);
    assert.equal(nameIn({}, 'constructor'), undefined);
  });
});

for (const [what, typed, named] of FORMS) {
  describe(`an address with ${what}`, () => {
    const target = `01-a/02-${named}.md`;

    it('is a link to the item in a push', () => {
      const map = new Map([[target, { canvasType: 'page', canvasId: 'c' }]]);
      const link = resolveRelativeLink(
        `02-${typed}.md#x`,
        '01-a/01-one.md',
        map,
        4,
      );
      assert.equal(link.resolved, '/courses/4/pages/c#x');
    });

    it('is a link to the page in an export, and to Canvas outside it', () => {
      const link = `[x](02-${typed}.md)`;
      const anchorFor = (p) => (p === target ? 'found' : 'other');
      assert.equal(
        rewriteCrossLinks(link, '01-a/01-one.md', {
          includedPaths: new Set([target]),
          anchorFor,
        }),
        '[x](#found)',
      );
      assert.match(
        rewriteCrossLinks(link, '01-a/01-one.md', {
          includedPaths: new Set(),
          anchorFor,
          linkMap: new Map([[target, { canvasType: 'page', canvasId: 'c' }]]),
          courseId: 4,
        }),
        /\/courses\/4\/pages\/c/,
      );
    });

    it('follows a rename of the file, and of a folder with such a name', () => {
      const { lookup, reverse } = buildRenameMap([
        [{ from: target, to: '01-a/03-tea.md' }],
        [{ from: `05-${named}`, to: '06-tea' }],
      ]);
      const body = `[x](02-${typed}.md#p) [y](../05-${typed}/_files/b.png)`;
      const { text, changed } = relinkMarkdown(
        body,
        '01-a/01-one.md',
        '01-a/01-one.md',
        lookup,
      );
      assert.equal(text, '[x](03-tea.md#p) [y](../06-tea/_files/b.png)');
      assert.equal(changed, 2);
      assert.equal(reverse('06-tea/01-x.md'), `05-${named}/01-x.md`);
      assert.equal(
        relinkFileRef(
          { file_ref: `../05-${typed}/a.pdf` },
          '01-a/01-one.md',
          '01-a/01-one.md',
          lookup,
        ),
        '../06-tea/a.pdf',
      );
      assert.equal(
        relinkToc(`- 01-a/02-${typed}.md\n`, lookup).text,
        '- 01-a/03-tea.md\n',
      );
    });

    it('is counted when the file is deleted', (t) => {
      const { dir } = cliProject(t, {
        'course/01-a/01-one.md': page('One', `[x](02-${typed}.md)`),
      });
      assert.deepEqual(findLinksTo([target], { courseDir: `${dir}/course` }), [
        { file: 'course/01-a/01-one.md', count: 1 },
      ]);
    });

    it('is an error of validate that shows both, since the build stops', (t) => {
      const { run } = cliProject(t, {
        'course/01-a/01-one.md': page(
          'One',
          `[x](02-${typed}.md) and [y][r]\n\n[r]: 03-${typed}-menu.mdx`,
        ),
        [`course/${target}`]: page('Two'),
        // Its own name: two pages with one name stop the build for another reason.
        [`course/01-a/03-${named}-menu.mdx`]: page('Three'),
      });
      const { status, output } = run('validate');
      assert.equal(status, 1, output);
      const errors = output.split('\n').filter((line) => line.includes('✗'));
      assert.equal(errors.length, 2, output);
      const escaped = (name) => (name === ONE ? 'caf\\u00e9' : 'cafe\\u0301');
      for (const [i, file] of ['02-*.md', '03-*-menu.mdx'].entries()) {
        for (const name of [typed, named]) {
          assert.ok(
            errors[i].includes(`01-a/${file.replace('*', escaped(name))}`),
            errors[i],
          );
        }
      }
      assert.doesNotMatch(output, /broken link|capitals/);
    });

    it('is a file that is there to check-links, on every system', (t) => {
      const { checkLinks } = require('../../cli/check-links');
      const { dir } = cliProject(t, {
        'course/01-a/01-one.md': page(
          'One',
          `[x](02-${typed}.md) [y](02-gone-${typed}.md)`,
        ),
        [`course/${target}`]: page('Two'),
      });
      // Linux opens a name in its own form alone.
      const { existsSync } = fs;
      t.mock.method(
        fs,
        'existsSync',
        (file) => !String(file).includes(`02-${typed}`) && existsSync(file),
      );
      const { broken } = checkLinks({ root: dir, roots: ['course'] });
      assert.deepEqual(
        broken.map((link) => link.target),
        [`02-gone-${typed}.md`],
      );
    });
  });
}
