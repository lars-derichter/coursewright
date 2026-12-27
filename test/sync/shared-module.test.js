const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page: item } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * A module folder called `shared` (S-61 of the engine review). `course/_files/`
 * goes up under the Canvas folder `shared`, which is also where the files of
 * such a module go, and Canvas keeps one file per folder and name.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (ref) => `---\ntitle: Welcome\n---\n\n![logo](${ref})\n`;
const TREE = {
  '01-intro/01-welcome.md': page('../_files/logo.png'),
  '_files/logo.png': 'of the course',
};

describe('a module folder named shared', () => {
  for (const name of ['push', 'sync']) {
    it(`stops a ${name} before anything goes to Canvas`, async (t) => {
      const course = filesCourse(t, {
        ...TREE,
        'shared/logo.png': 'of the module',
      });
      await assert.rejects(course.run(name), {
        name: 'RefusalError',
        message: /course\/shared\/.*Nothing was sent to Canvas/s,
      });
      assert.deepEqual(course.canvas.requests(), []);
      assert.deepEqual(course.canvas.fileList(), ['icons/note.svg']);
    });
  }

  it('stops a push for another module, which can send a shared file', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      'shared/logo.png': 'of the module',
    });
    await assert.rejects(course.run('push', { module: ['01-intro'] }), {
      name: 'RefusalError',
    });
  });

  for (const name of ['pull', 'status']) {
    it(`is a warning in a ${name}, which sends nothing`, async (t) => {
      const course = filesCourse(
        t,
        { ...TREE, 'shared/logo.png': 'of the module' },
        { modules: [{ id: 5, name: 'Intro', items: [] }] },
      );
      const output = await course.run(name);
      assert.match(output, /course\/shared\/.*01-shared/s);
    });
  }

  it('meets nothing once it has a number', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '02-shared/logo.png': 'of the module',
    });
    await course.run('push');
    assert.deepEqual(course.canvas.fileList(), [
      '02-shared/logo.png',
      'icons/note.svg',
      'shared/logo.png',
    ]);
  });
});

describe('a module folder named course-icons', () => {
  // The alert icons are in that folder, so an `info.svg` of the module became
  // the icon in every note, and an icon in another theme the file of the module.
  const ICONS = {
    '01-intro/01-welcome.md':
      '---\ntitle: Welcome\n---\n\n> [!NOTE]\n> Mind this.\n',
    'course-icons/info.svg': '<svg>of the module</svg>',
  };
  const freshCourse = (t, tree, onCanvas) => {
    const course = filesCourse(t, tree, onCanvas);
    course.setState({ ...course.state(), icons: {} });
    return course;
  };

  for (const name of ['push', 'sync']) {
    for (const options of [{}, { module: ['01-intro'] }]) {
      const about = options.module ? ' for another module' : '';
      it(`stops a ${name}${about} before anything goes to Canvas`, async (t) => {
        const course = freshCourse(t, ICONS);
        await assert.rejects(course.run(name, options), {
          name: 'RefusalError',
          message: /course\/course-icons\/.*callouts.*Nothing was sent/s,
        });
        assert.deepEqual(course.canvas.requests(), []);
      });
    }
  }

  for (const name of ['pull', 'status']) {
    it(`is a warning in a ${name}, which sends nothing`, async (t) => {
      const course = freshCourse(t, ICONS, {
        modules: [{ id: 5, name: 'Intro', items: [] }],
      });
      assert.match(await course.run(name), /course\/course-icons\/.*callouts/s);
      assert.deepEqual(course.canvas.writes(), []);
    });
  }

  it('meets no icon once it has a number', async (t) => {
    const { 'course-icons/info.svg': svg, ...rest } = ICONS;
    const course = freshCourse(t, { ...rest, '02-course-icons/info.svg': svg });
    await course.run('push');
    assert.equal(process.exitCode, 0);
    const { icons, modules } = course.state();
    const shows = (id) => String(course.canvas.file(id).bytes);
    assert.doesNotMatch(shows(icons.note.canvas_file_id), /of the module/);
    const row = modules['02-course-icons'].items['02-course-icons/info.svg'];
    assert.match(shows(row.canvas_id), /of the module/);
  });
});

