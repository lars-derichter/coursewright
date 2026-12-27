const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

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
    ['the title of a page', '02-chapter/03-more.md', page('Further')],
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
