const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A course with footnotes that a release synced, 1.10.0 or 2.0.0-beta.1, read
 * by this version, whose pull writes a footnote as it was typed where theirs
 * wrote `Text\[^1\].`. No fingerprint that either release recorded is made of
 * what a pull writes, so nothing is to be done for such a course, and no
 * upgrade code stands between the two: a `canvas_markdown_hash`, which is, came
 * after both.
 */

const PAGE = '01-week/01-page.md';
const TASK = '01-week/02-task.md';
const TALK = '01-week/03-talk.md';
const ITEMS = [PAGE, TASK, TALK];

const file = (title, type) =>
  `---\ntitle: ${title}\n${type ? `canvas_type: ${type}\n` : ''}` +
  'published: true\n---\n\nText[^1].\n\n[^1]: A longer note.\n';
const TREE = {
  '01-week/_category_.json': JSON.stringify({
    label: 'Week',
    position: 1,
    customProps: { published: true },
  }),
  [PAGE]: file('Page'),
  [TASK]: file('Task', 'assignment'),
  [TALK]: file('Talk', 'discussion'),
};

// What each release sent for the three, and what its push recorded: taken by
// running `push` of the tags v1.10.0 and v2.0.0-beta.1 on this course, against
// the same fake of Canvas. The two releases agree in every value.
const SENT = '<p>Text[^1].</p>\n<p>[^1]: A longer note.</p>\n';
const RECORDED = {
  [PAGE]: {
    local_hash:
      'cee2bf5c9966de1ae7e0227dc2a92e29a14b639770b8222efce8e7434d498235',
    canvas_hash:
      '61ccd490e0410235cb2b18d025e71f9aa7e5dd448b97196484f13c41d605311b',
  },
  [TASK]: {
    local_hash:
      '83dfae64af3dcb1bb036a3855466081ffc9f0d2f297b9c11cbd33b1152154ee0',
    canvas_hash:
      'cdd45f959cc592cb402ec8ac13ae547a654e361ec89364b527f47da0ac1a69cc',
  },
  [TALK]: {
    local_hash:
      '9c0d02296b127db5a13848fd59e36491f57074b40f6465b62b0a94236ec69bcc',
    canvas_hash:
      'cd533acb3be5644b8694b743348ee2b98a81666554889bfc09662bc6e90c1ae4',
  },
};
/** The fields of a row those releases wrote. */
const KEPT = [
  'canvas_type',
  'canvas_id',
  'page_url',
  'title',
  'synced_at',
  'module_item_id',
  'indent',
  'canvas_updated_at',
];

const rowsOf = (state) => state.modules['01-week'].items;

/** The course on Canvas, with the sync state such a release left. */
async function synced(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const state = course.state();
  const rows = rowsOf(state);
  const bodies = [
    course.canvas.page('page').body,
    course.canvas.assignment(rows[TASK].canvas_id).description,
    course.canvas.discussion(rows[TALK].canvas_id).message,
  ];
  assert.deepEqual(bodies, [SENT, SENT, SENT], 'Canvas has what they sent');
  for (const itemPath of ITEMS) {
    const row = rows[itemPath];
    rows[itemPath] = {
      ...Object.fromEntries(
        KEPT.filter((key) => key in row).map((key) => [key, row[key]]),
      ),
      ...RECORDED[itemPath],
    };
  }
  delete state.modules['01-week'].published;
  state.last_sync = '2026-08-20T12:00:00.000Z';
  course.setState(state);
  return { ...course, row: (item) => rowsOf(course.state())[item] };
}

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('a course with footnotes that 1.10.0 or 2.0.0-beta.1 synced', () => {
  for (const name of ['status', 'push', 'sync', 'pull']) {
    it(`has nothing to do for a ${name}`, async (t) => {
      const course = await synced(t);
      const output = await course.run(name);
      assert.deepEqual(course.canvas.writes(), []);
      assert.doesNotMatch(output, /updated|[Cc]onflict|Needs a decision/);
      for (const itemPath of ITEMS) {
        assert.equal(course.read(itemPath), TREE[itemPath]);
      }
    });
  }

  it('reads a save in the editor as no change once a run has written its state', async (t) => {
    const course = await synced(t);
    await course.run('sync');
    for (const itemPath of ITEMS) {
      assert.match(course.row(itemPath).canvas_markdown_hash, /^[0-9a-f]{64}$/);
    }

    // The editor writes no line between two paragraphs.
    const saved = (body) => body.replaceAll('\n', '');
    const task = course.row(TASK).canvas_id;
    const talk = course.canvas.discussion(course.row(TALK).canvas_id);
    course.canvas.editPage('page', { body: saved(SENT) });
    course.canvas.editAssignment(task, { description: saved(SENT) });
    talk.message = saved(SENT);
    for (const itemPath of ITEMS) {
      course.write(itemPath, `${TREE[itemPath]}\nMore.\n`);
    }

    const output = await course.run('status');
    assert.match(output, /3 items updated/);
    assert.doesNotMatch(output, /[Cc]onflict/);
  });
});
