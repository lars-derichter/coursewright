const cp = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');

const publish = require('../../scripts/publish-starter');
const { gitInit } = require('../helpers/git-init');

/**
 * Packs this repository as the npm package, makes a course with
 * `npx coursewright new` from the tarball, and drives that course the way its
 * author does: through the binaries npm links, its own npm scripts, and
 * `require`.
 *
 * `npm run test:pack`, and deliberately not `npm test`: the install fetches
 * Docusaurus and React from the registry, so it needs the network and takes
 * minutes. Every other test runs the CLI from this checkout, where the whole
 * dev tree is installed and every file is in reach; this is the one that runs
 * what `npm publish` would ship, with nothing but the published files and
 * their declared dependencies, so a file the `files` whitelist leaves out, a
 * dependency only a hoisted copy satisfied, or a path that assumes the
 * package and the project are one folder fails here.
 *
 * The tarball is installed into a folder of its own first, which stands in for
 * the one `npx coursewright new` runs from, and `new` takes the engine of the
 * course from the same tarball through `CW_NEW_ENGINE`, since this version
 * need not be on the registry.
 *
 * Then it builds the starter the template repository will hold, with
 * scripts/publish-starter.js in tarball mode, and checks that tree: what it
 * holds and what it must not, that git would commit all of it, and that it is
 * file for file the course `new` made, which the steps before have driven.
 *
 * Last, `test/pack/migrate.js` migrates the tree of the tag `v1.10.0` with
 * the same tarball, when the tag is in this clone, and skips otherwise.
 *
 * Node built-ins only, and no shell script: it runs on the Windows CI leg as
 * well, where npm and the linked binaries are `.cmd` files that have to go
 * through the shell.
 *
 * Usage: `node test/pack/run.js [--nested] [--keep <dir>]`. `--nested`
 * makes the course with `--no-install` and installs it with
 * `--install-strategy=nested`, which gives the package a `node_modules/` of
 * its own and so finds a dependency it resolves only through hoisting. `--keep <dir>` works in that folder and leaves it there
 * to look at; without it everything goes to a temporary folder that is
 * removed afterwards, also when a step fails.
 */

const REPO = path.resolve(__dirname, '..', '..');
const WINDOWS = process.platform === 'win32';
const PACKAGE = JSON.parse(
  fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'),
);

const argv = process.argv.slice(2);
const NESTED = argv.includes('--nested');
const KEEP = argv.includes('--keep')
  ? path.resolve(argv[argv.indexOf('--keep') + 1])
  : null;

/** One test run's folders. */
const WORK = KEEP || fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pack-'));
const LAUNCHER = path.join(WORK, 'launcher');
const PROJECT = path.join(WORK, 'project');
const OUTSIDE = path.join(WORK, 'outside');
const ENGINE = path.join(PROJECT, 'node_modules', 'coursewright');

/**
 * The environment every command gets: this process's, without what would make
 * a child run somewhere other than where it is started. `npm run test:pack`
 * hands its script the `npm_*` variables of this repository's own run, which
 * would point a nested `npm install` at the repository's prefix, and
 * `CW_PROJECT_ROOT` would override the project the CLI finds. It also puts
 * this repository's `node_modules/.bin` on the PATH, where a binary the
 * starter forgot to depend on (Prettier, for one) would be found anyway.
 */
function childEnv(extra = {}) {
  const env = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (/^npm_/i.test(name) && !/^npm_config_(cache|registry)$/i.test(name)) {
      continue;
    }
    if (['INIT_CWD', 'CW_PROJECT_ROOT', 'CW_PACK_DUMMY'].includes(name)) {
      continue;
    }
    env[name] =
      name.toUpperCase() === 'PATH'
        ? value
            .split(path.delimiter)
            .filter((dir) => !isInRepo(dir))
            .join(path.delimiter)
        : value;
  }
  return { ...env, ...extra };
}

