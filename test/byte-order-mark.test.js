const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  insertFrontmatterKey,
  parseFrontmatter,
  setFrontmatterKey,
} = require('../lib/convert/frontmatter');
const {
  readPublishState,
  setFolderPublished,
} = require('../lib/project/category-file');
const {
  readManifest,
  serializeManifest,
} = require('../lib/project/managed-files');
const { staleInstall } = require('../lib/project/stale-install');
const { readSyncFile } = require('../lib/project/sync-file');
const {
  readRecord,
  serializeRecord,
} = require('../lib/project/upgrade-record');
const { emptyState, loadState, saveState } = require('../lib/sync/state');

/**
 * A byte order mark in front of a file the engine reads as text says nothing
 * about what the file holds: Windows PowerShell 5.1 writes one with
 * `Set-Content -Encoding UTF8`, and Git keeps it. It changes no answer, and
 * one rule says what a write does with it (`lib/text-form.js`): a file the
 * author writes as well keeps the form it has, a file the engine writes whole
 * gets no mark (X-43 of the engine review).
 */

const CLI = path.join(__dirname, '..', 'cli', 'index.js');
const MARK = '\uFEFF';

function project(t, files) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mark-')),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return {
    dir,
    file: (name) => path.join(dir, name),
    read: (name) => fs.readFileSync(path.join(dir, name), 'utf8'),
    run: (...args) => {
      const result = spawnSync(process.execPath, [CLI, ...args], {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        input: '',
        encoding: 'utf8',
      });
      const output = result.stdout + result.stderr;
      assert.equal(result.status, 0, output);
      return output;
    },
  };
}

describe('a JSON file behind a byte order mark', () => {
  const CATEGORY = `${MARK}{\r\n    "label": "Intro",\r\n    "position": 1,\r\n    "collapsed": false\r\n}\r\n`;

  it('says what a _category_.json says, and keeps its form in a write', (t) => {
    const { dir, read } = project(t, { '_category_.json': CATEGORY });
    assert.deepEqual(readPublishState(dir), {
      published: null,
      unpublishedFiles: new Set(),
    });
    setFolderPublished(dir, false);
    assert.equal(
      read('_category_.json'),
      CATEGORY.replace(
        'false\r\n',
        'false,\r\n    "customProps": {\r\n        "published": false\r\n    }\r\n',
      ),
    );
  });

  it('keeps the keys of a _category_.json through rename-module', (t) => {
    const { read, run } = project(t, {
      'course.config.yml': 'title: Test\n',
      'course/01-intro/_category_.json': CATEGORY,
    });
    const output = run(
      'rename-module',
      ...['--module', '01-intro', '--name', 'Start'],
    );
    assert.doesNotMatch(output, /warn/);
    assert.equal(
      read('course/01-start/_category_.json'),
      CATEGORY.replace('Intro', 'Start'),
    );
  });

  it('gives the sync state to both of its readers, and a save drops the mark', (t) => {
    const { file, read } = project(t, {});
    const target = file('.canvas-sync.json');
    const state = emptyState({
      CANVAS_API_URL: 'https://canvas.example.edu',
      CANVAS_COURSE_ID: '7',
    });
    saveState(state, target);
    const saved = read('.canvas-sync.json');
    fs.writeFileSync(target, MARK + saved.replace(/\n/g, '\r\n'));
    assert.equal(String(readSyncFile(target)?.courseId), '7');
    const loaded = loadState({ file: target, skipEnvCheck: true });
    saveState(loaded, target);
    assert.equal(read('.canvas-sync.json'), saved);
  });

  it('gives the two records of what was installed', (t) => {
    const manifest = serializeManifest({
      note: 'A note.',
      version: '2.0.0',
      files: { 'a.md': 'aaa' },
    });
    const record = serializeRecord({
      note: 'A note.',
      version: '2.0.0',
      files: { 'a.yml': { version: '2.0.0', hash: 'aaa' } },
      blocks: {},
    });
    const { file } = project(t, {
      'skills.json': manifest,
      'skills-marked.json': MARK + manifest,
      'managed.json': record,
      'managed-marked.json': MARK + record,
    });
    assert.deepEqual(
      readManifest(file('skills-marked.json')),
      readManifest(file('skills.json')),
    );
    assert.deepEqual(
      readRecord(file('managed-marked.json')),
      readRecord(file('managed.json')),
    );
  });

  it('gives the version the course asks for', (t) => {
    const { dir } = project(t, {
      'package.json': `${MARK}{"dependencies":{"coursewright":"^2.1.0"}}`,
    });
    assert.ok(staleInstall({ projectRoot: dir, running: '2.0.0' }));
  });
});

describe('a markdown file behind a byte order mark', () => {
  it('gets a frontmatter block behind the mark', () => {
    const text = `${MARK}## First\r\n\r\nText\r\n`;
    const expected = `${MARK}---\r\ntitle: A\r\n---\r\n\r\n## First\r\n\r\nText\r\n`;
    assert.equal(insertFrontmatterKey(text, 'title', 'A'), expected);
    assert.equal(setFrontmatterKey(text, 'title', 'A'), expected);
    assert.doesNotMatch(parseFrontmatter(expected).content, /\uFEFF/);
  });

  it('gets one when it holds nothing else', () => {
    assert.equal(
      insertFrontmatterKey(MARK, 'title', 'A'),
      `${MARK}---\ntitle: A\n---\n`,
    );
  });

  const page = (title, body) =>
    `${MARK}---\r\ntitle: ${title}\r\n---\r\n\r\n${body}\r\n`;

  it('keeps it, and its line endings, in rename-item and merge-items', (t) => {
    const { read, run } = project(t, {
      'course.config.yml': 'title: Test\n',
      'course/01-intro/01-loops.md': page('Loops', 'One'),
      'course/01-intro/02-more.md': page('More', 'Two'),
    });
    run(
      'rename-item',
      ...['--path', 'course/01-intro/01-loops.md', '--name', 'Repeating'],
    );
    assert.equal(
      read('course/01-intro/01-repeating.md'),
      page('Repeating', 'One'),
    );
    run(
      'merge-items',
      ...['--source', 'course/01-intro/02-more.md'],
      ...['--target', 'course/01-intro/01-repeating.md', '--yes'],
    );
    assert.equal(
      read('course/01-intro/01-repeating.md'),
      page('Repeating', 'One\r\n\r\n## More\r\n\r\nTwo'),
    );
  });
});
