const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');
const { backslashNote } = require('../../lib/paths/address');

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

/**
 * A link beside the page to the licence. False where none may be made, which is
 * Windows for a user without the right to.
 */
function linkBesidePage(courseDir) {
  try {
    fs.symlinkSync(
      path.join('..', 'LICENSE.md'),
      path.join(courseDir, '01-a', '04-link.md'),
    );
    return true;
  } catch (error) {
    if (error.code !== 'EPERM') throw error;
    return false;
  }
}

const pushed = async (t, body, more = {}, prepare = () => {}) => {
  const course = filesCourse(t, {
    ...TREE,
    ...more,
    [PAGE]: page('One', body),
  });
  prepare(course.path('.'));
  const output = await course.run('push');
  const said = output
    .split('\n')
    .filter((line) => /^ *\[sync\] |not found/.test(line))
    .map((line) => line.trim());
  return { course, output, said };
};

/** What `validate` warns about the page, past its name. */
const validated = (t, body, prepare = () => {}) => {
  const files = Object.entries({ ...TREE, [PAGE]: page('One', body) });
  const project = cliProject(
    t,
    Object.fromEntries(files.map(([name, text]) => [`course/${name}`, text])),
  );
  prepare(path.join(project.dir, 'course'));
  const { output } = project.run('validate');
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
    ['the root of the website', '[h](/)', 'the home page', '/'],
    ['the root in a tag', '<a href="/#x">h</a>', 'the home page', '/#x'],
  ]) {
    it(`says so in one line, as validate does: ${what}`, async (t) => {
      const { course, output, said } = await pushed(t, body);
      assert.equal(said.length, 1, output);
      assert.ok(said[0].startsWith(`[sync] ${PAGE}: links to ${kind}, `));
      assert.ok(said[0].includes(` (${address}). `), said[0]);
      assert.match(
        said[0],
        address.startsWith('/')
          ? /left as written and leads to the front page of Canvas/
          : /left as written and leads nowhere/,
      );
      assert.deepEqual(validated(t, body), [said[0].replace('[sync] ', '')]);
      const { body: sent } = course.canvas.page('one');
      // Canvas puts its own host before an address from the root.
      const kept = address.startsWith('/')
        ? `https://canvas.example.com${address}`
        : address;
      assert.ok(sent.includes(`href="${kept}"`), sent);
      assert.deepEqual(course.canvas.uploads, []);
    });
  }

  it('says so of a page behind a symbolic link, as validate does', async (t) => {
    let made = true;
    const prepare = (courseDir) => (made &&= linkBesidePage(courseDir));
    const body = '[h](04-link.md#x)';
    const { course, output, said } = await pushed(t, body, {}, prepare);
    if (!made) return t.skip('Windows refuses a symbolic link here');
    assert.equal(said.length, 1, output);
    assert.ok(
      said[0].startsWith(
        `[sync] ${PAGE}: links to a page behind a symbolic link, `,
      ),
      output,
    );
    assert.ok(said[0].includes(' (04-link.md#x). '), said[0]);
    assert.deepEqual(validated(t, body, prepare), [
      said[0].replace('[sync] ', ''),
    ]);
    assert.ok(course.canvas.page('one').body.includes('href="04-link.md#x"'));
    // Nor is it waited for, as a page this run still has to make is.
    assert.deepEqual(pagesSent(course), ['POST Extra', 'POST One'], output);
  });

  it('says nothing of a link that leads out of the course', async (t) => {
    let made = true;
    const { said, output } = await pushed(t, '[h](05-out.md)', {}, (dir) => {
      const outside = path.join(dir, '..', 'outside.md');
      fs.writeFileSync(outside, page('Outside'));
      try {
        fs.symlinkSync(outside, path.join(dir, '01-a', '05-out.md'));
      } catch (error) {
        if (error.code !== 'EPERM') throw error;
        made = false;
      }
    });
    if (!made) return t.skip('Windows refuses a symbolic link here');
    // The website has no page for it either: `validate` gives an error.
    assert.deepEqual(said, [], output);
  });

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
        '[sync] Referenced file not found: extra/ (a folder, and an image needs a file)',
        '[sync] Referenced file not found: gone/',
      ],
      output,
    );
  });

  it('says nothing of an address that names no file', async (t) => {
    // `[home](../)` once gave "Referenced file not found: ./".
    const { output } = await pushed(
      t,
      '[a](./) [b](../) [c](.) [d](..) [e](#top) [f](?q) [g](../extra/)',
    );
    assert.doesNotMatch(output, /not found/);
  });

  it('names `course/` for an image that is that folder', async (t) => {
    const { said, output } = await pushed(t, '![a](../)');
    assert.ok(
      said.includes(
        '[sync] Referenced file not found: course/ (a folder, and an image needs a file)',
      ),
      output,
    );
  });

  for (const [system, sep] of [
    ['here', path.sep],
    ['on Windows', path.win32.sep],
  ]) {
    it(`says that a backslash is part of a name, ${system}`, async (t) => {
      const real = path.sep;
      path.sep = sep;
      try {
        const { said, output } = await pushed(
          t,
          '![a](_files\\a.png) [b](_files%5Cb.pdf) [c](_files/c.pdf)',
          { '01-a/_files/a.png': 'a', '01-a/_files/b.pdf': 'b' },
        );
        const note = backslashNote('\\');
        assert.deepEqual(
          said.sort(),
          [
            '[sync] Referenced file not found: 01-a/_files/c.pdf',
            `[sync] Referenced file not found: 01-a/_files\\a.png${note}`,
            `[sync] Referenced file not found: 01-a/_files\\b.pdf${note}`,
          ],
          output,
        );
      } finally {
        path.sep = real;
      }
    });
  }

  it('says nothing of a link to a page of the course or a part of this one', async (t) => {
    const { said, output } = await pushed(
      t,
      '[a](03-two.md) [b](#x) [c](?q) [d](https://example.org/) `[e](../)`',
      { '01-a/03-two.md': page('Two') },
    );
    assert.deepEqual(said, [], output);
  });
});