/** Whether a PATH entry is a folder of this repository. */
function isInRepo(dir) {
  const relative = path.relative(REPO, path.resolve(dir));
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** An argument for cmd.exe, quoted when it has to be. */
function quoted(arg) {
  return /^[\w@%+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;
}

/**
 * How to start `command`: as it is, except for a `.cmd` file on Windows, which
 * Node will not spawn directly and which has to go through the shell: npm,
 * npx and every binary npm links are one. Node itself and git are real
 * executables and never take that road, because cmd.exe cuts a command line
 * off at its first newline, and the script handed to `node -e` has several.
 */
function invocation(command, args) {
  if (!WINDOWS || !/\.(cmd|bat)$/i.test(command)) {
    return { file: command, args, shell: false };
  }
  return {
    file: [command, ...args].map(quoted).join(' '),
    args: [],
    shell: true,
  };
}

/** Run a command to completion. */
function run(command, args, { cwd = PROJECT, env, timeout = 600000 } = {}) {
  const how = invocation(command, args);
  const result = cp.spawnSync(how.file, how.args, {
    cwd,
    env: env || childEnv(),
    shell: how.shell,
    encoding: 'utf8',
    input: '',
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    error: result.error,
    output: `${result.stdout || ''}${result.stderr || ''}`,
  };
}

const npmCommand = WINDOWS ? 'npm.cmd' : 'npm';
const npm = (args, options) => run(npmCommand, args, options);

/** A binary npm linked into the project, by its absolute path. */
function binPath(name, folder = PROJECT) {
  return path.join(
    folder,
    'node_modules',
    '.bin',
    WINDOWS ? `${name}.cmd` : name,
  );
}
const bin = (name, args, options) => run(binPath(name), args, options);
const course = (args, options) => bin('course', args, options);

/** Whether a tool answers `--version`. */
function onPath(tool) {
  const result = cp.spawnSync(tool, ['--version'], {
    shell: WINDOWS,
    stdio: 'ignore',
  });
  return result.status === 0;
}

// --- Reporting ---------------------------------------------------------------

let failures = 0;
let passes = 0;
let skips = 0;

class Failure extends Error {}

/** Fail the current step, with the tail of a command's output for the log. */
function fail(message, result) {
  const tail = result
    ? `\n${(result.error ? `${result.error.message}\n` : '') + result.output}`
        .trimEnd()
        .split('\n')
        .slice(-25)
        .map((line) => `      ${line}`)
        .join('\n')
    : '';
  throw new Failure(`${message}${tail}`);
}

function expect(condition, message, result) {
  if (!condition) fail(message, result);
}

/** A command that has to exit 0. */
function succeeds(result, what) {
  expect(
    result.status === 0,
    `${what} exited ${result.status === null ? 'by timeout or signal' : result.status}`,
    result,
  );
  return result;
}

async function step(name, fn) {
  const started = Date.now();
  try {
    const note = await fn();
    passes += 1;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(`ok   ${name} (${seconds}s)${note ? `: ${note}` : ''}`);
  } catch (err) {
    failures += 1;
    console.log(`FAIL ${name}`);
    console.log(
      `     ${err instanceof Failure ? err.message : err.stack || err}`,
    );
  }
}

function skip(name, why) {
  skips += 1;
  console.log(`skip ${name}: ${why}`);
}

// --- Helpers -----------------------------------------------------------------

function write(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** A port nothing listens on right now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** The status code of a GET, or null when nothing answers. */
function get(url) {
  return new Promise((resolve) => {
    const request = http.get(url, (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', () => resolve(null));
    request.setTimeout(5000, () => request.destroy());
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The server `serves` has running right now, for a run that is interrupted. */
let serving = null;

/**
 * Stop a server and everything it started. npm runs the script in a shell
 * that runs Docusaurus, so the whole process tree has to go: on POSIX by
 * signalling the process group the child leads, on Windows through
 * `taskkill /T`.
 */
function stopServer(child, signal) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (WINDOWS) {
    cp.spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
      stdio: 'ignore',
    });
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // Already gone.
  }
}

/** Remove the work folder, unless the run was asked to keep it. */
function removeWork() {
  if (KEEP) return;
  try {
    fs.rmSync(WORK, { recursive: true, force: true });
  } catch (err) {
    console.error(`Could not remove ${WORK}: ${err.message}`);
  }
}

// Ctrl-C, or a CI job that is cancelled: the server is in a process group of
// its own, where the terminal's signal does not reach it, so it is stopped
// here, and the work folder goes as it does at the end of a run.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (serving) stopServer(serving, 'SIGKILL');
    removeWork();
    process.exit(signal === 'SIGINT' ? 130 : 143);
  });
}

/**
 * Start a long-running npm script, wait until the site answers 200, then stop
 * it and everything it started.
 */
async function serves(args, port, timeoutSeconds) {
  const how = invocation(npmCommand, args);
  const child = cp.spawn(how.file, how.args, {
    cwd: PROJECT,
    env: childEnv(),
    shell: how.shell,
    detached: !WINDOWS,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serving = child;
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const exited = new Promise((resolve) => child.on('exit', resolve));
  let status = null;
  const deadline = Date.now() + timeoutSeconds * 1000;
  try {
    while (Date.now() < deadline && child.exitCode === null) {
      status = await get(`http://localhost:${port}/`);
      if (status === 200) break;
      await sleep(1000);
    }
  } finally {
    stopServer(child, 'SIGTERM');
    // A server that sits out the request to stop is killed, so no run leaves
    // one behind on its port.
    if ((await Promise.race([exited, sleep(15000)])) === undefined) {
      stopServer(child, 'SIGKILL');
      await Promise.race([exited, sleep(5000)]);
    }
    serving = null;
  }
  expect(
    status === 200,
    `nothing answered 200 on port ${port} within ${timeoutSeconds}s`,
    { output, status: null },
  );
}

/** The folder names under `course/`. */
const modules = () =>
  fs.readdirSync(path.join(PROJECT, 'course')).filter((name) => {
    return fs.statSync(path.join(PROJECT, 'course', name)).isDirectory();
  });

/**
 * Whether `inner` is `outer` or inside it, links resolved. Through the native
 * realpath, which also spells a Windows 8.3 short name out (`RUNNER~1`, as
 * `os.tmpdir()` gives it on a CI runner), so two spellings of one folder
 * compare equal.
 */
function isWithin(outer, inner) {
  const relative = path.relative(
    fs.realpathSync.native(outer),
    fs.realpathSync.native(inner),
  );
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** Every file of a course as made, by path, and where a link leads. */
const contentsOf = (dir) =>
  new Map(
    publish
      .listTree(dir)
      .filter((file) => !file.startsWith('node_modules/'))
      .map((file) => {
        const full = path.join(dir, file);
        return [
          file,
          fs.lstatSync(full).isSymbolicLink()
            ? `-> ${fs.readlinkSync(full)}`
            : fs.readFileSync(full, 'latin1'),
        ];
      }),
  );

// --- The run -----------------------------------------------------------------

async function main() {
  const started = Date.now();
  fs.mkdirSync(OUTSIDE, { recursive: true });
  console.log(
    `test:pack: Coursewright ${PACKAGE.version}, ${NESTED ? 'nested' : 'default'} install, in ${WORK}`,
  );

  let tarball;
  await step('pack the package', () => {
    const result = succeeds(
      npm(['pack', '--ignore-scripts', '--json', '--pack-destination', WORK], {
        cwd: REPO,
      }),
      'npm pack',
    );
    const [info] = JSON.parse(result.stdout);
    tarball = info.filename;
    expect(fs.existsSync(path.join(WORK, tarball)), `${tarball} not written`);
    return `${tarball}, ${info.entryCount} files, ${Math.round(info.size / 1024)} kB`;
  });
  if (!tarball) return;

  const engine = path.join(WORK, tarball);
  await step('install the package where npx would', () => {
    write(path.join(LAUNCHER, 'package.json'), '{ "private": true }\n');
    succeeds(
      npm(['install', '--no-audit', '--no-fund', engine], {
        cwd: LAUNCHER,
        timeout: 1200000,
      }),
      'npm install',
    );
  });

  let made = null;
  await step(
    `coursewright new${NESTED ? ' --no-install, then a nested install' : ''}`,
    () => {
      const result = succeeds(
        run(
          binPath('coursewright', LAUNCHER),
          ['new', 'project', ...(NESTED ? ['--no-install'] : [])],
          {
            cwd: WORK,
            env: childEnv({ CW_NEW_ENGINE: engine }),
            timeout: 1200000,
          },
        ),
        'coursewright new',
      );
      expect(
        /\[new\] The course is in project\. Next:/.test(result.stdout),
        'new does not end with what comes next',
        result,
      );
      if (NESTED) {
        expect(!fs.existsSync(ENGINE), 'it installed all the same', result);
        succeeds(
          npm(
            [
              'install',
              '--no-save',
              '--no-audit',
              '--no-fund',
              '--install-strategy=nested',
              engine,
            ],
            { timeout: 1200000 },
          ),
          'npm install',
        );
      }
      expect(fs.existsSync(ENGINE), 'no engine installed', result);
      expect(
        fs.existsSync(path.join(PROJECT, '.git')),
        'no git repository',
        result,
      );
      made = contentsOf(PROJECT);
      const own = path.join(ENGINE, 'node_modules');
      return `${made.size} files; ${
        fs.existsSync(own)
          ? `the package has ${fs.readdirSync(own).length} entries in its own node_modules`
          : 'all dependencies hoisted'
      }`;
    },
  );
  if (!made) return;

  await step('the installed package is no project', () => {
    // Before the `files` whitelist the package shipped course.config.yml and
    // course/ at its root, and so passed for a project wherever it was
    // installed. What only the demo site shows stays behind as well.
    for (const name of [
      'course.config.yml',
      'course',
      'starter/course/index.md',
      'starter/course/_files',
    ]) {
      expect(
        !fs.existsSync(path.join(ENGINE, name)),
        `node_modules/coursewright/${name} exists`,
      );
    }
  });

  await step('--version through both binaries', () => {
    for (const name of ['course', 'coursewright']) {
      const result = succeeds(bin(name, ['--version']), `${name} --version`);
      expect(
        result.stdout.trim() === PACKAGE.version,
        `${name} --version printed ${result.stdout.trim()}`,
        result,
      );
    }
  });

  await step('npx --no-install finds the linked binary', () => {
    const npx = WINDOWS ? 'npx.cmd' : 'npx';
    const result = succeeds(
      run(npx, ['--no-install', 'course', '--version']),
      'npx --no-install coursewright --version',
    );
    expect(result.stdout.trim() === PACKAGE.version, 'wrong version', result);
  });

  await step('validate', () => {
    succeeds(course(['validate']), 'course validate');
  });

  await step('check', () => {
    succeeds(course(['check']), 'course check');
  });

  await step('the settings and the schema an editor reads them with', () => {
    const file = path.join(PROJECT, 'course.config.yml');
    const config = fs.readFileSync(file, 'utf8');
    const [, target] =
      /^# yaml-language-server: \$schema=(\S+)$/m.exec(config) || [];
    expect(target, 'the starter points no editor at a schema');
    const schema = JSON.parse(
      fs.readFileSync(path.join(PROJECT, target), 'utf8'),
    );
    expect(schema.properties?.title, `${target} describes no title`);
    fs.writeFileSync(file, `${config}\ntitel: Loops\n`);
    try {
      const wrong = course(['validate']);
      expect(wrong.status === 1, 'validate passed an unknown key', wrong);
      expect(
        /unknown key "titel"\. Did you mean "title"\?/.test(wrong.stdout),
        'validate does not name the unknown key',
        wrong,
      );
    } finally {
      fs.writeFileSync(file, config);
    }
  });

  await step('build', () => {
    succeeds(course(['build']), 'course build');
    expect(
      fs.existsSync(path.join(PROJECT, 'build', 'index.html')),
      'build/index.html is missing',
    );
  });

  await step('a .md page builds as GitHub Flavored Markdown, not MDX', () => {
    // Each line here stopped an MDX build, or ran as code in it: braces are
    // text, `<br>` a line break, a comment hidden, an autolink a link, and
    // `<String>` an HTML tag that hides the word, as on GitHub, which
    // validate warns about by file and line.
    const page = path.join(PROJECT, 'course', '98-pack-gfm', '01-gfm.md');
    write(
      page,
      [
        '---',
        'title: GFM Baseline',
        '---',
        '',
        'Braces as text: {1+1} and {alert(1)}.',
        '',
        'Line one<br>line two',
        '',
        '<!-- a comment the page leaves out -->',
        '',
        'Use a List<String> here.',
        '',
        'Autolink: <https://example.org/docs>',
        '',
      ].join('\n'),
    );
    try {
      const checked = succeeds(course(['validate']), 'course validate');
      expect(
        /98-pack-gfm\/01-gfm\.md:11: <String> reads as an HTML tag/.test(
          checked.stdout,
        ),
        'validate does not warn about <String> on line 11',
        checked,
      );
      const built = succeeds(
        course(['build', '--out-dir', 'build-gfm']),
        'course build',
      );
      const htmlFile = path.join(
        PROJECT,
        'build-gfm',
        'pack-gfm',
        'gfm',
        'index.html',
      );
      expect(fs.existsSync(htmlFile), 'the page was not built', built);
      const html = fs.readFileSync(htmlFile, 'utf8');
      const checks = [
        [
          html.includes('<p>Braces as text: {1+1} and {alert(1)}.</p>'),
          'braces are not text',
        ],
        [/Line one<br\s*\/?>line two/.test(html), '<br> is no line break'],
        [!html.includes('a comment the page leaves out'), 'the comment shows'],
        [
          /Use a List<string>/i.test(html) && !html.includes('&lt;String&gt;'),
          '<String> is not read as a tag',
        ],
        [
          html.includes('<a href="https://example.org/docs"'),
          'the autolink is no link',
        ],
      ];
      for (const [holds, message] of checks) expect(holds, message);
    } finally {
      fs.rmSync(path.dirname(page), { recursive: true, force: true });
      fs.rmSync(path.join(PROJECT, 'build-gfm'), {
        recursive: true,
        force: true,
      });
    }
  });

  await step(
    'a link out of course/ stops the build, naming file and line',
    () => {
      // Docusaurus bundled the file behind such a link into the public site.
      const secret = path.join(PROJECT, 'evaluations', 'pack-secret.txt');
      const page = path.join(PROJECT, 'course', '98-pack-out', '01-out.md');
      write(secret, 'exam solutions\n');
      write(
        page,
        '---\ntitle: Out\n---\n\n[key](../../evaluations/pack-secret.txt)\n',
      );
      try {
        const built = course(['build', '--out-dir', 'build-out']);
        expect(built.status !== 0, 'the build passed', built);
        expect(
          /course\/98-pack-out\/01-out\.md:5: \.\.\/\.\.\/evaluations\/pack-secret\.txt resolves outside course\//.test(
            built.output,
          ),
          'the build did not name the file, the line and the target',
          built,
        );
      } finally {
        fs.rmSync(path.dirname(page), { recursive: true, force: true });
        fs.rmSync(secret, { force: true });
        fs.rmSync(path.join(PROJECT, 'build-out'), {
          recursive: true,
          force: true,
        });
      }
    },
  );

  await step('an item marked published: false stays off the site', () => {
    // A draft to Docusaurus, which the production build leaves out; the page
    // that links to it keeps the words and loses the link, so the build
    // does not stop on a link to a page that is not there.
    const folder = path.join(PROJECT, 'course', '98-pack-hidden');
    write(
      path.join(folder, '01-task.md'),
      '---\ntitle: Pack Hidden Task\ncanvas_type: assignment\npublished: false\n---\n\nNext week.\n',
    );
    write(
      path.join(folder, '02-shown.md'),
      '---\ntitle: Shown\n---\n\nSee [the task](01-task.md) soon.\n',
    );
    try {
      const built = succeeds(
        course(['build', '--out-dir', 'build-hidden']),
        'course build',
      );
      const site = path.join(PROJECT, 'build-hidden');
      const shown = path.join(site, 'pack-hidden', 'shown', 'index.html');
      expect(fs.existsSync(shown), 'the published page is missing', built);
      expect(
        fs.readFileSync(shown, 'utf8').includes('See the task soon'),
        'the link to the hidden page was not turned into its words',
      );
      expect(
        !fs.existsSync(path.join(site, 'pack-hidden', 'task')),
        'the unpublished page was built',
      );
      const leaks = fs
        .readdirSync(site, { recursive: true })
        .filter((name) => /\.(html|js|json|xml)$/.test(name))
        .filter((name) =>
          fs
            .readFileSync(path.join(site, name), 'utf8')
            .includes('Pack Hidden Task'),
        );
      expect(leaks.length === 0, `the hidden title is in ${leaks.join(', ')}`);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
      fs.rmSync(path.join(PROJECT, 'build-hidden'), {
        recursive: true,
        force: true,
      });
    }
  });

  await step('paths --json names folders inside the package', () => {
    const result = succeeds(course(['paths', '--json']), 'course paths --json');
    const paths = JSON.parse(result.stdout);
    const keys = Object.keys(paths);
    expect(keys.length >= 6, `only ${keys.join(', ')}`, result);
    for (const [key, folder] of Object.entries(paths)) {
      expect(fs.existsSync(folder), `${key}: ${folder} does not exist`);
      expect(
        fs.statSync(folder).isDirectory() && fs.readdirSync(folder).length > 0,
        `${key}: ${folder} is not a folder with something in it`,
      );
      expect(
        isWithin(ENGINE, folder),
        `${key}: ${folder} is outside node_modules/coursewright`,
      );
    }
    return keys.join(', ');
  });

  await step('the course is current as it was made', () => {
    const checked = succeeds(course(['check']), 'course check');
    expect(
      /are current/.test(checked.stdout) && !/not current/.test(checked.stderr),
      'check does not find the managed files current',
      checked,
    );
    const dry = succeeds(course(['upgrade', '--dry-run']), 'upgrade --dry-run');
    expect(
      /already up to date/.test(dry.stdout) &&
        !/^\s+would /m.test(dry.stdout) &&
        !/(Kept|Left) /.test(dry.stderr),
      'upgrade --dry-run would change something',
      dry,
    );
  });

  await step('skills status, before an install', () => {
    // A course that has neither the skills nor the records: one that was not
    // made from the starter.
    for (const name of ['.agents', '.claude', '.coursewright-managed.json']) {
      fs.rmSync(path.join(PROJECT, name), { recursive: true, force: true });
    }
    const result = succeeds(course(['skills', 'status']), 'skills status');
    expect(/not installed/.test(result.stdout), 'no skill listed', result);
  });

  await step('skills install, then status', () => {
    const install = succeeds(course(['skills', 'install']), 'skills install');
    const skills = path.join(PROJECT, '.agents', 'skills');
    expect(
      fs.existsSync(path.join(skills, '.coursewright-skills.json')),
      'no manifest written',
      install,
    );
    expect(
      fs.existsSync(path.join(skills, 'proofread', 'SKILL.md')),
      'proofread/SKILL.md not installed',
      install,
    );
    // Windows without Developer Mode cannot make the link and says so.
    const link = path.join(PROJECT, '.claude', 'skills');
    expect(
      fs.existsSync(link) || /Could not create the link/.test(install.stderr),
      'neither a .claude/skills link nor a warning about it',
      install,
    );
    const status = succeeds(course(['skills', 'status']), 'skills status');
    expect(/up to date/.test(status.stdout), 'not up to date', status);
    expect(!/not installed/.test(status.stdout), 'still not installed', status);
    return fs.existsSync(link) ? 'linked for Claude Code' : 'link refused';
  });

  await step(
    'upgrade: check warns, a dry run writes nothing, then current',
    () => {
      const manifest = path.join(PROJECT, '.coursewright-managed.json');
      const before = succeeds(course(['check']), 'course check');
      expect(
        /npx coursewright upgrade/.test(before.stderr),
        'check does not name npx coursewright upgrade for a project with no record',
        before,
      );
      const dry = succeeds(
        course(['upgrade', '--dry-run']),
        'upgrade --dry-run',
      );
      expect(!fs.existsSync(manifest), 'the dry run wrote a record', dry);
      const ignoreBefore = fs.readFileSync(
        path.join(PROJECT, '.gitignore'),
        'utf8',
      );
      const run = succeeds(course(['upgrade']), 'course upgrade');
      expect(fs.existsSync(manifest), 'no record written', run);
      // The installed starter's .gitignore is a .npmignore (npm renames it), and
      // the block in it is the one the project has.
      expect(
        fs.readFileSync(path.join(PROJECT, '.gitignore'), 'utf8') ===
          ignoreBefore,
        'upgrade changed a .gitignore it should find current',
        run,
      );
      expect(
        /already up to date/.test(run.stdout) && !/Kept|Left/.test(run.stderr),
        'the files of the starter did not read as current',
        run,
      );
      const after = succeeds(course(['check']), 'course check');
      expect(!/not current/.test(after.stderr), 'check still warns', after);
    },
  );

  await step('a custom command through commands:', () => {
    const config = path.join(PROJECT, 'course.config.yml');
    const original = fs.readFileSync(config, 'utf8');
    write(
      path.join(PROJECT, 'scripts', 'pack-hello.js'),
      [
        'module.exports.register = (program, api) => {',
        "  program.command('pack-hello').action(() => {",
        "    const name = require('path').basename(api.projectRoot);",
        '    console.log(`pack-hello in ${name}: ${api.loadCourseConfig().title}`);',
        '  });',
        '};',
        '',
      ].join('\n'),
    );
    try {
      fs.writeFileSync(
        config,
        `${original.trimEnd()}\n\ncommands:\n  - scripts/pack-hello.js\n`,
      );
      const result = succeeds(course(['pack-hello']), 'course pack-hello');
      expect(
        /^pack-hello in project: /m.test(result.stdout),
        'the command did not run in the project',
        result,
      );
      const help = succeeds(course(['--help']), 'course --help');
      expect(/pack-hello/.test(help.stdout), 'not in --help', help);
    } finally {
      fs.writeFileSync(config, original);
      fs.rmSync(path.join(PROJECT, 'scripts'), {
        recursive: true,
        force: true,
      });
    }
  });

  await step("require('coursewright') and its docusaurus entry", () => {
    const script = [
      "const path = require('path');",
      "const api = require('coursewright');",
      "const site = require('coursewright/docusaurus');",
      "const { version } = require('coursewright/package.json');",
      "let deep = 'allowed';",
      "try { require('coursewright/lib/sync/plan'); } catch (err) { deep = err.code; }",
      "const modules = api.scanCourse(path.join(process.cwd(), 'course'));",
      'console.log(JSON.stringify({',
      '  api: Object.keys(api).sort(),',
      '  site: Object.keys(site),',
      '  version,',
      '  title: api.loadCourseConfig(process.cwd()).title,',
      '  module: Object.keys(modules[0]).sort(),',
      '  deep,',
      '}));',
    ].join('\n');
    const result = succeeds(run(process.execPath, ['-e', script]), 'node -e');
    const answer = JSON.parse(result.stdout);
    expect(
      answer.api.join() === 'createConfig,loadCourseConfig,scanCourse',
      `coursewright exports ${answer.api.join(', ')}`,
    );
    expect(answer.site.join() === 'createConfig', 'docusaurus entry');
    expect(answer.version === PACKAGE.version, `version: ${answer.version}`);
    expect(
      answer.module.join() === 'folderName,items,moduleName,position',
      `scanCourse gives a module ${answer.module.join(', ')}`,
    );
    expect(
      answer.deep === 'ERR_PACKAGE_PATH_NOT_EXPORTED',
      `deep: ${answer.deep}`,
    );
  });

  await step('build with a docusaurus.config.js of the project', () => {
    const config = path.join(PROJECT, 'docusaurus.config.js');
    write(
      config,
      [
        "const { createConfig } = require('coursewright/docusaurus');",
        '',
        'const config = createConfig(__dirname);',
        "config.tagline = 'Built from the project config';",
        'module.exports = config;',
        '',
      ].join('\n'),
    );
    try {
      succeeds(course(['build', '--out-dir', 'build-own']), 'course build');
      const generated = fs.readFileSync(
        path.join(PROJECT, '.docusaurus', 'docusaurus.config.mjs'),
        'utf8',
      );
      expect(
        generated.includes('Built from the project config'),
        'the generated site config is not the project one',
      );
    } finally {
      fs.rmSync(config, { force: true });
      fs.rmSync(path.join(PROJECT, 'build-own'), {
        recursive: true,
        force: true,
      });
    }
  });

  // A preload that reports, as the CLI exits, what `.env` put in its
  // environment: the CLI loads `.env` into its own process, so that is the
  // one place to see it from.
  const probe = path.join(WORK, 'env-probe.js');
  write(
    probe,
    "process.on('exit', () => process.stderr.write(`CW_PACK_DUMMY=${process.env.CW_PACK_DUMMY || ''}\\n`));\n",
  );
  const cliEntry = () =>
    path.join(
      ENGINE,
      JSON.parse(fs.readFileSync(path.join(ENGINE, 'package.json'), 'utf8')).bin
        .course,
    );

  await step('loads the project .env inside a project', () => {
    const envFile = path.join(PROJECT, '.env');
    write(envFile, 'CW_PACK_DUMMY=from-the-project\n');
    try {
      const result = succeeds(
        run(process.execPath, ['-r', probe, cliEntry(), 'paths']),
        'course paths',
      );
      expect(
        /CW_PACK_DUMMY=from-the-project/.test(result.stderr),
        'the project .env was not loaded',
        result,
      );
    } finally {
      fs.rmSync(envFile, { force: true });
    }
  });

  await step('refuses outside any project, and reads no .env there', () => {
    write(path.join(OUTSIDE, '.env'), 'CW_PACK_DUMMY=from-a-stray-file\n');
    const before = fs.readdirSync(OUTSIDE).sort().join();
    const outside = { cwd: OUTSIDE };
    const refused = course(['validate'], outside);
    expect(refused.status === 1, `validate exited ${refused.status}`, refused);
    expect(
      /course\.config\.yml/.test(refused.stderr),
      'the refusal does not name course.config.yml',
      refused,
    );
    succeeds(course(['--version'], outside), 'course --version');
    succeeds(course(['paths'], outside), 'course paths');
    const probed = succeeds(
      run(process.execPath, ['-r', probe, cliEntry(), 'paths'], outside),
      'course paths',
    );
    expect(
      /CW_PACK_DUMMY=\n/.test(probed.stderr.replace(/\r/g, '')),
      'a .env outside any project was loaded',
      probed,
    );
    expect(
      fs.readdirSync(OUTSIDE).sort().join() === before,
      'something was written outside the project',
    );
  });

  if (onPath('pandoc') && onPath('typst')) {
    const page = path.join('course', '01-getting-started');
    const first = fs
      .readdirSync(path.join(PROJECT, page))
      .find((name) => name.endsWith('.md') && !name.startsWith('_'));
    for (const [format, magic] of [
      ['pdf', '%PDF-'],
      ['docx', 'PK'],
    ]) {
      await step(`export -f ${format}`, () => {
        const out = path.join(WORK, `export.${format}`);
        succeeds(
          course(['export', '-f', format, '-o', out, path.join(page, first)]),
          `course export -f ${format}`,
        );
        const head = fs.readFileSync(out).subarray(0, magic.length).toString();
        expect(head === magic, `${out} starts with ${JSON.stringify(head)}`);
      });
    }
  } else {
    skip(
      'export -f pdf and -f docx',
      'pandoc and Typst are not both on the PATH',
    );
  }

  // The starter's five scripts, as far as they run unattended.
  for (const script of ['check', 'build']) {
    await step(`npm run ${script}`, () => {
      succeeds(npm(['run', script]), `npm run ${script}`);
    });
  }

  await step('prettier --check ., then npm run format', () => {
    succeeds(bin('prettier', ['--check', '.']), 'prettier --check .');
    succeeds(npm(['run', 'format']), 'npm run format');
  });

  await step('npm run serve', async () => {
    const port = await freePort();
    await serves(
      ['run', 'serve', '--', '--port', String(port), '--no-open'],
      port,
      90,
    );
  });

  await step('npm start', async () => {
    const port = await freePort();
    await serves(
      ['start', '--', '--port', String(port), '--no-open'],
      port,
      300,
    );
  });

  await step('course clear', () => {
    succeeds(course(['clear']), 'course clear');
    for (const name of ['build', '.docusaurus']) {
      expect(
        !fs.existsSync(path.join(PROJECT, name)),
        `${name}/ is still there`,
      );
    }
  });

  await step('course new-module, then delete-module', () => {
    const before = modules();
    succeeds(course(['new-module', '--name', 'Packtest']), 'course new-module');
    const added = modules().filter((name) => !before.includes(name));
    expect(added.length === 1, `modules added: ${added.join(', ') || 'none'}`);
    succeeds(
      course(['delete-module', '--module', added[0], '--yes']),
      'course delete-module',
    );
    expect(modules().join() === before.join(), 'the module is still there');
    return added[0];
  });

  await step('coursewright hooks install', () => {
    gitInit(PROJECT);
    succeeds(
      bin('coursewright', ['hooks', 'install']),
      'coursewright hooks install',
    );
    expect(
      fs.existsSync(path.join(PROJECT, '.git', 'hooks', 'pre-push')),
      'no .git/hooks/pre-push',
    );
  });

  // The starter as the template repository will hold it, built by the same
  // script the release runs, from a tarball because the version need not be
  // on the registry yet. scripts/publish-starter.js says what differs from
  // its release mode.
  const starter = path.join(WORK, 'starter');
  let built = false;
  await step('publish-starter --tarball builds the starter', () => {
    const result = succeeds(
      run(
        process.execPath,
        [
          path.join(REPO, 'scripts', 'publish-starter.js'),
          '--out',
          starter,
          '--tarball',
        ],
        { cwd: REPO, timeout: 1200000 },
      ),
      'publish-starter --tarball',
    );
    built = true;
    return result.stdout
      .trim()
      .split('\n')
      .pop()
      .replace(/^publish-starter: /, '');
  });

  if (built) {
    await step('the built starter is the course new makes', () => {
      // By design they differ in nothing: a release adds a package-lock.json,
      // which neither this mode nor an install with --no-save writes.
      const starterFiles = contentsOf(starter);
      const names = new Set([...made.keys(), ...starterFiles.keys()]);
      const different = [...names].filter(
        (name) => made.get(name) !== starterFiles.get(name),
      );
      expect(different.length === 0, `different: ${different.join(', ')}`);
      return `${names.size} files`;
    });

    await step(
      'the built starter holds what a course needs, and nothing denied',
      () => {
        const files = publish.listTree(starter);
        const denied = publish.deniedPaths(files);
        expect(denied.length === 0, `denied paths: ${denied.join(', ')}`);
        for (const file of [
          ...publish.REQUIRED,
          'README.md',
          'course.config.yml',
          '.github/workflows/course-checks.yml',
          '.agents/skills/proofread/SKILL.md',
        ]) {
          expect(files.includes(file), `${file} is missing`);
        }
        for (const file of publish.DEMO_ONLY) {
          expect(!files.includes(file), `${file} is still there`);
        }
        // Tarball mode leaves the lockfile out: it names this machine's path.
        expect(!files.includes('package-lock.json'), 'a lockfile was written');
        const manifest = JSON.parse(
          fs.readFileSync(path.join(starter, 'package.json'), 'utf8'),
        );
        expect(
          manifest.dependencies.coursewright === `^${PACKAGE.version}`,
          `coursewright at ${manifest.dependencies.coursewright}`,
        );
        for (const record of [
          '.coursewright-managed.json',
          '.agents/skills/.coursewright-skills.json',
        ]) {
          const { version } = JSON.parse(
            fs.readFileSync(path.join(starter, record), 'utf8'),
          );
          expect(version === PACKAGE.version, `${record} records ${version}`);
        }
        return `${files.length} files`;
      },
    );

    await step('git would commit every file of the built starter', () => {
      const git = (args) =>
        succeeds(run('git', args, { cwd: starter }), `git ${args[0]}`);
      gitInit(starter);
      git(['add', '--all']);
      const ignored = git(['status', '--porcelain', '--ignored'])
        .stdout.split('\n')
        .filter((line) => line.startsWith('!!'));
      expect(ignored.length === 0, `ignored: ${ignored.join(', ')}`);
      const tracked = git(['ls-files']).stdout.trim().split('\n').length;
      const files = publish.listTree(starter).length;
      expect(tracked === files, `git tracks ${tracked} of ${files} files`);
    });
  }

  // The migration of a real 1.10.0 course by the package just packed, once
  // per run rather than again for --nested. It needs the tag v1.10.0, and
  // says skip without it, except under CI, where it fails. See
  // test/pack/migrate.js.
  if (!NESTED) {
    await step('npx coursewright migrate on a 1.10.0 course', () => {
      const result = run(
        process.execPath,
        [
          path.join(__dirname, 'migrate.js'),
          '--tarball',
          path.join(WORK, tarball),
          ...(KEEP ? ['--keep', path.join(WORK, 'migrate')] : []),
        ],
        { cwd: REPO, timeout: 2400000 },
      );
      succeeds(result, 'test/pack/migrate.js');
      const skipped = /^skip /m.test(result.stdout);
      const summary = /^test:migrate: .*$/m.exec(result.stdout);
      return skipped
        ? 'skipped, no tag v1.10.0 in this clone'
        : summary && summary[0];
    });
  }

  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(
    `\ntest:pack: ${passes} passed, ${failures} failed, ${skips} skipped, in ${seconds}s`,
  );
}

main()
  .catch((err) => {
    failures += 1;
    console.error(err.stack || err);
  })
  .finally(() => {
    removeWork();
    process.exitCode = failures > 0 ? 1 : 0;
  });
