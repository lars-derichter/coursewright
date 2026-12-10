const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execSync } = require('child_process');
const fs = require('fs');
const { builtinModules } = require('module');
const path = require('path');

const { sectionFor } = require('../scripts/changelog-section.js');
const {
  engineCompatibility,
  parseEngineRange,
} = require('../vscode/helpers.js');

const ROOT = path.join(__dirname, '..');

/**
 * Every file that records the engine's version, and the value each holds.
 *
 * The root manifest is what `npx course --version` prints and what an upstream
 * update carries into a course project. The lockfile repeats it twice, and
 * `npm version` keeps those in step while a hand edit does not. Nothing ties
 * the three together at build time, so a release can bump one and leave a
 * user reading two different numbers.
 *
 * The Claude Code plugin is the fourth. Its entry in
 * `.claude-plugin/marketplace.json` carries a `version`, and Claude Code keeps
 * every user on the version it installed until that string changes, so a
 * release that forgets it ships new skills to nobody who installed the plugin.
 * `npm version` does not know the file, which is why it is checked here.
 *
 * The extension's manifest is not among them. It has a version line of its
 * own, released on its own tag, and declares instead which engine versions it
 * works with; the second describe block below holds the two lines together.
 */
function recordedVersions() {
  const lock = readJson('package-lock.json');
  const plugin = readJson('.claude-plugin/marketplace.json').plugins.find(
    (entry) => entry.name === 'coursewright',
  );
  return {
    'package.json': readJson('package.json').version,
    'package-lock.json (version)': lock.version,
    'package-lock.json (packages[""])': lock.packages[''].version,
    '.claude-plugin/marketplace.json (plugin coursewright)':
      plugin && plugin.version,
  };
}

function readJson(relative) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, relative), 'utf8'));
}

describe('a release', () => {
  it('carries one version number into every manifest', () => {
    // docs/contributing.md#releasing has the `npm version` call that keeps
    // these equal. The failure lists every file with its value, so the one
    // that missed the bump is visible without opening them.
    const versions = recordedVersions();
    const distinct = new Set(Object.values(versions));
    assert.equal(
      distinct.size,
      1,
      `the manifests disagree about the version:\n${Object.entries(versions)
        .map(([file, version]) => `  ${file}: ${version}`)
        .join('\n')}`,
    );
  });

  it('records the version in the form a release tag is cut from', () => {
    // `v${version}` is the tag name, and `git describe --match 'v*'` in a
    // course project resolves against it, so a stray `v` prefix or a missing
    // patch number would make the tag and the manifest name different things.
    const { 'package.json': version } = recordedVersions();
    assert.match(
      version,
      /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/,
      `package.json version ${JSON.stringify(version)} is not MAJOR.MINOR.PATCH`,
    );
  });

  it('has a changelog section under the version it records', () => {
    // Step 1 of the release procedure renames `## Unreleased` to the version
    // being released, and `.github/workflows/release.yml` publishes that
    // section as the release notes. Miss the rename and the workflow fails
    // after the tag is already public, which is the expensive moment to find
    // out; this fails in `npm test`, before step 3 lets the release proceed.
    const { 'package.json': version } = recordedVersions();
    const changelog = fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8');
    assert.notEqual(
      sectionFor(changelog, version),
      null,
      `CHANGELOG.md has no "## ${version}" section, and package.json says ` +
        `${version} is the version. See docs/contributing.md#releasing.`,
    );
  });
});

