const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Command } = require('commander');

const { distTagFor, parseVersion } = require('../../scripts/release-plan');

/**
 * Every command a shipped skill names exists where the skill will run it.
 *
 * A skill runs in a course, never in this repository, so an `npm run` script
 * has to be one the starter's `package.json` defines, and an `npx coursewright` or
 * `npx coursewright` command one the CLI registers. Nothing else would notice
 * a slip: four skills once checked links with `npm run lint:links`, a script
 * of this repository that no course has, so their link check never ran. A
 * `coursewright@<spec>` has to resolve to the version this repository is
 * about to publish, after `npx` and anywhere else (`npm install`): its
 * dist-tag (`beta` for `2.0.0-beta.1`), or its major once it is stable. A
 * placeholder (`coursewright@<to>`) is no spec.
 *
 * Checked: the script, the command and, for a command with subcommands, the
 * subcommand. Not checked: flags and arguments, which
 * `test/vscode/cli-contract.test.js` holds the extension's command lines to;
 * whether a skill that runs a command says what to do without the CLI, which
 * is `skills-frontmatter.test.js`'s.
 */

const ROOT = path.join(__dirname, '..', '..');
const SKILLS = path.join(ROOT, '.agents', 'skills');
const VERSION = require(path.join(ROOT, 'package.json')).version;
const STARTER_SCRIPTS = new Set(
  Object.keys(require(path.join(ROOT, 'starter', 'package.json')).scripts),
);

/**
 * The commands the CLI registers, read from the program `cli/index.js` builds:
 * `parseAsync` is replaced for the require, as in cli-contract.test.js, which
 * explains why. Keys are `name` and `name sub`, aliases included.
 */
function registeredCommands() {
  const captured = [];
  const original = {
    parse: Command.prototype.parse,
    parseAsync: Command.prototype.parseAsync,
  };
  Command.prototype.parse = function () {
    captured.push(this);
    return this;
  };
  Command.prototype.parseAsync = function () {
    captured.push(this);
    return Promise.resolve(this);
  };
  try {
    require(path.join(ROOT, 'cli', 'index.js'));
  } finally {
    Command.prototype.parse = original.parse;
    Command.prototype.parseAsync = original.parseAsync;
  }
  assert.equal(captured.length, 1, 'cli/index.js parses exactly once');
  const commands = new Map();
  for (const command of captured[0].commands) {
    const subcommands = new Set();
    for (const sub of command.commands) {
      for (const name of [sub.name(), ...sub.aliases()]) subcommands.add(name);
    }
    for (const name of [command.name(), ...command.aliases()]) {
      commands.set(name, subcommands);
    }
  }
  return commands;
}

/** A word as prose leaves it: trailing punctuation off. */
const bare = (word) => word.replace(/[.,;:)]+$/, '');

/**
 * Every `npm run` script and `npx` command in a text, with its whitespace
 * collapsed first, because Prettier may wrap a command across two lines.
 * A word in angle brackets is a placeholder and ends the command.
 */
