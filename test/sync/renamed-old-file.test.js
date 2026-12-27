const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { quietSections } = require('../../cli/canvas/report');
const { filesCourse } = require('../helpers/files-course');

/**
 * A push that takes a file item to another binary deletes the file the item was
 * on. Not one that somebody renamed in Canvas since: that is somebody saying the
 * file is theirs now, as it is for a prune. In the live run of part 7b
 * (`p7b-g2c-push`) a colleague's `two-b-renamed.docx` went.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const ITEM = '01-start/01-word.md';
const wrapper = (ref, published = true) =>
  `---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/${ref}\n` +
  `published: ${published}\n---\n`;
const tree = (first = 'first.docx', published = true) => ({
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [ITEM]: wrapper(first, published),
  [`01-start/_files/${first}`]: 'first',
  '01-start/_files/second.docx': 'second',
});

const rowOf = (course) => course.state().modules['01-start'].items[ITEM];
const requests = (course) =>
  course.canvas
    .requests()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
const deleted = (course, id) =>
  requests(course).includes(`DELETE /api/v1/files/${id}`);
const TITLE = 'Left on Canvas (renamed there while a file item was on it)';

/** A course whose item is on a file, before anything goes to another one. */
async function pushed(t, ...args) {
  const course = filesCourse(t, tree(...args));
  await course.run('push');
  return { course, first: rowOf(course).canvas_id };
}

describe('the old file of a file item that goes to another binary', () => {
  it('stays when somebody renamed it in Canvas, and is named', async (t) => {
    for (const [command, options, published] of [
      ['push', {}, true],
      // As `p7b-g2c-push`: unpublished here, opened and renamed there.
      ['push', {}, false],
      ['sync', { conflict: 'local' }, true],
    ]) {
      const usual = await pushed(t, 'first.docx', published);
      usual.course.canvas.file(usual.first).published = true;
      usual.course.write(ITEM, wrapper('second.docx', published));
      await usual.course.run(command, options);
      assert.ok(deleted(usual.course, usual.first));
      mock.restoreAll();

      const { course, first } = await pushed(t, 'first.docx', published);
      Object.assign(course.canvas.file(first), {
        name: 'theirs.docx',
        published: true,
      });
      course.write(ITEM, wrapper('second.docx', published));
      const out = await course.run(command, options);
      assert.equal(process.exitCode, 0, out);
      assert.equal(course.canvas.file(first)?.name, 'theirs.docx');
      assert.notEqual(rowOf(course).canvas_id, first);
      const at = out.indexOf(TITLE);
      assert.notEqual(at, -1, out);
      assert.ok(
        out
          .slice(at)
          .startsWith(
            `${TITLE}\n  - "theirs.docx" (Canvas file ${first}), which ` +
              `${ITEM} was on as "first.docx"`,
          ),
        out,
      );
      // No later run says it, so one under `--quiet` does.
      assert.ok(quietSections(out.split('\n')).includes(TITLE));
      // The requests of the run that deletes, without the delete.
      const method = (each) => each.split(' ')[0];
      assert.deepEqual(
        requests(course).map(method),
        requests(usual.course)
          .filter((each) => !/^DELETE .*\/files\//.test(each))
          .map(method),
      );

      // Said once: nothing here knows of the file any more.
      assert.equal(course.state().left_files, undefined);
      const later = await course.run('push', { pruneCanvas: true });
      assert.doesNotMatch(later, /theirs/);
      assert.ok(course.canvas.file(first));
      mock.restoreAll();
    }
  });

  it('stays as well when the item keeps its binary with other bytes', async (t) => {
    const { course, first } = await pushed(t);
    course.canvas.file(first).name = 'theirs.docx';
    course.write('01-start/_files/first.docx', 'changed');
    const out = await course.run('push');
    assert.ok(out.includes(TITLE), out);
    assert.ok(course.canvas.file(first));
  });

  it('is listed by the next run when this one was cut off', async (t) => {
    for (let at = 1; ; at += 1) {
      const { course, first } = await pushed(t);
      course.canvas.file(first).name = 'theirs.docx';
      course.write(ITEM, wrapper('second.docx'));
      const died = await course.die('push', at, {}, { lost: true });
      if (died === null) break;
      if (!/^DELETE .*\/items\//.test(died)) {
        mock.restoreAll();
        continue;
      }
      const out = await course.run('push', { pruneCanvas: true });
      assert.match(out, /left alone: it is called "theirs\.docx" on Canvas/);
      assert.ok(course.canvas.file(first));
      assert.equal(course.state().left_files, undefined);
      return;
    }
    assert.fail('no run died before the old module item went');
  });

  it('goes when it has the name it went up under', async (t) => {
    // Canvas keeps that name as an address spells it.
    for (const name of [
      'first.docx',
      'mijn plan.docx',
      'caf\u00e9 100%.docx',
      'c++ a+b.docx',
      // The accent as a character of its own, as a Mac writes a name.
      'cafe\u0301.docx',
    ]) {
      const { course, first } = await pushed(t, name);
      // Changed there in another way, so the row does not describe it.
      course.canvas.file(first).published = false;
      course.write(ITEM, wrapper('second.docx'));
      const out = await course.run('push');
      assert.ok(deleted(course, first), name);
      assert.ok(!out.includes(TITLE), out);
      mock.restoreAll();
    }
  });

  it('goes when the course took the new name over', async (t) => {
    const { course, first } = await pushed(t);
    course.canvas.file(first).name = 'theirs.docx';
    await course.run('sync');
    assert.equal(rowOf(course).canvas_id, first);
    course.write(ITEM, wrapper('second.docx'));
    await course.run('push');
    assert.ok(deleted(course, first));
  });

  it('goes when Canvas gave it the name on a move of this course', async (t) => {
    const { course, first } = await pushed(t);
    course.canvas.file(first).name = 'first-1.docx';
    const state = course.state();
    state.modules['01-start'].items[ITEM].canvas_name = 'first-1.docx';
    course.setState(state);
    course.write(ITEM, wrapper('second.docx'));
    await course.run('push');
    assert.ok(deleted(course, first));
  });
});
