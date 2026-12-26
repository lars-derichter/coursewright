const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

// A handout dropped into the module as it is: the file is the item. A pull of
// it wrote a wrapper at its path, which a text file was replaced by and the
// next push sent to Canvas as the handout, and refused a file that is no text
// as changed since it was read, on every run.

const BARE = '01-intro/03-scores.csv';
const NO_TEXT = [0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xfe, 0x80];

async function pushed(t, mine) {
  const course = filesCourse(t, { [BARE]: mine });
  await course.run('push');
  const row = course.state().modules['01-intro'].items[BARE];
  return { course, row };
}

/** Nothing goes back up after it, and nothing comes down. */
async function settles(course, bytes) {
  const settled = course.state();
  await course.run('sync');
  assert.deepEqual(course.canvas.writes(), []);
  assert.deepEqual(course.bytes(BARE), Buffer.from(bytes));
  assert.deepEqual(course.state(), settled);
}

describe('a file without a wrapper that changed in Canvas', () => {
  for (const [what, mine, theirs] of [
    ['text', 'name,score\n', 'name,score,remark\n'],
    ['no text', Buffer.from(NO_TEXT), Buffer.from([...NO_TEXT, 0x81, 0x0a])],
  ]) {
    for (const command of ['pull', 'sync']) {
      it(`comes down where it is when it was replaced, ${what}, on a ${command}`, async (t) => {
        const { course, row } = await pushed(t, mine);
        const { folder, name } = course.canvas.file(row.canvas_id);
        const by = course.canvas.addFile({
          folder: `${folder}-x`,
          name,
          bytes: theirs,
          published: true,
        });
        course.canvas.replaceFile(row.canvas_id, by.id);
        course.canvas.repointFile(row.canvas_id, by.id);
        const output = await course.run(command);

        assert.doesNotMatch(output, /Skipped/);
        assert.deepEqual(course.bytes(BARE), Buffer.from(theirs));
        assert.deepEqual(course.entries('01-intro'), ['03-scores.csv']);
        const pulled = course.state().modules['01-intro'].items[BARE];
        assert.equal(pulled.canvas_id, by.id);
        assert.deepEqual(pulled.earlier_ids, [row.canvas_id]);
        await settles(course, theirs);
      });

      it(`stays what it is when it got another name there, ${what}, on a ${command}`, async (t) => {
        const { course, row } = await pushed(t, mine);
        course.canvas.file(row.canvas_id).name = 'scores-2026.csv';
        const output = await course.run(command);

        assert.doesNotMatch(output, /Skipped/);
        assert.deepEqual(course.bytes(BARE), Buffer.from(mine));
        assert.deepEqual(course.entries('01-intro'), ['03-scores.csv']);
        await settles(course, mine);
        assert.equal(course.canvas.file(row.canvas_id).name, 'scores-2026.csv');
      });
    }
  }
});
