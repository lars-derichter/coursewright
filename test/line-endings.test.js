const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const { gatherLocal } = require('../lib/sync/gather');
const { preprocessItem } = require('../lib/export/preprocess');
const { lineEndingTwins, normalised } = require('./helpers/line-ending-twins');
const { knownDefects, precondition } = require('./helpers/known-defect');

/**
 * The starter in three line-ending forms (LF, CRLF, CRLF with a byte order
 * mark; `test/helpers/line-ending-twins.js`) gives the same answers in each.
 *
 * The first test holds: the text of every markdown item is hashed with its
 * line endings and its mark normalised. The others are known defects from the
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
    // A file item's hash takes in its target's bytes, which S-46 is about.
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

  knownDefect(
    'S-46: a text asset that syncs as a file hashes alike in LF and CRLF',
    (t) => {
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
    },
  );

  knownDefect(
    'X-41: setup on a CRLF course.config.yml leaves one export block and exits 0',
    (t) => {
      const twins = lineEndingTwins(t);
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
      const config = normalised(
        fs.readFileSync(path.join(twins.crlf, 'course.config.yml'), 'utf8'),
      );
      assert.deepEqual(
        {
          exportBlocks: config.match(/^export:/gm)?.length,
          footerBlocks: config.match(/^footer:/gm)?.length,
        },
        { exportBlocks: 1, footerBlocks: 1 },
        'one export block and one footer block',
      );
      assert.equal(result.status, 0, result.stderr);
    },
  );

  knownDefect(
    'X-42: a module export of CRLF pages shifts headings as it does LF pages',
    (t) => {
      const twins = lineEndingTwins(t);
      /** How many headings at each level the pages hold once shifted. */
      const levels = (root) => {
        const courseDir = path.join(root, 'course');
        const counts = {};
        for (const [itemPath, item] of itemsOf(root).items) {
          if (!itemPath.endsWith('.md') || item.canvasType === 'file') continue;
          const raw = fs.readFileSync(path.join(courseDir, itemPath), 'utf8');
          const body = preprocessItem(
            raw,
            { relativePath: itemPath },
            {
              courseDir,
              includedPaths: new Set(),
              anchorFor: (p) => p,
              headingShift: 1,
            },
          );
          for (const line of normalised(body).split('\n')) {
            const m = /^(#{1,6})\s/.exec(line);
            if (m) counts[m[1].length] = (counts[m[1].length] || 0) + 1;
          }
        }
        return counts;
      };
      const lf = levels(twins.lf);
      precondition(lf[2] === undefined, 'shifted by one, LF has no level 2');
      precondition(lf[3] > 0, 'the LF pages hold headings to shift');
      assert.deepEqual(levels(twins.crlf), lf);
    },
  );

  knownDefect(
    'C-29: split-item --line cuts a CRLF file at the line it cuts the LF file',
    (t) => {
      const twins = lineEndingTwins(t);
      const page = 'course/01-getting-started/01-how-this-works.md';
      const halves = (root) => {
        const result = course(root, [
          'split-item',
          '--file',
          page,
          '--line',
          '12',
          '--title',
          'Second half',
        ]);
        precondition(
          result.status === 0,
          `split-item exits 0: ${result.stderr}`,
        );
        return normalised(fs.readFileSync(path.join(root, page), 'utf8'));
      };
      assert.equal(halves(twins.crlf), halves(twins.lf));
    },
  );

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
