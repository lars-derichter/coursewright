const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');

/** A page of a course that uses Canvas or not: published either way. */
const page = (title, body = 'Text') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;

/**
 * A project of its own in the system's temp folder, and the CLI run in it as a
 * child, the way an author runs it.
 *
 * @param {object} t - The test context, which cleans the folder up.
 * @param {Object<string, string|Buffer>} files - By path in the project. A
 *   `course.config.yml` is made when there is none, and so is a home page,
 *   which `validate` wants of every course; `'course/index.md': null` is a
 *   course without one.
 */
function cliProject(t, files) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-project-')),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, contents) => {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  };
  const tree = {
    'course.config.yml': 'title: Test\n',
    'course/index.md': page('Home'),
    ...files,
  };
  for (const [name, contents] of Object.entries(tree)) {
    if (contents !== null) write(name, contents);
  }

  /** Run a command; `input` is what is typed, nothing by default. */
  const runWith = ({ input = '', env = {}, cwd = dir }, ...args) => {
    const { CI: _ci, ...own } = process.env;
    const result = spawnSync(process.execPath, [CLI, ...args], {
      cwd,
      env: { ...own, CW_PROJECT_ROOT: dir, ...env },
      input,
      encoding: 'utf8',
      timeout: 60000,
    });
    return {
      status: result.status,
      stdout: result.stdout,
      output: result.stdout + result.stderr,
    };
  };
  const run = (...args) => runWith({}, ...args);

  /** Every file with its content and every link, so no write goes unnoticed. */
  const snapshot = () =>
    Object.fromEntries(
      fs
        .readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => !entry.isDirectory())
        .map((entry) => path.join(entry.parentPath, entry.name))
        .sort()
        .map((file) => [
          path.relative(dir, file).split(path.sep).join('/'),
          fs.lstatSync(file).isSymbolicLink()
            ? `-> ${fs.readlinkSync(file)}`
            : fs.readFileSync(file, 'latin1'),
        ]),
    );

  /** `args` is refused with `message`, and no file is any different. */
  const refuses = (args, message) => {
    const before = snapshot();
    const { status, output } = run(...args);
    assert.equal(status, 1, output);
    assert.match(output, message);
    assert.doesNotMatch(output, /\n\s+at /);
    assert.deepEqual(snapshot(), before);
  };

  return {
    dir,
    write,
    read: (name) => fs.readFileSync(path.join(dir, name), 'utf8'),
    names: (folder) => fs.readdirSync(path.join(dir, folder)).sort(),
    run,
    runWith,
    snapshot,
    refuses,
  };
}

module.exports = { CLI, cliProject, page };
