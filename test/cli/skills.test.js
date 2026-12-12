const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Command } = require('commander');

const pkg = require('../../package.json');
const { commandKey } = require('../../cli/command-name');
const { takesLock } = require('../../cli/project-lock');
const { requiresMatchingCourse } = require('../../cli/canvas/sync-state-guard');
const {
  MANIFEST_NAME,
  installSkills,
  planSkills,
} = require('../../cli/skills');
const {
  hashContent,
  listFiles,
  readManifest,
  serializeManifest,
} = require('../../lib/project/managed-files');
const { SCHEMA_VERSION } = require('../../lib/project/sync-file');
const {
  prettierCheck,
  seedPrettierConfig,
} = require('../helpers/prettier-config');

const REPO = path.resolve(__dirname, '../..');
const CLI = path.join(REPO, 'cli', 'index.js');
const SHIPPED = path.join(REPO, '.agents', 'skills');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function tempDir(prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

/** A thin course project: the marker and a course folder, no tooling. */
function thinProject() {
  const dir = tempDir('cw-skills-');
  fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Thin\n');
  fs.mkdirSync(path.join(dir, 'course'));
  return dir;
}

/** The CLI of this checkout, run against `dir`, as a thin project's would. */
function course(dir, args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env: { ...process.env, CW_PROJECT_ROOT: dir, ...env },
    input: '',
    encoding: 'utf8',
    timeout: 60000,
  });
}

function ok(run) {
  assert.equal(run.status, 0, run.stderr + run.stdout);
  return run;
}

function statusJson(dir) {
  return JSON.parse(ok(course(dir, ['skills', 'status', '--json'])).stdout);
}

function statusOf(dir, name) {
  const skill = statusJson(dir).skills.find((s) => s.name === name);
  return skill && skill.status;
}

const skillsDir = (dir) => path.join(dir, '.agents', 'skills');
const manifestOf = (dir) => path.join(skillsDir(dir), MANIFEST_NAME);
const read = (file) => fs.readFileSync(file, 'utf8');

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** Change what the manifest records for one file, or add a record. */
function record(dir, key, text) {
  const manifest = readManifest(manifestOf(dir));
  manifest.files[key] = hashContent(text);
  fs.writeFileSync(manifestOf(dir), serializeManifest(manifest));
}

