const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pkg = require('../../package.json');
const { takesLock } = require('../../cli/project-lock');
const { requiresMatchingCourse } = require('../../cli/canvas/sync-state-guard');
const {
  MANIFEST_NAME,
  applyUpgrade,
  planUpgrade,
  upgradeLag,
} = require('../../cli/upgrade');
const { readManifest } = require('../../lib/project/managed-files');
const {
  prettierCheck,
  seedPrettierConfig,
} = require('../helpers/prettier-config');

const REPO = path.resolve(__dirname, '../..');
const CLI = path.join(REPO, 'cli', 'index.js');
const STARTER = path.join(REPO, 'starter');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function tempDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

const read = (file) => fs.readFileSync(file, 'utf8');

/** A thin course project: the marker and a course folder. */
function thinProject() {
  const dir = tempDir('cw-upgrade-');
  write(path.join(dir, 'course.config.yml'), 'title: Thin\n');
  fs.mkdirSync(path.join(dir, 'course'));
  return dir;
}

/** The CLI of this checkout, run in `dir` as a thin project's would be. */
function course(dir, args) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env: { ...process.env, CW_PROJECT_ROOT: dir },
    input: '',
    encoding: 'utf8',
    timeout: 120000,
  });
}

function ok(run) {
  assert.equal(run.status, 0, run.stderr + run.stdout);
  return run;
}

/**
 * A starter as a release ships it, in a folder of its own, so a test can play
 * one release after another: a workflow caller, a `.gitignore` and an
 * `AGENTS.md` with their blocks, and a `package.json` with scripts.
 */
