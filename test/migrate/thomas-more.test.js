const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');

/**
 * `lib/migrate/thomas-more.js`, the step of `npx coursewright migrate` that
 * keeps the Thomas More theme and export style a 1.x course names. It is
 * upgrade code: deleting it and its registration line in `cli/migrate.js`
 * fails these tests and no other.
 */

const { applyMigration, planMigration } = require('../../cli/migrate');
const { resolveStyleDir } = require('../../lib/export/style-resolver');
const { hashContent } = require('../../lib/project/managed-files');
const {
  commitAll,
  legacyCourse,
  snapshot,
} = require('../helpers/legacy-course');

const REPO = path.resolve(__dirname, '../..');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function tempDir() {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-thomas-more-')),
  );
  made.push(dir);
  return dir;
}

const read = (dir, key) => fs.readFileSync(path.join(dir, ...key.split('/')));
const exists = (dir, key) => fs.existsSync(path.join(dir, ...key.split('/')));

/** What 1.10.0 shipped of the theme and the style, in miniature. */
const SHIPPED = {
  'src/css/themes/thomas-more.css': ':root { --cw-accent: #fa6432; }\n',
  'export-styles/thomas-more/template.typ': '// the Thomas More template\n',
  'export-styles/thomas-more/reference.docx': Buffer.from([80, 75, 3, 4, 0]),
  'export-styles/thomas-more/logo.png': Buffer.from([137, 80, 78, 71, 1, 2]),
  'export-styles/thomas-more/fonts/Nunito-Regular.ttf': Buffer.from([0, 1]),
  'export-styles/thomas-more/fonts/OFL.txt': 'SIL Open Font License\n',
};

const CONFIG = [
  'title: A Course',
  'language: en',
  '',
  '# Built-in themes: github, thomas-more.',
  'theme: thomas-more',
  '',
  'export:',
  '  # The layout.',
  '  style: thomas-more # the house style',
  '  number_headings: false',
  '',
].join('\n');

/**
 * A committed 1.x course with the theme and the style as 1.10.0 shipped
 * them, and `config` as its course.config.yml. `edit` runs before the commit.
 */
