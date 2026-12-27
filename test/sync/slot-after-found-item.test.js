const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { createModuleItem } = require('../../lib/canvas/modules');
const { filesCourse } = require('../helpers/files-course');

/**
 * Where a new item goes when the one before it is in its module on Canvas
 * under an id its row does not have. The row gets the id in the same run, after
 * the creates, so the new item took its place after what came before that one.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title) => `---\ntitle: ${title}\npublished: true\n---\n\nx\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\npublished: true\nfile_ref: ${ref}\n---\n`;

const POSTED_ITEM = /^POST .*\/items$/;

describe('a new item after one Canvas holds under another id', () => {
  it('is below the page a run made that was cut off', async (t) => {
    const course = filesCourse(t, {
      '01-start/01-basics.md': page('Basics'),
      '02-next/01-old.md': page('Old'),
    });
    await course.run('push');
    const { canvas_module_id: moduleId } = course.state().modules['02-next'];
    course.remove('02-next/01-old.md');
    course.write('02-next/01-more.md', page('More'));
    course.write('02-next/02-word.md', wrapper('Word', '_files/word.docx'));
    course.write('02-next/_files/word.docx', 'bytes');

    const prune = { pruneCanvas: true };
    assert.match(await course.die('sync', 2, prune), POSTED_ITEM);
    assert.deepEqual(course.canvas.titles(moduleId), ['More', 'Old']);

    await course.run('sync', prune);
    assert.deepEqual(course.canvas.titles(moduleId), ['More', 'Word']);

    const before = course.entries('02-next');
    await course.run('pull');
    assert.deepEqual(course.entries('02-next'), before);
  });

  it('is below one that somebody added again in Canvas', async (t) => {
    const course = filesCourse(t, {
      '01-start/01-basics.md': page('Basics'),
      '01-start/02-more.md': page('More'),
    });
    await course.run('push');
    const module = course.state().modules['01-start'];
    const moduleId = module.canvas_module_id;
    const { module_item_id: itemId, page_url: pageUrl } =
      module.items['01-start/02-more.md'];
    course.canvas.dropItem(itemId);
    await createModuleItem(4242, moduleId, {
      title: 'More',
      type: 'Page',
      pageUrl,
      position: 2,
    });
    course.write('01-start/03-last.md', page('Last'));

    await course.run('push');
    assert.deepEqual(course.canvas.titles(moduleId), [
      'Basics',
      'More',
      'Last',
    ]);
  });
});
