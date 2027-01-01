const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  downloadAndUnzipVSCode,
  resolveCliPathFromVSCodeExecutablePath,
} = require('@vscode/test-electron');
const { killTree } = require('../../helpers/process-tree');

/**
 * Boots a real VS Code and runs `smoke.js` inside its extension host.
 *
 * `npm run test:vscode`, and deliberately not `npm test`: the first run
 * downloads about 130MB of VS Code, which is not something a routine test run
 * should do to someone.
 *
 * The shape, which is not the shape the `@vscode/test-electron` README shows:
 *
 * - **The extension is installed from its `.vsix`**, into a throwaway
 *   extensions directory, rather than loaded from `vscode/`. That
 *   is the difference between testing the repository folder and testing the
 *   artifact, and it is the check `docs/roadmap.md` names as the precondition
 *   for bundling dotenv: a dependency that resolves against the repository's
 *   own `node_modules` during `node --test` has nothing to resolve against
 *   once installed, and only a packaged run can see that coming.
 * - **`harness/` is loaded as the development extension.** VS Code runs
 *   `--extensionTestsPath` only in extension development mode, and passing the
 *   real extension there would load it as a development extension instead of
 *   an installed one. So the development extension is an empty manifest that
 *   contributes nothing, and the extension under test stays installed.
 * - **The environment is scrubbed before the host is spawned.** Every VS Code
 *   process sets `ELECTRON_RUN_AS_NODE=1` and a wall of `VSCODE_*` variables
 *   in its children, so running this from VS Code's own integrated terminal —
 *   where an extension author runs everything — starts the downloaded Electron
 *   as a Node interpreter and it dies on `bad option: --extensionTestsPath`.
 *   `runTests()` from `@vscode/test-electron` does not scrub them.
 * - **Everything it makes goes into one folder of its own**, made under the
 *   system temp directory for this run and removed when it ends, the `.vsix`
 *   included. Two runs at once would otherwise install from, open and delete
 *   each other's.
 * - **It runs four times, against folders built in that one.** First
 *   the 1.x layout, where the CLI sits beside `course/` in `cli/index.js`:
 *   copies of `cli/`, `lib/`, `src/` and `package.json` with
 *   `starter/course/` and `starter/course.config.yml` beside them, which is
 *   what a course made from the 1.x template looks like and what this
 *   checkout was until the course moved to `starter/`. Then a thin project: a
 *   `course.config.yml`, a two-module `course/`, and the engine installed
 *   under `node_modules/coursewright` (copies of `cli/`, `lib/`, `src/` and
 *   `package.json`, with this checkout's `node_modules` linked in), which is
 *   the layout a project that depends on the engine has. `smoke.js` reads
 *   `CW_SMOKE_LAYOUT` to know which one it is in. A copy rather than a link
 *   of the engine's own folders, because Node follows links to their real
 *   path, and a CLI whose real path is this checkout would find a course
 *   here and could pass for serving the thin project without doing it. Then
 *   the thin project once more, as a workspace VS Code does not trust, and
 *   last a folder that holds no course, where the extension stays asleep.
 * - **The run is bounded.** A wedged extension host is a CI job that never
 *   finishes rather than one that fails, and neither `runTests()` nor Electron
 *   has a timeout of its own. This spawns the host itself so it can kill the
 *   process tree when the bound is reached. Packaging, the install and each of
 *   the four host runs are stages with the whole bound each, and the message
 *   names the one that ran out of it.
 *
 * Environment:
 * - `CW_VSCODE_VERSION` — which VS Code to run. Defaults to the floor in the
 *   extension's `engines.vscode`, so CI is reproducible and the floor is a
 *   claim the test actually makes. `stable` is worth a run now and then.
 * - `CW_VSCODE_TIMEOUT_MS` — the bound on each stage. The download of VS Code
 *   is none of them, and is not bounded.
 */

const ROOT = path.join(__dirname, '..', '..', '..');

/**
 * The downloaded VS Code. Inside the repository, gitignored, and the one thing
 * here worth caching in CI.
 */
const CACHE_DIR = path.join(ROOT, '.vscode-test');

/**
 * This run's own folder, which holds everything below. `removeRunDir` takes it
 * away again. A short name, for the reason `USER_DATA_DIR` gives.
 */
const RUN_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-smoke-'));

