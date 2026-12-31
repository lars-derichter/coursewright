const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { htmlToMarkdown } = require('../../lib/convert/html-to-markdown');
const { extractFileReferences } = require('../../lib/convert/link-resolver');
const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { linkTargets, relinkMarkdown } = require('../../lib/convert/relink');
const { filesCourse } = require('../helpers/files-course');

/**
 * The versions of a picture, `<source srcset>` in a `<picture>`. Canvas keeps
 * the attribute with a full address in it and drops it with a relative one
 * (measured on 27 December 2026, `p8-g2-probe-api`), and a push sent the
 * relative one.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-intro/01-page.md';
const HOST = 'https://thomasmore.instructure.com';
const PICTURE =
  '<picture><source srcset="_files/b.png"><img src="_files/b.png" alt="b"></picture>';

/** The Canvas address of a file here, by the ids of the live run. */
const IDS = { '_files/a.png': 14331011, '_files/b.png': 14331013 };
const fileResolver = (address) =>
  IDS[address] ? `${HOST}/courses/45083/files/${IDS[address]}/preview` : null;

describe('a push of a <source srcset>', () => {
  it('writes the address the live run found that Canvas keeps', () => {
    const at = fileResolver('_files/b.png');
    assert.equal(
      markdownToHtml(PICTURE, { fileResolver }),
      `<p><picture><source srcset="${at}"><img src="${at}" alt="b"></picture></p>\n`,
    );
  });

  it('writes that of each file in the list, and keeps the descriptors', () => {
    const [a, b] = Object.keys(IDS).map(fileResolver);
    const tag = (one, two) =>
      `<picture>\n<source media="print" srcset="${one} 1x, ${two} 300w, https://example.org/c.png 2x, gone.png 3x">\n</picture>`;
    assert.equal(
      markdownToHtml(tag('_files/a.png', '_files/b.png'), { fileResolver }),
      tag(a, b),
    );
  });

  it('leaves the other addresses of a player as they are written', () => {
    for (const html of [
      '<video src="_files/b.png" poster="_files/b.png"></video>',
      '<audio src="_files/b.png"></audio>',
      '<video><source src="_files/b.png"><track src="_files/b.png"></video>',
    ]) {
      const sent = markdownToHtml(html, { fileResolver });
      assert.ok(sent.includes(html), sent);
      assert.deepEqual(extractFileReferences(html, PAGE), []);
    }
  });

  it('uploads a file that nothing else names, and a prune holds it', async (t) => {
    const course = filesCourse(t, {
      [PAGE]:
        '---\ntitle: Page\npublished: true\n---\n\n' +
        '<picture><source srcset="_files/wide.png 2x"><img src="_files/b.png" alt="b"></picture>\n',
      '01-intro/_files/b.png': 'b',
      '01-intro/_files/wide.png': 'wide',
    });
    await course.run('push');
    const row = course.state().files['01-intro/_files/wide.png'];
    assert.ok(row, 'wide.png has a row');
    assert.ok(
      course.canvas
        .page('page')
        .body.includes(
          `<source srcset="https://canvas.example.com/courses/4242/files/${row.canvas_file_id}/preview 2x">`,
        ),
      course.canvas.page('page').body,
    );
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(course.canvas.writes(), []);
  });
});

