const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');

const { quotedForShell } = require('../../lib/paths/shell');

const NAMES = [
  '01-intro/02-b c',
  "01-intro/02-l'école",
  '01-intro/02-$HOME',
  '01-intro/02-a & b (1)',
  '01-intro/02-`date`.png',
  '01-intro/02-a;b*?.png',
  '~/01-intro',
  '#1',
];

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
  });

  it(
    'is the same name again for a POSIX shell',
    { skip: process.platform === 'win32' && 'Windows has no sh of its own' },
    () => {
      for (const name of NAMES) {
        const { stdout } = spawnSync(
          'sh',
          ['-c', `printf %s ${quotedForShell(name, 'linux')}`],
          { encoding: 'utf8' },
        );
        assert.equal(stdout, name);
      }
    },
  );
});