/** The extension as this run packages it. */
const VSIX = path.join(RUN_DIR, 'coursewright.vsix');

/**
 * The window state of the run, thrown away with it.
 *
 * Outside the repository because throwaway state does not belong in somebody's
 * checkout, and because it leaves `.vscode-test/` holding nothing but the
 * downloaded editor, which is the only part of this worth caching in CI.
 *
 * The short name is a precaution, not a fix for anything reproduced. VS Code
 * opens a Unix domain socket in here and warns when the path passes the
 * 103-character limit on one — but it survives that: a 210-character path
 * under this checkout warned and still ran every case green on macOS 1.93.
 * What did fail, twice, was a deep directory under the system temp root, which
 * warned and then died on `ENOENT … unlink <dir>/1.93-main.sock` at 162
 * characters. Length alone is not the rule, and this does not claim to know
 * what is; it keeps the path short and stays out of the way.
 */
const USER_DATA_DIR = path.join(RUN_DIR, 'user');

/**
 * Where the `.vsix` is installed, and the path whose location is an assertion
 * rather than a convenience: it must not be under the repository.
 *
 * Node resolves a `require` by walking up from the requiring file, so an
 * extension installed anywhere inside this checkout — `.vscode-test/extensions`
 * being the obvious place — reaches the repository's own `node_modules` a few
 * levels up. A dependency missing from the package then resolves anyway, and
 * the packaging failure this whole file exists to make visible stays invisible
 * (`docs/roadmap.md`, "Bundling dotenv Into the Extension"). Measured, not
 * assumed: with the extensions directory under `.vscode-test/`, an unbundled
 * `require('dotenv')` added to `helpers.js` activated cleanly and all cases
 * passed. Out here the same edit fails at activation, which is what an install
 * does.
 */
const EXTENSIONS_DIR = path.join(RUN_DIR, 'ext');

/**
 * The thin project the second run opens, and that run's own window state.
 * Outside the repository for the reasons `USER_DATA_DIR` gives, and with a
 * user-data directory of its own, so no view the first run opened is
 * remembered: the extension has to wake without one.
 */
const THIN_PROJECT_DIR = path.join(RUN_DIR, 'thin');

/** The 1.x-layout course the first run opens. */
const LEGACY_PROJECT_DIR = path.join(RUN_DIR, 'legacy');
const THIN_USER_DATA_DIR = path.join(RUN_DIR, 'user2');

/** The window state of the run that opens the thin project untrusted. */
const UNTRUSTED_USER_DATA_DIR = path.join(RUN_DIR, 'user4');

/** The folder without a course the last run opens, and its window state. */
const PLAIN_DIR = path.join(RUN_DIR, 'plain');
const PLAIN_USER_DATA_DIR = path.join(RUN_DIR, 'user3');

/** What of this checkout the thin project's engine is made of. */
const ENGINE_COPIES = ['cli', 'lib', 'schemas', 'src', 'package.json'];

/** The course the 1.x layout carries: the tutorial, from starter/. */
const LEGACY_COPIES = ['course', 'course.config.yml'];

/** The thin project's modules, two so its tree cannot pass for the tutorial's one. */
const THIN_MODULES = ['01-alpha', '02-beta'];

const HARNESS_DIR = path.join(__dirname, 'harness');
const SMOKE_PATH = path.join(__dirname, 'smoke.js');

const DEFAULT_VERSION = '1.93.0';
const DEFAULT_TIMEOUT_MS = 180000;

/** How long a killed host gets to go quietly before it is killed again. */
const GRACE_MS = 5000;

/**
 * The child's environment, minus what a VS Code process puts in its children.
 *
 * `ELECTRON_RUN_AS_NODE` is the one that matters: it turns the downloaded
 * Electron into a Node interpreter, which then reads VS Code's own command
 * line as Node options and exits. `VSCODE_*` is scrubbed alongside it because
 * those name the *running* editor — its IPC socket, its pid, its extension
 * host entry point — and none of them describes the window this is booting.
 */
function hostEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (
      key.startsWith('VSCODE_') ||
      key === 'ELECTRON_RUN_AS_NODE' ||
      key === 'ELECTRON_NO_ATTACH_CONSOLE'
    ) {
      delete env[key];
    }
  }
  return env;
}

/** The pid of the command that is running, for a run that is stopped. */
let running = null;

