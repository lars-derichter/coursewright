const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const readline = require('node:readline');

/**
 * A module folder and a subfolder in it, renamed by hand in one go with one of
 * the files in them edited: route `r4` of the Windows session of 26 December
 * 2026. The edited file was not followed, so it was made a second time and its
 * item stayed behind in the old module, which the next sync wrote here again.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body = 'x') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const folder = (label) =>
  JSON.stringify({ label, customProps: { published: true } });

/** The module item of each path of a module. */
const idsOf = (rows) =>
  Object.fromEntries(
    Object.entries(rows).map(([itemPath, row]) => [
      itemPath,
      row.module_item_id,
    ]),
  );

/** A synced module `01-start/`, then renamed with its subfolder. */
async function renamed(t, extra = {}) {
  const course = filesCourse(t, {
    '01-start/_category_.json': folder('Start'),
    '01-start/01-intro.md': page('Intro'),
    '01-start/02-part/_category_.json': folder('Part'),
    '01-start/02-part/02-inside.md': page('Inside'),
    '01-start/02-part/03-more.md': page('More'),
    ...extra,
  });
  await course.run('push');
  const { items } = course.state().modules['01-start'];
  const before = Object.fromEntries(
    Object.entries(idsOf(items)).map(([itemPath, id]) => [
      itemPath
        .replace('01-start/', '01-begin/')
        .replace('/02-part', '/02-chapter'),
      id,
    ]),
  );
  course.move('01-start/02-part', '01-start/02-chapter');
  course.move('01-start', '01-begin');
  return { course, before };
}

const sent = (course) =>
  course.canvas
    .writes()
    .map(({ method, url }) => `${method} ${new URL(url).pathname}`);

describe('a module folder and a subfolder renamed here in one go', () => {
  for (const [what, file, contents, extra] of [
    [
      'a file without a wrapper',
      '02-chapter/01-doc.pdf',
      'new bytes',
      { '01-start/02-part/01-doc.pdf': 'old bytes' },
    ],
    ['a page', '02-chapter/03-more.md', page('More', 'edited')],
  ]) {
    // `fetch` lets go of an upload when it is collected, and Windows renames no
    // folder above an open file.
    const options = {
      skip:
        extra != null &&
        process.platform === 'win32' &&
        'a file the push sent is still open',
    };
    it(
      `settle in one sync, with ${what} edited as well`,
      options,
      async (t) => {
        const { course, before } = await renamed(t, extra);
        course.write(`01-begin/${file}`, contents);
        await course.run('sync');

        assert.deepEqual(
          idsOf(course.state().modules['01-begin'].items),
          before,
          'every item is the one it was',
        );
        assert.equal(
          sent(course).some((request) => request.startsWith('DELETE')),
          false,
        );

        await course.run('sync');
        assert.deepEqual(sent(course), []);
        assert.deepEqual(course.folders(), ['01-begin']);
      },
    );
  }
});

