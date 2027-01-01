const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/**
 * Where the project keeps its own JavaScript. Directories rather than a file
 * list, so a module written tomorrow is covered the day it is written.
 *
 * `vscode` holds the VS Code extension. The dot rule below filters the
 * entries *inside* a directory being walked, never a root handed in, so a
 * root with a leading dot would still be walked if one is ever added here.
 */
const DIR_ROOTS = ['lib', 'cli', 'src', 'test', 'vscode'];

/** Nothing here is ours, and `node_modules` alone is most of the disk. */
const NOT_OURS = new Set(['node_modules', 'build', 'dist']);

/** Every `.js` file under `dir`, minus the trees nobody here wrote. */
function jsFilesIn(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    // A leading dot covers `.docusaurus`, `.cache-loader` and the rest of the
    // generated trees in one rule, and they are all gitignored.
    if (entry.name.startsWith('.') || NOT_OURS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) jsFilesIn(full, found);
    else if (entry.name.endsWith('.js')) found.push(full);
  }
  return found;
}

/**
 * The repo root's own `.js` files — `docusaurus.config.js` and friends —
 * without descending, since every directory worth walking is a root already.
 * Read off the directory rather than listed by name, so a config added next
 * year is covered without anyone remembering this file.
 */
function rootConfigs() {
  return fs
    .readdirSync(ROOT, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
    .map((entry) => path.join(ROOT, entry.name));
}

/** The offenders, as `path:line`, so a failure says where to look. */
function nulBytesIn(files, relativeTo) {
  const offenders = [];
  for (const file of files) {
    const bytes = fs.readFileSync(file);
    const at = bytes.indexOf(0);
    if (at === -1) continue;
    const line = bytes.subarray(0, at).toString('utf8').split('\n').length;
    offenders.push(`${path.relative(relativeTo, file)}:${line}`);
  }
  return offenders;
}

describe('the project source', () => {
  it('carries no NUL byte in any JavaScript file', () => {
    // A NUL is invisible in an editor and harmless at runtime, and it makes
    // `grep` and `file` read the whole file as binary. Neither says so: grep
    // prints nothing and exits 1, exactly as it does for a file that genuinely
    // holds no match. The file quietly stops being searchable, and the next
    // person loses an afternoon to it. `lib/sync/rename-detect.js` carried one
    // for nine commits, written as the byte itself where `\0` was meant, and
    // every recursive grep over `lib/` in that window skipped the file without
    // saying so.
    const byRoot = new Map(
      DIR_ROOTS.map((dir) => [dir, jsFilesIn(path.join(ROOT, dir))]),
    );
    byRoot.set('.', rootConfigs());

    // A root that walks nothing would pass the real assertion below in silence,
    // which is the one way this guard rots into a no-op. So every root has to
    // prove it found something.
    for (const [dir, walked] of byRoot) {
      assert.ok(walked.length > 0, `${dir} contributed no .js file`);
    }

    const files = [...byRoot.values()].flat();

    // A floor on the whole walk, for what the per-root check cannot see: a walk
    // that still returns something from every root but far less than the tree
    // holds — an exclusion grown too broad, or a filter that stopped matching
    // most files. Deliberately well under the real count — 128 as this was
    // written — so adding or deleting a file never drags it along behind.
    assert.ok(
      files.length > 100,
      `only ${files.length} files walked; the walk is broken, not the tree`,
    );

    const offenders = nulBytesIn(files, ROOT);
    assert.deepEqual(
      offenders,
      [],
      `NUL byte in ${offenders.join(', ')} — write \\0 instead, or grep and ` +
        'file will treat the whole file as binary',
    );
  });

  it('reads frontmatter through one module only', () => {
    // C-03: gray-matter runs a `---js` block as code. lib/convert/frontmatter.js
    // refuses such a block before it parses one, so a second direct caller
    // would be a reader without the guard. Tests are free to use it.
    const files = ['lib', 'cli', 'src', 'vscode', 'scripts']
      .flatMap((dir) => jsFilesIn(path.join(ROOT, dir)))
      .concat(rootConfigs());
    const callers = files
      .filter((file) =>
        /require\(\s*['"](@11ty\/)?gray-matter['"]\s*\)/.test(
          fs.readFileSync(file, 'utf8'),
        ),
      )
      .map((file) => path.relative(ROOT, file).split(path.sep).join('/'));
    assert.deepEqual(callers, ['lib/convert/frontmatter.js']);
  });

  it('would catch a NUL byte if one were reintroduced', () => {
    // The guard above passes on a clean tree whether it works or not, so it
    // gets its own fixture: a file with the defect in it, scanned the same way.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nul-fixture-'));
    try {
      fs.writeFileSync(path.join(dir, 'clean.js'), 'const a = 1;\n');
      fs.writeFileSync(
        path.join(dir, 'poisoned.js'),
        'const sep = 1;\nconst key = `a\0b`;\n',
      );

      assert.deepEqual(nulBytesIn(jsFilesIn(dir), dir), ['poisoned.js:2']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * One reader of a `file_ref`, `lib/paths/file-ref.js`: a backslash in one
 * stands between two folders on every system. When the sync read it that way
 * and `validate` and `movetomodule-item` each in their own, a file could be
 * planned under one path and checked or carried under another.
 */
describe('a `file_ref`', () => {
  const READER = 'lib/paths/file-ref.js';
  /**
   * Code that takes the key from a frontmatter, `.file_ref` or a destructuring
   * wherever one stands (a declaration, a parameter, the head of a loop), not a
   * sentence about it.
   */
  const READS = /\.file_ref\b|\bfile_ref:\s*\w+\s*[,}=]/;
  /** An object that is written with one: the frontmatter, and the key anew. */
  const WRITES = /\{\s*\.\.\.\w+,\s*file_ref:\s*\w+\s*,?\s*\}/g;
  const reads = (text) => READS.test(text.replace(WRITES, ''));
  const REQUIRES =
    /require\(\s*['"](?:\.\.?\/)+(?:lib\/)?paths\/file-ref['"]\s*\)/;
  const NAMED = /\b(?:file_ref|fileRef)\b/;
  /** One that the reader took, whose answer is a path like any other. */
  const THROUGH =
    /\b(?:fileRefOnDisk|fileRefUnderCourse|refFromFolder)\([^()]*\)/g;
  const CALL =
    /\bpath(?:\.posix|\.win32)?\s*\.\s*(?:join|resolve|normalize|basename|dirname|relative)\(/g;
  const SPLIT =
    /\b(?:file_ref|fileRef)\s*\)?\s*\.(?:split|replace|replaceAll)\(/;
  /** Whether one is joined to a folder, or taken apart, in this code. */
  const isByHand = (text) =>
    SPLIT.test(text) ||
    [...text.matchAll(CALL)].some(({ index, 0: call }) => {
      // The call, to the bracket that closes it.
      let depth = 1;
      let end = index + call.length;
      for (; end < text.length && depth > 0; end++) {
        if (text[end] === '(') depth++;
        if (text[end] === ')') depth--;
      }
      return NAMED.test(text.slice(index, end).replace(THROUGH, ''));
    });
  const code = (file) =>
    fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(?:\*|\/\/|\/\*)/.test(line))
      .join('\n');
  const sources = () =>
    ['lib', 'cli', 'src', 'scripts']
      .flatMap((dir) => jsFilesIn(path.join(ROOT, dir)))
      .map((file) => ({
        name: path.relative(ROOT, file).split(path.sep).join('/'),
        text: code(file),
      }))
      .filter(({ name }) => name !== READER);

  it('is read through one module by every file that takes one', () => {
    const own = sources()
      .filter(({ text }) => reads(text) && !REQUIRES.test(text))
      .map(({ name }) => name)
      .sort();
    assert.deepEqual(own, []);
  });

  it('is joined to a folder in no file that reads it through that module', () => {
    const byHand = sources()
      .filter(({ text }) => REQUIRES.test(text) && isByHand(text))
      .map(({ name }) => name);
    assert.deepEqual(byHand, []);
  });

  it('would be caught where one is joined or split by hand', () => {
    // The two above pass on a clean tree whether they work or not.
    const caught = [
      'path.posix.join(path.posix.dirname(rel), toPosixPath(data.file_ref))',
      'path.posix\n  .normalize(\n    path.posix.join(\n      path.posix.dirname(page),\n      toPosixPath(data.file_ref),\n    ),\n  )',
      'path.resolve(path.dirname(wrapper), fileRef)',
      "fileRef.split('/').pop()",
      "(data.file_ref).replace(/\\\\/g, '/')",
    ];
    const passed = [
      'fileRefOnDisk(absolute, data.file_ref) === path.resolve(binaryPath)',
      'fileRefUnderCourse(itemPath, fileRef)',
      'path.join(courseDir, rel); note(data.file_ref)',
      'path.resolve(binaryPath) === fileRefOnDisk(absolute, data.file_ref)',
      'path.relative(ctx.courseDir, fileRefOnDisk(absolute, fileRef))',
      '`file_ref ${visible(frontmatter.file_ref)}`',
    ];
    assert.deepEqual(
      caught.filter((line) => !isByHand(line)),
      [],
    );
    assert.deepEqual(
      passed.filter((line) => isByHand(line)),
      [],
    );
    for (const taken of [
      'const { file_ref: ref } = data;',
      "const { file_ref: ref = '' } = data;",
      'const { file_ref: ref, meta: { a } } = data;',
      '({ file_ref: ref }) => ref',
      '({ file_ref: ref }, index) => ref',
      'function name({ file_ref: ref }, options) {',
      'for (const { file_ref: ref } of wrappers) {',
      'if (!frontMatter.file_ref) return;',
      'write({ ...data, file_ref: next }, body); data.file_ref',
    ]) {
      assert.ok(reads(taken), taken);
    }
    for (const other of [
      'write({ ...data, file_ref: next }, body)',
      "'names no file_ref, so'",
    ]) {
      assert.ok(!reads(other), other);
    }
    assert.match("require('../lib/paths/file-ref')", REQUIRES);
    assert.match("require('../paths/file-ref')", REQUIRES);
  });
});

/**
 * The Canvas seam, as `npm run lint` holds it: a core file may not require
 * `lib/canvas/`, `lib/sync/` or `cli/canvas/` (`docs/architecture.md`, "The
 * Canvas Seam"). The rule is a selector in `eslint.config.js`, which passes on
 * a clean tree whether it works or not, so it is run here over code that
 * crosses the boundary and code that only looks as if it does. Each snippet is
 * linted as if it sat at the path given; no file is written.
 */
describe('the Canvas seam', () => {
  const { ESLint } = require('eslint');
  const eslint = new ESLint({ cwd: ROOT });

  /** The lines of `code` the seam rule reports, were it the file at `file`. */
  async function crossings(file, code) {
    const [result] = await eslint.lintText(code, {
      filePath: path.join(ROOT, file),
    });
    return result.messages
      .filter(
        (message) =>
          message.ruleId === 'no-restricted-syntax' &&
          /Canvas zone/.test(message.message),
      )
      .map((message) => message.line);
  }

  const CORE_FILES = [
    'cli/export.js',
    'lib/convert/relink.js',
    'lib/project/hash.js',
    'src/plugins/remark-reference-item.js',
    'scripts/publish-starter.js',
  ];

  it('fails a core file that requires the zone, however it spells the path', async () => {
    const code = [
      "require('../lib/sync/state');",
      "require('../../lib/canvas/client');",
      "require('../sync/state');",
      "require('./canvas');",
      "require('./canvas/sync');",
      "require('../sync');",
      "require.resolve('../lib/sync/state');",
      'require(`../lib/sync/state`);',
      'require(`../lib/sync/${name}`);',
      "import('../lib/canvas/client');",
    ].join('\n');
    for (const file of CORE_FILES) {
      assert.deepEqual(
        await crossings(file, code),
        [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
        file,
      );
    }
  });

  it('names the page that explains the rule', async () => {
    const [result] = await eslint.lintText("require('../lib/sync/state');", {
      filePath: path.join(ROOT, 'cli/export.js'),
    });
    const message = result.messages.find(
      (m) => m.ruleId === 'no-restricted-syntax',
    );
    assert.match(message.message, /docs\/architecture\.md#the-canvas-seam/);
    assert.match(
      fs.readFileSync(path.join(ROOT, 'docs', 'architecture.md'), 'utf8'),
      /^## The Canvas Seam$/m,
    );
  });

  it('passes a path or a package that only shares a word with the zone', async () => {
    const code = [
      "require('../lib/project/sync-file');",
      "require('./sync-file');",
      "require('./canvas-something');",
      "require('./canvasx/sync-y');",
      // A package is never the zone, whatever it is called.
      "require('canvas');",
      "require('sync');",
      "require('csv-parse/sync');",
      "const where = 'lib/sync/state and lib/canvas/client';",
      "path.join('lib', 'sync', 'state.js');",
    ].join('\n');
    for (const file of CORE_FILES) {
      assert.deepEqual(await crossings(file, code), [], file);
    }
  });

  it('lets the zone require itself, and the composition root name it', async () => {
    const code = [
      "require('./state');",
      "require('../sync/state');",
      "require('../canvas/client');",
      "require('./canvas');",
      "require('../../lib/sync/state');",
    ].join('\n');
    for (const file of [
      'lib/sync/apply.js',
      'lib/canvas/icons.js',
      'cli/canvas/index.js',
      'cli/canvas/sync.js',
      'cli/builtin-modules.js',
    ]) {
      assert.deepEqual(await crossings(file, code), [], file);
    }
  });

  it('exempts no core file but the composition root', async () => {
    // A second exempt file would be a second place the core names Canvas.
    const names = fs
      .readdirSync(path.join(ROOT, 'cli'))
      .filter((name) => name.endsWith('.js'));
    assert.ok(names.includes('builtin-modules.js'));
    const exempt = [];
    for (const name of names) {
      const hits = await crossings(`cli/${name}`, "require('./canvas');");
      if (hits.length === 0) exempt.push(name);
    }
    assert.deepEqual(exempt, ['builtin-modules.js']);
  });

  it('leaves a path put together at run time to the reviewer', async () => {
    // The blind spot `docs/architecture.md` names. Pinned so that closing it
    // is a decision, and so the page is not claiming more than the rule does.
    const code = [
      "require(path.join(__dirname, '..', 'lib', 'sync', 'state'));",
      "require('../lib/' + 'sync/state');",
      'require(`${root}/lib/sync/state`);',
    ].join('\n');
    assert.deepEqual(await crossings('cli/export.js', code), []);
  });
});
