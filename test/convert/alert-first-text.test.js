const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');

const { markdownToHtml } = require('../../lib/convert/markdown-to-html');
const { hashItemText } = require('../../lib/sync/fingerprint');
const { filesCourse } = require('../helpers/files-course');

/**
 * Which quote is an alert on Canvas: the one that is on the website, a quote
 * that starts with a paragraph that starts with the marker
 * (`src/plugins/remark-gfm-alerts.js`). A line of `=` or `-` right under that
 * text makes a heading of it, marker and all, and then it is a quote.
 */

const isAlert = (md) => /class="markdown-alert /.test(markdownToHtml(md));

describe('a quote whose marker is text of a heading', () => {
  it('is a quote on Canvas, with the heading the website shows', () => {
    for (const md of [
      '> [!NOTE]\n> Title\n> ===',
      '> [!NOTE]\n> Title\n> ---\n> text',
      '> [!NOTE]\n> ---\n>\n> text',
      '> [!NOTE] Title\n> ===',
    ]) {
      assert.equal(isAlert(md), false, JSON.stringify(md));
    }
    assert.equal(
      markdownToHtml('> [!NOTE]\n> Title\n> ==='),
      '<blockquote>\n<h1>[!NOTE]\nTitle</h1>\n</blockquote>\n',
    );
  });

  it('is one where the marker heads a table, and stops no push', () => {
    // The helper for alerts threw on this one, and the page was not sent.
    const html = markdownToHtml('> [!NOTE]\n> |---|');
    assert.equal(isAlert('> [!NOTE]\n> |---|'), false);
    assert.match(html, /<blockquote>\s*<table/);
    assert.match(html, /\[!NOTE\]/);
  });
});

describe('a quote that starts with the marker in a paragraph', () => {
  it('is an alert on Canvas, with a heading or a table of its own in it', () => {
    for (const md of [
      '> [!NOTE]\n> text',
      '> [!NOTE] text',
      '> [!NOTE]\n>\n> Title\n> ===',
      '> [!NOTE]\n> text\n>\n> Title\n> ---',
      '> [!NOTE]\n> | a |\n> |---|\n> | b |',
      '> [!NOTE]\n> ## Title',
      '> [!NOTE]\n> - a',
      '> [!ATTENTION]\n> text',
      '> [!CHECK]\n> text',
    ]) {
      assert.equal(isAlert(md), true, JSON.stringify(md));
    }
  });

  it('is none with the marker further down, as on the website', () => {
    for (const md of ['> a\n> [!NOTE]\n> b', '> a\n>\n> [!NOTE]\n> b']) {
      assert.equal(isAlert(md), false, JSON.stringify(md));
    }
  });
});

describe('a quote with an empty line or blanks before the marker', () => {
  it('is the alert on Canvas that it is on the website', () => {
    for (const above of ['>\n', '>\n>\n', '>  \n', '>\t\n', '']) {
      for (const before of above ? ['> ', '>', '>   '] : ['>  ', '>   ']) {
        const md = `${above}${before}[!NOTE]\n> text`;
        assert.equal(
          markdownToHtml(md),
          markdownToHtml('> [!NOTE]\n> text'),
          JSON.stringify(md),
        );
      }
    }
    for (const md of [
      '>\n> [!ATTENTION]\n> text',
      '>\n> [!NOTE] text',
      '>\n> [!NOTE]',
      '> >\n> > [!NOTE]\n> > text',
      '- >\n  > [!NOTE]\n  > text',
      '>\n\n> [!NOTE]\n> text',
    ]) {
      assert.equal(isAlert(md), true, JSON.stringify(md));
    }
  });

  it('is the quote it is on the website, and keeps its text', () => {
    for (const md of [
      '>\n>     [!NOTE]\n> text',
      '>\n[!NOTE]\n> text',
      '>\n> [!NOTE]\n> Title\n> ===',
      '>\n> [!NOTE]\n> |---|',
      '>\n> [!OTHER]\n> text',
      '>\n> text\n>\n> [!NOTE]',
    ]) {
      assert.equal(isAlert(md), false, JSON.stringify(md));
      assert.match(markdownToHtml(md), /\[!/);
    }
  });
});

describe('a page with such an alert that Canvas has as a quote', () => {
  beforeEach(() => {
    process.exitCode = 0;
  });
  afterEach(() => {
    mock.restoreAll();
    process.exitCode = 0;
  });

  const PAGE = '01-intro/01-page.md';
  const page = (text) => `---\ntitle: Page\npublished: true\n---\n\n${text}\n`;
  const TYPED = page('>\n> [!NOTE]\n> text');

  /** Canvas and the sync state as a push left them that sent the quote. */
  async function sentBefore(t) {
    const course = filesCourse(t, {
      [PAGE]: page('>\n> \\[!NOTE]\n> text'),
    });
    await course.run('push');
    assert.equal(
      course.canvas.page('page').body.trim(),
      '<blockquote>\n<p>[!NOTE]\ntext</p>\n</blockquote>',
    );
    course.write(PAGE, TYPED);
    const state = course.state();
    state.modules['01-intro'].items[PAGE].local_hash = hashItemText(TYPED);
    course.setState(state);
    return course;
  }

  for (const [name, said] of [
    ['status', /Nothing to do/],
    ['push', /Canvas already holds everything in course\//],
    ['sync', /./],
    ['pull', /./],
  ]) {
    it(`is not sent again by a ${name}`, async (t) => {
      const course = await sentBefore(t);
      const before = course.state();
      assert.match(await course.run(name), said);
      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(course.state(), before);
      assert.equal(course.read(PAGE), TYPED);
    });
  }

  it('gets the alert when its author changes it', async (t) => {
    const course = await sentBefore(t);
    course.write(PAGE, `${TYPED}\nMore.\n`);
    await course.run('push');
    assert.match(course.canvas.page('page').body, /class="markdown-alert /);
  });
});
