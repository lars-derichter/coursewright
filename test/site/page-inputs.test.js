const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createConfig } = require('../../lib/site/create-config');
const {
  engineKey,
  pageInputs,
  remarkPageInputs,
} = require('../../lib/site/page-inputs');
const { _clearCache: clearThemeCache } = require('../../lib/config/theme');
const {
  _clearCache: clearConfigCache,
} = require('../../lib/config/course-config');

/**
 * What a page of the website is made from besides its own file
 * (`lib/site/page-inputs.js`). The build takes a compiled page from its cache
 * while the file and the options of the docs plugin are what they were, so
 * these are among the options: without them a page kept the alert an older
 * engine made of it, the icon of a colour the theme no longer has, a quiz card
 * without the link its first push gave it, the reading as MDX that
 * `markdown.mdx` had turned off, and a broken link that had been put right,
 * until the cache was cleared.
 */

const REPO = path.resolve(__dirname, '../..');
const THEME = path.join(REPO, 'src', 'css', 'themes', 'github.css');

let dir;
const write = (name, text) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
const forget = () => {
  clearThemeCache();
  clearConfigCache();
};

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-page-inputs-'));
  forget();
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  forget();
});

describe('the key of the engine', () => {
  const engine = () => {
    write('package.json', '{ "name": "coursewright", "version": "2.0.0" }\n');
    write('lib/convert/alert-icons.js', 'module.exports = 1;\n');
    write('src/plugins/remark-gfm-alerts.js', 'module.exports = 2;\n');
    write('src/svg-icons/note.svg', '<svg/>\n');
    return engineKey(dir);
  };

  it('is the same for the same files', () => {
    assert.equal(engine(), engine());
    assert.match(engine(), /^[0-9a-f]{64}$/);
  });

  for (const [what, name, text] of [
    ['a plugin', 'src/plugins/remark-gfm-alerts.js', 'module.exports = 3;\n'],
    ['what a plugin requires', 'lib/convert/alert-icons.js', '// other\n'],
    ['a new file', 'lib/convert/more.js', ''],
    ['an icon', 'src/svg-icons/note.svg', '<svg></svg>\n'],
    ['the version', 'package.json', '{ "version": "2.0.1" }\n'],
  ]) {
    it(`is another with ${what} changed`, () => {
      const before = engine();
      write(name, text);
      assert.notEqual(engineKey(dir), before);
    });
  }

  it('is the same with a file changed that no page is made from', () => {
    const before = engine();
    write('README.md', 'More.\n');
    write('lib/convert/notes.txt', 'More.\n');
    write('test/a.test.js', 'More.\n');
    assert.equal(engineKey(dir), before);
  });

  it('is the same wherever the engine is', () => {
    const here = engine();
    const elsewhere = `${dir}-copy`;
    fs.cpSync(dir, elsewhere, { recursive: true });
    try {
      assert.equal(engineKey(elsewhere), here);
    } finally {
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it('is one of the engine these tests run', () => {
    assert.equal(pageInputs(dir).engine, engineKey(REPO));
  });
});

describe('what a page is made from', () => {
  it('has the colours of the alerts in the theme', () => {
    write('course.config.yml', 'theme: mine.css\n');
    fs.copyFileSync(THEME, path.join(dir, 'mine.css'));
    const before = pageInputs(dir);
    const css = fs.readFileSync(THEME, 'utf8');
    const other = css.replace(
      /(--cw-alert-note-fg:\s*)#[0-9a-f]+/i,
      '$1#aa0000',
    );
    assert.notEqual(other, css);
    write('mine.css', other);
    forget();
    const after = pageInputs(dir);
    assert.notEqual(after.theme, before.theme);
    assert.deepEqual({ ...after, theme: before.theme }, before);
  });

  const state = (course, items) =>
    JSON.stringify({ schema_version: 4, ...course, modules: { m: { items } } });
  const COURSE = {
    canvas_base_url: 'https://canvas.example.com',
    course_id: 7,
  };

  it('has the quizzes that Canvas has, for the link on their card', () => {
    write('course.config.yml', 'title: Small\n');
    const none = pageInputs(dir);
    write('.canvas-sync.json', state(COURSE, {}));
    const empty = pageInputs(dir);
    assert.notEqual(empty.canvas, none.canvas);

    const quiz = { canvas_type: 'quiz', canvas_id: 12 };
    write('.canvas-sync.json', state(COURSE, { 'm/01-quiz.md': quiz }));
    const pushed = pageInputs(dir);
    assert.notEqual(pushed.canvas, empty.canvas);

    write(
      '.canvas-sync.json',
      state({ ...COURSE, course_id: 8 }, { 'm/01-quiz.md': quiz }),
    );
    assert.notEqual(pageInputs(dir).canvas, pushed.canvas);
  });

  it('is the same after a sync that gave no quiz another address', () => {
    write('course.config.yml', 'title: Small\n');
    const rows = {
      'm/01-quiz.md': { canvas_type: 'quiz', canvas_id: 12, local_hash: 'a' },
      'm/02-page.md': { canvas_type: 'page', canvas_id: 3, local_hash: 'b' },
    };
    write('.canvas-sync.json', state(COURSE, rows));
    const before = pageInputs(dir);
    write(
      '.canvas-sync.json',
      state(
        { ...COURSE, last_sync: '2027-01-01T00:00:00Z' },
        {
          'm/01-quiz.md': { ...rows['m/01-quiz.md'], local_hash: 'c' },
          'm/02-page.md': { ...rows['m/02-page.md'], local_hash: 'd' },
          'm/03-new.md': { canvas_type: 'page', canvas_id: 4 },
        },
      ),
    );
    assert.deepEqual(pageInputs(dir), before);
  });

  it('has whether a `.md` page is read as MDX', () => {
    const keys = (settings) => {
      write('course.config.yml', `title: Small\n${settings}`);
      forget();
      return pageInputs(dir);
    };
    const off = keys('');
    const on = keys('markdown:\n  mdx: true\n');
    assert.notEqual(on.markdown, off.markdown);
    assert.deepEqual({ ...on, markdown: off.markdown }, off);
    // What the configuration reads as one answer is one key.
    assert.deepEqual(keys('markdown:\n  mdx: false\n'), off);
  });

  describe('has what the links of a page lead to', () => {
    const PAGE = '---\ntitle: B\n---\n\nB.\n';
    const setUp = () => {
      write('course.config.yml', 'title: Small\n');
      write('course/01-a/01-a.md', '---\ntitle: A\n---\n\n[b](02-b.md)\n');
      write('course/01-a/02-b.md', PAGE);
      write('course/01-a/_files/plan.pdf', 'pdf');
      return pageInputs(dir);
    };

    for (const [what, change] of [
      [
        'a file that was not there',
        () => write('course/01-a/_files/late.pdf', ''),
      ],
      ['a file added to static/', () => write('static/late.pdf', '')],
      ['a page that was not there', () => write('course/01-a/03-c.md', PAGE)],
      [
        'the slug of a page',
        () =>
          write('course/01-a/02-b.md', PAGE.replace('---\n\n', 'slug: /b\n$&')),
      ],
      [
        'the id of a page',
        () =>
          write('course/01-a/02-b.md', PAGE.replace('---\n\n', 'id: bee\n$&')),
      ],
      [
        'the name of a page',
        () =>
          fs.renameSync(
            path.join(dir, 'course/01-a/02-b.md'),
            path.join(dir, 'course/01-a/02-c.md'),
          ),
      ],
    ]) {
      it(`another with ${what}`, () => {
        const before = setUp();
        change();
        const after = pageInputs(dir);
        assert.notEqual(after.links, before.links);
        assert.deepEqual({ ...after, links: before.links }, before);
      });
    }

    for (const [what, change] of [
      [
        'the text and the title of a page',
        () => write('course/01-a/02-b.md', '---\ntitle: Other\n---\n\nMore.\n'),
      ],
      [
        'what is in a file',
        () => write('course/01-a/_files/plan.pdf', 'other'),
      ],
      [
        'a file the system writes',
        () => write('course/01-a/.DS_Store', 'finder'),
      ],
      ['a file outside both', () => write('sources/notes.md', PAGE)],
    ]) {
      it(`the same with ${what} changed`, () => {
        const before = setUp();
        change();
        assert.deepEqual(pageInputs(dir), before);
      });
    }

    it('also with a page whose frontmatter cannot be read', () => {
      setUp();
      write('course/01-a/02-b.md', '---\ntitle: [\n---\n\nB.\n');
      assert.match(pageInputs(dir).links, /^[0-9a-f]{64}$/);
    });
  });

  it('is the same after a change that no page is compiled with', () => {
    write('course.config.yml', 'title: Small\n');
    const before = pageInputs(dir);
    write(
      'course.config.yml',
      'title: Other\ntagline: A line\nfooter:\n  text: Mine\n' +
        'export:\n  number_headings: true\n',
    );
    forget();
    assert.deepEqual(pageInputs(dir), before);
  });

  it('holds no address and no name, only keys', () => {
    write('course.config.yml', 'title: Small\n');
    write(
      '.canvas-sync.json',
      state(COURSE, { 'm/01-quiz.md': { canvas_type: 'quiz', canvas_id: 12 } }),
    );
    const inputs = pageInputs(dir);
    assert.deepEqual(Object.keys(inputs), [
      'engine',
      'theme',
      'canvas',
      'markdown',
      'links',
    ]);
    for (const key of Object.values(inputs))
      assert.match(key, /^[0-9a-f]{64}$/);
  });
});

describe('the site configuration', () => {
  it('hands them to the docs plugin, as the options of a plugin', () => {
    write('course.config.yml', 'title: Small\n');
    fs.mkdirSync(path.join(dir, 'course'));
    const plugins =
      createConfig(dir).presets[0][1].docs.beforeDefaultRemarkPlugins;
    const entry = plugins.find(([plugin]) => plugin === remarkPageInputs);
    assert.ok(entry, 'no entry for the inputs of a page');
    assert.deepEqual(entry[1], pageInputs(dir));
    // Docusaurus writes the options out as JSON, which is what it compares.
    assert.deepEqual(JSON.parse(JSON.stringify(entry[1])), pageInputs(dir));
  });

  it('with a plugin that leaves a page as it is', () => {
    const tree = { type: 'root', children: [{ type: 'text', value: 'a' }] };
    const before = structuredClone(tree);
    assert.equal(remarkPageInputs(pageInputs(dir))(tree, {}), undefined);
    assert.deepEqual(tree, before);
  });
});
