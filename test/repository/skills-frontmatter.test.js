const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

/**
 * What every skill declares in its frontmatter, and what that declaration
 * commits its body to.
 *
 * A skill is installed into three kinds of place: a course made from the 1.x
 * template, a thin project that depends on the engine, and a repository that
 * follows the folder layout and never installed the CLI. Its `compatibility`
 * line says which of those it works in, in one of two fixed sentences, so a
 * person choosing skills can tell and a script can sort them. docs/
 * writing-skills.md states the rules; this file holds the folders to them.
 *
 * It reads every folder under .agents/skills/, which in this repository holds
 * the shipped skills alone. In a course that folder also holds the author's
 * own skills, for which the line is only recommended, and no course runs this
 * test.
 */

const SKILLS = path.join(__dirname, '..', '..', '.agents', 'skills');

const LAYOUT_ONLY =
  'Needs only the Coursewright project layout (course/, context/, sources/, evaluations/); uses the Coursewright CLI when it is installed.';
const CLI_BOUND =
  'Requires the Coursewright CLI (npx coursewright), installed in a Coursewright project.';

/** The one way a skill finds out whether the CLI is there. */
const DETECT_COMMAND = 'npx --no-install coursewright --version';
const DETECT_SENTENCE =
  'Run `npx --no-install coursewright --version`: it prints a version number when the Coursewright CLI is installed in this project, and fails when it is not.';

/**
 * A probe for the CLI that lets npx reach for the registry: in a project
 * without the engine, `npx coursewright` offers to download whatever release the
 * registry has, and `npx course` an unrelated package of that name.
 */
const BARE_PROBE =
  /npx\s+(?:coursewright|course)\s+(--version|-V|--help|-h)(?![\w-])/;

/** An `npx coursewright` command named in the body: `npx coursewright validate`. */
const NAMES_COMMAND = /npx coursewright [a-z]/;

/** An npm script named in the body: `npm run format`, `npm start`. */
const NAMES_NPM_SCRIPT = /npm (run [a-z]|start\b|test\b)/;
const NPM_SCRIPT_CONDITION = "the project's `package.json` defines that script";

/**
 * The frontmatter as ordered [key, value] pairs. Every field a skill carries
 * is a single `key: value` line, and a description holds colons of its own,
 * so the value is everything after the first `: `.
 */
function readSkill(name) {
  const text = fs.readFileSync(path.join(SKILLS, name, 'SKILL.md'), 'utf8');
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(text);
  assert.ok(fm, `${name}: SKILL.md opens with a frontmatter block`);
  const fields = fm[1].split(/\r?\n/).map((line) => {
    const kv = /^([a-z-]+): (.*)$/.exec(line);
    assert.ok(kv, `${name}: frontmatter line is not "key: value": ${line}`);
    return [kv[1], kv[2].trim()];
  });
  return {
    fields,
    data: Object.fromEntries(fields),
    // Prettier wraps the body, so a sentence is compared with its whitespace
    // collapsed.
    body: text.slice(fm[0].length).replace(/\s+/g, ' '),
  };
}

const names = fs
  .readdirSync(SKILLS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

describe('skill frontmatter', () => {
  it('finds the skills', () => {
    assert.ok(names.length > 0, `no skill folders under ${SKILLS}`);
  });

  for (const name of names) {
    describe(name, () => {
      // Read while the suite is being built, because which checks apply
      // depends on what the skill declares. A throw from here would not count
      // as a failed test, so it becomes one.
      let skill;
      try {
        skill = readSkill(name);
      } catch (err) {
        it('has a SKILL.md with a frontmatter block', () => {
          throw err;
        });
        return;
      }
      const { data, body } = skill;

      it('is named after its folder', () => {
        assert.equal(data.name, name);
      });

      it('has a description', () => {
        assert.ok(data.description, 'description is missing or empty');
      });

      it('declares its compatibility, after the description', () => {
        assert.ok(data.compatibility, 'compatibility is missing or empty');
        assert.ok(
          data.compatibility.length <= 500,
          `compatibility is ${data.compatibility.length} characters; the Agent Skills format allows 500`,
        );
        assert.ok(
          [LAYOUT_ONLY, CLI_BOUND].includes(data.compatibility),
          `compatibility is neither of the two allowed values: ${data.compatibility}`,
        );
        const keys = skill.fields.map(([key]) => key);
        assert.equal(
          keys.indexOf('compatibility'),
          keys.indexOf('description') + 1,
          'compatibility sits on the line after description',
        );
      });

      if (data.compatibility === CLI_BOUND) {
        it('checks for the CLI it requires', () => {
          assert.ok(
            body.includes(DETECT_COMMAND),
            `a CLI-bound skill checks for the CLI with \`${DETECT_COMMAND}\``,
          );
        });
      }

      if (data.compatibility === LAYOUT_ONLY) {
        it('never probes for the CLI without --no-install', () => {
          const probe = BARE_PROBE.exec(body);
          assert.equal(
            probe,
            null,
            `a layout-only skill probes with \`${DETECT_COMMAND}\`, not \`${probe && probe[0]}\``,
          );
        });

        // Whether each command sits behind the condition is for a reader to
        // judge. What a script can hold a skill to is that it has the
        // condition at all: a command added to a skill that never had one is
        // the slip this catches.
        if (NAMES_COMMAND.test(body)) {
          it('checks for the CLI when it names an npx coursewright command', () => {
            assert.ok(
              body.includes(DETECT_SENTENCE),
              `a layout-only skill that names \`${NAMES_COMMAND.exec(body)[0]}…\` carries: ${DETECT_SENTENCE}`,
            );
          });
        }

        if (NAMES_NPM_SCRIPT.test(body)) {
          it('runs an npm script only where package.json defines it', () => {
            assert.ok(
              body.includes(NPM_SCRIPT_CONDITION),
              `a layout-only skill that names \`${NAMES_NPM_SCRIPT.exec(body)[0]}…\` runs it when ${NPM_SCRIPT_CONDITION}`,
            );
          });
        }
      }

      if (body.includes(DETECT_COMMAND)) {
        it('words the check for the CLI the canonical way', () => {
          assert.ok(
            body.includes(DETECT_SENTENCE),
            `the check is worded: ${DETECT_SENTENCE}`,
          );
        });
      }
    });
  }
});
