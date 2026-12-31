const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A link with a backslash between its folders, `[there](..\02-more\02-to.md)`,
 * names no item: a backslash is a letter of a name in an address, to the
 * website and to a push alike, so Canvas has the link as it is typed whatever a
 * run makes. The run that gives the item its address is therefore not to mark
 * the page (`markLinkers`, by `linkTargets`): it would go up again with the
 * same body, once for every such run.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const FROM = '01-week/01-from.md';
const TO = '02-more/02-to.md';
const TYPED = '..\\02-more\\02-to.md';
const page = (title, text) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${text}\n`;
const category = (label, position) =>
  JSON.stringify({ label, position, customProps: { published: true } });
const TREE = {
  '01-week/_category_.json': category('Week', 1),
  [FROM]: page('From', 'Nothing yet.'),
  '02-more/_category_.json': category('More', 2),
  '02-more/01-other.md': page('Other', 'Other.'),
};

const rowOf = (course, itemPath) =>
  course.state().modules[itemPath.split('/')[0]].items[itemPath] ?? {};
const bodyOf = (course) =>
  course.canvas.page(rowOf(course, FROM).page_url)?.body;
const sent = (course) =>
  course.canvas.writes().map(({ method, url }) => {
    return `${method} ${new URL(url).pathname.replace(/.*\/4242\//, '')}`;
  });
const NOTE = /links to an item that this run gave its address on Canvas/;

describe('a page whose link has a backslash between its folders', () => {
  it('is not sent again by the run that makes the item the link looks like', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(FROM, page('From', `See [there](${TYPED}).`));
    course.write(TO, page('To', 'To.'));
    await course.run('push', { module: '01-week' });
    const before = bodyOf(course);
    assert.ok(before.includes(`href="${TYPED}"`), before);
    course.canvas.reset();

    // The run that makes the item: the page is none of its business.
    const output = await course.run('push');
    assert.doesNotMatch(output, NOTE);
    assert.equal(rowOf(course, FROM).relink, undefined);
    assert.deepEqual(sent(course), ['POST pages', 'POST modules/1001/items']);
    assert.equal(bodyOf(course), before);

    course.canvas.reset();
    assert.doesNotMatch(await course.run('push'), NOTE);
    assert.deepEqual(sent(course), []);
  });

  it('goes up with the address of the item once the link is written with `/`', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    course.write(FROM, page('From', `See [there](${TYPED}).`));
    course.write(TO, page('To', 'To.'));
    await course.run('push');
    assert.ok(bodyOf(course).includes(`href="${TYPED}"`), bodyOf(course));

    course.write(FROM, page('From', 'See [there](../02-more/02-to.md).'));
    await course.run('push');
    const { page_url: url } = rowOf(course, TO);
    assert.ok(
      bodyOf(course).includes(`/courses/4242/pages/${url}"`),
      bodyOf(course),
    );
  });
});
