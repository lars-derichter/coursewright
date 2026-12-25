const { afterEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { checkLineEndings, resolveChecks } = require('../../cli/check');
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

describe('check: line endings', () => {
  afterEach(() => mock.restoreAll());

  /** What the check prints for a project with this `.gitattributes`. */
  function warned(attributes, { git = true } = {}) {
    return withRoot((root) => {
      if (git) spawnSync('git', ['init', '-q', root]);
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
