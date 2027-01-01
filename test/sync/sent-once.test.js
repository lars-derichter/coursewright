const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * What a run sent is sent: the next one, with nothing changed, plans nothing and
 * writes nothing.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const MODULE = '{ "label": "Start", "customProps": { "published": true } }\n';
const PAGE = '01-start/01-page.md';
const DOCX = '01-start/_files/word.docx';
const page = (title, body = 'Text.') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const fileItem = (published) =>
  '---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/word.docx\n' +
  `published: ${published}\n---\n`;

const writes = (course) =>
  course.canvas.writes().map(({ method, url }) => `${method} ${url}`);

/** Every command after a run that left nothing to do, none of which writes. */
async function nothingLeft(course) {
  const state = course.state();
  for (const name of ['status', 'push', 'sync', 'pull']) {
    const output = await course.run(name);
    assert.deepEqual(writes(course), [], output);
    assert.doesNotMatch(output, /updated|created/);
  }
  assert.deepEqual(course.state(), state);
}

describe('a page is sent once', () => {
  const links = {
    'a link to a file that is an item after it': '[file](03-file.pdf)',
    'the same link in HTML': '<a href="03-file.pdf">file</a>',
    'a definition of that file': '[file][f]\n\n[f]: 03-file.pdf',
    'a definition of a later page that nothing uses':
      'Text.\n\n[later]: 02-later.md',
    'a definition of a later page that a link uses':
      '[later][l]\n\n[l]: 02-later.md',
    'a link to a later page': '[later](02-later.md#part)',
  };
  for (const [what, body] of Object.entries(links)) {
    it(`with ${what}`, async (t) => {
      const course = filesCourse(t, {
        '01-start/_category_.json': MODULE,
        [PAGE]: page('Page', body),
        '01-start/02-later.md': page('Later'),
        '01-start/03-file.pdf': 'pdf',
      });
      const output = await course.run('push');
      assert.doesNotMatch(output, /The next push or sync sends/);
      await nothingLeft(course);
    });
  }

  it('and again when the page it links to comes later, in a push of one module', async (t) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': MODULE,
      [PAGE]: page('Page', '[later](../02-next/01-later.md)'),
      '02-next/_category_.json': MODULE,
      '02-next/01-later.md': page('Later'),
    });
    await course.run('push', { module: ['01-start'] });
    const output = await course.run('push', { module: ['02-next'] });
    assert.match(output, /01-page\.md: links to an item/);
    await course.run('push');
    assert.equal(course.canvas.count('PUT', /\/pages\//), 1);
    await nothingLeft(course);
  });
});

describe('a file that somebody replaced in Canvas', () => {
  for (const command of ['pull', 'sync']) {
    it(`has the page that shows it left alone after a ${command}`, async (t) => {
      const course = filesCourse(t, {
        '01-start/_category_.json': MODULE,
        [PAGE]: page('Page', '[word](_files/word.docx)'),
        '01-start/04-word.md': fileItem(true),
        [DOCX]: 'old',
      });
      await course.run('push');
      const old = course.state().files[DOCX].canvas_file_id;
      const body = new FormData();
      body.append('file', new Blob(['from a colleague']), 'word.docx');
      await fetch(
        'https://canvas.example.com/upload?folder=01-start%2F_files' +
          '&name=word.docx',
        { method: 'POST', body },
      );
      await course.run(command);
      assert.equal(course.read(DOCX), 'from a colleague');

      const row = course.state().files[DOCX];
      const item = course.state().modules['01-start'].items;
      assert.equal(row.canvas_file_id, item['01-start/04-word.md'].canvas_id);
      assert.deepEqual(row.earlier_ids, [old]);
      await nothingLeft(course);

      // A change of either side after it is one change again.
      course.write(DOCX, 'edited here');
      assert.match(await course.run('push'), /2 items updated/);
      assert.equal(course.canvas.uploads.length, 1);
      await nothingLeft(course);
    });
  }
});

describe('a file that went up in this run', () => {
  it('is not sent again when Canvas will not return it', async (t) => {
    const course = filesCourse(t, {
      '01-start/_category_.json': MODULE,
      [PAGE]: page('Page', '[word](_files/word.docx)'),
      [DOCX]: 'old',
    });
    await course.run('push');
    course.write(DOCX, 'edited here');
    course.write('01-start/04-word.md', fileItem(false));
    const answerAgain = course.refuseReads(/\/api\/v1\/files\/\d+$/);
    await course.run('push');
    assert.equal(course.canvas.uploads.length, 1);
    answerAgain();
    await nothingLeft(course);
  });
});
