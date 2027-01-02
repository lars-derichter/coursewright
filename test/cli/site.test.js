const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  PACKAGED_CONFIG,
  docusaurusArgs,
  docusaurusBin,
  leaksLetThrough,
  takeAllowLeaks,
} = require('../../cli/site');
const { RefusalError } = require('../../lib/errors');
const { LAST_RESORT_MS, runFor, spawnFor } = require('../helpers/process-tree');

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

describe('what a build with --allow-leaks says', () => {
  const find = (whole) => (_, at) => ({
    file: `a${at}.js`,
    kind: 'page',
    item: `01-a/${at}-x.md`,
    whole,
  });

  it('lists what is there whole by itself, and never cuts that list', () => {
    const texts = leaksLetThrough([
      ...Array.from({ length: 12 }, find(true)),
      ...Array.from({ length: 30 }, find(false)),
    ]);
    assert.equal(texts.length, 2);
    const [whole, named] = texts;
    assert.match(whole, /^\[build\] Warning: every visitor can read /);
    assert.equal(whole.match(/ holds the contents of /g).length, 12);
    assert.doesNotMatch(whole, / names | more$/m);
    assert.match(named, /^\[build\] Warning: the website names /);
    assert.equal(named.match(/^ {2}a\d+\.js names /gm).length, 10);
    assert.match(named, /^ {2}and 20 more$/m);
    for (const text of texts) assert.match(text, /--allow-leaks/);
  });

  it('says only what there is', () => {
    assert.deepEqual(leaksLetThrough([]), []);
    for (const whole of [true, false]) {
      const texts = leaksLetThrough([find(whole)(null, 0)]);
      assert.equal(texts.length, 1);
      assert.match(texts[0], whole ? /every visitor/ : /the website names/);
      assert.match(texts[0], /gives-away-what-should-not-be-on-it$/);
    }
  });
});

describe('--allow-leaks among the arguments for Docusaurus', () => {
  it('is taken out wherever it stands, and as often as it stands there', () => {
    for (const [extra, given, rest] of [
      [[], false, []],
      [['--no-minify'], false, ['--no-minify']],
      // Behind a `--`, where commander leaves it among the arguments.
      [['--allow-leaks'], true, []],
      [['--no-minify', '--allow-leaks'], true, ['--no-minify']],
      [['--allow-leaks', '--out-dir', 'public'], true, ['--out-dir', 'public']],
      [['--allow-leaks', '--allow-leaks'], true, []],
      // Another option that starts with the same letters is Docusaurus's.
      [['--allow-leaks-not'], false, ['--allow-leaks-not']],
    ]) {
      assert.deepEqual(takeAllowLeaks(extra), { given, rest }, extra.join(' '));
    }
  });

  it('is refused with a value, which reads as a switch and is none', () => {
    for (const valued of ['--allow-leaks=false', '--allow-leaks=1']) {
      assert.throws(
        () => takeAllowLeaks(['--no-minify', valued]),
        (err) =>
          err instanceof RefusalError &&
          err.message.startsWith(
            `[build] Error: --allow-leaks takes no value, and this run has ${valued}.`,
          ),
      );
    }
  });
});

