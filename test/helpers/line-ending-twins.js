const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Three copies of the starter that differ in their line endings alone, for
 * the tests that hold a Windows checkout to the same answers as a Unix one.
 * Modelled on the review's `verification/crlf/build-twins.js`.
 *
 * - `lf`: every text file with LF endings, the control.
 * - `crlf`: every text file with CRLF endings, as Git for Windows checks one
 *   out without the `* text=auto eol=lf` rule, or an editor saves it.
 * - `bom`: CRLF everywhere, and a UTF-8 byte order mark in front of every
 *   markdown file and text asset. JSON and YAML get CRLF without the mark: a
 *   mark there is a defect of its own (X-43 in the engine's review), and it
 *   would break every test on this copy for a reason none of them is about.
 *   The test of X-43 adds the mark to the `_category_.json` files itself.
 *
 * The starter rather than a course built for the purpose, because it is the
 * course every author starts from and holds what the tests need: pages with
 * headings at every level, subfolders, a `course.config.yml` with blocks, and
 * text assets (`.svg`, `.html`) that sync as files, one of them the target of
 * a file item. Copied whole, without what a run leaves in it (`node_modules`,
 * `build`, `.docusaurus`, `exports`, `.env`, the sync state), about a
 * megabyte, into a temporary folder that `t.after` removes.
 */

const STARTER = path.join(__dirname, '..', '..', 'starter');

/** Extensions of the files read as text; anything else is copied as bytes. */
const TEXT = new Set([
  '.md',
  '.yml',
  '.yaml',
  '.json',
  '.svg',
  '.html',
  '.txt',
  '.csv',
  '.css',
  '.js',
]);
/** Dotfiles that are text and have no extension `path.extname` sees. */
const TEXT_NAMES = new Set([
  '.gitignore',
  '.gitattributes',
  '.editorconfig',
  '.prettierignore',
  '.env.example',
]);
/** The text files that take a byte order mark in the `bom` copy. */
const MARKED = new Set(['.md', '.svg', '.html', '.txt', '.csv']);

const LEFT_OUT = new Set([
  'node_modules',
  'build',
  '.docusaurus',
  'exports',
  '.env',
  '.canvas-sync.json',
  '.canvas-sync.lock',
]);

function isText(file) {
  const base = path.basename(file);
  return TEXT_NAMES.has(base) || TEXT.has(path.extname(base).toLowerCase());
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/** Rewrite every text file under `root` in one form, bytes only. */
function rewrite(root, { eol, bom }) {
  for (const file of walk(root)) {
    if (!isText(file)) continue;
    const text = fs
      .readFileSync(file, 'utf8')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n/g, '\n');
    const marked = bom && MARKED.has(path.extname(file).toLowerCase());
    const body = eol === '\r\n' ? text.replace(/\n/g, '\r\n') : text;
    fs.writeFileSync(file, `${marked ? '\uFEFF' : ''}${body}`);
  }
}

/**
 * Build the three copies and return their roots, `{ lf, crlf, bom }`: each a
 * project folder with `course/` and `course.config.yml`, the same files at the
 * same paths.
 *
 * @param {import('node:test').TestContext} t - removes the folder after it.
 * @param {string} [from] - the project to copy, the starter by default.
 */
function lineEndingTwins(t, from = STARTER) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'line-endings-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const forms = {
    lf: { eol: '\n', bom: false },
    crlf: { eol: '\r\n', bom: false },
    bom: { eol: '\r\n', bom: true },
  };
  const roots = {};
  for (const [name, form] of Object.entries(forms)) {
    const root = path.join(dir, name);
    fs.cpSync(from, root, {
      recursive: true,
      filter: (src) => !LEFT_OUT.has(path.basename(src)),
    });
    rewrite(root, form);
    roots[name] = root;
  }
  return roots;
}

/** A text file's contents with a leading mark dropped and LF endings. */
function normalised(text) {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

module.exports = { lineEndingTwins, normalised };
