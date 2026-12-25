const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const { gatherLocal } = require('../lib/sync/gather');
const { scanCourse } = require('../lib/convert/course-scanner');
const { buildCombinedMarkdown } = require('../lib/export/assemble');
const { buildPlainMarkdown } = require('../lib/export/plain-markdown');
const { lineEndingTwins, normalised } = require('./helpers/line-ending-twins');
const { knownDefects, precondition } = require('./helpers/known-defect');

/**
 * The starter in three line-ending forms (LF, CRLF, CRLF with a byte order
 * mark; `test/helpers/line-ending-twins.js`) gives the same answers in each.
 *
 * An ordinary test here holds; a test marked `knownDefect` is one from the
 * engine's review, marked `todo` and named by finding id (`knownDefect`, from
 * `test/helpers/known-defect.js`): each runs and fails today without failing
 * the suite. The last test fails as soon as one of them passes, so a fix turns
 * its `knownDefect` into `it` in the same commit. It fails as well when one
 * stops before the assertion that states its finding, which is why a fact a
 * test only needs is held with `precondition`.
 */

const CLI = path.join(__dirname, '..', 'cli', 'index.js');
const CLEAN = { available: true, paths: new Set(), files: new Set() };
const { knownDefect, noneFixedOrBroken } = knownDefects();

/** Every item `gatherLocal` reads in a twin, by path. */
function itemsOf(root) {
  const local = gatherLocal({
    courseDir: path.join(root, 'course'),
    gitDirty: CLEAN,
  });
  const items = new Map();
  for (const mod of local.modules) {
    for (const item of mod.items) items.set(item.itemPath, item);
  }
  return { items, embedded: local.embedded };
}

/** `path → localHash` for the items `keep` admits. */
function hashes(items, keep) {
  return Object.fromEntries(
    [...items]
      .filter(([, item]) => keep(item))
      .map(([itemPath, item]) => [itemPath, item.localHash]),
  );
}

