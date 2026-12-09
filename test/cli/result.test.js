const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { reportResult, RESULT_PREFIX } = require('../../cli/result');
const { PROJECT_ROOT } = require('../../cli/project-root');

const CLI = path.resolve(__dirname, '../../cli/index.js');

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A throwaway project with two modules, the first holding the given items.
 * Driven in a child process with `CW_PROJECT_ROOT`, for the reason
 * `test/cli/delete-module.test.js` gives.
 */
function project(itemNames) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-result-'));
  made.push(dir);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    '{ "name": "fixture", "private": true }\n',
    'utf8',
  );
  for (const mod of ['01-one', '02-two']) {
    fs.mkdirSync(path.join(dir, 'course', mod), { recursive: true });
  }
  for (const name of itemNames) {
    fs.writeFileSync(
      path.join(dir, 'course', '01-one', name),
      `---\ntitle: ${name}\n---\n`,
      'utf8',
    );
  }
  return dir;
}

function run(dir, args, { result = true } = {}) {
  const env = { ...process.env, CW_PROJECT_ROOT: dir };
  delete env.CW_RESULT;
  if (result) env.CW_RESULT = '1';
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env,
    input: '',
    encoding: 'utf8',
    timeout: 30000,
  });
}

/** Every result line in a run's stdout, parsed. */
function results(stdout) {
  return stdout
    .split('\n')
    .filter((line) => line.startsWith(RESULT_PREFIX))
    .map((line) => JSON.parse(line.slice(RESULT_PREFIX.length)));
}

describe('CW_RESULT: the line item commands print for a caller', () => {
  it('names what new-item created, relative to the project', () => {
    const dir = project(['01-a.md']);
    const out = run(dir, [
      'new-item',
      '--module',
      '01-one',
      '--type',
      'page',
      '--name',
      'Arrays',
    ]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(results(out.stdout), [
      { created: ['course/01-one/02-arrays.md'] },
    ]);
  });

  it('names a created subsection by its folder', () => {
    const dir = project([]);
    const out = run(dir, [
      'new-item',
      '--module',
      '02-two',
      '--type',
      'subsection',
      '--name',
      'Extras',
    ]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(results(out.stdout), [
      { created: ['course/02-two/01-extras'] },
    ]);
  });

  it('names both ends of a rename', () => {
    const dir = project(['01-a.md', '02-loops.md']);
    const out = run(dir, [
      'rename-item',
      '--path',
      'course/01-one/02-loops.md',
      '--name',
      'While Loops',
    ]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(results(out.stdout), [
      {
        renamed: {
          from: 'course/01-one/02-loops.md',
          to: 'course/01-one/02-while-loops.md',
        },
      },
    ]);
  });

  it('follows the moved item through a reorder, not its neighbours', () => {
    const dir = project(['01-a.md', '02-b.md', '03-c.md']);
    const out = run(dir, [
      'move-item',
      '--path',
      'course/01-one/03-c.md',
      '--position',
      '1',
    ]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(results(out.stdout), [
      {
        moved: { from: 'course/01-one/03-c.md', to: 'course/01-one/01-c.md' },
      },
    ]);
  });

  it('names a reorder that left the item where it was', () => {
    const dir = project(['01-a.md', '02-b.md']);
    const out = run(dir, [
      'move-item',
      '--path',
      'course/01-one/01-a.md',
      '--position',
      '1',
    ]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(results(out.stdout), [
      {
        moved: { from: 'course/01-one/01-a.md', to: 'course/01-one/01-a.md' },
      },
    ]);
  });

  it('names where movetomodule-item put the item', () => {
    const dir = project(['01-a.md', '02-b.md']);
    const out = run(dir, [
      'movetomodule-item',
      '--path',
      'course/01-one/01-a.md',
      '--to-module',
      '02-two',
    ]);
    assert.equal(out.status, 0, out.stderr);
    assert.deepEqual(results(out.stdout), [
      {
        moved: { from: 'course/01-one/01-a.md', to: 'course/02-two/01-a.md' },
      },
    ]);
  });

  it('prints nothing of the kind unless asked', () => {
    const dir = project(['01-a.md']);
    const out = run(
      dir,
      ['new-item', '--module', '01-one', '--type', 'page', '--name', 'B'],
      { result: false },
    );
    assert.equal(out.status, 0, out.stderr);
    assert.doesNotMatch(out.stdout, /CW_RESULT/);
  });

  it('prints no result for a run that failed', () => {
    const dir = project(['01-a.md']);
    const out = run(dir, [
      'rename-item',
      '--path',
      'course/01-one/09-missing.md',
      '--name',
      'X',
    ]);
    assert.notEqual(out.status, 0);
    assert.deepEqual(results(out.stdout), []);
  });
});

describe('reportResult', () => {
  const capture = (fn) => {
    const lines = [];
    const original = console.log;
    console.log = (line) => lines.push(line);
    try {
      fn();
    } finally {
      console.log = original;
    }
    return lines;
  };

  it('writes forward slashes on every platform', () => {
    const abs = path.join(PROJECT_ROOT, 'course', '01-one', '02-b.md');
    const lines = capture(() =>
      reportResult({ created: [abs] }, { CW_RESULT: '1' }),
    );
    assert.deepEqual(lines, [
      'CW_RESULT {"created":["course/01-one/02-b.md"]}',
    ]);
  });

  it('stays silent for any value but 1', () => {
    for (const value of [undefined, '', '0', 'true']) {
      const lines = capture(() =>
        reportResult({ created: [PROJECT_ROOT] }, { CW_RESULT: value }),
      );
      assert.deepEqual(lines, [], String(value));
    }
  });
});
