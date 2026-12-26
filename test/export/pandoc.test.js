const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { PageImages } = require('../../lib/export/page-images');
const {
  PAGE_FILTER,
  PAGE_READER,
  buildPandocArgs,
  exporterVariables,
  listImages,
  typstFontPaths,
} = require('../../lib/export/pandoc');

const WORD_FONTS = '/Applications/Microsoft Word.app/Contents/Resources/DFonts';

describe('buildPandocArgs', () => {
  const base = {
    input: 'in.md',
    output: 'out.pdf',
    format: 'pdf',
    filter: 'f.lua',
  };

  it('renders PDF through the Typst engine', () => {
    const args = buildPandocArgs({ ...base, template: 't.typ' });
    assert.ok(args.includes('--pdf-engine'));
    assert.strictEqual(args[args.indexOf('--pdf-engine') + 1], 'typst');
    assert.strictEqual(args[args.indexOf('--template') + 1], 't.typ');
  });

  it('names the cover logo without its folder and leaves the Typst root', () => {
    // The copy runPandoc makes lies beside the Typst source. A path with a
    // drive letter, a backslash, a space or an accent never reaches Typst.
    const folder = path.join(path.resolve('/'), 'My Course é', 'style');
    const logo = path.join(folder, 'logo.png');
    assert.deepEqual(exporterVariables({ ...base, logo }), {
      logo: 'logo.png',
    });
    const args = buildPandocArgs({ ...base, logo });
    assert.ok(!args.some((arg) => arg.includes('--root')));
    // In the exporter's defaults file like every other variable. As `-V` its
    // value went behind a `logo:` of the course's own defaults.yml, and Typst
    // was sent for a file named `mine.pnglogo.png`.
    assert.ok(!args.includes('-V'));
    assert.ok(args.includes('.coursewright/variables.yaml'));
    assert.deepEqual(exporterVariables(base), {});
    assert.ok(!buildPandocArgs(base).includes('.coursewright/variables.yaml'));
    // A Word export has no cover to put one on.
    assert.deepEqual(exporterVariables({ ...base, format: 'docx', logo }), {});
    // `--var logo=…` is the author's word, as for every other variable.
    assert.deepEqual(
      exporterVariables({ ...base, logo, variables: { logo: 'own.png' } }),
      { logo: 'own.png' },
    );
  });

  it('runs the page guard before the filter of the style', () => {
    const args = buildPandocArgs({ ...base, imageList: '/work/list.txt' });
    const filters = args.filter((_, i) => args[i - 1] === '--lua-filter');
    assert.deepEqual(filters, [PAGE_FILTER, 'f.lua']);
    assert.ok(args.includes('page-images=/work/list.txt'));
  });

  it('styles DOCX from the reference document instead', () => {
    const args = buildPandocArgs({
      ...base,
      format: 'docx',
      output: 'out.docx',
      referenceDoc: 'r.docx',
      template: 't.typ',
    });
    assert.strictEqual(args[args.indexOf('--reference-doc') + 1], 'r.docx');
    assert.ok(!args.includes('--pdf-engine'));
    assert.ok(!args.includes('--template'));
  });

  it('numbers sections only when asked, after the defaults file', () => {
    const without = buildPandocArgs({ ...base, defaultsFile: 'd.yml' });
    assert.ok(!without.includes('--number-sections'));

    const args = buildPandocArgs({
      ...base,
      defaultsFile: 'd.yml',
      numberSections: true,
    });
    assert.ok(args.includes('--number-sections'));
    // Later than --defaults, or its `number-sections: false` would win.
    assert.ok(args.indexOf('--number-sections') > args.indexOf('--defaults'));
  });

  it('names the writer for each format instead of letting pandoc guess', () => {
    const pdf = buildPandocArgs({ ...base });
    assert.strictEqual(pdf[pdf.indexOf('-t') + 1], 'typst');
    const docx = buildPandocArgs({
      ...base,
      format: 'docx',
      output: 'out.docx',
    });
    assert.strictEqual(docx[docx.indexOf('-t') + 1], 'docx');
  });

  it('names the writer and the output after the defaults file', () => {
    // Pandoc takes its options in order, so a `to:` or an `output-file:` in a
    // course's own defaults.yml won over an option that stood before the file.
    const args = buildPandocArgs({ ...base, defaultsFile: 'defaults.yml' });
    for (const option of ['-t', '-o']) {
      assert.ok(args.indexOf(option) > args.lastIndexOf('--defaults'), option);
    }
    assert.strictEqual(args[args.indexOf('-o') + 1], base.output);
  });

  it('refuses an output whose extension does not match the format', () => {
    // pandoc would write typst source to a PDF-less name, or HTML to a
    // DOCX-less one before the writer was explicit.
    assert.throws(
      () => buildPandocArgs({ ...base, output: 'out' }),
      /must end in \.pdf/,
    );
    assert.throws(
      () => buildPandocArgs({ ...base, format: 'docx', output: 'out.pdf' }),
      /must end in \.docx/,
    );
    assert.doesNotThrow(() => buildPandocArgs({ ...base, output: 'OUT.PDF' }));
  });

  it('reads the pages as it does whatever the defaults file names', () => {
    // Pandoc applies its options in order.
    const args = buildPandocArgs({ ...base, defaultsFile: 'defaults.yml' });
    assert.ok(args.indexOf('-f') > args.indexOf('--defaults'));
    assert.equal(args[args.indexOf('-f') + 1], PAGE_READER);
    assert.equal(args.filter((arg) => arg === '-f').length, 1);
  });

  it("lets the defaults file overrule the contents page's depth", () => {
    // Pandoc applies its options in order.
    const args = buildPandocArgs({
      ...base,
      defaultsFile: 'defaults.yml',
      tocDepth: 3,
    });
    const depth = args.indexOf('--toc-depth');
    assert.strictEqual(args[depth + 1], '3');
    assert.ok(depth < args.indexOf('--defaults'));
  });

  it('passes the variables in a defaults file', () => {
    // After the style's own, because the last defaults file wins. `-V` would
    // put its value behind the one that file has: `papersize=us-lettera5`.
    const args = buildPandocArgs({
      ...base,
      defaultsFile: 'defaults.yml',
      variables: { fontsize: '12pt', margin: { rest: '2cm' } },
    });
    const defaults = args.filter((_, i) => args[i - 1] === '--defaults');
    assert.deepStrictEqual(defaults, [
      'defaults.yml',
      '.coursewright/variables.yaml',
    ]);
    assert.ok(!args.some((arg) => /^(margin|fontsize)=/.test(arg)));
    assert.ok(!buildPandocArgs(base).includes('--defaults'));
  });
});

