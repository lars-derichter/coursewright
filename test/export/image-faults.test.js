const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  describeImageFaults,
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
});
