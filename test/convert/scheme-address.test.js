const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { classify } = require('../../cli/check-links');
const { isRelativeAddress } = require('../../lib/convert/html-addresses');
const {
  extractFileReferences,
  resolveRelativeLink,
} = require('../../lib/convert/link-resolver');
const { relinkHref } = require('../../lib/convert/relink');
const { unlinkLocalLinks } = require('../../lib/export/plain-markdown');
const { rewriteCrossLinks } = require('../../lib/export/preprocess');
const { buildFileResolver } = require('../../lib/sync/canvas-write');
const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * An address with a scheme or a host names no file of the course, to any of the
 * places that look for one (defect a of the review of phase 6).
 */

const ELSEWHERE = [
  'tel:+3214000000',
  'sms:+3214000000',
  'mailto:info@example.org',
  'pathname:///demo.html',
  'zotero://select/items/1_ABC.pdf',
  'HTTPS://example.org/plan.pdf',
  'data:text/plain,a.txt',
  '//example.org/plan.pdf',
];
const PAGE = '01-a/01-one.md';
const both = (address) => `[x](${address}) <a href="${address}">y</a>`;

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

describe('an address with a scheme or a host', () => {
  for (const address of ELSEWHERE) {
    it(`is no file: ${address}`, () => {
      assert.deepEqual(extractFileReferences(both(address), PAGE), []);
      assert.equal(isRelativeAddress(address), false);
      assert.match(classify(address), /^(external|mail)$/);
      assert.equal(
        relinkHref(address, '01-a', '02-b', () => 'x'),
        null,
      );
      assert.deepEqual(resolveRelativeLink(address, PAGE, new Map(), 1), {
        resolved: null,
        wasInternal: false,
      });
      const anything = { files: new Proxy({}, { get: () => ({}) }) };
      assert.equal(buildFileResolver(PAGE, anything)(address), null);
      const link = `[x](${address})`;
      const ctx = { includedPaths: new Set(), anchorFor: () => 'a' };
      assert.equal(rewriteCrossLinks(link, PAGE, ctx), link);
    });
  }

  it('gives no error in validate and in check-links', (t) => {
    const { run } = cliProject(t, {
      'course/01-a/01-one.md': page('One', ELSEWHERE.map(both).join('\n\n')),
    });
    for (const command of ['validate', 'check-links']) {
      const { status, output } = run(command);
      assert.equal(status, 0, output);
      assert.doesNotMatch(output, /not found|\/\/example|tel:/);
    }
  });

  it('gives no warning in a push, and reaches Canvas as written', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page('One', ELSEWHERE.map((a) => `[x](${a})`).join('\n\n')),
    });
    const output = await course.run('push');
    assert.doesNotMatch(output, /not found/);
    const { body } = course.canvas.page('one');
    for (const address of ELSEWHERE) {
      assert.ok(body.includes(`href="${address}"`), address);
    }
  });

  it('stays a link in a markdown export, bar one of the website', () => {
    const plain = (address) => unlinkLocalLinks(`[x](${address})`);
    for (const address of ['tel:+3214000000', 'sms:1', 'HTTPS://a.org/b']) {
      assert.equal(plain(address), `[x](${address})`);
    }
    for (const address of [
      'pathname:///demo.html',
      'file:///Users/me/plan.pdf',
      '#part',
      'C:/Users/me/plan.pdf',
    ]) {
      assert.equal(plain(address), 'x', address);
    }
  });
});

describe('an address of a file on the author’s own computer', () => {
  it('is an error in validate', (t) => {
    const { run } = cliProject(t, {
      'course/01-a/01-one.md': page(
        'One',
        '[x](file:///Users/me/plan.pdf) <a href="file:///C:/plan.pdf">y</a>\n\n' +
          '![z](C:/Users/me/pic.png)',
      ),
    });
    const { status, output } = run('validate');
    assert.equal(status, 1);
    assert.match(output, /"file:\/\/\/Users\/me\/plan\.pdf".*own computer/);
    assert.match(output, /"file:\/\/\/C:\/plan\.pdf".*own computer/);
    assert.match(output, /file not found: 01-a\/C:\/Users\/me\/pic\.png/);
  });
});
