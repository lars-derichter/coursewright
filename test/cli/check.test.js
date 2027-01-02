const { afterEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { gitInit } = require('../helpers/git-init');
const {
  checkBuildScript,
  checkLineEndings,
  resolveChecks,
} = require('../../cli/check');
const { _clearCache } = require('../../lib/config/course-config');

/** Run `fn` against a fresh project root, with the config cache clear. */
function withRoot(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-'));
  try {
    _clearCache();
    return fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    _clearCache();
  }
}

describe('resolveChecks', () => {
  it('runs validate and check-links, skipping the glossary a course does not keep', () => {
    withRoot((root) => {
      const checks = resolveChecks({ root });
      assert.deepEqual(
        checks.map((check) => check.args ?? null),
        [['validate'], null, ['check-links']],
      );
      assert.equal(checks[1].label, 'glossary');
      assert.match(checks[1].skipped, /glossary\.yml/);
    });
  });

  it('checks glossary freshness when the default glossary file exists', () => {
    withRoot((root) => {
      const dir = path.join(root, 'sources', 'reference-materials');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'glossary.yml'), 'terms: []\n');
      const checks = resolveChecks({ root });
      assert.deepEqual(checks[1], {
        label: 'glossary',
        args: ['build-glossary', '--check'],
      });
    });
  });

  it('appends checks.extra after the built-in list, each split into argv', () => {
    withRoot((root) => {
      fs.writeFileSync(
        path.join(root, 'course.config.yml'),
        [
          'checks:',
          '  extra:',
          '    - build-games',
          '    - "check-links  --root docs"',
          '',
        ].join('\n'),
      );
      const checks = resolveChecks({ root });
      assert.equal(checks.length, 5);
      assert.deepEqual(checks.slice(3), [
        { label: 'build-games', args: ['build-games'] },
        {
          label: 'check-links --root docs',
          args: ['check-links', '--root', 'docs'],
        },
      ]);
    });
  });

  it('takes a config handed to it over the one on disk', () => {
    withRoot((root) => {
      fs.writeFileSync(
        path.join(root, 'course.config.yml'),
        'checks:\n  extra: [on-disk]\n',
      );
      const config = { checks: { extra: ['handed-in'] } };
      const checks = resolveChecks({ root, config });
      assert.deepEqual(checks.at(-1), {
        label: 'handed-in',
        args: ['handed-in'],
      });
    });
  });
});

