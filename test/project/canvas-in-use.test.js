const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  CANVAS_ENV_KEYS,
  canvasInUse,
} = require('../../lib/project/canvas-in-use');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');

/** The six commands a course that does not use Canvas does not see. */
const QUIET = [
  'sync',
  'push',
  'pull',
  'status',
  'reset-sync-state',
  'reset-canvas',
];

/** This process's environment without a Canvas variable in it. */
function withoutCanvas(extra = {}) {
  const env = { ...process.env };
  for (const key of CANVAS_ENV_KEYS) delete env[key];
  delete env.CW_PROJECT_ROOT;
  return { ...env, ...extra };
}

/** The command names `--help` lists, one per line that starts with one. */
function listed(help) {
  return [...help.matchAll(/^ {2}([a-z][\w-]*)/gm)].map((m) => m[1]);
}

/** The command names `--help` lists under its `Canvas:` heading. */
function listedUnderCanvas(help) {
  const group = /^Canvas:\n((?: .*\n)+)/m.exec(help);
  return group ? listed(group[1]) : [];
}

describe('canvasInUse', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-in-use-'));
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is false in a project with no sync file and no Canvas variable', () => {
    assert.equal(canvasInUse({ projectRoot: dir, env: {} }), false);
  });

  it('is true once the project holds .canvas-sync.json, whatever is in it', () => {
    fs.writeFileSync(path.join(dir, '.canvas-sync.json'), '');
    assert.equal(canvasInUse({ projectRoot: dir, env: {} }), true);
  });

  it('is true when any one of the three variables is set', () => {
    for (const key of CANVAS_ENV_KEYS) {
      assert.equal(
        canvasInUse({ projectRoot: dir, env: { [key]: '1' } }),
        true,
        key,
      );
    }
  });

  it('reads a blank variable as unset', () => {
    // `.env.example` copied with its values cleared, or a shell that exports
    // an empty name, connects nothing.
    const env = { CANVAS_API_URL: '', CANVAS_API_TOKEN: '  ' };
    assert.equal(canvasInUse({ projectRoot: dir, env }), false);
  });

  it('ignores every other variable', () => {
    const env = { CANVAS: '1', CANVAS_TOKEN: 'x', CW_PROJECT_ROOT: dir };
    assert.equal(canvasInUse({ projectRoot: dir, env }), false);
  });
});

describe('npx coursewright in a course that does not use Canvas', () => {
  let dir;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-quiet-')));
    fs.mkdirSync(path.join(dir, 'course'));
    fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Quiet\n');
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  function course(args, extra = {}, cwd = dir) {
    return spawnSync(process.execPath, [CLI, ...args], {
      cwd,
      encoding: 'utf8',
      timeout: 30000,
      env: withoutCanvas(extra),
    });
  }

  it('lists init in --help, hides the other six and says how to connect', () => {
    const run = course(['--help']);
    assert.equal(run.status, 0, run.stderr);
    const names = listed(run.stdout);
    assert.ok(names.includes('init'), run.stdout);
    assert.ok(names.includes('new-module'), run.stdout);
    for (const name of QUIET) assert.ok(!names.includes(name), name);
    assert.match(
      run.stdout.trimEnd().split('\n').at(-1),
      /not connected to Canvas.*npx coursewright init/,
    );
    assert.doesNotMatch(run.stdout, /Sync course content with Canvas LMS/);
  });

  it('lists them all once the project holds a sync file', () => {
    fs.writeFileSync(
      path.join(dir, '.canvas-sync.json'),
      JSON.stringify({ schema_version: 4, modules: {}, icons: {}, files: {} }),
    );
    const run = course(['--help']);
    const names = listed(run.stdout);
    for (const name of QUIET) assert.ok(names.includes(name), name);
    assert.doesNotMatch(run.stdout, /not connected to Canvas/);
  });

  it('hides every Canvas command there is but init', () => {
    // The list above is written out, so a Canvas command added without
    // `hidden` would pass every other test here and show up in this course.
    assert.deepEqual(listedUnderCanvas(course(['--help']).stdout), ['init']);
    const connected = course(['--help'], { CANVAS_COURSE_ID: '1' });
    assert.deepEqual(
      listedUnderCanvas(connected.stdout).sort(),
      ['init', ...QUIET].sort(),
    );
  });

  it('leaves init to run, since it is the way in', () => {
    const run = spawnSync(process.execPath, [CLI, 'init'], {
      cwd: dir,
      input: '',
      encoding: 'utf8',
      timeout: 30000,
      env: withoutCanvas(),
    });
    // With no terminal to answer it, init stops at its first question.
    assert.match(run.stdout, /Canvas URL/);
    assert.doesNotMatch(run.stderr, /not connected to Canvas/);
    assert.equal(fs.existsSync(path.join(dir, '.canvas-sync.json')), false);
    assert.equal(fs.existsSync(path.join(dir, '.env')), false);
  });

  it('still prints the help of a command it would refuse', () => {
    const run = course(['sync', '--help']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Usage: coursewright sync/);
    assert.doesNotMatch(run.stderr, /not connected to Canvas/);
  });

  it('lists them all when a Canvas variable is set', () => {
    const run = course(['--help'], { CANVAS_COURSE_ID: '1' });
    const names = listed(run.stdout);
    for (const name of QUIET) assert.ok(names.includes(name), name);
    assert.doesNotMatch(run.stdout, /not connected to Canvas/);
  });

  it('reads the variable from .env, as every command does', () => {
    fs.writeFileSync(path.join(dir, '.env'), 'CANVAS_COURSE_ID=1\n');
    const names = listed(course(['--help']).stdout);
    for (const name of QUIET) assert.ok(names.includes(name), name);
  });

  for (const name of QUIET) {
    it(`refuses ${name}, naming npx coursewright init, and writes nothing`, () => {
      const run = course([name, ...(name === 'sync' ? ['--dry-run'] : [])]);
      assert.notEqual(run.status, 0, 'a refusal must not read as success');
      assert.match(run.stderr, /not connected to Canvas/);
      assert.match(run.stderr, /npx coursewright init/);
      // Refused before the lock: no lock file, and no sync file invented.
      assert.equal(fs.existsSync(path.join(dir, '.canvas-sync.lock')), false);
      assert.equal(fs.existsSync(path.join(dir, '.canvas-sync.json')), false);
    });
  }

  it('lists everything outside a project', () => {
    const outside = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cw-outside-')),
    );
    try {
      const run = course(['--help'], {}, outside);
      assert.equal(run.status, 0, run.stderr);
      const names = listed(run.stdout);
      for (const name of QUIET) assert.ok(names.includes(name), name);
      assert.doesNotMatch(run.stdout, /not connected to Canvas/);
    } finally {
      fs.rmSync(outside, { recursive: true, force: true });
    }
  });
});