describe('a file under another title in a renamed folder', () => {
  // The file with a new title and other words, or another file under the name
  // of a deleted one: the state cannot tell which, so the run asks.
  const TYPES = {
    page: page('Quite other', 'different'),
    assignment: page('Quite other', 'different').replace(
      '---\n',
      '---\ncanvas_type: assignment\n',
    ),
  };
  const PLACES = [
    ['01-start', '01-begin'],
    ['01-start/02-part', '01-start/03-chapter'],
  ];
  const PARKED = /Possible renames awaiting an answer/;
  // A module for the folder is made, and no item.
  const MADE_OR_GONE = /^(POST .*\/(pages|assignments|items)|DELETE )/;

  /** Answer every question a command asks. */
  const answer = (t, word) =>
    t.mock.method(readline, 'createInterface', () => ({
      question: (_text, give) => give(word),
      on() {},
      once() {},
      off() {},
      removeListener() {},
      close() {},
    }));

  async function retitled(t, type, [from, to]) {
    const old = `${from}/03-more.md`;
    const now = `${to}/03-more.md`;
    const course = filesCourse(t, {
      '01-start/_category_.json': folder('Start'),
      '01-start/01-intro.md': page('Intro'),
      '01-start/02-part/_category_.json': folder('Part'),
      '01-start/02-part/02-inside.md': page('Inside'),
      [old]: TYPES[type].replace('Quite other', 'More'),
    });
    await course.run('push');
    const rowOf = (itemPath) =>
      course.state().modules[itemPath.split('/')[0]]?.items[itemPath];
    const before = rowOf(old);
    // One turn of the event loop, after which Windows renames the folder above
    // a file the push sent.
    await new Promise((resolve) => setTimeout(resolve, 0));
    course.move(from, to);
    course.write(now, TYPES[type]);
    return { course, old, now, rowOf, before };
  }

  for (const type of Object.keys(TYPES)) {
    for (const place of PLACES) {
      for (const command of ['sync', 'push']) {
        it(`is asked about and left by a ${command} that cannot ask, ${type} in ${place[1]}`, async (t) => {
          const { course, old, now, rowOf, before } = await retitled(
            t,
            type,
            place,
          );
          const first = {};
          for (const flags of [first, {}, { pruneCanvas: true }]) {
            const output = await course.run(command, flags);
            assert.match(output, PARKED);
            assert.ok(
              output.includes(`${old} may have been renamed to ${now}`),
              output,
            );
            // Neither a second object nor the old one written over or deleted:
            // the first run takes the rest of the folder along, and that is all.
            const about = new RegExp(`/${before.module_item_id}$`);
            assert.deepEqual(
              sent(course).filter(
                (each) => MADE_OR_GONE.test(each) || about.test(each),
              ),
              [],
            );
            if (flags !== first) assert.deepEqual(sent(course), []);
            assert.equal(rowOf(old).canvas_id, before.canvas_id);
            assert.equal(rowOf(old).module_item_id, before.module_item_id);
            assert.equal(rowOf(now), undefined);
          }
          assert.equal(course.read(now), TYPES[type]);
        });
      }

      it(`keeps its ${type} on Canvas once that is confirmed, in ${place[1]}`, async (t) => {
        const { course, old, now, rowOf, before } = await retitled(
          t,
          type,
          place,
        );
        answer(t, 'y');
        const output = await course.run('sync', { interactive: true });
        assert.equal(process.exitCode, 0, output);
        assert.doesNotMatch(output, PARKED);
        assert.ok(!output.includes(`- ${old}:`), output);
        assert.equal(rowOf(old), undefined);
        assert.equal(rowOf(now).canvas_id, before.canvas_id);
        assert.equal(rowOf(now).module_item_id, before.module_item_id);
        assert.ok(!sent(course).some((each) => MADE_OR_GONE.test(each)));
        assert.equal(course.read(now), TYPES[type]);
        assert.doesNotMatch(await course.run('status'), /03-more\.md/);
      });

      it(`keeps the question of its ${type} for the run that can ask, in ${place[1]}`, async (t) => {
        const { course, old, now, rowOf, before } = await retitled(
          t,
          type,
          place,
        );
        assert.match(await course.run('push'), PARKED);
        assert.equal(rowOf(old).rename_asked, true);
        assert.match(await course.run('status'), PARKED);

        answer(t, 'y');
        const output = await course.run('sync', { interactive: true });
        assert.doesNotMatch(output, PARKED);
        assert.equal(rowOf(old), undefined);
        assert.equal(rowOf(now).canvas_id, before.canvas_id);
        assert.equal(rowOf(now).rename_asked, undefined);
        assert.ok(!sent(course).some((each) => MADE_OR_GONE.test(each)));
      });

      it(`drops the question of its ${type} with the file, in ${place[1]}`, async (t) => {
        const { course, old, now, rowOf } = await retitled(t, type, place);
        assert.match(await course.run('push'), PARKED);
        course.remove(now);
        const output = await course.run('push');
        assert.doesNotMatch(output, PARKED);
        assert.ok(output.includes(`- ${old}: ${type} "More"`), output);
        assert.equal(rowOf(old).rename_asked, undefined);
      });

      it(`is a new ${type} beside the old one once that is denied, in ${place[1]}`, async (t) => {
        const { course, old, now, rowOf, before } = await retitled(
          t,
          type,
          place,
        );
        answer(t, 'n');
        for (let run = 0; run < 3; run += 1) {
          const output = await course.run('sync', { interactive: true });
          assert.equal(process.exitCode, 0, output);
          assert.match(output, /Orphaned on Canvas/);
          assert.ok(output.includes(`- ${old}: ${type} "More"`), output);
          assert.equal(rowOf(old).canvas_id, before.canvas_id);
          assert.notEqual(rowOf(now).canvas_id, before.canvas_id);
          if (run > 0) assert.deepEqual(sent(course), []);
        }
        assert.equal(course.read(now), TYPES[type]);

        // And a prune takes the old one alone.
        await course.run('sync', { pruneCanvas: true });
        assert.ok(!course.has(old));
        assert.match(await course.run('status'), /Nothing to do/);
        assert.ok(rowOf(now).module_item_id);
      });
    }
  }
});
