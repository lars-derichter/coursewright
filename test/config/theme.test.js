const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const log = require('../../cli/logger');
const {
  ALERT_KINDS,
  DEFAULT_THEME,
  THEMES_DIR,
  THEMES_SUBDIR,
  loadTheme,
  parseTokens,
  resolveThemeFile,
  themeVariables,
  themeFingerprint,
  _clearCache,
} = require('../../lib/config/theme');
const {
  CONFIG_FILENAME,
  _clearCache: clearConfigCache,
} = require('../../lib/config/course-config');

const MINIMAL_THEME = `
:root {
  --cw-fg: #111111;
  --cw-border: #cccccc;
  --cw-surface-subtle: #eeeeee;
  --cw-font-sans: Helvetica,
    Arial, sans-serif;
${ALERT_KINDS.map((kind) => `  --cw-alert-${kind}-fg: #aa00${kind.length}0;\n  --cw-alert-${kind}-bg: #bb00${kind.length}0;`).join('\n')}
}
`;

describe('parseTokens', () => {
  it('reads --cw-* declarations and collapses multi-line values', () => {
    const tokens = parseTokens(MINIMAL_THEME);
    assert.strictEqual(tokens.fg, '#111111');
    assert.strictEqual(tokens['font-sans'], 'Helvetica, Arial, sans-serif');
  });

  it('ignores commented-out declarations and var() references', () => {
    const tokens = parseTokens(`
      :root {
        /* --cw-ghost: #000000; */
        --cw-real: #ffffff;
        --ifm-link-color: var(--cw-real);
      }
    `);
    assert.deepStrictEqual(Object.keys(tokens), ['real']);
  });
});

describe('resolveThemeFile', () => {
  // A root the host itself calls absolute. `/project` is not one on Windows —
  // it names no drive — so `path.resolve` completes it with the drive the test
  // happens to run from, and the path branch below would never match an
  // expectation built by hand. A real project root always names a drive.
  const root = path.resolve('/project');

  it('treats a bare name as a built-in shipped with the package', () => {
    assert.strictEqual(
      resolveThemeFile('github', root),
      path.join(THEMES_DIR, 'github.css'),
    );
    assert.strictEqual(
      THEMES_DIR,
      path.resolve(__dirname, '..', '..', THEMES_SUBDIR),
    );
  });

  it('treats a path as relative to the project root', () => {
    assert.strictEqual(
      resolveThemeFile('sources/mine.css', root),
      path.join(root, 'sources', 'mine.css'),
    );
  });
});

describe('loadTheme', () => {
  let tmpDir;
  let warnMock;

  // The theme under test, selected by path: a bare name always reads the
  // package's own built-in, which a test cannot vary.
  let themeFile;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-test-'));
    themeFile = path.join(tmpDir, 'sources', 'test.css');
    fs.mkdirSync(path.dirname(themeFile), { recursive: true });
    fs.writeFileSync(themeFile, MINIMAL_THEME);
    fs.writeFileSync(
      path.join(tmpDir, CONFIG_FILENAME),
      'theme: sources/test.css\n',
    );
    // The logger, not console: what this pins is that the warning goes through
    // the sink `--quiet` and `--verbose` control. A console mock would pass
    // either way.
    warnMock = mock.method(log, 'warn', () => {});
    _clearCache();
    clearConfigCache();
  });

  afterEach(() => {
    warnMock.mock.restore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    _clearCache();
    clearConfigCache();
  });

  function writeConfig(content) {
    fs.writeFileSync(path.join(tmpDir, CONFIG_FILENAME), content);
  }

  it('falls back to the built-in default with no config file', () => {
    fs.rmSync(path.join(tmpDir, CONFIG_FILENAME));
    const theme = loadTheme(tmpDir);
    assert.strictEqual(theme.name, DEFAULT_THEME);
    assert.strictEqual(theme.file, path.join(THEMES_DIR, 'github.css'));
    assert.ok(theme.tokens.fg);
  });

  it('reads a built-in from the package, never from the project', () => {
    // A thin course project has no src/css/themes/ of its own; one that holds
    // a file there by accident does not shadow the built-in either.
    fs.mkdirSync(path.join(tmpDir, THEMES_SUBDIR), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, THEMES_SUBDIR, `${DEFAULT_THEME}.css`),
      MINIMAL_THEME,
    );
    writeConfig(`theme: ${DEFAULT_THEME}\n`);
    const theme = loadTheme(tmpDir);
    assert.strictEqual(theme.file, path.join(THEMES_DIR, 'github.css'));
    assert.notStrictEqual(theme.tokens.fg, '#111111');
  });

  it('exposes fg/bg for every alert kind', () => {
    const { alerts } = loadTheme(tmpDir);
    for (const kind of ALERT_KINDS) {
      assert.ok(alerts[kind].fg, `missing fg for ${kind}`);
      assert.ok(alerts[kind].bg, `missing bg for ${kind}`);
    }
  });

  it('gives each alert a title colour, falling back to fg', () => {
    fs.writeFileSync(
      themeFile,
      MINIMAL_THEME.replace(
        '--cw-alert-tip-fg:',
        '--cw-alert-tip-title: #123456;\n  --cw-alert-tip-fg:',
      ),
    );
    const { alerts } = loadTheme(tmpDir);
    assert.strictEqual(alerts.tip.title, '#123456');
    assert.strictEqual(alerts.note.title, alerts.note.fg);
  });

  it('keeps only plain hex values in colors', () => {
    const { colors } = loadTheme(tmpDir);
    assert.strictEqual(colors.fg, '#111111');
    assert.ok(!('font-sans' in colors), 'font stacks are not colours');
  });

  it('loads a theme given as a path', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'sources', 'mine.css'),
      MINIMAL_THEME.replace('#111111', '#222222'),
    );
    writeConfig('theme: sources/mine.css\n');
    const theme = loadTheme(tmpDir);
    assert.strictEqual(theme.tokens.fg, '#222222');
  });

  it('refuses a name that is no built-in, naming the built-ins and the path form', () => {
    // `thomas-more` was a built-in until 2.0.0-beta.1, and a course naming it
    // is the case this message is for.
    writeConfig('theme: thomas-more\n');
    assert.throws(
      () => loadTheme(tmpDir),
      (err) => {
        assert.equal(err.name, 'RefusalError');
        assert.match(
          err.message,
          /^"thomas-more" in course\.config\.yml is not a built-in theme\. The built-in theme is github; `theme:` also takes the path of a CSS file in the project, such as sources\/my-theme\.css\./,
        );
        return true;
      },
    );
    assert.strictEqual(warnMock.mock.callCount(), 0);
  });

  it('refuses a path that names no file', () => {
    writeConfig('theme: sources/gone.css\n');
    assert.throws(
      () => loadTheme(tmpDir),
      /The theme "sources\/gone\.css" in course\.config\.yml names no file: .*gone\.css does not exist\. The built-in theme is github;/,
    );
  });

  it('throws when a theme is missing an alert colour', () => {
    fs.writeFileSync(themeFile, ':root { --cw-fg: #111111; }');
    assert.throws(() => loadTheme(tmpDir), /alert-note-fg/);
  });

  it('throws when a theme is missing a table colour', () => {
    // Same treatment as the alert pairs, for the same reason: the Canvas table
    // renderer has no fallback colour, and failing here names the theme rather
    // than the first page that happens to hold a table.
    fs.writeFileSync(
      themeFile,
      MINIMAL_THEME.replace('--cw-border: #cccccc;', ''),
    );
    assert.throws(() => loadTheme(tmpDir), /--cw-border/);
  });
});

describe('themeVariables and themeFingerprint', () => {
  const theme = {
    colors: { fg: '#111111', 'alert-note-fg': '#0969da' },
  };

  it('prefixes pandoc variable names', () => {
    assert.deepStrictEqual(themeVariables(theme), {
      'cw-fg': '#111111',
      'cw-alert-note-fg': '#0969da',
    });
  });

  it('passes every alert title, resolving the fallback to fg', () => {
    const vars = themeVariables({
      colors: { 'alert-tip-title': '#123456', 'alert-tip-fg': '#aaaaaa' },
      alerts: {
        note: { fg: '#0969da', bg: '#ddf4ff', title: '#0969da' },
        tip: { fg: '#aaaaaa', bg: '#ffffff', title: '#123456' },
      },
    });
    assert.strictEqual(vars['cw-alert-note-title'], '#0969da');
    assert.strictEqual(vars['cw-alert-tip-title'], '#123456');
  });

  it('is stable under key order and changes with a colour', () => {
    const reordered = { colors: { 'alert-note-fg': '#0969da', fg: '#111111' } };
    assert.strictEqual(themeFingerprint(theme), themeFingerprint(reordered));
    assert.notStrictEqual(
      themeFingerprint(theme),
      themeFingerprint({ colors: { ...theme.colors, fg: '#000000' } }),
    );
  });
});