describe('listImages', () => {
  /** The list as page-content.lua reads it back. */
  const read = (list) => {
    const [mark, ...rest] = list.split('\n');
    const pairs = rest.join('\n').matchAll(/([^\n]+)\n([^\n]+)/g);
    return { mark, images: [...pairs].map(([, name, file]) => [name, file]) };
  };

  it('has the mark, and two lines for each image, its name and its file', () => {
    const images = new PageImages([
      ['course/01-a/_files/a.png', path.resolve('/p/course/01-a/_files/a.png')],
      [
        'course/01-a/_files/b c.png',
        path.resolve('/p/course/01-a/_files/b c.png'),
      ],
    ]);
    assert.deepEqual(read(listImages(images)), {
      mark: images.mark,
      images: [...images].map(([name, file]) => [
        name,
        file.split(path.sep).join('/'),
      ]),
    });
    const none = new PageImages();
    assert.equal(listImages(none), none.mark);
  });

  it('has another mark for every export, and refuses a list without one', () => {
    assert.match(new PageImages().mark, /^export-[0-9a-f]{16}\/$/);
    assert.notEqual(new PageImages().mark, new PageImages().mark);
    assert.throws(() => listImages(new Map()), /has no mark/);
  });

  it('refuses a path that is no line of its own', () => {
    // Listed, the second line of the first image would be the name of the
    // second, and that name would stand for any file the line after it says.
    for (const [name, file] of [
      ['course/01-a/_files/x\ncourse/evil.png', '/p/course/01-a/_files/x'],
      ['course/01-a/_files/x', '/p/course/01-a/_files/x\n/etc/hosts'],
      ['course/01-a/_files/x\r', '/p/course/01-a/_files/x'],
      ['', '/p/course/01-a/_files/x'],
      ['course/01-a/_files/x', ''],
    ]) {
      assert.throws(
        () => listImages(new PageImages([[name, file]])),
        /has to be one line/,
        JSON.stringify([name, file]),
      );
    }
  });
});

