const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { cdLine } = require('../../lib/project/cd-line');
const { tempDir } = require('../helpers/temp-dir');

const WINDOWS = process.platform === 'win32';

/** The line for a folder with this login shell, on a system that has it. */
const inShell = (folder, shell) =>
  cdLine(folder, { platform: 'darwin', env: { SHELL: shell } });
const onWindows = (folder, env = {}, cwd = 'C:\\Users\\sam') =>
  cdLine(folder, { platform: 'win32', env, cwd });

describe('the line that goes to a folder', () => {
  it('is bare for a plain name, and quoted for one a shell would split', () => {
    for (const shell of ['/bin/zsh', '/bin/tcsh', '/opt/bin/fish', undefined]) {
      assert.equal(inShell('web', shell), 'cd web');
      assert.equal(inShell('één', shell), 'cd één');
      assert.equal(inShell('/a/b.c/web_1', shell), 'cd /a/b.c/web_1');
      assert.equal(inShell('my course', shell), 'cd "my course"');
      assert.equal(inShell("l'algèbre", shell), 'cd "l\'algèbre"');
      assert.equal(inShell('R&D; (2)', shell), 'cd "R&D; (2)"');
    }
    assert.equal(onWindows('C:\\Users\\sam\\web'), 'cd C:\\Users\\sam\\web');
    assert.equal(onWindows('my course'), 'cd "my course"');
    assert.equal(onWindows("l'algèbre (2)"), 'cd "l\'algèbre (2)"');
    assert.equal(onWindows('50% wow!'), 'cd "50% wow!"');
  });

  it('quotes what a shell reads inside double quotes as that shell does', () => {
    for (const [name, posix, csh, fish] of [
      ['a$HOME', "'a$HOME'", "'a$HOME'", "'a$HOME'"],
      ['a`id`', "'a`id`'", "'a`id`'", "'a`id`'"],
      ['a "b"', `'a "b"'`, `'a "b"'`, `'a "b"'`],
      ['a\\b', "'a\\b'", "'a\\b'", "'a\\\\b'"],
      ["a$'b", "'a$'\\''b'", "'a$'\\''b'", "'a$\\'b'"],
      ['wow!!', "'wow!!'", "'wow\\!\\!'", "'wow!!'"],
    ]) {
      for (const shell of ['/bin/sh', '/bin/bash', '/bin/zsh', '/bin/ksh']) {
        assert.equal(inShell(name, shell), `cd ${posix}`, shell);
      }
      assert.equal(inShell(name, '/bin/csh'), `cd ${csh}`);
      assert.equal(inShell(name, '/bin/tcsh'), `cd ${csh}`);
      assert.equal(inShell(name, '/usr/local/bin/fish'), `cd ${fish}`);
      // A shell whose rules this does not know, and none named.
      assert.equal(inShell(name, '/opt/bin/nu'), null);
      assert.equal(inShell(name, undefined), null);
    }
  });

  it('keeps a name from being read as an option or a place of its own', () => {
    for (const name of ['-dash', '-', '+1', '~', '~root', '=ls', '%self']) {
      const line = inShell(name, '/bin/zsh');
      assert.ok([`cd ./${name}`, `cd "./${name}"`].includes(line), line);
      const there = onWindows(name);
      assert.ok([`cd .\\${name}`, `cd ".\\${name}"`].includes(there), there);
    }
  });

  it('is none on Windows for a name cmd and PowerShell read differently', () => {
    // Nothing in the environment says which of the two it is, so the line has
    // to be right in both. In PowerShell a `$`, a backtick and a curly double
    // quote work inside double quotes, and brackets are a pattern; cmd fills
    // in `%NAME%` there.
    for (const name of [
      'a$HOME',
      'a`b',
      'say \u201Chi\u201D',
      'a[1]',
      '%USERNAME%',
      'a%b%c',
    ]) {
      assert.equal(onWindows(name), null, name);
      assert.equal(
        onWindows(name, { ComSpec: 'C:\\Windows\\system32\\cmd.exe' }),
        null,
        name,
      );
    }
    // A comma makes a list of a bare name in PowerShell.
    assert.equal(onWindows('a,b'), 'cd "a,b"');
  });

  it('is the one of Git Bash where that says so', () => {
    const env = { SHELL: 'C:\\Program Files\\Git\\usr\\bin\\bash.exe' };
    assert.equal(onWindows('a$HOME', env), "cd 'a$HOME'");
    assert.equal(onWindows('C:\\up\\web', env), 'cd C:/up/web');
    assert.equal(onWindows('-a b', env), 'cd "./-a b"');
    assert.equal(onWindows('a[1]', { SHELL: '/usr/bin/bash' }), 'cd "a[1]"');
  });

  it('is none on Windows for a folder on another drive or on a share', () => {
    // cmd keeps a folder for each drive: `cd D:\web` from C: sets the one of
    // D: and stays where it is. It takes no share for a folder at all.
    // PowerShell goes to both, so no `cd` is right in the two.
    assert.equal(onWindows('D:\\courses\\web'), null);
    assert.equal(onWindows('D:\\courses\\my web'), null);
    assert.equal(onWindows('\\\\server\\share\\web'), null);
    assert.equal(onWindows('C:\\courses\\web', {}, 'D:\\'), null);
    // The same drive under another case, and a folder from where the shell is.
    assert.equal(onWindows('c:\\courses\\web'), 'cd c:\\courses\\web');
    assert.equal(
      onWindows('C:\\courses\\web', {}, 'c:\\'),
      'cd C:\\courses\\web',
    );
    assert.equal(onWindows('web', {}, 'D:\\courses'), 'cd web');
    assert.equal(onWindows('sub\\my web', {}, 'D:\\'), 'cd "sub\\my web"');
    // A share from a folder on that share: only PowerShell can be there.
    assert.equal(
      onWindows('\\\\server\\share\\web', {}, '\\\\SERVER\\share\\a'),
      'cd \\\\server\\share\\web',
    );
    // Git Bash goes to another drive with `cd`.
    const env = { SHELL: 'C:\\Program Files\\Git\\usr\\bin\\bash.exe' };
    assert.equal(onWindows('D:\\courses\\web', env), 'cd D:/courses/web');
    // Elsewhere there are no drives, whatever the folder looks like.
    for (const cwd of ['/home/sam', 'C:\\Users\\sam']) {
      assert.equal(
        cdLine('/mnt/d/web', {
          platform: 'linux',
          env: { SHELL: '/bin/bash' },
          cwd,
        }),
        'cd /mnt/d/web',
      );
    }
  });

  it('is none for a name with a character that is shown as an escape', () => {
    for (const name of ['a\nb', 'a\tb', 'a\u202Eb', 'a\u001Bb']) {
      assert.equal(inShell(name, '/bin/zsh'), null, JSON.stringify(name));
      assert.equal(onWindows(name), null, JSON.stringify(name));
    }
  });
});

