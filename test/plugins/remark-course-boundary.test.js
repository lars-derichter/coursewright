const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const remarkCourseBoundary = require('../../src/plugins/remark-course-boundary');

/**
 * C-26: Docusaurus bundles the file behind any relative link or image it finds
 * on disk, so a page that linked to `../../evaluations/solutions.txt` put that
 * file on the public site. The plugin refuses every reference that resolves
 * outside course/. Pages are parsed with the remark Docusaurus uses, so the
 * nodes and their lines are the real ones.
 */

let project;
let courseDir;
let page;
let parse;

before(async () => {
  const { unified } = await import('unified');
  const { default: remarkParse } = await import('remark-parse');
  parse = (text) => unified().use(remarkParse).parse(text);

  project = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-boundary-'));
  courseDir = path.join(project, 'course');
  fs.mkdirSync(path.join(courseDir, '01-intro', '_files'), { recursive: true });
  fs.mkdirSync(path.join(project, 'evaluations'));
  fs.mkdirSync(path.join(project, 'static', 'img'), { recursive: true });
  fs.writeFileSync(path.join(project, 'static', 'img', 'logo.png'), 'x');
  fs.writeFileSync(path.join(project, 'secret.cfg'), 'x');
  fs.writeFileSync(path.join(project, 'evaluations', 'solutions.txt'), 'x');
  fs.writeFileSync(path.join(courseDir, '01-intro', '_files', 'a.pdf'), 'x');
  fs.symlinkSync(
    path.join(project, 'evaluations'),
    path.join(courseDir, '01-intro', 'linked'),
    'dir',
  );
  page = path.join(courseDir, '01-intro', '01-page.md');
});

after(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

/** Run the plugin over a page; the error it throws, or null. */
function check(markdown) {
  const transform = remarkCourseBoundary({ courseDir, projectDir: project });
  try {
    transform(parse(markdown), { path: page, data: {} });
    return null;
  } catch (err) {
    return err;
  }
}

describe('remark-course-boundary', () => {
  it('fails on a link out of course/, naming file, line and target', () => {
    const err = check('Intro.\n\n[notes](../../evaluations/solutions.txt)\n');
    assert.ok(err, 'the build was not stopped');
    assert.match(
      err.message,
      /course\/01-intro\/01-page\.md:3: \.\.\/\.\.\/evaluations\/solutions\.txt resolves outside course\//,
    );
  });

  it('fails on an image, a definition and a symlinked folder, listing each', () => {
    const err = check(
      [
        '![chart](../../evaluations/chart.png)',
        '',
        'See [the key][key].',
        '',
        '[key]: ../../evaluations/solutions.txt',
        '',
        '[through a link](linked/solutions.txt)',
        '',
      ].join('\n'),
    );
    assert.ok(err);
    const lines = err.message
      .split('\n')
      .slice(1)
      .map((line) => line.trim().split(' ')[0]);
    assert.deepEqual(lines, [
      'course/01-intro/01-page.md:1:',
      'course/01-intro/01-page.md:5:',
      'course/01-intro/01-page.md:7:',
    ]);
  });

  it('passes references inside course/, web addresses and anchors', () => {
    const err = check(
      [
        '[handout](_files/a.pdf) [up](../index.md) [course](../)',
        '[site](https://example.org/x) [anchor](#top) [mail](mailto:a@b.c)',
        '[spaced](_files/a%20b.pdf) ![img](/img/logo.png)',
        '',
        '```md',
        '[in code](../../evaluations/solutions.txt)',
        '```',
        '',
      ].join('\n'),
    );
    assert.equal(err, null);
  });

  // Docusaurus finds a file two more ways than by a path relative to the
  // page, and bundles it as readily: its `@site/` alias, joined to the
  // project folder, and a site-absolute path, joined to each static folder
  // with every `..` in it resolved.
  it('fails on an @site/ path that names a file outside course/ and static/', () => {
    const err = check(
      [
        '[key](@site/evaluations/solutions.txt)',
        '![chart](@site/evaluations/chart.png)',
        '[config](@site/secret.cfg)',
        '[climbing](@site/course/../evaluations/solutions.txt)',
        '[through a link](@site/course/01-intro/linked/solutions.txt)',
        '[encoded](%40site/evaluations/solutions.txt)',
        '',
        '[defined]: @site/evaluations/solutions.txt',
        '',
      ].join('\n'),
    );
    assert.ok(err, 'the build was not stopped');
    const lines = err.message.split('\n').slice(1);
    assert.deepEqual(
      lines.map((line) => line.trim().split(' ')[0]),
      [1, 2, 3, 4, 5, 6, 8].map((n) => `course/01-intro/01-page.md:${n}:`),
    );
    assert.match(
      lines[0],
      /:1: @site\/evaluations\/solutions\.txt resolves outside course\//,
    );
  });

  it('fails on a site-absolute path that climbs out of the static folder', () => {
    const err = check(
      [
        '[key](/../evaluations/solutions.txt)',
        '[encoded](/%2e%2e/evaluations/solutions.txt)',
        '![deeper](/img/../../evaluations/chart.png)',
        '',
      ].join('\n'),
    );
    assert.ok(err, 'the build was not stopped');
    assert.deepEqual(
      err.message
        .split('\n')
        .slice(1)
        .map((line) => line.trim().split(' ')[0]),
      [1, 2, 3].map((n) => `course/01-intro/01-page.md:${n}:`),
    );
  });

  it('passes an @site/ path into course/ or static/, and a site-absolute one', () => {
    const err = check(
      [
        '[handout](@site/course/01-intro/_files/a.pdf)',
        '[page](@site/course/01-intro/01-page.md)',
        '![logo](@site/static/img/logo.png) ![same](/img/logo.png)',
        '![inside](/img/../img/logo.png) [root](/)',
        '',
      ].join('\n'),
    );
    assert.equal(err, null);
  });
});
