const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  fileRefsRewritten,
  moveAssets,
  planAssetCarry,
} = require('../../lib/convert/carry-assets');

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function course(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'carry-assets-'));
  made.push(root);
  const courseDir = path.join(root, 'course');
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(courseDir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return courseDir;
}

const page = (body) => `---\ntitle: P\n---\n\n${body}\n`;

describe('planAssetCarry', () => {
  it('carries nothing within one module', () => {
    const courseDir = course({
      '01-a/01-p.md': page('![x](_files/x.png)'),
      '01-a/02-sub/_category_.json': '{}',
      '01-a/_files/x.png': 'x',
    });
    const plan = planAssetCarry(
      path.join(courseDir, '01-a/01-p.md'),
      path.join(courseDir, '01-a/02-sub'),
      { courseDir },
    );
    assert.deepEqual(plan.moves, []);
    assert.deepEqual(plan.collisions, []);
  });

  it('carries nothing for an entry outside the course', () => {
    const courseDir = course({ '01-a/_files/x.png': 'x' });
    const outside = path.join(path.dirname(courseDir), 'elsewhere');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, '01-p.md'), page('![x](x.png)'));
    const plan = planAssetCarry(
      path.join(outside, '01-p.md'),
      path.join(courseDir, '01-a'),
      { courseDir },
    );
    assert.equal(plan.sourceModule, null);
    assert.deepEqual(plan.moves, []);
  });

  it('skips a reference to a file that is not there, and decodes escapes', () => {
    const courseDir = course({
      '01-a/01-p.md': page(
        '![gone](_files/gone.png) ![sp](_files/my%20pic.png) [pdf](_files/h.pdf)',
      ),
      '01-a/_files/my pic.png': 'x',
      '01-a/_files/h.pdf': 'pdf',
      '02-b/01-q.md': page('q'),
    });
    const plan = planAssetCarry(
      path.join(courseDir, '01-a/01-p.md'),
      path.join(courseDir, '02-b'),
      { courseDir },
    );
    assert.deepEqual(plan.moves, [
      { asset: '_files/h.pdf', fileRef: false },
      { asset: '_files/my pic.png', fileRef: false },
    ]);
  });

  it('carries what a player of the page plays, and the still of a video', () => {
    const files = {
      '01-a/01-p.md': page(
        '<video src="_files/clip.mp4" poster="_files/still.png"><track src="_files/en.vtt"></video>\n\n' +
          '<audio><source src="_files/talk.mp3"></audio> <video src="/v.mp4"></video>\n\n' +
          '`<video src="_files/example.mp4">`',
      ),
      '01-a/_files/clip.mp4': 'clip',
      '01-a/_files/still.png': 'still',
      '01-a/_files/en.vtt': 'vtt',
      '01-a/_files/talk.mp3': 'talk',
      '01-a/_files/example.mp4': 'example',
      '02-b/01-q.md': page('q'),
    };
    const carried = (tree) => {
      const courseDir = course(tree);
      return planAssetCarry(
        path.join(courseDir, '01-a/01-p.md'),
        path.join(courseDir, '02-b'),
        { courseDir },
      ).moves.map(({ asset }) => asset);
    };
    assert.deepEqual(carried(files), [
      '_files/clip.mp4',
      '_files/en.vtt',
      '_files/still.png',
      '_files/talk.mp3',
    ]);
    // One that another page plays stays where that page finds it.
    assert.deepEqual(
      carried({
        ...files,
        '01-a/02-o.md': page('<audio src="_files/talk.mp3"></audio>'),
      }),
      ['_files/clip.mp4', '_files/en.vtt', '_files/still.png'],
    );
  });

  it('reads a backslash in a file_ref as the slash between two folders', () => {
    const courseDir = course({
      '01-a/02-w.md':
        '---\ntitle: W\ncanvas_type: file\nfile_ref: _files\\sub\\h.pdf\n---\n',
      '01-a/_files/sub/h.pdf': 'pdf',
      '02-b/01-q.md': page('q'),
    });
    const plan = planAssetCarry(
      path.join(courseDir, '01-a/02-w.md'),
      path.join(courseDir, '02-b'),
      { courseDir },
    );
    assert.deepEqual(plan.moves, [
      { asset: '_files/sub/h.pdf', fileRef: true },
    ]);
  });

  it('counts another wrapper’s file_ref as a use', () => {
    const courseDir = course({
      '01-a/01-p.md': page('[pdf](_files/h.pdf)'),
      '01-a/02-w.md':
        '---\ntitle: W\ncanvas_type: file\nfile_ref: _files/h.pdf\n---\n',
      '01-a/_files/h.pdf': 'pdf',
      '02-b/01-q.md': page('q'),
    });
    const plan = planAssetCarry(
      path.join(courseDir, '01-a/01-p.md'),
      path.join(courseDir, '02-b'),
      { courseDir },
    );
    assert.deepEqual(plan.moves, []);
  });
});

