const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * `course/index.md` and any other `.md` page beside the modules: a page of the
 * website and no item. What stops the build was read off builds with Docusaurus
 * 3.10, each of these cases on its own.
 */

const FILES = {
  'course/index.md': page('Home', 'See [one](01-a/01-one.md).'),
  'course/01-a/01-one.md': page('One', 'Zebra'),
  'course/01-a/_category_.json': '{"customProps":{"published":true}}',
};

const lines = (output, pattern) =>
  output
    .split('\n')
    .filter((line) => pattern.test(line))
    .map((line) => line.trim());

const validate = (t, files) => {
  const { status, output } = cliProject(t, { ...FILES, ...files }).run(
    'validate',
  );
  return { status, output, found: lines(output, /[✗⚠]/) };
};

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('validate: a page beside the modules', () => {
  for (const [what, body, message, line] of [
    [
      'a page that is not there',
      '[x](01-a/09-gone.md)',
      /broken link to "01-a/,
    ],
    ['a page behind a reference', '[x][r]\n\n[r]: 09-gone.md', /broken link/],
    ['a page in a tag', '<a href="09-gone.md">x</a>', /broken link/],
    ['a folder', '[x](01-a/)', /that is a folder.*\(01-a\/01-one\.md\)/],
    [
      'a file that is not there',
      '[x](_files/no.pdf)',
      /file not found: _files/,
    ],
    ['an image that is not there', '![x](_files/no.png)', /not found: _files/],
    ['an address from the root', '[x](/no.pdf)', /static\/ has no no\.pdf$/],
    ['a file behind a reference', '[x][r]\n\n[r]: _files/plan.pdf', /inline/],
    // With its line, which a definition has whether anything uses it.
    ['a definition out of the course', '[r]: ../a.pdf', /resolves outside/, 6],
    ['a file out of the course', '[x](../a.pdf)', /resolves outside/],
    ['a file on this computer', '[x](file:///a.pdf)', /your own computer/],
    ['a malformed address', '[x](50%.md)', /malformed link/],
    ['other capitals', '[x](01-a/01-One.md)', /other capitals/],
  ]) {
    for (const file of ['index.md', 'intro.md']) {
      it(`has its links read: ${what}, in ${file}`, (t) => {
        const { status, found } = validate(t, {
          [`course/${file}`]: page('Home', body),
          ...(/plan\.pdf/.test(body) && { 'course/_files/plan.pdf': 'pdf' }),
        });
        assert.equal(status, 1);
        assert.equal(found.length, 1, found.join('\n'));
        const at = line ? `${file}:${line}` : file;
        assert.ok(found[0].startsWith(`✗ ${at}: `), found[0]);
        assert.match(found[0], message);
      });
    }
  }

  it('says nothing about Canvas and an export, where it never goes', (t) => {
    const { status, output } = validate(t, {
      'course/index.md': page(
        'Home',
        '# Welcome\n\n[l](/plan.pdf) [m](extra.mdx) and[^1]\n\n![i][d]\n\n' +
          '<video src="_files/a.mp4"></video>\n\n[d]: _files/logo.png\n\n' +
          '[^1]: Note',
      ),
      'course/extra.mdx': page('Extra'),
      'course/_files/a.mp4': 'mp4',
      'course/_files/logo.png': 'png',
      'static/plan.pdf': 'pdf',
    });
    assert.equal(status, 0, output);
    assert.deepEqual(
      lines(output, /[✗⚠]/).filter((line) => !line.startsWith('⚠ extra.mdx')),
      [],
    );
  });

  it('is told of a tag that hides a word, with its line', (t) => {
    const { found } = validate(t, {
      'course/index.md': page('Home', 'A List<String> here'),
    });
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], /^⚠ index\.md:6: <String> reads as an HTML tag/);
  });

  it('is told of an image that needs a website at its root', (t) => {
    const { found } = validate(t, {
      'course/index.md': page('Home', '<img src="/logo.png">'),
      'static/logo.png': 'png',
    });
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], /^⚠ index\.md: an address in an HTML tag/);
  });

  it('is one error when its frontmatter cannot be read', (t) => {
    const { found } = validate(t, {
      'course/index.md': '---\ntitle: "a\n---\n\nText\n',
    });
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], /index\.md/);
  });

  it('is a page others link to, with a warning in one that can go elsewhere', (t) => {
    const { status, found } = validate(t, {
      'course/LICENSE.md': page('Licence', '[home](index.md)'),
      'course/01-a/01-one.md': page(
        'One',
        '[home](../index.md#top) [l](../LICENSE.md) [e](../extra.mdx)',
      ),
      'course/extra.mdx': page('Extra', '[home](index.md)'),
    });
    assert.equal(status, 0, found.join('\n'));
    const ofOne = found.filter((line) => line.startsWith('⚠ 01-a/01-one.md'));
    assert.equal(ofOne.length, 2, found.join('\n'));
    assert.match(ofOne[0], /links to an \.mdx page,.*\(\.\.\/extra\.mdx\)/);
    assert.match(
      ofOne[1],
      /links to a page outside the modules,.*\(\.\.\/index\.md#top, \.\.\/LICENSE\.md\)/,
    );
  });

  // Every one of these builds, on `index.md` and in an `.mdx` page alike.
  const ROUTES =
    '[a](/LICENSE) [b](/a/one) [c](/a/one/) [d](/a/one?x=1#y) [e](/a/sub/s) ' +
    '[f](/my/slug) [g](/overview)\n\n[h][r]\n\n<a href="/a/one">i</a>\n\n' +
    '[r]: /a/one';
  const PAGES = {
    'course/LICENSE.md': page('Licence'),
    'course/slugged.md': '---\ntitle: S\nslug: /my/slug\n---\n\nx\n',
    'course/01-a/03-sub/01-s.md': page('S'),
    'course/01-a/03-sub/_category_.json': '{"customProps":{"published":true}}',
    'course/01-a/_category_.json':
      '{"customProps":{"published":true},' +
      '"link":{"type":"generated-index","slug":"/overview"}}',
  };

  for (const file of ['index.md', '01-a/02-x.mdx']) {
    it(`may name a page by its address on the website: ${file}`, (t) => {
      const { status, output, found } = validate(t, {
        ...PAGES,
        [`course/${file}`]: page('X', ROUTES),
      });
      assert.equal(status, 0, output);
      assert.deepEqual(
        found.filter((line) => !/an \.mdx file is/.test(line)),
        [],
      );
    });
  }

  it('may do so from where it is on the website', (t) => {
    const { status, output } = validate(t, {
      ...PAGES,
      'course/index.md': page('Home', '[a](LICENSE) [b](a/one) [c](./a/one/)'),
    });
    assert.equal(status, 0, output);
  });

  // Built with Docusaurus 3.10: an index that names no address gets one from
  // the label of its folder, or from its name, and a second one of that name
  // a number behind it.
  it('may name the index of a folder by the address the website gives it', (t) => {
    const index = (more) =>
      JSON.stringify({
        ...more,
        customProps: { published: true },
        link: { type: 'generated-index' },
      });
    const { status, output, found } = validate(t, {
      'course/index.md': page(
        'Home',
        '[a](/category/my-sub) [b](category/b) [c](/category/b-1) ' +
          '[d](/category/\u00e9t\u00e9-en-route)',
      ),
      'course/01-a/02-s/_category_.json': index({ label: 'My Sub' }),
      'course/01-a/02-s/01-x.md': page('X'),
      'course/02-b/_category_.json': index(),
      'course/02-b/01-y.md': page('Y'),
      'course/03-c/_category_.json': index({ label: 'B' }),
      'course/03-c/01-z.md': page('Z'),
      'course/04-d/_category_.json': index({
        label: '\u00c9t\u00e9 en Route!',
      }),
      'course/04-d/01-z.md': page('Z'),
    });
    assert.equal(status, 0, output);
    assert.deepEqual(found, []);
  });

  for (const body of [
    '[a](/01-a/01-one)',
    '[a](/category/a)',
    '[a](/a/none)',
    '[a](a/none)',
    '![a](a/one)',
    '![a](/a/one)',
  ]) {
    it(`is an error where the website has no page: ${body}`, (t) => {
      const { found } = validate(t, { 'course/index.md': page('Home', body) });
      assert.equal(found.length, 1, found.join('\n'));
      assert.match(found[0], /^✗ index\.md: /);
    });
  }

  it('is a warning where the project has pages that are not read', (t) => {
    const { status, found } = validate(t, {
      'course/index.md': page('Home', '[a](/none) [b](none) [c](/none.pdf)'),
      'src/pages/none.md': '# None\n',
    });
    assert.equal(status, 1);
    assert.deepEqual(
      found.map((line) => line.slice(0, 34)),
      [
        '⚠ index.md: link to "/none": the we',
        '⚠ index.md: link to "none": the web',
        '✗ index.md: broken link to "/none.p',
      ].map((line) => line.slice(0, 34)),
    );
  });

  it('is an error to name one so in a page that also goes to Canvas', (t) => {
    const { found } = validate(t, {
      'course/01-a/01-one.md': page('One', '[a](/a/one)'),
    });
    assert.equal(found.length, 1, found.join('\n'));
    assert.match(found[0], /link to the page's file/);
  });

  for (const file of ['index.md', '01-a/02-x.mdx']) {
    for (const [ref, message] of [
      ['_files/none.pdf', /file_ref not found: _files\/none\.pdf/],
      ['../../key.pdf', /file_ref \.\.\/\.\.\/key\.pdf resolves outside/],
      ['_files', /file_ref names a folder/],
      ['_files/Plan.pdf', /file_ref .*other capitals/],
    ]) {
      it(`has the file it is a card for looked up: ${ref}, on ${file}`, (t) => {
        const folder = file.includes('/') ? 'course/01-a' : 'course';
        const { status, found } = validate(t, {
          [`course/${file}`]: `---\ntitle: F\ncanvas_type: file\nfile_ref: ${ref}\n---\n`,
          [`${folder}/_files/plan.pdf`]: 'pdf',
        });
        assert.equal(status, 1);
        const errors = found.filter((line) => line.startsWith('✗'));
        assert.equal(errors.length, 1, found.join('\n'));
        assert.match(errors[0], message);
      });
    }
  }

  it('is not read where the website has no page for it', (t) => {
    const { found } = validate(t, {
      'course/_draft.md': page('Draft', '[x](gone.md)'),
      'course/_notes/a.md': page('Notes', '[x](gone.md)'),
    });
    assert.deepEqual(found, []);
  });
});

