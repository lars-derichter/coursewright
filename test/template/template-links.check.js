const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const TEMPLATES = path.join(ROOT, 'templates');

/**
 * The links in the context templates, checked where they will be read.
 *
 * `npx course setup` copies `writing-style-*.md` and `course-context-*.md`
 * into a project's `context/`, so their relative links are written for that
 * folder, not for `templates/`: the engine's docs and templates are reached
 * through `../node_modules/coursewright/`, and the other guide sits beside
 * them. lychee resolves a link from the file it is in, which here is the
 * wrong folder, so `lychee.toml` leaves `templates/` out and this file does
 * the check instead: every relative link resolves as if the template sat in
 * `<project>/context/`, with this checkout standing in for the installed
 * package, and an anchor into a markdown file has to name a heading there.
 *
 * The README and course-home templates are not covered: they go elsewhere and
 * still link as the 1.x template had them.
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
 * Where a link from `<project>/context/` lands in this checkout, or a reason
 * it lands nowhere a project is sure to have.
 */
function resolveFromContext(target) {
  const [file, anchor] = target.split('#');
  const inProject = path.resolve(CONTEXT, decodeURI(file));
  const fromEngine = path.relative(ENGINE, inProject);
  if (!fromEngine.startsWith('..') && !path.isAbsolute(fromEngine)) {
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
