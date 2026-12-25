const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { loadTheme } = require('../../lib/config/theme');
const { cliProject } = require('../helpers/cli-project');

/**
 * A theme and an export style are files of the project: one from outside it is
 * refused before it is read (defect l of the review of phase 6), in the flags
 * of `setup` and in `course.config.yml` alike.
 */

const REPO = path.join(__dirname, '..', '..');
const THEME = fs.readFileSync(path.join(REPO, 'src/css/themes/github.css'));

/**
 * A project beside a folder with a theme and a style that would do, so that
 * where they are is all there is against them.
 */
function project(t, files = {}) {
  const outer = cliProject(t, {
    'house/theme.css': THEME,
    'in/course.config.yml': 'title: Test\n',
    'in/course/01-a/01-one.md': '---\ntitle: One\n---\n',
    'in/sources/notes.md': 'x',
    ...files,
  });
  const style = path.join(outer.dir, 'house', 'style');
  fs.cpSync(path.join(REPO, 'export-styles', 'generic'), style, {
    recursive: true,
  });
  const dir = path.join(outer.dir, 'in');
  const run = (...args) =>
    outer.runWith({ cwd: dir, env: { CW_PROJECT_ROOT: dir } }, ...args);
  const config = (text) => outer.write('in/course.config.yml', text);
  return { ...outer, outer: outer.dir, dir, run, config };
}

/** A link in the project that leads out of it, or a skipped test. */
function link(t, target, name) {
  try {
    fs.symlinkSync(target, name, 'junction');
    return true;
  } catch {
    t.skip('this system makes no symbolic link');
    return false;
  }
}

const CASES = [
  ['--theme', 'theme', '../house/theme.css', (o) => `${o}/house/theme.css`],
  [
    '--export-style',
    'export style',
    '../house/style',
    (o) => `${o}/house/style`,
  ],
];
const inConfig = (label, value) =>
  label === 'theme'
    ? `title: Test\ntheme: ${value}\n`
    : `title: Test\nexport:\n  style: ${value}\n`;

for (const [flag, label, relative, absolute] of CASES) {
  describe(`a ${label} from outside the project`, () => {
    for (const [what, value] of [
      ['a relative path', () => relative],
      ['an absolute path', absolute],
      ['a path to nothing', () => '../none/x.css'],
    ]) {
      it(`is refused as ${what} in ${flag}`, (t) => {
        const { outer, run, snapshot } = project(t);
        const before = snapshot();
        const { status, output } = run('setup', '--yes', flag, value(outer));
        assert.equal(status, 1, output);
        assert.match(output, new RegExp(`${flag}: .*outside the project`));
        assert.doesNotMatch(output, /missing --cw|does not exist|\n\s+at /);
        assert.deepEqual(snapshot(), before);
      });

      it(`is refused as ${what} in course.config.yml`, (t) => {
        const { outer, run, config } = project(t);
        config(inConfig(label, value(outer)));
        const { output } = run('check');
        assert.match(
          output,
          new RegExp(`\\[check\\] ${label}: .*outside the project`),
        );
        assert.match(output, new RegExp(`FAILED: .*${label}`));
      });
    }

    it('is refused behind a link in the project', (t) => {
      const { outer, dir, run, config } = project(t);
      const target = path.join(dir, 'sources', path.basename(relative));
      if (!link(t, absolute(outer), target)) return;
      const value = `sources/${path.basename(relative)}`;
      const { status, output } = run('setup', '--yes', flag, value);
      assert.equal(status, 1, output);
      assert.match(output, /outside the project/);
      config(inConfig(label, value));
      assert.match(run('check').output, /outside the project/);
    });
  });
}

describe('a theme of the project', () => {
  it('is taken when the project itself is reached through a link', (t) => {
    const { dir, outer } = project(t, { 'in/sources/mine.css': THEME });
    fs.writeFileSync(
      path.join(dir, 'course.config.yml'),
      'title: Test\ntheme: sources/mine.css\n',
    );
    const other = path.join(outer, 'other');
    if (!link(t, dir, other)) return;
    assert.equal(loadTheme(other).name, 'sources/mine.css');
  });

  it('is refused when it is a folder', (t) => {
    const { run } = project(t);
    const { status, output } = run('setup', '--yes', '--theme', 'sources/');
    assert.equal(status, 1, output);
    assert.match(output, /--theme: The theme "sources\/" names no file/);
  });
});

describe('export --style', () => {
  it('still takes a style from anywhere for one export', (t) => {
    const { run } = project(t);
    const { output } = run('export', '--style', '../house/style');
    assert.doesNotMatch(output, /outside the project/);
  });
});