describe('a page beside the modules, to the other commands that read pages', () => {
  const files = {
    ...FILES,
    'course/index.md': page('Home', 'Quagga [one](01-a/01-one.md)'),
    'course/intro.md': page('Intro', 'Quagga [one](01-a/01-one.md)'),
  };

  it('is read by check-links', (t) => {
    const { run } = cliProject(t, {
      ...files,
      'course/index.md': page('Home', '[x](gone.md)'),
      'course/intro.md': page('Intro', '[x](_files/gone.pdf)'),
    });
    const { status, output } = run('check-links');
    assert.equal(status, 1);
    // `check-links` names a file as the system writes its path.
    const at = (file) => path.join('course', file);
    assert.ok(output.includes(`${at('index.md')}:6  gone.md`), output);
    assert.ok(output.includes(`${at('intro.md')}:6  _files/gone.pdf`), output);
  });

  it('is read by search', (t) => {
    const { output } = cliProject(t, files).run('search', 'quagga');
    assert.match(output, /^course\/index\.md$/m);
    assert.match(output, /^course\/intro\.md$/m);
  });

  it('follows a rename in its links', (t) => {
    const { run, read } = cliProject(t, files);
    const { status } = run(
      ...['rename-item', '--path', 'course/01-a/01-one.md', '-n', 'First'],
    );
    assert.equal(status, 0);
    for (const file of ['index.md', 'intro.md']) {
      assert.match(read(`course/${file}`), /\[one\]\(01-a\/01-first\.md\)/);
    }
  });
});

