const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const {
  extractFileReferences,
  resolveRelativeLink,
} = require('../../lib/convert/link-resolver');
const { buildFileResolver } = require('../../lib/sync/canvas-write');
const { page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * An address from the root of the website (`/img/logo.png`, `@site/…`) in a
 * page a push sends. The file is in `static/`, which is no part of the course,
 * so it stays here and the push says what Canvas shows (defect c of the review
 * of phase 6).
 */

const PAGE = '01-a/01-one.md';
const TWO = '01-a/02-two.md';

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const warnings = (output) =>
  output.split('\n').filter((line) => line.includes('root of the website'));

describe('a site address in a page that is pushed', () => {
  it('is named as it is written, once for the page', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page(
        'One',
        '![l](/img/logo.png) [p](/plan.pdf) [again](/plan.pdf)\n\n' +
          // An item this run has yet to make, so the page is written twice.
          '[two](02-two.md)',
      ),
      [TWO]: page('Two', 'Hi'),
    });
    const output = await course.run('push');
    const said = warnings(output);
    assert.equal(said.length, 1, output);
    assert.match(said[0], /01-a\/01-one\.md/);
    assert.match(said[0], /will not show: \/img\/logo\.png;/);
    assert.match(said[0], /leads nowhere: \/plan\.pdf\./);
    assert.doesNotMatch(output, /not found|01-a\/img|01-a\/plan/);
    assert.deepEqual(course.canvas.uploads, []);
    const { body } = course.canvas.page('one');
    assert.match(body, /src="https:\/\/canvas\.example\.com\/img\/logo\.png"/);
    assert.match(body, /href="https:\/\/canvas\.example\.com\/plan\.pdf"/);
  });

  for (const [what, body, address] of [
    ['in HTML', '<img src="/img/logo.png">', '/img/logo.png'],
    ['in a reference', '![l][r]\n\n[r]: /img/logo.png', '/img/logo.png'],
    ['of a page', '[t](/01-a/02-two.md)', '/01-a/02-two.md'],
    ['of an .mdx page', '[t](/01-a/03-three.mdx)', '/01-a/03-three.mdx'],
    ['through @site/', '[t](@site/static/plan.pdf)', '@site/static/plan.pdf'],
  ]) {
    it(`is named ${what}`, async (t) => {
      const course = filesCourse(t, {
        [PAGE]: page('One', body),
        [TWO]: page('Two', 'Hi'),
      });
      const output = await course.run('push');
      const said = warnings(output);
      assert.equal(said.length, 1, output);
      assert.ok(said[0].includes(address), said[0]);
      assert.doesNotMatch(output, /website only|not found|could not be/i);
    });
  }

  for (const [what, body, advice] of [
    [
      'a file',
      '![l](/img/logo.png) [p](/plan.pdf) [w](@site/static/w.html)',
      'Put the file in a _files/ folder of the course and name it from this page.',
    ],
    [
      'a page',
      '[t](/01-a/02-two.md) [u](/01-a/02-two#a)',
      "Link to the page's own .md file.",
    ],
    [
      'a file and a page',
      '![l](/img/logo.png) [t](/01-a/02-two.md)',
      'Put the file in a _files/ folder of the course and name it from this ' +
        'page, and link to the page by its own .md file.',
    ],
  ]) {
    it(`says what to do about ${what}`, async (t) => {
      const course = filesCourse(t, {
        [PAGE]: page('One', body),
        [TWO]: page('Two', 'Hi'),
      });
      const [said] = warnings(await course.run('push'));
      assert.ok(said.endsWith(advice), said);
    });
  }

  it('never takes a file of the module for it', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page('One', '![l](/_files/logo.png)'),
      '01-a/_files/logo.png': 'another',
    });
    await course.run('push');
    assert.deepEqual(course.canvas.uploads, []);
    assert.match(
      course.canvas.page('one').body,
      /src="https:\/\/canvas\.example\.com\/_files\/logo\.png"/,
    );
  });

  it('says nothing about a home page, code or an address of Canvas', async (t) => {
    const course = filesCourse(t, {
      [PAGE]: page(
        'One',
        '[h](/) `![l](/img/logo.png)` [g](/courses/1/grades)',
      ),
    });
    const output = await course.run('push');
    assert.deepEqual(warnings(output), []);
    assert.doesNotMatch(output, /not found/);
  });
});

describe('the functions a push asks', () => {
  for (const address of ['/img/logo.png', '@site/static/plan.pdf']) {
    it(`find no file of the course behind ${address}`, () => {
      const files = new Proxy({}, { get: () => ({ canvas_url: '/f' }) });
      assert.deepEqual(extractFileReferences(`[x](${address})`, PAGE), []);
      assert.equal(buildFileResolver(PAGE, { files })(address), null);
    });
  }

  it('find no page behind /01-a/02-two.md', () => {
    const map = { get: () => ({ canvasType: 'page', canvasId: 'x' }) };
    assert.deepEqual(resolveRelativeLink(`/${TWO}`, PAGE, map, 1), {
      resolved: null,
      wasInternal: false,
    });
  });
});
