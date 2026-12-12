const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const TEMPLATES = path.join(ROOT, 'templates');

/**
 * The links in the context templates, checked where they will be read.
 *
 * `npx coursewright setup` copies `writing-style-*.md` and `course-context-*.md`
 * into a project's `context/`, so their relative links are written for that
 * folder, not for `templates/`: the engine's docs and templates are reached
 * through `../node_modules/coursewright/`, and the other guide sits beside
 * them. lychee resolves a link from the file it is in, which here is the
 * wrong folder, so `lychee.toml` leaves `templates/` out and this file does
 * the check instead: every relative link resolves as if the template sat in
 * `<project>/context/`, with this checkout standing in for the installed
 * package, and an anchor into a markdown file has to name a heading there.
 *
 * Standing in only as far as the package goes: a link into
 * `node_modules/coursewright/` has to land on a file `npm pack` carries, not
 * merely on one this checkout has. `vscode/README.md` is here and is not in
 * an installed package. The starter's own markdown is held to the same,
 * because lychee checks its links through a remap that sends
 * `starter/node_modules/coursewright/` to the repository root (`lychee.toml`)
 * and so cannot tell the two apart either.
 *
 * The README and course-home templates are not covered here: they go to the
 * project root and to `course/`, and link to the docs on GitHub.
 * test/release-hygiene.test.js holds them to linking into no folder only the
 * package has.
 */

/** The files `setup` installs into `context/`. */
const CONTEXT_TEMPLATES = fs
  .readdirSync(TEMPLATES)
  .filter((name) => /^(writing-style|course-context)-.+\.md$/.test(name))
  .sort();

/** What a project's `context/` folder holds beside the template itself. */
const CONTEXT_FILES = new Set(['writing-style.md', 'course-context.md']);

const PROJECT = path.resolve('/project');
const CONTEXT = path.join(PROJECT, 'context');
const ENGINE = path.join(PROJECT, 'node_modules', 'coursewright');

/** What the published package carries, as `npm pack` lists it. */
const PACKED = JSON.parse(
  execSync('npm pack --dry-run --json --ignore-scripts', {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }),
)[0].files.map((file) => file.path.replace(/\\/g, '/'));

/** Whether the package carries `relative`, a file or a folder of its own. */
function packed(relative) {
  const target = relative.split(path.sep).join('/').replace(/\/$/, '');
  return (
    target === '' ||
    PACKED.includes(target) ||
    PACKED.some((file) => file.startsWith(`${target}/`))
  );
}

/** Every inline link target in a markdown text, code spans left out. */
function linkTargets(text) {
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  return [...prose.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]);
}

/** GitHub's anchor for a heading: lower case, punctuation out, spaces to -. */
function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

function anchorsIn(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/```[\s\S]*?```/g, '');
  return new Set(
    [...text.matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)].map((m) => slug(m[1])),
  );
}

/**
 * Where a link from `folder`, a folder in the project, lands in the engine,
 * as a path from the package root, or null when it lands outside it.
 */
function engineTarget(folder, target) {
  const inProject = path.resolve(folder, decodeURI(target.split('#')[0]));
  const fromEngine = path.relative(ENGINE, inProject);
  return fromEngine.startsWith('..') || path.isAbsolute(fromEngine)
    ? null
    : fromEngine;
}

/**
 * Where a link from `<project>/context/` lands in this checkout, or a reason
 * it lands nowhere a project is sure to have.
 */
function resolveFromContext(target) {
  const [file, anchor] = target.split('#');
  const inProject = path.resolve(CONTEXT, decodeURI(file));
  const fromEngine = engineTarget(CONTEXT, target);
  if (fromEngine !== null) {
    if (!packed(fromEngine)) {
      return {
        problem: `${target}: the package does not carry ${fromEngine}`,
      };
    }
    return { file: path.join(ROOT, fromEngine), anchor };
  }
  const fromContext = path.relative(CONTEXT, inProject);
  if (CONTEXT_FILES.has(fromContext)) return { sibling: true };
  return {
    problem:
      `${target} resolves to ${path.relative(PROJECT, inProject)} in the ` +
      'project, which neither the engine nor setup puts there',
  };
}

describe('the context templates link where they are installed', () => {
  it('finds the templates', () => {
    assert.ok(CONTEXT_TEMPLATES.length >= 6, CONTEXT_TEMPLATES.join(', '));
  });

  for (const name of CONTEXT_TEMPLATES) {
    it(name, () => {
      const text = fs.readFileSync(path.join(TEMPLATES, name), 'utf8');
      const problems = [];
      for (const target of linkTargets(text)) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) {
          continue;
        }
        const where = resolveFromContext(target);
        if (where.problem) {
          problems.push(where.problem);
          continue;
        }
        if (where.sibling) continue;
        if (!fs.existsSync(where.file)) {
          problems.push(`${target}: no ${path.relative(ROOT, where.file)}`);
          continue;
        }
        if (where.anchor && !anchorsIn(where.file).has(where.anchor)) {
          problems.push(`${target}: no heading for #${where.anchor}`);
        }
      }
      assert.deepEqual(problems, []);
    });
  }
});

describe('the starter links into the engine at what the package carries', () => {
  const STARTER = path.join(ROOT, 'starter');
  // The files a new course starts with that link to the engine's docs and
  // templates: the two at its root and the guides in context/. Each with the
  // folder it sits in, in the project.
  const pages = [
    ...fs
      .readdirSync(STARTER)
      .filter((name) => name.endsWith('.md'))
      .map((name) => [name, PROJECT]),
    ...fs
      .readdirSync(path.join(STARTER, 'context'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => [path.join('context', name), CONTEXT]),
  ];

  it('finds the pages, and links into the engine among them', () => {
    const names = pages.map(([name]) => name.split(path.sep).join('/'));
    for (const name of ['AGENTS.md', 'context/writing-style.md']) {
      assert.ok(names.includes(name), `${name} is not among ${names}`);
    }
    const links = pages.flatMap(([name, folder]) =>
      linkTargets(fs.readFileSync(path.join(STARTER, name), 'utf8')).filter(
        (target) => engineTarget(folder, target) !== null,
      ),
    );
    assert.ok(links.length >= 5, `only ${links.length} links into the engine`);
  });

  for (const [name, folder] of pages) {
    it(`starter/${name.split(path.sep).join('/')}`, () => {
      const text = fs.readFileSync(path.join(STARTER, name), 'utf8');
      const problems = [];
      for (const target of linkTargets(text)) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) {
          continue;
        }
        const fromEngine = engineTarget(folder, target);
        if (fromEngine !== null && !packed(fromEngine)) {
          problems.push(`${target}: the package does not carry ${fromEngine}`);
        }
      }
      assert.deepEqual(problems, []);
    });
  }
});
