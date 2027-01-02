const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');

const {
  siteValueProblems,
  _blockOf,
} = require('../../cli/validate-site-values');
const { parseFrontmatter } = require('../../lib/convert/frontmatter');
const { cliProject, page } = require('../helpers/cli-project');
const { tempDir } = require('../helpers/temp-dir');

/**
 * A value in the frontmatter that the website reads in another way than the
 * commands. Read off a build with Docusaurus 3.10, a push and a PDF: a page
 * with `title: 1:30` was "1:30" on the website and 90 on Canvas and in the PDF,
 * and one with `title: 010` was 10 and 8.
 */

const FILE = '01-a/02-two.md';

/** What `validate` has to say of one page with this block. */
async function problemsOf(block) {
  const courseDir = tempDir('cw-values-');
  const file = path.join(courseDir, ...FILE.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `---\n${block}\n---\n\nText\n`);
  return siteValueProblems(courseDir);
}

describe('validate: a value the website reads in another way', () => {
  for (const [value, site, ours] of [
    ['1:30', 'the text "1:30"', 'the number 90'],
    ['010', 'the number 10', 'the number 8'],
    ['0o10', 'the number 8', 'the text "0o10"'],
    ['1_000', 'the text "1_000"', 'the number 1000'],
    ['08', 'the number 8', 'the text "08"'],
    ['1e400', 'the text "1e400"', 'the number Infinity'],
  ]) {
    it(`names \`${value}\`, its line and both readings`, async () => {
      const block = `# A comment with ${value}\n\n\n\ntitle: ${value}`;
      const { errors, warnings } = await problemsOf(block);
      assert.deepEqual(errors, []);
      assert.equal(warnings.length, 1);
      assert.ok(
        warnings[0].startsWith(
          `${FILE}:6: the website reads \`${value}\` as ${site}; a sync, an export and every other command read it as ${ours}. Put it in quotes, \`"${value}"\`,`,
        ),
        warnings[0],
      );
      assert.equal(
        warnings[0].endsWith(' For a number, write 10.'),
        value === '010',
      );
    });
  }

  it('names a value in a list, in a mapping and in front of a comment', async () => {
    const { warnings } = await problemsOf(
      'title: "1:30"\ntags: [1:30, a]\nlist:\n  - b\n  - 010 # 1_000\nmore: { at: 12:30 }',
    );
    assert.deepEqual(
      warnings.map((line) => /^(\S+): the website reads (\S+)/.exec(line)[0]),
      [
        `${FILE}:3: the website reads \`1:30\``,
        `${FILE}:6: the website reads \`010\``,
        `${FILE}:7: the website reads \`12:30\``,
      ],
    );
  });

  for (const block of [
    'title: "1:30"',
    "title: '010'",
    'title: At 1:30 in room 010',
    'title: Loops # 1_000',
    'title: |\n  1:30\n  010',
    'title: 2026-01-02\nposition: 10\npublished: false\ndraft: no',
    'title: 1:3a',
  ]) {
    it(`says nothing of ${JSON.stringify(block)}`, async () => {
      assert.deepEqual(await problemsOf(block), {
        errors: [],
        warnings: [],
      });
    });
  }

  it('names a key that only one of them finds', async () => {
    // To YAML 1.1 this is the key `draft`; to the website, a mapping as a key.
    const { warnings } = await problemsOf('title: A\n? &k draft: true');
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0],
      /^01-a\/02-two\.md: the website reads `draft` in the frontmatter as nothing; .* as `true`\./,
    );
  });

  for (const [what, block, line] of [
    ['a tab in front of a key', 'title: A\n\n\n\n\tdraft: no', 6],
    ['two commas in a list', 'title: A\ntags: [a, , b]', 3],
  ]) {
    it(`is an error for ${what}, which stops the build`, async () => {
      const { errors, warnings } = await problemsOf(block);
      assert.deepEqual(warnings, []);
      assert.equal(errors.length, 1);
      assert.ok(
        errors[0].startsWith(
          `${FILE}:${line}: the website cannot read the frontmatter, and its build stops on this page (`,
        ),
        errors[0],
      );
    });
  }

  it('leaves a block that no command can read to the error it has', async () => {
    for (const block of ['title: a: b', 'title:Loops']) {
      assert.deepEqual(await problemsOf(block), {
        errors: [],
        warnings: [],
      });
    }
  });

  it('names no more than ten values of one page one by one', async () => {
    const list = Array.from({ length: 300 }, (_, i) => `  - ${i + 1}:30`);
    const { warnings } = await problemsOf(`tags:\n${list.join('\n')}`);
    assert.equal(warnings.length, 11);
    assert.match(warnings[10], /the website reads `tags`/);
    assert.ok(warnings[10].length < 400, 'and the last one is no long list');
  });

  it('hands on no long run of blank lines', () => {
    // The website's reader takes the square of their number.
    const block = _blockOf(`---\ntitle: A\n${'\n'.repeat(40000)}b: 010\n---\n`);
    assert.deepEqual(
      block.map(({ number }) => number),
      [2, 3, 4, 40003],
    );
  });

  // Every text of up to three of these signs, as a title. What the two readers
  // take for different values has to be named, and nothing else.
  it('finds every scalar the two read differently, and no other', async () => {
    const signs = [...'018_:.-+xobeE'];
    const words = signs.flatMap((a) => [
      a,
      ...signs.flatMap((b) => [a + b, ...signs.map((c) => a + b + c)]),
    ]);
    const courseDir = tempDir('cw-values-');
    const expected = [];
    fs.mkdirSync(path.join(courseDir, '01-a'));
    for (const [i, word] of words.entries()) {
      const text = `---\ntitle: ${word}\n---\n`;
      let ours;
      try {
        ours = parseFrontmatter(text).data;
      } catch {
        continue;
      }
      const { frontMatter } = await DEFAULT_PARSE_FRONT_MATTER({
        fileContent: text,
      });
      const file = `01-a/${String(i).padStart(4, '0')}.md`;
      fs.writeFileSync(path.join(courseDir, ...file.split('/')), text);
      const same =
        ours.title === frontMatter.title ||
        isDeepStrictEqual(ours, frontMatter);
      if (!same) expected.push(`${file}:2: the website reads \`${word}\``);
    }
    const { errors, warnings } = await siteValueProblems(courseDir);
    assert.deepEqual(errors, []);
    assert.deepEqual(
      warnings.map((line) => line.split(' as ')[0]),
      expected,
    );
    assert.ok(expected.length >= 30, `only ${expected.length} differ`);
  });
});