describe('npx coursewright skills, in a thin project', () => {
  it('installs every shipped file, a manifest and the Claude Code link', () => {
    const dir = thinProject();
    const run = ok(course(dir, ['skills', 'install']));
    assert.match(run.stdout, /Installed the skills of Coursewright/);

    const shipped = listFiles(SHIPPED);
    assert.deepEqual(listFiles(skillsDir(dir)), shipped);
    for (const key of shipped) {
      assert.equal(
        read(path.join(skillsDir(dir), key)),
        read(path.join(SHIPPED, key)),
        key,
      );
    }

    const manifest = readManifest(manifestOf(dir));
    assert.equal(manifest.version, pkg.version);
    assert.deepEqual(Object.keys(manifest.files), shipped);
    seedPrettierConfig(dir);
    assert.equal(prettierCheck(dir, manifestOf(dir)), true);

    const link = path.join(dir, '.claude', 'skills');
    assert.equal(fs.readlinkSync(link), path.join('..', '.agents', 'skills'));
    assert.ok(fs.existsSync(path.join(link, 'commit', 'SKILL.md')));
  });

  it('reports every skill as not installed, then up to date, and status writes nothing', () => {
    const dir = thinProject();
    const before = statusJson(dir);
    assert.equal(before.shipsWithProject, false);
    assert.equal(before.installedVersion, null);
    assert.ok(before.skills.length > 0);
    assert.ok(before.skills.every((s) => s.status === 'not-installed'));
    assert.ok(before.skills.every((s) => s.updateAvailable));
    assert.ok(!fs.existsSync(path.join(dir, '.agents')));

    ok(course(dir, ['skills', 'install']));
    const after = statusJson(dir);
    assert.equal(after.installedVersion, pkg.version);
    assert.ok(after.skills.every((s) => s.status === 'up-to-date'));
    assert.ok(after.skills.every((s) => !s.updateAvailable));
    assert.match(ok(course(dir, ['skills', 'status'])).stdout, /up to date/);
  });

  it('writes nothing on --dry-run', () => {
    const dir = thinProject();
    const run = ok(course(dir, ['skills', 'install', '--dry-run']));
    assert.match(run.stdout, /Would install/);
    assert.match(run.stdout, /Would link \.claude\/skills/);
    assert.deepEqual(fs.readdirSync(dir).sort(), [
      'course',
      'course.config.yml',
    ]);

    ok(course(dir, ['skills', 'install']));
    const file = path.join(skillsDir(dir), 'commit', 'SKILL.md');
    write(file, 'an earlier release\n');
    record(dir, 'commit/SKILL.md', 'an earlier release\n');
    const manifestBefore = read(manifestOf(dir));
    ok(course(dir, ['skills', 'update', '--dry-run', '--force']));
    assert.equal(read(file), 'an earlier release\n');
    assert.equal(read(manifestOf(dir)), manifestBefore);
  });

  it('replaces a file the author never touched once the engine ships a new one', () => {
    // What a project looks like after an older engine installed `commit` and
    // this one changed it: the file and the manifest agree on the old text.
    const dir = thinProject();
    ok(course(dir, ['skills', 'install']));
    const file = path.join(skillsDir(dir), 'commit', 'SKILL.md');
    write(file, 'as an earlier release shipped it\n');
    record(dir, 'commit/SKILL.md', 'as an earlier release shipped it\n');
    assert.equal(statusOf(dir, 'commit'), 'update-available');

    const run = ok(course(dir, ['skills', 'update']));
    assert.match(run.stdout, /updated: commit/);
    assert.equal(read(file), read(path.join(SHIPPED, 'commit', 'SKILL.md')));
    assert.equal(statusOf(dir, 'commit'), 'up-to-date');
  });

  it('keeps an edited file and reports it, and --force replaces it', () => {
    const dir = thinProject();
    ok(course(dir, ['skills', 'install']));
    const file = path.join(skillsDir(dir), 'proofread', 'SKILL.md');
    write(file, `${read(file)}\nMy own rule.\n`);
    const edited = read(file);
    assert.equal(statusOf(dir, 'proofread'), 'edited-locally');

    const kept = ok(course(dir, ['--quiet', 'skills', 'update']));
    assert.equal(read(file), edited);
    // Said even under --quiet: the run did less than it was asked.
    assert.match(
      kept.stderr,
      /Kept \.agents\/skills\/proofread\/SKILL\.md: edited locally/,
    );
    assert.equal(kept.stdout, '');

    const forced = ok(course(dir, ['skills', 'update', '--force']));
    assert.match(
      forced.stdout,
      /discarded your edits \(--force\): proofread\/SKILL\.md/,
    );
    assert.equal(read(file), read(path.join(SHIPPED, 'proofread', 'SKILL.md')));
    assert.equal(statusOf(dir, 'proofread'), 'up-to-date');
  });

  it('shows an update that waits behind an edit or a removal in the same skill', () => {
    // `status` previews `install`, and an install replaces the outdated file
    // of a skill whose other file the author edited. Listed as edited alone,
    // the skill would hide that.
    const dir = thinProject();
    ok(course(dir, ['skills', 'install']));
    const root = skillsDir(dir);
    const edited = path.join(root, 'study-pack-build', 'SKILL.md');
    const outdated = path.join(
      root,
      'study-pack-build',
      'references',
      'pack-compression.md',
    );
    write(edited, `${read(edited)}\nMy own rule.\n`);
    write(outdated, 'as an earlier release shipped it\n');
    record(
      dir,
      'study-pack-build/references/pack-compression.md',
      'as an earlier release shipped it\n',
    );
    // The same behind a removal: one file gone, another one outdated.
    fs.rmSync(path.join(root, 'quiz-build', 'references', 'qti-12.md'));
    write(path.join(root, 'quiz-build', 'SKILL.md'), 'an earlier release\n');
    record(dir, 'quiz-build/SKILL.md', 'an earlier release\n');

    const skills = statusJson(dir).skills;
    const brief = (name) => {
      const { status, updateAvailable } = skills.find((s) => s.name === name);
      return { status, updateAvailable };
    };
    assert.deepEqual(brief('study-pack-build'), {
      status: 'edited-locally',
      updateAvailable: true,
    });
    assert.deepEqual(brief('quiz-build'), {
      status: 'removed-locally',
      updateAvailable: true,
    });
    assert.deepEqual(brief('commit'), {
      status: 'up-to-date',
      updateAvailable: false,
    });

    const text = ok(course(dir, ['skills', 'status'])).stdout;
    assert.match(text, /update available\s+quiz-build, study-pack-build\n/);
    assert.match(text, /edited locally\s+study-pack-build \(SKILL\.md\)\n/);
    assert.match(
      text,
      /removed locally\s+quiz-build \(references\/qti-12\.md\)\n/,
    );
    // Every shipped skill but those two, however many the engine ships.
    const untouched =
      fs
        .readdirSync(SHIPPED, { withFileTypes: true })
        .filter((entry) => entry.isDirectory()).length - 2;
    assert.match(text, new RegExp(`up to date\\s+${untouched}\\n`));
    assert.match(text, /Run npx coursewright skills update/);

    // And the install does what the status said.
    const run = ok(course(dir, ['skills', 'update']));
    assert.match(run.stdout, /updated: quiz-build, study-pack-build\n/);
    assert.equal(
      read(outdated),
      read(
        path.join(
          SHIPPED,
          'study-pack-build',
          'references',
          'pack-compression.md',
        ),
      ),
    );
    assert.match(read(edited), /My own rule\./);
    const after = statusJson(dir).skills.find(
      (s) => s.name === 'study-pack-build',
    );
    assert.equal(after.status, 'edited-locally');
    assert.equal(after.updateAvailable, false);
    assert.doesNotMatch(
      ok(course(dir, ['skills', 'status'])).stdout,
      /update available|Run npx coursewright skills/,
    );
  });

  it('leaves out what the author removed, a skill or one file, until --force', () => {
    const dir = thinProject();
    ok(course(dir, ['skills', 'install']));
    const root = skillsDir(dir);
    const skill = path.join(root, 'commit');
    const reference = path.join(root, 'quiz-build', 'references', 'qti-12.md');
    fs.rmSync(skill, { recursive: true });
    fs.rmSync(reference);
    const manifestBefore = read(manifestOf(dir));

    const status = statusJson(dir);
    const commit = status.skills.find((s) => s.name === 'commit');
    assert.equal(commit.status, 'removed-locally');
    assert.deepEqual(commit.files, [
      { path: 'commit/SKILL.md', status: 'removed-locally', op: 'none' },
    ]);
    assert.equal(statusOf(dir, 'quiz-build'), 'removed-locally');
    assert.match(
      ok(course(dir, ['skills', 'status'])).stdout,
      /removed locally\s+commit, quiz-build \(references\/qti-12\.md\)/,
    );

    // Said even under --quiet, like a kept edit: the run did less than a
    // plain copy would.
    const run = ok(course(dir, ['--quiet', 'skills', 'update']));
    assert.equal(run.stdout, '');
    assert.match(
      run.stderr,
      /Left out \.agents\/skills\/commit: removed locally/,
    );
    assert.match(
      run.stderr,
      /Left out \.agents\/skills\/quiz-build\/references\/qti-12\.md: removed locally/,
    );
    assert.ok(!fs.existsSync(skill));
    assert.ok(!fs.existsSync(reference));
    assert.ok(fs.existsSync(path.join(root, 'quiz-build', 'SKILL.md')));
    // Still recorded, so the next run knows as well.
    assert.equal(read(manifestOf(dir)), manifestBefore);
    assert.equal(statusOf(dir, 'commit'), 'removed-locally');

    const dry = ok(course(dir, ['skills', 'update', '--force', '--dry-run']));
    assert.match(dry.stdout, /would restore what you removed \(--force\)/);
    assert.ok(!fs.existsSync(skill));

    const forced = ok(course(dir, ['skills', 'update', '--force']));
    assert.match(
      forced.stdout,
      /restored what you removed \(--force\): commit\/SKILL\.md, quiz-build\/references\/qti-12\.md/,
    );
    assert.equal(
      read(path.join(skill, 'SKILL.md')),
      read(path.join(SHIPPED, 'commit', 'SKILL.md')),
    );
    assert.ok(fs.existsSync(reference));
    assert.ok(statusJson(dir).skills.every((s) => s.status === 'up-to-date'));
  });

  it('deletes what the engine stopped shipping, unless it was edited', () => {
    const dir = thinProject();
    ok(course(dir, ['skills', 'install']));
    const root = skillsDir(dir);
    write(path.join(root, 'commit', 'OLD.md'), 'old\n');
    record(dir, 'commit/OLD.md', 'old\n');
    write(path.join(root, 'retired', 'SKILL.md'), 'retired\n');
    record(dir, 'retired/SKILL.md', 'retired\n');
    write(path.join(root, 'retired-edited', 'SKILL.md'), 'mine now\n');
    record(dir, 'retired-edited/SKILL.md', 'retired\n');

    assert.equal(statusOf(dir, 'retired'), 'removed-upstream');
    assert.equal(statusOf(dir, 'commit'), 'update-available');

    const run = ok(course(dir, ['skills', 'update']));
    assert.match(run.stdout, /removed, no longer shipped: retired\b/);
    assert.match(
      run.stderr,
      /retired-edited\/SKILL\.md: edited locally and no longer shipped/,
    );
    assert.ok(!fs.existsSync(path.join(root, 'commit', 'OLD.md')));
    assert.ok(!fs.existsSync(path.join(root, 'retired')));
    assert.equal(
      read(path.join(root, 'retired-edited', 'SKILL.md')),
      'mine now\n',
    );
    const files = readManifest(manifestOf(dir)).files;
    assert.ok(!('commit/OLD.md' in files));
    assert.ok(
      'retired-edited/SKILL.md' in files,
      'still recorded, still edited',
    );
  });

  it('adopts a copy without a manifest when it is the shipped one, and leaves any other alone until --force', () => {
    // A repository that moved from the 1.x layout, where the skills arrived
    // with the template: no record, and a copy that may be an older release's.
    // An older copy and a skill of the author's own under the same name look
    // the same from here, so neither is written into.
    const dir = thinProject();
    fs.cpSync(SHIPPED, skillsDir(dir), { recursive: true });
    const file = path.join(skillsDir(dir), 'study-pack-build', 'SKILL.md');
    const tool = path.join(
      skillsDir(dir),
      'study-pack-build',
      'scripts',
      'pack-tool.js',
    );
    write(file, 'as an earlier release shipped it\n');
    fs.rmSync(tool);
    // A copy that is the shipped one, with a file missing: completed.
    const drift = path.join(
      skillsDir(dir),
      'quiz-build',
      'references',
      'qti-12.md',
    );
    fs.rmSync(drift);

    const status = statusJson(dir);
    assert.equal(status.installedVersion, null);
    const taken = status.skills.find((s) => s.name === 'study-pack-build');
    assert.equal(taken.status, 'name-taken');
    assert.equal(taken.updateAvailable, false);
    assert.ok(taken.files.every((f) => f.status === 'taken'));
    assert.ok(
      status.skills
        .filter((s) => !['study-pack-build', 'quiz-build'].includes(s.name))
        .every((s) => s.status === 'up-to-date'),
    );
    const text = ok(course(dir, ['skills', 'status'])).stdout;
    assert.match(text, /name taken\s+study-pack-build\n/);
    assert.match(text, /left alone: yours, or an older copy\. --force/);

    const run = ok(course(dir, ['--quiet', 'skills', 'install']));
    // Said even under --quiet, like a kept edit.
    assert.match(
      run.stderr,
      /Left alone \.agents\/skills\/study-pack-build: a skill named study-pack-build is already here and differs from the shipped one\./,
    );
    assert.match(run.stderr, /run again with --force/);
    assert.equal(run.stdout, '');
    assert.equal(read(file), 'as an earlier release shipped it\n');
    assert.ok(!fs.existsSync(tool), 'nothing is written into a taken skill');
    assert.ok(fs.existsSync(drift), 'a copy of the shipped skill is completed');
    const files = readManifest(manifestOf(dir)).files;
    assert.ok('commit/SKILL.md' in files);
    assert.ok(
      !Object.keys(files).some((key) => key.startsWith('study-pack-build/')),
      'nothing of a taken skill is recorded, an identical file included',
    );
    // The record of the other skills does not make this one the engine's.
    assert.equal(statusOf(dir, 'study-pack-build'), 'name-taken');

    const dry = ok(course(dir, ['skills', 'install', '--force', '--dry-run']));
    assert.match(
      dry.stdout,
      /would replace a skill already here with the shipped one \(--force\): study-pack-build \(SKILL\.md\)/,
    );
    assert.equal(read(file), 'as an earlier release shipped it\n');

    const forced = ok(course(dir, ['skills', 'install', '--force']));
    assert.match(
      forced.stdout,
      /replaced a skill already here with the shipped one \(--force\): study-pack-build \(SKILL\.md\)/,
    );
    assert.doesNotMatch(forced.stdout, /discarded your edits/);
    assert.equal(
      read(file),
      read(path.join(SHIPPED, 'study-pack-build', 'SKILL.md')),
    );
    assert.ok(fs.existsSync(tool));
    assert.ok(statusJson(dir).skills.every((s) => s.status === 'up-to-date'));
    assert.deepEqual(
      Object.keys(readManifest(manifestOf(dir)).files),
      listFiles(SHIPPED),
    );
  });

  it("leaves a skill of the author's own alone when a shipped skill has its name", () => {
    const dir = thinProject();
    const mine = path.join(skillsDir(dir), 'proofread', 'SKILL.md');
    const notes = path.join(skillsDir(dir), 'proofread', 'notes.md');
    write(mine, 'my own proofreading skill\n');
    write(notes, 'my notes\n');

    ok(course(dir, ['skills', 'install']));
    ok(course(dir, ['skills', 'update']));
    assert.equal(read(mine), 'my own proofreading skill\n');
    assert.deepEqual(fs.readdirSync(path.dirname(mine)).sort(), [
      'SKILL.md',
      'notes.md',
    ]);
    assert.equal(statusOf(dir, 'proofread'), 'name-taken');
    assert.equal(statusOf(dir, 'commit'), 'up-to-date');
  });

  it('does not take a name over through a link, --force or not', () => {
    const dir = thinProject();
    const mine = path.join(skillsDir(dir), 'mine', 'SKILL.md');
    write(mine, 'my skill\n');
    const link = path.join(skillsDir(dir), 'translate');
    fs.symlinkSync('mine', link, 'dir');

    const forced = ok(course(dir, ['skills', 'install', '--force']));
    assert.match(forced.stderr, /Left alone \.agents\/skills\/translate:/);
    assert.match(forced.stderr, /--force does not replace a folder or a link/);
    assert.doesNotMatch(forced.stderr, /run again with --force/);
    assert.equal(fs.readlinkSync(link), 'mine');
    assert.equal(read(mine), 'my skill\n');
    assert.deepEqual(fs.readdirSync(path.dirname(mine)), ['SKILL.md']);
    assert.equal(statusOf(dir, 'translate'), 'name-taken');
  });

  it('reads no half-written manifest a killed run left as a skill or a file', () => {
    const dir = thinProject();
    ok(course(dir, ['skills', 'install']));
    const left = `${manifestOf(dir)}.tmp-4242-0a1b2c3d`;
    fs.writeFileSync(left, '{ "schema": 1, "fi');

    const names = statusJson(dir).skills.map((s) => s.name);
    assert.ok(names.every((name) => !name.includes('tmp')));
    assert.ok(statusJson(dir).skills.every((s) => s.status === 'up-to-date'));
    ok(course(dir, ['skills', 'update']));
    assert.equal(readManifest(manifestOf(dir)).version, pkg.version);
  });

  it('never touches or lists a skill the author wrote', () => {
    const dir = thinProject();
    const mine = path.join(skillsDir(dir), 'my-skill', 'SKILL.md');
    const extra = path.join(skillsDir(dir), 'commit', 'NOTES.md');
    write(mine, 'my skill, without a compatibility line\n');
    write(extra, 'my notes inside a shipped skill\n');

    ok(course(dir, ['skills', 'install']));
    ok(course(dir, ['skills', 'update', '--force']));
    assert.equal(read(mine), 'my skill, without a compatibility line\n');
    assert.equal(read(extra), 'my notes inside a shipped skill\n');
    const status = statusJson(dir);
    assert.ok(!status.skills.some((s) => s.name === 'my-skill'));
    const commit = status.skills.find((s) => s.name === 'commit');
    assert.ok(!commit.files.some((f) => f.path === 'commit/NOTES.md'));
    assert.ok(!('my-skill/SKILL.md' in readManifest(manifestOf(dir)).files));
  });

  it('leaves whatever is already at .claude/skills alone', () => {
    // The text file a Windows checkout without symlinks leaves in place of
    // the link, here, but anything at that path counts.
    const dir = thinProject();
    const link = path.join(dir, '.claude', 'skills');
    write(link, '../.agents/skills');
    const run = ok(course(dir, ['skills', 'install']));
    assert.doesNotMatch(run.stdout, /Linked/);
    assert.ok(fs.lstatSync(link).isFile());
    assert.equal(read(link), '../.agents/skills');
  });

  it('is not stopped by a sync state that names another course', () => {
    const dir = thinProject();
    fs.writeFileSync(
      path.join(dir, '.canvas-sync.json'),
      `${JSON.stringify({
        schema_version: SCHEMA_VERSION,
        canvas_base_url: 'https://canvas.example.com',
        course_id: 45083,
        last_sync: null,
        modules: {},
        icons: {},
        files: {},
      })}\n`,
    );
    const env = {
      CANVAS_API_URL: 'https://canvas.example.com',
      CANVAS_COURSE_ID: '58155',
    };
    // The fixture does trip the guard: a guarded local command refuses.
    const guarded = course(dir, ['new-module', '--name', 'Next'], env);
    assert.notEqual(guarded.status, 0);
    assert.match(guarded.stderr, /58155|45083/);

    ok(course(dir, ['skills', 'status'], env));
    ok(course(dir, ['skills', 'install'], env));
    ok(course(dir, ['skills', 'update'], env));
  });

  it('runs while another command holds the project lock', () => {
    const dir = thinProject();
    fs.writeFileSync(
      path.join(dir, '.canvas-sync.lock'),
      `${JSON.stringify({
        pid: process.pid,
        host: os.hostname(),
        command: 'push',
        started_at: new Date().toISOString(),
        token: 'held-by-the-test',
      })}\n`,
    );
    ok(course(dir, ['skills', 'install']));
    assert.ok(fs.existsSync(path.join(dir, '.canvas-sync.lock')));
  });
});