describe('typstFontPaths', () => {
  const none = () => false;
  const all = () => true;

  it('returns nothing when the style ships no fonts and Office is absent', () => {
    const dirs = typstFontPaths(null, {
      platform: 'darwin',
      exists: none,
      existing: '',
    });
    assert.deepStrictEqual(dirs, []);
  });

  it('returns the style fonts directory on its own', () => {
    const dirs = typstFontPaths('/style/fonts', {
      platform: 'linux',
      exists: none,
      existing: '',
    });
    assert.deepStrictEqual(dirs, ['/style/fonts']);
  });

  it('adds the Office bundles on macOS, style directory first', () => {
    const dirs = typstFontPaths('/style/fonts', {
      platform: 'darwin',
      exists: (p) => p === WORD_FONTS,
      existing: '',
    });
    assert.deepStrictEqual(dirs, ['/style/fonts', WORD_FONTS]);
  });

  it('finds the Office bundles even when the style ships no fonts', () => {
    const dirs = typstFontPaths(null, {
      platform: 'darwin',
      exists: (p) => p === WORD_FONTS,
      existing: '',
    });
    assert.deepStrictEqual(dirs, [WORD_FONTS]);
  });

  // Windows Office installs into C:\Windows\Fonts, which Typst already scans.
  it('adds nothing of its own off macOS', () => {
    for (const platform of ['win32', 'linux']) {
      const dirs = typstFontPaths('/style/fonts', {
        platform,
        exists: all,
        existing: '',
      });
      assert.deepStrictEqual(dirs, ['/style/fonts'], platform);
    }
  });

  it("keeps the user's own TYPST_FONT_PATHS, last", () => {
    const existing = ['/mine/a', '/mine/b'].join(path.delimiter);
    const dirs = typstFontPaths('/style/fonts', {
      platform: 'linux',
      exists: none,
      existing,
    });
    assert.deepStrictEqual(dirs, ['/style/fonts', '/mine/a', '/mine/b']);
  });

  it('ignores empty entries in TYPST_FONT_PATHS', () => {
    const existing = ['', '/mine/a', ''].join(path.delimiter);
    const dirs = typstFontPaths(null, {
      platform: 'linux',
      exists: none,
      existing,
    });
    assert.deepStrictEqual(dirs, ['/mine/a']);
  });
});

/**
 * `runPandoc` with a stand-in for pandoc on the PATH: a shell script that
 * writes down what it was started with and in, and then does what the test
 * asks of it. Each run is a process of its own, because one of them is
 * interrupted. Nowhere without a shell to run the stand-in; what pandoc itself
 * does in that folder is `npm run test:export`.
 */
