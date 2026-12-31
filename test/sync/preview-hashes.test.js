const fs = require('node:fs');
const path = require('node:path');
const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { gatherLocal } = require('../../lib/sync/gather');
const { hashAssetFile } = require('../../lib/project/hash');

/**
 * How often a changed binary is read whole to hash it. A preview goes through
 * the uploads as the run does, twice where a line hangs on what is in a locked
 * file, and with a video in the course each time takes seconds.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const TREE = {
  '01-start/_category_.json':
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  '01-start/01-page.md':
    '---\ntitle: Page\npublished: true\n---\n\n[x](_files/a.docx)\n',
  '01-start/02-word.md':
    '---\ntitle: Word\ncanvas_type: file\nfile_ref: _files/b.docx\npublished: true\n---\n',
  '01-start/_files/a.docx': 'a',
  '01-start/_files/b.docx': 'b',
  '01-start/03-bare.pdf': 'c',
};
const BINARIES = ['a.docx', 'b.docx', '03-bare.pdf'];

/** How often each binary is read to hash it from here on, by its name. */
function countReads() {
  const reads = Object.fromEntries(BINARIES.map((name) => [name, 0]));
  const count = (file) => {
    const name = path.basename(String(file));
    if (name in reads) reads[name] += 1;
  };
  const open = fs.openSync;
  mock.method(fs, 'openSync', (file, ...rest) => {
    count(file);
    return open(file, ...rest);
  });
  const openAsBlob = fs.openAsBlob;
  mock.method(fs, 'openAsBlob', async (file, ...rest) => {
    const blob = await openAsBlob(file, ...rest);
    const stream = blob.stream.bind(blob);
    blob.stream = () => {
      count(file);
      return stream();
    };
    return blob;
  });
  return reads;
}

/** A pushed course with new contents in each binary, one over a locked file. */
async function changed(t) {
  const course = filesCourse(t, TREE);
  await course.run('push');
  const { canvas_file_id: id } = course.state().files['01-start/_files/a.docx'];
  // As long as the one here, so the preview plays both cases.
  Object.assign(course.canvas.file(id), {
    bytes: Buffer.from('theirs'),
    published: false,
  });
  course.write('01-start/_files/a.docx', 'ours!!');
  course.write('01-start/_files/b.docx', 'b, second');
  course.write('01-start/03-bare.pdf', 'c, second');
  return course;
}

describe('a changed binary in a preview', () => {
  for (const [command, options] of [
    ['status', {}],
    ['push', { dryRun: true }],
    ['sync', { dryRun: true }],
  ]) {
    it(`is hashed by the gather alone in ${command} ${JSON.stringify(options)}`, async (t) => {
      const course = await changed(t);
      const reads = countReads();
      gatherLocal({ courseDir: course.path('') });
      const gathered = { ...reads };
      for (const name of BINARIES) {
        assert.ok(gathered[name] > 0, `${name} is read`);
        reads[name] = 0;
      }
      const out = await course.run(command, options);
      assert.match(out, /Locked on Canvas, and would be left locked/);
      assert.deepEqual(reads, gathered);
    });
  }
});

describe('a binary that changes while a run is under way', () => {
  for (const command of ['push', 'sync']) {
    it(`goes up as it is then in a ${command}, and so says the state`, async (t) => {
      const course = await changed(t);
      const live = global.fetch;
      let edited = false;
      mock.method(global, 'fetch', async (url, init) => {
        // After the gather, which writes nothing.
        if (!edited && init?.method && init.method !== 'GET') {
          edited = true;
          for (const name of ['_files/b.docx', '03-bare.pdf']) {
            course.write(`01-start/${name}`, `${name}, third`);
          }
        }
        return live(url, init);
      });
      const out = await course.run(command);
      assert.equal(process.exitCode, 0, out);
      const { items } = course.state().modules['01-start'];
      for (const [item, name] of [
        ['02-word.md', '_files/b.docx'],
        ['03-bare.pdf', '03-bare.pdf'],
      ]) {
        const { canvas_id: id } = items[`01-start/${item}`];
        assert.equal(course.canvas.file(id).bytes.toString(), `${name}, third`);
      }
      assert.equal(
        items['01-start/03-bare.pdf'].local_hash,
        hashAssetFile(course.path('01-start/03-bare.pdf')),
      );
      await course.run('status');
      assert.equal(process.exitCode, 0);
    });
  }
});