describe('npx coursewright skills, in a project of Coursewright itself', () => {
  // The skills ship from this repository, so there is nothing to copy into
  // either project it can be: `starter/`, which receives them only when the
  // starter is published, and the package root, which only CW_PROJECT_ROOT
  // makes a project and whose own skills folder is the source.
  for (const [where, root] of [
    ['starter/', path.join(REPO, 'starter')],
    ['the package root', REPO],
  ]) {
    function inRepo(args) {
      return spawnSync(process.execPath, [CLI, ...args], {
        cwd: root,
        env: { ...process.env, CW_PROJECT_ROOT: root },
        input: '',
        encoding: 'utf8',
        timeout: 60000,
      });
    }

    for (const args of [
      ['skills', 'status'],
      ['skills', 'install'],
      ['skills', 'update', '--force'],
    ]) {
      it(`${args.join(' ')} in ${where} says so and changes nothing`, () => {
        const run = ok(inRepo(args));
        assert.match(run.stdout, /part of Coursewright itself/);
        assert.ok(!fs.existsSync(path.join(SHIPPED, MANIFEST_NAME)));
        assert.ok(!fs.existsSync(path.join(REPO, 'starter', '.agents')));
      });
    }

    it(`says so in the JSON status in ${where} too`, () => {
      const status = JSON.parse(
        ok(inRepo(['skills', 'status', '--json'])).stdout,
      );
      assert.equal(status.shipsWithProject, true);
      assert.deepEqual(status.skills, []);
    });
  }
});

