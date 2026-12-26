const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');
const { seedPrettierConfig } = require('../helpers/prettier-config');
const {
  carryUnpublishedFiles,
} = require('../../lib/project/unpublished-files');

const CLI = path.resolve(__dirname, '../../cli/index.js');

/**
 * A file without a wrapper is named as unpublished in its folder's
 * `_category_.json`, by its name. Every command that renames, moves or deletes
 * one has to take that along: a solution renamed without it would be published
 * by the next sync. Run as child processes, for the reason
 * `test/cli/move-module.test.js` gives.
 */

const made = [];
afterEach(() => {
  for (const dir of made.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const category = (label, position, files) =>
  JSON.stringify(
    {
      label,
      position,
      ...(files ? { customProps: { unpublished_files: files } } : {}),
    },
    null,
    2,
  ) + '\n';

function project() {
  const dir = seedPrettierConfig(
    fs.mkdtempSync(path.join(os.tmpdir(), 'unpublished-files-')),
  );
  made.push(dir);
  const files = {
    '01-intro/_category_.json': category('Intro', 1, ['02-solution.zip']),
    '01-intro/01-page.md': '---\ntitle: Page\n---\n\nPage.\n',
    '01-intro/02-solution.zip': 'solution',
    '01-intro/03-handout.zip': 'handout',
    '01-intro/04-part/_category_.json': category('Part', 4, ['01-key.pdf']),
    '01-intro/04-part/01-key.pdf': 'key',
    '02-more/_category_.json': category('More', 2),
    '02-more/01-page.md': '---\ntitle: Other\n---\n\nPage.\n',
  };
  fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Test\n');
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, 'course', name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return dir;
}

function run(dir, ...args) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: dir,
    env: { ...process.env, CW_PROJECT_ROOT: dir },
    input: '',
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

/** The files each folder names as unpublished, for the folders that do. */
function lists(dir) {
  const found = {};
  for (const file of fs.globSync('**/_category_.json', {
    cwd: path.join(dir, 'course'),
  })) {
    const { customProps } = JSON.parse(
      fs.readFileSync(path.join(dir, 'course', file), 'utf8'),
    );
    if (!customProps) continue;
    const folder = path.dirname(file).split(path.sep).join('/');
    found[folder] = customProps.unpublished_files;
    // Every file it names is there.
    for (const name of customProps.unpublished_files) {
      assert.ok(fs.existsSync(path.join(dir, 'course', folder, name)), name);
    }
  }
  return found;
}

const PART = { '01-intro/04-part': ['01-key.pdf'] };
const at = (name) => path.join('course', '01-intro', name);

describe('the list of unpublished files, after an item or module command', () => {
  it('follows a rename', () => {
    const dir = project();
    run(dir, 'rename-item', '--path', at('02-solution.zip'), '--name', 'Key');
    assert.deepEqual(lists(dir), { ...PART, '01-intro': ['02-key.zip'] });
  });

  it('follows a move, and the renumbering around it', () => {
    const dir = project();
    run(dir, 'move-item', '--path', at('03-handout.zip'), '--position', '2');
    assert.deepEqual(lists(dir), { ...PART, '01-intro': ['03-solution.zip'] });
  });

  it('goes along to another module', () => {
    const dir = project();
    run(
      dir,
      'movetomodule-item',
      '--path',
      at('02-solution.zip'),
      '--to-module',
      '02-more',
      '--position',
      '1',
    );
    assert.deepEqual(lists(dir), {
      '01-intro/03-part': ['01-key.pdf'],
      '02-more': ['01-solution.zip'],
    });
  });

  it('loses a deleted file, also when another gets its number', () => {
    const dir = project();
    fs.renameSync(
      path.join(dir, at('03-handout.zip')),
      path.join(dir, at('03-solution.zip')),
    );
    run(dir, 'delete-item', '--path', at('02-solution.zip'), '--yes');
    // 03-solution.zip is 02-solution.zip now, and is a published file.
    assert.ok(fs.existsSync(path.join(dir, at('02-solution.zip'))));
    assert.deepEqual(lists(dir), { '01-intro/03-part': ['01-key.pdf'] });
  });

  it('has a file in either form of an accented letter', (t) => {
    // As in a clone of a course whose list was written beside the name the
    // Finder gave the file: git changed the form of the name and not the list.
    const name = (number) => `${number}-th\u00e9.pdf`;
    const listed = name('02').normalize('NFD');
    const text = `{ "customProps": { "unpublished_files": ["${listed}"] } }\n`;
    const project = cliProject(t, {
      'course/01-a/01-one.md': page('One'),
      [`course/01-a/${name('02')}`]: 'PDF',
      'course/01-a/03-three.md': page('Three'),
      'course/01-a/_category_.json': text,
    });
    const list = () => project.read('course/01-a/_category_.json');
    const run = (...args) => {
      const { status, output } = project.run(...args);
      assert.equal(status, 0, output);
      return output;
    };

    assert.doesNotMatch(run('validate'), /no such file/);
    run('rename-item', '--path', 'course/01-a/03-three.md', '--name', 'Third');
    assert.equal(list(), text, 'a rename of another item leaves it');
    assert.match(
      run('unpublish', `course/01-a/${name('02')}`),
      /1 already was/,
    );
    assert.equal(list(), text);
    run('delete-item', '--path', 'course/01-a/01-one.md', '--yes');
    assert.deepEqual(
      JSON.parse(list()).customProps.unpublished_files,
      [name('01')],
      'its number follows the file',
    );
    assert.match(run('publish', `course/01-a/${name('01')}`), /1 marked/);
    assert.doesNotMatch(list(), /unpublished_files/);
  });

  it('moves with its own folder', () => {
    const dir = project();
    run(dir, 'rename-module', '--module', '01-intro', '--name', 'Start');
    run(dir, 'move-module', '--module', '01-start', '--position', '2');
    assert.deepEqual(lists(dir), {
      '02-start': ['02-solution.zip'],
      '02-start/04-part': ['01-key.pdf'],
    });
  });
});

describe('carryUnpublishedFiles', () => {
  it('stays on the line Prettier has it on', () => {
    const dir = project();
    const compact = (file, label, position, name) =>
      fs.writeFileSync(
        path.join(dir, 'course', file, '_category_.json'),
        `{\n  "label": "${label}",\n  "position": ${position},\n` +
          `  "customProps": { "unpublished_files": ["${name}"] }\n}\n`,
      );
    compact('01-intro', 'Intro', 1, '02-solution.zip');
    compact('01-intro/04-part', 'Part', 4, '01-key.pdf');
    run(dir, 'rename-item', '--path', at('04-part'), '--name', 'Fourth');
    run(dir, 'move-item', '--path', at('04-fourth'), '--position', '1');
    run(dir, 'rename-module', '--module', '01-intro', '--name', 'Start');
    run(dir, 'move-module', '--module', '01-start', '--position', '2');
    for (const [folder, start] of [
      ['02-start', '{\n  "label": "Start",\n  "position": 2,\n'],
      ['02-start/01-fourth', '{\n  "label": "Fourth",\n  "position": 1,\n'],
    ]) {
      const text = fs.readFileSync(
        path.join(dir, 'course', folder, '_category_.json'),
        'utf8',
      );
      assert.ok(text.startsWith(start), text);
      assert.match(text, /"unpublished_files": \["0\d-[a-z]+\.\w+"\]/);
    }
  });

  it('and all else in a _category_.json no command can read stays', () => {
    // A comma too many, in the file that says a module is published.
    const broken =
      '{ "label": "Intro", "customProps": { "published": true }, }\n';
    const dir = project();
    fs.writeFileSync(path.join(dir, at('_category_.json')), broken);
    run(dir, 'rename-module', '--module', '01-intro', '--name', 'Start');
    run(dir, 'move-module', '--module', '01-start', '--position', '2');
    assert.equal(
      fs.readFileSync(
        path.join(dir, 'course', '02-start', '_category_.json'),
        'utf8',
      ),
      broken,
    );
  });

  it('writes no _category_.json it has nothing to say about', () => {
    const dir = project();
    const file = path.join(dir, 'course/01-intro/_category_.json');
    const text = fs.readFileSync(file, 'utf8').replaceAll('\n', '\r\n');
    fs.writeFileSync(file, text);
    carryUnpublishedFiles(
      [[{ from: '01-intro/01-page.md', to: '01-intro/01-start.md' }]],
      { courseDir: path.join(dir, 'course') },
    );
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  });
});
