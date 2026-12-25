const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { gitInit } = require('../helpers/git-init');

/**
 * `npx coursewright migrate` on a real course made from the 1.x template:
 * the tree of the tag `v1.10.0`, made to look like a course somebody worked
 * in, migrated by the packed package, installed from the tarball, and then
 * checked, built and upgraded the way the guide's next steps say.
 *
 * `npm run test:pack` runs it once, after its own steps, with the tarball it
 * packed. It needs the tag, which a clone made with `--no-tags` lacks: without
 * it this says `skip` and passes, except where the environment sets `CI`,
 * whose workflow fetches the tag, and where a missing tag fails. `npm test`
 * covers the command with a synthetic 1.x course
 * (`test/cli/migrate.test.js`). It needs the network for the installs.
 *
 * Usage: `node test/pack/migrate.js [--tarball <file>] [--keep <dir>]`.
 * Without `--tarball` it packs this checkout itself. `--keep <dir>` works in
 * that folder and leaves it there.
 */

const REPO = path.resolve(__dirname, '..', '..');
const TAG = 'v1.10.0';
const WINDOWS = process.platform === 'win32';

const argv = process.argv.slice(2);
const option = (name) =>
  argv.includes(name) ? path.resolve(argv[argv.indexOf(name) + 1]) : null;
const KEEP = option('--keep');
const GIVEN_TARBALL = option('--tarball');

const WORK = KEEP || fs.mkdtempSync(path.join(os.tmpdir(), 'cw-migrate-'));
const COURSE = path.join(WORK, 'course');
const RUNNER = path.join(WORK, 'runner');

/** This process's environment without what points a child elsewhere. */
function childEnv() {
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^npm_/i.test(name) && !/^npm_config_(cache|registry)$/i.test(name)) {
      continue;
    }
    if (['INIT_CWD', 'CW_PROJECT_ROOT'].includes(name)) continue;
    env[name] = value;
  }
  return {
    ...env,
    GIT_AUTHOR_NAME: 'Author',
    GIT_AUTHOR_EMAIL: 'author@example.invalid',
    GIT_COMMITTER_NAME: 'Author',
    GIT_COMMITTER_EMAIL: 'author@example.invalid',
  };
}