describe('check: the theme and the export style', () => {
  const CLI = path.resolve(__dirname, '..', '..', 'cli', 'index.js');

  function check(config) {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'check-look-')),
    );
    try {
      fs.writeFileSync(path.join(root, 'course.config.yml'), config);
      fs.mkdirSync(path.join(root, 'course', '01-intro'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'course', '01-intro', '01-welcome.md'),
        '---\ntitle: Welcome\n---\n\nHello.\n',
      );
      const env = { ...process.env, CW_PROJECT_ROOT: root };
      return spawnSync(process.execPath, [CLI, 'check'], {
        cwd: root,
        env,
        encoding: 'utf8',
        timeout: 120000,
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  it('fails naming a theme and a style that resolve to nothing', () => {
    const result = check(
      'title: A Course\ntheme: thomas-more\nexport:\n  style: sources/gone\n',
    );
    const output = result.stdout + result.stderr;
    assert.equal(result.status, 1, output);
    assert.match(
      output,
      /\[check\] theme: "thomas-more" in course\.config\.yml is not a built-in theme\. The built-in theme is github;/,
    );
    assert.match(
      output,
      /\[check\] export style: The export style "sources\/gone" names no folder:/,
    );
    assert.match(output, /\[check\] FAILED: .*theme, export style/);
  });

  it('passes the built-in theme and style', () => {
    const result = check('title: A Course\n');
    const output = result.stdout + result.stderr;
    assert.doesNotMatch(output, /\[check\] (theme|export style):/);
    assert.doesNotMatch(output, /FAILED: .*(theme|export style)/);
  });
});

describe('check: course.config.yml', () => {
  const CLI = path.resolve(__dirname, '..', '..', 'cli', 'index.js');

  /** A course with this config, and what `command` says about it. */
  function run(command, config) {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'check-config-')),
    );
    try {
      fs.writeFileSync(path.join(root, 'course.config.yml'), config);
      fs.mkdirSync(path.join(root, 'course', '01-intro'), { recursive: true });
      fs.writeFileSync(
        path.join(root, 'course', 'index.md'),
        '---\ntitle: Home\n---\n\nHello.\n',
      );
      fs.writeFileSync(
        path.join(root, 'course', '01-intro', '01-welcome.md'),
        '---\ntitle: Welcome\n---\n\nHello.\n',
      );
      const result = spawnSync(process.execPath, [CLI, command], {
        cwd: root,
        env: { ...process.env, CW_PROJECT_ROOT: root },
        encoding: 'utf8',
        timeout: 120000,
      });
      return { status: result.status, output: result.stdout + result.stderr };
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }

  const WRONG =
    'titel: Loops\nlanguage: fr\nexport:\n  stile: generic\nchecks:\n  extra: [check]\n';
  const PROBLEMS = [
    'course.config.yml: unknown key "titel". Did you mean "title"?',
    'course.config.yml: "language": "fr" is not one of: en, nl.',
    'course.config.yml: unknown key "export.stile". Did you mean "export.style"?',
    'course.config.yml: "checks.extra", entry 1: "check" is the command that runs this list, so it would start itself again without end. Remove the line.',
  ];

  for (const command of ['check', 'validate']) {
    it(`fails ${command} on each wrong setting, and names it once`, () => {
      const { status, output } = run(command, WRONG);
      assert.equal(status, 1, output);
      for (const problem of PROBLEMS) {
        assert.equal(
          output.split(problem).length - 1,
          1,
          `${problem}\n${output}`,
        );
      }
      assert.doesNotMatch(output, /Ignoring/);
      if (command === 'check') {
        assert.match(output, /\[check\] FAILED: validate\n/);
      }
    });

    it(`stops ${command} on a config that is not valid YAML`, () => {
      const { status, output } = run(command, 'title: "Loops\ntheme: github\n');
      assert.equal(status, 1, output);
      assert.equal(
        output.match(/course\.config\.yml:1: this is not valid YAML \(/g)
          .length,
        1,
        output,
      );
      assert.doesNotMatch(output, /\n\s+at /);
    });
  }

  it('passes a config with every setting right', () => {
    const { status, output } = run(
      'check',
      'title: Loops\nlanguage: nl\nlabels:\n  alerts:\n    note: Weetje\nfooter:\n',
    );
    assert.equal(status, 0, output);
  });
});

