const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  courseRelativeBatches,
  courseRelativePath,
  findLinksTo,
  relinkCourse,
} = require('../../lib/convert/relink-files');
const { seedPrettierConfig } = require('../helpers/prettier-config');

/**
 * `relinkCourse` runs after a command has renamed things on disk. Each test
 * builds a small repository in a temp directory, makes the rename itself, and
 * hands over the batches the command would have, so what is pinned is the
 * state of every file afterwards — the ones that should change and, as much,
 * the ones that should not.
 */
describe('relinkCourse', () => {
  let repoDir;
  let courseDir;
  let lines;
  const log = {
    info: (line) => lines.push(line),
    warn: (line) => lines.push(line),
  };

  function write(rel, text) {
    const file = path.join(repoDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  }
  const read = (rel) => fs.readFileSync(path.join(repoDir, rel), 'utf8');
  const rename = (from, to) =>
    fs.renameSync(path.join(courseDir, from), path.join(courseDir, to));

  beforeEach(() => {
    repoDir = seedPrettierConfig(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cw-relink-')),
    );
    courseDir = path.join(repoDir, 'course');
    lines = [];
  });

  afterEach(() => {
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  it('follows a module rename through every file that links into it', async () => {
    write(
      'course/index.md',
      '---\ntitle: Home\n---\n\nStart with [basics](02-basics/01-start.md).\n',
    );
    write(
      'course/01-intro/01-welcome.md',
      '---\ntitle: Welcome\n---\n\nNext: [start](../02-basics/01-start.md#first).\n',
    );
    write(
      'course/01-intro/_notes.md',
      'Internal: [start](../02-basics/01-start.md)\n',
    );
    write(
      'course/01-intro/_files/pack.md',
      'Pack: [start](../../02-basics/01-start.md)\n',
    );
    write(
      'course/02-basics/01-start.md',
      '---\ntitle: Start\n---\n\nBack to [welcome](../01-intro/01-welcome.md).\n',
    );
    write(
      'exports/toc.md',
      '---\ntitle: "Course"\n---\n\n# Delete lines\n\n## Basics\n\n- 02-basics/01-start.md  # Start\n',
    );
    write(
      'sources/study-packs/test-1.toc.md',
      '- 01-intro/01-welcome.md  # Welcome\n- 02-basics/01-start.md  # Start\n',
    );
    write('sources/study-packs/notes.md', '- 02-basics/01-start.md\n');

    rename('02-basics', '03-basics');
    const written = await relinkCourse(
      courseRelativeBatches(
        [
          {
            fromDir: courseDir,
            renames: [{ from: '02-basics', to: '03-basics' }],
          },
        ],
        courseDir,
      ),
      { courseDir, repoDir, log },
    );

    assert.deepEqual(written, [
      'course/01-intro/01-welcome.md',
      'course/01-intro/_files/pack.md',
      'course/01-intro/_notes.md',
      'course/index.md',
      'exports/toc.md',
      'sources/study-packs/test-1.toc.md',
    ]);
    assert.match(read('course/index.md'), /\(03-basics\/01-start\.md\)/);
    assert.match(
      read('course/01-intro/01-welcome.md'),
      /\(\.\.\/03-basics\/01-start\.md#first\)/,
    );
    assert.match(
      read('course/01-intro/_notes.md'),
      /\(\.\.\/03-basics\/01-start\.md\)/,
    );
    assert.match(
      read('course/01-intro/_files/pack.md'),
      /\(\.\.\/\.\.\/03-basics\/01-start\.md\)/,
    );
    assert.match(
      read('exports/toc.md'),
      /^- 03-basics\/01-start\.md {2}# Start$/m,
    );
    assert.equal(
      read('sources/study-packs/test-1.toc.md'),
      '- 01-intro/01-welcome.md  # Welcome\n- 03-basics/01-start.md  # Start\n',
    );
    // Only *.toc.md files are recipes.
    assert.equal(
      read('sources/study-packs/notes.md'),
      '- 02-basics/01-start.md\n',
    );
    assert.ok(lines.includes('[relink] course/index.md: 1 link'));
  });

  it('leaves files with nothing to change byte-identical, mtime included', async () => {
    const untouched =
      '---\n# an author comment\ntitle:   Spaced\n---\n\n[Local](./02-other.md)\n';
    write('course/01-a/01-page.md', untouched);
    write('course/01-a/02-other.md', '---\ntitle: Other\n---\n\nBody.\n');
    write('course/01-a/03-old.md', '---\ntitle: Old\n---\n\nBody.\n');
    const file = path.join(courseDir, '01-a/01-page.md');
    const past = new Date('2020-01-01T00:00:00Z');
    fs.utimesSync(file, past, past);

    rename('01-a/03-old.md', '01-a/03-new.md');
    const written = await relinkCourse(
      [[{ from: '01-a/03-old.md', to: '01-a/03-new.md' }]],
      { courseDir, repoDir, log },
    );

    assert.deepEqual(written, []);
    assert.equal(read('course/01-a/01-page.md'), untouched);
    assert.equal(fs.statSync(file).mtimeMs, past.getTime());
  });

  it('fixes a moved file’s outgoing links and its file_ref, keeping its frontmatter', async () => {
    write(
      'course/01-a/03-wrapper.md',
      [
        '---',
        '# kept as written',
        'title: Syllabus',
        'canvas_type: file',
        'file_ref: _files/syllabus.pdf',
        '---',
        '',
        'See [the next page in this module](04-next.md) and ![logo](_files/logo.png).',
        '',
      ].join('\n'),
    );
    write('course/01-a/04-next.md', '---\ntitle: Next\n---\n\nBody.\n');
    write('course/02-b/01-first.md', '---\ntitle: First\n---\n\nBody.\n');

    fs.mkdirSync(path.join(courseDir, '02-b'), { recursive: true });
    rename('01-a/03-wrapper.md', '02-b/02-wrapper.md');
    rename('01-a/04-next.md', '01-a/03-next.md');
    const batches = courseRelativeBatches(
      [
        {
          fromDir: path.join(courseDir, '01-a'),
          toDir: path.join(courseDir, '02-b'),
          renames: [{ from: '03-wrapper.md', to: '02-wrapper.md' }],
        },
        {
          fromDir: path.join(courseDir, '01-a'),
          renames: [{ from: '04-next.md', to: '03-next.md' }],
        },
      ],
      courseDir,
    );
    const written = await relinkCourse(batches, { courseDir, repoDir, log });

    assert.deepEqual(written, ['course/02-b/02-wrapper.md']);
    assert.equal(
      read('course/02-b/02-wrapper.md'),
      [
        '---',
        '# kept as written',
        'title: Syllabus',
        'canvas_type: file',
        'file_ref: ../01-a/_files/syllabus.pdf',
        '---',
        '',
        // The longer links push the line past 80, and the write goes through
        // Prettier, so it is rewrapped the way `npm run format` would.
        'See [the next page in this module](../01-a/03-next.md) and',
        '![logo](../01-a/_files/logo.png).',
        '',
      ].join('\n'),
    );
    assert.ok(lines.includes('[relink] course/02-b/02-wrapper.md: 3 links'));
  });

  it('does nothing, and reads nothing, for renames that rename nothing', async () => {
    assert.deepEqual(await relinkCourse([], { courseDir, repoDir, log }), []);
    assert.deepEqual(lines, []);
  });
});

describe('courseRelativeBatches', () => {
  it('spells each rename course-relative, keeping batches apart and dropping empty ones', () => {
    const courseDir = path.join(os.tmpdir(), 'course');
    const batches = courseRelativeBatches(
      [
        {
          fromDir: path.join(courseDir, '02-dest'),
          renames: [{ from: '02-b.md', to: '03-b.md' }],
        },
        { fromDir: path.join(courseDir, '01-src'), renames: [] },
        {
          fromDir: path.join(courseDir, '01-src'),
          toDir: path.join(courseDir, '02-dest'),
          renames: [{ from: '03-move.md', to: '02-move.md' }],
        },
      ],
      courseDir,
    );
    assert.deepEqual(batches, [
      [{ from: '02-dest/02-b.md', to: '02-dest/03-b.md' }],
      [{ from: '01-src/03-move.md', to: '02-dest/02-move.md' }],
    ]);
  });

  it('drops a rename outside courseDir, and a batch it empties', () => {
    // The tests drive `_moveEntry` and friends in a temp directory with
    // `courseDir` left at the project's own course: such a rename must not
    // send the relinker over the repository's pages.
    const courseDir = path.join(os.tmpdir(), 'cw-x', 'course');
    const elsewhere = path.join(os.tmpdir(), 'cw-y', 'mod');
    assert.deepEqual(
      courseRelativeBatches(
        [
          { fromDir: elsewhere, renames: [{ from: '02-a.md', to: '01-a.md' }] },
          {
            fromDir: courseDir,
            renames: [{ from: '02-m', to: '01-m' }],
          },
        ],
        courseDir,
      ),
      [[{ from: '02-m', to: '01-m' }]],
    );
  });

  it('names a module folder by itself', () => {
    const courseDir = path.join(os.tmpdir(), 'course');
    assert.equal(courseRelativePath(courseDir, courseDir, '01-a'), '01-a');
  });
});

describe('findLinksTo', () => {
  let repoDir;
  let courseDir;

  function write(rel, text) {
    const file = path.join(repoDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text, 'utf8');
  }

  beforeEach(() => {
    repoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-findlinks-'));
    courseDir = path.join(repoDir, 'course');
  });

  afterEach(() => {
    fs.rmSync(repoDir, { recursive: true, force: true });
  });

  it('counts links at a removed file or under a removed folder, per file', () => {
    write(
      'course/index.md',
      '[a](01-a/02-gone.md) [b](01-a/02-gone.md#x) [c](01-a/01-stay.md)\n',
    );
    write('course/01-a/01-stay.md', '---\nfile_ref: 02-gone.md\n---\n\nNo.\n');
    write('course/02-b/01-in.md', '[old](../03-old/01-p.md)\n');
    write('course/02-b/02-none.md', '[fine](01-in.md)\n');
    write('exports/toc.md', '- 01-a/02-gone.md\n- 03-old/01-p.md\n');

    assert.deepEqual(
      findLinksTo(['01-a/02-gone.md', '03-old'], { courseDir, repoDir }),
      [
        { file: 'course/01-a/01-stay.md', count: 1 },
        { file: 'course/02-b/01-in.md', count: 1 },
        { file: 'course/index.md', count: 2 },
        { file: 'exports/toc.md', count: 2 },
      ],
    );
  });

  it('reads each file from where it was before the renames', () => {
    // 03-p.md was renumbered onto the deleted 02-p.md's name, and the page
    // that links to both moved with the same renumber. Before the relink, its
    // links still say where things were.
    write('course/01-a/02-p.md', 'survivor\n');
    write('course/01-a/03-links.md', '[old](02-p.md) [new](03-p.md)\n');
    const batches = [
      [
        { from: '01-a/03-p.md', to: '01-a/02-p.md' },
        { from: '01-a/04-links.md', to: '01-a/03-links.md' },
      ],
    ];

    assert.deepEqual(
      findLinksTo(['01-a/02-p.md'], { courseDir, repoDir, batches }),
      [{ file: 'course/01-a/03-links.md', count: 1 }],
    );
  });

  it('finds nothing when nothing was removed', () => {
    write('course/index.md', '[a](01-a/01-x.md)\n');
    assert.deepEqual(findLinksTo([], { courseDir, repoDir }), []);
  });
});
