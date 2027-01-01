const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const { distTagFor, parseVersion } = require('./release-plan.js');

/**
 * The wording a release has to change. Some sentences in this repository are
 * true only until a certain release: a command that names the dist-tag `beta`
 * installs the last beta for ever after, and "on no marketplace" holds until
 * the extension is listed on one. `RULES` is the one list of them, each with
 * the reason and with what the passage has to say instead, and `npm test`
 * fails on every one that is no longer true of the version in `package.json`
 * (`test/repository/release-wording.test.js`). So the wording is changed in
 * the release commit, by walking down the failures, and on no earlier day.
 * docs/contributing.md#a-stable-release has the step.
 *
 * A rule is a pattern and not a place, so a passage that moves or is written
 * anew is still found. A match that is right as it stands (an example, a piece
 * of history) is an exception of its rule, with the reason; an exception that
 * matches nothing any more fails the test, so the list stays short.
 *
 * To see what a version would ask before it is set:
 *
 *     node scripts/release-wording.js 2.0.0
 *
 * prints the passages and exits 1 when there are any. Node built-ins only.
 */

const ROOT = path.join(__dirname, '..');

/** The words a prerelease starts with, and how prose names one. */
const PRERELEASES = {
  alpha: 'alpha',
  beta: 'beta',
  rc: 'rc|release candidate',
};

/**
 * The first major line there is a package of. Nothing in this repository was
 * ever true of a 1.x prerelease.
 */
const FIRST_MAJOR = 2;

/**
 * What a rule knows of the version: whether it is stable, the dist-tag it is
 * published under, and `stale`, the prerelease words it is no longer: all of
 * them for a stable version, every other one for a prerelease.
 */
function contextOf(version) {
  const parsed = parseVersion(version);
  if (!parsed) throw new Error(`${JSON.stringify(version)} is no version`);
  const distTag = distTagFor(version);
  return {
    version,
    major: parsed.major,
    stable: parsed.prerelease.length === 0,
    distTag,
    stale: Object.keys(PRERELEASES).filter((word) => word !== distTag),
  };
}

/** `a|b` of the words prose uses for the prereleases this version is not. */
const staleWords = ({ stale }) =>
  stale.map((word) => PRERELEASES[word]).join('|');

/**
 * The version as a pattern, and `2.0.0-beta.N`, which names every prerelease
 * of its kind.
 */
function currentNumber(version) {
  const escaped = version.replace(/\./g, '\\.');
  return `${escaped}(?!\\.?\\d|-)|${escaped.replace(/\d+$/, 'N')}\\b`;
}

/**
 * Each rule: `pattern`, a function of the version's context that gives a
 * regular expression, or null when the rule asks nothing of that version;
 * `says`, what the passage has to say instead; `why`; and `except`, the
 * matches that are right as they stand, by file and by a piece of the line.
 * A space in a pattern stands for any whitespace, a line break included.
 */
