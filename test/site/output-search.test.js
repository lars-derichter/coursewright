const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { searchOutput } = require('../../lib/site/output-search');
const { tempDir } = require('../helpers/temp-dir');

const REPO = path.resolve(__dirname, '../..');

/** Write files under `dir`, by their path there. */
function write(dir, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
}

const page = (title, body = 'Text.', more = '') =>
  `---\ntitle: ${title}\n${more}---\n\n${body}\n`;
const hiddenPage = (title, body) => page(title, body, 'published: false\n');
const category = (customProps) =>
  JSON.stringify({ label: 'A module', customProps });
const base64 = (text) => Buffer.from(text).toString('base64');

/** Search a course and a built site that are made for it. */
function search(course, built, folders = [], project = {}) {
  const projectDir = tempDir('cw-output-search-');
  write(projectDir, project);
  write(path.join(projectDir, 'course'), {
    'index.md': page('Home'),
    ...course,
  });
  write(path.join(projectDir, 'build'), built);
  return searchOutput({
    projectDir,
    outDir: path.join(projectDir, 'build'),
    folders,
  });
}

/** What a search stops a build on, in one line each. */
const leaksOf = (...args) =>
  search(...args).leaks.map(
    ({ file, kind, item, whole }) =>
      `${file}: ${kind} ${item}${whole ? ' itself' : ''}`,
  );

const HIDDEN = { '01-a/02-secret.md': hiddenPage('Secret') };