describe('the extension against the engine', () => {
  const extension = readJson('vscode/package.json');
  const range = extension.coursewright && extension.coursewright.engine;

  it('declares its engine range in the one form it can read', () => {
    // `coursewright.engine` in vscode/package.json, read at activation by
    // `engineVersionWarning`. A range the parser refuses would skip the check
    // for every author, so the refusal belongs here, before a release.
    assert.doesNotThrow(
      () => parseEngineRange(range),
      `vscode/package.json declares coursewright.engine ${JSON.stringify(range)}`,
    );
  });

  it('accepts the engine version this repository is at', () => {
    // The two version lines are free to differ, but the extension built from
    // this tree has to work with the engine built from it: a release that
    // raised the engine past the extension's upper bound, or an extension
    // that raised its minimum past the engine, would warn every author.
    const { 'package.json': engine } = recordedVersions();
    assert.equal(
      engineCompatibility(engine, range),
      'ok',
      `the engine is ${engine} and vscode/package.json supports ` +
        `${range}. Widen the range in vscode/package.json in the commit that ` +
        'bumps the engine, once the extension has been checked against it, ' +
        'and release the extension: ' +
        'docs/contributing.md#the-extensions-version.',
    );
  });

  it('has a changelog section under its own version', () => {
    // vscode/CHANGELOG.md is what the Marketplace shows, and what
    // release-extension.yml publishes the section of as the release notes.
    const changelog = fs.readFileSync(
      path.join(ROOT, 'vscode', 'CHANGELOG.md'),
      'utf8',
    );
    assert.notEqual(
      sectionFor(changelog, extension.version),
      null,
      `vscode/CHANGELOG.md has no "## ${extension.version}" section, and ` +
        `vscode/package.json says ${extension.version} is the version. See ` +
        'docs/contributing.md#releasing-the-extension.',
    );
  });

  it('records its own version in the form a release tag is cut from', () => {
    assert.match(
      extension.version,
      /^\d+\.\d+\.\d+$/,
      `vscode/package.json version ${JSON.stringify(extension.version)} is ` +
        'not MAJOR.MINOR.PATCH',
    );
  });
});

/**
 * What `npm pack` would put in the published package, as npm itself lists it.
 * The `files` whitelist in package.json decides it, and a whitelist fails
 * quietly in both directions: a folder left off it ships a package whose
 * `npx course paths` points at nothing, and a pattern that is too wide ships
 * the starter, the tests or somebody's `.env`. `--ignore-scripts` keeps a
 * future `prepack` from running here; `--dry-run` writes no tarball.
 */