const RULES = [
  {
    name: 'a command that installs another prerelease',
    why:
      'A dist-tag stays on the last version published under it, so the ' +
      'command installs a package older than this release.',
    pattern: ({ stale }) =>
      new RegExp(`\\bcoursewright@(?:${stale.join('|')})\\b`),
    says: ({ stable, distTag, major }) =>
      stable
        ? `coursewright@${major}, or coursewright@latest`
        : `coursewright@${distTag}`,
    except: [
      {
        file: 'docs/contributing.md',
        text: 'coursewright@beta',
        why: 'The release procedure explains a prerelease by the example of 2.0.0-beta.1.',
      },
    ],
  },
  {
    name: 'a passage about the prerelease as what is current',
    why: 'The passage describes a state this release ends.',
    pattern: (context) =>
      new RegExp(
        `\\b(?:in|the|this|that|each|later|every|\\d+\\.\\d+) (?:${staleWords(context)})(?:s|'s)?\\b`,
        'i',
      ),
    says: ({ stable, distTag, version }) =>
      stable
        ? `what holds from ${version} on, or nothing: take the passage out`
        : `the same of the ${PRERELEASES[distTag].split('|').at(-1)}`,
    except: [
      {
        file: 'lib/config/course-config.js',
        text: 'as 1.x and the 2.0 betas did',
        why: 'History, in the past tense.',
      },
    ],
  },
  {
    name: 'a prerelease number given as the current one',
    why:
      'The reader compares it with the number on their screen, and a command ' +
      'that pins it installs a package older than this release.',
    pattern: ({ version }) =>
      new RegExp(
        `\\b(?:(?:as version|this one is|at) \\W{0,2}|coursewright@)(?!${currentNumber(version)})` +
          `\\d+\\.\\d+\\.\\d+-(?:${Object.keys(PRERELEASES).join('|')})\\.(?:\\d+|N)`,
      ),
    says: ({ version }) => `${version}, or no number`,
    except: [
      {
        file: 'docs/contributing.md',
        text: 'coursewright@2.0.0-beta.1',
        why: 'The release procedure explains a prerelease by the example of 2.0.0-beta.1.',
      },
    ],
  },
  {
    name: 'the extension on no marketplace',
    why:
      'A stable release publishes the extension. Nothing in this repository ' +
      'can vouch that the listing is open on the day it is read, so the ' +
      'passage has to be true with one and without. Of a prerelease it goes on ' +
      'being true: "not on the Marketplace, which refuses" one is not matched.',
    pattern: ({ stable }) =>
      stable
        ? /\b(?:on|in) no marketplace\b|\bneither (?:on )?the (?:Visual Studio )?Marketplace nor\b|\bnot (?:from|on|in) (?:the|any) (?:Extensions |Visual Studio )?marketplace\b(?!, which refuses)/i
        : null,
    says: () =>
      'where the download is, and neither that a marketplace lists the ' +
      'extension nor that none does',
    except: [],
  },
  {
    name: 'what holds until the stable release',
    why: 'The stable release is out, so the "until" is over.',
    pattern: ({ stable }) =>
      stable
        ? /\b(?:until|when|once) \d+\.0\.0(?!-)\b|\bfrom \d+\.0\.0 on, `npx|\bboth change at \d+\.0\.0\b/i
        : null,
    says: () => 'what holds from now on, without the "until"',
    except: [
      {
        file: '.github/workflows/test.yml',
        text: 'until 2.0.0 every PDF with a cover logo failed',
        why: 'History, in the past tense.',
      },
      {
        file: 'docs/contributing.md',
        text: 'the first beta creates `v2` and every later one moves it, until 2.0.0',
        why: 'The release procedure explains a prerelease by the example of 2.0.0.',
      },
    ],
  },
  {
    name: '`main` and the site as they were at 1.10.0',
    why: 'A stable release puts itself on `main`, and the site is built from it.',
    pattern: ({ stable }) =>
      stable
        ? /\brepository holds 1\.10\.0\b|\bis the 1\.10\.0 extension\b/
        : null,
    says: ({ version }) => `what \`main\` and the site hold at ${version}`,
    except: [],
  },
];

/** The changelogs: only the newest section speaks of this release. */
const CHANGELOGS = ['CHANGELOG.md', 'vscode/CHANGELOG.md'];

/**
 * Files nobody is told anything by: the tests, which hold examples of the
 * wording; generated records; and this list.
 */
const SKIPPED = [
  /^test\//,
  /^package-lock\.json$/,
  /^lib\/migrate\/legacy-[\d.]+\.json$/,
  /^scripts\/release-wording\.js$/,
];

/** The files the rules read, as posix paths, from git's own list. */
function wordingFiles(root = ROOT) {
  return cp
    .execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter((file) => /\.(?:md|ya?ml|js|json)$/.test(file))
    .filter((file) => !SKIPPED.some((pattern) => pattern.test(file)))
    .filter((file) => fs.existsSync(path.join(root, file)));
}