describe('what a built site gives away', () => {
  it('is found as the path and as the id of an unpublished page', () => {
    for (const text of [
      '{"source":"@site/course/01-a/02-secret.md"}',
      '{"id":"a/secret"}',
      'JSON.parse(\'{"id":\\"a/secret\\"}\')',
      '<a data-id=&quot;a/secret&quot;>',
    ]) {
      assert.deepEqual(
        leaksOf(HIDDEN, { 'assets/js/main.js': text }),
        ['assets/js/main.js: page 01-a/02-secret.md'],
        text,
      );
    }
  });

  it('is found as a page that says draft, a file and a module', () => {
    const course = {
      '01-a/03-draft.md': page('Draft', 'Text.', 'draft: true\n'),
      '01-a/04-key.zip': 'the key',
      '01-a/_category_.json': category({ unpublished_files: ['04-key.zip'] }),
      '02-later/01-in.md': page('In'),
      '02-later/_category_.json': category({ published: false }),
    };
    assert.deepEqual(
      leaksOf(course, {
        'a.js': '"01-a/03-draft.md"',
        'b.js': '{"unpublished_files":["04-key.zip"]}',
        'c.js': '"@site/course/02-later/_category_.json"',
        'd.js': '{"dirName":"02-later"}',
      }),
      [
        'a.js: page 01-a/03-draft.md',
        'b.js: file 01-a/04-key.zip',
        'c.js: module 02-later',
        'd.js: module 02-later',
      ],
    );
  });

  it('is found in each way a built file writes a letter', () => {
    const course = { '01-a/02-geheim-één.md': hiddenPage('Geheim') };
    const name = '01-a/02-geheim-één.md';
    for (const text of [
      name,
      name.normalize('NFD'),
      encodeURI(name),
      '01-a/02-geheim-\\xe9\\xe9n.md',
      '01-a/02-geheim-\\u00e9\\u00e9n.md',
    ]) {
      assert.equal(leaksOf(course, { 'main.js': text }).length, 1, text);
    }
  });

  it('is found with its ampersand as a page of the site writes it', () => {
    const course = { '01-a/02-q&a.md': hiddenPage('Questions') };
    assert.deepEqual(
      leaksOf(course, { 'a/index.html': '<a href="01-a/02-q&amp;a.md">' }),
      ['a/index.html: page 01-a/02-q&a.md'],
    );
  });

  it('is listed with what is there itself before what is only named', () => {
    const source = hiddenPage('Secret', 'The answer.');
    assert.deepEqual(
      leaksOf(
        { '01-a/02-secret.md': source },
        { 'a.js': '"01-a/02-secret.md"', 'z/copy.md': source },
      ),
      [
        'z/copy.md: page 01-a/02-secret.md itself',
        'a.js: page 01-a/02-secret.md',
      ],
    );
  });

  it('is found as the contents of a page or a file', () => {
    const source = hiddenPage('Secret', 'Answer <!-- and a comment -->');
    const course = {
      '01-a/02-secret.md': source,
      '01-a/04-key.zip': 'the key',
      '01-a/_category_.json': category({ unpublished_files: ['04-key.zip'] }),
    };
    assert.deepEqual(
      leaksOf(course, {
        'a/index.html': `<img src="data:text/markdown;base64,${base64(source)}">`,
        'assets/images/x-1a2b.md': source,
        'assets/files/x-3c4d.zip': 'the key',
      }).sort(),
      [
        'a/index.html: page 01-a/02-secret.md itself',
        'assets/files/x-3c4d.zip: file 01-a/04-key.zip itself',
        'assets/images/x-1a2b.md: page 01-a/02-secret.md itself',
      ],
    );
  });

  it('is found as the page the site has at the address of an unpublished one', () => {
    // Whatever the files of the site say of it: the page is there to read.
    const course = {
      ...HIDDEN,
      '01-a/03-geheim één.md': hiddenPage('Geheim'),
      '01-a/04-moved.md': page(
        'Moved',
        'Text.',
        'slug: /else/where\ndraft: true\n',
      ),
      '02-later/01-in.md': page('In'),
      '02-later/_category_.json': category({ published: false }),
    };
    assert.deepEqual(
      leaksOf(course, {
        'a/secret/index.html': '<h1>Secret</h1>',
        'a/geheim één/index.html': '<h1>Geheim</h1>',
        'else/where.html': '<h1>Moved</h1>',
        'later/in/index.html': '<h1>In</h1>',
        'a/shown/index.html': '<h1>Shown</h1>',
      }).sort(),
      [
        'a/geheim één/index.html: page 01-a/03-geheim één.md itself',
        'a/secret/index.html: page 01-a/02-secret.md itself',
        'else/where.html: page 01-a/04-moved.md itself',
        'later/in/index.html: page 02-later/01-in.md itself',
      ],
    );
  });

  it('is found as a folder of the machine, the longest one named', () => {
    const home = path.resolve('/people/sam');
    const project = path.join(home, 'work', 'my course');
    const shown = (text) => leaksOf({}, { 'a.js': text }, [home, project]);
    assert.deepEqual(shown(JSON.stringify(path.join(project, 'course'))), [
      `a.js: folder ${project}`,
    ]);
    assert.deepEqual(shown(encodeURI(project.replaceAll('\\', '/'))), [
      `a.js: folder ${project}`,
    ]);
    assert.deepEqual(shown(JSON.stringify(path.join(home, 'x'))), [
      `a.js: folder ${home}`,
    ]);
    // Another person's folder, and one of a site's own.
    assert.deepEqual(shown(JSON.stringify(`${home}uel`)), []);
  });

  it('is found as a folder of Windows, whatever its slashes', (t) => {
    const folder = 'C:\\Users\\sam\\course';
    if (process.platform !== 'win32') return t.skip('a path of Windows');
    for (const text of [
      folder,
      JSON.stringify(folder),
      JSON.stringify(JSON.stringify(folder)),
      'c:/Users/sam/course/x',
    ]) {
      assert.equal(leaksOf({}, { 'a.js': text }, [folder]).length, 1, text);
    }
  });
});

