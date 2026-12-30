const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { markdownToHtml } = require('../../lib/convert/markdown-to-html');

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
