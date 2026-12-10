const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  fileRefsRewritten,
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
