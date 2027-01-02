const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { seedPrettierConfig } = require('../helpers/prettier-config');
const { fileItemHash } = require('../../lib/sync/gather');

const CLI = path.resolve(__dirname, '../../cli/index.js');

/**
 * `movetomodule-item` carries the binaries a moved item uses along into the
 * destination module's `_files/`, when nothing else uses them and the name is
 * free there. Run as a child process in a throwaway project, for the reason
 * `test/cli/relink-commands.test.js` gives: `COURSE_DIR` is fixed at require
 * time from `process.cwd()`.
 */

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const page = (title, body) => `---\ntitle: ${title}\n---\n\n${body}\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n---\n`;

function project(files) {
  const dir = seedPrettierConfig(
    fs.mkdtempSync(path.join(os.tmpdir(), 'movetomodule-assets-')),
  );
  made.push(dir);
  const all = {
    'package.json': '{ "name": "fixture", "private": true }\n',
    'course/01-old/01-intro.md': page('Intro', 'Hello.'),
    'course/02-new/01-there.md': page('There', 'Already here.'),
    ...files,
  };
  for (const [rel, text] of Object.entries(all)) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

function run(dir, args) {
  return spawnSync(process.execPath, [CLI, 'movetomodule-item', ...args], {
    cwd: dir,
    env: { ...process.env, CW_PROJECT_ROOT: dir },
    input: '',
    encoding: 'utf8',
    timeout: 30000,
  });
}

/** Move `course/<from>` to the end of module `02-new`, or a subsection of it. */
function move(dir, from, subsection) {
  return run(dir, [
    '--path',
    path.join('course', ...from.split('/')),
    '--to-module',
    '02-new',
    ...(subsection ? ['--to-subsection', subsection] : []),
  ]);
}

const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');
const exists = (dir, rel) => fs.existsSync(path.join(dir, rel));

function writeState(dir, modules, files = {}) {
  const state = {
    schema_version: 4,
    canvas_base_url: '',
    course_id: 0,
    modules: {},
    icons: {},
    files,
  };
  for (const [folder, items] of Object.entries(modules)) {
    state.modules[folder] = {
      canvas_module_id: 100,
      item_order: Object.keys(items),
      items,
    };
  }
  fs.writeFileSync(
    path.join(dir, '.canvas-sync.json'),
    JSON.stringify(state, null, 2) + '\n',
  );
}

describe('movetomodule-item carries the item’s own assets', () => {
  it('moves an image only the page uses, keeping its path under _files/', () => {
    const text = page(
      'Page',
      '![Diagram](_files/img.png)\n\n![Nested](_files/diagrams/a.png)',
    );
    const dir = project({
      'course/01-old/02-page.md': text,
      'course/01-old/_files/img.png': 'PNG-img',
      'course/01-old/_files/diagrams/a.png': 'PNG-a',
    });
    writeState(
      dir,
      {
        '01-old': {
          '01-old/01-intro.md': { canvas_type: 'page', canvas_id: 1 },
          '01-old/02-page.md': { canvas_type: 'page', canvas_id: 2 },
        },
        '02-new': {
          '02-new/01-there.md': { canvas_type: 'page', canvas_id: 3 },
        },
      },
      {
        '01-old/_files/img.png': {
          canvas_file_id: 70,
          canvas_url: '/files/70',
          sha256: 'abc',
        },
      },
    );

    const result = move(dir, '01-old/02-page.md');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(read(dir, 'course/02-new/02-page.md'), text);
    assert.equal(read(dir, 'course/02-new/_files/img.png'), 'PNG-img');
    assert.equal(read(dir, 'course/02-new/_files/diagrams/a.png'), 'PNG-a');
    // The emptied source folder goes with them.
    assert.equal(exists(dir, 'course/01-old/_files'), false);
    assert.match(
      result.stdout,
      /\[movetomodule\] Moved _files\/img\.png along to 02-new\/_files\//,
    );
    assert.match(
      result.stdout,
      /Moved _files\/diagrams\/a\.png along to 02-new\/_files\/diagrams\//,
    );
    // Nothing to relink: the page reads exactly as before.
    assert.doesNotMatch(result.stdout, /\[relink\]/);

    const state = JSON.parse(read(dir, '.canvas-sync.json'));
    assert.deepEqual(state.files, {
      '02-new/_files/img.png': {
        canvas_file_id: 70,
        canvas_url: '/files/70',
        sha256: 'abc',
      },
    });
    assert.equal(
      state.modules['02-new'].items['02-new/02-page.md'].canvas_id,
      2,
    );
  });

  it('moves an image behind a reference, in each form, and no other page’s', () => {
    const text = page(
      'Page',
      '![One][a] ![b][] ![c] ![Shared][d]\n\n[a]: _files/a.png\n' +
        '[b]: <_files/b b.png>\n[c]: _files/c.png\n' +
        '[d]: _files/shared.png',
    );
    const dir = project({
      'course/01-old/02-page.md': text,
      'course/01-old/03-other.md': page(
        'Other',
        '![Also][x]\n\n[x]: _files/shared.png',
      ),
      'course/01-old/_files/a.png': 'PNG-a',
      'course/01-old/_files/b b.png': 'PNG-b',
      'course/01-old/_files/c.png': 'PNG-c',
      'course/01-old/_files/shared.png': 'PNG',
    });

    const result = move(dir, '01-old/02-page.md');

    assert.equal(result.status, 0, result.stderr);
    for (const name of ['a.png', 'b b.png', 'c.png']) {
      assert.equal(exists(dir, `course/01-old/_files/${name}`), false, name);
      assert.equal(exists(dir, `course/02-new/_files/${name}`), true, name);
      assert.ok(
        result.stdout.includes(`Moved _files/${name} along to 02-new/_files/`),
      );
    }
    // Another page of the module it left shows this one, behind a reference too.
    assert.equal(exists(dir, 'course/01-old/_files/shared.png'), true);
    assert.equal(
      read(dir, 'course/02-new/02-page.md'),
      text.replace('_files/shared.png', '../01-old/_files/shared.png'),
    );
  });

  it('moves a file wrapper’s binary, so its fingerprint does not change', () => {
    const text = wrapper('Handout', '_files/handout.pdf');
    const dir = project({
      'course/01-old/02-handout.md': text,
      'course/01-old/_files/handout.pdf': '%PDF-1.4\r\nbytes\r\n',
    });
    const before = fileItemHash(
      text,
      path.join(dir, 'course/01-old/02-handout.md'),
    );

    const result = move(dir, '01-old/02-handout.md');

    assert.equal(result.status, 0, result.stderr);
    const moved = path.join(dir, 'course/02-new/02-handout.md');
    assert.equal(read(dir, 'course/02-new/02-handout.md'), text);
    assert.equal(exists(dir, 'course/01-old/_files/handout.pdf'), false);
    assert.equal(fileItemHash(fs.readFileSync(moved, 'utf8'), moved), before);
    assert.doesNotMatch(result.stderr, /file_ref changes/);
  });

  it('moves the binary of a wrapper that names it with a backslash', () => {
    const text = wrapper('Handout', '_files\\handout.pdf');
    const dir = project({
      'course/01-old/02-handout.md': text,
      'course/01-old/_files/handout.pdf': '%PDF-1.4',
    });

    const result = move(dir, '01-old/02-handout.md');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(exists(dir, 'course/01-old/_files/handout.pdf'), false);
    assert.equal(read(dir, 'course/02-new/_files/handout.pdf'), '%PDF-1.4');
    // It leads there as typed, so the wrapper is the file it was.
    assert.equal(read(dir, 'course/02-new/02-handout.md'), text);
    assert.doesNotMatch(result.stderr, /file_ref changes/);
  });

  it('leaves an image another page uses, and repoints the moved page', () => {
    const dir = project({
      'course/01-old/02-page.md': page(
        'Page',
        '![Shared](_files/shared.png) ![Elsewhere](../03-third/_files/x.png)',
      ),
      'course/01-old/03-other.md': page('Other', '![Also](_files/shared.png)'),
      'course/01-old/_files/shared.png': 'PNG',
      'course/03-third/01-x.md': page('X', 'x'),
      'course/03-third/_files/x.png': 'PNG-x',
    });

    const result = move(dir, '01-old/02-page.md');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(exists(dir, 'course/01-old/_files/shared.png'), true);
    assert.equal(exists(dir, 'course/02-new/_files/shared.png'), false);
    // A third module's asset is never carried: only the source module's.
    assert.equal(exists(dir, 'course/03-third/_files/x.png'), true);
    assert.match(
      read(dir, 'course/02-new/02-page.md'),
      /!\[Shared\]\(\.\.\/01-old\/_files\/shared\.png\) !\[Elsewhere\]\(\.\.\/03-third\/_files\/x\.png\)/,
    );
    assert.doesNotMatch(result.stdout, /along to/);
  });

  it('leaves an image whose name is taken at the destination, and warns', () => {
    const dir = project({
      'course/01-old/02-page.md': page('Page', '![Img](_files/img.png)'),
      'course/01-old/_files/img.png': 'old',
      'course/02-new/_files/img.png': 'new',
    });

    const result = move(dir, '01-old/02-page.md');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(read(dir, 'course/01-old/_files/img.png'), 'old');
    assert.equal(read(dir, 'course/02-new/_files/img.png'), 'new');
    assert.match(
      read(dir, 'course/02-new/02-page.md'),
      /\(\.\.\/01-old\/_files\/img\.png\)/,
    );
    assert.match(
      result.stderr,
      /\[movetomodule\] 02-new\/_files\/img\.png already exists, so 01-old\/_files\/img\.png stays where it is/,
    );
    assert.doesNotMatch(result.stdout, /file_ref changes/);
  });

  it('says what the next push does for a file wrapper whose binary cannot come along', () => {
    const dir = project({
      'course/01-old/02-handout.md': wrapper('Handout', '_files/handout.pdf'),
      'course/01-old/_files/handout.pdf': 'old',
      'course/02-new/_files/handout.pdf': 'new',
    });

    const result = move(dir, '01-old/02-handout.md');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(read(dir, 'course/01-old/_files/handout.pdf'), 'old');
    assert.match(
      read(dir, 'course/02-new/02-handout.md'),
      /file_ref: \.\.\/01-old\/_files\/handout\.pdf/,
    );
    assert.match(result.stderr, /handout\.pdf already exists/);
    // The binary goes up over the Canvas file it has, in the folder that one is
    // in, so nothing in the other module's folder is replaced and no file is
    // left behind (`test/sync/respelt-file-ref.test.js`).
    assert.doesNotMatch(result.stderr, /overwritten|new Canvas file/);
    assert.match(
      result.stdout,
      /02-new\/02-handout\.md: file_ref changes from _files\/handout\.pdf to \.\.\/01-old\/_files\/handout\.pdf, which is the same file here\. An item that is on Canvas keeps the file it has there, so the links to it keep working\. The next push moves the item, and may send the file once more, which changes nothing there while the contents are the same\./,
    );
  });

  it('never moves a file from the shared course/_files/', () => {
    const text = page('Page', '![Logo](../_files/logo.png)');
    const dir = project({
      'course/01-old/02-page.md': text,
      'course/_files/logo.png': 'PNG',
    });

    const result = move(dir, '01-old/02-page.md');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(exists(dir, 'course/_files/logo.png'), true);
    assert.equal(exists(dir, 'course/02-new/_files'), false);
    assert.equal(read(dir, 'course/02-new/02-page.md'), text);
  });

  it('into a destination subsection, uses the module’s _files/ one level up', () => {
    const dir = project({
      'course/01-old/02-page.md': page('Page', '![Img](_files/img.png)'),
      'course/01-old/03-handout.md': wrapper('Handout', '_files/h.pdf'),
      'course/01-old/_files/img.png': 'PNG',
      'course/01-old/_files/h.pdf': 'PDF',
      'course/02-new/02-sub/_category_.json': '{ "label": "Sub" }\n',
    });

    let result = move(dir, '01-old/02-page.md', '02-sub');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(exists(dir, 'course/02-new/_files/img.png'), true);
    assert.equal(exists(dir, 'course/02-new/02-sub/_files'), false);
    assert.match(
      read(dir, 'course/02-new/02-sub/01-page.md'),
      /!\[Img\]\(\.\.\/_files\/img\.png\)/,
    );

    // The binary comes along, but the wrapper sits one folder deeper, so its
    // file_ref is respelt all the same, and that is worth a warning.
    result = move(dir, '01-old/02-handout.md', '02-sub');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(exists(dir, 'course/02-new/_files/h.pdf'), true);
    assert.match(
      read(dir, 'course/02-new/02-sub/02-handout.md'),
      /file_ref: \.\.\/_files\/h\.pdf/,
    );
    assert.match(
      result.stdout,
      /02-new\/02-sub\/02-handout\.md: file_ref changes from _files\/h\.pdf to \.\.\/_files\/h\.pdf/,
    );
  });

  it('moves a subsection folder with the assets only its pages use', () => {
    const dir = project({
      'course/01-old/02-week/_category_.json': '{ "label": "Week" }\n',
      'course/01-old/02-week/01-a.md': page('A', '![Mine](../_files/mine.png)'),
      'course/01-old/02-week/02-b.md': page(
        'B',
        '![Mine](../_files/mine.png) ![Both](../_files/both.png)',
      ),
      'course/01-old/01-intro.md': page('Intro', '![Both](_files/both.png)'),
      'course/01-old/_files/mine.png': 'PNG-mine',
      'course/01-old/_files/both.png': 'PNG-both',
    });

    const result = move(dir, '01-old/02-week');

    assert.equal(result.status, 0, result.stderr);
    assert.equal(read(dir, 'course/02-new/_files/mine.png'), 'PNG-mine');
    assert.equal(exists(dir, 'course/01-old/_files/mine.png'), false);
    assert.equal(read(dir, 'course/01-old/_files/both.png'), 'PNG-both');
    assert.equal(
      read(dir, 'course/02-new/02-week/02-b.md'),
      page(
        'B',
        '![Mine](../_files/mine.png) ![Both](../../01-old/_files/both.png)',
      ),
    );
  });
});