/**
 * Run a command to completion, or kill it and everything under it when
 * `timeoutMs` runs out. Resolves with the exit code; rejects only when the
 * command could not be started at all. `stage` is what the command is for, for
 * the message.
 */
function spawnBounded(stage, command, args, timeoutMs, extraEnv = {}) {
  // VS Code's Windows CLI is `bin/code.cmd`, and since CVE-2024-27980 Node
  // refuses to spawn a `.cmd` or `.bat` without a shell. Through a shell every
  // value carries its own quotes rather than being argued about: a Windows
  // path cannot contain a double quote, so wrapping in them is quoting nothing
  // can escape out of.
  const viaShell =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  const quoted = (value) => `"${value}"`;
  // Not the bare name of a script the shell finds on the PATH, though: in one
  // that `cmd` was given in quotes, `%~dp0` is the working directory, and
  // `npm.cmd` then looks for its own files in this repository.
  const named = (value) => (/[\\/\s]/.test(value) ? quoted(value) : value);

  return new Promise((resolve, reject) => {
    const child = cp.spawn(
      viaShell ? named(command) : command,
      viaShell ? args.map(quoted) : args,
      {
        env: { ...hostEnv(), ...extraEnv },
        stdio: ['ignore', 'inherit', 'inherit'],
        shell: viaShell,
        detached: process.platform !== 'win32',
        windowsHide: true,
      },
    );

    running = child.pid;
    let timedOut = false;
    let hardKill;
    const timer = setTimeout(() => {
      timedOut = true;
      process.stderr.write(
        `\ntest:vscode: no end to ${stage} after ${timeoutMs}ms, killing it\n`,
      );
      killTree(child.pid, 'SIGTERM');
      hardKill = setTimeout(() => {
        process.stderr.write('test:vscode: it ignored SIGTERM, SIGKILL\n');
        killTree(child.pid, 'SIGKILL');
      }, GRACE_MS);
      hardKill.unref?.();
    }, timeoutMs);

    child.on('error', (error) => {
      clearTimeout(timer);
      clearTimeout(hardKill);
      reject(error);
    });
    child.on('exit', (code, signal) => {
      running = null;
      clearTimeout(timer);
      clearTimeout(hardKill);
      resolve({ code, signal, timedOut });
    });
  });
}

/** Link this checkout's node_modules into `dir`, so copied code resolves. */
function linkNodeModules(dir) {
  // A junction on Windows, which needs no privilege there; ignored elsewhere.
  fs.symlinkSync(
    path.join(ROOT, 'node_modules'),
    path.join(dir, 'node_modules'),
    'junction',
  );
}

/**
 * Build the 1.x-layout course from scratch: the engine's own folders at the
 * root, the course beside them. Copies, not links, for the reason the thin
 * project's engine is a copy.
 */
function buildLegacyProject() {
  fs.mkdirSync(LEGACY_PROJECT_DIR, { recursive: true });
  for (const entry of ENGINE_COPIES) {
    fs.cpSync(path.join(ROOT, entry), path.join(LEGACY_PROJECT_DIR, entry), {
      recursive: true,
    });
  }
  for (const entry of LEGACY_COPIES) {
    fs.cpSync(
      path.join(ROOT, 'starter', entry),
      path.join(LEGACY_PROJECT_DIR, entry),
      { recursive: true },
    );
  }
  linkNodeModules(LEGACY_PROJECT_DIR);
}

/**
 * Build the thin project from scratch: the layout of a course that depends on
 * the engine instead of carrying it, as `docs/architecture.md#distribution`
 * describes it.
 */