describe('what a built site may say', () => {
  it('is a path that a page on the site has in its words', () => {
    const quoting = page(
      'Shown',
      'Open `01-a/02-secret.md`:\n\n```text\ncourse/01-a/02-secret.md\n```',
    );
    const course = { ...HIDDEN, '01-a/01-shown.md': quoting };
    const built = { 'a/shown/index.html': '<code>01-a/02-secret.md</code>' };
    assert.deepEqual(leaksOf(course, built), []);
    // The address of a link is no word: the link loses it in the build.
    course['01-a/01-shown.md'] = page(
      'Shown',
      'See [this](../01-a/02-secret.md). <!-- 01-a/02-secret.md -->',
    );
    assert.equal(leaksOf(course, built).length, 1);
  });

  it('is what a page shows of a link, a picture or a code block', () => {
    // An address that leads off the site stays as it is written, and so do a
    // title and the title of a code block.
    const address =
      'https://github.com/sam/course/blob/main/course/01-a/02-secret.md';
    for (const body of [
      `[the source](${address})`,
      `[the source][there]\n\n[there]: ${address}`,
      `<a href="${address}">the source</a>`,
      '[a page](https://example.org "01-a/02-secret.md")',
      '![a picture](_files/a.png "01-a/02-secret.md")',
      '<img src="_files/a.png" alt="01-a/02-secret.md">',
      '<video src="a.mp4" poster="a.png" title="01-a/02-secret.md"></video>',
      '```text title="01-a/02-secret.md"\nText.\n```',
    ]) {
      const course = { ...HIDDEN, '01-a/01-shown.md': page('Shown', body) };
      assert.deepEqual(
        leaksOf(course, { 'a/shown/index.html': '01-a/02-secret.md' }),
        [],
        body,
      );
    }
    // An address on the site is none of them, in HTML either.
    for (const body of [
      '<a href="02-secret.md">the page</a>',
      '<video src="a.mp4" poster="02-secret.md"></video>',
      '<img alt="a picture" src="01-a/02-secret.md">',
    ]) {
      const course = { ...HIDDEN, '01-a/01-shown.md': page('Shown', body) };
      assert.equal(
        leaksOf(course, { 'a/shown/index.html': '01-a/02-secret.md' }).length,
        1,
        body,
      );
    }
  });

  it('is a folder of Windows that a page spells with other slashes', (t) => {
    const folder = 'C:\\Users\\sam\\course';
    if (process.platform !== 'win32') return t.skip('a path of Windows');
    for (const said of [folder, 'C:/Users/sam/course', 'c:/Users/sam/course']) {
      const course = { '01-a/01-shown.md': page('Shown', `In ${said}/notes.`) };
      const built = { 'a/shown/index.html': `<p>In ${said}/notes.</p>` };
      assert.deepEqual(leaksOf(course, built, [folder]), [], said);
    }
  });

  it('is its own path', () => {
    const course = { ...HIDDEN, '01-a/01-shown.md': page('Shown') };
    assert.deepEqual(
      leaksOf(course, { 'a.js': '"@site/course/01-a/01-shown.md" "a/shown"' }),
      [],
    );
  });

  it('is the path of a page on the site that ends as a hidden one does', () => {
    // A subsection named as a module is, with a page named as one in it: a
    // site with "edit this page" links has the longer path on every page.
    const course = {
      '01-intro/01-overview.md': hiddenPage('Overview'),
      '02-later/01-in.md': page('In'),
      '02-later/_category_.json': category({ published: false }),
      '03-project/01-intro/01-overview.md': page('Overview'),
      '03-project/02-later/01-in.md': page('In'),
      '04-één/01-intro/01-overview.md': page('Overview'),
    };
    const edit = 'https://github.com/a/b/edit/main/course';
    for (const text of [
      `<a href="${edit}/03-project/01-intro/01-overview.md">Edit this page</a>`,
      '{"source":"@site/course/03-project/01-intro/01-overview.md"}',
      `<a href="${edit}/03-project/02-later/01-in.md">Edit this page</a>`,
      `<a href="${edit}/${encodeURI('04-één')}/01-intro/01-overview.md">Edit</a>`,
      '"@site/course/04-\\xe9\\xe9n/01-intro/01-overview.md"',
      '{"id":"project/intro/overview"}',
    ]) {
      assert.deepEqual(leaksOf(course, { 'a/index.html': text }), [], text);
    }
    // The hidden one itself is still found, behind whatever comes before it.
    for (const [text, found] of [
      [
        `<a href="${edit}/01-intro/01-overview.md">`,
        'page 01-intro/01-overview.md',
      ],
      [
        '"@site/course/01-intro/01-overview.md"',
        'page 01-intro/01-overview.md',
      ],
      [
        '"@site/course/05-other/01-intro/01-overview.md"',
        'page 01-intro/01-overview.md',
      ],
      [`<a href="${edit}/02-later/01-in.md">`, 'page 02-later/01-in.md'],
      [`<a href="${edit}/02-later/">`, 'module 02-later'],
    ]) {
      assert.deepEqual(
        leaksOf(course, { 'a/index.html': text }),
        [`a/index.html: ${found}`],
        text,
      );
    }
  });

  it('is the bare name of a file that a published file has as well', () => {
    const course = {
      '01-a/04-key.zip': 'the key',
      '01-a/_category_.json': category({ unpublished_files: ['04-key.zip'] }),
      '02-b/04-key.zip': 'another key',
    };
    assert.deepEqual(
      leaksOf(course, { 'b.js': '{"files":["04-key.zip"]}' }),
      [],
    );
  });

  it('is an ordinary word that is the name of a hidden module', () => {
    const course = {
      'files/01-in.md': page('In'),
      'files/_category_.json': category({ published: false }),
    };
    assert.deepEqual(
      leaksOf(course, {
        'a.js': '"/assets/files/x.pdf" "files" "src/files/"',
        'index.html': '<a href="/assets/files/x.pdf">files</a>',
      }),
      [],
    );
    assert.deepEqual(leaksOf(course, { 'a.js': '"@site/course/files/01"' }), [
      'a.js: module files',
    ]);
  });

  it('is an id and an address that a page on the site has as well', () => {
    const course = { ...HIDDEN, '02-a/02-secret.md': page('Open') };
    const built = {
      'a.js': '{"id":"a/secret"}',
      'a/secret/index.html': '<h1>Open</h1>',
    };
    assert.deepEqual(leaksOf(course, built), []);
    // A page of the project's own, and a file it serves as it is.
    const own = { 'a/secret/index.html': '<h1>Mine</h1>' };
    assert.deepEqual(
      leaksOf(HIDDEN, own, [], { 'src/pages/a/secret.md': 'Mine.' }),
      [],
    );
    assert.deepEqual(
      leaksOf(HIDDEN, own, [], {
        'static/a/secret/index.html': '<h1>Mine</h1>',
      }),
      [],
    );
    // The home page of a course may be a page of its own.
    assert.deepEqual(
      leaksOf(
        { 'index.md': hiddenPage('Home') },
        { 'index.html': '<h1>x</h1>' },
      ),
      [],
    );
  });

  it('is what a file of the author says or holds', () => {
    const notes = 'see 01-a/02-secret.md';
    const course = {
      ...HIDDEN,
      '01-a/03-notes.txt': notes,
      '01-a/04-key.zip': 'the same',
      '01-a/05-handout.zip': 'the same',
      '01-a/_category_.json': category({ unpublished_files: ['04-key.zip'] }),
    };
    assert.deepEqual(
      leaksOf(course, {
        'assets/files/notes-1a.txt': notes,
        'assets/files/handout-2b.zip': 'the same',
      }),
      [],
    );
  });

  it('is a folder directly under the root, an address on many a site', () => {
    const root = path.parse(process.cwd()).root;
    assert.deepEqual(
      leaksOf({}, { 'a.js': '"/app/index.html"' }, [path.join(root, 'app')]),
      [],
    );
  });
});