/** Names that mean something to one shell or another. */
const NAMES = [
  'web',
  'my course',
  "l'algebre",
  'say "hi"',
  'a$HOME',
  '$(touch ran)',
  '`touch ran`',
  'a\\b',
  'a\\',
  '-dash',
  '-P',
  '-',
  '+1',
  '~',
  '~root',
  '=ls',
  'wow!!',
  'a!b $x',
  'a;touch ran',
  'a&b',
  'a|b',
  'a (b)',
  'a*b',
  'a[1]',
  '#x',
  '50%',
  '%HOME%',
  '%self',
  "it's $5",
  'a,b',
  '{a,b}',
  '<x>',
  '@x',
  ' x ',
];

/** tcsh stops at once over a colour in `LSCOLORS` that it does not know. */
const shellEnv = { ...process.env };
delete shellEnv.LSCOLORS;

/** A shell: its `SHELL`, and how it runs a line and then prints the mark. */
const SHELLS = WINDOWS
  ? [
      {
        name: 'cmd.exe',
        run: (line, cwd) =>
          spawnSync('cmd.exe', ['/d', '/s', '/c', `"${line}&& type mark"`], {
            cwd,
            encoding: 'utf8',
            windowsVerbatimArguments: true,
          }),
      },
      {
        name: 'powershell.exe',
        run: (line, cwd) =>
          spawnSync(
            'powershell.exe',
            [
              '-NoProfile',
              '-NonInteractive',
              '-EncodedCommand',
              Buffer.from(`${line}; Get-Content mark`, 'utf16le').toString(
                'base64',
              ),
            ],
            { cwd, encoding: 'utf8' },
          ),
      },
    ]
  : ['sh', 'dash', 'bash', 'zsh', 'ksh', 'csh', 'tcsh', 'fish'].map((name) => ({
      name,
      env: { SHELL: `/bin/${name}` },
      run: (line, cwd) =>
        spawnSync(name, ['-c', `${line} && cat mark`], {
          cwd,
          env: shellEnv,
          encoding: 'utf8',
        }),
    }));

describe('the line, typed into a shell', () => {
  for (const { name: shell, env = {}, run } of SHELLS) {
    it(`goes there in ${shell}, and runs nothing else`, (t) => {
      const dir = tempDir('cw-cd-line-');
      fs.writeFileSync(path.join(dir, 'mark'), 'the folder above');
      if (run('cd .', dir).error) return t.skip(`no ${shell} here`);
      let gone = 0;
      for (const name of NAMES) {
        if (WINDOWS && (/["\\*|<>]/.test(name) || / $/.test(name))) continue;
        const line = cdLine(name, { env });
        if (line === null) {
          assert.ok(WINDOWS, `${shell} has a rule for ${name}`);
          continue;
        }
        fs.mkdirSync(path.join(dir, name));
        fs.writeFileSync(path.join(dir, name, 'mark'), `in ${name}`);
        const result = run(line, dir);
        assert.equal(result.stdout.trim(), `in ${name}`.trim(), line);
        gone += 1;
      }
      assert.ok(gone > 10, String(gone));
      assert.ok(!fs.existsSync(path.join(dir, 'ran')), 'a name was run');
    });
  }
});
