const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  describeImageFaults,
  fetchedImages,
  imageFaults,
} = require('../../lib/export/image-faults');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-faults-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));

/** Write a file and give the name pandoc's copy of it has. */
function image(name, contents) {
  fs.writeFileSync(path.join(root, name), contents);
  return crypto.createHash('sha1').update(contents).digest('hex');
}

/** What pandoc 3.14 passes on of an error of Typst 0.15's. */
const typstError = (copy) => `error: failed to decode image (Format error)
    ┌─ toPdfViaTempFile36117-0.typ:322:8
    │
322 │ #figure(image("./media-84a8e52f655b2464/${copy}.png", alt: "bad"),
    │         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

Error producing PDF.
`;

describe('imageFaults', () => {
  const bad = image('bad.png', 'no picture');
  const other = image('other.png', 'nor this');
  image('copy.png', 'no picture');
  const images = new Map(
    ['gone.png', 'bad.png', 'other.png'].map((name) => [
      `course/01-a/_files/${name}`,
      path.join(root, name),
    ]),
  );

  it('finds the file behind the name of the copy', () => {
    assert.deepEqual(imageFaults(typstError(bad), images), [
      {
        names: ['course/01-a/_files/bad.png'],
        fetched: [],
        reason: 'failed to decode image (Format error)',
      },
    ]);
  });

  it('takes each error by itself, and CRLF line endings', () => {
    const output = `${typstError(bad)}${typstError(other)}`;
    assert.deepEqual(
      imageFaults(output.replace(/\n/g, '\r\n'), images).map((f) => f.names),
      [['course/01-a/_files/bad.png'], ['course/01-a/_files/other.png']],
    );
  });

  it('gives the whole of a reason that Typst has over more lines, in one', () => {
    // As Typst 0.15 says it of a JPEG that ends too soon, and of an address in
    // an SVG with a line break in it.
    for (const [said, reason] of [
      [
        'failed to decode image (Format error decoding Jpeg: I/O errors Not ' +
          'enough bytes, expected 5 but found 1\n)',
        'failed to decode image (Format error decoding Jpeg: I/O errors Not ' +
          'enough bytes, expected 5 but found 1)',
      ],
      [
        'failed to load linked image a\nb.png in SVG (file not found, ' +
          'searched at /p/a\nb.png)',
        'failed to load linked image a b.png in SVG (file not found)',
      ],
    ]) {
      const output = typstError(bad).replace(/(?<=^error: ).*/, said);
      for (const text of [output, output.replace(/\n/g, '\r\n')]) {
        assert.equal(imageFaults(text, images)[0].reason, reason);
      }
    }
    // Without the line that says where, there is no telling where it ends.
    assert.equal(
      imageFaults(`error: no image\n${bad}.png\n`, images)[0].reason,
      'no image',
    );
  });

  it('names every file with those bytes', () => {
    const twice = new Map([
      ...images,
      ['course/02-b/copy.png', path.join(root, 'copy.png')],
    ]);
    assert.deepEqual(imageFaults(typstError(bad), twice)[0].names, [
      'course/01-a/_files/bad.png',
      'course/02-b/copy.png',
    ]);
  });

  it('answers nothing to an error about anything else', () => {
    for (const output of [
      '',
      'error: unknown variable: foo\n',
      typstError('0'.repeat(40)),
      `[WARNING] ${bad}.png\n`,
    ]) {
      assert.deepEqual(imageFaults(output, images), []);
      assert.equal(describeImageFaults(output, images), '');
    }
  });

  it('says which file, what is wrong and what to do', () => {
    assert.equal(
      describeImageFaults(typstError(bad), images),
      'Typst cannot use the image course/01-a/_files/bad.png: failed to ' +
        'decode image (Format error). Save it again in the format its name says.',
    );
  });

  it('says of an SVG that links to an image why that cannot be', () => {
    const drawing = image('drawing.svg', '<svg/>');
    const reason =
      'failed to load linked image /p/x.png in SVG (absolute paths are not allowed)';
    assert.equal(
      describeImageFaults(
        `error: ${reason}\n  ┌─ media-faa79d485dc6d2dd/${drawing}.svg:1:0\n`,
        new Map([['course/drawing.svg', path.join(root, 'drawing.svg')]]),
      ),
      `Typst cannot use the image course/drawing.svg: ${reason}. A PDF does ` +
        'not show an image that an SVG only links to, and neither does the ' +
        'website. Embed it in the SVG, or save the drawing as a PNG.',
    );
  });

  it('leaves out where Typst looked for the linked image, a temporary folder', () => {
    const drawing = image('relative.svg', '<svg id="relative"/>');
    const line = describeImageFaults(
      'error: failed to load linked image other.png in SVG (file not found, ' +
        'searched at /var/folders/xy/T/coursewright-export-Ab12/media-ef64/other.png)\n' +
        `  ┌─ media-ef64/${drawing}.svg:1:0\n`,
      new Map([['course/relative.svg', path.join(root, 'relative.svg')]]),
    );
    assert.match(
      line,
      /^Typst cannot use the image course\/relative\.svg: failed to load linked image other\.png in SVG \(file not found\)\. A PDF/,
    );
    assert.doesNotMatch(line, /coursewright-export|var\/folders/);
  });

  it('says of a format Typst does not read which ones a PDF takes', () => {
    // A BMP or a TIFF is what its name says, so "save it again in the format
    // its name says" would send the author round in a circle.
    const bitmap = image('dot.bmp', 'BM a bitmap');
    assert.equal(
      describeImageFaults(
        `error: unknown image format\n  ┌─ media-09237fb7d35836e9/${bitmap}.bmp:1:0\n`,
        new Map([['course/dot.bmp', path.join(root, 'dot.bmp')]]),
      ),
      'Typst cannot use the image course/dot.bmp: unknown image format. ' +
        'A PDF takes no image of this kind: save it as a PNG or a JPEG.',
    );
  });

  describe('of an image from the web', () => {
    const HASH = 'd9ae24c9f98dc0bebfefdc33167c73cb9212ebb9';
    const list = (...images) => images.map((lines) => `${lines}\n`).join('');
    const one = `${HASH}\nThe "Page"\nhttps://example.org/a.png`;

    it('reads the list the filter keeps, three lines an image', () => {
      assert.deepEqual(
        [
          ...fetchedImages(
            list(
              one,
              `${'0'.repeat(40)}\n\ndata:image/png;base64,iVBORw0KGgoAAAANSU…`,
              `${HASH}\nOther\nhttps://example.org/b.png`,
              // The same image twice on a page is one.
              one,
            ),
          ),
        ],
        [
          [
            HASH,
            [
              { page: 'The "Page"', address: 'https://example.org/a.png' },
              { page: 'Other', address: 'https://example.org/b.png' },
            ],
          ],
          [
            '0'.repeat(40),
            [
              {
                page: '',
                address: 'data:image/png;base64,iVBORw0KGgoAAAANSU…',
              },
            ],
          ],
        ],
      );
      assert.deepEqual([...fetchedImages('')], []);
      // A list that stops in the middle of an image, as an interrupted run
      // leaves one.
      assert.deepEqual([...fetchedImages(`${HASH}\nPage\n`)], []);
    });

    it('names its address and its page, and says what to do', () => {
      assert.equal(
        describeImageFaults(typstError(HASH), images, fetchedImages(list(one))),
        'Typst cannot use the image https://example.org/a.png of the page ' +
          '"The "Page"": failed to decode image (Format error). Put a copy ' +
          'that a PDF takes in the course and link that, or leave the image out.',
      );
    });

    it('names a file of the course with the same bytes too, each on a line', () => {
      const fetched = new Map([
        [bad, [{ page: '', address: 'https://example.org/bad.png' }]],
      ]);
      assert.deepEqual(
        describeImageFaults(typstError(bad), images, fetched).split('\n'),
        [
          'Typst cannot use the image course/01-a/_files/bad.png: failed to ' +
            'decode image (Format error). Save it again in the format its name says.',
          'Typst cannot use the image https://example.org/bad.png: failed to ' +
            'decode image (Format error). Put a copy that a PDF takes in the ' +
            'course and link that, or leave the image out.',
        ],
      );
    });

    it('answers nothing where the error names no image of the list', () => {
      assert.equal(
        describeImageFaults(
          typstError('1'.repeat(40)),
          images,
          fetchedImages(list(one)),
        ),
        '',
      );
    });
  });
});