describe('what the search looks for', () => {
  const { createVisibility } = require('../../lib/project/visibility');
  const { parseFrontmatter } = require('../../lib/convert/frontmatter');

  const COURSE = {
    '01-a/01-shown.md': page('Shown', 'Text.', 'published: true\n'),
    '01-a/02-secret.md': hiddenPage('Secret'),
    '01-a/03-nothing-said.md': page('Nothing said'),
    '01-a/04-key.zip': 'the key',
    '01-a/05-handout.zip': 'the handout',
    // An unpublished subsection hides its heading on Canvas and nothing here.
    '01-a/06-sub/01-in.md': page('In', 'Text.', 'published: true\n'),
    '01-a/06-sub/_category_.json': category({ published: false }),
    '01-a/_category_.json': category({
      published: true,
      unpublished_files: ['04-key.zip'],
    }),
    '02-later/01-in.md': page('In', 'Text.', 'published: true\n'),
    '02-later/_category_.json': category({ published: false }),
  };
  const ITEMS = Object.keys(COURSE).filter((name) => !/_category_/.test(name));

  /** A sync state that has the publish state of everything. */
  const SYNCED = JSON.stringify({
    schema_version: 4,
    course_id: 42,
    modules: Object.fromEntries(
      ['01-a', '02-later'].map((folder, at) => [
        folder,
        {
          canvas_module_id: at + 1,
          published: at === 0,
          items: Object.fromEntries(
            ITEMS.filter((name) => name.startsWith(folder)).map((name) => [
              name,
              { canvas_type: 'page', canvas_id: 1, published: true },
            ]),
          ),
        },
      ]),
    ),
  });

  for (const [course, project, hidden] of [
    [
      'without Canvas',
      {},
      ['01-a/02-secret.md', '01-a/04-key.zip', '02-later/01-in.md'],
    ],
    [
      'that uses Canvas',
      { '.canvas-sync.json': SYNCED },
      [
        '01-a/02-secret.md',
        '01-a/03-nothing-said.md',
        '01-a/04-key.zip',
        '02-later/01-in.md',
      ],
    ],
  ]) {
    it(`is what lib/project/visibility.js hides in a course ${course}`, () => {
      // A site that names every item of the course: the search has to stop on
      // the ones the website and the exports leave out, and on no other.
      const projectDir = tempDir('cw-output-search-');
      write(projectDir, project);
      write(path.join(projectDir, 'course'), {
        'index.md': page('Home'),
        ...COURSE,
      });
      const names = ITEMS.map((name) => `"@site/course/${name}"`).join('\n');
      write(path.join(projectDir, 'build'), { 'names.js': names });

      const courseDir = path.join(projectDir, 'course');
      const { hidesItem } = createVisibility({ projectDir, courseDir });
      const byTheRule = ITEMS.filter((name) =>
        hidesItem(
          name,
          name.endsWith('.md') ? parseFrontmatter(COURSE[name]).data : {},
        ),
      );
      assert.deepEqual(byTheRule, hidden);

      const { leaks } = searchOutput({
        projectDir,
        outDir: path.join(projectDir, 'build'),
        folders: [],
      });
      assert.deepEqual(
        leaks
          .filter(({ kind }) => kind !== 'module')
          .map(({ item }) => item)
          .sort(),
        hidden,
      );
    });
  }
});

