const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * `merge-items` puts two pages into one, and a page has one folder its
 * addresses start from. So what comes from another folder has its addresses
 * written from the folder of the page it goes into, and from another module the
 * binaries only the source shows come along, as with a page that is moved.
 */

const merge = (source, target) => [
  ...['merge-items', '--yes', '--source', `course/${source}`],
  ...['--target', `course/${target}`],
];
const ONE = '01-a/01-one.md';
const FAR = '02-b/01-far.md';

describe('merge-items: a source from another module', () => {
  const files = (body, more = {}) => ({
    [`course/${ONE}`]: page('One', 'Kept.'),
    [`course/${FAR}`]: page('Far', body),
    'course/02-b/02-near.md': page('Near'),
    'course/02-b/_files/q.png': 'q',
    ...more,
  });

  it('takes along an image that only the source shows', (t) => {
    const { dir, run, read } = cliProject(
      t,
      files('![q](_files/q.png) and ![again][r]\n\n[r]: _files/q.png'),
    );
    const { status, output } = run(...merge(FAR, ONE));
    assert.equal(status, 0, output);
    assert.match(output, /Moved _files\/q\.png along to 01-a\/_files\//);
    assert.ok(fs.existsSync(path.join(dir, 'course/01-a/_files/q.png')));
    assert.ok(!fs.existsSync(path.join(dir, 'course/02-b/_files/q.png')));
    const merged = read(`course/${ONE}`);
    assert.match(merged, /!\[q\]\(_files\/q\.png\)/);
    assert.match(merged, /^\[r\]: _files\/q\.png$/m);
    const checked = run('validate');
    assert.equal(checked.status, 0, checked.output);
  });

  it('carries the row of that image in the sync state, and writes no other', (t) => {
    const row = { canvas_file_id: 7, sha256: 'abc', canvas_folder_id: 3 };
    const state = {
      schema_version: 4,
      canvas_base_url: '',
      course_id: 0,
      modules: {},
      icons: {},
      files: { '02-b/_files/q.png': row },
    };
    const { run, read } = cliProject(t, {
      ...files('![q](_files/q.png)'),
      '.canvas-sync.json': `${JSON.stringify(state, null, 2)}\n`,
    });
    const { status, output } = run(...merge(FAR, ONE));
    assert.equal(status, 0, output);
    assert.deepEqual(JSON.parse(read('.canvas-sync.json')), {
      ...state,
      files: { '01-a/_files/q.png': row },
    });
  });

  it('writes an address from the folder of the target where the file stays', (t) => {
    const { dir, run, read } = cliProject(
      t,
      files(
        '![q](_files/q.png), [near](02-near.md), ' +
          '<img src="_files/q.png" alt="q"> and ![r].\n\n[r]: _files/q.png',
        { 'course/02-b/03-also.md': page('Also', '![q](_files/q.png)') },
      ),
    );
    const { status, output } = run(...merge(FAR, ONE));
    assert.equal(status, 0, output);
    assert.ok(fs.existsSync(path.join(dir, 'course/02-b/_files/q.png')));
    const merged = read(`course/${ONE}`);
    assert.match(merged, /!\[q\]\(\.\.\/02-b\/_files\/q\.png\)/);
    assert.match(merged, /\[near\]\(\.\.\/02-b\/01-near\.md\)/);
    assert.match(merged, /<img src="\.\.\/02-b\/_files\/q\.png" alt="q">/);
    assert.match(merged, /^\[r\]: \.\.\/02-b\/_files\/q\.png$/m);
    const checked = run('validate');
    assert.equal(checked.status, 0, checked.output);
  });

  it('leaves a file whose name is taken in the module of the target', (t) => {
    const { dir, run, read } = cliProject(
      t,
      files('![q](_files/q.png)', { 'course/01-a/_files/q.png': 'other' }),
    );
    const { status, output } = run(...merge(FAR, ONE));
    assert.equal(status, 0, output);
    assert.match(
      output,
      /01-a\/_files\/q\.png already exists, so 02-b\/_files\/q\.png stays where it is/,
    );
    assert.equal(
      fs.readFileSync(path.join(dir, 'course/01-a/_files/q.png'), 'utf8'),
      'other',
    );
    assert.match(read(`course/${ONE}`), /!\[q\]\(\.\.\/02-b\/_files\/q\.png\)/);
  });

  it('writes the addresses of a source in a subsection from the module', (t) => {
    const { run, read } = cliProject(t, {
      [`course/${ONE}`]: page('One', 'Kept.'),
      'course/01-a/03-part/01-in.md': page('In', '![p](../_files/p.png)'),
      'course/01-a/03-part/02-stay.md': page('Stay'),
      'course/01-a/_files/p.png': 'p',
    });
    const { status, output } = run(...merge('01-a/03-part/01-in.md', ONE));
    assert.equal(status, 0, output);
    assert.match(read(`course/${ONE}`), /!\[p\]\(_files\/p\.png\)/);
    const checked = run('validate');
    assert.equal(checked.status, 0, checked.output);
  });
});
