const { afterEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../../helpers/files-course');

/**
 * `caf&eacute;.png` is `café.png` on the website. Read as it is typed it was a
 * file that no page showed, and a prune deleted it.
 */
const page = (title, body) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;

const NAME = 'caf\u00e9';

describe('a prune of a file whose address has a named reference', () => {
  // A run that leaves something for the author to look at ends with 1.
  afterEach(() => {
    process.exitCode = 0;
  });

  const at = '../02-b/_files/caf&eacute;.png';
  for (const [form, body] of [
    ['an image', `![plan](${at})`],
    ['a link behind a definition', `[plan][p]\n\n[p]: ${at}`],
    ['an image in HTML', `<img src="${at}" alt="plan">`],
  ]) {
    it(`keeps the file on Canvas that ${form} shows`, async (t) => {
      const course = filesCourse(t, {
        '01-a/01-one.md': page('One', body),
        '02-b/01-two.md': page('Two', `![x](_files/${NAME}.png)`),
        [`02-b/_files/${NAME}.png`]: 'png',
      });
      await course.run('push');
      const [row] = Object.values(course.state().files);
      course.write('02-b/01-two.md', page('Two', 'Nothing'));
      await course.run('push', { pruneCanvas: true });
      assert.ok(course.canvas.file(row.canvas_file_id));
    });
  }

  it('keeps the file item here that a link names', async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': page('One', '[plan](02-caf&eacute;.pdf)'),
      [`01-a/02-${NAME}.pdf`]: 'pdf',
    });
    await course.run('push');
    const { items } = course.state().modules['01-a'];
    const file = Object.keys(items).find((each) => each.endsWith('.pdf'));
    course.canvas.dropItem(items[file].module_item_id);
    await course.run('sync', { pruneLocal: true });
    assert.equal(course.read(`01-a/02-${NAME}.pdf`), 'pdf');
  });
});
