const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  PACKAGED_CONFIG,
  docusaurusArgs,
  docusaurusBin,
} = require('../../cli/site');

const REPO = path.resolve(__dirname, '../..');
const CLI = path.join(REPO, 'cli', 'index.js');

describe('the Docusaurus binary', () => {
  it('is resolved from the package and exists', () => {
    const bin = docusaurusBin();
    assert.ok(fs.existsSync(bin), bin);
    // Compared with what Node resolves from the package, not with a path
    // under its node_modules: a hoisted or linked install keeps the copy
    // elsewhere, and it is still the package's own.
    const own = require.resolve('@docusaurus/core/package.json', {
      paths: [REPO],
    });
    assert.equal(
      fs.realpathSync(bin),
      fs.realpathSync(path.join(path.dirname(own), 'bin', 'docusaurus.mjs')),
    );
  });

  it('has a packaged config to fall back on', () => {
    assert.ok(fs.existsSync(PACKAGED_CONFIG), PACKAGED_CONFIG);
  });
});

describe('docusaurusArgs', () => {
  let thin;
  before(() => {
    thin = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-args-'));
    fs.writeFileSync(path.join(thin, 'course.config.yml'), '');
  });
  after(() => fs.rmSync(thin, { recursive: true, force: true }));

  it("uses the project's own docusaurus.config.js when it has one", () => {
    // The 1.x layout has one, and so may a course that writes its own.
    const own = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-own-'));
    try {
      fs.writeFileSync(path.join(own, 'docusaurus.config.js'), '');
      assert.deepEqual(docusaurusArgs('build', [], own).slice(1), [
        'build',
        own,
      ]);
    } finally {
      fs.rmSync(own, { recursive: true, force: true });
    }
  });

  it('counts every config name Docusaurus itself looks for', () => {
    // A project that wrote docusaurus.config.ts has a config of its own, and
    // a --config from here would silently overrule it.
    for (const name of ['docusaurus.config.ts', 'docusaurus.config.mjs']) {
      const own = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-own-'));
      try {
        fs.writeFileSync(path.join(own, name), '');
        assert.deepEqual(docusaurusArgs('build', [], own).slice(1), [
          'build',
          own,
        ]);
      } finally {
        fs.rmSync(own, { recursive: true, force: true });
      }
    }
  });

  it('hands a project without one the packaged config', () => {
    const args = docusaurusArgs('start', [], thin);
    assert.deepEqual(args.slice(1), [
      'start',
      thin,
      '--config',
      PACKAGED_CONFIG,
    ]);
  });

  it('hands docusaurus serve the packaged config too', () => {
    const args = docusaurusArgs('serve', [], thin);
    assert.deepEqual(args.slice(1), [
      'serve',
      thin,
      '--config',
      PACKAGED_CONFIG,
    ]);
  });

  it('hands docusaurus clear no config, an option it refuses', () => {
    assert.deepEqual(docusaurusArgs('clear', [], thin).slice(1), [
      'clear',
      thin,
    ]);
  });

  it('passes every extra argument through, in order, after its own', () => {
    const args = docusaurusArgs('start', ['--port', '3001', '--no-open'], thin);
    assert.deepEqual(args.slice(-3), ['--port', '3001', '--no-open']);
  });

  it('leaves a --config the author gave alone', () => {
    for (const extra of [['--config', 'site.js'], ['--config=site.js']]) {
      const args = docusaurusArgs('build', extra, thin);
      assert.equal(args.filter((a) => a.startsWith('--config')).length, 1);
      assert.ok(!args.includes(PACKAGED_CONFIG));
    }
  });
});

describe('npx coursewright build, preview and serve', () => {
  // In starter/, the course project this repository builds its demo site
  // from: the repository root is the package and no project.
  function course(...args) {
    return spawnSync(process.execPath, [CLI, ...args], {
      cwd: path.join(REPO, 'starter'),
      encoding: 'utf8',
      timeout: 60000,
    });
  }

  it('reaches docusaurus build with what follows --', () => {
    const run = course('build', '--', '--help');
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Usage: docusaurus build/);
  });

  it('passes an option it does not declare through to Docusaurus', () => {
    // `npm start -- --port <n>` from the VS Code extension arrives like this,
    // an option commander was told to let through. A --config that names no
    // file stops Docusaurus at once with a message of its own, which proves
    // the option got there.
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    const run = course('build', '--config', missing);
    assert.notEqual(run.status, 0);
    assert.match(run.stdout + run.stderr, /Config file at ".*" not found/);
  });

  it('leaves -h to docusaurus start, where it is the host', () => {
    // `npm start -- -h 0.0.0.0` set the host while the script ran Docusaurus
    // directly. Had commander kept -h as this command's help, the run would
    // print it and exit 0 instead of reaching Docusaurus and its config error.
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    const run = course('preview', '-h', '127.0.0.1', '--config', missing);
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stdout + run.stderr, /Config file at ".*" not found/);

    const help = course('preview', '--help');
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: coursewright preview/);
  });

  it('leaves -h to docusaurus serve as well', () => {
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    const run = course('serve', '-h', '127.0.0.1', '--config', missing);
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stdout + run.stderr, /Config file at ".*" not found/);

    const help = course('serve', '--help');
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: coursewright serve/);
  });
});