function buildThinProject() {
  const engineDir = path.join(THIN_PROJECT_DIR, 'node_modules', 'coursewright');
  fs.mkdirSync(engineDir, { recursive: true });
  for (const entry of ENGINE_COPIES) {
    fs.cpSync(path.join(ROOT, entry), path.join(engineDir, entry), {
      recursive: true,
    });
  }
  linkNodeModules(engineDir);

  fs.writeFileSync(
    path.join(THIN_PROJECT_DIR, 'package.json'),
    `${JSON.stringify(
      {
        name: 'cw-smoke-thin',
        private: true,
        dependencies: { coursewright: 'file:../coursewright' },
      },
      null,
      2,
    )}\n`,
  );
  fs.writeFileSync(
    path.join(THIN_PROJECT_DIR, 'course.config.yml'),
    'title: Thin Smoke Course\nlanguage: en\n',
  );
  fs.mkdirSync(path.join(THIN_PROJECT_DIR, 'course'));
  // The home page, without which `validate` fails as the website build does.
  fs.writeFileSync(
    path.join(THIN_PROJECT_DIR, 'course', 'index.md'),
    '---\ntitle: Thin Smoke Course\n---\n\nText.\n',
  );
  for (const folder of THIN_MODULES) {
    const dir = path.join(THIN_PROJECT_DIR, 'course', folder);
    fs.mkdirSync(dir, { recursive: true });
    const name = folder.replace(/^\d+-/, '');
    fs.writeFileSync(
      path.join(dir, '_category_.json'),
      `${JSON.stringify({ label: `Module ${name}` })}\n`,
    );
    fs.writeFileSync(
      path.join(dir, `01-${name}-page.md`),
      `---\ntitle: Page ${name}\ncanvas_type: page\n---\n\nText.\n`,
    );
  }
}

/**
 * Settings a repository could bring along: a `node` of its own choosing, under
 * the present name and the old one. Neither run of the thin project may use it.
 */
function nameNodeInWorkspace() {
  const dir = path.join(THIN_PROJECT_DIR, '.vscode');
  fs.mkdirSync(dir);
  const planted = path.join(THIN_PROJECT_DIR, 'planted-node');
  fs.writeFileSync(
    path.join(dir, 'settings.json'),
    JSON.stringify({
      'coursewright.nodePath': planted,
      'courseManager.nodePath': planted,
    }),
  );
}

/** Keep the question whether to trust the folder from covering the window. */
function askNoTrust() {
  const dir = path.join(UNTRUSTED_USER_DATA_DIR, 'User');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'settings.json'),
    JSON.stringify({ 'security.workspace.trust.startupPrompt': 'never' }),
  );
}

/**
 * Build a folder that is somebody's project and no course. It has a CLI of its
 * own where a course made from the 1.x template has one, which makes it no
 * course either.
 */
function buildPlainFolder() {
  fs.mkdirSync(path.join(PLAIN_DIR, 'cli'), { recursive: true });
  fs.writeFileSync(path.join(PLAIN_DIR, 'cli', 'index.js'), '');
  fs.writeFileSync(path.join(PLAIN_DIR, 'package.json'), '{"name": "plain"}\n');
}

/**
 * Remove this run's folder, however the run ended. `rmSync` removes the links
 * to this checkout's `node_modules`, not what they lead to. An editor that is
 * still closing can hold a file on Windows, hence the retries, and a folder
 * that stays behind fails no test.
 */
function removeRunDir() {
  try {
    fs.rmSync(RUN_DIR, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 200,
    });
  } catch (error) {
    process.stderr.write(
      `test:vscode: could not remove ${RUN_DIR} (${error.message})\n`,
    );
  }
}

/** Say what went wrong, in one line, and stop. */
function fail(message) {
  process.stderr.write(`test:vscode: ${message}\n`);
  process.exit(1);
}

/** Stop when a stage ran out of time or failed; `advice` is for the first. */
function requirePassed(stage, { code, signal, timedOut }, timeoutMs, advice) {
  if (timedOut) {
    fail(
      `${stage} did not finish within ${timeoutMs}ms and was killed. ${advice}`,
    );
  }
  if (code !== 0) fail(`${stage} exited ${code ?? signal}`);
}

const MORE_TIME = 'Set CW_VSCODE_TIMEOUT_MS to give each stage longer.';