describe('a page that was on Canvas before a push resolved a <source srcset>', () => {
  const FILE = '01-intro/_files/wide.png';
  const page = (text) => `---\ntitle: Page\npublished: true\n---\n\n${text}\n`;
  const TYPED =
    '<picture><source srcset="_files/wide.png 2x" media="print"><img src="_files/b.png" alt="b"></picture>';
  const written = (course) =>
    course.canvas.writes().map(({ method, url }) => {
      const { pathname } = new URL(url);
      return `${method} ${pathname.replace('/api/v1/courses/4242', '')}`;
    });

  /**
   * The sync state as a push left it then: a row for the file of the `<img>`
   * and none for the file of the `<source>`, which went out as typed. A push of
   * the page without that file writes the same state, byte for byte but for the
   * time (compared with a push at `2934125a`), so the file comes afterwards.
   */
  async function sentBefore(t, text = TYPED) {
    const course = filesCourse(t, {
      [PAGE]: page(text),
      '01-intro/_files/b.png': 'b',
    });
    await course.run('push');
    course.write(FILE, 'wide');
    assert.deepEqual(Object.keys(course.state().files), [
      '01-intro/_files/b.png',
    ]);
    return course;
  }

  for (const name of ['status', 'push', 'sync', 'pull']) {
    it(`is not sent again by a ${name}, and its file does not go up`, async (t) => {
      const course = await sentBefore(t);
      const before = course.state();

      const output = await course.run(name);

      assert.deepEqual(written(course), []);
      assert.deepEqual(course.canvas.uploads, []);
      assert.doesNotMatch(output, /item updated|Left alone|wide\.png/);
      assert.deepEqual(course.state(), before);
      assert.equal(course.read(PAGE), page(TYPED));
      assert.equal(process.exitCode, 0);
    });
  }

  it('is not sent again where the <source> stands alone', async (t) => {
    const course = await sentBefore(
      t,
      `<picture><source srcset="_files/wide.png"></picture>\n\n![b](_files/b.png)`,
    );
    assert.match(await course.run('status'), /Nothing to do/);
    await course.run('push');
    assert.deepEqual(written(course), []);
  });

  it('is sent with the address of the file once its text changes', async (t) => {
    const course = await sentBefore(t);
    course.write(PAGE, page(`${TYPED}\n\nOne more line.`));

    await course.run('push');

    const row = course.state().files[FILE];
    assert.ok(row, 'wide.png has a row');
    assert.equal(course.canvas.uploads.length, 1);
    assert.ok(
      course.canvas
        .page('page')
        .body.includes(
          `<source srcset="https://canvas.example.com/courses/4242/files/${row.canvas_file_id}/preview 2x" media="print">`,
        ),
      course.canvas.page('page').body,
    );
    await course.run('push');
    assert.deepEqual(written(course), []);
  });

  it('follows its file from then on, as that of an image', async (t) => {
    const course = await sentBefore(t);
    course.write(PAGE, page(`${TYPED}\n\nOne more line.`));
    await course.run('push');

    course.write(FILE, 'wider');
    await course.run('push');

    assert.equal(course.canvas.uploads.length, 1);
    assert.ok(course.shown('page').includes('wider'), course.shown('page'));
    await course.run('push', { pruneCanvas: true });
    assert.deepEqual(written(course), []);
  });

  it('keeps the file it has on Canvas when its folder is moved by hand', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page(TYPED),
      '01-intro/_files/b.png': 'b',
      [FILE]: 'wide',
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files[FILE];

    course.move('01-intro', '01-start');
    const output = await course.run('sync', { pruneCanvas: true });

    // Named once, as the row that follows its folder: nothing is said to be
    // gone, or unused.
    assert.deepEqual(output.match(/^.*wide\.png.*$/gm), [
      `    - 01-start/_files/wide.png: renamed from ${FILE}`,
    ]);
    assert.deepEqual(course.canvas.uploads, []);
    assert.equal(
      course.state().files['01-start/_files/wide.png']?.canvas_file_id,
      id,
    );
    assert.ok(course.canvas.file(id), 'the file is still on Canvas');
    assert.ok(course.shown('page').includes('wide'), course.shown('page'));
  });
});

describe('a file that only a <source srcset> names', () => {
  const RAW = `${PICTURE.replace('_files/b.png', '_files/wide.png')}\n`;

  it('is a file the page names and an image it shows', () => {
    const both = ['01-intro/_files/wide.png', '01-intro/_files/b.png'];
    assert.deepEqual(extractFileReferences(RAW, PAGE), both);
    assert.deepEqual(extractFileReferences(RAW, PAGE, { images: true }), both);
  });

  it('can be told from what a push sent before', () => {
    assert.deepEqual(extractFileReferences(RAW, PAGE, { sources: false }), [
      '01-intro/_files/b.png',
    ]);
    assert.deepEqual(
      extractFileReferences(PICTURE, PAGE, { sources: false }),
      ['01-intro/_files/b.png'],
      'one that the <img> names too stays',
    );
  });

  it('is followed by a rename', () => {
    const lookup = (p) =>
      p === '01-intro/_files/wide.png' ? '01-intro/_files/w.png' : p;
    assert.deepEqual(relinkMarkdown(RAW, PAGE, PAGE, lookup), {
      text: RAW.replace('wide.png', 'w.png'),
      changed: 1,
    });
    assert.ok(
      linkTargets(RAW, null, PAGE).includes('01-intro/_files/wide.png'),
    );
  });
});

describe('a pull of a <source srcset>', () => {
  // `p8-g2-probe-api`, with the verifier the recording leaves out.
  const STORED =
    `<picture><source srcset="${HOST}/courses/45083/files/14331013/preview?verifier=v1">` +
    `<img src="${HOST}/courses/45083/files/14331013/preview?verifier=v1" alt="b" loading="lazy" ` +
    `data-api-endpoint="${HOST}/api/v1/courses/45083/files/14331013" data-api-returntype="File"></picture>`;

  it('writes the file here in a table it keeps as HTML', () => {
    const markdown = htmlToMarkdown(
      `<table><tbody><tr><td><ul><li>x</li></ul></td><td>${STORED}</td></tr></tbody></table>`,
      {
        fileResolver: (address) =>
          /\/files\/14331013\b/.test(address) ? './_files/b.png' : null,
      },
    );
    assert.ok(
      markdown.includes(
        '<picture><source srcset="./_files/b.png" /><img src="./_files/b.png" alt="b" loading="lazy" /></picture>',
      ),
      markdown,
    );
  });

  it('writes the image alone in a text, as before', () => {
    assert.equal(
      htmlToMarkdown(`<p>${STORED}</p>`, {
        fileResolver: () => './_files/b.png',
      }),
      '![b](./_files/b.png)',
    );
  });
});
