const { describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Lexer } = require('marked');

const { _validateModules: validateModules } = require('../../cli/validate');
const { scanCourse } = require('../../lib/convert/course-scanner');
const { tempDir } = require('../helpers/temp-dir');

/**
 * Reading a page as markdown is most of what `validate` does, and it asks
 * several questions of a page that the same tokens answer.
 */

const PAGES = {
  '01-a/01-one.md': 'One [plan][r] and [two](02-two.md)\n\n[r]: 02-two.md',
  '01-a/02-two.md': 'Two <a href="01-one.md">one</a> ![logo](/img/logo.png)',
  '01-a/site.mdx': 'Site [one](01-one.md) and [r][]\n\n[r]: 01-one.md',
  'index.md': 'Home [one](01-a/01-one.md) pathname:///demo.html',
};

function course() {
  const dir = tempDir('cw-one-parse-');
  const write = (file, body) => {
    const target = path.join(dir, 'course', file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `---\ntitle: T\n---\n\n${body}\n`);
  };
  for (const [file, body] of Object.entries(PAGES)) write(file, body);
  const courseDir = path.join(dir, 'course');
  const run = () => validateModules(scanCourse(courseDir), courseDir, dir);
  return { write, run };
}

describe('the pages validate reads', () => {
  it('are each parsed once in a run', (t) => {
    const { run } = course();
    const lex = mock.method(Lexer, 'lex');
    t.after(() => lex.mock.restore());
    run();
    const parsed = lex.mock.calls.map(({ arguments: [body] }) => body.trim());
    const times = Object.entries(PAGES).map(([file, body]) => [
      file,
      parsed.filter((text) => text === body).length,
    ]);
    assert.deepEqual(
      Object.fromEntries(times),
      Object.fromEntries(Object.keys(PAGES).map((file) => [file, 1])),
    );
  });

  it('are read anew by the next run in the same process', () => {
    const { write, run } = course();
    const broken = () => run().errors.filter((error) => /gone\.md/.test(error));
    assert.deepEqual(broken(), []);
    write('01-a/01-one.md', 'One [plan][r]\n\n[r]: gone.md');
    write('index.md', 'Home [plan][r]\n\n[r]: gone.md');
    assert.equal(broken().length, 2);
    write('01-a/01-one.md', PAGES['01-a/01-one.md']);
    write('index.md', PAGES['index.md']);
    assert.deepEqual(broken(), []);
  });
});