describe('npx coursewright build, preview and serve', () => {
  // In starter/, the course project this repository builds its demo site
  // from: the repository root is the package and no project.
  const course = (t, ...args) =>
    runFor(t, process.execPath, [CLI, ...args], {
      cwd: path.join(REPO, 'starter'),
    });

  it('reaches docusaurus build with what follows --', async (t) => {
    const run = await course(t, 'build', '--', '--help');
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /Usage: docusaurus build/);
  });

  it('passes an option it does not declare through to Docusaurus', async (t) => {
    // `npm start -- --port <n>` from the VS Code extension arrives like this,
    // an option commander was told to let through. A --config that names no
    // file stops Docusaurus at once with a message of its own, which proves
    // the option got there.
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    const run = await course(t, 'build', '--config', missing);
    assert.notEqual(run.status, 0);
    assert.match(run.stdout + run.stderr, /Config file at ".*" not found/);
  });

  it('keeps --allow-leaks from Docusaurus behind a -- as well', async (t) => {
    // Docusaurus reads its options before its config, so "unknown option" is
    // what a flag that got there ends in, and the missing config what a run
    // without it does.
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    for (const args of [
      ['--', '--allow-leaks', '--config', missing],
      ['--config', missing, '--', '--allow-leaks'],
      ['--allow-leaks', '--config', missing, '--allow-leaks'],
    ]) {
      const run = await course(t, 'build', ...args);
      const said = run.stdout + run.stderr;
      assert.notEqual(run.status, 0, args.join(' '));
      assert.doesNotMatch(said, /unknown option/, args.join(' '));
      assert.match(said, /Config file at ".*" not found/, args.join(' '));
    }
  });

  it('refuses --allow-leaks with a value before anything is built', async (t) => {
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    const run = await course(
      t,
      'build',
      '--allow-leaks=false',
      '--config',
      missing,
    );
    assert.equal(run.status, 1, run.stdout);
    assert.match(
      run.stderr,
      /^\[build\] Error: --allow-leaks takes no value, and this run has --allow-leaks=false\./m,
    );
    assert.doesNotMatch(run.stdout + run.stderr, /unknown option|Config file/);
  });

  for (const name of ['preview', 'serve', 'clear']) {
    it(`refuses --allow-leaks on ${name}, which searches nothing`, async (t) => {
      for (const args of [['--allow-leaks'], ['--', '--allow-leaks=1']]) {
        const run = await course(t, name, ...args);
        assert.equal(run.status, 1, run.stdout);
        assert.match(
          run.stderr,
          new RegExp(
            `^\\[${name}\\] Error: --allow-leaks is a flag of npx coursewright build,`,
            'm',
          ),
        );
        assert.doesNotMatch(run.stdout + run.stderr, /unknown option/);
      }
    });
  }

  it('leaves -h to docusaurus start, where it is the host', async (t) => {
    // `npm start -- -h 0.0.0.0` set the host while the script ran Docusaurus
    // directly. Had commander kept -h as this command's help, the run would
    // print it and exit 0 instead of reaching Docusaurus and its config error.
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    const run = await course(
      t,
      'preview',
      '-h',
      '127.0.0.1',
      '--config',
      missing,
    );
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stdout + run.stderr, /Config file at ".*" not found/);

    const help = await course(t, 'preview', '--help');
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /Usage: coursewright preview/);
  });

  it('leaves -h to docusaurus serve as well', async (t) => {
    const missing = path.join(os.tmpdir(), 'cw-no-such-config.js');
    const run = await course(
      t,
      'serve',
      '-h',
      '127.0.0.1',
      '--config',
      missing,
    );
    assert.notEqual(run.status, 0, run.stdout);
    assert.match(run.stdout + run.stderr, /Config file at ".*" not found/);

    const help = await course(t, 'serve', '--help');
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
      `require('fs').writeSync(1, 'CONFIG LOADED\\n');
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

  it('runs in the project, on the project, from the package binary', async (t) => {
    const run = await runFor(
      t,
      process.execPath,
      [CLI, 'build', '--config', path.join(scratch, 'report.config.js')],
      { cwd: REPO, env: probeEnv() },
    );
    assert.equal(run.status, 1, run.stdout);
    const seen = JSON.parse(/PROBE (\{.*\}) END/.exec(run.stderr)[1]);
    assert.equal(seen.cwd, thin);
    assert.equal(seen.argv[0], docusaurusBin());
    assert.deepEqual(seen.argv.slice(1, 3), ['build', thin]);
  });

  it("gets the shell's environment without what .env added", async (t) => {
    // `docusaurus build` never read .env while npm ran it directly. A page is
    // MDX, so a token in the environment is one expression away from the
    // built site.
    const run = await runFor(
      t,
      process.execPath,
      [CLI, 'build', '--config', path.join(scratch, 'report.config.js')],
      {
        cwd: REPO,
        env: probeEnv({ CW_PROBE_SHELL: 'set', CW_PROBE_BOTH: 'from-shell' }),
      },
    );
    const seen = JSON.parse(/PROBE (\{.*\}) END/.exec(run.stderr)[1]);
    assert.equal(seen.token, null, 'the .env token reached Docusaurus');
    assert.equal(seen.shell, 'set');
    // Set in both: the shell's value stands, as it did before.
    assert.equal(seen.both, 'from-shell');
  });

  it('gets no .env through npx coursewright check either', async (t) => {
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
      const run = await runFor(t, process.execPath, [CLI, 'check'], {
        cwd: REPO,
        env: probeEnv({ CW_PROBE_SHELL: 'set' }),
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
      await stoppedBySigterm(t, late);
    });
  }

  /**
   * npm, or a terminal that signals only its direct child, ends the CLI
   * without the terminal's Ctrl+C reaching Docusaurus. Unforwarded, that
   * leaves a dev server holding its port. Both write to the output the test
   * reads, so its end is the end of the two of them.
   *
   * With `late` the CLI gets no further than having started Docusaurus until
   * the signal is sent, as on a busy machine: a signal that found the CLI
   * there ended it, and Docusaurus ran on.
   */
  async function stoppedBySigterm(t, late) {
    const sent = path.join(scratch, 'sent');
    fs.rmSync(sent, { force: true });
    const child = spawnFor(
      t,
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
        env: probeEnv(late ? { CW_TEST_LATE: sent } : {}),
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    let out = '';
    child.stderr.on('data', (chunk) => (out += chunk));
    const loaded = new Promise((resolve) => {
      child.stdout.on('data', (chunk) => {
        out += chunk;
        if (out.includes('CONFIG LOADED')) resolve(true);
      });
    });
    const ended = new Promise((resolve) => {
      child.on('close', () => resolve('ended'));
    });
    const lastResort = new Promise((resolve) => {
      const timer = setTimeout(resolve, LAST_RESORT_MS, 'out of time');
      t.after(() => clearTimeout(timer));
    });

    assert.equal(
      await Promise.race([loaded, ended, lastResort]),
      true,
      `Docusaurus never loaded the config:\n${out}`,
    );
    child.kill('SIGTERM');
    fs.writeFileSync(sent, '');
    assert.equal(
      await Promise.race([ended, lastResort]),
      'ended',
      'Docusaurus outlived the CLI',
    );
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

  const run = (t, args) =>
    runFor(t, process.execPath, [CLI, ...args], {
      cwd: thin,
      env: { ...process.env, CW_PROJECT_ROOT: thin },
    });

  for (const command of ['build', 'preview']) {
    it(`is refused by ${command} in one line, before Docusaurus starts`, async (t) => {
      const result = await run(t, [command]);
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

  it('is left to a config the author gave', async (t) => {
    const config = path.join(thin, 'own.config.js');
    fs.writeFileSync(config, "throw new Error('OWN CONFIG LOADED');\n");
    const result = await run(t, ['build', '--config', config]);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /OWN CONFIG LOADED/);
    assert.doesNotMatch(result.stderr, /is not a built-in theme/);
  });
});
