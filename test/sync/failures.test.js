const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { _actionTypes: types } = require('../../lib/sync/apply');
const { DOING, couldNot } = require('../../lib/sync/failures');
const { filesCourse } = require('../helpers/files-course');

/**
 * What a run says when one of its actions fails: what could not be done, in the
 * words of somebody who writes a course. A live push of 2 January said
 * "update-canvas-item failed for 05-objects/02-te.md" of an upload.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const AT = '01-start/02-word.md';
const PAGE = '01-start/01-page.md';
const DOCX = '01-start/_files/word.docx';
const PNG = '01-start/_files/plan.png';
const wrapper = (title = 'Word') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/word.docx\npublished: true\n---\n`;
const page = (body) => `---\ntitle: Page\npublished: true\n---\n\n${body}\n`;
const TREE = {
  '01-start/_category_.json': JSON.stringify({
    label: 'Start',
    customProps: { published: true },
  }),
  [AT]: wrapper(),
  [DOCX]: 'word',
  [PAGE]: page('Text.'),
};

describe('the words for an action that failed', () => {
  it('are there for every action, and for nothing else', () => {
    assert.deepEqual(Object.keys(DOING).sort(), [...types].sort());
  });

  for (const type of types) {
    it(`do not have the name of it: ${type}`, () => {
      const action = { type, itemPath: AT, canvasType: 'file' };
      for (const published of [true, false]) {
        const said = couldNot({ ...action, published }, new Error('no'));
        assert.match(said, /^could not [a-z]/);
        assert.ok(said.includes(AT), said);
        assert.ok(!said.includes(type), said);
        assert.doesNotMatch(said, /undefined|null|\bfor$/);
      }
    });
  }

  it('do without a path where the action has none', () => {
    assert.equal(
      couldNot({ type: 'forget-left-file', canvasFileId: '7' }),
      'could not bring .canvas-sync.json up to date',
    );
  });

  it('say which state could not be given', () => {
    const publish = (type, published) =>
      couldNot({ type, folder: '01-start', published });
    assert.equal(
      publish('publish-canvas-module', false),
      'could not unpublish the module 01-start on Canvas',
    );
    assert.equal(
      publish('publish-local-module', true),
      'could not write `published: true` into 01-start/_category_.json',
    );
  });

  it('say of a save that failed that the action itself was done', () => {
    assert.equal(
      couldNot({ type: 'update-canvas-item', itemPath: AT }, new Error('no'), {
        isDone: true,
      }),
      `could not bring .canvas-sync.json up to date for ${AT}`,
    );
  });
});

describe('a run in which a request fails', () => {
  /** Have each request that `matches` lose its connection: a PUT goes again. */
  async function failing(course, command, matches) {
    const live = globalThis.fetch;
    let isDone = false;
    globalThis.fetch = (url, init = {}) => {
      const asked = `${init.method ?? 'GET'} ${new URL(url).pathname}`;
      if (!matches.test(asked)) return live(url, init);
      isDone = true;
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
      });
    };
    try {
      const out = await course.run(command);
      assert.ok(isDone, 'no such request');
      assert.equal(process.exitCode, 1);
      assert.doesNotMatch(out, new RegExp(`(?:${types.join('|')})\\b`));
      const [line] = /^ {2}\[\w+\] .*$/m.exec(out) ?? [];
      return line?.trim();
    } finally {
      globalThis.fetch = live;
      process.exitCode = 0;
    }
  }
  const REASON = ': The connection to canvas.example.com failed (ECONNRESET)';

  for (const [what, edit, matches, said] of [
    [
      'the upload for a file item',
      (course) => course.write(DOCX, 'other'),
      /^POST .*\/files$/,
      `could not upload ${DOCX} to Canvas for ${AT}`,
    ],
    [
      'the bytes of that upload',
      (course) => course.write(DOCX, 'other'),
      /^POST .*\/upload$/,
      `could not upload ${DOCX} to Canvas for ${AT}`,
    ],
    [
      'the upload of an image',
      (course) => {
        course.write(PNG, 'png');
        course.write(PAGE, page('![Plan](_files/plan.png)'));
      },
      /^POST .*\/files$/,
      `could not upload ${PNG} to Canvas for ${PAGE}`,
    ],
    [
      'the update of a page',
      (course) => course.write(PAGE, page('More.')),
      /^PUT .*\/pages\//,
      `could not update the page ${PAGE} on Canvas`,
    ],
    [
      'the title of a file item',
      (course) => course.write(AT, wrapper('Words')),
      /^PUT .*\/items\//,
      `could not update the file item ${AT} on Canvas`,
    ],
    [
      'the create of a page',
      (course) => course.write('01-start/03-new.md', page('New.')),
      /^POST .*\/pages$/,
      'could not make the page 01-start/03-new.md',
    ],
    [
      'the module item of a new page',
      (course) => course.write('01-start/03-new.md', page('New.')),
      /^POST .*\/items$/,
      'could not put the page 01-start/03-new.md in its module on Canvas',
    ],
  ]) {
    it(`says what failed: ${what}`, async (t) => {
      const course = filesCourse(t, TREE);
      await course.run('push');
      edit(course);
      const line = await failing(course, 'push', matches);
      assert.ok(line?.startsWith(`[push] ${said}:`), line);
      assert.ok(line.endsWith(REASON), line);
      await course.run('push');
      assert.equal(process.exitCode, 0);
    });
  }
});