describe('a page beside the modules is no item', () => {
  it('to a sync, which sends and records nothing of it', async (t) => {
    const course = filesCourse(t, {
      'index.md': page('Home', '[x](gone.md)'),
      '01-a/01-one.md': page('One'),
    });
    const before = course.read('index.md');
    for (const command of ['push', 'status', 'sync', 'pull']) {
      const output = await course.run(command);
      assert.doesNotMatch(output, /index\.md|Home/, command);
    }
    assert.equal(course.canvas.page('home'), undefined);
    assert.doesNotMatch(JSON.stringify(course.state()), /index\.md|Home/);
    assert.equal(course.read('index.md'), before);
  });

  it('to an export', (t) => {
    const { run, read } = cliProject(t, FILES);
    assert.equal(run('export', '-f', 'md', '-o', 'out.md').status, 0);
    assert.match(read('out.md'), /Zebra/);
    assert.doesNotMatch(read('out.md'), /Home/);
  });

  it('to the commands on items', (t) => {
    const project = cliProject(t, FILES);
    for (const args of [
      ['rename-item', '-n', 'New', '--path'],
      ['move-item', '--position', '1', '--path'],
      ['delete-item', '--yes', '--path'],
      ['publish'],
    ]) {
      project.refuses([...args, 'course/index.md'], /course\/index\.md/);
    }
  });
});
