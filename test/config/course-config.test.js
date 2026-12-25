const { describe, it, beforeEach, afterEach, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const log = require('../../cli/logger');
const {
  CONFIG_FILENAME,
  loadCourseConfig,
  readCommandFiles,
  _clearCache,
} = require('../../lib/config/course-config');

describe('loadCourseConfig', () => {
  let tmpDir;
  let warnMock;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-config-test-'));
    // The logger, not console: what this pins is that the warning goes through
    // the sink `--quiet` and `--verbose` control. A console mock would pass
    // either way.
    warnMock = mock.method(log, 'warn', () => {});
    _clearCache();
  });

  afterEach(() => {
    warnMock.mock.restore();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    _clearCache();
  });

  function writeConfig(content) {
    fs.writeFileSync(path.join(tmpDir, CONFIG_FILENAME), content);
  }

  /** The config `content` gives, and the warnings it came with. */
  function load(content) {
    _clearCache();
    warnMock.mock.resetCalls();
    writeConfig(content);
    const config = loadCourseConfig(tmpDir);
    return {
      config,
      warnings: warnMock.mock.calls.map((call) => call.arguments[0]),
    };
  }

  it('returns en defaults when the file is missing, without warning', () => {
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.language, 'en');
    assert.equal(config.labels.alerts.important, 'Important');
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('returns en defaults for an empty file', () => {
    writeConfig('\n');
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.language, 'en');
  });

  it('reads a file of comments alone as an empty one', () => {
    // Every setting commented out: YAML has no document in it at all, which
    // js-yaml's `load` throws on.
    for (const content of [
      '# title: Loops\n',
      '\n# a\n\n# b\n',
      '\uFEFF# a\r\n',
    ]) {
      const { config, warnings } = load(content);
      assert.equal(config.language, 'en', JSON.stringify(content));
      assert.deepEqual(warnings, []);
    }
  });

  it('loads the nl set for language: nl', () => {
    writeConfig('language: nl\n');
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.language, 'nl');
    assert.equal(config.labels.alerts.caution, 'Opgelet');
    assert.equal(config.labels.cards.file, 'Bestand');
  });

  it('merges label overrides over the language set', () => {
    writeConfig(
      ['language: nl', 'labels:', '  alerts:', '    caution: Let op', ''].join(
        '\n',
      ),
    );
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.labels.alerts.caution, 'Let op');
    assert.equal(config.labels.alerts.important, 'Belangrijk');
  });

  it('warns and falls back to en for an unknown language, keeping overrides', () => {
    writeConfig(
      ['language: xx', 'labels:', '  cards:', '    file: Dossier', ''].join(
        '\n',
      ),
    );
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.language, 'en');
    assert.equal(config.labels.cards.file, 'Dossier');
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"language": "xx" is not one of: en, nl\./,
    );
  });

  it('warns about unknown label keys and ignores them', () => {
    writeConfig(['labels:', '  alerts:', '    typo: Oops', ''].join('\n'));
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.labels.alerts.typo, undefined);
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /unknown key "labels\.alerts\.typo"/,
    );
  });

  it("falls back to the language's generic course label for the title", () => {
    assert.equal(loadCourseConfig(tmpDir).title, 'Course');
    _clearCache();
    writeConfig('language: nl\n');
    assert.equal(loadCourseConfig(tmpDir).title, 'Cursus');
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('reads and trims an explicit title', () => {
    writeConfig('title: "  Programming Fundamentals  "\n');
    assert.equal(loadCourseConfig(tmpDir).title, 'Programming Fundamentals');
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('lets a course_title label override drive the title fallback', () => {
    writeConfig(
      ['labels:', '  export:', '    course_title: Syllabus', ''].join('\n'),
    );
    assert.equal(loadCourseConfig(tmpDir).title, 'Syllabus');
  });

  it('warns and falls back for an empty title', () => {
    writeConfig('title: ""\n');
    assert.equal(loadCourseConfig(tmpDir).title, 'Course');
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(warnMock.mock.calls[0].arguments[0], /"title": it is empty\./);
  });

  it('warns and falls back for a non-scalar title', () => {
    writeConfig(['title:', '  nested: nope', ''].join('\n'));
    assert.equal(loadCourseConfig(tmpDir).title, 'Course');
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"title": expected text\./,
    );
  });

  it('treats a missing or empty tagline as no tagline, without warning', () => {
    assert.equal(loadCourseConfig(tmpDir).tagline, '');
    _clearCache();
    writeConfig('tagline: ""\n');
    assert.equal(loadCourseConfig(tmpDir).tagline, '');
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('reads and trims an explicit tagline', () => {
    writeConfig('tagline: "  Bachelor 1, semester 2  "\n');
    assert.equal(loadCourseConfig(tmpDir).tagline, 'Bachelor 1, semester 2');
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('warns about unknown top-level keys', () => {
    writeConfig('langauge: nl\n');
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.language, 'en');
    assert.match(warnMock.mock.calls[0].arguments[0], /unknown key "langauge"/);
  });

  it('reads .md as GitHub Flavored Markdown unless markdown.mdx says so', () => {
    assert.equal(loadCourseConfig(tmpDir).markdown.mdx, false);
    _clearCache();
    writeConfig(['markdown:', '  mdx: true', ''].join('\n'));
    assert.equal(loadCourseConfig(tmpDir).markdown.mdx, true);
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('warns and keeps GFM for a markdown key of the wrong shape', () => {
    writeConfig(['markdown:', '  mdx: "yes"', '  format: mdx', ''].join('\n'));
    assert.equal(loadCourseConfig(tmpDir).markdown.mdx, false);
    const messages = warnMock.mock.calls.map((call) => call.arguments[0]);
    assert.ok(
      messages.some((m) => /"markdown\.mdx": expected true or false/.test(m)),
      messages.join('\n'),
    );
    assert.ok(
      messages.some((m) => /unknown key "markdown\.format"/.test(m)),
      messages.join('\n'),
    );
    _clearCache();
    warnMock.mock.resetCalls();
    writeConfig('markdown: mdx\n');
    assert.equal(loadCourseConfig(tmpDir).markdown.mdx, false);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"markdown": expected a mapping/,
    );
  });

  it('leaves heading numbering off unless export.number_headings says so', () => {
    assert.equal(loadCourseConfig(tmpDir).export.number_headings, false);
    _clearCache();
    writeConfig(['export:', '  number_headings: true', ''].join('\n'));
    assert.equal(loadCourseConfig(tmpDir).export.number_headings, true);
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('warns and keeps numbering off for a non-boolean export.number_headings', () => {
    writeConfig(['export:', '  number_headings: "false"', ''].join('\n'));
    assert.equal(loadCourseConfig(tmpDir).export.number_headings, false);
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"export\.number_headings": expected true or false/,
    );
  });

  it('warns about unknown keys under export', () => {
    writeConfig(['export:', '  numbering: true', ''].join('\n'));
    assert.equal(loadCourseConfig(tmpDir).export.number_headings, false);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /unknown key "export\.numbering"/,
    );
  });

  it('defaults the checks section when it is absent, without warning', () => {
    const config = loadCourseConfig(tmpDir);
    assert.deepEqual(config.checks, {
      links: { roots: ['course'] },
      extra: [],
    });
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('reads the link roots and the extra checks', () => {
    writeConfig(
      [
        'checks:',
        '  links:',
        '    roots: [course, games]',
        '  extra:',
        '    - build-games',
        '    - "check-links --root docs"',
        '',
      ].join('\n'),
    );
    const config = loadCourseConfig(tmpDir);
    assert.deepEqual(config.checks.links.roots, ['course', 'games']);
    assert.deepEqual(config.checks.extra, [
      'build-games',
      'check-links --root docs',
    ]);
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('warns and keeps the defaults for a checks value that is not a mapping', () => {
    writeConfig('checks: yes\n');
    const config = loadCourseConfig(tmpDir);
    assert.deepEqual(config.checks, {
      links: { roots: ['course'] },
      extra: [],
    });
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"checks": expected a mapping/,
    );
  });

  it('warns and keeps the default roots for a scalar or an empty list', () => {
    writeConfig(['checks:', '  links:', '    roots: course', ''].join('\n'));
    assert.deepEqual(loadCourseConfig(tmpDir).checks.links.roots, ['course']);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"checks\.links\.roots": expected a list/,
    );
    _clearCache();
    writeConfig(['checks:', '  links:', '    roots: []', ''].join('\n'));
    assert.deepEqual(loadCourseConfig(tmpDir).checks.links.roots, ['course']);
    assert.equal(warnMock.mock.callCount(), 2);
    assert.match(
      warnMock.mock.calls[1].arguments[0],
      /"checks\.links\.roots": the list is empty\./,
    );
  });

  it('drops a non-string entry from a checks list and keeps the rest', () => {
    writeConfig(
      [
        'checks:',
        '  extra:',
        '    - build-games',
        '    - { nested: nope }',
        '    - ""',
        '',
      ].join('\n'),
    );
    assert.deepEqual(loadCourseConfig(tmpDir).checks.extra, ['build-games']);
    assert.equal(warnMock.mock.callCount(), 2);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"checks\.extra", entry 2: expected text\./,
    );
  });

  it('refuses check as one of its own extra checks, however it is spelled', () => {
    for (const entry of [
      'check',
      '--verbose check',
      'check --help',
      'npx coursewright check',
      'npx --no-install coursewright check',
      'coursewright check',
      'npm run check',
      'npm run --silent check',
      'npm run-script check',
      'yarn check',
      'pnpm run check',
    ]) {
      const { config, warnings } = load(
        `checks:\n  extra:\n    - "${entry}"\n    - build-games\n`,
      );
      assert.deepEqual(config.checks.extra, ['build-games'], entry);
      assert.equal(warnings.length, 1, entry);
      assert.match(
        warnings[0],
        /"checks\.extra", entry 1: "[^"]*check[^"]*" is the command that runs this list, so it would start itself again without end\. Remove the line\./,
      );
    }
  });

  it('keeps an extra check whose name or argument only looks like check', () => {
    const extra = [
      'check-links --root docs',
      'check-games',
      'build-games check',
      'build-glossary --check',
    ];
    const { config, warnings } = load(
      `checks:\n  extra:\n${extra.map((e) => `    - ${e}\n`).join('')}`,
    );
    assert.deepEqual(config.checks.extra, extra);
    assert.deepEqual(warnings, []);
  });

  it('warns about unknown keys under checks and checks.links', () => {
    writeConfig(
      ['checks:', '  extras: []', '  links:', '    root: course', ''].join(
        '\n',
      ),
    );
    const config = loadCourseConfig(tmpDir);
    assert.deepEqual(config.checks, {
      links: { roots: ['course'] },
      extra: [],
    });
    const messages = warnMock.mock.calls.map((call) => call.arguments[0]);
    assert.equal(messages.length, 2);
    assert.match(messages[0], /unknown key "checks\.extras"/);
    assert.match(messages[1], /unknown key "checks\.links\.root"/);
  });

  it('defaults the commands list to empty, without warning', () => {
    assert.deepEqual(loadCourseConfig(tmpDir).commands, []);
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('reads the custom command files as written', () => {
    writeConfig(
      [
        'commands:',
        '  - scripts/build-games.js',
        '  - " tools/x.js "',
        '',
      ].join('\n'),
    );
    assert.deepEqual(loadCourseConfig(tmpDir).commands, [
      'scripts/build-games.js',
      'tools/x.js',
    ]);
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('warns and ignores a commands value that is not a list', () => {
    writeConfig('commands: scripts/build-games.js\n');
    assert.deepEqual(loadCourseConfig(tmpDir).commands, []);
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /Ignored in course\.config\.yml: "commands": expected a list\./,
    );
  });

  it('drops a non-string entry from commands and keeps the rest', () => {
    writeConfig(['commands:', '  - a.js', '  - { x: 1 }', ''].join('\n'));
    assert.deepEqual(loadCourseConfig(tmpDir).commands, ['a.js']);
    assert.equal(warnMock.mock.callCount(), 1);
  });

  describe('readCommandFiles', () => {
    // What cli/index.js reads before commander has parsed --quiet, on every
    // run, for commands that never load the config at all.
    it('returns the list loadCourseConfig would, for every shape', () => {
      for (const yaml of [
        '',
        'commands:\n  - scripts/a.js\n  - " tools/x.js "\n',
        'commands: scripts/a.js\n',
        'commands:\n  - a.js\n  - { x: 1 }\n',
      ]) {
        writeConfig(yaml);
        const quiet = readCommandFiles(tmpDir);
        _clearCache();
        assert.deepEqual(quiet, loadCourseConfig(tmpDir).commands, yaml);
      }
    });

    it('warns about nothing, and leaves every warning for the first real load', () => {
      writeConfig('bogus: 1\nlanguage: xx\ncommands: scripts/a.js\n');
      assert.deepEqual(readCommandFiles(tmpDir), []);
      assert.equal(warnMock.mock.callCount(), 0);

      // Not cached either: the command that does read the config still says
      // all three things, once.
      loadCourseConfig(tmpDir);
      assert.equal(warnMock.mock.callCount(), 3);
    });

    it('throws on a file that does not parse, as loadCourseConfig does', () => {
      writeConfig('title: [unclosed\n');
      assert.throws(
        () => readCommandFiles(tmpDir),
        /course\.config\.yml:\d+: this is not valid YAML/,
      );
    });
  });

  it('defaults the footer when it is absent, without warning', () => {
    const config = loadCourseConfig(tmpDir);
    assert.deepEqual(config.footer, {
      text: 'Copyright © {year}',
      license: null,
      credit: true,
    });
    assert.ok(Object.isFrozen(config.footer));
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('reads the footer text, licence and credit', () => {
    writeConfig(
      [
        'footer:',
        '  text: "  © {year} [Jane](https://example.com)  "',
        '  license: cc-by-sa-4.0',
        '  credit: false',
        '',
      ].join('\n'),
    );
    const config = loadCourseConfig(tmpDir);
    assert.deepEqual(config.footer, {
      text: '© {year} [Jane](https://example.com)',
      license: 'CC-BY-SA-4.0',
      credit: false,
    });
    assert.equal(warnMock.mock.callCount(), 0);
  });

  // Unset means the default notice; empty means the author wants none. That
  // is why footer.text does not go through readText.
  it('reads an empty footer text as no notice', () => {
    writeConfig('footer:\n  text: ""\n');
    assert.equal(loadCourseConfig(tmpDir).footer.text, '');
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('reads license: none as no button, without warning', () => {
    writeConfig('footer:\n  license: None\n');
    assert.equal(loadCourseConfig(tmpDir).footer.license, null);
    assert.equal(warnMock.mock.callCount(), 0);
  });

  it('warns and shows no button for an unknown licence', () => {
    writeConfig('footer:\n  license: CC-BY-3.0\n');
    const config = loadCourseConfig(tmpDir);
    assert.equal(config.footer.license, null);
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"footer\.license": "CC-BY-3\.0" is not one of: .*\. Did you mean "CC-BY-4\.0"\?/,
    );
  });

  it('warns and keeps the credit on for a non-boolean footer.credit', () => {
    writeConfig('footer:\n  credit: "false"\n');
    assert.equal(loadCourseConfig(tmpDir).footer.credit, true);
    assert.equal(warnMock.mock.callCount(), 1);
    assert.match(
      warnMock.mock.calls[0].arguments[0],
      /"footer\.credit": expected true or false/,
    );
  });

  it('warns and keeps the defaults for a footer that is not a mapping, or a non-string text', () => {
    writeConfig('footer: "© me"\n');
    assert.equal(loadCourseConfig(tmpDir).footer.text, 'Copyright © {year}');
    _clearCache();
    writeConfig('footer:\n  text: [a, b]\n  colour: red\n');
    assert.equal(loadCourseConfig(tmpDir).footer.text, 'Copyright © {year}');
    const messages = warnMock.mock.calls.map((call) => call.arguments[0]);
    assert.equal(messages.length, 3);
    assert.match(messages[0], /"footer": expected a mapping/);
    assert.match(messages[1], /"footer\.text": expected text\./);
    assert.match(messages[2], /unknown key "footer\.colour"/);
  });

  it('throws on malformed YAML', () => {
    writeConfig('language: [unclosed\n');
    assert.throws(
      () => loadCourseConfig(tmpDir),
      /course\.config\.yml:\d+: this is not valid YAML/,
    );
  });

  it('throws on a non-mapping root', () => {
    writeConfig('- just\n- a\n- list\n');
    assert.throws(
      () => loadCourseConfig(tmpDir),
      /course\.config\.yml holds no settings/,
    );
  });

  it('caches per root until _clearCache', () => {
    writeConfig('language: nl\n');
    const first = loadCourseConfig(tmpDir);
    writeConfig('language: en\n');
    assert.equal(loadCourseConfig(tmpDir), first);
    _clearCache();
    assert.equal(loadCourseConfig(tmpDir).language, 'en');
  });

  it('returns a frozen config', () => {
    const config = loadCourseConfig(tmpDir);
    config.labels.alerts.note = 'Mutated'; // silently ignored in sloppy mode
    assert.equal(config.labels.alerts.note, 'Note');
  });
});
