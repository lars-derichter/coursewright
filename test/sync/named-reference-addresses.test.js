const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { extractFileReferences } = require('../../lib/convert/link-resolver');
const { filesCourse } = require('../helpers/files-course');

/**
 * An address with a named character reference, `_files/caf&eacute;.png`, is read
 * as the website reads it: `café.png`. Up to 2.0.0-beta.1 a push read the five
 * names of an escaper and the numbered ones alone, found no file of that name,
 * uploaded nothing and sent the address as typed. A page that was sent so is
 * left alone until its author edits it, as one with an image behind a
 * definition is (`test/sync/reference-images.test.js`).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const MODULE = '{ "label": "Week", "customProps": { "published": true } }\n';
const PAGE = '01-week/01-page.md';
const PNG = '01-week/_files/café.png';
const item = (body, type = 'page') =>
  `---\ntitle: Page\npublished: true\n` +
  `${type === 'page' ? '' : `canvas_type: ${type}\n`}---\n\n${body}\n`;

/** Each form of such an address that a push sends a file for. */
const FORMS = {
  'an inline image': '![c](_files/caf&eacute;.png)',
  'an inline link': '[c](_files/caf&eacute;.png)',
  'an `<img src>`': '<img src="_files/caf&eacute;.png" alt="c">',
  'an `<a href>`': '<a href="_files/caf&eacute;.png">c</a>',
  'an `<img srcset>`':
    '<img src="_files/a.png" srcset="_files/caf&eacute;.png 2x" alt="c">',
  'an image behind a definition': '![c][r]\n\n[r]: _files/caf&eacute;.png',
};

/** What a run sent, each address and no id of a run of its own. */
const sent = (course) =>
  course.canvas
    .requests()
    .filter(({ method }) => method !== 'GET')
    .map(({ method, url }) => `${method} ${url}`);

const EVERY_COMMAND = [
  ['status'],
  ['push'],
  ['sync'],
  ['pull'],
  ['push', { pruneCanvas: true }],
  ['sync', { pruneCanvas: true, pruneLocal: true }],
];

describe('the files a page was sent with before every name was read', () => {
  const refs = (body, options) => extractFileReferences(body, PAGE, options);

  // A definition was not read at all then, and is asked for apart.
  for (const [form, body] of Object.entries(FORMS).slice(0, -1)) {
    it(`leave out the file of ${form}`, () => {
      assert.ok(refs(body).includes(PNG));
      assert.ok(!refs(body, { named: false }).includes(PNG));
    });
  }

  it('have the file of an address that was read then as it is now', () => {
    for (const [body, file] of [
      ['![c](_files/a&amp;b.png)', '01-week/_files/a&b.png'],
      ['![c](_files/caf&#233;.png)', PNG],
      ['![c](_files/caf&#xE9;.png)', PNG],
      ['<img src="_files/a&amp;b.png" alt="c">', '01-week/_files/a&b.png'],
      ['![c](_files/café.png)', PNG],
    ]) {
      assert.deepEqual(refs(body, { named: false }), [file], body);
    }
  });

  it('have the file that another address on the page names plainly', () => {
    const body = '![c](_files/caf&eacute;.png) ![d](_files/café.png)';
    assert.deepEqual(refs(body, { named: false }), [PNG]);
  });
});

describe('a page that was sent with a named reference in an address as typed', () => {
  /**
   * As an earlier release left it: the page is on Canvas, and no row is for the
   * file, which that release looked for as `caf&eacute;.png`. So does a push
   * that does not find the file.
   */
  async function sentAsTyped(t, body, type = 'page') {
    const course = filesCourse(t, {
      '01-week/_category_.json': MODULE,
      '01-week/_files/a.png': 'a',
      [PAGE]: item(body, type),
    });
    await course.run('push');
    course.write(PNG, 'a café');
    assert.equal(course.state().files[PNG], undefined);
    return course;
  }

  for (const [form, body] of Object.entries(FORMS)) {
    it(`is left alone by every command, and its file with it: ${form}`, async (t) => {
      const course = await sentAsTyped(t, body);
      const state = course.state();
      for (const [name, options] of EVERY_COMMAND) {
        const output = await course.run(name, options);
        assert.deepEqual(sent(course), [], `${name}: ${output}`);
        assert.doesNotMatch(output, /item updated|Orphaned/);
      }
      assert.deepEqual(course.state(), state);
      assert.ok(course.has(PNG));
    });
  }

  it('is left alone as an assignment too', async (t) => {
    const course = await sentAsTyped(t, FORMS['an inline image'], 'assignment');
    for (const [name, options] of EVERY_COMMAND) {
      const output = await course.run(name, options);
      assert.deepEqual(sent(course), [], `${name}: ${output}`);
    }
  });

  it('is left alone with a link to a file item of its module', async (t) => {
    const pdf = '01-week/02-café.pdf';
    const course = filesCourse(t, {
      '01-week/_category_.json': MODULE,
      [PAGE]: item('[c](02-caf&eacute;.pdf)'),
      [pdf]: 'a café',
    });
    await course.run('push');
    // That release took the address for no file, so the page has no row for it.
    const state = course.state();
    delete state.files[pdf];
    course.setState(state);
    for (const [name, options] of EVERY_COMMAND) {
      const output = await course.run(name, options);
      assert.deepEqual(sent(course), [], `${name}: ${output}`);
    }
    assert.deepEqual(course.state(), state);
    assert.ok(course.has(pdf));
  });

  it('gets the file and its address once its author edits it', async (t) => {
    const course = await sentAsTyped(t, FORMS['an inline image']);
    course.write(PAGE, item(`Look: ${FORMS['an inline image']}`));
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    assert.equal(course.canvas.count('PUT', /\/pages\//), 1);
    const { page_url: url } = course.state().modules['01-week'].items[PAGE];
    assert.deepEqual(course.shown(url), ['a café']);
    await course.run('push');
    assert.deepEqual(sent(course), []);
  });

  it('keeps the file it shows from a prune when another page lets go of it', async (t) => {
    const course = await sentAsTyped(t, FORMS['an inline image']);
    const other = '01-week/05-other.md';
    course.write(other, item('![c](_files/café.png)').replace('Page', 'Other'));
    await course.run('push');
    course.write(other, item('No image.').replace('Page', 'Other'));
    await course.run('push', { pruneCanvas: true });
    assert.ok(Object.keys(course.state().files).includes(PNG));
    assert.equal(course.canvas.count('DELETE', /files/), 0);
  });
});
