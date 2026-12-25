const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/** The names a pull gives to what was made in Canvas (C-04 of the review). */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (id, url, title, body = '<p>Text</p>') => ({
  page_id: id,
  url,
  title,
  body,
  published: true,
  updated_at: '2026-09-01T10:00:00Z',
});
const item = (id, position, title, fields) => ({
  id,
  position,
  title,
  indent: 0,
  published: true,
  ...fields,
});

const CANVAS = {
  modules: [
    {
      id: 10,
      name: 'Één inleiding',
      position: 1,
      published: true,
      items: [
        item(91, 1, 'Oefening één', { type: 'Page', page_url: 'a' }),
        item(92, 2, '数据结构', { type: 'Page', page_url: 'b' }),
        item(93, 3, '🎓', { type: 'SubHeader' }),
        item(94, 4, '🔗', {
          type: 'ExternalUrl',
          external_url: 'https://example.com',
          indent: 1,
        }),
        item(95, 5, '数据.pdf', { type: 'File', content_id: 801 }),
      ],
    },
    { id: 11, name: '数据', position: 2, published: true, items: [] },
  ],
  pages: [
    page(
      1,
      'a',
      'Oefening één',
      '<p><img src="https://canvas.example.com/courses/4242/files/802/preview"></p>',
    ),
    page(2, 'b', '数据结构'),
  ],
  files: [
    { id: 801, folder: 'x', name: '数据.pdf', bytes: 'pdf', published: true },
    { id: 802, folder: 'x', name: 'Één.png', bytes: 'png', published: true },
  ],
};

describe('a pull of names Canvas allows and a file name does not', () => {
  it('keeps the base letter, and names the rest by its type', async (t) => {
    const course = filesCourse(t, {}, structuredClone(CANVAS));
    await course.run('pull');
    assert.equal(process.exitCode, 0);
    const module = course.state().modules['01-een-inleiding'];
    assert.deepEqual(Object.keys(module.items), [
      '01-een-inleiding/01-oefening-een.md',
      '01-een-inleiding/02-page.md',
      '01-een-inleiding/03-section',
      '01-een-inleiding/03-section/01-link.md',
      '01-een-inleiding/04-pdf.md',
    ]);
    assert.ok(course.state().modules['02-module']);
    assert.match(
      course.read('01-een-inleiding/02-page.md'),
      /title: 数据结构/,
      'the title itself is kept',
    );
    assert.equal(course.read('01-een-inleiding/_files/een.png'), 'png');
    assert.equal(course.read('01-een-inleiding/_files/file-801.pdf'), 'pdf');
  });

  it('leaves a file and a folder an older release named where they are', async (t) => {
    const course = filesCourse(t, {}, structuredClone(CANVAS));
    await course.run('pull');
    const state = JSON.parse(
      JSON.stringify(course.state())
        .replaceAll('01-een-inleiding', '01-n-inleiding')
        .replaceAll('01-oefening-een.md', '01-oefening-n.md'),
    );
    course.move('01-een-inleiding', '01-n-inleiding');
    course.move(
      '01-n-inleiding/01-oefening-een.md',
      '01-n-inleiding/01-oefening-n.md',
    );
    course.setState(state);
    course.canvas.editPage('a', { body: '<p>Changed in Canvas</p>' });
    await course.run('pull');
    assert.match(
      course.read('01-n-inleiding/01-oefening-n.md'),
      /Changed in Canvas/,
    );
    assert.deepEqual(course.folders(), ['01-n-inleiding', '02-module']);
  });
});

describe('an image an older release pulled under a name without its accent', () => {
  it('is not replaced on Canvas by a new file with that accent', async (t) => {
    const course = filesCourse(t, {
      '01-week/01-one.md': '---\ntitle: One\n---\n\n![d](_files/één.png)\n',
      '01-week/_files/één.png': 'old',
    });
    await course.run('push');
    const old = course.shown('one');
    assert.deepEqual(old, ['old']);

    // As a pull of an older release left it: `n.png` here, `één.png` there.
    const state = course.state();
    state.files['01-week/_files/n.png'] = state.files['01-week/_files/één.png'];
    delete state.files['01-week/_files/één.png'];
    course.setState(state);
    course.move('01-week/_files/één.png', '01-week/_files/n.png');
    course.write(
      '01-week/01-one.md',
      '---\ntitle: One\n---\n\n![d](_files/n.png)\n',
    );
    course.write(
      '01-week/02-two.md',
      '---\ntitle: Two\n---\n\n![d](_files/één.png)\n',
    );
    course.write('01-week/_files/één.png', 'new');
    await course.run('push');
    assert.deepEqual(course.shown('one'), ['old']);
    assert.deepEqual(course.shown('two'), ['new']);
  });
});
