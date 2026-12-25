const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const matter = require('gray-matter');
const { spawnSync } = require('child_process');

const { _splitFile, _bodyOf } = require('../../cli/split-item');

/**
 * Create a markdown file with frontmatter and body content.
 */
function createMdFile(dir, name, frontmatter, body) {
  const content = matter.stringify('\n' + body + '\n', frontmatter);
  fs.writeFileSync(path.join(dir, name), content, 'utf8');
}

describe('the frontmatter lines _bodyOf counts', () => {
  it('counts frontmatter lines including delimiters', () => {
    const raw = '---\ntitle: Test\ncanvas_type: page\n---\nBody here';
    assert.equal(_bodyOf(raw).frontmatter, 4);
  });

  it('returns 0 for files without frontmatter', () => {
    const raw = 'Just body content\nNo frontmatter';
    assert.equal(_bodyOf(raw).frontmatter, 0);
  });

  it('handles single-field frontmatter', () => {
    const raw = '---\ntitle: Test\n---\nBody';
    assert.equal(_bodyOf(raw).frontmatter, 3);
  });
});

describe('_splitFile', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'split-item-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('splits file at the given body line', async () => {
    createMdFile(
      tmpDir,
      '01-original.md',
      { title: 'Original' },
      'Line 1\nLine 2\nLine 3\nLine 4',
    );

    await _splitFile(
      path.join(tmpDir, '01-original.md'),
      2,
      'Part Two',
      tmpDir,
    );

    const original = matter(
      fs.readFileSync(path.join(tmpDir, '01-original.md'), 'utf8'),
    );
    const originalBody = original.content.trim();
    assert.ok(originalBody.includes('Line 1'));
    assert.ok(originalBody.includes('Line 2'));
    assert.ok(!originalBody.includes('Line 3'));

    const newFile = matter(
      fs.readFileSync(path.join(tmpDir, '02-part-two.md'), 'utf8'),
    );
    const newBody = newFile.content.trim();
    assert.ok(newBody.includes('Line 3'));
    assert.ok(newBody.includes('Line 4'));
    assert.ok(!newBody.includes('Line 1'));
  });

  it('original file keeps its frontmatter', async () => {
    createMdFile(
      tmpDir,
      '01-original.md',
      { title: 'Original', canvas_type: 'page', lesson: 3 },
      'Line 1\nLine 2\nLine 3',
    );

    await _splitFile(
      path.join(tmpDir, '01-original.md'),
      1,
      'Part Two',
      tmpDir,
    );

    const original = matter(
      fs.readFileSync(path.join(tmpDir, '01-original.md'), 'utf8'),
    );
    assert.equal(original.data.title, 'Original');
    assert.equal(original.data.canvas_type, 'page');
    assert.equal(original.data.lesson, 3);
  });

  it('new file carries the frontmatter over under its own title', async () => {
    createMdFile(
      tmpDir,
      '01-original.md',
      { title: 'Original', canvas_type: 'page', lesson: 3 },
      'Line 1\nLine 2\nLine 3',
    );

    await _splitFile(
      path.join(tmpDir, '01-original.md'),
      1,
      'New Title',
      tmpDir,
    );

    // The title is the only key the split changes: identity lives in
    // `.canvas-sync.json` keyed by path, so the new path is a new item and
    // nothing in the file has to be cleared to make that true.
    const newFile = matter(
      fs.readFileSync(path.join(tmpDir, '02-new-title.md'), 'utf8'),
    );
    assert.equal(newFile.data.title, 'New Title');
    assert.equal(newFile.data.canvas_type, 'page');
    assert.equal(newFile.data.lesson, 3);
  });

  it('new file is inserted at correct position with renumbering', async () => {
    createMdFile(tmpDir, '01-first.md', { title: 'First' }, 'A1\nA2\nA3');
    createMdFile(tmpDir, '02-second.md', { title: 'Second' }, 'B');
    createMdFile(tmpDir, '03-third.md', { title: 'Third' }, 'C');

    await _splitFile(
      path.join(tmpDir, '01-first.md'),
      1,
      'First Part Two',
      tmpDir,
    );

    const files = fs.readdirSync(tmpDir).sort();
    assert.deepStrictEqual(files, [
      '01-first.md',
      '02-first-part-two.md',
      '03-second.md',
      '04-third.md',
    ]);
  });

  it('handles split at last line minus one', async () => {
    createMdFile(
      tmpDir,
      '01-original.md',
      { title: 'Original' },
      'Line 1\nLine 2\nLine 3',
    );

    await _splitFile(
      path.join(tmpDir, '01-original.md'),
      2,
      'Last Line',
      tmpDir,
    );

    const original = matter(
      fs.readFileSync(path.join(tmpDir, '01-original.md'), 'utf8'),
    );
    assert.ok(original.content.trim().includes('Line 2'));
    assert.ok(!original.content.trim().includes('Line 3'));

    const newFile = matter(
      fs.readFileSync(path.join(tmpDir, '02-last-line.md'), 'utf8'),
    );
    assert.ok(newFile.content.trim().includes('Line 3'));
  });
});

