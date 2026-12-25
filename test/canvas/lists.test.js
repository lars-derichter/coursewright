const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const { fakeList, fakeResponse } = require('../helpers/canvas-mock');
const { listAssignments } = require('../../lib/canvas/assignments');
const { list } = require('../../lib/canvas/client');
const { listDiscussions } = require('../../lib/canvas/discussions');
const { listExternalTools } = require('../../lib/canvas/external-tools');
const { listFiles } = require('../../lib/canvas/files');
const { listModuleItems, listModules } = require('../../lib/canvas/modules');
const { listPages } = require('../../lib/canvas/pages');
const { listQuizzes } = require('../../lib/canvas/quizzes');

/** The lists the engine reads. A new one belongs here, and goes by `list`. */
const LISTS = {
  assignments: () => listAssignments(1),
  'discussion topics': () => listDiscussions(1),
  'external tools': () => listExternalTools(1),
  files: () => listFiles(1),
  'files of a folder': () => listFiles(1, 2),
  modules: () => listModules(1),
  'module items': () => listModuleItems(1, 2),
  pages: () => listPages(1),
  quizzes: () => listQuizzes(1),
};

/** Answer every request with a page of the same list. */
function canvasWith(count) {
  const rows = Array.from({ length: count }, (_, i) => ({ id: i + 1 }));
  const asked = [];
  mock.method(global, 'fetch', async (url) => {
    asked.push(url);
    return fakeList(rows, url);
  });
  return { rows, asked };
}

afterEach(() => mock.restoreAll());

describe('a list of a Canvas course', () => {
  for (const [name, read] of Object.entries(LISTS)) {
    it(`takes three requests for 250 ${name}`, async () => {
      const { rows, asked } = canvasWith(250);
      assert.deepEqual(await read(), rows);
      assert.equal(asked.length, 3, asked.join('\n'));
      for (const url of asked) assert.match(url, /[?&]per_page=100(&|$)/);
    });
  }

  it('keeps what else the address asks', async () => {
    const { asked } = canvasWith(1);
    await listExternalTools(1);
    const { searchParams } = new URL(asked[0]);
    assert.equal(searchParams.get('include_parents'), 'true');
    assert.equal(searchParams.get('per_page'), '100');
  });

  it('is followed at the page size Canvas names', async () => {
    const next = 'https://canvas.example.com/api/v1/x?page=2&per_page=50';
    const asked = [];
    mock.method(global, 'fetch', async (url) => {
      asked.push(url);
      return asked.length === 1
        ? fakeResponse([1], { headers: { link: `<${next}>; rel="next"` } })
        : fakeResponse([2]);
    });
    assert.deepEqual(await list('/api/v1/x'), [1, 2]);
    assert.equal(asked[1], next);
  });
});