describe('moveAssets, with a link where the binary is to go', () => {
  const FILES = {
    '01-a/01-p.md': page('![x](_files/pics/x.png)'),
    '01-a/_files/pics/x.png': 'x',
    '02-b/01-q.md': page('Q'),
  };

  /** The course, a folder beside it, and `02-b/_files` as a link to `target`. */
  function linked(t, targetOf) {
    const courseDir = course(FILES);
    const beside = path.join(path.dirname(courseDir), 'beside');
    fs.mkdirSync(beside);
    try {
      fs.symlinkSync(
        targetOf({ courseDir, beside }),
        path.join(courseDir, '02-b/_files'),
        'dir',
      );
    } catch (error) {
      if (error.code !== 'EPERM') throw error;
      t.skip('symlinks need Developer Mode on Windows');
      return null;
    }
    const plan = planAssetCarry(
      path.join(courseDir, '01-a/01-p.md'),
      path.join(courseDir, '02-b'),
      { courseDir },
    );
    assert.deepEqual(
      plan.moves.map(({ asset }) => asset),
      ['_files/pics/x.png'],
    );
    return { courseDir, beside, carried: moveAssets(plan, { courseDir }) };
  }

  for (const [where, targetOf] of [
    ['out of the course', ({ beside }) => beside],
    ['nowhere, out of the course', ({ beside }) => path.join(beside, 'gone')],
  ]) {
    it(`leaves the binary where it is: a link that leads ${where}`, (t) => {
      const made = linked(t, targetOf);
      if (!made) return;
      const { courseDir, beside, carried } = made;
      assert.equal(carried.batch, null);
      assert.equal(carried.failed.length, 1);
      assert.match(
        carried.failed[0].error.message,
        /^02-b\/_files\/pics\/x\.png leads out of course\/ through a symbolic link$/,
      );
      assert.equal(
        fs.readFileSync(path.join(courseDir, '01-a/_files/pics/x.png'), 'utf8'),
        'x',
      );
      // Nothing was made beside the course either, not even a folder.
      assert.deepEqual(fs.readdirSync(beside), []);
    });
  }

  it('moves it through a link that stays in the course', (t) => {
    const made = linked(t, ({ courseDir }) => {
      fs.mkdirSync(path.join(courseDir, '03-c/_files'), { recursive: true });
      return path.join(courseDir, '03-c/_files');
    });
    if (!made) return;
    const { courseDir, carried } = made;
    assert.deepEqual(carried.failed, []);
    assert.equal(
      fs.readFileSync(path.join(courseDir, '03-c/_files/pics/x.png'), 'utf8'),
      'x',
    );
  });
});

describe('fileRefsRewritten', () => {
  const courseDir = path.join(os.tmpdir(), 'no-such-course');
  const wrappers = [
    { path: '01-a/02-w.md', data: { file_ref: '_files/h.pdf' } },
  ];
  const itemMove = {
    fromDir: path.join(courseDir, '01-a'),
    toDir: path.join(courseDir, '02-b'),
    renames: [{ from: '02-w.md', to: '03-w.md' }],
  };

  it('is empty when the binary moves along to the same depth', () => {
    const assets = {
      fromDir: path.join(courseDir, '01-a'),
      toDir: path.join(courseDir, '02-b'),
      renames: [{ from: '_files/h.pdf', to: '_files/h.pdf' }],
    };
    assert.deepEqual(
      fileRefsRewritten(wrappers, [itemMove, assets], courseDir),
      [],
    );
  });

  it('names the new spelling when the binary stays behind', () => {
    assert.deepEqual(fileRefsRewritten(wrappers, [itemMove], courseDir), [
      {
        wrapper: '02-b/03-w.md',
        from: '_files/h.pdf',
        to: '../01-a/_files/h.pdf',
      },
    ]);
  });
});