/**
 * What Docusaurus is started with, read from inside it: a config file that
 * reports its process and throws, so the run ends before any build starts.
 * The project is a thin one in a temp folder, apart from the package, so a
 * mix-up of the two shows.
 */
describe('the Docusaurus process', () => {
  let thin;
  let scratch;
  before(() => {
    thin = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-run-')),
    );
    scratch = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-probe-')),
    );
    fs.writeFileSync(path.join(thin, 'course.config.yml'), 'title: Thin\n');
    fs.mkdirSync(path.join(thin, 'course'));
    fs.writeFileSync(
      path.join(thin, '.env'),
      'CANVAS_API_TOKEN=from-dotenv\nCW_PROBE_BOTH=from-dotenv\n',
    );
    fs.writeFileSync(
      path.join(scratch, 'report.config.js'),
      `throw new Error('PROBE ' + JSON.stringify({
         cwd: process.cwd(),
         argv: process.argv.slice(1),
         token: process.env.CANVAS_API_TOKEN ?? null,
         both: process.env.CW_PROBE_BOTH ?? null,
         shell: process.env.CW_PROBE_SHELL ?? null,
       }) + ' END');\n`,
    );
    // In front of the CLI: `spawn` comes back only once the test has sent its
    // signal, so the signal finds the CLI with Docusaurus just started.
    fs.writeFileSync(
      path.join(scratch, 'late.js'),
      `const childProcess = require('child_process');
       const { spawn } = childProcess;
       childProcess.spawn = (...args) => {
         const child = spawn(...args);
         const clock = new Int32Array(new SharedArrayBuffer(4));
         while (!require('fs').existsSync(process.env.CW_TEST_LATE)) {
           Atomics.wait(clock, 0, 0, 20);
         }
         return child;
       };\n`,
    );
    fs.writeFileSync(
      path.join(scratch, 'hang.config.js'),
      `require('fs').writeFileSync(process.env.CW_PROBE_PID_FILE, String(process.pid));
       setInterval(() => {}, 1000);
       module.exports = new Promise(() => {});\n`,
    );
  });
  after(() => {
    fs.rmSync(thin, { recursive: true, force: true });
    fs.rmSync(scratch, { recursive: true, force: true });
  });

  function probeEnv(extra = {}) {
    const env = { ...process.env, CW_PROJECT_ROOT: thin, ...extra };
    delete env.CANVAS_API_TOKEN;
    return env;
  }

  it('runs in the project, on the project, from the package binary', () => {
    const run = spawnSync(
      process.execPath,
      [CLI, 'build', '--config', path.join(scratch, 'report.config.js')],
      { cwd: REPO, env: probeEnv(), encoding: 'utf8', timeout: 60000 },
    );
    assert.equal(run.status, 1, run.stdout);
    const seen = JSON.parse(/PROBE (\{.*\}) END/.exec(run.stderr)[1]);
    assert.equal(seen.cwd, thin);
    assert.equal(seen.argv[0], docusaurusBin());
    assert.deepEqual(seen.argv.slice(1, 3), ['build', thin]);
  });

  it("gets the shell's environment without what .env added", () => {
    // `docusaurus build` never read .env while npm ran it directly. A page is
    // MDX, so a token in the environment is one expression away from the
    // built site.
    const run = spawnSync(
      process.execPath,
      [CLI, 'build', '--config', path.join(scratch, 'report.config.js')],
      {
        cwd: REPO,
        env: probeEnv({ CW_PROBE_SHELL: 'set', CW_PROBE_BOTH: 'from-shell' }),
        encoding: 'utf8',
        timeout: 60000,
      },
    );
    const seen = JSON.parse(/PROBE (\{.*\}) END/.exec(run.stderr)[1]);
    assert.equal(seen.token, null, 'the .env token reached Docusaurus');
    assert.equal(seen.shell, 'set');
    // Set in both: the shell's value stands, as it did before.
    assert.equal(seen.both, 'from-shell');
  });

  it('gets no .env through npx coursewright check either', (t) => {
    // `check` runs each check as a child CLI. A child that inherited what
    // `check` loaded from .env would take it for the shell's own and pass it
    // on, so a `build` listed under checks.extra would leak the token after
    // all.
    const report = path.join(scratch, 'report.config.js');
    if (/\s/.test(report)) return t.skip('checks.extra splits on whitespace');
    const config = path.join(thin, 'course.config.yml');
    const before = fs.readFileSync(config, 'utf8');
    fs.writeFileSync(
      config,
      `title: Thin\nchecks:\n  extra:\n    - 'build --config ${report}'\n`,
    );
    try {
      const run = spawnSync(process.execPath, [CLI, 'check'], {
        cwd: REPO,
        env: probeEnv({ CW_PROBE_SHELL: 'set' }),
        encoding: 'utf8',
        timeout: 120000,
      });
      assert.equal(run.status, 1, run.stdout);
      const seen = JSON.parse(/PROBE (\{.*\}) END/.exec(run.stderr)[1]);
      assert.equal(seen.token, null, 'the .env token reached Docusaurus');
      assert.equal(seen.shell, 'set');
    } finally {
      fs.writeFileSync(config, before);
    }
  });

  for (const [when, late] of [
    ['', false],
    [' while it is starting Docusaurus', true],
  ]) {
    it(`is stopped by a SIGTERM sent to the CLI alone${when}`, async (t) => {
      if (process.platform === 'win32') return t.skip('no signals on Windows');
      await stoppedBySigterm(late);
    });
  }

  /**
   * npm, or a terminal that signals only its direct child, ends the CLI
   * without the terminal's Ctrl+C reaching Docusaurus. Unforwarded, that
   * leaves a dev server holding its port.
   *
   * With `late` the CLI gets no further than having started Docusaurus until
   * the signal is sent, as on a busy machine: a signal that found the CLI
   * there ended it, and Docusaurus ran on.
   */
  async function stoppedBySigterm(late) {
    const pidFile = path.join(scratch, 'docusaurus.pid');
    const sent = path.join(scratch, 'sent');
    for (const file of [pidFile, sent]) fs.rmSync(file, { force: true });
    const child = spawn(
      process.execPath,
      [
        ...(late ? ['--require', path.join(scratch, 'late.js')] : []),
        CLI,
        'build',
        '--config',
        path.join(scratch, 'hang.config.js'),
      ],
      {
        cwd: REPO,
        env: probeEnv({
          CW_PROBE_PID_FILE: pidFile,
          ...(late && { CW_TEST_LATE: sent }),
        }),
        stdio: 'ignore',
      },
    );
    const exited = new Promise((resolve) => child.on('exit', resolve));
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    const until = async (condition, ms) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (condition()) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return condition();
    };

    // The file is there before its content is: read between the two it is
    // empty, which is pid 0, and a signal to that goes to the group of this
    // very process, which is always alive. So wait for the number.
    const written = () => {
      try {
        const pid = Number(fs.readFileSync(pidFile, 'utf8'));
        return Number.isInteger(pid) && pid > 0 ? pid : null;
      } catch {
        return null;
      }
    };

    let docusaurusPid = null;
    try {
      assert.ok(
        await until(() => written() !== null, 30000),
        'Docusaurus never loaded the config',
      );
      docusaurusPid = written();
      assert.ok(alive(docusaurusPid));

      child.kill('SIGTERM');
      fs.writeFileSync(sent, '');
      await exited;
      assert.ok(
        await until(() => !alive(docusaurusPid), 10000),
        'Docusaurus outlived the CLI',
      );
    } finally {
      if (docusaurusPid && alive(docusaurusPid)) {
        process.kill(docusaurusPid, 'SIGKILL');
      }
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }
  }
});