describe('check: a check that starts check again', () => {
  const CLI = path.resolve(__dirname, '..', '..', 'cli', 'index.js');
  let roots = [];
  afterEach(() => {
    for (const root of roots) {
      fs.rmSync(root, { recursive: true, force: true });
    }
    roots = [];
  });

  /**
   * A course whose own command runs `check` in `target`, itself by default. The
   * command counts its runs and stops at the fourth, so a missing guard fails
   * the test and does not hang it.
   */
  function course(target) {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'check-again-')),
    );
    roots.push(root);
    fs.mkdirSync(path.join(root, 'course', '01-intro'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'course', 'index.md'),
      '---\ntitle: Home\n---\n\nHello.\n',
    );
    fs.writeFileSync(
      path.join(root, 'course', '01-intro', '01-welcome.md'),
      '---\ntitle: Welcome\n---\n\nHello.\n',
    );
    fs.writeFileSync(
      path.join(root, 'course.config.yml'),
      'title: A Course\nchecks:\n  extra: [again]\ncommands: [again.js]\n',
    );
    fs.writeFileSync(
      path.join(root, 'again.js'),
      `const fs = require('fs');
const { spawnSync } = require('child_process');
exports.register = (program) => {
  program.command('again').action(() => {
    fs.appendFileSync(${JSON.stringify(path.join(root, 'runs.txt'))}, 'x');
    if (fs.readFileSync(${JSON.stringify(path.join(root, 'runs.txt'))}, 'utf8').length > 3) return;
    const env = { ...process.env, CW_PROJECT_ROOT: ${JSON.stringify(target || root)} };
    const { status } = spawnSync(process.execPath, [${JSON.stringify(CLI)}, 'check'], {
      cwd: ${JSON.stringify(target || root)}, env, stdio: 'inherit',
    });
    process.exitCode = status;
  });
};
`,
    );
    return root;
  }

  function check(root) {
    const result = spawnSync(process.execPath, [CLI, 'check'], {
      cwd: root,
      env: { ...process.env, CW_PROJECT_ROOT: root },
      encoding: 'utf8',
      timeout: 120000,
    });
    return {
      status: result.status,
      output: result.stdout + result.stderr,
      runs: (dir) =>
        fs.existsSync(path.join(dir, 'runs.txt'))
          ? fs.readFileSync(path.join(dir, 'runs.txt'), 'utf8').length
          : 0,
    };
  }

  it('stops the second one, says which entry started it, and fails', () => {
    const root = course();
    const { status, output, runs } = check(root);
    assert.equal(runs(root), 1, output);
    assert.equal(status, 1, output);
    assert.match(
      output,
      /\[check\] This check was started by the one already running for this course, through "again" under "checks\.extra" in course\.config\.yml, and the two would start each other without end\. Remove that entry, or take the call of `check` out of what it runs\./,
    );
    assert.match(output, /\[check\] FAILED: again/);
    assert.doesNotMatch(output, /\n\s+at /);
  });

  it('lets a check of another course run inside this one', () => {
    const other = course();
    fs.writeFileSync(path.join(other, 'course.config.yml'), 'title: Other\n');
    const root = course(other);
    const { output, runs } = check(root);
    assert.equal(runs(root), 1, output);
    assert.doesNotMatch(output, /was started by the one already running/);
    assert.equal(output.match(/\[check\] validate/g).length, 2, output);
  });

  it('stops two courses that check each other', () => {
    const other = course();
    const root = course(other);
    // The other course's command checks this one.
    fs.writeFileSync(
      path.join(other, 'again.js'),
      fs
        .readFileSync(path.join(root, 'again.js'), 'utf8')
        .replaceAll(JSON.stringify(other), JSON.stringify(root))
        .replaceAll(
          JSON.stringify(path.join(root, 'runs.txt')),
          JSON.stringify(path.join(other, 'runs.txt')),
        ),
    );
    const { status, output, runs } = check(root);
    assert.equal(status, 1, output);
    assert.deepEqual([runs(root), runs(other)], [1, 1], output);
  });
});

describe('check: line endings', () => {
  afterEach(() => mock.restoreAll());

  /** What the check prints for a project with this `.gitattributes`. */
  function warned(attributes, { git = true } = {}) {
    return withRoot((root) => {
      if (git) gitInit(root);
      if (attributes != null) {
        fs.writeFileSync(path.join(root, '.gitattributes'), attributes);
      }
      mock.method(console, 'log', () => {});
      const warn = mock.method(console, 'warn', () => {});
      checkLineEndings(root);
      return warn.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
    });
  }

  it('warns when nothing keeps a Windows checkout from writing CRLF', () => {
    for (const attributes of [null, '*.pdf binary\n', '* text=auto\n']) {
      const output = warned(attributes);
      assert.match(output, /\[check\] line endings: /);
      assert.match(output, /\* text=auto eol=lf/);
    }
  });

  it('says nothing about the rule the starter gives, or one like it', () => {
    const starter = fs.readFileSync(
      path.resolve(__dirname, '..', '..', 'starter', '.gitattributes'),
      'utf8',
    );
    for (const attributes of [starter, '* eol=lf\n', '* -text\n']) {
      assert.equal(warned(attributes), '');
    }
  });

  it('skips a folder that is no git repository', () => {
    assert.equal(warned(null, { git: false }), '');
  });
});

