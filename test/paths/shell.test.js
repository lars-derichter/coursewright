const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');

const { pathForShell, quotedForShell } = require('../../lib/paths/shell');

const NAMES = [
  '01-intro/02-b c',
  "01-intro/02-l'an",
  '01-intro/02-$HOME',
  '01-intro/02-a & b (1)',
  '01-intro/02-`date`.png',
  '01-intro/02-50% of %CW_NAME%.png',
  '%CW_NAME%%CW_NAME%',
  '01-intro/02-a;b.png',
  '~/01-intro',
  '#1',
];
/** What a shell of Windows has for `%CW_NAME%`, `$HOME` being its own. */
const env = { ...process.env, CW_NAME: 'value' };

/** The word a shell hands to a command, or what went wrong. */
const said = ({ stdout, stderr, error }) =>
  (stdout || stderr || String(error)).replace(/\r?\n$/, '');
const PRINT = 'node -p process.argv[1] --';

describe('a path in a command a message tells an author to run', () => {
  it('stays as it is where every shell reads it as one word', () => {
    for (const name of ['01-intro', '01-café/02-page.md', 'sources/a_b.md']) {
      for (const platform of ['darwin', 'linux', 'win32']) {
        assert.equal(quotedForShell(name, platform), name);
      }
    }
  });

  it('is in double quotes on Windows, for cmd and PowerShell alike', () => {
    assert.equal(quotedForShell('01-a/02-b c', 'win32'), '"01-a/02-b c"');
    assert.equal(quotedForShell("02-l'an", 'win32'), '"02-l\'an"');
    assert.equal(quotedForShell('02-100%', 'win32'), '"02-100%"');
  });

  it('keeps cmd from the variable between two `%`', () => {
    assert.equal(quotedForShell('02-a %PATH% b', 'win32'), '0"2-a %"P"ATH% b"');
  });

  it('is in single quotes for PowerShell where its double ones read a sign', () => {
    assert.equal(quotedForShell('02-$a b', 'win32'), "'02-$a b'");
    assert.equal(quotedForShell("02-`l'an’", 'win32'), "'02-`l''an’’'");
    assert.equal(quotedForShell('02-“a”', 'win32'), "'02-“a”'");
  });

  it('has `./` in front where it would be an option', () => {
    for (const platform of ['linux', 'win32']) {
      assert.equal(pathForShell('-a/01-b.md', platform), './-a/01-b.md');
      assert.equal(pathForShell('01-b.md', platform), '01-b.md');
    }
    assert.equal(pathForShell('-a b', 'linux'), "'./-a b'");
    assert.equal(pathForShell('-a b', 'win32'), '"./-a b"');
  });

  it(
    'is the same name again for a POSIX shell',
    { skip: process.platform === 'win32' && 'Windows has no sh of its own' },
    () => {
      // And two names the shells of Windows are not handed below: one with
      // signs no name there holds, and one with an accented letter.
      for (const name of [
        ...NAMES,
        '01-intro/02-*?"\\.png',
        "01-intro/02-l'école",
      ]) {
        const { stdout } = spawnSync(
          'sh',
          ['-c', `printf %s ${quotedForShell(name, 'linux')}`],
          { encoding: 'utf8' },
        );
        assert.equal(stdout, name);
      }
    },
  );

  it(
    'is the same name again for PowerShell',
    { skip: process.platform !== 'win32' && 'PowerShell is on Windows' },
    () => {
      for (const name of NAMES) {
        // Encoded, so nothing on the way there reads a quote.
        const command = PRINT.replace(/\S+\]/, "'$&'");
        const script = Buffer.from(
          `${command} ${quotedForShell(name)}`,
          'utf16le',
        ).toString('base64');
        const done = spawnSync(
          'powershell',
          ['-NoProfile', '-NonInteractive', '-EncodedCommand', script],
          { encoding: 'utf8', env },
        );
        assert.equal(said(done), name);
      }
    },
  );

  it(
    'is the same name again for cmd, but for a `$` and a backtick',
    { skip: process.platform !== 'win32' && 'cmd is on Windows' },
    () => {
      for (const name of NAMES.filter((each) => !/[$`]/.test(each))) {
        const done = spawnSync(
          'cmd',
          ['/d', '/s', '/c', `"${PRINT} ${quotedForShell(name)}"`],
          { encoding: 'utf8', env, windowsVerbatimArguments: true },
        );
        assert.equal(said(done), name);
      }
    },
  );
});