describe('a theme that resolves to nothing', () => {
  let thin;
  before(() => {
    thin = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-theme-'));
    fs.writeFileSync(
      path.join(thin, 'course.config.yml'),
      'theme: no-such-theme\n',
    );
    fs.mkdirSync(path.join(thin, 'course'));
  });
  after(() => fs.rmSync(thin, { recursive: true, force: true }));

  const run = (args) =>
    spawnSync(process.execPath, [CLI, ...args], {
      cwd: thin,
      env: { ...process.env, CW_PROJECT_ROOT: thin },
      encoding: 'utf8',
      timeout: 60000,
    });

  for (const command of ['build', 'preview']) {
    it(`is refused by ${command} in one line, before Docusaurus starts`, () => {
      const result = run([command]);
      assert.equal(result.status, 1, result.stdout);
      assert.match(
        result.stderr,
        /^"no-such-theme" in course\.config\.yml is not a built-in theme\./,
      );
      // Docusaurus prints the same refusal below "could not load module" and
      // a stack trace; neither is here, so it never ran.
      assert.doesNotMatch(result.stdout + result.stderr, /could not load/);
      assert.doesNotMatch(result.stdout + result.stderr, /\n\s+at /);
    });
  }

  it('is left to a config the author gave', () => {
    const config = path.join(thin, 'own.config.js');
    fs.writeFileSync(config, "throw new Error('OWN CONFIG LOADED');\n");
    const result = run(['build', '--config', config]);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /OWN CONFIG LOADED/);
    assert.doesNotMatch(result.stderr, /is not a built-in theme/);
  });
});
