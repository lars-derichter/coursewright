const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/**
 * The public API against the docs that promise it. `docs/customisation.md`
 * lists what a script gets by requiring the package ("The Package's API"),
 * what a custom command's `api` holds, and the fields of the course tree
 * `scanCourse` returns ("The Course Tree"). Each list is held to the code
 * here, both ways: what the code offers and the docs do not name is a promise
 * nobody made, and what the docs name and the code lacks is a broken one.
 */

const ROOT = path.resolve(__dirname, '..', '..');
const DOC = fs.readFileSync(
  path.join(ROOT, 'docs', 'customisation.md'),
  'utf8',
);
const manifest = require(path.join(ROOT, 'package.json'));

/** The rows of the first table below the heading `title`, as cell arrays. */
function table(title) {
  const start = DOC.indexOf(`\n${title}\n`);
  assert.notEqual(start, -1, `no section "${title}" in docs/customisation.md`);
  const rows = [];
  let inTable = false;
  for (const line of DOC.slice(start + title.length + 2).split('\n')) {
    if (/^#{1,3} /.test(line)) break;
    if (line.startsWith('|')) {
      inTable = true;
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim());
      if (!/^-+$/.test(cells[0])) rows.push(cells);
    } else if (inTable) {
      break;
    }
  }
  return rows.slice(1);
}

describe('the public API and docs/customisation.md', () => {
  it('lists every entry point and every member it exports, and no other', () => {
    const documented = {};
    for (const [cell] of table("### The Package's API")) {
      const match = cell.match(/^`require\('([^']+)'\)(?:\.(\w+))?/);
      assert.ok(match, `not a require: ${cell}`);
      const entry =
        match[1] === 'coursewright'
          ? '.'
          : `./${match[1].slice('coursewright/'.length)}`;
      documented[entry] = documented[entry] || [];
      if (match[2]) documented[entry].push(match[2]);
    }
    assert.deepEqual(
      Object.keys(documented).sort(),
      Object.keys(manifest.exports).sort(),
    );
    for (const [entry, target] of Object.entries(manifest.exports)) {
      if (!target.endsWith('.js')) continue;
      const exported = Object.keys(require(path.join(ROOT, target))).sort();
      assert.deepEqual(documented[entry].sort(), exported, entry);
    }
  });

  it("lists every member of a custom command's api, and no other", () => {
    const { createApi } = require('../../cli/custom-commands');
    const documented = table('## Custom Commands').map(
      ([cell]) => cell.match(/^`api\.(\w+)/)[1],
    );
    assert.deepEqual(documented.sort(), Object.keys(createApi(ROOT)).sort());
  });

  it('names every field api.loadCourseConfig() fills in', () => {
    const row = table('## Custom Commands').find(([cell]) =>
      cell.startsWith('`api.loadCourseConfig()`'),
    );
    const named = [...row[1].matchAll(/`(\w+)`/g)].map((match) => match[1]);
    const { loadCourseConfig } = require('../../lib/index');
    assert.deepEqual(
      named.filter((name) => name !== 'course').sort(),
      Object.keys(loadCourseConfig(path.join(ROOT, 'starter'))).sort(),
    );
  });

  it('names every field of the course tree scanCourse returns, and no other', () => {
    const documented = {
      module: new Set(),
      item: new Set(),
      header: new Set(),
    };
    for (const [field, of] of table('### The Course Tree')) {
      const kinds =
        of === 'every entry' ? Object.keys(documented) : of.split(', ');
      for (const kind of kinds) documented[kind].add(field);
    }

    const { scanCourse } = require('../../lib/index');
    const actual = { module: new Set(), item: new Set(), header: new Set() };
    const add = (kind, entry) =>
      Object.keys(entry).forEach((key) => actual[kind].add(key));
    for (const module of scanCourse(path.join(ROOT, 'starter', 'course'))) {
      add('module', module);
      for (const entry of module.items) {
        if (entry.type === 'subheader') {
          add('header', entry);
          entry.items.forEach((item) => add('item', item));
        } else {
          add('item', entry);
        }
      }
    }
    assert.ok(actual.header.size, 'the starter holds no text header to read');
    for (const kind of Object.keys(documented)) {
      assert.deepEqual(
        [...documented[kind]].sort(),
        [...actual[kind]].sort(),
        kind,
      );
    }
  });
});
