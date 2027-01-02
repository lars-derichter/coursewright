const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { upgradeLag } = require('../../cli/upgrade');
const { cannotStartIn } = require('../../lib/project/npm');
const { listTree } = require('../../lib/project/starter');
const { CLI, cliProject } = require('../helpers/cli-project');
const { fakeNpm, withPath } = require('../helpers/fake-npm');
const { gitInit } = require('../helpers/git-init');
const { tempDir } = require('../helpers/temp-dir');

const VERSION = require('../../package.json').version;
const TTY = path.join(__dirname, '..', 'helpers', 'tty-preload.js');
const WINDOWS = process.platform === 'win32';

/** A folder no project and no git repository is above. */
const parent = () => fs.realpathSync(tempDir('cw-new-'));

/** This process's environment, without what would point `new` elsewhere. */
function ownEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.CW_PROJECT_ROOT;
  delete env.CW_NEW_ENGINE;
  return env;
}

/** The PATH of this process behind a folder of the test's own. */
const pathWith = (dir) => [dir, process.env.PATH];

/**
 * `new` run in `cwd`. npm is a fake, so nothing here needs the network.
 *
 * @param {string} cwd
 * @param {string[]} args
 * @param {object} [options]
 * @param {{ dir: string }} [options.npm]
 * @param {string[]} [options.folders] - The whole PATH.
 * @param {string} [options.typed] - What is typed, on what passes for a
 *   terminal.
 */
function runNew(cwd, args, options = {}) {
  const { npm = fakeNpm(), env = {}, typed, global = [] } = options;
  const result = spawnSync(
    process.execPath,
    [
      ...(typed === undefined ? [] : ['--require', TTY]),
      CLI,
      ...global,
      'new',
      ...args,
    ],
    {
      cwd,
      env: withPath(ownEnv(env), options.folders || pathWith(npm.dir)),
      input: typed || '',
      encoding: 'utf8',
      timeout: 60000,
    },
  );
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    output: result.stdout + result.stderr,
    npm,
  };
}

/** The run is refused with `message`, and `dir` holds what it held. */
function refuses(dir, run, message) {
  const before = listTree(dir);
  const result = run();
  assert.equal(result.status, 1, result.output);
  assert.match(result.stderr, message);
  assert.match(result.stderr, /Nothing was made/);
  assert.doesNotMatch(result.stderr, /\n\s+at /);
  assert.equal(result.npm.called(), null, 'npm ran');
  assert.deepEqual(listTree(dir), before);
}