/** The extension host's command line, for one folder and its window state. */
function hostArgs(folder, userDataDir, trusted) {
  return [
    folder,
    // The first two are what `@vscode/test-electron` passes on every
    // platform: Electron's sandbox needs privileges a CI container does not
    // hand out, and without them the host never starts there.
    '--no-sandbox',
    '--disable-gpu-sandbox',
    '--disable-updates',
    '--skip-welcome',
    '--skip-release-notes',
    // A new folder opens in Restricted Mode, where the extension starts no
    // process. That is what one of the runs is for, and the others are not.
    ...(trusted ? ['--disable-workspace-trust'] : []),
    // Without it the editor starts a `chrome_crashpad_handler`, which Electron
    // puts in a session of its own: no kill of the host's process group or
    // tree reaches it, and now and then one outlived the host for good. There
    // is no crash of this window anyone would send in.
    '--disable-crash-reporter',
    // What makes the sidebar draw on a Windows runner. Chromium decides
    // there whether a window is covered by other windows and stops painting
    // the ones that are; a session with no desktop to draw on can look that
    // way from the inside, and a window that never paints never lays out the
    // sidebar. Linux is unaffected because xvfb gives it a real if virtual
    // display.
    //
    // Measured rather than assumed, and it took two runs to ask the question
    // cleanly. Without this line the sidebar case waited its full twenty
    // seconds and saw nothing; the run that would have confirmed the fix
    // failed earlier still, on a require-cache problem that had nothing to
    // do with painting. With both settled, that case reports `ok` in about
    // fifty milliseconds on Windows and skips nothing.
    ...(process.platform === 'win32'
      ? ['--disable-features=CalculateNativeWinOcclusion']
      : []),
    `--extensionDevelopmentPath=${HARNESS_DIR}`,
    `--extensionTestsPath=${SMOKE_PATH}`,
    `--extensions-dir=${EXTENSIONS_DIR}`,
    `--user-data-dir=${userDataDir}`,
  ];
}

async function main() {
  const version = process.env.CW_VSCODE_VERSION || DEFAULT_VERSION;
  const timeoutMs =
    Number(process.env.CW_VSCODE_TIMEOUT_MS) || DEFAULT_TIMEOUT_MS;

  const executable = await downloadAndUnzipVSCode({
    version,
    cachePath: CACHE_DIR,
  });
  const cli = resolveCliPathFromVSCodeExecutablePath(executable);

  // The script `vscode:install` packages with, so this is the artifact an
  // author installs. The last `-o` is the one that counts, and it is what
  // keeps two runs from writing one file.
  const packaging = 'packaging the extension';
  const packaged = await spawnBounded(
    packaging,
    process.platform === 'win32' ? 'npm.cmd' : 'npm',
    ['--prefix', ROOT, 'run', 'vscode:package', '--', '-o', VSIX],
    timeoutMs,
  );
  requirePassed(packaging, packaged, timeoutMs, MORE_TIME);

  // Both directories are new. A stale install would let a command that no
  // longer exists answer for itself, and a stale user-data directory remembers
  // which views were open, which decides whether the extension is already awake
  // when the first case asserts that it is not.
  const installing = `installing ${path.basename(VSIX)}`;
  const install = await spawnBounded(
    installing,
    cli,
    [
      '--install-extension',
      VSIX,
      '--extensions-dir',
      EXTENSIONS_DIR,
      '--user-data-dir',
      USER_DATA_DIR,
    ],
    timeoutMs,
  );
  requirePassed(installing, install, timeoutMs, MORE_TIME);

  const runs = [
    {
      layout: 'legacy',
      folder: LEGACY_PROJECT_DIR,
      userDataDir: USER_DATA_DIR,
      build: buildLegacyProject,
    },
    {
      layout: 'thin',
      folder: THIN_PROJECT_DIR,
      userDataDir: THIN_USER_DATA_DIR,
      build: () => {
        buildThinProject();
        nameNodeInWorkspace();
      },
    },
    {
      layout: 'untrusted',
      folder: THIN_PROJECT_DIR,
      userDataDir: UNTRUSTED_USER_DATA_DIR,
      build: askNoTrust,
    },
    {
      layout: 'plain',
      folder: PLAIN_DIR,
      userDataDir: PLAIN_USER_DATA_DIR,
      build: buildPlainFolder,
    },
  ];
  for (const run of runs) {
    run.build();
    process.stdout.write(`\n# layout: ${run.layout} (${run.folder})\n`);
    const hosting = `the extension host (${run.layout} layout)`;
    const host = await spawnBounded(
      hosting,
      executable,
      hostArgs(run.folder, run.userDataDir, run.layout !== 'untrusted'),
      timeoutMs,
      { CW_SMOKE_LAYOUT: run.layout },
    );
    requirePassed(
      hosting,
      host,
      timeoutMs,
      'It hung; the last case it reported is where.',
    );
  }
  process.stdout.write(`\ntest:vscode: passed against VS Code ${version}\n`);
}

process.on('exit', () => {
  if (running) killTree(running, 'SIGKILL');
  removeRunDir();
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => process.exit(1));
}
main().catch((error) => fail(error && error.stack ? error.stack : error));
