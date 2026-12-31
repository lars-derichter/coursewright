const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const log = require('../../cli/logger');
const { filesCourse } = require('../helpers/files-course');

/**
 * A question that a run could not ask is printed under `--quiet` as well: a
 * scripted run would hold it at every run, without a word (decision 73).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  log.configure();
  process.exitCode = 0;
});

const page = (title, text = title) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${text}.\n`;
const OLD = '01-week/02-two.md';
const TREE = { '01-week/01-one.md': page('One'), [OLD]: page('Two') };

/** What each command that cannot ask prints under `--quiet`. */
async function quietly(course) {
  const said = [];
  for (const [command, options] of [
    ['sync', {}],
    ['push', {}],
    ['pull', {}],
    ['status', {}],
    ['sync', { dryRun: true }],
  ]) {
    log.configure({ quiet: true });
    said.push([command, await course.run(command, options)]);
    log.configure();
    assert.equal(process.exitCode, 0, command);
    assert.deepEqual(course.canvas.writes(), [], command);
  }
  return said;
}

describe('a question a run holds', () => {
  it('is printed under `--quiet`: a page in no module', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    const { items } = course.state().modules['01-week'];
    course.canvas.dropItem(items[OLD].module_item_id);
    course.remove(OLD);
    course.write('01-week/02-again.md', page('Two', 'Another text'));
    for (const [command, output] of await quietly(course)) {
      assert.match(
        output,
        /^Still on Canvas, in no module\n {2}! 01-week\/02-two\.md is gone here and 01-week\/02-again\.md is new, and .*$/,
        command,
      );
    }
  });

  it('is printed under `--quiet`: a possible rename', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.move('01-week', '01-start');
    course.write('01-start/02-two.md', page('Quite other', 'Another text'));
    // The page beside it went along with the folder, and a run records that.
    await course.run('push');
    for (const [command, output] of await quietly(course)) {
      assert.match(
        output,
        /^Possible renames awaiting an answer\n {2}! 01-week\/02-two\.md may have been renamed to 01-start\/02-two\.md\. .*$/,
        command,
      );
    }
  });
});

it('prints nothing under `--quiet` when no question is held', async (t) => {
  const course = filesCourse(t, TREE);
  await course.run('push');
  course.write('01-week/03-new.md', page('New'));
  for (const options of [{ dryRun: true }, {}]) {
    log.configure({ quiet: true });
    assert.equal(await course.run('push', options), '');
  }
});