function release(dir, { workflow, ignoreLines, agentsLine, scripts }) {
  fs.rmSync(dir, { recursive: true, force: true });
  write(path.join(dir, '.github', 'workflows', 'deploy.yml'), workflow);
  write(
    path.join(dir, '.gitignore'),
    [
      '# coursewright:begin: npx coursewright upgrade keeps this block current',
      ...ignoreLines,
      '# coursewright:end',
      '',
      '.DS_Store',
      '',
    ].join('\n'),
  );
  write(
    path.join(dir, 'AGENTS.md'),
    [
      '# AGENTS.md',
      '',
      '<!-- coursewright:begin -->',
      '',
      agentsLine,
      '',
      '<!-- coursewright:end -->',
      '',
      '## Mine',
      '',
    ].join('\n'),
  );
  write(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'starter', scripts }, null, 2)}\n`,
  );
}

const V1 = {
  workflow: 'name: Deploy\n# v1\n',
  ignoreLines: ['node_modules/', 'build/'],
  agentsLine: 'Run npm install first.',
  scripts: {
    start: 'course preview',
    build: 'course build',
    check: 'course check',
  },
};

describe('upgrade, from one release to the next', () => {
  let starter;
  let project;
  const plan = (options = {}) =>
    planUpgrade({ starterDir: starter, projectRoot: project, ...options });
  const upgrade = (options = {}) => {
    const p = plan(options);
    applyUpgrade(p, { version: options.version || '2.0.0' });
    return p;
  };
  const status = (p, label) => {
    const entry = p.entries.find((e) => e.label === label);
    return entry && `${entry.status}/${entry.op}`;
  };

  beforeEach(() => {
    starter = path.join(tempDir('cw-starter-'), 'starter');
    project = thinProject();
    release(starter, V1);
  });

  it('installs everything into a project that has none of it', () => {
    upgrade();
    assert.equal(
      read(path.join(project, '.github/workflows/deploy.yml')),
      V1.workflow,
    );
    assert.equal(
      read(path.join(project, '.gitignore')),
      read(path.join(starter, '.gitignore')),
    );
    assert.equal(
      read(path.join(project, 'AGENTS.md')),
      read(path.join(starter, 'AGENTS.md')),
    );
    const manifest = readManifest(path.join(project, MANIFEST_NAME), {
      sets: { blocks: 'path', scripts: 'name' },
    });
    assert.equal(manifest.version, '2.0.0');
    assert.deepEqual(Object.keys(manifest.files), [
      '.github/workflows/deploy.yml',
    ]);
    assert.deepEqual(Object.keys(manifest.blocks), ['.gitignore', 'AGENTS.md']);
    assert.deepEqual(manifest.scripts, {}, 'no package.json, no scripts');
    const again = plan();
    assert.ok(
      again.entries.every((e) => e.op === 'none'),
      JSON.stringify(again.entries),
    );
  });

  it('carries a new release across, keeps every edit, and --force takes them', () => {
    write(
      path.join(project, 'package.json'),
      `${JSON.stringify(
        {
          name: 'my-course',
          version: '1.0.0',
          scripts: {
            mine: 'echo mine',
            start: 'course preview',
            build: 'course build',
            check: 'course check',
          },
          dependencies: { coursewright: '^2.0.0' },
        },
        null,
        2,
      )}\n`,
    );
    upgrade();

    // The author's edits, each in one kind of part, and a deletion.
    write(
      path.join(project, '.gitignore'),
      read(path.join(project, '.gitignore')) + 'my-notes/\n',
    );
    const agents = path.join(project, 'AGENTS.md');
    write(
      agents,
      read(agents).replace('Run npm install first.', 'Run npm ci first.'),
    );
    const pkgFile = path.join(project, 'package.json');
    const edited = JSON.parse(read(pkgFile));
    edited.scripts.check = 'course check && echo done';
    delete edited.scripts.start;
    write(pkgFile, `${JSON.stringify(edited, null, 2)}\n`);

    // The next release changes a workflow, a .gitignore line, a script, and
    // the AGENTS.md section, and adds a script.
    release(starter, {
      workflow: 'name: Deploy\n# v2\n',
      ignoreLines: ['node_modules/', 'build/', 'exports/'],
      agentsLine: 'Run npm install once.',
      scripts: {
        start: 'course preview',
        preview: 'course preview',
        build: 'course build --minify',
        check: 'course check --strict',
      },
    });
    const p = upgrade({ version: '2.1.0' });
    assert.equal(status(p, '.github/workflows/deploy.yml'), 'outdated/write');
    assert.equal(
      status(p, 'the managed block in .gitignore'),
      'outdated/write',
    );
    assert.equal(status(p, 'the managed block in AGENTS.md'), 'edited/none');
    assert.equal(status(p, 'package.json scripts.build'), 'outdated/write');
    assert.equal(status(p, 'package.json scripts.check'), 'edited/none');
    assert.equal(
      status(p, 'package.json scripts.start'),
      'removed-locally/none',
    );
    assert.equal(status(p, 'package.json scripts.preview'), 'missing/write');

    assert.equal(
      read(path.join(project, '.github/workflows/deploy.yml')),
      'name: Deploy\n# v2\n',
    );
    const ignore = read(path.join(project, '.gitignore'));
    assert.match(ignore, /^exports\/$/m);
    assert.match(ignore, /my-notes\/\n$/, 'the line outside the block stays');
    assert.match(read(agents), /Run npm ci first\./);
    const scripts = JSON.parse(read(pkgFile)).scripts;
    assert.deepEqual(Object.keys(scripts), [
      'mine',
      'preview',
      'build',
      'check',
    ]);
    assert.equal(scripts.build, 'course build --minify');
    assert.equal(scripts.check, 'course check && echo done');
    assert.equal(JSON.parse(read(pkgFile)).dependencies.coursewright, '^2.0.0');
    seedPrettierConfig(project);
    assert.equal(prettierCheck(project, pkgFile), true, 'Prettier accepts it');
    assert.equal(
      prettierCheck(project, path.join(project, MANIFEST_NAME)),
      true,
    );

    // Run after run, the edits stay kept and the deletion stays out.
    const again = plan();
    assert.equal(
      status(again, 'the managed block in AGENTS.md'),
      'edited/none',
    );
    assert.equal(
      status(again, 'package.json scripts.start'),
      'removed-locally/none',
    );

    const forced = upgrade({ force: true, version: '2.1.0' });
    assert.equal(
      status(forced, 'package.json scripts.start'),
      'removed-locally/write',
    );
    assert.match(read(agents), /Run npm install once\./);
    assert.match(read(agents), /## Mine/);
    const after = JSON.parse(read(pkgFile)).scripts;
    assert.equal(after.check, 'course check --strict');
    assert.deepEqual(Object.keys(after), [
      'mine',
      'start',
      'preview',
      'build',
      'check',
    ]);
  });

  it('leaves a deleted workflow deleted, and --force brings it back', () => {
    upgrade();
    fs.rmSync(path.join(project, '.github/workflows/deploy.yml'));
    release(starter, { ...V1, workflow: 'name: Deploy\n# v2\n' });
    assert.equal(
      status(upgrade(), '.github/workflows/deploy.yml'),
      'removed-locally/none',
    );
    assert.ok(
      !fs.existsSync(path.join(project, '.github/workflows/deploy.yml')),
    );
    upgrade({ force: true });
    assert.equal(
      read(path.join(project, '.github/workflows/deploy.yml')),
      'name: Deploy\n# v2\n',
    );
  });

  it("never touches a workflow of the author's own", () => {
    write(path.join(project, '.github/workflows/mine.yml'), 'name: Mine\n');
    upgrade({ force: true });
    assert.equal(
      read(path.join(project, '.github/workflows/mine.yml')),
      'name: Mine\n',
    );
  });

  it('ignores a record outside the workflows folder rather than delete by it', () => {
    write(path.join(project, 'course/page.md'), 'a page\n');
    upgrade();
    const manifestFile = path.join(project, MANIFEST_NAME);
    const data = JSON.parse(read(manifestFile));
    data.files['course/page.md'] =
      require('../../lib/project/managed-files').hashContent('a page\n');
    write(manifestFile, `${JSON.stringify(data, null, 2)}\n`);
    upgrade({ force: true });
    assert.equal(read(path.join(project, 'course/page.md')), 'a page\n');
  });

  it('leaves a file without markers alone, and --force appends the block', () => {
    write(path.join(project, '.gitignore'), 'node_modules/\n');
    const p = upgrade();
    assert.equal(status(p, 'the managed block in .gitignore'), 'no-block/none');
    assert.equal(read(path.join(project, '.gitignore')), 'node_modules/\n');
    upgrade({ force: true });
    const text = read(path.join(project, '.gitignore'));
    assert.ok(text.startsWith('node_modules/\n\n# coursewright:begin'), text);
    assert.equal(
      status(plan(), 'the managed block in .gitignore'),
      'current/none',
    );
  });

  it('leaves a damaged block alone, --force or not', () => {
    const damaged = '# coursewright:begin\nnode_modules/\n';
    write(path.join(project, '.gitignore'), damaged);
    const p = upgrade({ force: true });
    const entry = p.entries.find((e) => e.key === '.gitignore');
    assert.equal(entry.status, 'damaged');
    assert.match(entry.reason, /coursewright:end/);
    assert.equal(read(path.join(project, '.gitignore')), damaged);
  });

  it('never writes through a link', (t) => {
    const outside = path.join(tempDir('cw-outside-'), 'AGENTS.md');
    write(outside, 'not the project\n');
    try {
      fs.symlinkSync(outside, path.join(project, 'AGENTS.md'));
    } catch {
      t.skip('symlinks need Developer Mode on Windows');
      return;
    }
    const p = upgrade({ force: true });
    assert.equal(
      status(p, 'the managed block in AGENTS.md'),
      'not-a-file/none',
    );
    assert.equal(read(outside), 'not the project\n');
  });

  it('never writes through a link where a workflow goes, and says what it is', (t) => {
    upgrade();
    const outside = path.join(tempDir('cw-outside-'), 'deploy.yml');
    write(outside, 'not the project\n');
    const workflow = path.join(project, '.github/workflows/deploy.yml');
    fs.rmSync(workflow);
    try {
      fs.symlinkSync(outside, workflow);
    } catch {
      t.skip('symlinks need Developer Mode on Windows');
      return;
    }
    release(starter, { ...V1, workflow: 'name: Deploy\n# v2\n' });
    // Not `edited`, which the report would offer `--force` for: `--force`
    // does not replace a link either.
    assert.equal(
      status(upgrade({ force: true }), '.github/workflows/deploy.yml'),
      'not-a-file/none',
    );
    assert.equal(read(outside), 'not the project\n');
    assert.ok(fs.lstatSync(workflow).isSymbolicLink());
  });

  it('reads a package.json that starts with a byte-order mark', () => {
    const text =
      '\uFEFF{\n  "name": "x",\n  "scripts": {\n    "mine": "y"\n  }\n}\n';
    write(path.join(project, 'package.json'), text);
    const p = upgrade();
    assert.equal(status(p, 'package.json scripts.start'), 'missing/write');
    const after = read(path.join(project, 'package.json'));
    assert.ok(after.startsWith('\uFEFF{\n  "name": "x",'), after);
    assert.equal(JSON.parse(after.slice(1)).scripts.start, V1.scripts.start);
  });

  it('keeps the indentation and line endings of package.json', () => {
    const text =
      '{\r\n    "name": "x",\r\n    "scripts": {\r\n        "mine": "y"\r\n    }\r\n}\r\n';
    write(path.join(project, 'package.json'), text);
    upgrade();
    const after = read(path.join(project, 'package.json'));
    assert.match(
      after,
      /^\{\r\n {4}"name": "x",\r\n {4}"scripts": \{\r\n {8}"mine": "y",\r\n {8}"start"/,
    );
    assert.ok(after.endsWith('}\r\n'));
  });

  it('leaves a package.json it cannot read alone, and says why', () => {
    write(path.join(project, 'package.json'), '{ not json');
    const p = upgrade();
    const entry = p.entries.find((e) => e.kind === 'package');
    assert.equal(entry.status, 'unusable');
    assert.match(entry.reason, /not valid JSON/);
    assert.equal(read(path.join(project, 'package.json')), '{ not json');
  });

  it('removes a script the engine stopped shipping, unless it was edited', () => {
    write(path.join(project, 'package.json'), '{\n  "scripts": {}\n}\n');
    upgrade();
    const pkgFile = path.join(project, 'package.json');
    const data = JSON.parse(read(pkgFile));
    data.scripts.check = 'course check --mine';
    write(pkgFile, `${JSON.stringify(data, null, 2)}\n`);
    release(starter, { ...V1, scripts: { start: 'course preview' } });
    const p = upgrade();
    assert.equal(status(p, 'package.json scripts.build'), 'removed/delete');
    assert.equal(
      status(p, 'package.json scripts.check'),
      'removed-edited/none',
    );
    assert.deepEqual(JSON.parse(read(pkgFile)).scripts, {
      start: 'course preview',
      check: 'course check --mine',
    });
  });

  it('refuses a starter that is not there, and changes nothing', () => {
    fs.rmSync(starter, { recursive: true, force: true });
    assert.throws(() => plan(), /No starter files found/);
  });

  it('refuses a starter without its workflows rather than delete the callers', () => {
    upgrade();
    fs.rmSync(path.join(starter, '.github'), { recursive: true, force: true });
    assert.throws(() => plan(), /No workflows found/);
    assert.equal(
      read(path.join(project, '.github/workflows/deploy.yml')),
      V1.workflow,
    );
  });

  it('refuses a starter without its .gitignore rather than remove the block', () => {
    upgrade();
    const before = read(path.join(project, '.gitignore'));
    fs.rmSync(path.join(starter, '.gitignore'));
    assert.throws(() => plan({ force: true }), /No \.gitignore found/);
    assert.equal(read(path.join(project, '.gitignore')), before);
  });

  it('finds the .gitignore npm renamed to .npmignore on install', () => {
    fs.renameSync(
      path.join(starter, '.gitignore'),
      path.join(starter, '.npmignore'),
    );
    upgrade();
    assert.match(read(path.join(project, '.gitignore')), /coursewright:begin/);
  });
});

describe('npx coursewright upgrade, against the starter in this checkout', () => {
  /** A project made from the starter: its tooling files, as a course has them. */
  function fromStarter() {
    const dir = thinProject();
    for (const key of [
      '.gitignore',
      'AGENTS.md',
      'package.json',
      '.github/workflows/deploy.yml',
      '.github/workflows/course-checks.yml',
    ]) {
      write(path.join(dir, key), read(path.join(STARTER, key)));
    }
    return dir;
  }

  it('dry-runs without writing, then records and installs', () => {
    const dir = fromStarter();
    const dry = ok(course(dir, ['upgrade', '--dry-run']));
    assert.match(dry.stdout, /Would upgrade the files Coursewright/);
    assert.match(dry.stdout, /already up to date: \d+/);
    assert.match(dry.stdout, /Would install the skills/);
    assert.ok(!fs.existsSync(path.join(dir, MANIFEST_NAME)));
    assert.ok(!fs.existsSync(path.join(dir, '.agents')));

    const run = ok(course(dir, ['upgrade']));
    assert.match(run.stdout, /Upgraded the files Coursewright/);
    const manifestText = read(path.join(dir, MANIFEST_NAME));
    assert.ok(!manifestText.includes(dir), 'no absolute path in the record');
    assert.ok(!manifestText.includes(REPO), 'no absolute path in the record');
    assert.match(manifestText, new RegExp(`"version": "${pkg.version}"`));
    assert.ok(
      fs.existsSync(
        path.join(dir, '.agents', 'skills', '.coursewright-skills.json'),
      ),
    );

    const again = ok(course(dir, ['upgrade', '--dry-run']));
    assert.doesNotMatch(again.stdout, /would (add|update)/);
  });

  it('says what it kept even under --quiet', () => {
    const dir = fromStarter();
    ok(course(dir, ['upgrade']));
    const workflow = path.join(dir, '.github/workflows/deploy.yml');
    write(workflow, `${read(workflow)}# mine\n`);
    // An edit is only told from an update against a record of an older
    // release, so the record is made to say an earlier file was written.
    const manifestFile = path.join(dir, MANIFEST_NAME);
    const data = JSON.parse(read(manifestFile));
    data.files['.github/workflows/deploy.yml'] = 'hash-of-an-earlier-release';
    write(manifestFile, `${JSON.stringify(data, null, 2)}\n`);
    const run = ok(course(dir, ['--quiet', 'upgrade']));
    assert.equal(run.stdout, '');
    assert.match(
      run.stderr,
      /Kept \.github\/workflows\/deploy\.yml: edited locally/,
    );
  });

  it('says why an older file counts as edited where there is no record', () => {
    const dir = fromStarter();
    const workflow = path.join(dir, '.github/workflows/deploy.yml');
    write(workflow, read(workflow).replace('@v2', '@v1'));
    const first = ok(course(dir, ['upgrade']));
    assert.match(first.stderr, /Kept \.github\/workflows\/deploy\.yml/);
    assert.match(first.stderr, /had no \.coursewright-managed\.json yet/);
    assert.match(first.stderr, /--force/);
    // The record is there now, and the file still reads as edited: nothing
    // was ever recorded as written for it.
    const second = ok(course(dir, ['upgrade']));
    assert.match(second.stderr, /Kept \.github\/workflows\/deploy\.yml/);
    assert.doesNotMatch(second.stderr, /had no \.coursewright-managed/);
  });

  it('reports a package.json-less project and writes the rest', () => {
    const dir = thinProject();
    const run = ok(course(dir, ['upgrade']));
    assert.match(
      run.stderr,
      /Left alone the scripts in package\.json: there is no package\.json/,
    );
    assert.ok(
      fs.existsSync(path.join(dir, '.github/workflows/course-checks.yml')),
    );
  });

  it('is a no-op in the starter itself, and says so', () => {
    const run = ok(course(STARTER, ['upgrade', '--force']));
    assert.match(run.stdout, /part of Coursewright itself/);
    assert.ok(!fs.existsSync(path.join(STARTER, MANIFEST_NAME)));
    assert.ok(!fs.existsSync(path.join(STARTER, '.agents')));
  });

  it('takes no lock and skips the sync-state check', () => {
    assert.equal(takesLock('upgrade', {}), false);
    assert.equal(requiresMatchingCourse('upgrade'), false);
  });
});

describe('npx coursewright check, on files that lag', () => {
  it('warns, names npx coursewright upgrade, and passes', () => {
    const dir = thinProject();
    const before = ok(course(dir, ['check']));
    assert.match(before.stderr, /not current with Coursewright/);
    assert.match(before.stderr, /npx coursewright upgrade/);
    assert.match(before.stderr, /no record yet: \.coursewright-managed\.json/);
    ok(course(dir, ['upgrade']));
    const after = ok(course(dir, ['check']));
    assert.doesNotMatch(after.stderr, /not current/);
    assert.match(
      after.stdout,
      /managed files: the files and skills .* are current/,
    );
  });

  it('counts an edit as no lag', () => {
    const dir = thinProject();
    ok(course(dir, ['upgrade']));
    const gitignore = path.join(dir, '.gitignore');
    write(
      gitignore,
      read(gitignore).replace('node_modules/', 'node_modules/\nmine/'),
    );
    const lag = upgradeLag({ projectRoot: dir });
    assert.deepEqual(lag, { parts: [], skills: [], unrecorded: [] });
  });

  it('skips the starter Coursewright ships from', () => {
    assert.deepEqual(Object.keys(upgradeLag({ projectRoot: STARTER })), [
      'skipped',
    ]);
  });
});