describe('installSkills, from a source that changes between releases', () => {
  // The CLI always installs from the engine it belongs to. The library takes
  // the source as an option, so a release that changes, adds and drops files
  // can be played out here without a second copy of the engine.
  let engine;
  let project;

  beforeEach(() => {
    engine = tempDir('cw-engine-');
    project = thinProject();
    write(path.join(engine, 'alpha', 'SKILL.md'), 'alpha 1\n');
    write(path.join(engine, 'beta', 'SKILL.md'), 'beta 1\n');
  });

  const install = (options = {}) =>
    installSkills({ sourceDir: engine, projectRoot: project, ...options });

  it('installs, then carries a new release across', () => {
    install({ version: '2.0.0' });
    const dest = skillsDir(project);
    assert.equal(read(path.join(dest, 'alpha', 'SKILL.md')), 'alpha 1\n');

    write(path.join(engine, 'alpha', 'SKILL.md'), 'alpha 2\n');
    fs.rmSync(path.join(engine, 'beta'), { recursive: true });
    write(path.join(engine, 'gamma', 'SKILL.md'), 'gamma 1\n');
    write(path.join(dest, 'beta', 'SKILL.md'), 'beta 1\n');

    const planned = planSkills({ sourceDir: engine, projectRoot: project });
    assert.deepEqual(
      planned.skills.map((s) => [s.name, s.status]),
      [
        ['alpha', 'update-available'],
        ['beta', 'removed-upstream'],
        ['gamma', 'not-installed'],
      ],
    );

    install({ version: '2.1.0' });
    assert.equal(read(path.join(dest, 'alpha', 'SKILL.md')), 'alpha 2\n');
    assert.ok(!fs.existsSync(path.join(dest, 'beta')));
    assert.equal(read(path.join(dest, 'gamma', 'SKILL.md')), 'gamma 1\n');
    const manifest = readManifest(path.join(dest, MANIFEST_NAME));
    assert.equal(manifest.version, '2.1.0');
    assert.deepEqual(Object.keys(manifest.files), [
      'alpha/SKILL.md',
      'gamma/SKILL.md',
    ]);
  });

  it('refuses an engine that ships no skills, and deletes nothing', () => {
    // A package published without .agents/skills, or a half-finished
    // install. Read as a release, it retires every skill at once.
    install({ version: '2.0.0' });
    const dest = skillsDir(project);
    const before = listFiles(dest);
    assert.ok(before.length > 0);

    for (const sourceDir of [
      path.join(engine, 'absent'),
      tempDir('cw-empty-'),
    ]) {
      assert.throws(() => planSkills({ sourceDir, projectRoot: project }), {
        name: 'RefusalError',
        message: /No skills found/,
      });
      assert.throws(() => install({ sourceDir, version: '2.1.0' }), {
        name: 'RefusalError',
      });
    }
    assert.deepEqual(listFiles(dest), before);
    assert.equal(readManifest(path.join(dest, MANIFEST_NAME)).version, '2.0.0');
  });

  it('keeps a removed skill out across a release that adds a file to it', () => {
    install({ version: '2.0.0' });
    const dest = skillsDir(project);
    fs.rmSync(path.join(dest, 'beta'), { recursive: true });

    write(path.join(engine, 'beta', 'SKILL.md'), 'beta 2\n');
    write(path.join(engine, 'beta', 'references', 'new.md'), 'new\n');
    write(path.join(engine, 'alpha', 'references', 'new.md'), 'new\n');

    const planned = planSkills({ sourceDir: engine, projectRoot: project });
    assert.deepEqual(
      planned.skills.map((s) => [s.name, s.status]),
      [
        ['alpha', 'update-available'],
        ['beta', 'removed-locally'],
      ],
    );

    install({ version: '2.1.0' });
    assert.ok(!fs.existsSync(path.join(dest, 'beta')));
    assert.ok(fs.existsSync(path.join(dest, 'alpha', 'references', 'new.md')));
    assert.deepEqual(
      Object.keys(readManifest(path.join(dest, MANIFEST_NAME)).files),
      [
        'alpha/SKILL.md',
        'alpha/references/new.md',
        'beta/SKILL.md',
        'beta/references/new.md',
      ],
    );

    // The engine retires the skill: its records go without a word.
    fs.rmSync(path.join(engine, 'beta'), { recursive: true });
    install({ version: '2.2.0' });
    assert.deepEqual(
      Object.keys(readManifest(path.join(dest, MANIFEST_NAME)).files),
      ['alpha/SKILL.md', 'alpha/references/new.md'],
    );
  });

  it('keeps an edit across a release that changed the same file', () => {
    install({ version: '2.0.0' });
    const file = path.join(skillsDir(project), 'alpha', 'SKILL.md');
    write(file, 'alpha 1, edited\n');
    write(path.join(engine, 'alpha', 'SKILL.md'), 'alpha 2\n');

    install({ version: '2.1.0' });
    assert.equal(read(file), 'alpha 1, edited\n');
    // Still recorded as what 2.0.0 wrote, so the next release still knows.
    assert.equal(
      readManifest(path.join(skillsDir(project), MANIFEST_NAME)).files[
        'alpha/SKILL.md'
      ],
      hashContent('alpha 1\n'),
    );
  });
});

