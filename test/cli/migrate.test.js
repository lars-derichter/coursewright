const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { takesLock } = require('../../cli/project-lock');
const { requiresMatchingCourse } = require('../../cli/canvas/sync-state-guard');
const {
  RESUME_NOTE,
  applyMigration,
  planMigration,
} = require('../../cli/migrate');
const { planUpgrade, upgradeLag } = require('../../cli/upgrade');
const { planSkills } = require('../../cli/skills');
const { hashContent } = require('../../lib/project/managed-files');
const { OWN_LINES_HEADER } = require('../../lib/migrate/gitignore');
const {
  RETIRED_EDITED_SKILL,
  RETIRED_SKILL,
  SHIPPED_SKILL,
  authorChanges,
  commitAll,
  gitRun,
  legacyCourse,
  snapshot,
} = require('../helpers/legacy-course');

const REPO = path.resolve(__dirname, '../..');
const CLI = path.join(REPO, 'cli', 'index.js');
const STARTER = path.join(REPO, 'starter');

const made = [];
afterEach(() => {
  while (made.length) fs.rmSync(made.pop(), { recursive: true, force: true });
});

function tempDir(prefix = 'cw-migrate-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}

const read = (dir, key) => fs.readFileSync(path.join(dir, key), 'utf8');
const exists = (dir, key) => fs.existsSync(path.join(dir, key));
const starterFile = (key) => fs.readFileSync(path.join(STARTER, key));

/** A 1.x course somebody worked in, committed. Returns `{ dir, manifest }`. */
function course({ changes = true, git = true } = {}) {
  const dir = tempDir();
  const manifest = legacyCourse(dir);
  if (changes) authorChanges(dir);
  if (git) commitAll(dir);
  return { dir, manifest };
}

function migrate(dir, manifest, options = {}) {
  const plan = planMigration({
    root: dir,
    manifest,
    apply: true,
    ...(options.version ? { version: options.version } : {}),
  });
  applyMigration(plan, options);
  return plan;
}

/** The CLI of this checkout, run in `dir`. */
function cli(dir, args, { env = {}, project = true } = {}) {
  const base = { ...process.env };
  delete base.CW_PROJECT_ROOT;
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env: { ...base, ...(project ? { CW_PROJECT_ROOT: dir } : {}), ...env },
    input: '',
    encoding: 'utf8',
    timeout: 120000,
  });
}

describe('migrate: which folders it accepts', () => {
  it('refuses a folder that is not a course', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello\n');
    assert.throws(
      () => planMigration({ root: dir }),
      /not a course made from the Coursewright 1\.x template/,
    );
  });

  it('refuses a Coursewright 2 project', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: T\n');
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies: { coursewright: '^2.0.0' } }),
    );
    assert.throws(
      () => planMigration({ root: dir }),
      /already installs Coursewright as a package/,
    );
  });

  it("refuses Coursewright's own repository", () => {
    assert.throws(
      () => planMigration({ root: REPO }),
      /Coursewright's own repository/,
    );
  });

  it('refuses a course on an older 1.x release, naming the way to 1.10.0', () => {
    const { dir, manifest } = course({ git: false });
    const file = path.join(dir, 'package.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.version = '1.9.3';
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(
      () => planMigration({ root: dir, manifest }),
      /on Coursewright 1\.9\.3.*update-from-upstream\.sh.*"version" in package\.json.*CHANGELOG\.md/s,
    );
  });

  it('accepts a 1.x course without course.config.yml, outside any project', () => {
    const { dir } = course({ git: false });
    fs.rmSync(path.join(dir, 'course.config.yml'));
    const run = cli(dir, ['migrate'], { project: false });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Would migrate this course/);
  });
});