/** Run this checkout's CLI in a twin, the way `npm run course` does. */
function course(root, args) {
  return cp.spawnSync(process.execPath, [CLI, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
}

describe('the starter with CRLF endings and a byte order mark', () => {
  it('hashes every markdown item alike in all three forms', (t) => {
    const twins = lineEndingTwins(t);
    // A file item's hash takes in its target's too: the next test.
    const pages = (item) => item.canvasType !== 'file';
    const lf = hashes(itemsOf(twins.lf).items, pages);
    assert.ok(Object.keys(lf).length > 20, 'the starter holds its pages');
    for (const form of ['crlf', 'bom']) {
      assert.deepEqual(
        hashes(itemsOf(twins[form]).items, pages),
        lf,
        `${form} hashes like LF`,
      );
    }
  });

  it('hashes a text asset that syncs as a file alike in LF and CRLF', (t) => {
    const twins = lineEndingTwins(t);
    const lf = itemsOf(twins.lf);
    const crlf = itemsOf(twins.crlf);
    const fileItems = (item) => item.canvasType === 'file';
    precondition(
      Object.keys(hashes(lf.items, fileItems)).length > 0,
      'the starter holds a file item',
    );
    assert.deepEqual(
      hashes(crlf.items, fileItems),
      hashes(lf.items, fileItems),
      'a file item whose target is an .svg',
    );
    const text = (refs) =>
      Object.fromEntries(
        [...refs].filter(([ref]) => /\.(svg|html)$/.test(ref)),
      );
    precondition(
      Object.keys(text(lf.embedded.refs)).length > 0,
      'the starter embeds an .svg or an .html',
    );
    assert.deepEqual(
      text(crlf.embedded.refs),
      text(lf.embedded.refs),
      'an embedded .svg or .html',
    );
  });

  it('lets setup change the keys it is given in a CRLF course.config.yml, and nothing else', (t) => {
    const twins = lineEndingTwins(t);
    fs.cpSync(
      path.join(__dirname, '..', 'export-styles', 'generic'),
      path.join(twins.crlf, 'sources', 'my-style'),
      { recursive: true },
    );
    const file = path.join(twins.crlf, 'course.config.yml');
    const before = fs.readFileSync(file, 'utf8');
    const result = course(twins.crlf, [
      'setup',
      '--yes',
      '--no-canvas',
      '--export-style',
      'sources/my-style',
      '--footer',
      'Footer text',
      '--readme',
      'keep',
      '--course-home',
      'keep',
      '--course-context',
      'keep',
      '--writing-style',
      'keep',
      '--tutorial',
      'keep',
    ]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(
      fs.readFileSync(file, 'utf8'),
      before
        .replace('  style: generic\r\n', '  style: sources/my-style\r\n')
        .replace(/ {2}# text: [^\r\n]*\r\n/, '  text: Footer text\r\n'),
    );
  });

  it('exports CRLF pages, with a mark or without, as it does LF pages', (t) => {
    const twins = lineEndingTwins(t);
    /** Both flavours of a whole-course export, as text. */
    const exports = (root) => {
      const courseDir = path.join(root, 'course');
      const groups = scanCourse(courseDir).map((mod) => ({
        moduleTitle: mod.moduleName,
        moduleFolder: mod.folderName,
        items: mod.items,
      }));
      const meta = { regime: 'course', title: 'Course' };
      const ctx = { courseDir, includedPaths: new Set() };
      return {
        // Its images are absolute paths into the twin.
        combined: buildCombinedMarkdown(groups, meta, ctx).replaceAll(
          root.split(path.sep).join('/'),
          '',
        ),
        plain: buildPlainMarkdown(groups, meta, ctx),
      };
    };
    const lf = exports(twins.lf);
    assert.match(lf.combined, /^### /m, 'the LF pages hold a shifted heading');
    assert.match(lf.combined, /^::: \{\.alert /m, 'and an alert');
    for (const form of ['crlf', 'bom']) {
      assert.deepEqual(exports(twins[form]), lf, form);
    }
  });

  it('splits a CRLF file at the line it splits the LF file at', (t) => {
    const twins = lineEndingTwins(t);
    const page = 'course/01-getting-started/01-how-this-works.md';
    const halves = (root) => {
      const result = course(root, [
        'split-item',
        ...['--file', page, '--line', '12', '--title', 'Second half'],
      ]);
      assert.equal(result.status, 0, result.stderr);
      return ['01-how-this-works.md', '02-second-half.md'].map((name) =>
        normalised(
          fs.readFileSync(path.join(root, path.dirname(page), name), 'utf8'),
        ),
      );
    };
    const lf = halves(twins.lf);
    assert.deepEqual(halves(twins.crlf), lf);
    assert.deepEqual(halves(twins.bom), lf);
  });

  // The twins leave the mark off JSON, so this test adds it where the finding
  // has it: on a `_category_.json`, which Windows PowerShell 5.1 writes that
  // way with `Set-Content -Encoding UTF8`.
  knownDefect(
    'X-43: a _category_.json with a byte order mark still gives its label',
    (t) => {
      const twins = lineEndingTwins(t);
      /** The name of every module and the title of every text header. */
      const labels = (root) => {
        const local = gatherLocal({
          courseDir: path.join(root, 'course'),
          gitDirty: CLEAN,
        });
        return local.modules.flatMap((mod) => [
          mod.name,
          ...mod.items
            .filter((item) => item.canvasType === 'sub_header')
            .map((item) => item.title),
        ]);
      };
      const lf = labels(twins.lf);
      precondition(lf.length > 1, 'the starter holds a module and a subfolder');
      let marked = 0;
      for (const file of fs.readdirSync(path.join(twins.bom, 'course'), {
        recursive: true,
      })) {
        if (path.basename(file) !== '_category_.json') continue;
        const full = path.join(twins.bom, 'course', file);
        fs.writeFileSync(full, `\uFEFF${fs.readFileSync(full, 'utf8')}`);
        marked += 1;
      }
      precondition(marked > 1, 'the starter holds _category_.json files');
      // The scanner warns about each file it cannot parse.
      t.mock.method(console, 'warn', () => {});
      assert.deepEqual(labels(twins.bom), lf);
    },
  );

  noneFixedOrBroken('make each an ordinary test (it)');
});