describe('validate: the values of a whole course', () => {
  it('prints them as warnings, and a page the build stops on as an error', (t) => {
    const files = { 'course/index.md': page('Home') };
    const warned = cliProject(t, {
      ...files,
      'course/01-a/02-two.md': '---\ntitle: 1:30\n---\n\nText\n',
    }).run('validate');
    assert.equal(warned.status, 0, warned.output);
    assert.match(warned.output, /⚠ 01-a\/02-two\.md:2: the website reads/);
    const stopped = cliProject(t, {
      ...files,
      'course/01-a/02-two.md': '---\ntitle: A\n\tdraft: no\n---\n\nText\n',
    }).run('validate');
    assert.equal(stopped.status, 1, stopped.output);
    assert.match(stopped.output, /✗ 01-a\/02-two\.md:3: the website cannot/);
  });
});

describe('validate: a page the website does not have', () => {
  it('is not read, whatever its frontmatter', async () => {
    // Nested deeper than a module goes: on no website and in no sync, so
    // "its build stops on this page" was false of it.
    const courseDir = tempDir('cw-values-');
    for (const file of ['01-a/sub/02-two.md', '01-a/sub/deep/03-three.md']) {
      fs.mkdirSync(path.join(courseDir, path.dirname(file)), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(courseDir, file),
        '---\ntitle: 1:30\nlist:\n\t- a\n---\n\nText\n',
      );
    }
    const { errors, warnings } = await siteValueProblems(courseDir);
    assert.deepEqual(warnings, []);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(
      errors[0],
      /^01-a\/sub\/02-two\.md:4: the website cannot read/,
    );
  });
});