describe('how the hooks name a nested command', () => {
  function programWith() {
    const program = new Command('course');
    const status = program.command('status');
    const skills = program.command('skills');
    const nestedStatus = skills.command('status');
    const install = skills.command('install').alias('update');
    const deeper = skills.command('extra').command('status');
    return { status, nestedStatus, install, deeper };
  }

  it('by its whole path below the program', () => {
    const { status, nestedStatus, install, deeper } = programWith();
    assert.equal(commandKey(status), 'status');
    assert.equal(commandKey(nestedStatus), 'skills status');
    assert.equal(commandKey(install), 'skills install');
    assert.equal(commandKey(deeper), 'skills extra status');
  });

  it('so skills status is not classified as the sync command status', () => {
    assert.equal(requiresMatchingCourse('status'), true);
    assert.equal(requiresMatchingCourse('skills status'), false);
    assert.equal(requiresMatchingCourse('skills install'), false);
    assert.equal(takesLock('skills install'), false);
    assert.equal(takesLock('skills status'), false);
  });

  it('as cli/index.js passes it to every hook', () => {
    // Two of the core's own hooks classify the command (the project-found
    // refusal and the lock); the third is the sync-state guard, which Canvas
    // adds as a before-command hook and which classifies it the same way.
    const source = read(CLI);
    assert.doesNotMatch(source, /actionCommand\.name\(\)/);
    assert.equal(source.match(/commandKey\(actionCommand\)/g).length, 2);
    const canvas = read(path.join(REPO, 'cli', 'canvas', 'index.js'));
    assert.doesNotMatch(canvas, /command\.name\(\)/);
    assert.match(canvas, /guardCourseMatch\(commandKey\(command\)\)/);
  });
});