describe('check: the flag that lets a leak through', () => {
  afterEach(() => mock.restoreAll());

  /** What the check prints for a project with this `package.json`. */
  function warned(packageJson) {
    return withRoot((root) => {
      if (packageJson != null) {
        fs.writeFileSync(path.join(root, 'package.json'), packageJson);
      }
      const print = ['log', 'warn'].map((name) =>
        mock.method(console, name, () => {}),
      );
      checkBuildScript(root);
      return print
        .flatMap(({ mock: { calls } }) => calls)
        .map((call) => call.arguments.join(' '))
        .join('\n');
    });
  }
  const building = (build) => JSON.stringify({ scripts: { build } });

  it('warns while the build script has it, and names it', () => {
    for (const script of [
      'coursewright build --allow-leaks',
      'coursewright build --allow-leaks --out-dir public',
      'coursewright build --allow-leaks&& node after.js',
      'sh -c "coursewright build --allow-leaks"',
    ]) {
      const output = warned(building(script));
      assert.match(
        output,
        /\[check\] build script: .*package\.json.* --allow-leaks/,
        script,
      );
    }
    // A byte order mark, which npm reads past.
    assert.match(
      warned(`\uFEFF${building('coursewright build --allow-leaks')}`),
      /--allow-leaks/,
    );
  });

  it('names every script that has it, whichever script runs which', () => {
    // `build` can run another script, npm runs `prebuild` with it, and a
    // script the workflows never run still builds a website to publish.
    for (const [scripts, names] of [
      [
        { build: 'npm run site', site: 'coursewright build --allow-leaks' },
        ['site'],
      ],
      [
        { prebuild: 'coursewright build --allow-leaks', build: 'x' },
        ['prebuild'],
      ],
      [{ deploy: 'coursewright build --allow-leaks && ./send.sh' }, ['deploy']],
      [
        {
          build: 'coursewright build --allow-leaks',
          check: 'coursewright check',
          'build:en': 'coursewright build --out-dir en --allow-leaks',
        },
        ['build', 'build:en'],
      ],
    ]) {
      const output = warned(JSON.stringify({ scripts }));
      const lines = output
        .split('\n')
        .filter((line) => / has --allow-leaks/.test(line));
      assert.deepEqual(
        lines.map(
          (line) => /the "([^"]+)" script in package\.json/.exec(line)?.[1],
        ),
        names,
        output,
      );
      for (const line of lines) {
        assert.match(
          line,
          /"build" script/.test(line)
            ? /so a deploy publishes the website even when/
            : /so a build it runs goes through even when .* a deploy that runs it publishes that\./,
        );
      }
      assert.equal(output.match(/^\n?\[check\] build script$/gm).length, 1);
    }
  });

  it('says nothing without the flag, or of a file it cannot read', () => {
    for (const text of [
      building('coursewright build'),
      building('coursewright build --allow-leaks-not'),
      building('coursewright build --allow-leaks=1'),
      JSON.stringify({ scripts: { build: 3, site: ['--allow-leaks'] } }),
      JSON.stringify({ scripts: '--allow-leaks' }),
      JSON.stringify({ scripts: null }),
      JSON.stringify({ name: 'x', description: 'has --allow-leaks' }),
      'null',
      '[]',
      'not JSON',
      null,
    ]) {
      assert.equal(warned(text), '', String(text));
    }
  });

  it('does not fail the run', () => {
    withRoot((root) => {
      fs.writeFileSync(path.join(root, 'course.config.yml'), 'title: A\n');
      fs.mkdirSync(path.join(root, 'course'));
      fs.writeFileSync(
        path.join(root, 'course', 'index.md'),
        '---\ntitle: Home\npublished: true\n---\n\nHello.\n',
      );
      fs.writeFileSync(
        path.join(root, 'package.json'),
        building('coursewright build --allow-leaks'),
      );
      const result = spawnSync(
        process.execPath,
        [path.resolve(__dirname, '..', '..', 'cli', 'index.js'), 'check'],
        {
          cwd: root,
          env: { ...process.env, CW_PROJECT_ROOT: root },
          encoding: 'utf8',
          timeout: 120000,
        },
      );
      const output = result.stdout + result.stderr;
      assert.equal(result.status, 0, output);
      assert.match(result.stderr, /\[check\] build script: /);
    });
  });
});