/**
 * `--line N` is a line of the file as an editor numbers it, so the first half
 * ends with the text of that line in every form a file is saved in (C-29 of
 * the engine review). The command runs whole: the frontmatter is counted
 * before `_splitFile` is called.
 */
describe('split-item --file --line on the lines an editor shows', () => {
  const LINES = [
    '---',
    'title: Loops',
    'published: true',
    '---',
    '',
    'One, see [the summary](02-summary.md).',
    '',
    'Two',
    '',
    'Three, see [the summary](02-summary.md).',
  ];

  function split(t, text, line) {
    const dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'split-item-form-')),
    );
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const module = path.join(dir, 'course', '01-intro');
    fs.mkdirSync(module, { recursive: true });
    fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Test\n');
    fs.writeFileSync(path.join(module, '01-loops.md'), text);
    fs.writeFileSync(
      path.join(module, '02-summary.md'),
      '---\r\ntitle: Summary\r\n---\r\n\r\nBack to [loops](02-summary.md).\r\n',
    );
    const result = spawnSync(
      process.execPath,
      [
        path.join(__dirname, '..', '..', 'cli', 'index.js'),
        'split-item',
        ...['--file', 'course/01-intro/01-loops.md', '--line', String(line)],
        ...['--title', 'More loops'],
      ],
      {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        input: '',
        encoding: 'utf8',
      },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const read = (name) => fs.readFileSync(path.join(module, name), 'utf8');
    return {
      first: read('01-loops.md'),
      second: read('02-more-loops.md'),
      sibling: read('03-summary.md'),
    };
  }

  const FIRST = [...LINES.slice(0, 8), '']
    .join('\n')
    .replace('02-summary', '03-summary');
  const SECOND = [
    '---',
    'title: More loops',
    'published: true',
    '---',
    '',
    'Three, see [the summary](03-summary.md).',
    '',
  ].join('\n');
  const crlf = (text) => text.replaceAll('\n', '\r\n');

  for (const [form, mark, eol] of [
    ['LF', '', '\n'],
    ['CRLF', '', '\r\n'],
    ['LF behind a byte order mark', '\uFEFF', '\n'],
    ['CRLF behind a byte order mark', '\uFEFF', '\r\n'],
  ]) {
    it(`cuts a file with ${form} there, and keeps that in both halves`, (t) => {
      const text = mark + [...LINES, ''].join(eol);
      const halves = split(t, text, 8);
      const like = eol === '\r\n' ? crlf : (body) => body;
      assert.equal(halves.first, mark + like(FIRST));
      assert.equal(halves.second, like(SECOND));
    });
  }

  it('leaves the line endings of a page whose link it respells', (t) => {
    const { sibling } = split(t, [...LINES, ''].join('\n'), 8);
    assert.equal(
      sibling,
      crlf('---\ntitle: Summary\n---\n\nBack to [loops](03-summary.md).\n'),
    );
  });

  it('counts an empty first line of a file without frontmatter', (t) => {
    const { first, second } = split(t, '\n- One\n- Two\n- Three\n', 3);
    assert.equal(first, '- One\n- Two\n');
    assert.match(second, /\n\n- Three\n$/);
  });

  it('counts a fence with a space behind it', (t) => {
    const text = [...LINES, ''].join('\n').replace(/^---$/gm, '--- ');
    const { first, second } = split(t, text, 8);
    assert.match(first, /Two\n$/);
    assert.match(second, /\n\nThree, [^\n]*\n$/);
  });
});