function commandsIn(text) {
  const flat = text.replace(/\s+/g, ' ');
  const scripts = [...flat.matchAll(/\bnpm run ([\w:-]+)/g)].map((m) => m[1]);
  const npx = [];
  const pattern =
    /\bnpx((?: -[-\w]+)*) (coursewright|course)(?![\w-])(@[\w.-]+)?((?: [^\s`'"]+){0,2})/g;
  for (const m of flat.matchAll(pattern)) {
    const words = m[4]
      .trim()
      .split(' ')
      .filter(Boolean)
      .map(bare)
      .filter((word) => word && !word.startsWith('<'));
    npx.push({
      text: m[0].trim(),
      bin: m[2],
      spec: m[3] ? m[3].slice(1) : null,
      words,
    });
  }
  const specs = [...flat.matchAll(/\bcoursewright@([\w.-]*\w)/g)].map(
    (m) => m[1],
  );
  return { scripts, npx, specs };
}

/**
 * Why `coursewright@<spec>` does not resolve to the version about to be
 * published, or null when it does.
 */
function specProblemOf(spec) {
  const parsed = parseVersion(VERSION);
  const stable = parsed.prerelease.length === 0;
  if (spec === distTagFor(VERSION)) return null;
  if (stable && spec === String(parsed.major)) return null;
  return (
    `@${spec} does not resolve to ${VERSION}: write ` +
    `@${distTagFor(VERSION)}${stable ? ` or @${parsed.major}` : ''}`
  );
}

/** Why a command line names nothing the CLI has, or null when it is sound. */
function problemOf(entry, commands) {
  if (entry.bin !== 'coursewright') {
    return `npx ${entry.bin} can fetch an unrelated package; write npx coursewright`;
  }
  if (entry.spec != null) {
    const problem = specProblemOf(entry.spec);
    if (problem) return problem;
  }
  const [name, sub] = entry.words;
  // A bare `npx coursewright`, or one followed by a global flag (`--version`).
  if (name === undefined || name.startsWith('-')) return null;
  if (!commands.has(name)) return `the CLI registers no command "${name}"`;
  const subcommands = commands.get(name);
  if (subcommands.size > 0 && sub !== undefined && !sub.startsWith('-')) {
    if (!subcommands.has(sub)) {
      return `"${name}" has no subcommand "${sub}"`;
    }
  }
  return null;
}

/** Every markdown file of a skill, SKILL.md and references/ alike. */
function markdownFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return markdownFiles(file);
    return entry.name.endsWith('.md') ? [file] : [];
  });
}

const files = markdownFiles(SKILLS).sort();
const commands = registeredCommands();

describe('the commands the skills name', () => {
  it('reads the forms a skill writes them in', () => {
    const found = commandsIn(
      'Run `npm run format`, then `npx --no-install coursewright --version` and\n' +
        '`npx coursewright skills\ninstall`, `npx coursewright@beta migrate`, and ' +
        'each `npx coursewright` command; `npx coursewright build-glossary -m <NN-slug>`. ' +
        'Then `npm install coursewright@<to>`, never `npm install\n' +
        'coursewright@2`.',
    );
    assert.deepEqual(found.scripts, ['format']);
    assert.deepEqual(found.specs, ['beta', '2']);
    assert.deepEqual(
      found.npx.map((e) => [e.bin, e.spec, ...e.words]),
      [
        ['coursewright', null, '--version'],
        ['coursewright', null, 'skills', 'install'],
        ['coursewright', 'beta', 'migrate'],
        ['coursewright', null],
        ['coursewright', null, 'build-glossary', '-m'],
      ],
    );
  });

  it('holds nothing the reader rejects', () => {
    assert.equal(
      problemOf({ bin: 'coursewright', spec: null, words: ['nope'] }, commands),
      'the CLI registers no command "nope"',
    );
    assert.match(
      problemOf(
        { bin: 'coursewright', spec: '1', words: ['migrate'] },
        commands,
      ),
      /does not resolve/,
    );
    assert.match(
      problemOf({ bin: 'course', spec: 'beta', words: ['sync'] }, commands),
      /unrelated package/,
    );
    assert.match(
      problemOf({ bin: 'course', spec: null, words: ['sync'] }, commands),
      /write npx coursewright/,
    );
    assert.match(
      problemOf(
        { bin: 'coursewright', spec: null, words: ['skills', 'nope'] },
        commands,
      ),
      /no subcommand/,
    );
  });

  it('finds commands to check', () => {
    const total = files.reduce((sum, file) => {
      const found = commandsIn(fs.readFileSync(file, 'utf8'));
      return sum + found.scripts.length + found.npx.length;
    }, 0);
    assert.ok(total > 50, `only ${total} commands found in the skills`);
  });

  it('runs only npm scripts the starter defines', () => {
    const unknown = files.flatMap((file) =>
      commandsIn(fs.readFileSync(file, 'utf8'))
        .scripts.filter((script) => !STARTER_SCRIPTS.has(script))
        .map((script) => `${path.relative(ROOT, file)}: npm run ${script}`),
    );
    assert.deepEqual(
      unknown,
      [],
      'starter/package.json defines no such script',
    );
  });

  it('names the package only at a version that resolves', () => {
    const unknown = files.flatMap((file) =>
      commandsIn(fs.readFileSync(file, 'utf8')).specs.flatMap((spec) => {
        const problem = specProblemOf(spec);
        return problem
          ? [`${path.relative(ROOT, file)}: coursewright@${spec}: ${problem}`]
          : [];
      }),
    );
    assert.deepEqual(unknown, []);
  });

  it('runs only commands the CLI registers', () => {
    const unknown = files.flatMap((file) =>
      commandsIn(fs.readFileSync(file, 'utf8')).npx.flatMap((entry) => {
        const problem = problemOf(entry, commands);
        return problem
          ? [`${path.relative(ROOT, file)}: ${entry.text}: ${problem}`]
          : [];
      }),
    );
    assert.deepEqual(unknown, []);
  });
});
