const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(ROOT, 'update-from-upstream.sh');

const CONF = `protected_dirs = course evaluations sources
protected_files = README.md update-from-upstream.conf
upstream_remote = upstream
upstream_branch = main
`;

/**
 * `update-from-upstream.sh`, run for real in two disposable repositories: an
 * "upstream" standing in for the template, and a "course" cloned from it with
 * the upstream added as a remote, the way a course project is set up. Every
 * case ends by asking the two things the script records: whether it committed,
 * and where `last-upstream-merge` points. A tag on a merge that did not happen
 * is the defect these exist for.
 *
 * `UPSTREAM_TTY` points the conflict prompt at a file of answers, or at a path
 * that does not exist for "no terminal". Without it a run from a terminal
 * would wait for the keyboard.
 *
 * Skipped on Windows: the script is bash, and the Windows leg has no reason to
 * be the place a bash quirk is found.
 */
describe(
  'update-from-upstream.sh',
  { skip: process.platform === 'win32' && 'a bash script' },
  () => {
    let base;
    let upstream;
    let course;
    let realGit;

    const git = (cwd, ...args) =>
      execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

    /** Write `files` (path to text, or null to delete) and commit them. */
    function commit(cwd, message, files, date = '2026-01-01T10:00:00Z') {
      for (const [file, text] of Object.entries(files)) {
        const target = path.join(cwd, file);
        if (text === null) {
          git(cwd, 'rm', '-q', '--', file);
          continue;
        }
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, text);
        git(cwd, 'add', '--', file);
      }
      execFileSync('git', ['commit', '-q', '-m', message], {
        cwd,
        env: {
          ...process.env,
          GIT_AUTHOR_DATE: date,
          GIT_COMMITTER_DATE: date,
        },
      });
    }

    function init(dir) {
      fs.mkdirSync(dir, { recursive: true });
      git(dir, 'init', '-q', '-b', 'main');
      git(dir, 'config', 'user.email', 'test@example.com');
      git(dir, 'config', 'user.name', 'Test');
      git(dir, 'config', 'commit.gpgsign', 'false');
      git(dir, 'config', 'tag.gpgsign', 'false');
    }

    /** Run the script in the course repo; `env` is merged over a clean one. */
    function run({ answers = null, env = {} } = {}) {
      let tty = path.join(base, 'no-terminal');
      if (answers !== null) {
        tty = path.join(base, 'answers');
        fs.writeFileSync(tty, answers);
      }
      return spawnSync('bash', ['update-from-upstream.sh'], {
        cwd: course,
        encoding: 'utf8',
        timeout: 60000,
        env: {
          ...process.env,
          UPSTREAM_TTY: tty,
          GIT_EDITOR: 'true',
          ...env,
        },
      });
    }

    const tag = () => {
      try {
        return git(course, 'rev-parse', 'last-upstream-merge^{commit}');
      } catch {
        return null;
      }
    };
    const head = () => git(course, 'rev-parse', 'HEAD');
    const upstreamHead = () => git(upstream, 'rev-parse', 'HEAD');
    const read = (file) => fs.readFileSync(path.join(course, file), 'utf8');
    const exists = (file) => fs.existsSync(path.join(course, file));

    beforeEach(() => {
      base = fs.mkdtempSync(path.join(os.tmpdir(), 'upstream-script-'));
      realGit = execFileSync('sh', ['-c', 'command -v git'], {
        encoding: 'utf8',
      }).trim();
      upstream = path.join(base, 'upstream');
      init(upstream);
      commit(upstream, 'template', {
        'update-from-upstream.sh': fs.readFileSync(SCRIPT, 'utf8'),
        'update-from-upstream.conf': CONF,
        'tool.js': 'v1\n',
        'docs/guide.md': 'guide v1\n',
        'docs/café notes.md': 'notes v1\n',
        'README.md': 'template readme\n',
        'course/01/page.md': 'template page\n',
      });

      course = path.join(base, 'course');
      execFileSync('git', ['clone', '-q', upstream, course]);
      git(course, 'config', 'user.email', 'test@example.com');
      git(course, 'config', 'user.name', 'Test');
      git(course, 'config', 'commit.gpgsign', 'false');
      git(course, 'config', 'tag.gpgsign', 'false');
      git(course, 'remote', 'rename', 'origin', 'upstream');
      commit(course, 'make it my course', {
        'README.md': 'my course\n',
        'course/01/page.md': 'my page\n',
      });
    });

    afterEach(() => {
      fs.rmSync(base, { recursive: true, force: true });
    });

    it('tags a genuinely empty import and commits nothing', () => {
      const before = head();
      const res = run();

      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /Nothing to update/);
      assert.equal(head(), before);
      assert.equal(tag(), upstreamHead());
    });

    it('imports a clean update, keeps protected paths, and tags it', () => {
      commit(
        upstream,
        'release',
        {
          'tool.js': 'v2\n',
          'README.md': 'template readme v2\n',
          'course/01/page.md': 'template page v2\n',
        },
        '2026-02-01T10:00:00Z',
      );
      const before = head();
      const res = run();

      assert.equal(res.status, 0, res.stderr);
      assert.notEqual(head(), before);
      assert.equal(read('tool.js'), 'v2\n');
      assert.equal(read('README.md'), 'my course\n');
      assert.equal(read('course/01/page.md'), 'my page\n');
      assert.equal(tag(), upstreamHead());
      assert.equal(git(course, 'status', '--porcelain'), '');
    });

    it('stops on a merge that fails without conflicts, and does not tag', () => {
      // A `git` that fails `merge` the way a lock or a refused overwrite does:
      // non-zero, a fatal message, and no unmerged entries in the index.
      commit(
        upstream,
        'release',
        { 'tool.js': 'v2\n' },
        '2026-02-01T10:00:00Z',
      );
      const bin = path.join(base, 'bin');
      fs.mkdirSync(bin);
      fs.writeFileSync(
        path.join(bin, 'git'),
        `#!/bin/sh\nif [ "$1" = merge ]; then echo "fatal: simulated" >&2; exit 128; fi\nexec "${realGit}" "$@"\n`,
        { mode: 0o755 },
      );
      const before = head();
      const res = run({
        env: { PATH: `${bin}${path.delimiter}${process.env.PATH}` },
      });

      assert.equal(res.status, 1, res.stdout);
      assert.match(res.stderr, /git merge failed \(exit 128\)/);
      assert.match(res.stderr, /last-upstream-merge was not moved/);
      assert.doesNotMatch(res.stdout, /Nothing to update/);
      assert.equal(head(), before, 'nothing may be committed');
      assert.equal(tag(), null, 'the import marker must not appear');
    });

    it('takes an upstream deletion of a file edited locally', () => {
      commit(course, 'local edit', { 'docs/guide.md': 'my guide\n' });
      commit(
        upstream,
        'drop the guide',
        { 'docs/guide.md': null },
        '2026-03-01T10:00:00Z',
      );
      // No terminal: the default is the newer side, which is upstream's delete.
      const res = run();

      assert.equal(res.status, 0, res.stderr + res.stdout);
      assert.match(res.stdout, /upstream \(deleted there\): docs\/guide\.md/);
      assert.equal(exists('docs/guide.md'), false);
      assert.equal(tag(), upstreamHead());
      assert.equal(git(course, 'status', '--porcelain'), '');
    });

    it('keeps a local deletion when that is the answer given', () => {
      commit(
        course,
        'local delete',
        { 'docs/guide.md': null },
        '2026-01-15T10:00:00Z',
      );
      commit(
        upstream,
        'edit the guide',
        { 'docs/guide.md': 'guide v2\n' },
        '2026-03-01T10:00:00Z',
      );
      const res = run({ answers: 'l\n' });

      assert.equal(res.status, 0, res.stderr + res.stdout);
      assert.match(res.stdout, /local \(deleted there\): docs\/guide\.md/);
      assert.equal(exists('docs/guide.md'), false);
      assert.equal(tag(), upstreamHead());
    });

    it('resolves a conflict in a path git would quote, one answer per file', () => {
      commit(course, 'local edits', {
        'docs/café notes.md': 'my notes\n',
        'tool.js': 'my tool\n',
      });
      commit(
        upstream,
        'upstream edits',
        { 'docs/café notes.md': 'notes v2\n', 'tool.js': 'v2\n' },
        '2026-03-01T10:00:00Z',
      );
      // Two conflicts, two answers, read in order: `git diff --name-only`
      // sorts `docs/…` before `tool.js`.
      const res = run({ answers: 'l\nu\n' });

      assert.equal(res.status, 0, res.stderr + res.stdout);
      assert.equal(read('docs/café notes.md'), 'my notes\n');
      assert.equal(read('tool.js'), 'v2\n');
      assert.equal(tag(), upstreamHead());
      assert.equal(git(course, 'status', '--porcelain'), '');
    });

    it('never brings in the upstream FUNDING.yml', () => {
      commit(
        upstream,
        'sponsor button',
        { '.github/FUNDING.yml': 'buy_me_a_coffee: upstream\n' },
        '2026-03-01T10:00:00Z',
      );
      const res = run();

      assert.equal(res.status, 0, res.stderr + res.stdout);
      assert.equal(exists('.github/FUNDING.yml'), false);
      assert.equal(git(course, 'status', '--porcelain'), '');
    });

    it('keeps a FUNDING.yml the course wrote itself', () => {
      commit(course, 'my sponsor button', {
        '.github/FUNDING.yml': 'github: teacher\n',
      });
      commit(
        upstream,
        'sponsor button',
        { '.github/FUNDING.yml': 'buy_me_a_coffee: upstream\n' },
        '2026-03-01T10:00:00Z',
      );
      const res = run({ answers: 'u\n' });

      assert.equal(res.status, 0, res.stderr + res.stdout);
      assert.equal(read('.github/FUNDING.yml'), 'github: teacher\n');
    });

    it('keeps a protected file that both sides changed, without asking', () => {
      commit(
        upstream,
        'template readme',
        { 'README.md': 'template readme v2\n' },
        '2026-03-01T10:00:00Z',
      );
      // An answer file that would choose upstream, to show it is never read.
      const res = run({ answers: 'u\n' });

      assert.equal(res.status, 0, res.stderr + res.stdout);
      assert.equal(read('README.md'), 'my course\n');
      assert.doesNotMatch(res.stdout, /Conflict: README\.md/);
    });
  },
);