describe('a module named shared that was pushed before and is gone here', () => {
  // Its rows stay until a prune, and its files are in the Canvas folder that
  // `course/_files/` goes to. The folder its own path mirrors is that same one,
  // so moving its file there cleared nothing.
  async function left(t) {
    const course = filesCourse(t, {
      '01-intro/01-welcome.md': '---\ntitle: Welcome\n---\n\nSoon.\n',
      '02-shared/logo.png': 'of the module',
    });
    await course.run('push');
    const { canvas_id: id } =
      course.state().modules['02-shared'].items['02-shared/logo.png'];
    // As an engine without the rule left it: the folder had no number.
    course.setState(
      JSON.parse(
        JSON.stringify(course.state()).replaceAll('02-shared', 'shared'),
      ),
    );
    course.canvas.moveFile(id, 'shared');
    course.remove('02-shared');
    return { course, id };
  }

  it('keeps its file when a shared file of that name goes up', async (t) => {
    const { course, id } = await left(t);
    for (const [relative, contents] of Object.entries(TREE)) {
      course.write(relative, contents);
    }
    await course.run('push');

    assert.equal(String(course.canvas.file(id).bytes), 'of the module');
    assert.deepEqual(course.shown('welcome'), ['of the course']);
    assert.deepEqual(course.canvas.fileList(), [
      'icons/note.svg',
      `shared/logo-${id}.png`,
      'shared/logo.png',
    ]);

    await course.run('push');
    assert.deepEqual(course.canvas.writes(), []);
  });
});

describe('a module named course-icons that was pushed before and is gone here', () => {
  // Its rows stay until a prune as well, and its `info.svg` is where the icon of
  // a note goes: Canvas would replace it, and the file item on it showed the icon.
  const note = (text) => `---\ntitle: Welcome\n---\n\n> [!NOTE]\n> ${text}\n`;
  async function left(t, folder = 'course-icons', icons = { icons: {} }) {
    const course = filesCourse(t, {
      '01-intro/01-welcome.md': '---\ntitle: Welcome\n---\n\nSoon.\n',
      '02-course-icons/info.svg': '<svg>of the module</svg>',
    });
    await course.run('push');
    const { canvas_id: id } =
      course.state().modules['02-course-icons'].items[
        '02-course-icons/info.svg'
      ];
    // As an engine without the rule left it, and before any page had a callout.
    course.setState({
      ...JSON.parse(
        JSON.stringify(course.state()).replaceAll('02-course-icons', folder),
      ),
      ...icons,
    });
    course.canvas.moveFile(id, 'course-icons');
    course.remove('02-course-icons');
    return { course, id };
  }

  for (const folder of ['course-icons', 'Course-Icons']) {
    it(`keeps its file when the icon of that name goes up, as ${folder}`, async (t) => {
      const { course, id } = await left(t, folder);
      course.write('01-intro/01-welcome.md', note('Mind this.'));
      await course.run('push');

      assert.equal(process.exitCode, 0);
      assert.equal(
        String(course.canvas.file(id).bytes),
        '<svg>of the module</svg>',
      );
      const icon = course.state().icons.note.canvas_file_id;
      assert.notEqual(icon, id);
      assert.doesNotMatch(
        String(course.canvas.file(icon).bytes),
        /of the module/,
      );
      // Out of the way in the folder it shares, or in the folder of its own.
      const kept =
        folder === 'course-icons'
          ? `course-icons/info-${id}.svg`
          : 'Course-Icons/info.svg';
      assert.ok(course.canvas.fileList().includes(kept));
      assert.ok(course.canvas.fileList().includes('course-icons/info.svg'));

      course.write('01-intro/01-welcome.md', note('And this.'));
      await course.run('push');
      assert.deepEqual(
        course.canvas.writes().map(({ method }) => method),
        ['PUT'],
        'the page, and nothing for an icon or a file',
      );
    });
  }

  it('asks nothing while no icon goes up', async (t) => {
    // The icons the state has, in the colours of the theme.
    const { course } = await left(t, 'course-icons', {});
    course.write('01-intro/01-welcome.md', note('Mind this.'));
    await course.run('push');
    assert.ok(course.canvas.fileList().includes('course-icons/info.svg'));
    const requests = course.canvas
      .requests()
      .map(({ method, url }) => `${method} ${new URL(url).pathname}`);
    assert.deepEqual(
      requests.filter((request) => /folders|PUT .*\/files\//.test(request)),
      [],
    );
  });
});

describe('a command that names a module Shared', () => {
  it('gives it a number, so its files stay apart', (t) => {
    const project = cliProject(t, {
      'course/01-intro/01-welcome.md': item('Welcome'),
    });
    const made = project.run('new-module', '--name', 'Shared');
    assert.equal(made.status, 0, made.output);
    assert.match(made.output, /Created 02-shared\//);

    const args = ['--module', '01-intro', '--name', 'Shared'];
    const renamed = project.run('rename-module', ...args);
    assert.equal(renamed.status, 0, renamed.output);
    assert.match(renamed.output, /01-intro -> 01-shared/);
  });
});

describe('a Canvas module named Shared', () => {
  it('is pulled into a folder with a number', async (t) => {
    const course = filesCourse(
      t,
      {},
      { modules: [{ id: 5, name: 'Shared', items: [] }] },
    );
    await course.run('pull');
    assert.deepEqual(course.folders(), ['01-shared']);
  });
});