function quoted(arg) {
  return /^[\w@%+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

function run(command, args, { cwd = COURSE, timeout = 1200000 } = {}) {
  const viaShell = WINDOWS && /\.cmd$/i.test(command);
  const result = cp.spawnSync(
    viaShell ? [command, ...args].map(quoted).join(' ') : command,
    viaShell ? [] : args,
    {
      cwd,
      env: childEnv(),
      shell: viaShell,
      encoding: 'utf8',
      input: '',
      timeout,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    output: `${result.stdout || ''}${result.stderr || ''}`,
  };
}

const NPM = WINDOWS ? 'npm.cmd' : 'npm';
const npm = (args, options) => run(NPM, args, options);
const git = (args, options) =>
  must(run('git', args, options), `git ${args[0]}`);
const courseBin = () =>
  path.join(COURSE, 'node_modules', '.bin', WINDOWS ? 'course.cmd' : 'course');

let passes = 0;
let failures = 0;

class Failure extends Error {}

function must(result, what) {
  if (result.status !== 0) {
    const tail = result.output
      .trimEnd()
      .split('\n')
      .slice(-25)
      .join('\n      ');
    throw new Failure(`${what} exited ${result.status}\n      ${tail}`);
  }
  return result;
}

function expect(condition, message) {
  if (!condition) throw new Failure(message);
}

function step(name, fn) {
  const started = Date.now();
  try {
    const note = fn();
    passes += 1;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`ok   ${name} (${seconds}s)${note ? `: ${note}` : ''}`);
    return true;
  } catch (err) {
    failures += 1;
    console.log(`FAIL ${name}`);
    console.log(`     ${err instanceof Failure ? err.message : err.stack}`);
    return false;
  }
}

const at = (key) => path.join(COURSE, ...key.split('/'));
const exists = (key) => fs.existsSync(at(key));

function hasTag() {
  return (
    run('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${TAG}`], {
      cwd: REPO,
    }).status === 0
  );
}

/**
 * What an author did in the course: a renamed module, a module of their own
 * with a component that imports `clsx`, a command added to the 1.x CLI, a
 * skill and a script of their own.
 */
function workInTheCourse() {
  fs.renameSync(at('course/01-getting-started'), at('course/01-first-steps'));
  const category = at('course/01-first-steps/_category_.json');
  const data = JSON.parse(fs.readFileSync(category, 'utf8'));
  data.label = 'First Steps';
  fs.writeFileSync(category, `${JSON.stringify(data, null, 2)}\n`);
  const index = at('course/index.md');
  fs.writeFileSync(
    index,
    fs
      .readFileSync(index, 'utf8')
      .replaceAll('01-getting-started/', '01-first-steps/'),
  );

  const write = (key, text) => {
    fs.mkdirSync(path.dirname(at(key)), { recursive: true });
    fs.writeFileSync(at(key), text);
  };
  write(
    'course/02-my-module/_category_.json',
    '{\n  "label": "My Module"\n}\n',
  );
  write(
    'course/02-my-module/01-own-page.md',
    [
      '---',
      'title: Own Page',
      '---',
      '',
      "import Note from '@site/src/components/Note';",
      '',
      '<Note warn>A component of my own.</Note>',
      '',
    ].join('\n'),
  );
  write(
    'src/components/Note.js',
    [
      "import React from 'react';",
      "import clsx from 'clsx';",
      '',
      'export default function Note({ children, warn }) {',
      "  return <div className={clsx('own-note', warn && 'own-note--warn')}>{children}</div>;",
      '}',
      '',
    ].join('\n'),
  );
  write(
    '.agents/skills/my-notes/SKILL.md',
    '---\nname: my-notes\ndescription: My own skill.\n---\n\n# My Notes\n',
  );
  const cli = at('cli/index.js');
  fs.writeFileSync(
    cli,
    fs
      .readFileSync(cli, 'utf8')
      .replace(
        "program\n  .command('reset-sync-state')",
        "program\n  .command('hello')\n  .action(() => console.log('hello'));\n\nprogram\n  .command('reset-sync-state')",
      ),
  );
  const pkgFile = at('package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  pkg.scripts.slides = 'echo slides';
  fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
}

function main() {
  if (!hasTag()) {
    if (process.env.CI) {
      console.error(
        `FAIL migrate a 1.10.0 course: the tag ${TAG} is not in this clone, and CI is set: fetch the tag first`,
      );
      failures += 1;
      return;
    }
    console.log(
      `skip migrate a 1.10.0 course: the tag ${TAG} is not in this clone`,
    );
    return;
  }
  const started = Date.now();
  let tarball = GIVEN_TARBALL;

  const ready = step('a 1.10.0 course somebody worked in', () => {
    const archive = path.join(WORK, 'v1.10.0.tar');
    must(
      run('git', ['archive', '--format=tar', '-o', archive, TAG], {
        cwd: REPO,
      }),
      'git archive',
    );
    fs.mkdirSync(COURSE, { recursive: true });
    must(run('tar', ['-xf', archive, '-C', COURSE], { cwd: WORK }), 'tar');
    gitInit(COURSE);
    git(['config', 'core.autocrlf', 'false']);
    git(['add', '--all']);
    git(['commit', '--quiet', '-m', 'Course on 1.10.0']);
    workInTheCourse();
    git(['add', '--all']);
    git(['commit', '--quiet', '-m', 'Work on the course']);
    if (!tarball) {
      const packed = must(
        npm(
          ['pack', '--ignore-scripts', '--json', '--pack-destination', WORK],
          { cwd: REPO },
        ),
        'npm pack',
      );
      tarball = path.join(WORK, JSON.parse(packed.stdout)[0].filename);
    }
    fs.mkdirSync(RUNNER, { recursive: true });
    fs.writeFileSync(
      path.join(RUNNER, 'package.json'),
      '{ "name": "runner", "private": true }\n',
    );
    must(
      npm(['install', '--no-audit', '--no-fund', tarball], { cwd: RUNNER }),
      'npm install (runner)',
    );
  });
  if (!ready) return finish(started);

  const migrate = (args) =>
    run(process.execPath, [
      path.join(RUNNER, 'node_modules', 'coursewright', 'cli', 'index.js'),
      'migrate',
      ...args,
    ]);

  step('the dry run lists the plan and writes nothing', () => {
    const dry = must(migrate([]), 'migrate');
    expect(
      /Remove the 1\.x tooling \(3\d\d files\)/.test(dry.stdout),
      'no removal of ~340 files listed',
    );
    expect(
      /cli\/index\.js: you edited it/.test(dry.stderr),
      'the edited cli/index.js is not listed',
    );
    expect(/migrate --apply/.test(dry.stderr), 'no apply line');
    expect(
      git(['status', '--porcelain']).stdout === '',
      'the dry run changed the tree',
    );
  });

  step('--apply migrates it', () => {
    must(migrate(['--apply']), 'migrate --apply');
    for (const key of [
      'cli',
      'lib',
      'docs',
      'test',
      'update-from-upstream.sh',
      'docusaurus.config.js',
    ]) {
      expect(!exists(key), `${key} is still there`);
    }
    for (const key of [
      'course/01-first-steps',
      'course/02-my-module/01-own-page.md',
      'src/components/Note.js',
      '.agents/skills/my-notes/SKILL.md',
      '.coursewright-managed.json',
      '.agents/skills/.coursewright-skills.json',
      '.github/dependabot.yml',
    ]) {
      expect(exists(key), `${key} is missing`);
    }
    const pkg = JSON.parse(fs.readFileSync(at('package.json'), 'utf8'));
    expect(pkg.scripts.slides === 'echo slides', 'the own script is gone');
    expect(pkg.dependencies.clsx, 'clsx was dropped though Note.js imports it');
    expect(pkg.dependencies.coursewright, 'no coursewright dependency');
    expect(
      !pkg.dependencies['@docusaurus/core'],
      'the tooling dependencies stayed',
    );
    expect(!exists('.git/coursewright-migrate.json'), 'the resume note stayed');
    expect(migrate([]).status === 1, 'a second run did not refuse');
  });

  step('it installs, checks, builds and is current', () => {
    // The tarball stands in for the registry version the course names.
    const pkgFile = at('package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
    pkg.dependencies.coursewright = `file:${tarball}`;
    fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
    must(npm(['install', '--no-audit', '--no-fund']), 'npm install');
    const check = must(run(courseBin(), ['check']), 'course check');
    expect(
      /are current/.test(check.stdout),
      'check does not say the managed files are current',
    );
    must(run(courseBin(), ['build']), 'course build');
    for (const page of [
      'index.html',
      'first-steps/how-this-works/index.html',
      'my-module/own-page/index.html',
    ]) {
      expect(
        fs.existsSync(path.join(COURSE, 'build', ...page.split('/'))),
        `build/${page} is missing`,
      );
    }
    const dry = must(
      run(courseBin(), ['upgrade', '--dry-run']),
      'upgrade --dry-run',
    );
    expect(
      !/^\s+would /m.test(dry.stdout) && !/(Kept|Left) /.test(dry.stderr),
      `upgrade --dry-run would change something:\n${dry.output}`,
    );
  });

  finish(started);
}

function finish(started) {
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(
    `\ntest:migrate: ${passes} passed, ${failures} failed, in ${seconds}s`,
  );
}

try {
  main();
} catch (err) {
  failures += 1;
  console.error(err.stack || err);
} finally {
  if (!KEEP) fs.rmSync(WORK, { recursive: true, force: true });
  process.exitCode = failures > 0 ? 1 : 0;
}
