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
  diffPart,
  planUpgrade,
  upgradeLag,
} = require('../../cli/upgrade');
const { hashText } = require('../../lib/project/hash');
const { readRecord } = require('../../lib/project/upgrade-record');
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

/** A thin course project: the marker and a course folder with a home page. */
function thinProject() {
  const dir = tempDir('cw-upgrade-');
  write(path.join(dir, 'course.config.yml'), 'title: Thin\n');
  write(path.join(dir, 'course', 'index.md'), '---\ntitle: Home\n---\n\nHi\n');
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
 * `AGENTS.md` with their blocks, and a `package.json` with scripts, which
 * the starter ships and `upgrade` never reads.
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
    const manifest = readRecord(path.join(project, MANIFEST_NAME));
    assert.equal(manifest.version, '2.0.0');
    assert.deepEqual(Object.keys(manifest.files), [
      '.github/workflows/deploy.yml',
    ]);
    assert.deepEqual(Object.keys(manifest.blocks), ['.gitignore', 'AGENTS.md']);
    assert.ok(!fs.existsSync(path.join(project, 'package.json')));
    const again = plan();
    assert.ok(
      again.entries.every((e) => e.op === 'none'),
      JSON.stringify(again.entries),
    );
  });

  it('carries a new release across, keeps every edit, and --force takes them', () => {
    upgrade();

    // The author's edits, each in one kind of part.
    write(
      path.join(project, '.gitignore'),
      read(path.join(project, '.gitignore')) + 'my-notes/\n',
    );
    const agents = path.join(project, 'AGENTS.md');
    write(
      agents,
      read(agents).replace('Run npm install first.', 'Run npm ci first.'),
    );

    // The next release changes a workflow, a .gitignore line and the
    // AGENTS.md section.
    release(starter, {
      ...V1,
      workflow: 'name: Deploy\n# v2\n',
      ignoreLines: ['node_modules/', 'build/', 'exports/'],
      agentsLine: 'Run npm install once.',
    });
    const p = upgrade({ version: '2.1.0' });
    assert.equal(status(p, '.github/workflows/deploy.yml'), 'outdated/write');
    assert.equal(
      status(p, 'the managed block in .gitignore'),
      'outdated/write',
    );
    assert.equal(status(p, 'the managed block in AGENTS.md'), 'edited/none');

    assert.equal(
      read(path.join(project, '.github/workflows/deploy.yml')),
      'name: Deploy\n# v2\n',
    );
    const ignore = read(path.join(project, '.gitignore'));
    assert.match(ignore, /^exports\/$/m);
    assert.match(ignore, /my-notes\/\n$/, 'the line outside the block stays');
    assert.match(read(agents), /Run npm ci first\./);
    seedPrettierConfig(project);
    assert.equal(
      prettierCheck(project, path.join(project, MANIFEST_NAME)),
      true,
    );

    // Run after run, the edit stays kept.
    assert.equal(
      status(plan(), 'the managed block in AGENTS.md'),
      'edited/none',
    );

    upgrade({ force: true, version: '2.1.0' });
    assert.match(read(agents), /Run npm install once\./);
    assert.match(read(agents), /## Mine/);
  });

  it('never reads or writes package.json, whatever its scripts hold', () => {
    const pkgFile = path.join(project, 'package.json');
    const text =
      '{\r\n    "name": "x",\r\n    "scripts": {\r\n        "build": "mine"\r\n    }\r\n}\r\n';
    write(pkgFile, text);
    // The release changes every script the starter has.
    release(starter, {
      ...V1,
      scripts: { start: 'coursewright preview', build: 'other' },
    });
    for (const force of [false, true]) {
      const p = upgrade({ force });
      assert.deepEqual(
        p.entries.filter(
          (e) => e.key === 'package.json' || /script/.test(e.label),
        ),
        [],
      );
      assert.equal(read(pkgFile), text);
    }
  });

  it('ignores a set of scripts in the record, and leaves it out of the next', () => {
    upgrade();
    const manifestFile = path.join(project, MANIFEST_NAME);
    const data = JSON.parse(read(manifestFile));
    // What 2.0.0-beta.1 recorded beside the files and blocks.
    data.scripts = { build: 'a-hash', check: 'another-hash' };
    write(manifestFile, `${JSON.stringify(data, null, 2)}\n`);
    const p = upgrade();
    assert.ok(p.entries.every((e) => e.op === 'none'));
    assert.equal(JSON.parse(read(manifestFile)).scripts, undefined);
  });

  it('records each part with the version it came from, and keeps a kept one', () => {
    upgrade({ version: '2.0.0' });
    const agents = path.join(project, 'AGENTS.md');
    write(
      agents,
      read(agents).replace('Run npm install first.', 'Run npm ci first.'),
    );
    const before = readRecord(path.join(project, MANIFEST_NAME));
    release(starter, {
      ...V1,
      workflow: 'name: Deploy\n# v2\n',
      agentsLine: 'Run npm install once.',
    });
    upgrade({ version: '2.1.0' });
    const after = readRecord(path.join(project, MANIFEST_NAME));
    assert.equal(after.version, '2.1.0', 'the release that last ran');
    const workflow = after.files['.github/workflows/deploy.yml'];
    assert.equal(workflow.version, '2.1.0', 'written by 2.1.0');
    assert.equal(workflow.hash, workflow.shipped);
    // Kept: what 2.0.0 wrote stays the base, and what 2.1.0 ships is seen.
    assert.equal(after.blocks['AGENTS.md'].version, '2.0.0');
    assert.equal(
      after.blocks['AGENTS.md'].hash,
      before.blocks['AGENTS.md'].hash,
    );
    assert.notEqual(
      after.blocks['AGENTS.md'].shipped,
      after.blocks['AGENTS.md'].hash,
    );
    // Untouched, and the same in both releases: still 2.0.0's.
    assert.deepEqual(after.blocks['.gitignore'], before.blocks['.gitignore']);
  });

  it('says a kept part changed only in the run whose release changed it', () => {
    upgrade({ version: '2.0.0' });
    const agents = path.join(project, 'AGENTS.md');
    write(
      agents,
      read(agents).replace('Run npm install first.', 'Run npm ci first.'),
    );
    const label = 'the managed block in AGENTS.md';
    const changed = (p) => p.entries.find((e) => e.label === label);
    // Edited, and the release that runs again has not changed it.
    assert.equal(changed(upgrade({ version: '2.0.0' })).releaseChanged, false);
    release(starter, { ...V1, agentsLine: 'Run npm install once.' });
    const first = changed(upgrade({ version: '2.1.0' }));
    assert.equal(`${first.status}/${first.op}`, 'edited/none');
    assert.equal(first.releaseChanged, true);
    const second = changed(upgrade({ version: '2.1.0' }));
    assert.equal(`${second.status}/${second.op}`, 'edited/none');
    assert.equal(second.releaseChanged, false);
  });

  it("takes the release's version of the parts --take names, and no other", () => {
    upgrade();
    const agents = path.join(project, 'AGENTS.md');
    const ignore = path.join(project, '.gitignore');
    write(agents, read(agents).replace('Run npm install first.', 'Mine.'));
    write(ignore, read(ignore).replace('build/', 'build/\nmine/'));
    const p = upgrade({ take: ['AGENTS.md'] });
    assert.equal(status(p, 'the managed block in AGENTS.md'), 'edited/write');
    assert.equal(status(p, 'the managed block in .gitignore'), 'edited/none');
    assert.match(read(agents), /Run npm install first\./);
    assert.match(read(ignore), /^mine\/$/m);
    assert.throws(
      () => plan({ take: ['package.json'] }),
      /package\.json is not a part upgrade keeps\. The parts are: \.github\/workflows\/deploy\.yml, \.gitignore, AGENTS\.md\./,
    );
  });

  it('shows how a part differs with --diff, and writes nothing', () => {
    upgrade();
    const agents = path.join(project, 'AGENTS.md');
    write(agents, read(agents).replace('Run npm install first.', 'Mine.'));
    const before = fs.readdirSync(project).sort();
    const text = diffPart(plan(), 'AGENTS.md');
    assert.match(text, /^the managed block in AGENTS\.md: yours \(-\)/);
    assert.match(text, /^-Mine\.$/m);
    assert.match(text, /^\+Run npm install first\.$/m);
    assert.doesNotMatch(text, /## Mine/, 'only the block is compared');
    assert.match(
      diffPart(plan(), '.github/workflows/deploy.yml'),
      /yours is the same as the one Coursewright/,
    );
    assert.deepEqual(fs.readdirSync(project).sort(), before);
    assert.throws(
      () => diffPart(plan(), 'nope.yml'),
      /not a part upgrade keeps/,
    );
  });

  it("prints a plain diff whatever diff tool the author's git is set to", () => {
    upgrade();
    const agents = path.join(project, 'AGENTS.md');
    write(agents, read(agents).replace('Run npm install first.', 'Mine.'));
    const before = process.env.GIT_EXTERNAL_DIFF;
    process.env.GIT_EXTERNAL_DIFF = 'echo an external tool ran';
    try {
      const text = diffPart(plan(), 'AGENTS.md');
      assert.doesNotMatch(text, /an external tool ran/);
      assert.match(text, /^-Mine\.$/m);
      assert.match(text, /^\+Run npm install first\.$/m);
    } finally {
      if (before === undefined) delete process.env.GIT_EXTERNAL_DIFF;
      else process.env.GIT_EXTERNAL_DIFF = before;
    }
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
    const hash = require('../../lib/project/managed-files').hashContent(
      'a page\n',
    );
    data.files['course/page.md'] = { version: '2.0.0', hash, shipped: hash };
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
    // The starter asks for the release, and this checkout may be a prerelease
    // of it, which is older.
    const manifest = path.join(dir, 'package.json');
    const data = JSON.parse(read(manifest));
    data.dependencies.coursewright = `^${pkg.version}`;
    write(manifest, `${JSON.stringify(data, null, 2)}\n`);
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
    data.files['.github/workflows/deploy.yml'] = {
      version: '2.0.0',
      hash: 'hash-of-an-earlier-release',
      shipped: 'hash-of-an-earlier-release',
    };
    write(manifestFile, `${JSON.stringify(data, null, 2)}\n`);
    const run = ok(course(dir, ['--quiet', 'upgrade']));
    assert.equal(run.stdout, '');
    assert.match(
      run.stderr,
      /Kept \.github\/workflows\/deploy\.yml: edited locally/,
    );
  });

  it('says a kept part loudly once, then as a line of the report', () => {
    const dir = fromStarter();
    ok(course(dir, ['upgrade']));
    const workflow = path.join(dir, '.github/workflows/deploy.yml');
    write(workflow, `${read(workflow)}# mine\n`);
    const manifestFile = path.join(dir, MANIFEST_NAME);
    const data = JSON.parse(read(manifestFile));
    // As an earlier release left it: what it wrote is what it shipped, and
    // this release ships something else.
    const part = data.files['.github/workflows/deploy.yml'];
    data.files['.github/workflows/deploy.yml'] = {
      ...part,
      version: '2.0.0-beta.1',
      shipped: 'hash-of-an-earlier-release',
    };
    write(manifestFile, `${JSON.stringify(data, null, 2)}\n`);
    const first = ok(course(dir, ['upgrade']));
    assert.match(
      first.stderr,
      /Kept \.github\/workflows\/deploy\.yml: edited locally, and Coursewright \S+ changes it\./,
    );
    assert.match(first.stderr, /--diff \.github\/workflows\/deploy\.yml/);
    assert.match(first.stderr, /--take <part>/);
    const second = ok(course(dir, ['upgrade']));
    assert.doesNotMatch(second.stderr, /Kept/);
    assert.match(
      second.stdout,
      /kept as you edited it, not changed by a release since the last upgrade: \.github\/workflows\/deploy\.yml/,
    );
    const diff = ok(
      course(dir, [
        '--quiet',
        'upgrade',
        '--diff',
        '.github/workflows/deploy.yml',
      ]),
    );
    assert.match(diff.stdout, /^-# mine$/m);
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

  it('installs into a project without a package.json, and says nothing of it', () => {
    const dir = thinProject();
    const run = ok(course(dir, ['upgrade']));
    assert.doesNotMatch(run.stdout + run.stderr, /package\.json/);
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

describe('an install older than the one the course asks for', () => {
  /** A course a newer release upgraded, with this older one installed. */
  function behind() {
    const dir = thinProject();
    ok(course(dir, ['upgrade']));
    write(
      path.join(dir, 'package.json'),
      `${JSON.stringify({ dependencies: { coursewright: '^98.1.0' } })}\n`,
    );
    for (const name of [
      '.coursewright-managed.json',
      '.agents/skills/.coursewright-skills.json',
    ]) {
      const file = path.join(dir, name);
      write(
        file,
        read(file).replace(/"version": "[^"]+"/g, '"version": "98.1.0"'),
      );
    }
    // What the newer release wrote there, recorded as untouched: the state in
    // which an older upgrade puts its own copy back.
    const workflow = path.join(dir, '.github', 'workflows', 'deploy.yml');
    write(workflow, `${read(workflow)}# newer\n`);
    const record = path.join(dir, MANIFEST_NAME);
    const data = JSON.parse(read(record));
    const part = data.files['.github/workflows/deploy.yml'];
    part.hash = part.shipped = hashText(read(workflow));
    write(record, `${JSON.stringify(data, null, 2)}\n`);
    return dir;
  }
  const ADVICE =
    /Coursewright \S+ is installed, and this course asks for 98\.1\.0 \(package\.json\)\. Run `npm install`\./;

  it('makes check say to run npm install, and not to upgrade', () => {
    const run = ok(course(behind(), ['check']));
    assert.match(run.stderr, ADVICE);
    assert.doesNotMatch(run.stderr + run.stdout, /npx coursewright upgrade/);
    assert.doesNotMatch(run.stderr, /not current/);
  });

  for (const args of [
    ['upgrade'],
    ['upgrade', '--dry-run'],
    ['upgrade', '--force'],
    ['upgrade', '--diff', '.gitignore'],
    ['skills', 'install'],
    ['skills', 'update', '--force'],
  ]) {
    it(`refuses ${args.join(' ')}, and changes nothing`, () => {
      const dir = behind();
      const files = () =>
        fs
          .readdirSync(dir, { recursive: true, withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => path.join(entry.parentPath, entry.name))
          .map((file) => [file, read(file)]);
      const before = files();
      const run = course(dir, args);
      assert.equal(run.status, 1, run.stdout);
      assert.match(run.stderr, ADVICE);
      assert.match(run.stderr, /Nothing in the project was changed\./);
      assert.doesNotMatch(run.stderr, /\n\s+at /);
      assert.deepEqual(files(), before);
    });
  }

  it('makes skills status say so as well', () => {
    const run = ok(course(behind(), ['skills', 'status']));
    assert.match(run.stderr, ADVICE);
    assert.doesNotMatch(run.stdout, /Run npx coursewright skills update/);
  });

  it('keeps the advice to upgrade when the install is the newer one', () => {
    const dir = thinProject();
    ok(course(dir, ['upgrade']));
    write(
      path.join(dir, 'package.json'),
      `${JSON.stringify({ dependencies: { coursewright: '^1.0.0' } })}\n`,
    );
    const record = path.join(dir, MANIFEST_NAME);
    const data = JSON.parse(
      read(record).replaceAll(`"${pkg.version}"`, '"1.0.0"'),
    );
    delete data.files['.github/workflows/deploy.yml'];
    write(record, `${JSON.stringify(data, null, 2)}\n`);
    fs.rmSync(path.join(dir, '.github', 'workflows', 'deploy.yml'));
    const run = ok(course(dir, ['check']));
    assert.match(run.stderr, /not current with Coursewright/);
    assert.match(run.stderr, /Run npx coursewright upgrade/);
    ok(course(dir, ['upgrade']));
  });
});
