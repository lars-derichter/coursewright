const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const log = require('../../cli/logger');
const { countComments } = require('../../lib/sync/lost-comments');

/**
 * Canvas stores no HTML comment and the converter reads none, so a run that
 * writes the text of Canvas over a file here takes every comment out of it. An
 * author keeps a solution or a note to a colleague in one.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  log.configure({ quiet: false });
  process.exitCode = 0;
});

const PAGE = '01-intro/01-page.md';
const OTHER = '01-intro/02-other.md';
const TASK = '01-intro/03-task.md';
const TALK = '01-intro/04-talk.md';
const TITLE = 'Comments not brought back (Canvas keeps none)';
const AHEAD = 'Comments that would not come back (Canvas keeps none)';
const TWO =
  'Read this.\n\n<!-- the solution is 4 -->\n\nAnd <!-- ask An --> that.';
const FENCED = '```html\n<!-- an example -->\n```\n\nAnd `<!-- this -->` too.';

const item = (title, body, type) =>
  `---\ntitle: ${title}\n${type ? `canvas_type: ${type}\n` : ''}---\n\n${body}\n`;

/** The lines under a title of the report. */
function under(title, output) {
  const lines = output.split('\n');
  const start = lines.indexOf(title);
  if (start < 0) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith('  '));
  return end < 0 ? rest : rest.slice(0, end);
}

/** A course in step, whose page was edited on Canvas since. */
async function edited(t, body = TWO) {
  const course = filesCourse(t, {
    [PAGE]: item('Page', body),
    [OTHER]: item('Other', TWO),
  });
  await course.run('push');
  course.canvas.editPage('page', { body: '<p>Written on Canvas.</p>' });
  return course;
}

describe('the comments of a page that Canvas writes over', () => {
  for (const command of ['pull', 'sync']) {
    it(`are counted once in a ${command}, and before it`, async (t) => {
      const course = await edited(t);
      for (const [preview, options] of [
        ['status', {}],
        [command, { dryRun: true }],
      ]) {
        const [line, why, ...more] = under(
          AHEAD,
          await course.run(preview, options),
        );
        assert.equal(line, `  - ${PAGE}: 2 comments`, preview);
        assert.match(why, /would come down has none.*`git diff` would show/);
        assert.deepEqual(more, []);
      }
      assert.match(course.read(PAGE), /the solution is 4/);

      const out = await course.run(command);
      assert.equal(process.exitCode, 0);
      const [line, why, ...more] = under(TITLE, out);
      assert.equal(line, `  - ${PAGE}: 2 comments`, out);
      assert.match(
        why,
        /the text that came down has none\. The last commit .*`git diff` shows them/,
      );
      assert.deepEqual(more, []);
      assert.doesNotMatch(course.read(PAGE), /<!--/);

      assert.doesNotMatch(await course.run(command), /Comments/);
    });
  }

  it('are counted for an assignment and a discussion as well', async (t) => {
    const course = filesCourse(t, {
      [TASK]: item('Task', TWO, 'assignment'),
      [TALK]: item('Talk', 'One <!-- note -->.', 'discussion'),
    });
    await course.run('push');
    const { items } = course.state().modules['01-intro'];
    course.canvas.editAssignment(items[TASK].canvas_id, {
      description: '<p>T</p>',
    });
    course.canvas.editDiscussion(items[TALK].canvas_id, {
      message: '<p>D</p>',
    });
    const lines = under(TITLE, await course.run('pull'));
    assert.deepEqual(lines.slice(0, 2), [
      `  - ${TASK}: 2 comments`,
      `  - ${TALK}: 1 comment`,
    ]);
  });

  it('are named when the policy settles a conflict for Canvas', async (t) => {
    const course = await edited(t);
    course.write(PAGE, item('Page', `${TWO}\n\nEdited here.`));
    const options = { conflict: 'canvas' };
    const ahead = await course.run('sync', { ...options, dryRun: true });
    assert.equal(under(AHEAD, ahead)[0], `  - ${PAGE}: 2 comments`);
    const out = await course.run('sync', options);
    assert.equal(under(TITLE, out)[0], `  - ${PAGE}: 2 comments`);
  });

  it('are named under --quiet, as no later run says it', async (t) => {
    const course = await edited(t);
    log.configure({ quiet: true });
    assert.equal(
      under(TITLE, await course.run('pull'))[0],
      `  - ${PAGE}: 2 comments`,
    );
  });
});

describe('nothing is said of the comments', () => {
  /** Of the page, that is: the other one lost its own, and is named alone. */
  const namesTheOther = async (course, command, options = {}) => {
    course.canvas.editPage('other', { body: '<p>Written there too.</p>' });
    for (const [title, dryRun] of [
      [AHEAD, true],
      [TITLE, false],
    ]) {
      const out = await course.run(command, { ...options, dryRun });
      assert.deepEqual(
        under(title, out).slice(0, -1),
        [`  - ${OTHER}: 2 comments`],
        out,
      );
    }
  };

  for (const [what, body] of [
    ['without one', 'Read this.'],
    ['with one in code only', FENCED],
  ]) {
    it(`of a page ${what}`, async (t) => {
      const course = await edited(t, body);
      await namesTheOther(course, 'pull');
      assert.match(course.read(PAGE), /Written on Canvas/);
    });
  }

  it('when the policy settles a conflict for the file here', async (t) => {
    const course = await edited(t);
    course.write(PAGE, item('Page', `${TWO}\n\nEdited here.`));
    await namesTheOther(course, 'sync', { conflict: 'local' });
    assert.match(course.read(PAGE), /the solution is 4/);
  });

  it('of a page that is not written, with uncommitted changes', async (t) => {
    const course = await edited(t);
    const gitDirty = {
      available: true,
      paths: new Set([PAGE]),
      files: new Set([PAGE]),
      reason: null,
    };
    await namesTheOther(course, 'pull', { gitDirty });
    assert.match(course.read(PAGE), /the solution is 4/);
  });

  it('of a page that comes down for the first time', async (t) => {
    const course = await edited(t);
    // As on a clone that has neither the page nor its row.
    course.remove(PAGE);
    const state = course.state();
    delete state.modules['01-intro'].items[PAGE];
    course.setState(state);
    await namesTheOther(course, 'pull');
    assert.match(course.read(PAGE), /Written on Canvas/);
  });

  it('in a push, which writes no page here', async (t) => {
    const course = await edited(t);
    for (const dryRun of [true, false]) {
      const out = await course.run('push', { dryRun });
      assert.doesNotMatch(out, /Comments/);
    }
  });
});

describe('countComments', () => {
  for (const [text, count] of [
    ['a <!-- one --> b <!-- two -->', 2],
    ['- <!-- one --> <!-- two -->\n- text', 2],
    ['> <!-- one -->\n> <!-- two\n> lines -->', 2],
    ['<!-- never closed\n\nto the end', 1],
    ['- <!-- one --> <!-- left open', 2],
    ['    <!-- an indented block -->', 0],
    ['no comment, and a --> arrow', 0],
  ]) {
    it(`finds ${count} in ${JSON.stringify(text)}`, () => {
      assert.equal(countComments(`${text}\n`), count);
    });
  }
});
