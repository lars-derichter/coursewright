const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { cliProject, page } = require('../helpers/cli-project');
const { gitInit } = require('../helpers/git-init');

/** A `.env` git holds goes up with the next push, token and all (SEC-03). */

const TOKEN = 'PLACEHOLDER-TOKEN';
const ENV = `CANVAS_API_URL=https://school.invalid\nCANVAS_API_TOKEN=${TOKEN}\n`;

/** A course under git in `at` of the repository, with a `.env` in it. */
function course(t, { env = ENV, at = '.', add = ['.env'] } = {}) {
  const files = { 'course/01-a/01-one.md': page('One') };
  if (env !== null) files['.env'] = env;
  const placed = Object.fromEntries(
    Object.entries({ 'course.config.yml': 'title: Test\n', ...files }).map(
      ([name, text]) => [path.posix.join(at, name), text],
    ),
  );
  const project = cliProject(t, placed);
  const root = path.join(project.dir, at);
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
  };
  gitInit(project.dir);
  if (env !== null && add.length > 0) git('add', '-f', '--', ...add);
  const run = (command, env = {}) =>
    project.runWith(
      {
        cwd: root,
        env: {
          CW_PROJECT_ROOT: root,
          CANVAS_API_URL: '',
          CANVAS_API_TOKEN: '',
          ...env,
        },
      },
      command,
    );
  return { ...project, root, git, run };
}

const ERROR = /✗ \.env: git tracks this file/;

describe('a .env that git tracks', () => {
  for (const command of ['validate', 'check']) {
    it(`fails ${command}, with the commands that mend it`, (t) => {
      const { run, write } = course(t);
      write('.gitignore', '.env\n');
      const { status, output } = run(command);
      assert.equal(status, 1, output);
      assert.match(output, ERROR);
      assert.match(output, /`git rm --cached \.env`/);
      assert.match(output, /`\.env` on a line of its own in \.gitignore/);
      assert.ok(!output.includes(TOKEN), output);
      assert.doesNotMatch(output, /school\.invalid/);
    });
  }

  it('fails a course in a folder of the repository', (t) => {
    const { dir, run } = course(t, { at: 'web/course-a' });
    assert.match(run('validate').output, ERROR);
    // What git hands a hook that runs in a linked worktree.
    const { output } = run('validate', { GIT_DIR: path.join(dir, '.git') });
    assert.match(output, ERROR);
  });

  it('is no error once the advice is followed', (t) => {
    const { run, git, write } = course(t);
    git('rm', '--cached', '--quiet', '.env');
    write('.gitignore', '.env\n');
    const { status, output } = run('validate');
    assert.equal(status, 0, output);
  });
});

describe('validate says nothing about .env', () => {
  const silent = ({ run }) => {
    const { status, output } = run('validate');
    assert.equal(status, 0, output);
    assert.doesNotMatch(output, /\.env|git/);
  };

  it('when git does not track it', (t) => silent(course(t, { add: [] })));

  it('when there is none', (t) => silent(course(t, { env: null })));

  it('when git tracks .env.example, or a folder of that name', (t) => {
    const { write, git, ...rest } = course(t, { env: null });
    write('.env.example', 'CANVAS_API_TOKEN=\n');
    git('add', '-f', '.env.example');
    silent(rest);
    write('.env/notes.md', 'x\n');
    git('add', '-f', '.env');
    silent(rest);
  });

  it('when there is no repository, or no git', (t) => {
    const project = course(t);
    const noGit = project.run('validate', { PATH: '' });
    assert.equal(noGit.status, 0, noGit.output);
    assert.doesNotMatch(noGit.output, /\.env|git/);
    fs.rmSync(path.join(project.dir, '.git'), { recursive: true, force: true });
    silent(project);
  });
});