describe('a navbar item that leads to an unpublished page', () => {
  it('is told apart from a leak', () => {
    const navbar =
      '{"navbar":{"items":[{"type":"doc","docId":"a/secret"}]}}' +
      '{"draftIds":["a/secret"]}';
    const found = search(HIDDEN, { 'main.js': navbar });
    assert.deepEqual(found.leaks, []);
    assert.deepEqual(
      found.navbar.map(({ item }) => item),
      ['01-a/02-secret.md'],
    );
    // An item of the sidebar has the id under the same key.
    const sidebar = '{"type":"link","label":"Secret","docId":"a/secret"}';
    assert.deepEqual(leaksOf(HIDDEN, { 'main.js': sidebar }), [
      'main.js: page 01-a/02-secret.md',
    ]);
    // The path of the page is not what the navbar needs.
    const more = search(HIDDEN, {
      'main.js': `${navbar}"01-a/02-secret.md"`,
    });
    assert.equal(more.leaks.length, 1);
  });
});

/** Real builds: some 20 seconds each. */
describe('npx coursewright build', () => {
  const CREATE = JSON.stringify(path.join(REPO, 'lib/site/create-config'));

  /** Build a small project with this `docusaurus.config.js`. */
  function build(config, args = []) {
    const dir = tempDir('cw-output-build-');
    write(dir, {
      'package.json': '{ "name": "small", "private": true }\n',
      'course.config.yml': 'title: Small\n',
      'course/index.md': page('Home', '![a picture](01-a/02-secret.md)'),
      'course/01-a/01-shown.md': page('Shown'),
      'course/01-a/02-secret.md': hiddenPage('Secret', 'The answer.'),
      'docusaurus.config.js': config,
    });
    // A junction needs no rights on Windows, and is ignored elsewhere.
    const link = path.join(dir, 'node_modules');
    fs.symlinkSync(path.join(REPO, 'node_modules'), link, 'junction');
    const run = spawnSync(
      process.execPath,
      [path.join(REPO, 'cli', 'index.js'), 'build', ...args],
      {
        cwd: dir,
        encoding: 'utf8',
        env: { ...process.env, DOCUSAURUS_NO_PERSISTENT_CACHE: 'true' },
      },
    );
    // By itself and first, so nothing that removes the folder can follow it.
    fs.rmSync(link, { force: true });
    return { ...run, dir, all: run.stdout + run.stderr };
  }

  // What a later Docusaurus that writes its files another way would do: the
  // classic preset as it comes, and the links to the page kept.
  const GUARDS_OFF = `const config = require(${CREATE}).createConfig(__dirname);
     const [, options] = config.presets[0];
     options.docs.beforeDefaultRemarkPlugins =
       options.docs.beforeDefaultRemarkPlugins.filter(
         (plugin) => !/UnpublishedLinks/.test((plugin[0] ?? plugin).name),
       );
     config.presets = [['@docusaurus/preset-classic', options]];
     module.exports = config;\n`;

  describe('of a site whose guards are off', () => {
    let run;
    before(() => {
      run = build(GUARDS_OFF, ['--out-dir', 'public']);
    });

    it('stops, and keeps what was built', () => {
      assert.equal(run.status, 1, run.all);
      assert.ok(fs.existsSync(path.join(run.dir, 'public', 'index.html')));
      assert.match(
        run.stderr,
        /^\[build\] Error: .* Do not publish .*public:$/m,
      );
      // Docusaurus's own trouble with a page for an image comes before it.
      const refusal = run.stderr.slice(run.stderr.indexOf('[build] Error'));
      assert.doesNotMatch(refusal, /\n\s+at /);
    });

    it('names each built file with what it gives away', () => {
      assert.match(
        run.stderr,
        /^ {2}index\.html holds the contents of the unpublished page 01-a\/02-secret\.md$/m,
      );
      assert.match(
        run.stderr,
        /^ {2}assets\/js\/main\.\w+\.js names the unpublished page 01-a\/02-secret\.md$/m,
      );
      assert.match(
        run.stderr,
        /^ {2}assets\/js\/main\.\w+\.js names the folder of this machine .+$/m,
      );
    });

    it('says to read them, and then names the flag that lets them through', () => {
      const refusal = run.stderr.slice(run.stderr.indexOf('[build] Error'));
      assert.match(
        refusal,
        /\nWhat to do: .*\nRead every line above first\. .*--allow-leaks.*"build" script.*package\.json/,
      );
    });
  });

  it('warns of the same and ends as the build did with --allow-leaks', () => {
    // The flag after another one, and quiet: both lists are said all the same.
    const run = build(GUARDS_OFF, [
      '--out-dir',
      'public',
      '--allow-leaks',
      '--quiet',
    ]);
    assert.equal(run.status, 0, run.all);
    assert.ok(fs.existsSync(path.join(run.dir, 'public', 'index.html')));
    assert.doesNotMatch(run.stderr, /\[build\] Error/);
    const whole = run.stderr.indexOf('[build] Warning: every visitor can read');
    const named = run.stderr.indexOf('[build] Warning: the website names');
    assert.ok(whole >= 0 && named > whole, run.stderr);
    assert.match(
      run.stderr.slice(whole, named),
      /^ {2}index\.html holds the contents of the unpublished page 01-a\/02-secret\.md$/m,
    );
    assert.doesNotMatch(run.stderr.slice(whole, named), / names /);
    assert.match(
      run.stderr.slice(named),
      /^ {2}assets\/js\/main\.\w+\.js names the unpublished page 01-a\/02-secret\.md$/m,
    );
  });

  it('warns of a navbar item that leads to an unpublished page', () => {
    const run = build(
      `const config = require(${CREATE}).createConfig(__dirname);
       config.themeConfig.navbar.items = [
         { type: 'doc', docId: 'a/secret', label: 'Soon' },
       ];
       module.exports = config;\n`,
    );
    assert.equal(run.status, 0, run.all);
    assert.match(
      run.all,
      /\[build\] A navbar item leads to the unpublished page 01-a\/02-secret\.md\./,
    );
  });
});
