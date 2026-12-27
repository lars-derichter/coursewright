const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * An upload goes over a file that several file items here are on, and one of
 * them says `published: false`, which closes it for all. The report names what
 * says so, and not the item that is closed along with it: publishing that one
 * opens nothing.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const DOCX = '01-start/_files/course.docx';
const PAGE = '01-start/09-page.md';
const wrapper = (title, published) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/course.docx\n` +
  `published: ${published}\n---\n`;
const itemAt = (index) => `01-start/0${index + 1}-item.md`;

/** A page that shows the file, and an item on it for each state. */
function courseWith(t, states) {
  const course = filesCourse(t, {
    '01-start/_category_.json':
      '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
    [DOCX]: 'v1',
    [PAGE]:
      '---\ntitle: Page\npublished: true\n---\n\n[x](_files/course.docx)\n',
  });
  states.forEach((state, index) =>
    course.write(itemAt(index), wrapper(`Item ${index + 1}`, state)),
  );
  return course;
}

const LINE =
  /ocked on Canvas for an unpublished file item here\n {2}- [^;\n]*, on 01-start\/09-page\.md; (.*) closes? it\n(.*)/;
const namedIn = (out) => {
  const [, items] = LINE.exec(out) ?? [];
  assert.ok(items, out);
  return items.split(' and ');
};
const isOpen = (course) => {
  const { canvas_id: id } = course.state().modules['01-start'].items[itemAt(0)];
  return course.canvas.file(id).published !== false;
};

/** Each course, with the items a push names and those a sync does, by place. */
const CASES = [
  // A sync writes `published: false` into the first, so both say it then.
  { states: [true, false], push: [1], sync: [0, 1] },
  { states: [false, true], push: [0], sync: [0, 1] },
  { states: [true, false, true], push: [1], sync: [0, 1, 2] },
  { states: [true, false, false], push: [1, 2], sync: [0, 1, 2] },
];

describe('the item the report names as what closes a file', () => {
  for (const { states, ...expected } of CASES) {
    for (const command of ['push', 'sync']) {
      const wanted = expected[command].map(itemAt);
      const where = `${states.join(', ')} in a ${command}`;

      it(`is each that says so, and publishing them opens it: ${where}`, async (t) => {
        const course = courseWith(t, states);
        // The first upload, by items that are still to be made.
        const preview = await course.run(command, { dryRun: true });
        assert.deepEqual(namedIn(preview), wanted);
        const out = await course.run(command);
        assert.deepEqual(namedIn(out), wanted);
        assert.ok(!isOpen(course));

        const [, , advice] = LINE.exec(out);
        assert.match(
          advice,
          wanted.length > 1
            ? /publish each file item named with it: `npx coursewright publish <path…>`, then sync/
            : /publish the file item: `npx coursewright publish <path>`, then sync/,
        );
        for (const item of namedIn(out)) {
          course.write(
            item,
            course.read(item).replace('published: false', 'published: true'),
          );
        }
        await course.run(command);
        assert.equal(process.exitCode, 0);
        assert.ok(isOpen(course), 'the advice opens the file');
      });

      it(`is the same over a file that is there: ${where}`, async (t) => {
        const course = courseWith(t, states);
        await course.run('push');
        course.write(DOCX, 'v2');
        const previews = [await course.run(command, { dryRun: true })];
        if (command === 'sync') previews.push(await course.run('status'));
        for (const preview of previews) {
          assert.deepEqual(namedIn(preview), wanted);
        }
        assert.deepEqual(namedIn(await course.run(command)), wanted);
      });
    }
  }
});