describe('coursewright new', () => {
  it('makes a course that is current, under git, and installs it', () => {
    const dir = parent();
    const { status, stdout, output, npm } = runNew(dir, ['web']);
    assert.equal(status, 0, output);
    const course = path.join(dir, 'web');

    const files = listTree(course);
    for (const file of [
      '.agents/skills/.coursewright-skills.json',
      '.agents/skills/proofread/SKILL.md',
      '.coursewright-managed.json',
      '.env.example',
      '.github/workflows/deploy.yml',
      '.gitignore',
      'course.config.yml',
      'course/01-getting-started/01-how-this-works.md',
      'course/index.md',
      'evaluations/.gitkeep',
    ]) {
      assert.ok(files.includes(file), `${file} is missing`);
    }
    assert.ok(!files.includes('.npmignore'));
    const { dependencies } = JSON.parse(
      fs.readFileSync(path.join(course, 'package.json'), 'utf8'),
    );
    assert.equal(dependencies.coursewright, `^${VERSION}`);
    assert.deepEqual(upgradeLag({ projectRoot: course }), {
      parts: [],
      skills: [],
      unrecorded: [],
    });

    const git = (...args) =>
      spawnSync('git', args, { cwd: course, encoding: 'utf8' });
    assert.equal(
      git('symbolic-ref', 'HEAD').stdout.trim(),
      'refs/heads/main',
      "the branch the course's workflows run on",
    );
    assert.notEqual(git('rev-parse', '--verify', 'HEAD').status, 0);

    const call = npm.called();
    assert.deepEqual(call.args, ['install']);
    assert.equal(fs.realpathSync(call.cwd), course);
    assert.match(
      stdout,
      /The course is in web\. Next:\n {2}cd web: .*\n {2}npx coursewright setup: .*\n {2}npm start: .*\n {2}git add \. and git commit/,
    );
  });

  it('fills a folder that is there and empty, this one included', () => {
    const dir = parent();
    const { status, stdout, output } = runNew(dir, ['.']);
    assert.equal(status, 0, output);
    assert.ok(fs.existsSync(path.join(dir, 'course.config.yml')));
    assert.match(stdout, /The course is in this folder\. Next:\n {2}npx /);
  });

  it('takes a name with a space and an accent, and a folder below a new one', () => {
    const dir = parent();
    const name = path.join('mijn cursussen', 'databases één');
    const { status, stdout, output, npm } = runNew(dir, [name]);
    assert.equal(status, 0, output);
    assert.equal(
      fs.realpathSync(npm.called().cwd).normalize(),
      path.join(dir, name).normalize(),
    );
    assert.ok(stdout.includes(`cd "${name}"`), stdout);
  });

  it('refuses a folder that is not empty, and names what is in it', () => {
    const dir = parent();
    for (const name of ['a.md', 'b.md', 'c.md', 'd.md', 'e.md', 'f.md']) {
      fs.mkdirSync(path.join(dir, 'web'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'web', name), 'mine');
    }
    refuses(
      dir,
      () => runNew(dir, ['web']),
      /web is not empty\. It holds a\.md, b\.md, c\.md, d\.md, e\.md and 1 more\./,
    );
  });

  it('takes a folder that holds only what a system dropped in it', () => {
    // Finder leaves a .DS_Store in a folder somebody looked into, and nobody
    // sees it there. The course ignores all three, so nothing is written over.
    const dir = parent();
    const web = path.join(dir, 'web');
    fs.mkdirSync(web);
    for (const name of ['.DS_Store', 'Thumbs.db', 'desktop.ini']) {
      fs.writeFileSync(path.join(web, name), 'theirs');
    }
    const { status, output } = runNew(dir, ['web']);
    assert.equal(status, 0, output);
    assert.ok(fs.existsSync(path.join(web, 'course.config.yml')));
    assert.equal(
      fs.readFileSync(path.join(web, '.DS_Store'), 'utf8'),
      'theirs',
    );
  });

  it('takes a repository that holds nothing yet, and leaves it as it is', () => {
    // After `git init`, or a clone of a repository somebody just made.
    const dir = parent();
    const web = path.join(dir, 'web');
    fs.mkdirSync(web);
    gitInit(web);
    const git = (...args) =>
      spawnSync('git', args, { cwd: web, encoding: 'utf8' }).stdout.trim();
    git('symbolic-ref', 'HEAD', 'refs/heads/trunk');
    const config = fs.readFileSync(path.join(web, '.git', 'config'), 'utf8');

    const { status, stdout, output } = runNew(dir, ['web']);
    assert.equal(status, 0, output);
    assert.ok(fs.existsSync(path.join(web, 'course.config.yml')));
    assert.equal(git('symbolic-ref', 'HEAD'), 'refs/heads/trunk');
    assert.equal(
      fs.readFileSync(path.join(web, '.git', 'config'), 'utf8'),
      config,
    );
    assert.match(stdout, /was a git repository already, and stays as it is/);
    // The workflows of a course run on `main`.
    assert.match(stdout, /branch is trunk.*git branch -m main/);
    assert.match(stdout, /git add \. and git commit/);

    // Anything else beside it is somebody's work.
    const taken = path.join(dir, 'taken');
    fs.mkdirSync(taken);
    gitInit(taken);
    fs.writeFileSync(path.join(taken, 'README.md'), 'mine');
    refuses(
      dir,
      () => runNew(dir, ['taken']),
      /taken is not empty\. It holds README\.md\./,
    );
  });

  it(
    'makes its repository on main with a git that knows no --initial-branch',
    {
      skip: WINDOWS && 'a fake git needs to be an .exe there',
    },
    () => {
      // git before 2.28, which Ubuntu 20.04 and Debian 10 still have.
      const dir = parent();
      const npm = fakeNpm();
      const real = spawnSync('which', ['git'], {
        encoding: 'utf8',
      }).stdout.trim();
      fs.writeFileSync(
        path.join(npm.dir, 'git'),
        '#!/bin/sh\nfor arg in "$@"; do case "$arg" in --initial-branch*) ' +
          'echo "error: unknown option \\`initial-branch=main\'" >&2; exit 129;; ' +
          `esac; done\nexec "${real}" "$@"\n`,
        { mode: 0o755 },
      );
      const run = runNew(dir, ['web'], { npm });
      assert.equal(run.status, 0, run.output);
      assert.match(run.stdout, /Made a git repository, without a commit yet/);
      assert.equal(
        spawnSync('git', ['symbolic-ref', 'HEAD'], {
          cwd: path.join(dir, 'web'),
          encoding: 'utf8',
        }).stdout.trim(),
        'refs/heads/main',
      );
    },
  );

  it('refuses a folder npm cannot start a command in on Windows', () => {
    // The rule of the extension (`unstartableFolderMessage`), asked before a
    // course is made that no command would ever start in.
    const { unstartableFolderMessage } = require('../../vscode/helpers');
    for (const folder of [
      'C:\\Users\\sam\\R&D course',
      'C:\\Users\\R&D\\course',
      'C:\\courses\\a^b',
      'C:\\courses\\a;b',
      'C:\\courses\\my course (2) 50% één!',
      '/home/sam/R&D course',
    ]) {
      for (const platform of ['win32', 'linux', 'darwin']) {
        assert.equal(
          cannotStartIn(folder, platform) === null,
          unstartableFolderMessage(folder, platform) === null,
          `${folder} on ${platform}`,
        );
      }
    }
    assert.equal(cannotStartIn('C:\\Users\\sam\\R&D course', 'win32'), '&');
    assert.equal(cannotStartIn('/home/sam/R&D course', 'linux'), null);
  });

  it(
    'makes nothing in such a folder on Windows',
    {
      skip: !WINDOWS && 'the refusal is for Windows alone',
    },
    () => {
      const dir = parent();
      refuses(
        dir,
        () => runNew(dir, ['R&D course']),
        /has & in its path, and on Windows npm cannot start a command/,
      );
    },
  );

  it('refuses a file, and a link that leads nowhere', (t) => {
    const dir = parent();
    fs.writeFileSync(path.join(dir, 'web'), 'mine');
    refuses(dir, () => runNew(dir, ['web']), /web is a file, not a folder/);
    try {
      fs.symlinkSync(path.join(dir, 'gone'), path.join(dir, 'link'));
    } catch {
      return t.diagnostic('cannot create links here');
    }
    refuses(dir, () => runNew(dir, ['link']), /a link that leads nowhere/);
  });

  it('refuses a folder it cannot make', () => {
    const dir = parent();
    fs.writeFileSync(path.join(dir, 'file'), 'mine');
    refuses(
      dir,
      () => runNew(dir, [path.join('file', 'web')]),
      /could not write the course in .*web/,
    );
  });

  it('refuses inside a project, by where it runs and by where it goes', (t) => {
    const project = cliProject(t, {
      'course.config.yml': 'title: Test\ncommands:\n  - scripts/own.js\n',
      'scripts/own.js':
        "require('fs').writeFileSync(require('path').join(__dirname, 'ran'), '');\nexports.register = () => {};\n",
    });
    // Found from the target, the project is named by its path on disk, which
    // on Windows spells out a folder the temp directory gives in its short
    // form (`RUNNER~1` on a CI runner); found from where the run is, by the
    // spelling of that. Either names the folder.
    const spellings = [project.dir, fs.realpathSync.native(project.dir)];
    const named = (output) =>
      assert.ok(
        spellings.some((spelling) => output.includes(spelling)),
        output,
      );
    for (const [cwd, folder] of [
      [project.dir, 'web'],
      [path.join(project.dir, 'course'), path.join('..', '..', 'web')],
      [path.dirname(project.dir), path.join(path.basename(project.dir), 'web')],
    ]) {
      refuses(
        project.dir,
        () => {
          const run = runNew(cwd, [folder]);
          named(run.stderr);
          return run;
        },
        /is a course project .* not made inside another one/,
      );
    }
    assert.ok(
      !fs.existsSync(path.join(project.dir, 'scripts', 'ran')),
      'a custom command file was loaded',
    );
  });

  it('says in a course with commands of its own that the name is taken', (t) => {
    // Up to 2.0.0-beta.1 such a course could have a `new` of its own, which
    // this run would have been. Its file is not loaded, so nothing else says so.
    const own = cliProject(t, {
      'course.config.yml': 'title: Test\ncommands:\n  - scripts/new.js\n',
      'scripts/new.js': 'exports.register = () => {};\n',
    });
    const taken = /If `new` was a command of this course's own.*another name/;
    assert.match(runNew(own.dir, ['lesson-3']).stderr, taken);
    const plain = cliProject(t, { 'course.config.yml': 'title: Test\n' });
    assert.doesNotMatch(runNew(plain.dir, ['lesson-3']).stderr, taken);
    // From outside, the run was never meant for a command of the course.
    const outside = runNew(path.dirname(own.dir), [
      path.join(path.basename(own.dir), 'web'),
    ]);
    assert.doesNotMatch(outside.stderr, taken);
  });

  it('makes no repository inside one', () => {
    const dir = parent();
    gitInit(dir);
    const { status, stdout, output } = runNew(dir, ['web']);
    assert.equal(status, 0, output);
    assert.ok(!fs.existsSync(path.join(dir, 'web', '.git')));
    assert.match(stdout, /inside the git repository .*, so it got none/);
  });

  it('goes on without git, and says what to run', () => {
    const dir = parent();
    const npm = fakeNpm();
    const run = runNew(dir, ['web'], { npm, folders: [npm.dir] });
    assert.equal(run.status, 0, run.output);
    assert.match(
      run.stderr,
      /No git repository was made: git is not installed/,
    );
    // What `new` runs itself: git before 2.28 knows no --initial-branch.
    const hint =
      /run these in the course folder:\n {2}(git init)\n {2}(git symbolic-ref HEAD refs\/heads\/main)\n/.exec(
        run.stderr,
      );
    assert.ok(hint, run.stderr);
    assert.doesNotMatch(run.stderr, /initial-branch/);
    // They give the repository `new` would have made.
    for (const command of hint.slice(1)) {
      const [program, ...args] = command.split(' ');
      assert.equal(
        spawnSync(program, args, { cwd: path.join(dir, 'web') }).status,
        0,
      );
    }
    assert.equal(
      fs.readFileSync(path.join(dir, 'web', '.git', 'HEAD'), 'utf8').trim(),
      'ref: refs/heads/main',
    );
    assert.ok(npm.called(), 'npm did not run');
    assert.doesNotMatch(run.stdout, /git commit/);
  });

  it(
    'says what git said when it is there and does not work',
    { skip: WINDOWS && 'a fake git needs to be an .exe there' },
    () => {
      // macOS without the command line tools: /usr/bin/git only asks for them.
      const dir = parent();
      const npm = fakeNpm();
      fs.writeFileSync(
        path.join(npm.dir, 'git'),
        '#!/bin/sh\necho "xcode-select: note: No developer tools" >&2\nexit 1\n',
        { mode: 0o755 },
      );
      const run = runNew(dir, ['web'], { npm, folders: [npm.dir] });
      assert.equal(run.status, 0, run.output);
      assert.match(
        run.stderr,
        /git init failed \(xcode-select: note: No developer tools\)/,
      );
    },
  );

  it('leaves the course where npm install fails, and says how to finish', () => {
    const dir = parent();
    const failed = runNew(dir, ['web'], { npm: fakeNpm({ status: 7 }) });
    assert.equal(failed.status, 1, failed.output);
    assert.match(failed.stderr, /npm install did not finish: exit code 7/);
    assert.match(failed.stderr, /Made: the course in web, with its skills\./);
    assert.match(failed.stderr, /run this in the course folder: npm install/);
    assert.doesNotMatch(failed.stdout, /Next:/);
    assert.ok(fs.existsSync(path.join(dir, 'web', 'course.config.yml')));
    // What is there now is the author's.
    refuses(dir, () => runNew(dir, ['web']), /web is not empty/);
  });

  it('says so where there is no npm', () => {
    const dir = parent();
    const empty = path.join(dir, 'empty');
    fs.mkdirSync(empty);
    const run = runNew(dir, ['web'], { folders: [empty] });
    assert.equal(run.status, 1, run.output);
    assert.match(run.stderr, /npm install did not finish/);
    assert.match(run.stderr, /with its skills, but no git repository\./);
  });

  it(
    'says what is left after Ctrl-C in npm install',
    { skip: WINDOWS && 'no process group to send the signal to' },
    async () => {
      const dir = parent();
      const npm = fakeNpm({ waits: true });
      const child = spawn(process.execPath, [CLI, 'new', 'web'], {
        cwd: dir,
        env: withPath(ownEnv(), pathWith(npm.dir)),
        detached: true,
        stdio: ['ignore', 'ignore', 'pipe'],
      });
      let stderr = '';
      child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
      const closed = new Promise((resolve) => child.on('close', resolve));
      for (let i = 0; i < 300 && !npm.called(); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      // To the whole group, as a terminal does it.
      process.kill(-child.pid, 'SIGINT');
      assert.equal(await closed, 1, stderr);
      assert.match(stderr, /npm install did not finish: it was stopped/);
      assert.match(stderr, /run this in the course folder: npm install/);
    },
  );

  it('says what the count of vulnerabilities is, once npm has given it', () => {
    const banner = /vulnerabilities/;
    const dir = parent();
    const installed = runNew(dir, ['web']);
    assert.equal(installed.status, 0, installed.output);
    const lines = installed.stdout.split('\n').filter((l) => banner.test(l));
    assert.equal(lines.length, 1, installed.stdout);
    assert.match(
      lines[0],
      /^\[new\] .*expected.*never run.*audit fix --force/i,
    );
    assert.ok(
      installed.stdout.indexOf(lines[0]) >
        installed.stdout.indexOf('Running npm install'),
    );

    // Nothing was counted in either of these.
    const without = runNew(dir, ['later', '--no-install']);
    assert.doesNotMatch(without.output, banner);
    const failed = runNew(dir, ['failed'], { npm: fakeNpm({ status: 1 }) });
    assert.equal(failed.status, 1);
    assert.doesNotMatch(failed.output, banner);
  });

  it('installs nothing with --no-install, and puts it first in what is next', () => {
    const dir = parent();
    const run = runNew(dir, ['web', '--no-install'], { typed: 'y\n' });
    assert.equal(run.status, 0, run.output);
    assert.equal(run.npm.called(), null);
    assert.doesNotMatch(run.stdout, /Set up the course now/);
    assert.match(
      run.stdout,
      /cd web: .*\n {2}npm install: .*\n {2}npx coursewright setup/,
    );
  });

  it('offers setup on a terminal, and runs it with the installed engine', () => {
    const dir = parent();
    const run = runNew(dir, ['web'], { typed: '\n' });
    assert.equal(run.status, 0, run.output);
    assert.match(run.stdout, /Set up the course now/);
    assert.ok(
      run.stdout.includes(`ENGINE setup in ${path.join(dir, 'web')}`),
      run.stdout,
    );
    assert.doesNotMatch(run.stdout, /npx coursewright setup/);
  });

  it('leaves setup for later on a no, and without a terminal', () => {
    for (const options of [{ typed: 'n\n' }, {}]) {
      const run = runNew(parent(), ['web'], options);
      assert.equal(run.status, 0, run.output);
      assert.doesNotMatch(run.stdout, /ENGINE/);
      assert.match(run.stdout, /npx coursewright setup/);
      assert.equal(
        /Set up the course now/.test(run.stdout),
        options.typed !== undefined,
      );
    }
  });

  it('says so when setup does not finish', () => {
    const run = runNew(parent(), ['web'], {
      npm: fakeNpm({ setup: 3 }),
      typed: 'y\n',
    });
    assert.equal(run.status, 1, run.output);
    assert.match(run.stderr, /setup did not finish/);
    assert.match(run.stdout, /npx coursewright setup/);
  });

  it('hands npm where packages come from, and nothing of an npm around it', () => {
    const { npm, status, output } = runNew(parent(), ['web'], {
      env: {
        INIT_CWD: '/elsewhere',
        npm_config_local_prefix: '/elsewhere',
        npm_config_global: 'true',
        npm_command: 'exec',
        npm_config_registry: 'https://registry.example.org/',
        npm_config_https_proxy: 'http://proxy.example.org',
      },
    });
    assert.equal(status, 0, output);
    const given = Object.keys(npm.called().env).filter((name) =>
      /^(npm_(config_(local_prefix|global)$|command)|init_cwd|cw_)/i.test(name),
    );
    assert.deepEqual(given, []);
    const { env } = npm.called();
    assert.equal(env.npm_config_registry, 'https://registry.example.org/');
    assert.equal(env.npm_config_https_proxy, 'http://proxy.example.org');
  });

  it('takes the engine from a file for the pack test, and leaves no trace of it', () => {
    const dir = parent();
    const npm = fakeNpm();
    const engine = path.join(dir, 'coursewright one.tgz');
    const result = spawnSync(process.execPath, [CLI, 'new', 'web'], {
      cwd: dir,
      env: {
        ...withPath(ownEnv(), pathWith(npm.dir)),
        CW_NEW_ENGINE: engine,
      },
      input: '',
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(npm.called().args, ['install', '--no-save', engine]);
    assert.ok(
      !fs
        .readFileSync(path.join(dir, 'web', 'package.json'), 'utf8')
        .includes('.tgz'),
    );
  });

  it('says only what is missing under --quiet', () => {
    const npm = fakeNpm();
    const run = runNew(parent(), ['web'], {
      npm,
      folders: [npm.dir],
      global: ['--quiet'],
    });
    assert.equal(run.status, 0, run.output);
    assert.equal(run.stdout, '');
    assert.match(run.stderr, /No git repository was made/);
  });

  it('needs a folder', () => {
    const run = runNew(parent(), []);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /missing required argument 'folder'/);
  });
});

describe('the first line of the closing list', () => {
  it(
    'goes to a folder whose name a shell would act on',
    { skip: WINDOWS },
    () => {
      const dir = parent();
      const name = '-a$(touch ran) `touch ran` "b"';
      const { status, stdout, output } = runNew(dir, ['--', name], {
        env: { SHELL: '/bin/sh' },
      });
      assert.equal(status, 0, output);
      const [, line] = /\n {2}(cd .*): go to the course folder\n/.exec(stdout);
      const there = spawnSync('sh', ['-c', `${line} && pwd -P`], {
        cwd: dir,
        encoding: 'utf8',
      });
      assert.equal(there.stdout, `${path.join(dir, name)}\n`, there.stderr);
      assert.ok(!fs.existsSync(path.join(dir, 'ran')));
    },
  );

  it('gives the path, and no cd, where no line is safe', () => {
    const dir = parent();
    // On Windows nothing says whether it is cmd or PowerShell; elsewhere this
    // is a shell nobody wrote the rules of down here.
    const { status, stdout, output } = runNew(dir, ['a$b'], {
      env: { SHELL: '/opt/bin/other' },
    });
    assert.equal(status, 0, output);
    assert.ok(
      stdout.includes(
        `Next:\n  Go to the course folder first: ${path.join(dir, 'a$b')}\n` +
          '  npx coursewright setup: ',
      ),
      stdout,
    );
    assert.doesNotMatch(stdout, /\bcd /);
  });
});