describe('migrate: the dry run', () => {
  it('writes nothing, and says how to apply', () => {
    const { dir } = course();
    const before = snapshot(dir);
    const run = cli(dir, ['migrate']);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(snapshot(dir), before);
    assert.equal(gitRun(dir, ['status', '--porcelain']), '');
    assert.match(run.stderr, /Dry run: nothing was written/);
    assert.match(run.stderr, /migrate --apply/);
  });

  it('writes nothing in the git folder either, not even a refreshed index', () => {
    const { dir } = course();
    // A file whose time changed and whose content did not: a plain
    // `git status` takes that as its cue to write the index again.
    const later = new Date(Date.now() + 60000);
    fs.utimesSync(path.join(dir, 'README.md'), later, later);
    const gitFolder = () => {
      const out = {};
      const walk = (folder) => {
        for (const dirent of fs.readdirSync(folder, { withFileTypes: true })) {
          const full = path.join(folder, dirent.name);
          if (dirent.isDirectory()) walk(full);
          else out[path.relative(dir, full)] = fs.readFileSync(full, 'hex');
        }
      };
      walk(path.join(dir, '.git'));
      return out;
    };
    const before = gitFolder();
    const run = cli(dir, ['migrate']);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(gitFolder(), before);
  });

  it('runs in a dirty tree, which only --apply refuses', () => {
    const { dir } = course();
    fs.writeFileSync(path.join(dir, 'course', 'draft.md'), 'draft\n');
    assert.equal(cli(dir, ['migrate']).status, 0);
    const run = cli(dir, ['migrate', '--apply']);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /uncommitted changes/);
    assert.ok(exists(dir, 'cli/index.js'));
  });

  it(
    'shows a line break in the name of a file as its escape',
    { skip: process.platform === 'win32' && 'no such name on Windows' },
    () => {
      const { dir } = course({ git: false });
      fs.writeFileSync(path.join(dir, 'src', 'my\nown.jsx'), '');
      commitAll(dir);
      fs.writeFileSync(path.join(dir, 'course', 'my\ndraft.md'), 'draft\n');
      const planned = cli(dir, ['migrate']);
      assert.match(planned.stdout, /never shipped them: .*src\/my\\u000aown/);
      const refused = cli(dir, ['migrate', '--apply']);
      assert.match(refused.stderr, /course\/my\\u000adraft\.md/);
    },
  );

  it('--apply refuses a course that is not under git', () => {
    const { dir, manifest } = course({ git: false });
    assert.throws(
      () => planMigration({ root: dir, manifest, apply: true }),
      /not in a git repository/,
    );
  });

  it('reads no .env and loads no custom command file', () => {
    const { dir } = course({ git: false });
    fs.writeFileSync(
      path.join(dir, 'course.config.yml'),
      'title: A Course\ncommands:\n  - tools/mine.js\n',
    );
    fs.mkdirSync(path.join(dir, 'tools'));
    const marker = path.join(dir, 'loaded');
    fs.writeFileSync(
      path.join(dir, 'tools', 'mine.js'),
      `require('fs').writeFileSync(${JSON.stringify(marker)}, 'yes');\n` +
        'module.exports = { register() {} };\n',
    );
    // Records every file the process opens whose name is .env.
    const spy = path.join(tempDir('cw-spy-'), 'spy.js');
    const reads = path.join(path.dirname(spy), 'reads.txt');
    fs.writeFileSync(
      spy,
      `const fs = require('fs');
const path = require('path');
for (const name of ['readFileSync', 'openSync']) {
  const original = fs[name];
  fs[name] = function (file, ...rest) {
    if (typeof file === 'string' && path.basename(file) === '.env') {
      fs.appendFileSync(${JSON.stringify(reads)}, file + '\\n');
    }
    return original.call(this, file, ...rest);
  };
}
`,
    );
    const run = cli(dir, ['migrate'], {
      env: { NODE_OPTIONS: `--require ${JSON.stringify(spy)}` },
    });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(fs.existsSync(reads), false, 'a .env was read');
    assert.equal(fs.existsSync(marker), false, 'a custom command was loaded');
  });
});