describe('validate: without the reader of the website', () => {
  /** A course with a value the two read differently and a block one refuses. */
  function course() {
    const courseDir = tempDir('cw-values-');
    fs.mkdirSync(path.join(courseDir, '01-a'));
    for (const [name, block] of [
      ['01-one.md', 'title: 1:30'],
      ['02-two.md', 'title: Two\nlist:\n\t- a'],
      ['03-three.md', 'title: Three'],
    ]) {
      fs.writeFileSync(
        path.join(courseDir, '01-a', name),
        `---\n${block}\n---\n\nText\n`,
      );
    }
    return courseDir;
  }
  const ONCE =
    /^The frontmatter was not held against the reader of the website \(.+\)\. This run does not name a value /;

  for (const [what, load, detail] of [
    [
      'a package that cannot be loaded',
      () => {
        const err = new Error(
          "Cannot find module '@docusaurus/utils'\nRequire stack:\n- x",
        );
        err.code = 'MODULE_NOT_FOUND';
        throw err;
      },
      "(@docusaurus/utils could not be loaded: Cannot find module '@docusaurus/utils')",
    ],
    [
      'a Docusaurus without the function',
      () => undefined,
      '(@docusaurus/utils has no DEFAULT_PARSE_FRONT_MATTER)',
    ],
    [
      'a reader that fails on something that is no YAML',
      () => async () => {
        throw new TypeError('matter is not a function');
      },
      '(its reader failed: matter is not a function)',
    ],
    [
      'a reader that answers in another shape',
      () => async () => ({ data: {} }),
      '(its reader gave no frontmatter)',
    ],
  ]) {
    it(`warns once and fails nothing for ${what}`, async () => {
      const { errors, warnings } = await siteValueProblems(course(), { load });
      assert.deepEqual(errors, []);
      assert.equal(warnings.length, 1, warnings.join('\n'));
      assert.match(warnings[0], ONCE);
      assert.ok(warnings[0].includes(detail), warnings[0]);
    });
  }

  it('says nothing of it in a course without frontmatter to read', async () => {
    const courseDir = tempDir('cw-values-');
    fs.mkdirSync(path.join(courseDir, '01-a'));
    fs.writeFileSync(path.join(courseDir, '01-a', '01-one.md'), 'Text\n');
    const load = () => {
      throw new Error('never asked');
    };
    assert.deepEqual(await siteValueProblems(courseDir, { load }), {
      errors: [],
      warnings: [],
    });
  });

  it('names both with the reader Docusaurus has, each time it is asked', async () => {
    // Twice in one process, and once more without a reader in between: the
    // gray-matter of Docusaurus answers a text it refused before with no keys.
    const first = await siteValueProblems(course());
    assert.equal(first.errors.length, 1, first.errors.join('\n'));
    assert.match(
      first.errors[0],
      /^01-a\/02-two\.md:4: the website cannot read/,
    );
    assert.equal(first.warnings.length, 1, first.warnings.join('\n'));
    assert.match(
      first.warnings[0],
      /^01-a\/01-one\.md:2: the website reads `1:30`/,
    );
    const load = () => undefined;
    assert.match(
      (await siteValueProblems(course(), { load })).warnings[0],
      ONCE,
    );
    assert.deepEqual(await siteValueProblems(course()), first);
    assert.match(
      (await siteValueProblems(course(), { load })).warnings[0],
      ONCE,
    );
  });
});
