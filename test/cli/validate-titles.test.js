const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject } = require('../helpers/cli-project');

/** What `validate` says of items a sync cannot tell apart without its state. */

const STATE = {
  '.canvas-sync.json': JSON.stringify({
    schema_version: 4,
    course_id: 42,
    modules: {},
  }),
};
const FOLDER = JSON.stringify({ customProps: { published: true } });
const page = (title, type = 'page') =>
  `---\ntitle: ${title}\npublished: true\ncanvas_type: ${type}\n---\n\nText.\n`;
const COURSE = {
  'course/01-intro/_category_.json': FOLDER,
  'course/02-next/_category_.json': FOLDER,
};

const RISK =
  'in one module. Only .canvas-sync.json tells a sync which is which on ' +
  'Canvas. Without it, after `reset-sync-state` or in a first sync with a ' +
  'course that has them, a `push` or a `pull` claims none of them and makes a ' +
  'second copy of each. Unless they are meant to share the title, give them ' +
  'different ones.';

const validated = (t, files) => {
  const { run } = cliProject(t, { ...COURSE, ...files });
  const { status, output } = run('validate');
  assert.equal(status, 0, output);
  return output;
};

describe('two items of one type and title in a module', () => {
  it('get a warning that names both, across subfolders', (t) => {
    const part = 'course/01-intro/03-part';
    const output = validated(t, {
      ...STATE,
      'course/01-intro/01-start.md': page('Exercises'),
      [`${part}/_category_.json`]: FOLDER,
      [`${part}/01-more.md`]: page('Exercises'),
    });
    assert.ok(
      output.includes(
        '01-intro/01-start.md and 01-intro/03-part/01-more.md: 2 pages ' +
          `titled "Exercises" ${RISK}`,
      ),
      output,
    );
    assert.match(output, /No errors\. 1 warning\(s\)/);
  });

  it('get one when they are the text headers of two subfolders', (t) => {
    const label = JSON.stringify({
      label: 'Lab',
      customProps: { published: true },
    });
    const output = validated(t, {
      ...STATE,
      'course/01-intro/01-one/_category_.json': label,
      'course/01-intro/01-one/01-a.md': page('A'),
      'course/01-intro/02-two/_category_.json': label,
      'course/01-intro/02-two/01-b.md': page('B'),
    });
    assert.ok(
      output.includes(
        `01-intro/01-one/ and 01-intro/02-two/: 2 text headers titled "Lab" ${RISK}`,
      ),
      output,
    );
  });

  it('are no matter in two modules, of two types or with another case', (t) => {
    const output = validated(t, {
      ...STATE,
      'course/01-intro/01-a.md': page('Exercises'),
      'course/01-intro/02-b.md': page('Exercises', 'assignment'),
      'course/01-intro/03-c.md': page('exercises'),
      'course/02-next/01-d.md': page('Exercises'),
    });
    assert.match(output, /All checks passed/);
  });

  it('are no matter in a course without Canvas', (t) => {
    const output = validated(t, {
      'course/01-intro/01-a.md': page('Exercises'),
      'course/01-intro/02-b.md': page('Exercises'),
    });
    assert.match(output, /All checks passed/);
  });
});