describe('migrate: what it keeps, removes and writes', () => {
  it('keeps the course and everything the 1.x tooling never shipped', () => {
    const { dir, manifest } = course();
    const keep = [
      'course/01-intro/01-welcome.md',
      'course/02-own/01-mine.md',
      'context/course-context.md',
      'course.config.yml',
      'README.md',
      '.env',
      '.canvas-sync.json',
      'src/components/Box.js',
      '.github/workflows/mine.yml',
      '.agents/skills/my-skill/SKILL.md',
      'CLAUDE.md',
    ];
    const before = Object.fromEntries(keep.map((key) => [key, read(dir, key)]));
    migrate(dir, manifest);
    for (const key of keep) assert.equal(read(dir, key), before[key], key);
  });

  it('removes the tooling, untouched or edited, and lists the edited for porting', () => {
    const { dir, manifest } = course();
    const plan = migrate(dir, manifest);
    for (const key of [
      'cli/index.js',
      'cli/sync.js',
      'lib/x.js',
      'docs/user-guide.md',
      'scripts/pre-push',
      'src/css/custom.css',
      'docusaurus.config.js',
      'update-from-upstream.sh',
      'update-from-upstream.conf',
      'CHANGELOG.md',
      'LICENSE',
      'package-lock.json',
      '.github/FUNDING.yml',
      '.github/ISSUE_TEMPLATE/bug-report.yml',
      '.github/workflows/test.yml',
      '.vscode/settings.json',
    ]) {
      assert.equal(exists(dir, key), false, key);
    }
    assert.equal(exists(dir, 'lib'), false, 'an emptied folder stays behind');
    assert.ok(exists(dir, 'src/components'), 'a folder with own files went');
    assert.deepEqual(
      plan.port.map((entry) => entry.key),
      ['cli/index.js'],
    );
    assert.match(plan.port[0].hint, /commands: in course\.config\.yml/);
  });

  it('keeps an edited file that may be the author own, and says why', () => {
    const { dir, manifest } = course();
    const plan = migrate(dir, manifest);
    assert.ok(exists(dir, 'static/img/favicon.ico'));
    const kept = plan.kept.map((entry) => entry.key).sort();
    assert.deepEqual(kept, ['.prettierrc.json', 'static/img/favicon.ico']);
    assert.match(
      plan.kept.find((entry) => entry.key === 'static/img/favicon.ico').why,
      /favicon: in course\.config\.yml/,
    );
  });

  it("writes the starter's files and leaves an edited given one", () => {
    const { dir, manifest } = course();
    migrate(dir, manifest);
    for (const key of [
      '.github/workflows/deploy.yml',
      '.github/workflows/course-checks.yml',
      '.github/dependabot.yml',
      '.prettierignore',
      'AGENTS.md',
    ]) {
      assert.deepEqual(
        fs.readFileSync(path.join(dir, key)),
        starterFile(key),
        key,
      );
    }
    assert.equal(read(dir, '.prettierrc.json'), '{ "proseWrap": "never" }\n');
  });

  it("gives .gitignore the starter's block and keeps the author's lines", () => {
    const { dir, manifest } = course();
    migrate(dir, manifest);
    const text = read(dir, '.gitignore');
    assert.ok(text.startsWith(starterFile('.gitignore').toString('utf8')));
    assert.match(
      text,
      new RegExp(
        `${OWN_LINES_HEADER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\n# mine\nmy-notes/\n$`,
      ),
    );
    assert.doesNotMatch(text, /\.vscode-test/);
  });

  it('turns package.json into a thin project one', () => {
    const { dir, manifest } = course();
    const plan = migrate(dir, manifest, { version: '2.0.0-beta.1' });
    const data = JSON.parse(read(dir, 'package.json'));
    const starter = JSON.parse(starterFile('package.json'));
    assert.equal(data.name, path.basename(dir).toLowerCase());
    assert.equal(data.version, '0.0.0');
    assert.equal(data.private, true);
    for (const key of ['license', 'author', 'repository', 'bin']) {
      assert.equal(key in data, false, key);
    }
    assert.equal(data.dependencies.coursewright, '^2.0.0-beta.1');
    assert.equal(data.dependencies['left-pad'], '^1.3.0');
    assert.equal(data.dependencies.clsx, '^2.1.0', 'own code imports clsx');
    assert.equal('commander' in data.dependencies, false);
    assert.equal('@docusaurus/core' in data.dependencies, false);
    assert.equal('prettier' in data.dependencies, false);
    assert.equal(
      data.devDependencies.prettier,
      starter.devDependencies.prettier,
    );
    assert.equal(data.devDependencies.eslint, undefined);
    assert.equal(data.scripts.slides, 'node tools/slides.js');
    assert.equal(data.scripts.test, undefined);
    for (const [name, command] of Object.entries(starter.scripts)) {
      assert.equal(data.scripts[name], command, name);
    }
    assert.ok(
      plan.notes.some((note) => /scripts\.check: your command/.test(note)),
    );
  });

  it('drops clsx when no code of the author imports it', () => {
    const { dir, manifest } = course();
    fs.rmSync(path.join(dir, 'src', 'components'), { recursive: true });
    gitRun(dir, ['commit', '-qam', 'No components']);
    migrate(dir, manifest);
    const data = JSON.parse(read(dir, 'package.json'));
    assert.equal('clsx' in data.dependencies, false);
  });

  it('installs the shipped skills over the 1.x copies and lists the edited', () => {
    const { dir, manifest } = course();
    fs.writeFileSync(
      path.join(dir, '.agents', 'skills', SHIPPED_SKILL, 'SKILL.md'),
      '# commit, edited\n',
    );
    gitRun(dir, ['commit', '-qam', 'Edit a skill']);
    const plan = migrate(dir, manifest);
    assert.deepEqual(plan.skills.edited, [SHIPPED_SKILL]);
    assert.deepEqual(
      fs.readFileSync(
        path.join(dir, '.agents', 'skills', SHIPPED_SKILL, 'SKILL.md'),
      ),
      fs.readFileSync(
        path.join(REPO, '.agents', 'skills', SHIPPED_SKILL, 'SKILL.md'),
      ),
    );
    assert.equal(exists(dir, `.agents/skills/${RETIRED_SKILL}`), false);
    assert.ok(exists(dir, `.agents/skills/${RETIRED_EDITED_SKILL}/SKILL.md`));
    assert.deepEqual(plan.skills.retiredKept, [RETIRED_EDITED_SKILL]);
  });

  it('reports an AGENTS.md no 1.x release shipped, and not an older one', () => {
    const edited = course();
    fs.writeFileSync(path.join(edited.dir, 'AGENTS.md'), '# Mine\n');
    gitRun(edited.dir, ['commit', '-qam', 'Mine']);
    assert.ok(
      migrate(edited.dir, edited.manifest).port.some(
        (e) => e.key === 'AGENTS.md',
      ),
    );
    const older = course();
    fs.writeFileSync(
      path.join(older.dir, 'AGENTS.md'),
      '# AGENTS.md\n\nAn older tooling guide.\n',
    );
    gitRun(older.dir, ['commit', '-qam', 'Older']);
    assert.ok(
      !migrate(older.dir, older.manifest).port.some(
        (e) => e.key === 'AGENTS.md',
      ),
    );
  });

  it('touches no git ref, and reports the 1.x leftovers in git', () => {
    const { dir, manifest } = course();
    gitRun(dir, ['tag', 'last-upstream-merge']);
    gitRun(dir, ['remote', 'add', 'upstream', 'https://example.invalid/x.git']);
    const hooks = path.join(dir, '.git', 'hooks');
    fs.mkdirSync(hooks, { recursive: true });
    fs.writeFileSync(
      path.join(hooks, 'pre-push'),
      '#!/bin/sh\nnode cli/index.js check\n',
    );
    const plan = migrate(dir, manifest);
    assert.deepEqual(
      [plan.git.tag, plan.git.upstream, plan.git.legacyHook],
      [true, true, true],
    );
    assert.equal(gitRun(dir, ['tag', '--list']).trim(), 'last-upstream-merge');
    assert.equal(gitRun(dir, ['remote']).trim(), 'upstream');
    assert.equal(gitRun(dir, ['log', '--format=%s']).trim(), 'Course');
  });

  it("names the author's files that link into the removed tooling", () => {
    const { dir, manifest } = course({ git: false });
    fs.writeFileSync(
      path.join(dir, 'context', 'course-context.md'),
      '# Context\n\nSee [the guide](../docs/user-guide.md#sync), the ' +
        '[templates](../templates/) and [the site](https://example.invalid/docs/).\n',
    );
    fs.writeFileSync(
      path.join(dir, 'context', 'fine.md'),
      'See [the course](../course/01-intro/01-welcome.md) and ' +
        '[my component](../src/components/Box.js).\n',
    );
    commitAll(dir);
    const plan = planMigration({ root: dir, manifest });
    const note = plan.notes.find((text) =>
      /tooling files that are removed/.test(text),
    );
    assert.match(
      note,
      /^A file of yours links .*: context\/course-context\.md\./,
    );
    assert.match(note, /node_modules\/coursewright\/docs\//);
  });

  it('names the files it keeps in a folder of the tooling', () => {
    const { dir, manifest } = course();
    const plan = planMigration({ root: dir, manifest });
    const note = plan.notes.find((text) => /never shipped them/.test(text));
    assert.match(note, /src\/components\/Box\.js/);
    assert.doesNotMatch(note, /can go/);
  });

  it('keeps a 1.x ignore rule that still ignores a file in the course', () => {
    const { dir, manifest } = course();
    // Ignored by 1.x's `*.vsix`, which the starter's file has no rule for.
    fs.writeFileSync(path.join(dir, 'mine.vsix'), 'local\n');
    assert.equal(gitRun(dir, ['status', '--porcelain']), '');
    const plan = migrate(dir, manifest);
    const text = read(dir, '.gitignore');
    assert.match(text, /\n\*\.vsix\n/);
    assert.doesNotMatch(
      text,
      /\.vscode-test/,
      'a rule nothing uses is dropped',
    );
    assert.ok(text.startsWith(starterFile('.gitignore').toString('utf8')));
    assert.doesNotMatch(
      gitRun(dir, ['status', '--porcelain', '--untracked-files=all']),
      /mine\.vsix/,
    );
    assert.ok(
      plan.notes.some((note) => /\.gitignore: kept \*\.vsix/.test(note)),
    );
    assert.deepEqual(
      planUpgrade({ projectRoot: dir, starterDir: STARTER }).entries.filter(
        (entry) => entry.status !== 'current',
      ),
      [],
    );
  });

  it("names a skill of the author's own that a shipped one replaces", () => {
    const { dir, manifest } = course();
    // A name Coursewright ships and this 1.x record never did.
    const own = path.join(dir, '.agents', 'skills', 'proofread', 'SKILL.md');
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.writeFileSync(own, '# my own proofreading skill\n');
    gitRun(dir, ['add', '-A']);
    gitRun(dir, ['commit', '-qm', 'A skill of my own']);
    const plan = planMigration({ root: dir, manifest });
    assert.deepEqual(plan.skills.own, ['proofread']);
    assert.deepEqual(plan.skills.edited, []);
  });

  it('finishes around a link where a managed file goes, and says so', () => {
    const { dir, manifest } = course({ git: false });
    fs.rmSync(path.join(dir, 'AGENTS.md'));
    try {
      fs.symlinkSync('README.md', path.join(dir, 'AGENTS.md'), 'file');
    } catch {
      return; // no symlinks on this machine
    }
    commitAll(dir);
    const plan = migrate(dir, manifest);
    assert.ok(plan.leftAlone.some((entry) => entry.key === 'AGENTS.md'));
    assert.equal(fs.readlinkSync(path.join(dir, 'AGENTS.md')), 'README.md');
    assert.equal(exists(dir, `.git/${RESUME_NOTE}`), false);
    assert.ok(exists(dir, '.coursewright-managed.json'));
    assert.equal(exists(dir, 'cli/index.js'), false);
  });

  it('never deletes through a link', () => {
    const { dir, manifest } = course({ git: false });
    const outside = tempDir('cw-outside-');
    fs.writeFileSync(path.join(outside, 'x.js'), 'keep\n');
    fs.rmSync(path.join(dir, 'lib'), { recursive: true });
    try {
      fs.symlinkSync(outside, path.join(dir, 'lib'), 'dir');
    } catch {
      return; // no symlinks on this machine
    }
    commitAll(dir);
    migrate(dir, manifest);
    assert.equal(read(outside, 'x.js'), 'keep\n');
  });
});

describe('migrate: the records, and running it again', () => {
  it('leaves both records, and a course upgrade and check read as current', () => {
    const { dir, manifest } = course();
    migrate(dir, manifest);
    assert.ok(exists(dir, '.coursewright-managed.json'));
    assert.ok(exists(dir, '.agents/skills/.coursewright-skills.json'));
    const upgrade = planUpgrade({ projectRoot: dir, starterDir: STARTER });
    assert.deepEqual(
      upgrade.entries.filter((entry) => entry.status !== 'current'),
      [],
    );
    const skills = planSkills({ projectRoot: dir });
    assert.deepEqual(
      skills.skills.filter((skill) => skill.updateAvailable),
      [],
    );
    assert.deepEqual(upgradeLag({ projectRoot: dir, starterDir: STARTER }), {
      parts: [],
      skills: [],
      unrecorded: [],
    });
  });

  it('refuses a second run, which finds a Coursewright 2 project', () => {
    const { dir, manifest } = course();
    migrate(dir, manifest);
    const before = snapshot(dir);
    assert.throws(
      () => planMigration({ root: dir, manifest, apply: true }),
      /already installs Coursewright/,
    );
    assert.deepEqual(snapshot(dir), before);
  });

  it('takes a note left in a clean tree for what it is: nothing to resume', () => {
    const { dir, manifest } = course();
    fs.writeFileSync(
      path.join(dir, '.git', RESUME_NOTE),
      JSON.stringify({ from: '1.10.0', to: '2.0.0' }),
    );
    const plan = planMigration({ root: dir, manifest, apply: true });
    assert.equal(plan.resume, false);
    applyMigration(plan);
    assert.equal(exists(dir, `.git/${RESUME_NOTE}`), false);
  });

  /** A course whose `--apply` stopped before `stage`. */
  function interrupted(stage = 'skills', prepare = () => {}) {
    const made = course();
    prepare(made.dir);
    const plan = planMigration({ ...made, root: made.dir, apply: true });
    assert.throws(
      () =>
        applyMigration(plan, {
          step: (at) => {
            if (at === stage) throw new Error('interrupted');
          },
        }),
      /interrupted/,
    );
    return { ...made, plan };
  }

  it('takes a note for nothing to resume once that run was undone', () => {
    // The note outlives `git reset --hard`. Uncommitted work done since
    // then is not the migration's, and the note is no leave to write over it.
    const { dir, manifest } = interrupted();
    gitRun(dir, ['reset', '-q', '--hard']);
    gitRun(dir, ['clean', '-fdq']);
    assert.ok(exists(dir, `.git/${RESUME_NOTE}`));
    fs.appendFileSync(path.join(dir, 'AGENTS.md'), '\nMy own guidance.\n');
    fs.appendFileSync(path.join(dir, 'cli', 'sync.js'), '// my change\n');
    const before = snapshot(dir);
    assert.throws(
      () => planMigration({ root: dir, manifest, apply: true }),
      /uncommitted changes, and migrate --apply needs a clean one/,
    );
    assert.equal(planMigration({ root: dir, manifest }).resume, false);
    assert.deepEqual(snapshot(dir), before);
  });

  it('refuses to finish around uncommitted changes that are not its own', () => {
    const { dir, manifest } = interrupted();
    // A file the plan has written already, one it has yet to remove, and one
    // of the course.
    fs.appendFileSync(path.join(dir, 'AGENTS.md'), '\nMy own guidance.\n');
    fs.appendFileSync(path.join(dir, 'cli', 'index.js'), '// more\n');
    fs.writeFileSync(path.join(dir, 'course', 'draft.md'), 'draft\n');
    const before = snapshot(dir);
    for (const apply of [true, false]) {
      assert.throws(
        () => planMigration({ root: dir, manifest, apply }),
        (err) => {
          assert.match(err.message, /stopped halfway/);
          assert.match(err.message, /M AGENTS\.md/);
          assert.match(err.message, /M cli\/index\.js/);
          assert.match(err.message, /\?\? course\/draft\.md/);
          assert.doesNotMatch(err.message, /lib\/x\.js|dependabot/);
          return true;
        },
      );
    }
    assert.deepEqual(snapshot(dir), before);

    fs.rmSync(path.join(dir, 'course', 'draft.md'));
    gitRun(dir, ['restore', 'AGENTS.md', 'cli/index.js']);
    const again = planMigration({ root: dir, manifest, apply: true });
    assert.equal(again.resume, true);
    applyMigration(again);
    assert.equal(exists(dir, `.git/${RESUME_NOTE}`), false);
    assert.deepEqual(
      read(dir, 'AGENTS.md'),
      starterFile('AGENTS.md').toString(),
    );
  });

  it('still names what the interrupted run removed for porting', () => {
    // Past the removals and the new package.json: a second look at the tree
    // finds neither the edited file nor the script that was replaced.
    const { dir, manifest, plan } = interrupted('signals', (course) => {
      fs.appendFileSync(path.join(course, 'cli', 'sync.js'), '// mine\n');
      gitRun(course, ['commit', '-qam', 'Edit the sync command']);
    });
    assert.deepEqual(
      plan.port.map((entry) => entry.key),
      ['cli/index.js', 'cli/sync.js'],
    );
    assert.equal(exists(dir, 'cli/sync.js'), false);
    const again = planMigration({ root: dir, manifest, apply: true });
    assert.equal(again.resume, true);
    assert.deepEqual(again.port, plan.port);
    assert.ok(
      again.notes.some((note) => /scripts\.check: your command/.test(note)),
    );
  });

  for (const stage of [
    'write',
    'skills',
    'package.json',
    'signals',
    'records',
  ]) {
    it(`finishes a run interrupted before "${stage}" on the next --apply`, () => {
      const whole = course();
      migrate(whole.dir, whole.manifest);

      const { dir, manifest } = course();
      const plan = planMigration({ root: dir, manifest, apply: true });
      assert.throws(
        () =>
          applyMigration(plan, {
            step: (at) => {
              if (at === stage) throw new Error('interrupted');
            },
          }),
        /interrupted/,
      );
      assert.ok(exists(dir, `.git/${RESUME_NOTE}`));
      const again = planMigration({ root: dir, manifest, apply: true });
      assert.equal(again.resume, true);
      applyMigration(again);
      assert.equal(exists(dir, `.git/${RESUME_NOTE}`), false);

      const normalise = (snap, root) =>
        Object.fromEntries(
          Object.entries(snap).map(([key, value]) => [
            key,
            key === 'package.json'
              ? hashContent(
                  read(root, key).replace(
                    path.basename(root).toLowerCase(),
                    'X',
                  ),
                )
              : value,
          ]),
        );
      assert.deepEqual(
        normalise(snapshot(dir), dir),
        normalise(snapshot(whole.dir), whole.dir),
      );
    });
  }
});

describe('migrate: how the hooks of cli/index.js classify it', () => {
  it('takes the project lock with --apply only, and never opens the sync state', () => {
    assert.equal(takesLock('migrate', {}), false);
    assert.equal(takesLock('migrate', { apply: true }), true);
    assert.equal(requiresMatchingCourse('migrate'), false);
  });

  it('refuses --apply while another command holds the project lock', () => {
    const { dir } = course();
    fs.writeFileSync(
      path.join(dir, '.canvas-sync.lock'),
      JSON.stringify({
        pid: process.pid,
        command: 'push',
        host: os.hostname(),
      }),
    );
    const run = cli(dir, ['migrate', '--apply']);
    assert.equal(run.status, 1, run.stdout);
    assert.ok(exists(dir, 'cli/index.js'));
  });
});
