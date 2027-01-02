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
 * Which changelog a release argument names, the version it is, and the
 * section its notes come from.
 *
 * A tag is what a workflow has in hand, and the version is what the changelog
 * headings carry, so either is taken. Two release lines share this script: a
 * `v1.3.0` tag (or `1.3.0`) is the engine's, read from `CHANGELOG.md`, and an
 * `extension-v1.3.0` tag is the VS Code extension's, read from
 * `vscode/CHANGELOG.md`, which is what `release-extension.yml` passes.
 *
 * An engine prerelease, `v2.0.0-beta.1`, has no section of its own: its notes
 * are `## Unreleased` as it stands at the tag, so the changelog keeps one
 * section for the whole of 2.0.0 however many prereleases lead up to it, and
 * the stable release renames it. docs/contributing.md#releasing has the rule.
 */
function releaseFor(argument) {
  if (/^extension-v/.test(argument)) {
    const version = argument.slice('extension-v'.length);
    return {
      version,
      section: version,
      prerelease: false,
      changelog: 'vscode/CHANGELOG.md',
      procedure: 'docs/contributing.md#releasing-the-extension',
    };
  }
  const version = argument.replace(/^v/, '');
  const prerelease = /^\d+\.\d+\.\d+-/.test(version);
  return {
    version,
    section: prerelease ? 'Unreleased' : version,
    prerelease,
    changelog: 'CHANGELOG.md',
    procedure: 'docs/contributing.md#releasing',
  };
}

/**
 * The paragraphs a prerelease's notes open with, since they are a changelog
 * section still being written: what it is, how to install it, and where its
 * VS Code extension is, which the release workflow's `extension` job attaches
 * to the release. The dist-tag comes from `release-plan.js`, which the publish
 * job takes it from too. The workflow passes the one the plan gave it, and a
 * version that a newer one has overtaken, which does not get its word's
 * dist-tag, has none in its notes: `npm install coursewright@<version>` is
 * what installs it.
 */
function prereleasePreface(version, distTag) {
  const { distTagFor } = require('./release-plan.js');
  const own = distTagFor(version);
  const under =
    (distTag || own) === own ? ` under the \`${own}\` dist-tag` : '';
  return (
    `A prerelease of Coursewright, published on npm${under}: ` +
    `\`npm install coursewright@${version}\`. ` +
    'These notes are the changes made so far towards the next release.\n\n' +
    `The VS Code extension for this prerelease, version ${version}, is ` +
    'attached below as `coursewright.vsix`: install it with ' +
    '`code --install-extension coursewright.vsix` or "Install from VSIX…" in ' +
    'the Extensions view. A prerelease of the extension is not on the ' +
    'Marketplace, which refuses prerelease versions.'
  );
}

module.exports = { sectionFor, releaseFor, prereleasePreface };

// Run directly, this prints the section to stdout so a workflow can redirect
// it into a notes file. Required as a module, it exports the parser alone.
if (require.main === module) {
  const [argument, ...flags] = process.argv.slice(2);
  if (
    flags.length > 0 &&
    (flags.length !== 2 || flags[0] !== '--dist-tag' || !flags[1])
  ) {
    fail(
      'call this as `node scripts/changelog-section.js <tag>`, with ' +
        '`--dist-tag <dist-tag>` for the one a prerelease goes out under.',
    );
  }
  if (!argument) {
    fail(
      'no version given. Call this with the release version or its tag, ' +
        'as in `node scripts/changelog-section.js 1.3.0`, or with an ' +
        'extension tag, as in `extension-v1.3.0`.',
    );
  }

  const { version, section, prerelease, changelog, procedure } =
    releaseFor(argument);
  const body = sectionFor(
    fs.readFileSync(path.join(ROOT, changelog), 'utf8'),
    section,
  );

  if (body === null) {
    fail(
      prerelease
        ? `${changelog} has no "## Unreleased" section, which is where the ` +
            `notes of a prerelease such as ${version} come from. See ${procedure}.`
        : `${changelog} has no "## ${version}" section. The release procedure ` +
            'renames `## Unreleased` to the version being released; this is ' +
            `what it looks like when that was missed. See ${procedure}.`,
    );
  }
  if (body === '') {
    fail(`the "## ${section}" section in ${changelog} is empty.`);
  }

  process.stdout.write(
    prerelease
      ? `${prereleasePreface(version, flags[1])}\n\n${body}\n`
      : `${body}\n`,
  );
}
