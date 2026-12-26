const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * A link to what only the website has a page for: a push says so and leaves the
 * link as it is written, and `validate` says the same in the same words.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const TREE = {
  'index.md': page('Home'),
  'LICENSE.md': page('Licence'),
  'extra/index.md': page('Extra'),
  '01-a/02-tabs.mdx': page('Tabs'),
  '01-a/_files/a.txt': 'a',
};
const PAGE = '01-a/01-one.md';

const pushed = async (t, body, more = {}) => {
  const course = filesCourse(t, {
    ...TREE,
    ...more,
    [PAGE]: page('One', body),
  });
  const output = await course.run('push');
  const said = output
    .split('\n')
    .filter((line) => /^ *\[sync\] |not found/.test(line))
    .map((line) => line.trim());
  return { course, output, said };
};

/** What `validate` warns about the page, past its name. */
const validated = (t, body) => {
  const files = Object.entries({ ...TREE, [PAGE]: page('One', body) });
  const { output } = cliProject(
    t,
    Object.fromEntries(files.map(([name, text]) => [`course/${name}`, text])),
  ).run('validate');
  return output
    .split('\n')
    .filter((line) => line.includes(`⚠ ${PAGE}: links to `))
    .map((line) => line.trim().replace('⚠ ', ''));
};

/** The pages the last run wrote, in order: `POST One`. */
const pagesSent = (course) =>
  course.canvas
    .writes()
    .filter(({ url }) => /\/pages(\/|$)/.test(new URL(url).pathname))
    .map(({ method, body }) => `${method} ${body.wiki_page.title}`);

describe('a push of a page that links to what only the website has', () => {
  for (const [what, body, kind, address] of [
    ['course/ itself', '[h](../)', 'a folder', '../'],
    ['course/ without a slash', '[h](..)', 'a folder', '..'],
    ['a folder with a page', '[h](../extra/#x)', 'a folder', '../extra/#x'],
    ['a folder in a tag', '<a href="../extra/">h</a>', 'a folder', '../extra/'],
    [
      'a folder in a tag for a new tab',
      '<a href="../extra/" target="_blank">h</a>',
      'a folder',
      '../extra/',
    ],
    ['a folder behind a reference', '[h][r]\n\n[r]: ../', 'a folder', '../'],
    [
      'the home page',
      '[h](../index.md)',
      'a page outside the modules',
      '../index.md',
    ],
    [
      'another page beside the modules',
      '[h](../LICENSE.md#x)',
      'a page outside the modules',
      '../LICENSE.md#x',
    ],
    ['an .mdx page', '[h](02-tabs.mdx)', 'an .mdx page', '02-tabs.mdx'],
  ]) {
    it(`says so in one line, as validate does: ${what}`, async (t) => {
      const { course, output, said } = await pushed(t, body);
      assert.equal(said.length, 1, output);
      assert.ok(said[0].startsWith(`[sync] ${PAGE}: links to ${kind}, `));
      assert.ok(said[0].includes(` (${address}). `), said[0]);
      assert.match(said[0], /left as written and leads nowhere/);
      assert.deepEqual(validated(t, body), [said[0].replace('[sync] ', '')]);
      const { body: sent } = course.canvas.page('one');
      assert.ok(sent.includes(`href="${address}"`), sent);
      assert.deepEqual(course.canvas.uploads, []);
    });
  }

  // A link to a page that is still to be made is filled in at the end of the
  // run, by a second write of the page. No run makes a page for this one.
  it('writes the page once: the home page', async (t) => {
    const { course, output } = await pushed(t, '[h](../index.md)');
    assert.deepEqual(pagesSent(course), ['POST Extra', 'POST One'], output);
    course.write(PAGE, page('One', '[h](../index.md) and more'));
    await course.run('push');
    assert.deepEqual(pagesSent(course), ['PUT One']);
  });

  it('still writes a page again for a link to a page made after it', async (t) => {
    const { course, output } = await pushed(
      t,
      '[h](../index.md) [t](03-two.md)',
      {
        '01-a/03-two.md': page('Two'),
      },
    );
    assert.deepEqual(
      pagesSent(course).filter((sent) => sent.endsWith(' One')),
      ['POST One', 'PUT One'],
      output,
    );
    assert.match(course.canvas.page('one').body, /href="[^"]*\/pages\/two"/);
  });

  it('names the links of one kind together, and each once', async (t) => {
    const { said, output } = await pushed(
      t,
      '[a](../) [b](../extra/) [c](../) [d](../index.md)',
    );
    assert.equal(said.length, 2, output);
    assert.ok(said.some((line) => line.includes(' (../, ../extra/). ')));
    assert.ok(said.some((line) => line.includes(' (../index.md). ')));
  });

  it('does not say that the website has a page for a folder without one', async (t) => {
    // `validate` gives an error for it, since the website build stops on it.
    const { said, output } = await pushed(t, '[a](../02-b/)', {
      '02-b/01-x.md': page('X'),
    });
    assert.equal(said.length, 1, output);
    assert.match(said[0], /links to a folder, which only the website can have/);
  });

  it('still names a file that is not there, and an image that is a folder', async (t) => {
    const { said, output } = await pushed(
      t,
      '[a](_files/b.txt) [b](../gone/) ![c](../extra/)',
    );
    assert.deepEqual(
      said.sort(),
      [
        '[sync] Referenced file not found: 01-a/_files/b.txt',
        '[sync] Referenced file not found: extra/',
        '[sync] Referenced file not found: gone/',
      ],
      output,
    );
  });

  it('says nothing of a link to a page of the course or a part of this one', async (t) => {
    const { said, output } = await pushed(
      t,
      '[a](03-two.md) [b](#x) [c](?q) [d](https://example.org/) `[e](../)`',
      { '01-a/03-two.md': page('Two') },
    );
    assert.deepEqual(said, [], output);
  });
});
