const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * What `validate` calls an address: an image's is an image, and a link's a
 * link. An address that a link and an image share gets the words of the link,
 * as it gets one message.
 */

const PAGE = '01-a/01-one.md';

/** The errors of a course with one page, which holds `body`. */
function errorsIn(body) {
  const dir = tempDir('cw-image-words-');
  const files = {
    'course.config.yml': 'title: Test\n',
    [`course/${PAGE}`]: `---\ntitle: One\n---\n\n${body}\n`,
    'static/img/logo.png': 'png',
  };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  return validateModules(scanCourse(courseDir), courseDir, dir).errors;
}

const NOT_DECODED =
  '(a % escape that does not decode; write the sign % itself as %25)';
const NO_LOGO =
  'static/ has no img/gone.png, and with the file there the image would ' +
  'still not show on Canvas and in an export';
const ON_COMPUTER =
  'a file on your own computer, which nobody else can open. Put a copy in a ' +
  '_files/ folder of the course and';

describe('the words of `validate` for an address', () => {
  for (const [what, body, message, line = ''] of [
    [
      'an image from the root of the website',
      '![a](/img/gone.png)',
      `broken image "/img/gone.png": ${NO_LOGO}`,
    ],
    [
      'one behind a reference',
      '![a][r]\n\n[r]: /img/gone.png',
      `broken image "/img/gone.png": ${NO_LOGO}`,
      ':7',
    ],
    [
      'one in HTML',
      '<img src="/img/gone.png">',
      `broken image "/img/gone.png": ${NO_LOGO}`,
    ],
    [
      'one in HTML through @site/',
      '<img src="@site/static/img/logo.png">',
      'broken image "@site/static/img/logo.png": in an HTML tag the website ' +
        'does not follow such an address; write ' +
        '![alt](@site/static/img/logo.png)',
    ],
    [
      'one through @site/ that is not there',
      '![a](@site/static/img/gone.png)',
      'broken image "@site/static/img/gone.png": there is no ' +
        'static/img/gone.png in the project',
    ],
    [
      'one with the address of a page that is not there',
      '![a](gone.md)',
      'broken image "gone.md" (resolved: 01-a/gone.md)',
    ],
    [
      'one with a % that does not decode',
      '![a](50%.png)',
      `malformed image address "50%.png" ${NOT_DECODED}`,
    ],
    [
      'one from the root with a % that does not decode',
      '![a](/50%.png)',
      `malformed image address "/50%.png" ${NOT_DECODED}`,
    ],
    [
      'one on the computer of the author',
      '![a](file:///a.png)',
      `image "file:///a.png", ${ON_COMPUTER} write its path from this page.`,
    ],
  ]) {
    it(`calls it an image: ${what}`, () => {
      assert.deepEqual(errorsIn(body), [`${PAGE}${line}: ${message}`]);
    });
  }

  for (const [what, body, message] of [
    [
      'a link from the root of the website',
      '[a](/gone.pdf)',
      'broken link to "/gone.pdf": static/ has no gone.pdf, and with the ' +
        'file there the address would still lead nowhere on Canvas and in an ' +
        'export',
    ],
    [
      'a link to a page that is not there',
      '[a](gone.md)',
      'broken link to "gone.md" (resolved: 01-a/gone.md)',
    ],
    [
      'a link with a % that does not decode',
      '[a](50%.pdf)',
      `malformed link "50%.pdf" ${NOT_DECODED}`,
    ],
    [
      'a link to a file on the computer of the author',
      '[a](file:///a.pdf)',
      `link to "file:///a.pdf", ${ON_COMPUTER} link to that.`,
    ],
    [
      'a link and an image with one file on the computer of the author',
      '![b](file:///a.png) [a](file:///a.png)',
      `link to "file:///a.png", ${ON_COMPUTER} link to that.`,
    ],
    [
      'a link and an image with one address',
      '[a](/img/gone.png) ![b](/img/gone.png)',
      'broken link to "/img/gone.png": static/ has no img/gone.png, and with ' +
        'the file there the address would still lead nowhere on Canvas and in ' +
        'an export',
    ],
  ]) {
    it(`calls it a link: ${what}`, () => {
      assert.deepEqual(errorsIn(body), [`${PAGE}: ${message}`]);
    });
  }
});
