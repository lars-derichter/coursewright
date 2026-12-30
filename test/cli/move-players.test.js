const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * A page with a player, moved, renamed or checked by a command: the website
 * takes along the file of a `<video src>`, a `poster`, an `<audio src>`, a
 * `<source src>` and a `<track src>` and stops on one that is missing, so a
 * command of the engine's own follows each of them as it follows an image.
 */

const PLAYERS =
  '<video controls src="_files/clip.mp4#t=1" poster="_files/still.png">\n' +
  '<track kind="captions" srclang="en" src="_files/en.vtt">\n</video>\n\n' +
  '<audio controls><source src="_files/talk.mp3" type="audio/mpeg"></audio>\n\n' +
  '![still](_files/still.png)';
const FILES = {
  'course/01-a/_category_.json': '{ "label": "A", "position": 1 }\n',
  'course/01-a/01-one.md': page('One', PLAYERS),
  'course/01-a/02-two.md': page('Two'),
  'course/01-a/_files/clip.mp4': 'clip',
  'course/01-a/_files/still.png': 'still',
  'course/01-a/_files/en.vtt': 'WEBVTT\n',
  'course/01-a/_files/talk.mp3': 'talk',
  'course/02-b/_category_.json': '{ "label": "B", "position": 2 }\n',
  'course/02-b/01-three.md': page('Three'),
};
const MEDIA = ['clip.mp4', 'en.vtt', 'still.png', 'talk.mp3'];

const validates = (project) => {
  const { status, output } = project.run('validate');
  assert.equal(status, 0, output);
  assert.doesNotMatch(output, /not found/);
};

describe('a page with players, moved to another module', () => {
  it('takes its files along, and names each as it did', (t) => {
    const project = cliProject(t, FILES);
    const moved = project.run(
      'movetomodule-item',
      '--path',
      'course/01-a/01-one.md',
      '--to-module',
      '2',
      '--position',
      '2',
    );
    assert.equal(moved.status, 0, moved.output);

    assert.equal(project.read('course/02-b/02-one.md'), page('One', PLAYERS));
    assert.deepEqual(project.names('course/02-b/_files'), MEDIA);
    assert.equal(
      fs.existsSync(path.join(project.dir, 'course/01-a/_files')),
      false,
    );
    validates(project);
  });

  it('names a file that stays, since another page plays it, from where it is now', (t) => {
    const project = cliProject(t, {
      ...FILES,
      'course/01-a/02-two.md': page(
        'Two',
        '<video src="_files/clip.mp4" poster="./_files/still.png"></video>',
      ),
    });
    const moved = project.run(
      'movetomodule-item',
      '--path',
      'course/01-a/01-one.md',
      '--to-module',
      '2',
      '--position',
      '2',
    );
    assert.equal(moved.status, 0, moved.output);

    const now = project.read('course/02-b/02-one.md');
    assert.ok(now.includes('src="../01-a/_files/clip.mp4#t=1"'), now);
    assert.ok(now.includes('poster="../01-a/_files/still.png"'), now);
    assert.ok(now.includes('![still](../01-a/_files/still.png)'), now);
    assert.ok(
      now.includes('<track kind="captions" srclang="en" src="_files/en.vtt">'),
      now,
    );
    assert.deepEqual(project.names('course/01-a/_files'), [
      'clip.mp4',
      'still.png',
    ]);
    assert.deepEqual(project.names('course/02-b/_files'), [
      'en.vtt',
      'talk.mp3',
    ]);
    validates(project);
  });

  it('names them from a subsection it is moved into', (t) => {
    const project = cliProject(t, {
      ...FILES,
      'course/02-b/02-part/_category_.json':
        '{ "label": "Part", "position": 2 }\n',
      'course/02-b/02-part/01-four.md': page('Four'),
    });
    const moved = project.run(
      'movetomodule-item',
      '--path',
      'course/01-a/01-one.md',
      '--to-module',
      '2',
      '--to-subsection',
      '02-part',
      '--position',
      '2',
    );
    assert.equal(moved.status, 0, moved.output);
    const now = project.read('course/02-b/02-part/02-one.md');
    for (const address of [
      'src="../_files/clip.mp4#t=1"',
      'poster="../_files/still.png"',
      'src="../_files/en.vtt"',
      'src="../_files/talk.mp3"',
    ]) {
      assert.ok(now.includes(address), now);
    }
    validates(project);
  });
});

describe('a file that a player plays', () => {
  it('is named among the links of a page that delete-item would break', (t) => {
    const project = cliProject(t, {
      ...FILES,
      'course/01-a/03-clip.mp4': 'film',
      'course/01-a/02-two.md': page('Two', '<video src="03-clip.mp4"></video>'),
    });
    const { output } = project.run(
      'delete-item',
      '--path',
      'course/01-a/03-clip.mp4',
      '--yes',
    );
    assert.match(output, /01-a\/02-two\.md/);
  });
});
