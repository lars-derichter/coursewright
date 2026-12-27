const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * The second pass for links in a run that renumbered the page they are on. It
 * looked the page up by the name the plan has, found no row and left the link
 * as the file spells it, `../02-more/02-d.md`, in the page on Canvas. The
 * renumber does not change such a link, so no later run sent the page again.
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
const FOLDER = JSON.stringify({ customProps: { published: true } });

describe('a link to a page made later in a run that renumbers its own', () => {
  it('leads to that page on Canvas', async (t) => {
    const course = filesCourse(t, {
      '01-intro/_category_.json': FOLDER,
      '01-intro/01-a.md': page('A'),
      '01-intro/03-b.md': page('B'),
      '02-more/_category_.json': FOLDER,
      '02-more/01-first.md': page('First'),
    });
    await course.run('push');
    const rows = () => course.state().modules['01-intro'].items;

    // Canvas has B first now. Here a page is new, and links to another new one.
    course.canvas.moveItem(rows()['01-intro/03-b.md'].module_item_id, 1);
    course.write('01-intro/02-c.md', page('C', '[d](../02-more/02-d.md)'));
    course.write('02-more/02-d.md', page('D'));
    await course.run('sync');

    assert.deepEqual(course.entries('01-intro'), [
      '01-b.md',
      '02-a.md',
      '03-c.md',
      '_category_.json',
    ]);
    const { page_url: from } = rows()['01-intro/03-c.md'];
    const { page_url: to } =
      course.state().modules['02-more'].items['02-more/02-d.md'];
    assert.match(
      course.canvas.page(from).body,
      new RegExp(`href="[^"]*/courses/4242/pages/${to}"`),
    );
    assert.equal(process.exitCode, 0);

    // And its row says so: nothing is left for another run.
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });
});