describe(
  'runPandoc',
  {
    skip:
      process.platform === 'win32' &&
      'the stand-in for pandoc is a shell script',
  },
  () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw run é '));
    const sha1 = (text) => crypto.createHash('sha1').update(text).digest('hex');
    after(() => fs.rmSync(root, { recursive: true, force: true }));
    const bin = path.join(root, 'bin');
    const temp = path.join(root, 'temp');
    const style = path.join(root, 'style');
    const seen = path.join(root, 'seen.txt');
    for (const dir of [bin, temp, style]) fs.mkdirSync(dir);
    fs.writeFileSync(path.join(style, 'logo.png'), 'LOGO');
    fs.writeFileSync(path.join(style, 'template.typ'), 'TEMPLATE');
    // Two files of the style's own, under the names the exporter's have.
    fs.writeFileSync(path.join(style, 'variables.yaml'), 'THEIR VARIABLES\n');
    fs.writeFileSync(path.join(style, 'page-images.txt'), 'THEIR IMAGES\n');
    fs.writeFileSync(
      path.join(bin, 'pandoc'),
      [
        '#!/bin/sh',
        // Until a signal ends it, as pandoc ends on one; a minute at most, so
        // that a run nobody passes the signal on to still ends. On a busy
        // machine the signal took longer than the five seconds this once had.
        // Before anything else, with none but the shell's own commands ahead of
        // `sleep`: a shell that gets SIGINT while a program it started runs
        // (`ls`, `cat`) goes on when that one ends well, and the signal is lost.
        '[ "$CW_TEST_DOES" != wait ] || { : > "$CW_TEST_SEEN.waits"; exec sleep 60; }',
        '{ pwd; echo "--files"; ls; echo "--theirs"; cat variables.yaml page-images.txt; ' +
          'echo "--images"; cat .coursewright/page-images.txt; echo; ' +
          'echo "--variables"; cat .coursewright/variables.yaml; echo; ' +
          'for f in .coursewright/*.typ; do [ ! -e "$f" ] || { echo "--template"; cat "$f"; echo; }; done; ' +
          'echo "--logo"; cat logo.png; echo; echo "--arguments"; echo "$@"; ' +
          '} > "$CW_TEST_SEEN"',
        'case "$CW_TEST_DOES" in',
        '  fail) exit 43 ;;',
        // As Typst does, which has the copy pandoc made of the image.
        `  image) echo "error: no image" >&2; echo " media-1/${sha1('LOGO')}.png" >&2; ` +
          'exit 43 ;;',
        'esac',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const library = (name) =>
      JSON.stringify(path.join(__dirname, '../../lib/export', name));
    // With CW_TEST_LATE the program that runs pandoc gets no further than having
    // started it until the test has sent its signal, as on a busy machine. With
    // CW_TEST_EARLY it gets no further than having made its folder.
    const driver = `
      if (process.env.CW_TEST_EARLY) {
        const fs = require('fs');
        const { mkdtempSync } = fs;
        fs.mkdtempSync = (...args) => {
          const made = mkdtempSync(...args);
          fs.writeFileSync(process.env.CW_TEST_SEEN + '.waits', '');
          const clock = new Int32Array(new SharedArrayBuffer(4));
          while (!fs.existsSync(process.env.CW_TEST_EARLY)) {
            Atomics.wait(clock, 0, 0, 20);
          }
          return made;
        };
      }
      if (process.env.CW_TEST_LATE) {
        const childProcess = require('child_process');
        const { spawn } = childProcess;
        childProcess.spawn = (...args) => {
          const child = spawn(...args);
          const clock = new Int32Array(new SharedArrayBuffer(4));
          while (!require('fs').existsSync(process.env.CW_TEST_LATE)) {
            Atomics.wait(clock, 0, 0, 20);
          }
          return child;
        };
      }
      const { runPandoc } = require(${library('pandoc')});
      const { PageImages } = require(${library('page-images')});
      runPandoc({
        input: 'in.md',
        output: 'out.pdf',
        format: 'pdf',
        logo: ${JSON.stringify(path.join(style, 'logo.png'))},
        template: process.env.CW_TEST_DOES === 'share'
          ? ${JSON.stringify(`/${path.join(style, 'template.typ')}`)}
          : ${JSON.stringify(path.join(style, 'template.typ'))},
        styleFiles: new Map(
          ['logo.png', 'variables.yaml', 'page-images.txt'].map((name) => [
            name,
            require('path').join(${JSON.stringify(style)}, name),
          ]),
        ),
        variables: { fontsize: '12pt', margin: { rest: '2cm' } },
        images: new PageImages([
          ['course/a.png', '/p/course/a.png'],
          ['course/b c.png', '/p/course/b c.png'],
          ...(process.env.CW_TEST_DOES === 'share'
            ? [['course/shared.png', ${JSON.stringify(`/${path.join(style, 'logo.png')}`)}]]
            : []),
          ...(process.env.CW_TEST_DOES === 'image'
            ? [['course/é.png', ${JSON.stringify(path.join(style, 'logo.png'))}]]
            : []),
        ]),
      }).then(
        () => console.log('resolved'),
        (err) => console.log('rejected: ' + err.message),
      );
    `;

    /**
     * Run it, and resolve with what the driver printed and how it ended.
     *
     * @param {string} does - What the stand-in does.
     * @param {string} [interrupt] - The signal to send once the stand-in waits.
     * @param {'CW_TEST_LATE'|'CW_TEST_EARLY'} [held] - Where the driver is kept
     *   until the signal is sent: starting pandoc, or with its folder just made,
     *   which is then the moment the signal is sent at.
     */
    function run(does, interrupt, held) {
      const sent = `${seen}.sent`;
      for (const file of [seen, `${seen}.waits`, sent])
        fs.rmSync(file, { force: true });
      // What another case left behind is the failure of that one.
      fs.rmSync(temp, { recursive: true, force: true });
      fs.mkdirSync(temp);
      return new Promise((resolve) => {
        const child = spawn(process.execPath, ['-e', driver], {
          env: {
            ...process.env,
            PATH: `${bin}${path.delimiter}${process.env.PATH}`,
            TMPDIR: temp,
            CW_TEST_SEEN: seen,
            CW_TEST_DOES: does,
            ...(held && { [held]: sent }),
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        let err = '';
        child.stdout.on('data', (chunk) => (out += chunk));
        child.stderr.on('data', (chunk) => (err += chunk));
        child.on('close', (code, signal) =>
          resolve({ out, err, code, signal }),
        );
        if (interrupt) {
          // Once the stand-in waits, so that there is a folder to leave
          // behind and no command of its own that the signal would end.
          const poll = setInterval(() => {
            if (!fs.existsSync(`${seen}.waits`)) return;
            clearInterval(poll);
            child.kill(interrupt);
            fs.writeFileSync(sent, '');
          }, 20);
        }
      });
    }

    it('runs pandoc in a folder that holds what Typst may read', async () => {
      const { out } = await run('pass');
      assert.equal(out.trim(), 'resolved');
      const [folder, ...parts] = fs
        .readFileSync(seen, 'utf8')
        .split(/^--\w+\n/m)
        .map((part) => part.trim());
      const [files, theirs, images, variables, logo, args] = parts;
      assert.equal(path.dirname(folder), fs.realpathSync(temp));
      // The style's files and nothing else that shows: the exporter's own are
      // in a folder no style file can be named after.
      assert.deepEqual(files.split('\n'), [
        'logo.png',
        'page-images.txt',
        'variables.yaml',
      ]);
      assert.equal(theirs, 'THEIR VARIABLES\nTHEIR IMAGES');
      assert.deepEqual(JSON.parse(variables), {
        variables: {
          logo: 'logo.png',
          fontsize: '12pt',
          margin: { rest: '2cm' },
        },
      });
      assert.match(args, / --defaults \.coursewright\/variables\.yaml /);
      assert.match(images, /^export-[0-9a-f]+\/\n/);
      assert.deepEqual(images.split('\n').slice(1), [
        'course/a.png',
        '/p/course/a.png',
        'course/b c.png',
        '/p/course/b c.png',
      ]);
      assert.equal(logo, 'LOGO');
      assert.doesNotMatch(args, / -V /);
      assert.match(
        args,
        / --metadata page-images=\.coursewright\/page-images\.txt /,
      );
      assert.deepEqual(fs.readdirSync(temp), []);
    });

    it('removes the folder when pandoc fails', async () => {
      const { out } = await run('fail');
      assert.equal(out.trim(), 'rejected: pandoc exited with code 43.');
      assert.deepEqual(fs.readdirSync(temp), []);
    });

    it('passes on what pandoc says, and names the image it is about', async () => {
      const { out, err } = await run('image');
      assert.match(err, /^error: no image\n media-1\/[0-9a-f]{40}\.png$/m);
      assert.match(
        out,
        /^rejected: pandoc exited with code 43\. Typst cannot use the image course\/é\.png: no image\./,
      );
    });

    it('hands on copies of what is on a network share', async () => {
      const { out } = await run('share');
      assert.equal(out.trim(), 'resolved');
      const text = fs.readFileSync(seen, 'utf8');
      const listed = text.match(/^course\/shared\.png\n(.*)$/m)[1];
      const [, template] = text.match(/ --template (.*)$/m);
      // Never `//…`, which pandoc fetches from a server of that name.
      for (const file of [listed, template]) {
        assert.match(file, /^\/[^/].*\/\.coursewright\//);
      }
      assert.match(text, /^--template\nTEMPLATE$/m);
      assert.deepEqual(fs.readdirSync(temp), []);
    });

    for (const signal of ['SIGINT', 'SIGTERM']) {
      for (const [when, held] of [
        ['', undefined],
        [' while it is starting pandoc', 'CW_TEST_LATE'],
        [' while it is filling the folder', 'CW_TEST_EARLY'],
      ]) {
        it(`removes the folder when the export is stopped by ${signal}${when}`, async () => {
          const ended = await run('wait', signal, held);
          assert.equal(
            ended.out.trim(),
            `rejected: pandoc was stopped by ${signal}.`,
            JSON.stringify(ended),
          );
          assert.deepEqual(fs.readdirSync(temp), []);
        });
      }
    }
  },
);
