const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/**
 * The heading a release section opens with: `## 1.3.0 (2026-09-08)`. The date
 * is not optional in this changelog, but it is not what identifies the
 * section either, so the pattern matches the version and lets the rest of the
 * line be whatever the entry says.
 */
function headingFor(version) {
  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^## ${escaped}(?:\\s|$)`);
}

function fail(message) {
  process.stderr.write(`changelog-section: ${message}\n`);
  process.exit(1);
}

/**
 * The body of one version's section, heading excluded: everything from its
 * heading to the next `## ` or the end of the file.
 *
 * Returns null when the file has no such heading, which is the case the
 * release workflow has to fail on rather than publish around: a release
 * whose notes are silently empty says less than no release at all.
 */
function sectionFor(changelog, version) {
  const lines = changelog.split('\n');
  const heading = headingFor(version);
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return null;

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('## '));
  const body = (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
  return body;
}

/**
 * Which changelog a release argument names, and the version to look up in it.
 *
 * A tag is what a workflow has in hand, and the version is what the changelog
 * headings carry, so either is taken. Two release lines share this script: a
 * `v1.3.0` tag (or `1.3.0`) is the engine's, read from `CHANGELOG.md`, and an
 * `extension-v1.3.0` tag is the VS Code extension's, read from
 * `vscode/CHANGELOG.md`, which is what `release-extension.yml` passes.
 */
function releaseFor(argument) {
  if (/^extension-v/.test(argument)) {
    return {
      version: argument.slice('extension-v'.length),
      changelog: 'vscode/CHANGELOG.md',
      procedure: 'docs/contributing.md#releasing-the-extension',
    };
  }
  return {
    version: argument.replace(/^v/, ''),
    changelog: 'CHANGELOG.md',
    procedure: 'docs/contributing.md#releasing',
  };
}

module.exports = { sectionFor, releaseFor };

// Run directly, this prints the section to stdout so a workflow can redirect
// it into a notes file. Required as a module, it exports the parser alone.
if (require.main === module) {
  const argument = process.argv[2];
  if (!argument) {
    fail(
      'no version given. Call this with the release version or its tag, ' +
        'as in `node scripts/changelog-section.js 1.3.0`, or with an ' +
        'extension tag, as in `extension-v1.3.0`.',
    );
  }

  const { version, changelog, procedure } = releaseFor(argument);
  const body = sectionFor(
    fs.readFileSync(path.join(ROOT, changelog), 'utf8'),
    version,
  );

  if (body === null) {
    fail(
      `${changelog} has no "## ${version}" section. The release procedure ` +
        'renames `## Unreleased` to the version being released; this is ' +
        `what it looks like when that was missed. See ${procedure}.`,
    );
  }
  if (body === '') {
    fail(`the "## ${version}" section in ${changelog} is empty.`);
  }

  process.stdout.write(`${body}\n`);
}