function packedFiles() {
  const out = execSync('npm pack --dry-run --json --ignore-scripts', {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  return JSON.parse(out)[0].files.map((file) => file.path.replace(/\\/g, '/'));
}

/**
 * Every relative link target in a markdown text, anchor off, code left out:
 * a path in a fence or a code span is an example, not a link.
 */
function relativeLinks(text) {
  const prose = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  return [...prose.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((match) => decodeURI(match[1].split('#')[0]))
    .filter((target) => target && !/^[a-z][a-z0-9+.-]*:/i.test(target));
}

/** Where `link` lands when the file holding it sits in `folder`. */
function landsAt(folder, link) {
  return path.posix.normalize(path.posix.join(folder, link)).replace(/\/$/, '');
}

/** `found` as `{ target: [sources] }`, both sorted, for a readable diff. */
function byTarget(found) {
  const grouped = {};
  for (const [target, source] of found) {
    grouped[target] = grouped[target] || [];
    if (!grouped[target].includes(source)) grouped[target].push(source);
  }
  return Object.fromEntries(
    Object.keys(grouped)
      .sort()
      .map((target) => [target, grouped[target].sort()]),
  );
}

/**
 * The links in the packed docs that leave the package, as they stand: the
 * target, from the package root, and the files that link to it. In a course
 * that installs the package every one of them goes nowhere, because
 * `node_modules/coursewright/` holds no `starter/`, `vscode/` or `SECURITY.md`.
 *
 * A list to empty, not to grow. The docs were written for a repository that
 * was the tooling and the course at once, and the docs sweep that retargets
 * them deletes each entry as it goes; the test fails on an entry that no
 * longer matches a link, so a fixed one cannot stay listed. A new link out of
 * the package fails too: point it at something the package carries, or at the
 * repository on GitHub.
 */
const KNOWN_LINKS_OUT_OF_THE_PACKAGE = {
  '.vscode/settings.json': ['docs/ai-assistants.md'],
  'AGENTS.md': ['docs/ai-assistants.md'],
  'CLAUDE.md': ['docs/ai-assistants.md'],
  'CODE_OF_CONDUCT.md': [
    'docs/contributing.md',
    'docs/updating-your-project.md',
  ],
  'CONTRIBUTING.md': ['docs/updating-your-project.md'],
  'SECURITY.md': ['docs/contributing.md', 'docs/updating-your-project.md'],
  'starter/context': ['docs/README.md'],
  'starter/context/course-context.md': [
    'docs/README.md',
    'docs/ai-assistants.md',
    'docs/customisation.md',
    'docs/didactics.md',
    'docs/lesson-workflow.md',
    'docs/roadmap.md',
    'docs/sources.md',
    'docs/user-guide.md',
    'docs/writing-skills.md',
  ],
  'starter/context/writing-style.md': [
    'docs/README.md',
    'docs/ai-assistants.md',
    'docs/contributing.md',
    'docs/customisation.md',
    'docs/didactics.md',
    'docs/lesson-workflow.md',
    'docs/roadmap.md',
    'docs/user-guide.md',
    'docs/writing-skills.md',
  ],
  'starter/course/01-getting-started': ['docs/README.md'],
  'starter/course/LICENSE.md': ['docs/customisation.md'],
  'update-from-upstream.sh': ['docs/contributing.md'],
};

/**
 * The same for the templates `npx course setup` copies to a project's root
 * (`README-course-*`) and into its `course/` (`course-index-*`): the links
 * that, read from where the file lands, point into a folder only the package
 * has. A 1.x course had `docs/` at its root; a course that installs the
 * package reaches it through `node_modules/coursewright/`. Keyed by the path
 * in the project. The context templates are held to this by
 * test/template/template-links.check.js, which has nothing left to allow.
 */
const KNOWN_TEMPLATE_LINKS_INTO_PACKAGE_FOLDERS = Object.fromEntries(
  [
    'backups',
    'canvas-setup',
    'cli-reference',
    'customisation',
    'exporting',
    'first-course',
    'frontmatter',
    'hosting',
    'limitations',
    'markdown',
    'troubleshooting',
    'updating-your-project',
    'user-guide',
    'vscode',
  ].map((page) => [
    `docs/${page}.md`,
    ['templates/README-course-en.md', 'templates/README-course-nl.md'],
  ]),
);

/** Where setup puts a template, as a folder in the project, by file name. */
const TEMPLATE_DESTINATIONS = [
  [/^templates\/README-course-[^/]+\.md$/, '.'],
  [/^templates\/course-index-[^/]+\.md$/, 'course'],
];

/** The folders the package has and a project that installs it does not. */
const PACKAGE_ONLY_FOLDERS = [
  'cli',
  'docs',
  'export-styles',
  'lib',
  'src',
  'templates',
];

/**
 * The starter's files the package ships: every file git tracks in `starter/`
 * but the course itself (`course/`, `context/`, `evaluations/`, `sources/`)
 * and what makes it a particular course (`README.md`, which setup replaces,
 * and `course.config.yml`). `npx course upgrade` copies from these, and so
 * will the migration of a 1.x course; the tutorial and the guides' text have
 * no business in every course's `node_modules/`.
 */
const STARTER_TOOLING = execSync('git ls-files starter', {
  cwd: ROOT,
  encoding: 'utf8',
})
  .split('\n')
  .filter(Boolean)
  .filter(
    (file) =>
      !/^starter\/(course|context|evaluations|sources)\//.test(file) &&
      !/^starter\/(README\.md|course\.config\.yml)$/.test(file),
  );

/** The npm package a `require` specifier names: its scope and name. */
function packageOf(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

describe('the npm package', () => {
  const files = packedFiles();
  const manifest = readJson('package.json');

  it('carries the folders the package is made of and nothing else', () => {
    // The root files are the ones npm always packs (package.json, README,
    // LICENSE) plus the third-party notices the licence text points at and
    // the changelog the packed docs link to.
    const rootFiles = [
      'package.json',
      'README.md',
      'LICENSE',
      'CHANGELOG.md',
      'THIRD-PARTY.md',
    ];
    const folders = [
      'cli/',
      'lib/',
      'src/',
      'static/',
      'export-styles/',
      'templates/',
      'docs/',
      '.agents/skills/',
    ];
    // The two hook files are what the starter's `hooks:install` script runs
    // from node_modules/coursewright/scripts/; the rest of scripts/ is this
    // repository's release and CI tooling.
    const scripts = ['scripts/install-hooks.js', 'scripts/pre-push'];
    const stray = files.filter(
      (file) =>
        !rootFiles.includes(file) &&
        !scripts.includes(file) &&
        !STARTER_TOOLING.includes(file) &&
        !folders.some((folder) => file.startsWith(folder)),
    );
    assert.deepEqual(stray, [], 'files outside the package whitelist');
  });

  it('leaves out what a course or this repository keeps for itself', () => {
    // Named one by one, though the whitelist above already refuses them, so a
    // failure says which of them a change to `files` let through.
    const forbidden = [
      /^test\//,
      // The starter's tooling files ship; its course and its identity do not.
      /^starter\/(course|context|evaluations|sources)\//,
      /^starter\/(README\.md|course\.config\.yml)$/,
      /^vscode\//,
      /^\.github\//,
      /^\.claude-plugin\//,
      /^node_modules\//,
      /(^|\/)\.env$/,
      /(^|\/)\.canvas-sync\.json$/,
      /(^|\/)\.coursewright-skills\.json$/,
      /\.test\.js$/,
    ];
    for (const pattern of forbidden) {
      assert.deepEqual(
        files.filter((file) => pattern.test(file)),
        [],
        `the package carries files matching ${pattern}`,
      );
    }
  });

  it('carries every file its own entries point at', () => {
    const entries = [
      ...Object.values(manifest.bin),
      ...Object.values(manifest.exports),
    ].map((entry) => entry.replace(/^\.\//, ''));
    // What `npx course paths` prints and setup copies from: each folder has
    // to arrive with something in it.
    const pathsFolders = [
      'export-styles/',
      'src/css/themes/',
      'templates/',
      'docs/',
      '.agents/skills/',
    ];
    const skills = fs
      .readdirSync(path.join(ROOT, '.agents', 'skills'), {
        withFileTypes: true,
      })
      .filter((entry) => entry.isDirectory())
      .map((entry) => `.agents/skills/${entry.name}/SKILL.md`);
    for (const file of [
      ...entries,
      ...skills,
      'lib/site/docusaurus.config.js',
      'src/css/custom.css',
      'static/img/favicon.ico',
      // The packed docs link to both.
      'CHANGELOG.md',
      'THIRD-PARTY.md',
    ]) {
      assert.ok(files.includes(file), `the package does not carry ${file}`);
    }
    for (const folder of pathsFolders) {
      assert.ok(
        files.some((file) => file.startsWith(folder)),
        `the package carries nothing under ${folder}`,
      );
    }
  });

  it("ships the starter's tooling files, every one of them", () => {
    // A file git tracks in the starter and npm leaves out is one `upgrade`
    // cannot find. npm drops a `.gitignore` unless `files` names it, and
    // renames it to `.npmignore` on install, which `cli/upgrade.js` allows for.
    assert.deepEqual(
      files.filter((file) => file.startsWith('starter/')).sort(),
      [...STARTER_TOOLING].sort(),
    );
    for (const file of [
      'starter/package.json',
      'starter/.gitignore',
      'starter/AGENTS.md',
      'starter/.github/workflows/course-checks.yml',
      'starter/.github/workflows/deploy.yml',
    ]) {
      assert.ok(files.includes(file), `the package does not carry ${file}`);
    }
  });

  it('exports what the docs promise and nothing beside it', () => {
    // Whatever an entry point exports is public API. `coursewright/docusaurus`
    // named lib/site/create-config.js itself at first, and so published the
    // two helpers that file exports for its tests.
    const exported = (entry) =>
      Object.keys(require(path.join(ROOT, manifest.exports[entry]))).sort();
    assert.deepEqual(Object.keys(manifest.exports).sort(), [
      '.',
      './docusaurus',
      './package.json',
    ]);
    assert.deepEqual(exported('.'), [
      'createConfig',
      'loadCourseConfig',
      'scanCourse',
    ]);
    assert.deepEqual(exported('./docusaurus'), ['createConfig']);
    assert.equal(
      require(path.join(ROOT, manifest.exports['./docusaurus'])).createConfig,
      require(path.join(ROOT, manifest.exports['.'])).createConfig,
    );
  });

  it('links from its docs and skills to nothing it leaves behind', () => {
    const carried = (target) =>
      files.includes(target) ||
      files.some((file) => file.startsWith(`${target}/`));
    const found = [];
    const pages = files.filter((file) =>
      /^(docs|\.agents\/skills)\/.*\.md$/.test(file),
    );
    assert.ok(pages.length > 40, `only ${pages.length} pages found`);
    for (const file of pages) {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      for (const link of relativeLinks(text)) {
        const target = landsAt(path.posix.dirname(file), link);
        if (!carried(target)) found.push([target, file]);
      }
    }
    assert.deepEqual(byTarget(found), KNOWN_LINKS_OUT_OF_THE_PACKAGE);
  });

  it('links from an installed template into no folder a project lacks', () => {
    const found = [];
    let templates = 0;
    for (const file of files) {
      const destination = TEMPLATE_DESTINATIONS.find(([pattern]) =>
        pattern.test(file),
      );
      if (!destination) continue;
      templates += 1;
      const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
      for (const link of relativeLinks(text)) {
        const target = landsAt(destination[1], link);
        if (PACKAGE_ONLY_FOLDERS.includes(target.split('/')[0])) {
          found.push([target, file]);
        }
      }
    }
    assert.equal(templates, 4, 'the README and course-index templates');
    assert.deepEqual(
      byTarget(found),
      KNOWN_TEMPLATE_LINKS_INTO_PACKAGE_FOLDERS,
    );
  });

  it('declares every package its code requires, and only those', () => {
    // A require the manifest does not declare works here, where the whole
    // devDependency tree is installed, and fails in a course that installs
    // the package: @docusaurus/utils did, for the remark plugins. The other
    // direction keeps a dependency nothing uses from installing into every
    // course. Peer dependencies are the course's to install, so they may go
    // unrequired: Docusaurus resolves React from the site folder itself.
    const builtins = new Set(builtinModules);
    const required = new Set();
    const requirePattern = /require(?:\.resolve)?\(\s*['"]([^'"$<]+)['"]/g;
    // The scan reads `require` calls, so it is only as good as the packed
    // code is CommonJS. A module that imports, or a file in an extension
    // this does not read, would bring dependencies it cannot see: extend the
    // scan before shipping one.
    const importPattern = /^\s*import\s+(?:[^'"]*?\sfrom\s+)?['"]/m;
    const unread = files.filter(
      (name) =>
        /\.(mjs|jsx|tsx?)$/.test(name) ||
        (/\.c?js$/.test(name) &&
          importPattern.test(fs.readFileSync(path.join(ROOT, name), 'utf8'))),
    );
    assert.deepEqual(unread, [], 'packed code this scan cannot read');
    for (const file of files.filter((name) => /\.c?js$/.test(name))) {
      const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
      for (const [, specifier] of source.matchAll(requirePattern)) {
        if (specifier.startsWith('.') || specifier.startsWith('node:')) {
          continue;
        }
        const name = packageOf(specifier);
        // The package's own name resolves through `exports`, and appears
        // in the doc comment of lib/index.js.
        if (!builtins.has(name) && name !== manifest.name) required.add(name);
      }
    }
    const declared = new Set([
      ...Object.keys(manifest.dependencies),
      ...Object.keys(manifest.peerDependencies || {}),
    ]);
    assert.deepEqual(
      [...required].filter((name) => !declared.has(name)).sort(),
      [],
      'required by the packed code but not a dependency',
    );
    assert.deepEqual(
      Object.keys(manifest.dependencies)
        .filter((name) => !required.has(name))
        .sort(),
      [],
      'dependencies nothing in the packed code requires',
    );
  });
});
