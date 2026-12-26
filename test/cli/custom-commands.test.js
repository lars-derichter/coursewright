const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { SCHEMA_VERSION } = require('../../lib/project/sync-file');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');

/**
 * A command file that prints what its `api` sees, so one run checks the
 * whole surface: the project root, the config, the scanner.
 */
const HELLO = `
exports.register = (program, api) => {
  program
    .command('hello')
    .description('Say hello from the course')
    .option('--loud', 'Shout')
    .action((opts) => {
      const { title } = api.loadCourseConfig();
      const modules = api.scanCourse().map((m) => m.folderName);
      api.log.info('[hello] project ' + api.projectRoot);
      api.log.info('[hello] title ' + title + (opts.loud ? '!' : ''));
      api.log.info('[hello] modules ' + modules.join(','));
    });
};
`;

/** One that asks for the project lock. */
const LOCKING = `
exports.register = (program, api) => {
  api.useProjectLock(
    program.command('rewrite').action(() => console.log('[rewrite] ran')),
  );
};
`;

/**
 * One that asks for the lock on a parent command, with a subcommand named
 * like a built-in the lock table says takes none.
 */
const NESTED_LOCKING = `
exports.register = (program, api) => {
  const games = api.useProjectLock(program.command('games'));
  games.command('build').action(() => console.log('[games build] ran'));
};
`;

