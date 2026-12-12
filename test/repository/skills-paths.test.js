const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/**
 * How a skill names the files it reads and runs.
 *
 * A skill sits in the project, in a plugin or in a home folder, so nothing in
 * it may depend on where its own folder is. Project files are paths from the
 * project root, engine files are found through `npx coursewright paths`, and only a
 * skill's own references/ and scripts/ are reached by a relative path. Nothing
 * else would notice a slip: a link that climbs out of the skill folder
 * resolves in this repository, so the link check passes it.
 * docs/writing-skills.md states the rules; this file holds the folders to them.
 *
 * Only the shipped skills are held to it: in a course, .agents/skills/ also
 * holds the author's own skills, which these rules advise but do not bind, and
 * no course runs this test.
 */

const SKILLS = path.join(__dirname, '..', '..', '.agents', 'skills');

const CLI_BOUND =
  'Requires the Coursewright CLI (npx coursewright), installed in a Coursewright project.';

const DOCS_SENTENCE =
  '`<docs>` is the folder the engine ships its docs in: `npx --no-install coursewright paths --json` prints it under `docs`.';
const DOCS_FALLBACK =
  'When that command fails, the CLI is not installed: read `<docs>/<file>` at `https://raw.githubusercontent.com/lars-derichter/coursewright/main/docs/<file>`.';
const TEMPLATES_SENTENCE =
  '`<templates>` is the folder the engine ships its templates in: `npx --no-install coursewright paths --json` prints it under `templates`.';
const TEMPLATES_FALLBACK =
  'When that command fails, the CLI is not installed: fetch `<templates>/<file>` from `https://raw.githubusercontent.com/lars-derichter/coursewright/main/templates/<file>`.';
/** How every engine folder is found, whichever key a skill reads. */
const PATHS_COMMAND = '`npx --no-install coursewright paths --json`';
const ENGINE_FOLDERS = ['docs', 'templates', 'exportStyles', 'themes'];
const SKILL_FOLDER_SENTENCE =
  '`<skill folder>` is the folder this `SKILL.md` is in';

/** A markdown link or image whose target starts by climbing a folder. */
const CLIMBING_LINK = /\]\(\s*<?\.\.\/[^)]*\)/g;

/** Every markdown file of a skill, SKILL.md and references/ alike. */
function markdownFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(file);
    return entry.name.endsWith('.md') ? [file] : [];
  });
}

const names = fs
  .readdirSync(SKILLS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe('skill paths', () => {
  for (const name of names) {
    describe(name, () => {
      const dir = path.join(SKILLS, name);
      const file = path.join(dir, 'SKILL.md');
      // A folder without a SKILL.md is skills-frontmatter.test.js's to report.
      if (!fs.existsSync(file)) return;
      // Prettier wraps the prose, so a sentence is compared with its
      // whitespace collapsed.
      const text = fs.readFileSync(file, 'utf8').replace(/\s+/g, ' ');

      it('links to nothing outside its own folder', () => {
        const found = markdownFiles(dir).flatMap((md) =>
          (fs.readFileSync(md, 'utf8').match(CLIMBING_LINK) || []).map(
            (link) => `${path.relative(dir, md)}: ${link}`,
          ),
        );
        assert.deepEqual(found, []);
      });

      if (text.includes('<docs>/')) {
        it('says where the engine docs are, the canonical way', () => {
          assert.ok(
            text.includes(DOCS_SENTENCE),
            `a skill that cites <docs>/ carries: ${DOCS_SENTENCE}`,
          );
          if (!text.includes(`compatibility: ${CLI_BOUND}`)) {
            assert.ok(
              text.includes(DOCS_FALLBACK),
              `a layout-only skill adds the fallback: ${DOCS_FALLBACK}`,
            );
          }
        });
      }

      // A CLI-bound skill names `<templates>` in one sentence with the other
      // folders it reads, so only the layout-only wording is fixed.
      if (
        text.includes('<templates>') &&
        !text.includes(`compatibility: ${CLI_BOUND}`)
      ) {
        it('says where the engine templates are, with the fallback', () => {
          assert.ok(
            text.includes(TEMPLATES_SENTENCE),
            `a layout-only skill that reads <templates> carries: ${TEMPLATES_SENTENCE}`,
          );
          assert.ok(
            text.includes(TEMPLATES_FALLBACK),
            `and the fallback: ${TEMPLATES_FALLBACK}`,
          );
        });
      }

      const read = ENGINE_FOLDERS.filter((key) => text.includes(`<${key}>`));
      if (read.length > 0) {
        it('finds every engine folder it reads through npx coursewright paths', () => {
          assert.ok(
            text.includes(PATHS_COMMAND),
            `a skill that reads ${read.map((key) => `<${key}>`).join(', ')} names ${PATHS_COMMAND}`,
          );
          for (const key of read) {
            assert.ok(
              text.includes(`\`${key}\``),
              `<${key}> is under the key \`${key}\` of that output, and the skill does not say so`,
            );
          }
        });
      }

      if (text.includes('<skill folder>')) {
        it('says what <skill folder> is', () => {
          assert.ok(
            text.includes(SKILL_FOLDER_SENTENCE),
            `a skill that runs its own script carries: ${SKILL_FOLDER_SENTENCE}`,
          );
        });
      }

      const scripts = path.join(dir, 'scripts');
      if (fs.existsSync(scripts)) {
        it('runs its own scripts from <skill folder>', () => {
          for (const script of fs.readdirSync(scripts)) {
            assert.ok(
              text.includes(`node <skill folder>/scripts/${script}`),
              `${script} is run as \`node <skill folder>/scripts/${script}\``,
            );
          }
          // The path a skill has in a course made from the template, and
          // nowhere else.
          assert.ok(
            !text.includes('.agents/skills/'),
            'no path through .agents/skills/, which is only one of the places a skill is installed in',
          );
        });
      }
    });
  }
});