/** `text` with everything but its line breaks blanked, so offsets stand. */
const blank = (text) => text.replace(/[^\n]/g, ' ');

/**
 * A file's text as its sentences run: what starts a line of a comment, a quote
 * or a list is blanked, and so is the seam of a string broken over two lines,
 * because a sentence wraps across both.
 */
function prose(text) {
  return text
    .replace(/['"`][ \t]*\+[ \t]*\r?\n[ \t]*['"`]/g, blank)
    .replace(/^[ \t]*(?:#+|\/\/+|\/?\*+|>)(?=[ \t])/gm, blank);
}

/** A changelog with every section but its first blanked. */
function newestSection(text) {
  const second = [...text.matchAll(/^## /gm)][1];
  return second
    ? text.slice(0, second.index) + blank(text.slice(second.index))
    : text;
}

/** Every match of a rule in a text, with its line and that line's words. */
function matchesIn(pattern, text) {
  const readable = prose(text);
  const spaced = new RegExp(
    pattern.source.replace(/ /g, '\\s+'),
    `${pattern.flags}g`,
  );
  const lines = text.split('\n');
  return [...readable.matchAll(spaced)].map((match) => {
    const line = readable.slice(0, match.index).split('\n').length;
    const last = line + match[0].split('\n').length - 1;
    return {
      line,
      excerpt: match[0].replace(/\s+/g, ' ').trim(),
      // Where an exception's text is looked for.
      around: prose(lines.slice(Math.max(0, line - 2), last + 1).join('\n'))
        .replace(/\s+/g, ' ')
        .trim(),
    };
  });
}

/**
 * Every passage that is not true of `version`.
 *
 * @param {string} version
 * @param {Object<string, string>} texts - The text of each file, by its path.
 * @returns {{ passages: object[], used: Set<object> }} `passages` in the order
 *   of the files, each with its `file`, `line`, `excerpt`, and the rule's
 *   `says` and `why`; `used` holds the exceptions that matched something.
 */
function passagesFor(version, texts) {
  const context = contextOf(version);
  const passages = [];
  const used = new Set();
  if (context.major < FIRST_MAJOR) return { passages, used };
  for (const [file, whole] of Object.entries(texts)) {
    const text = CHANGELOGS.includes(file) ? newestSection(whole) : whole;
    for (const rule of RULES) {
      const pattern = rule.pattern(context);
      if (!pattern) continue;
      for (const match of matchesIn(pattern, text)) {
        const exception = rule.except.find(
          (entry) => entry.file === file && match.around.includes(entry.text),
        );
        if (exception) {
          used.add(exception);
          continue;
        }
        passages.push({
          file,
          line: match.line,
          excerpt: match.excerpt,
          rule: rule.name,
          says: rule.says(context),
          why: rule.why,
        });
      }
    }
  }
  passages.sort((a, b) =>
    a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
  );
  return { passages, used };
}

/** A passage as one entry of the walk. */
function describePassage({ file, line, excerpt, rule, says, why }) {
  return `${file}:${line}: "${excerpt}" (${rule})\n    say: ${says}\n    why: ${why}`;
}

/** The repository's own files, read. */
function readTexts(root = ROOT) {
  return Object.fromEntries(
    wordingFiles(root).map((file) => [
      file,
      fs.readFileSync(path.join(root, file), 'utf8'),
    ]),
  );
}

module.exports = {
  RULES,
  contextOf,
  describePassage,
  passagesFor,
  readTexts,
  wordingFiles,
};

if (require.main === module) {
  const version =
    process.argv[2] || require(path.join(ROOT, 'package.json')).version;
  const { passages } = passagesFor(version, readTexts());
  for (const passage of passages) {
    process.stdout.write(`${describePassage(passage)}\n`);
  }
  process.stdout.write(
    `${passages.length} passage${passages.length === 1 ? '' : 's'} to change for ${version}\n`,
  );
  process.exitCode = passages.length > 0 ? 1 : 0;
}
