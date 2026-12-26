const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
const CLI = path.join(REPO, 'cli', 'index.js');

/**
 * A course project as 2.0 will ship one: `course.config.yml` and `course/`,
 * and nothing of the tooling. No themes, no export styles, no templates, no
 * `cli/`. Every command run against it has to find the package's own files in
 * the package and the course's files in the project, which in this checkout
 * are one folder and so cannot tell a mix-up apart.
 */
describe('a thin project, driven through CW_PROJECT_ROOT', () => {
  let dir;

  before(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-thin-')));
    fs.writeFileSync(
      path.join(dir, 'course.config.yml'),
      'title: Thin Course\nlanguage: en\n',
    );
    const module = path.join(dir, 'course', '01-intro');
    fs.mkdirSync(module, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'course', 'index.md'),
      '---\ntitle: Home\n---\n\nHello.\n',
    );
    fs.writeFileSync(
      path.join(module, '_category_.json'),
      '{ "label": "Intro", "position": 1 }\n',
    );
    fs.writeFileSync(
      path.join(module, '01-welcome.md'),
      '---\ntitle: Welcome\n---\n\nHello.\n',
    );
  });

  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  function course(...args) {
    return spawnSync(process.execPath, [CLI, ...args], {
      cwd: dir,
      env: { ...process.env, CW_PROJECT_ROOT: dir },
      input: '',
      encoding: 'utf8',
      timeout: 60000,
    });
  }

  it('validates', () => {
    const run = course('validate');
    assert.equal(run.status, 0, run.stderr + run.stdout);
    assert.match(run.stdout, /All checks passed/);
  });

  it('runs every pre-ship check through the package CLI', () => {
    // `check` starts each check as a child of cli/index.js, which the project
    // does not have.
    const run = course('check');
    assert.equal(run.status, 0, run.stderr + run.stdout);
  });

  it('exports into the project, not into the package', () => {
    const run = course('export', '-f', 'md', '-m', '01');
    assert.equal(run.status, 0, run.stderr);
    assert.ok(fs.existsSync(path.join(dir, 'exports', '01-intro.md')));
  });

  it('reports the package folders, each one there', () => {
    const run = course('paths', '--json');
    assert.equal(run.status, 0, run.stderr);
    const paths = JSON.parse(run.stdout);
    assert.deepEqual(Object.keys(paths), [
      'package',
      'exportStyles',
      'themes',
      'templates',
      'docs',
      'skills',
    ]);
    assert.equal(paths.package, REPO);
    for (const [key, folder] of Object.entries(paths)) {
      assert.ok(fs.statSync(folder).isDirectory(), `${key}: ${folder}`);
      assert.ok(!folder.startsWith(dir), `${key} points into the project`);
    }
  });

  it('resolves a built-in theme and export style in the package', () => {
    // The project has no src/css/themes/ and no export-styles/, so a lookup
    // left on the project root finds nothing here. In this checkout both roots
    // are one folder and the same mistake passes every other test.
    const probe = `
      const { loadTheme } = require('./lib/config/theme');
      const { resolveStyle } = require('./lib/export/style-resolver');
      const style = resolveStyle({ style: 'generic' });
      process.stdout.write(JSON.stringify({
        theme: loadTheme().file,
        style: [style.dir, style.template, style.filter, style.sample],
      }));`;
    const run = spawnSync(process.execPath, ['-e', probe], {
      cwd: REPO,
      env: { ...process.env, CW_PROJECT_ROOT: dir },
      encoding: 'utf8',
      timeout: 60000,
    });
    assert.equal(run.status, 0, run.stderr);
    const seen = JSON.parse(run.stdout);
    for (const file of [seen.theme, ...seen.style]) {
      assert.ok(
        file.startsWith(REPO + path.sep),
        `not in the package: ${file}`,
      );
      assert.ok(fs.existsSync(file), file);
    }
  });

  it('runs setup from the package templates', () => {
    // Taken only when they are there and can be read.
    fs.mkdirSync(path.join(dir, 'sources'), { recursive: true });
    fs.copyFileSync(
      path.join(REPO, 'src', 'css', 'themes', 'github.css'),
      path.join(dir, 'sources', 'my-theme.css'),
    );
    fs.cpSync(
      path.join(REPO, 'export-styles', 'generic'),
      path.join(dir, 'sources', 'my-style'),
      { recursive: true },
    );
    const run = course(
      'setup',
      '--yes',
      '--no-canvas',
      '--language',
      'nl',
      '--title',
      'Dunne cursus',
      '--readme',
      'copy',
      '--course-context',
      'copy',
      '--writing-style',
      'nl-be',
      '--course-home',
      'copy',
      '--tutorial',
      'keep',
      '--theme',
      'sources/my-theme.css',
      '--export-style',
      'sources/my-style',
    );
    assert.equal(run.status, 0, run.stderr + run.stdout);
    for (const file of [
      'README.md',
      'course/index.md',
      'context/course-context.md',
      'context/writing-style.md',
    ]) {
      assert.ok(fs.existsSync(path.join(dir, file)), `${file} not installed`);
    }
    const config = fs.readFileSync(path.join(dir, 'course.config.yml'), 'utf8');
    assert.match(config, /^theme: sources\/my-theme\.css$/m);
    assert.match(config, /^ {2}style: sources\/my-style$/m);
    // Nothing of the package was copied in on the way.
    for (const owned of ['templates', 'export-styles', 'src', 'cli']) {
      assert.ok(!fs.existsSync(path.join(dir, owned)), `${owned}/ appeared`);
    }
  });
});
