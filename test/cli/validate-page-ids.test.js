const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { idOf } = require('../../lib/convert/site-routes');
const { cliProject, page } = require('../helpers/cli-project');

/**
 * Pages the website cannot tell apart, because it knows a page by its path
 * without the numbers. Read off builds with Docusaurus 3.10: where `validate`
 * gives an error here, the build stopped with "The docs plugin found docs
 * sharing the same id", and where it says nothing the build passed.
 */

const TREE = {
  'course/01-a/_category_.json': '{"customProps":{"published":true}}',
  'course/01-a/01-one.md': page('One'),
};

const keyed = (title, ...lines) =>
  ['---', `title: ${title}`, ...lines, '---', '', 'Text', ''].join('\n');

const validate = (t, files) => {
  const { status, output } = cliProject(t, { ...TREE, ...files }).run(
    'validate',
  );
  const lines = (mark) =>
    output
      .split('\n')
      .filter((line) => line.includes(mark) && line.includes('same one'))
      .map((line) => line.trim());
  return { status, output, errors: lines('✗'), warnings: lines('⚠') };
};

describe('what the website knows a page by', () => {
  for (const [file, data, id] of [
    ['index.md', {}, 'index'],
    ['01-a/37-pub.md', {}, 'a/pub'],
    ['01-a/38-pub.mdx', {}, 'a/pub'],
    ['01-a/pub.md', {}, 'a/pub'],
    ['01-a/02-s/03-in.md', {}, 'a/s/in'],
    ['01-a/37-pub.md', { id: 'other' }, 'a/other'],
    ['01-a/37-pub.md', { slug: '/elsewhere' }, 'a/pub'],
    ['2021-11-news/1.2-notes.md', {}, '2021-11-news/1.2-notes'],
    ['01-a/3. a page.md', {}, 'a/a page'],
  ]) {
    it(`${file} ${JSON.stringify(data)}`, () => {
      assert.equal(idOf(file, data), id);
    });
  }
});

describe('validate: two pages the website has one name for', () => {
  for (const [what, files, pages, id] of [
    [
      'names that differ in the number alone',
      {
        'course/01-a/37-pub.md': page('Pub'),
        'course/01-a/38-pub.md': page('Pub again'),
      },
      '01-a/37-pub.md and 01-a/38-pub.md',
      'a/pub',
    ],
    [
      'one of them unpublished',
      {
        'course/01-a/37-pub.md': page('Pub'),
        'course/01-a/38-pub.md': keyed('Pub again', 'published: false'),
      },
      '01-a/37-pub.md and 01-a/38-pub.md',
      'a/pub',
    ],
    [
      'one of them a draft',
      {
        'course/01-a/37-pub.md': page('Pub'),
        'course/01-a/38-pub.md': keyed('Pub again', 'draft: true'),
      },
      '01-a/37-pub.md and 01-a/38-pub.md',
      'a/pub',
    ],
    [
      'two modules whose names differ in the number alone',
      {
        'course/02-a/_category_.json': TREE['course/01-a/_category_.json'],
        'course/02-a/01-one.md': page('One again'),
      },
      '01-a/01-one.md and 02-a/01-one.md',
      'a/one',
    ],
    [
      'two subsections whose names differ in the number alone',
      {
        'course/01-a/02-s/01-in.md': page('In'),
        'course/01-a/03-s/01-in.md': page('In again'),
      },
      '01-a/02-s/01-in.md and 01-a/03-s/01-in.md',
      'a/s/in',
    ],
    [
      'a .md and an .mdx page',
      {
        'course/01-a/02-pub.md': page('Pub'),
        'course/01-a/03-pub.mdx': page('Pub again'),
      },
      '01-a/02-pub.md and 01-a/03-pub.mdx',
      'a/pub',
    ],
    [
      'a name with a number and the same without',
      {
        'course/01-a/02-pub.md': page('Pub'),
        'course/01-a/pub.md': page('Pub again'),
      },
      '01-a/02-pub.md and 01-a/pub.md',
      'a/pub',
    ],
    [
      'an `id` that is the name of another page',
      {
        'course/01-a/02-two.md': page('Two'),
        'course/01-a/03-three.md': keyed('Three', 'id: two'),
      },
      '01-a/02-two.md and 01-a/03-three.md',
      'a/two',
    ],
  ]) {
    it(`is an error: ${what}`, (t) => {
      const { status, errors, output } = validate(t, files);
      assert.equal(status, 1, output);
      assert.deepEqual(
        errors,
        [
          `✗ ${pages}: the website knows a page by its path without the ` +
            `numbers, and these have the same one (${id}), so its build ` +
            'stops. Give one of them another name, in the part after the ' +
            'number.',
        ],
        output,
      );
    });
  }

  for (const [what, files] of [
    [
      'the same name in two folders',
      {
        'course/02-b/_category_.json': TREE['course/01-a/_category_.json'],
        'course/02-b/01-one.md': page('One again'),
      },
    ],
    [
      'an `id` of its own for one of the two',
      {
        'course/01-a/37-pub.md': page('Pub'),
        'course/01-a/38-pub.md': keyed('Pub again', 'id: pub-again'),
      },
    ],
    [
      'two pages too deep for the website to have',
      {
        'course/01-a/02-s/01-t/01-in.md': page('In'),
        'course/01-a/02-s/02-t/01-in.md': page('In again'),
      },
    ],
    [
      'two files that are no pages',
      { 'course/01-a/02-data.csv': 'a', 'course/01-a/03-data.csv': 'b' },
    ],
  ]) {
    it(`says nothing of ${what}`, (t) => {
      const { errors, warnings, output } = validate(t, files);
      assert.deepEqual([...errors, ...warnings], [], output);
    });
  }

  it('is a warning in a project with a configuration of its own', (t) => {
    const { errors, warnings, output } = validate(t, {
      'docusaurus.config.js': 'module.exports = {};\n',
      'course/01-a/37-pub.md': page('Pub'),
      'course/01-a/38-pub.md': page('Pub again'),
    });
    assert.deepEqual(errors, [], output);
    assert.equal(warnings.length, 1, output);
    assert.match(
      warnings[0],
      /^⚠ 01-a\/37-pub\.md and 01-a\/38-pub\.md: .*\(a\/pub\), so its build stops\. Yours has a setup of its own \(docusaurus\.config\.js\): unless it keeps the numbers, give one of them another name, in the part after the number\.$/,
    );
  });

  it('is an error still in a project with pages of its own', (t) => {
    const { errors, output } = validate(t, {
      'src/pages/about.md': page('About'),
      'course/01-a/37-pub.md': page('Pub'),
      'course/01-a/38-pub.md': page('Pub again'),
    });
    assert.equal(errors.length, 1, output);
  });
});
