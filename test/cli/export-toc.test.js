const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');

describe('npx coursewright export-toc over an existing file', () => {
  // exports/ is gitignored, so a curated TOC written over is gone for good.
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-toc-'));
    fs.writeFileSync(path.join(dir, 'package.json'), '{}\n');
    const page = path.join(dir, 'course', '01-a', '01-page.md');
    fs.mkdirSync(path.dirname(page), { recursive: true });
    fs.writeFileSync(page, '---\ntitle: Page\n---\n\nBody.\n');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function exportToc(args = []) {
    return spawnSync(process.execPath, [CLI, 'export-toc', ...args], {
      cwd: dir,
      env: { ...process.env, CW_PROJECT_ROOT: dir },
      input: '',
      encoding: 'utf8',
      timeout: 30000,
    });
  }

  it('writes a TOC when there is none', () => {
    const run = exportToc();
    assert.equal(run.status, 0, run.stderr);
    assert.match(
      fs.readFileSync(path.join(dir, 'exports', 'toc.md'), 'utf8'),
      /01-a\/01-page\.md/,
    );
  });

  it('names one with a space in its name in quotes in the command to run', () => {
    const run = exportToc(['-o', 'exports/my list.md']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /export --toc (['"])exports.my list\.md\1$/m);
  });

  it('refuses to replace an existing one and leaves it alone', () => {
    const toc = path.join(dir, 'exports', 'toc.md');
    fs.mkdirSync(path.dirname(toc), { recursive: true });
    fs.writeFileSync(toc, '- my curated line\n');
    const run = exportToc();
    assert.equal(run.status, 1);
    assert.match(run.stderr, /already exists[\s\S]*--force/);
    assert.equal(fs.readFileSync(toc, 'utf8'), '- my curated line\n');
  });

  it('replaces it with --force', () => {
    const toc = path.join(dir, 'exports', 'toc.md');
    fs.mkdirSync(path.dirname(toc), { recursive: true });
    fs.writeFileSync(toc, '- my curated line\n');
    const run = exportToc(['--force']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(fs.readFileSync(toc, 'utf8'), /01-a\/01-page\.md/);
  });
});
