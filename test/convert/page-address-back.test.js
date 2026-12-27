const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { htmlToMarkdown } = require('../../lib/convert/html-to-markdown');
const { rootAddressesOf } = require('../../lib/convert/site-links');
const { filesCourse } = require('../helpers/files-course');

/**
 * An address from the page, `[up](../)`, that Canvas stores as it was sent: a
 * pull writes it as the author typed it, also beside a link to `/`, for which
 * it was taken.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const HOST = 'https://thomasmore.instructure.com';

describe('the page of the live run with addresses from the root', () => {
  const TYPED =
    '---\ntitle: ZZ P8 Root\n---\n\nAddresses from the root of the site.\n\n' +
    '<video src="/v.mp4" controls></video>\n\n<iframe src="/frame.html"></iframe>\n\n' +
    '<audio controls><source src="/a.mp3"></audio>\n\n' +
    'Go [home](/), read the [plan](/plan.pdf) or go [up](../) one level.\n';
  // `p8-g2b-colleague-api`: what Canvas stored, with the colleague's sentence.
  const STORED =
    '<p>Addresses from the root of the site.</p>\n<p><video src="/v.mp4" controls=""></video></p>\n' +
    `<iframe src="${HOST}/frame.html" loading="lazy"></iframe><p><audio controls=""><source src="/a.mp3"></audio></p>\n` +
    `<p>Go <a href="${HOST}/">home</a>, read the <a href="${HOST}/plan.pdf">plan</a> or go <a href="../">up</a> one level.</p>` +
    '<p>A sentence a colleague added in Canvas.</p>';

  it('has each of its links back as it was typed', () => {
    const markdown = htmlToMarkdown(STORED, {
      rootResolver: rootAddressesOf(TYPED, HOST),
    });
    assert.ok(
      markdown.includes(
        'Go [home](/), read the [plan](/plan.pdf) or go [up](../) one level.',
      ),
      markdown,
    );
    assert.ok(markdown.includes('<iframe src="/frame.html"'), markdown);
  });
});

describe('a page with an address of every kind', () => {
  // In a subsection: from there `../../` is still in the course.
  const PAGE = '01-intro/02-part/01-page.md';
  const CANVAS = 'https://canvas.example.com';
  // Each from the page beside what it is from the root, which is where a
  // browser on Canvas would take some of them.
  const LINKS = [
    '/',
    './',
    '.',
    '..',
    '../',
    '../../',
    '../x/',
    '/x/',
    'x/',
    '#top',
    '/#top',
    '?q=1',
    '/?q=1',
    '../plan.pdf',
    '/plan.pdf',
    'https://example.org/',
    'https://example.org/x/',
    '//example.org/x/',
    'mailto:a@example.org',
    `${CANVAS}/courses/4242`,
    `${CANVAS}/courses/4242/grades`,
    '/courses/4242/files',
  ];
  const TEXT = LINKS.map((address, i) => `- [l${i}](${address})`).join('\n');
  const RAW = `---\ntitle: Page\npublished: true\n---\n\n${TEXT}\n`;

  it('is the same after a push, a change in Canvas and a pull', async (t) => {
    const course = filesCourse(t, { [PAGE]: RAW });
    await course.run('push');
    await course.run('pull');
    assert.equal(course.read(PAGE), RAW, 'nobody changed it in Canvas');

    const { body } = course.canvas.page('page');
    assert.ok(body.includes(`<a href="${CANVAS}/">l0</a>`), body);
    course.canvas.editPage('page', { body: `${body}<p>More.</p>` });
    await course.run('pull');
    assert.equal(course.read(PAGE), `${RAW}\nMore.\n`);
    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('gets the address from the root for one it has with the host as well', () => {
    // Canvas gives the two back as one, and the page cannot say which is which.
    const typed = `[a](/plan.pdf) [b](${HOST}/plan.pdf)`;
    const stored = `<p><a href="${HOST}/plan.pdf">a</a> <a href="${HOST}/plan.pdf">b</a></p>`;
    assert.equal(
      htmlToMarkdown(stored, { rootResolver: rootAddressesOf(typed, HOST) }),
      '[a](/plan.pdf) [b](/plan.pdf)',
    );
  });

  it('has a link of its own for the host alone, which a colleague typed', () => {
    const back = rootAddressesOf('[a](../) [b](?q=1)', HOST);
    for (const address of [`${HOST}/`, `${HOST}/?q=1`, '../', '?q=1']) {
      assert.equal(back(address), null, address);
    }
  });
});