function course({ config = CONFIG, edit = () => {} } = {}) {
  const dir = tempDir();
  const manifest = legacyCourse(dir);
  for (const [key, content] of Object.entries(SHIPPED)) {
    const file = path.join(dir, ...key.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    manifest.files[key] = hashContent(content);
  }
  fs.writeFileSync(path.join(dir, 'course.config.yml'), config);
  edit(dir);
  commitAll(dir);
  return { dir, manifest };
}

function migrate({ dir, manifest }) {
  const plan = planMigration({ root: dir, manifest, apply: true });
  applyMigration(plan);
  return plan;
}

describe('migrate: the Thomas More theme and export style', () => {
  it('is required by its registration line in cli/migrate.js and nothing else', () => {
    const lines = [];
    const walk = (dir) => {
      for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, dirent.name);
        if (dirent.isDirectory()) {
          if (dirent.name !== 'node_modules') walk(file);
        } else if (/\.(c|m)?js$/.test(dirent.name)) {
          for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
            if (/require\([^)]*migrate\/thomas-more/.test(line)) {
              lines.push(
                `${path.relative(REPO, file).split(path.sep).join('/')}: ${line.trim()}`,
              );
            }
          }
        }
      }
    };
    for (const dir of ['cli', 'lib', 'src', 'scripts', 'vscode']) {
      walk(path.join(REPO, dir));
    }
    assert.deepEqual(lines, [
      "cli/migrate.js: PLAN_STEPS.push(require('../lib/migrate/thomas-more'));",
    ]);
  });

  it('keeps both in sources/thomas-more/ and names them by their path', () => {
    const made = course();
    const plan = migrate(made);
    const { dir } = made;

    assert.deepEqual(
      read(dir, 'sources/thomas-more/theme.css'),
      Buffer.from(SHIPPED['src/css/themes/thomas-more.css']),
    );
    for (const key of Object.keys(SHIPPED).filter((k) =>
      k.startsWith('export-styles/'),
    )) {
      const to = key.replace(
        'export-styles/thomas-more',
        'sources/thomas-more/export-style',
      );
      assert.deepEqual(read(dir, to), Buffer.from(SHIPPED[key]), to);
    }
    assert.equal(exists(dir, 'src/css/themes/thomas-more.css'), false);
    assert.equal(exists(dir, 'export-styles'), false);

    const text = read(dir, 'course.config.yml').toString();
    assert.equal(
      text,
      CONFIG.replace(
        'theme: thomas-more',
        'theme: sources/thomas-more/theme.css',
      ).replace(
        'style: thomas-more # the house style',
        'style: sources/thomas-more/export-style # the house style',
      ),
    );
    const config = yaml.load(text);
    assert.equal(config.theme, 'sources/thomas-more/theme.css');
    assert.equal(config.export.style, 'sources/thomas-more/export-style');
    assert.ok(
      fs.existsSync(
        path.join(resolveStyleDir(config.export.style, dir), 'template.typ'),
      ),
    );

    assert.ok(
      plan.notes.some((note) =>
        /^Kept the Thomas More theme as sources\/thomas-more\/theme\.css and export style as sources\/thomas-more\/export-style\/, .* names them by their path\./.test(
          note,
        ),
      ),
      plan.notes.join('\n'),
    );
    assert.ok(!plan.notes.some((note) => /is your own theme/.test(note)));
  });

  it('keeps an edited theme as it is, and lists nothing of it for porting', () => {
    const edited = ':root { --cw-accent: #c53707; }\n';
    const made = course({
      edit: (dir) =>
        fs.writeFileSync(
          path.join(dir, 'src/css/themes/thomas-more.css'),
          edited,
        ),
    });
    const plan = migrate(made);
    assert.equal(
      read(made.dir, 'sources/thomas-more/theme.css').toString(),
      edited,
    );
    assert.deepEqual(
      plan.port.filter((entry) => /thomas-more/.test(entry.key)),
      [],
    );
  });

  it('keeps only what the course names', () => {
    const config = CONFIG.replace('theme: thomas-more', 'theme: github');
    const made = course({ config });
    migrate(made);
    assert.equal(exists(made.dir, 'sources/thomas-more/theme.css'), false);
    assert.ok(exists(made.dir, 'sources/thomas-more/export-style/logo.png'));
    const text = read(made.dir, 'course.config.yml').toString();
    assert.match(text, /^theme: github$/m);
    assert.match(text, /^ {2}style: sources\/thomas-more\/export-style /m);
  });

  it('does nothing for a course that names neither', () => {
    const config = 'title: A Course\ntheme: github\n';
    const made = course({ config });
    const plan = migrate(made);
    assert.equal(exists(made.dir, 'sources/thomas-more'), false);
    assert.equal(read(made.dir, 'course.config.yml').toString(), config);
    assert.ok(!plan.notes.some((note) => /Thomas More/.test(note)));
  });

  it('never writes over a file of the author in sources/thomas-more/', () => {
    const mine = '/* mine */\n';
    const made = course({
      edit: (dir) => {
        fs.mkdirSync(path.join(dir, 'sources', 'thomas-more'));
        fs.writeFileSync(
          path.join(dir, 'sources', 'thomas-more', 'theme.css'),
          mine,
        );
      },
    });
    const plan = migrate(made);
    assert.equal(
      read(made.dir, 'sources/thomas-more/theme.css').toString(),
      mine,
    );
    assert.equal(read(made.dir, 'course.config.yml').toString(), CONFIG);
    assert.ok(
      plan.notes.some((note) =>
        /are yours already: sources\/thomas-more\/theme\.css\. Nothing of them was kept/.test(
          note,
        ),
      ),
    );
  });

  it('rewrites a course.config.yml with CRLF line endings', () => {
    const config = CONFIG.replace(/\n/g, '\r\n');
    const made = course({ config });
    migrate(made);
    const loaded = yaml.load(read(made.dir, 'course.config.yml').toString());
    assert.equal(loaded.theme, 'sources/thomas-more/theme.css');
    assert.equal(loaded.export.style, 'sources/thomas-more/export-style');
  });

  for (const stage of ['write', 'skills', 'signals']) {
    it(`keeps both when a run interrupted before "${stage}" is finished`, () => {
      const whole = course();
      migrate(whole);

      const { dir, manifest } = course();
      const plan = planMigration({ root: dir, manifest, apply: true });
      assert.throws(
        () =>
          applyMigration(plan, {
            step: (at) => {
              if (at === stage) throw new Error('interrupted');
            },
          }),
        /interrupted/,
      );
      const again = planMigration({ root: dir, manifest, apply: true });
      assert.equal(again.resume, true);
      applyMigration(again);

      assert.ok(exists(dir, 'sources/thomas-more/theme.css'));
      assert.ok(exists(dir, 'sources/thomas-more/export-style/logo.png'));
      const theirs = snapshot(whole.dir);
      const ours = snapshot(dir);
      for (const key of Object.keys(theirs).filter(
        (k) => k.startsWith('sources/') || k === 'course.config.yml',
      )) {
        assert.equal(ours[key], theirs[key], key);
      }
    });
  }
});