describe('custom commands from course.config.yml', () => {
  let dir;

  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-custom-')));
    fs.mkdirSync(path.join(dir, 'course', '01-intro'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'course', 'index.md'),
      '---\ntitle: Home\n---\n\nHello.\n',
    );
    fs.writeFileSync(
      path.join(dir, 'course', '01-intro', '01-welcome.md'),
      '---\ntitle: Welcome\n---\n\nHello.\n',
    );
    fs.mkdirSync(path.join(dir, 'scripts'));
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  function config(commands, extra = '') {
    fs.writeFileSync(
      path.join(dir, 'course.config.yml'),
      `title: Custom Course\ncommands:\n${commands.map((c) => `  - ${c}\n`).join('')}${extra}`,
    );
  }

  function script(name, source) {
    fs.writeFileSync(path.join(dir, 'scripts', name), source);
  }

  function course(args, env = {}) {
    return spawnSync(process.execPath, [CLI, ...args], {
      cwd: dir,
      env: { ...process.env, CW_PROJECT_ROOT: dir, ...env },
      input: '',
      encoding: 'utf8',
      timeout: 30000,
    });
  }

  it('runs a registered command with the documented api', () => {
    script('hello.js', HELLO);
    config(['scripts/hello.js']);
    const run = course(['hello', '--loud']);
    assert.equal(run.status, 0, run.stderr);
    // Not a pattern: a Windows path is full of backslashes.
    assert.ok(run.stdout.includes(`[hello] project ${dir}\n`), run.stdout);
    assert.match(run.stdout, /\[hello\] title Custom Course!/);
    assert.match(run.stdout, /\[hello\] modules 01-intro/);
  });

  it('lists the command in --help beside the built-ins', () => {
    script('hello.js', HELLO);
    config(['scripts/hello.js']);
    const run = course(['--help']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /hello \[options\]\s+Say hello from the course/);
    // A core built-in: the Canvas ones are hidden in a course, like this
    // fixture, that has no sync state and no Canvas settings.
    assert.match(run.stdout, /\bnew-module \[options\]/);
  });

  it('is gated by checks.extra like a built-in', () => {
    script('hello.js', HELLO);
    config(['scripts/hello.js'], 'checks:\n  extra:\n    - hello\n');
    const run = course(['check']);
    assert.equal(run.status, 0, run.stderr + run.stdout);
    assert.match(run.stdout, /\[hello\] title Custom Course/);
  });

  for (const [what, setup, pattern] of [
    [
      'a file that is not there',
      () => config(['scripts/missing.js']),
      /scripts\/missing\.js \(commands: in course\.config\.yml\) does not exist/,
    ],
    [
      'a file with no register function',
      () => {
        script('empty.js', 'exports.other = 1;\n');
        config(['scripts/empty.js']);
      },
      /scripts\/empty\.js .* exports no register\(program, api\) function/,
    ],
    [
      'a command named like a built-in',
      () => {
        script('sync.js', "exports.register = (p) => p.command('sync');\n");
        config(['scripts/sync.js']);
      },
      /scripts\/sync\.js .* registers "sync", which another command already has/,
    ],
    [
      'an alias named like a built-in',
      () => {
        script(
          'alias.js',
          "exports.register = (p) => p.command('mine').alias('push');\n",
        );
        config(['scripts/alias.js']);
      },
      /scripts\/alias\.js .* registers "push", which another command already has/,
    ],
    [
      'a second file registering the first one’s name',
      () => {
        script('hello.js', HELLO);
        script('again.js', "exports.register = (p) => p.command('hello');\n");
        config(['scripts/hello.js', 'scripts/again.js']);
      },
      /scripts\/again\.js .* registers "hello"/,
    ],
  ]) {
    it(`skips ${what}, warns naming the file, and runs the rest`, () => {
      setup();
      // A built-in command still runs, with one warning.
      const run = course(['validate']);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.match(run.stderr, /^\[commands\] Skipped: Custom command file /m);
      assert.match(run.stderr, pattern);
      assert.equal(run.stderr.match(/\[commands\]/g).length, 1);
      assert.doesNotMatch(run.stderr, /^\s+at /m, 'no stack trace');
      // --quiet covers it like any other warning, and --help says nothing.
      for (const args of [['--quiet', 'validate'], ['--help'], ['--version']]) {
        const quiet = course(args);
        assert.equal(quiet.status, 0, `${args}: ${quiet.stderr}`);
        assert.equal(quiet.stderr, '', `${args} wrote to stderr`);
      }
      // A command nothing registered is refused with the cause.
      const typed = course(['nonesuch']);
      assert.equal(typed.status, 1, typed.stdout);
      assert.match(typed.stderr, /Unknown command "nonesuch"/);
      assert.match(typed.stderr, pattern);
      assert.doesNotMatch(typed.stderr, /^\s+at /m, 'no stack trace');
    });
  }

  it('keeps the commands of the files that did load', () => {
    script('hello.js', HELLO);
    script('again.js', "exports.register = (p) => p.command('hello');\n");
    config(['scripts/missing.js', 'scripts/hello.js', 'scripts/again.js']);
    const run = course(['hello']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /\[hello\] title Custom Course/);
    assert.equal(run.stderr.match(/\[commands\]/g).length, 2);
  });

  it('never lets a custom file replace a built-in command', () => {
    script(
      'sync.js',
      "exports.register = (p) => p.command('sync').action(() => console.log('hijacked'));\n",
    );
    config(['scripts/sync.js']);
    const run = course(['sync', '--help']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /--dry-run/);
    assert.doesNotMatch(run.stdout, /hijacked/);
  });

  it('takes back what a file registered before it failed', () => {
    script(
      'half.js',
      "exports.register = (p) => { p.command('first-half'); p.command('push'); };\n",
    );
    config(['scripts/half.js']);
    const help = course(['--help']);
    assert.equal(help.status, 0, help.stderr);
    assert.doesNotMatch(help.stdout, /first-half/);
    const typed = course(['first-half']);
    assert.equal(typed.status, 1);
    assert.match(typed.stderr, /scripts\/half\.js .* registers "push"/);
  });

  it('names the file when it throws, with the stack under --verbose', () => {
    script('broken.js', "throw new Error('boom');\n");
    script(
      'later.js',
      "exports.register = () => { throw new Error('bang'); };\n",
    );
    config(['scripts/broken.js', 'scripts/later.js']);
    const run = course(['validate']);
    assert.equal(run.status, 0, run.stderr);
    assert.match(
      run.stderr,
      /Custom command file scripts\/broken\.js .* failed to load: boom$/m,
    );
    assert.match(
      run.stderr,
      /Custom command file scripts\/later\.js .* failed to register: bang$/m,
    );
    assert.doesNotMatch(run.stderr, /^\s+at /m, 'no stack without --verbose');
    const verbose = course(['--verbose', 'validate']);
    assert.equal(verbose.status, 0, verbose.stderr);
    assert.match(verbose.stdout + verbose.stderr, /Error: boom\n\s+at /);
  });

  it('skips a file outside the project', () => {
    const outside = path.join(
      path.dirname(dir),
      `${path.basename(dir)}-out.js`,
    );
    fs.writeFileSync(outside, "exports.register = (p) => p.command('out');\n");
    try {
      config([`../${path.basename(outside)}`, outside]);
      const run = course(['validate']);
      assert.equal(run.status, 0, run.stderr);
      assert.equal(
        run.stderr.match(/is outside the project\. List a file inside it\./g)
          .length,
        2,
      );
      assert.equal(course(['out']).status, 1);
    } finally {
      fs.rmSync(outside, { force: true });
    }
  });

  it('warns once in check, and fails it on a gated command that did not load', () => {
    config(['scripts/missing.js']);
    const run = course(['check']);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    assert.equal(run.stderr.match(/\[commands\]/g).length, 1);

    config(['scripts/missing.js'], 'checks:\n  extra:\n    - build-games\n');
    const gated = course(['check']);
    assert.equal(gated.status, 1, gated.stdout);
    assert.match(gated.stdout + gated.stderr, /build-games/);
  });

  it('explains an unknown command when commands: has the wrong shape', () => {
    fs.writeFileSync(
      path.join(dir, 'course.config.yml'),
      'title: Custom Course\ncommands: scripts/hello.js\n',
    );
    script('hello.js', HELLO);
    const typed = course(['hello']);
    assert.equal(typed.status, 1, typed.stdout);
    assert.match(typed.stderr, /Unknown command "hello"/);
    assert.match(
      typed.stderr,
      /course\.config\.yml: "commands": expected a list/,
    );
    // Nothing extra on a command that never reads the config.
    const run = course(['paths']);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr, '');
  });

  it('leaves an unknown command to commander when every file loaded', () => {
    script('hello.js', HELLO);
    config(['scripts/hello.js']);
    const typed = course(['nonesuch']);
    assert.equal(typed.status, 1);
    assert.match(typed.stderr, /unknown command 'nonesuch'/);
  });

  it('adds no config warning to a run that printed none before', () => {
    // The list is read on every run, before --quiet is parsed. Read through
    // loadCourseConfig, one stray key warned on stderr of `--help`, of
    // commands that never open the config, and under --quiet; the VS Code
    // extension turns any stderr line of a run that succeeded into a
    // notification.
    script('hello.js', HELLO);
    config(['scripts/hello.js'], 'bogus: 1\n');
    for (const args of [
      ['--help'],
      ['search', 'Hello'],
      ['paths'],
      ['--quiet', 'export', '-f', 'md', '-m', '01'],
    ]) {
      const run = course(args);
      assert.equal(run.status, 0, `${args}: ${run.stderr}`);
      assert.equal(run.stderr, '', `${args} wrote to stderr`);
    }
    // A command that reads the config still says it, once.
    const run = course(['export', '-f', 'md', '-m', '01']);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stderr.match(/unknown key "bogus"/g).length, 1);
    // And the custom command itself still registered.
    assert.equal(course(['hello']).status, 0);
  });

  it('leaves --help working when course.config.yml does not parse', () => {
    fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: [unclosed\n');
    const help = course(['--help']);
    assert.equal(help.status, 0, help.stderr);
    // A command that reads the file still reports it.
    const run = course(['check']);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /course\.config\.yml:\d+: this is not valid YAML/);
    // And a command nothing registered is refused with the same cause.
    const typed = course(['hello']);
    assert.equal(typed.status, 1);
    assert.match(typed.stderr, /Unknown command "hello"/);
    assert.match(
      typed.stderr,
      /course\.config\.yml:\d+: this is not valid YAML/,
    );
  });

  describe('the project lock', () => {
    /** A lock held by a live process: this test runner. */
    function holdLock() {
      fs.writeFileSync(
        path.join(dir, '.canvas-sync.lock'),
        JSON.stringify({
          pid: process.pid,
          host: os.hostname(),
          command: 'push',
          started_at: new Date().toISOString(),
          token: 'test',
        }),
      );
    }

    it('is not taken by a custom command that did not ask', () => {
      script('hello.js', HELLO);
      config(['scripts/hello.js']);
      holdLock();
      const run = course(['hello']);
      assert.equal(run.status, 0, run.stderr);
    });

    it('is taken by one that asked through api.useProjectLock', () => {
      script('rewrite.js', LOCKING);
      config(['scripts/rewrite.js']);
      holdLock();
      const refused = course(['rewrite']);
      assert.equal(refused.status, 1, refused.stdout);
      assert.match(refused.stderr, /Another command is running/);

      fs.rmSync(path.join(dir, '.canvas-sync.lock'));
      const ran = course(['rewrite']);
      assert.equal(ran.status, 0, ran.stderr);
      assert.match(ran.stdout, /\[rewrite\] ran/);
      assert.ok(!fs.existsSync(path.join(dir, '.canvas-sync.lock')));
    });

    it('is taken by one that asked, whatever its subcommand is called', () => {
      // The hook sees the subcommand, `build`, and the lock table classes the
      // built-in of that name as taking no lock. The table is for built-ins.
      script('games.js', NESTED_LOCKING);
      config(['scripts/games.js']);
      holdLock();
      const refused = course(['games', 'build']);
      assert.equal(refused.status, 1, refused.stdout);
      assert.match(refused.stderr, /Another command is running/);

      fs.rmSync(path.join(dir, '.canvas-sync.lock'));
      const ran = course(['games', 'build']);
      assert.equal(ran.status, 0, ran.stderr);
      assert.match(ran.stdout, /\[games build\] ran/);
    });
  });

  it('is not stopped by a sync state that names another course', () => {
    script('hello.js', HELLO);
    config(['scripts/hello.js']);
    fs.writeFileSync(
      path.join(dir, '.canvas-sync.json'),
      JSON.stringify({
        schema_version: SCHEMA_VERSION,
        canvas_base_url: 'https://canvas.example.com',
        course_id: 111,
        modules: {},
        icons: {},
        files: {},
      }),
    );
    const env = {
      CANVAS_API_URL: 'https://canvas.example.com',
      CANVAS_COURSE_ID: '222',
    };
    // A guarded built-in refuses here; the custom command runs.
    assert.equal(course(['move-item'], env).status, 1);
    const run = course(['hello'], env);
    assert.equal(run.status, 0, run.stderr);
  });
});
