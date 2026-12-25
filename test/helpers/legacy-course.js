const { spawnSync } = require('node:child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { gitInit } = require('./git-init');
const { hashContent } = require('../../lib/project/managed-files');

/**
 * A synthetic course made from the 1.x template, for the tests of
 * `npx coursewright migrate`, built in a folder of the caller's: a few files
 * of every class `lib/migrate/legacy.js` knows, with a record of "what 1.x
 * shipped" made from the same files, so a test controls which of them count
 * as untouched. No test may need the tag `v1.10.0`, which a clone made with
 * `--no-tags` lacks.
 *
 * `legacyCourse(dir)` writes the release as shipped and returns its record;
 * `authorChanges(dir)` then makes it a course somebody worked in.
 */

const REPO = path.resolve(__dirname, '..', '..');

/** A shipped skill and a skill 2.0 no longer ships. */
const SHIPPED_SKILL = 'commit';
const RETIRED_SKILL = 'upstream-update';
const RETIRED_EDITED_SKILL = 'old-helper';

const LEGACY_PACKAGE = {
  name: 'coursewright',
  version: '1.10.0',
  private: true,
  description: 'The 1.x tooling',
  license: 'MIT',
  author: 'Someone',
  repository: { type: 'git', url: 'https://example.invalid/coursewright' },
  bin: { course: './cli/index.js' },
  scripts: {
    start: 'node cli/index.js preview',
    build: 'node cli/index.js build',
    check: 'node cli/index.js check',
    test: 'node --test',
    format: 'prettier --write .',
  },
  dependencies: {
    '@docusaurus/core': '^3.10.2',
    '@mdx-js/react': '^3.0.0',
    clsx: '^2.1.0',
    commander: '^15.0.0',
    prettier: '^3.9.6',
    react: '^19.2.8',
    'react-dom': '^19.2.8',
  },
  devDependencies: { eslint: '^10.9.1' },
  engines: { node: '>=24.0.0' },
};

const LEGACY_GITIGNORE = [
  '### Node.js ###',
  'node_modules/',
  'build/',
  '.vscode-test/',
  '*.vsix',
  'exports/',
  '.env',
  '.canvas-sync.lock',
  '',
].join('\n');

/** The release as it shipped, keyed by path. */
function legacyFiles() {
  const starter = (key) => fs.readFileSync(path.join(REPO, 'starter', key));
  return {
    'package.json': `${JSON.stringify(LEGACY_PACKAGE, null, 2)}\n`,
    '.gitignore': LEGACY_GITIGNORE,
    'cli/index.js': "// the 1.x CLI\nrequire('../lib/x');\n",
    'cli/sync.js': '// sync\n',
    'lib/x.js': 'module.exports = 1;\n',
    'docs/user-guide.md': '# User Guide\n',
    'scripts/pre-push': '#!/bin/sh\nnode cli/index.js check\n',
    'src/css/custom.css': ':root { --x: 1; }\n',
    'export-styles/generic/template.typ': '// typst\n',
    'templates/README-course-en.md': '# Course\n',
    'docusaurus.config.js': 'module.exports = {};\n',
    'update-from-upstream.sh': '#!/usr/bin/env bash\necho update\n',
    'update-from-upstream.conf': 'upstream_remote = upstream\n',
    'CHANGELOG.md': '# Changelog\n',
    LICENSE: 'MIT License\n',
    'package-lock.json': '{}\n',
    'static/img/favicon.ico': Buffer.from([0, 1, 2, 3, 255, 254]),
    '.github/FUNDING.yml': 'buy_me_a_coffee: someone\n',
    '.github/ISSUE_TEMPLATE/bug-report.yml': 'name: Bug\n',
    '.github/workflows/test.yml': 'name: Tests\n',
    '.github/workflows/deploy.yml': 'name: Deploy\n# the 1.x workflow, whole\n',
    '.github/workflows/course-checks.yml': 'name: Course checks\n# whole\n',
    '.vscode/settings.json': '{}\n',
    '.editorconfig': starter('.editorconfig'),
    '.prettierignore': 'build/\nexport-styles/sample.md\n',
    '.prettierrc.json': starter('.prettierrc.json'),
    'CLAUDE.md': '@AGENTS.md\n',
    'AGENTS.md': '# AGENTS.md\n\nThe tooling guide of 1.x.\n',
    'README.md': '# Coursewright\n\nThe tooling README.\n',
    [`.agents/skills/${SHIPPED_SKILL}/SKILL.md`]: '# commit, as 1.x had it\n',
    [`.agents/skills/${RETIRED_SKILL}/SKILL.md`]: '# upstream-update\n',
    [`.agents/skills/${RETIRED_EDITED_SKILL}/SKILL.md`]: '# old helper\n',
    'course.config.yml': 'title: A Course\nlanguage: en\n',
    'context/course-context.md': '# Context\n',
    'course/01-intro/_category_.json': '{ "label": "Intro" }\n',
    'course/01-intro/01-welcome.md': '---\ntitle: Welcome\n---\n\nHello.\n',
    'evaluations/.gitkeep': '',
    'sources/.gitkeep': '',
  };
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/**
 * Write the release into `dir` and return its record, in the shape of
 * `lib/migrate/legacy-1.10.0.json`.
 */
function legacyCourse(dir) {
  const files = legacyFiles();
  for (const [key, content] of Object.entries(files)) {
    write(path.join(dir, ...key.split('/')), content);
  }
  let links = {};
  try {
    fs.mkdirSync(path.join(dir, '.claude'), { recursive: true });
    fs.symlinkSync(
      '../.agents/skills',
      path.join(dir, '.claude', 'skills'),
      'dir',
    );
    links = { '.claude/skills': '../.agents/skills' };
  } catch {
    // Windows without Developer Mode: no link, as on such a checkout.
  }
  return {
    version: '1.10.0',
    files: Object.fromEntries(
      Object.entries(files).map(([key, content]) => [
        key,
        hashContent(content),
      ]),
    ),
    links,
    history: {
      'AGENTS.md': [hashContent('# AGENTS.md\n\nAn older tooling guide.\n')],
      'README.md': [hashContent(files['README.md'])],
      'CLAUDE.md': [hashContent(files['CLAUDE.md'])],
      '.github/FUNDING.yml': [hashContent(files['.github/FUNDING.yml'])],
    },
    packageJson: LEGACY_PACKAGE,
    gitignore: LEGACY_GITIGNORE,
  };
}

/** What an author did in the course, the changes the tests look for. */
function authorChanges(dir) {
  const at = (key) => path.join(dir, ...key.split('/'));
  write(at('course/02-own/01-mine.md'), '---\ntitle: Mine\n---\n\nMine.\n');
  write(
    at('src/components/Box.js'),
    "import clsx from 'clsx';\nexport default clsx;\n",
  );
  write(
    at('.github/workflows/mine.yml'),
    'name: Mine\nrun: node cli/index.js check\n',
  );
  write(at('.agents/skills/my-skill/SKILL.md'), '# mine\n');
  write(
    at(`.agents/skills/${RETIRED_EDITED_SKILL}/SKILL.md`),
    '# old helper, edited\n',
  );
  write(
    at('cli/index.js'),
    "// the 1.x CLI\nrequire('../lib/x');\n// my command\n",
  );
  write(at('static/img/favicon.ico'), Buffer.from([9, 9, 9, 0]));
  write(at('.prettierrc.json'), '{ "proseWrap": "never" }\n');
  write(at('.env'), 'CANVAS_API_TOKEN=not-a-real-token\n');
  write(at('.canvas-sync.json'), '{ "schema_version": 9 }\n');
  fs.appendFileSync(at('.gitignore'), '# mine\nmy-notes/\n');
  const pkg = JSON.parse(fs.readFileSync(at('package.json'), 'utf8'));
  pkg.scripts.slides = 'node tools/slides.js';
  pkg.scripts.check = 'node cli/index.js check && echo done';
  pkg.dependencies['left-pad'] = '^1.3.0';
  fs.writeFileSync(at('package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
}

function gitRun(dir, args) {
  const result = spawnSync('git', args, {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
  }
  return result.stdout;
}

/** Put `dir` under git, everything committed, `.env` ignored. */
function commitAll(dir) {
  gitInit(dir);
  gitRun(dir, ['config', 'core.autocrlf', 'false']);
  gitRun(dir, ['add', '-A']);
  gitRun(dir, ['commit', '-q', '-m', 'Course']);
}

/**
 * Every entry under `dir` but `.git/`, with a hash of each file's bytes, as
 * they are and not as `hashContent` normalises them, and the target of each
 * link: two equal snapshots are two equal trees, line endings included.
 */
function snapshot(dir) {
  const out = {};
  const walk = (folder, prefix) => {
    for (const dirent of fs.readdirSync(folder, { withFileTypes: true })) {
      if (!prefix && dirent.name === '.git') continue;
      const key = prefix ? `${prefix}/${dirent.name}` : dirent.name;
      const full = path.join(folder, dirent.name);
      if (dirent.isSymbolicLink()) out[key] = `-> ${fs.readlinkSync(full)}`;
      else if (dirent.isDirectory()) walk(full, key);
      else {
        out[key] = crypto
          .createHash('sha256')
          .update(fs.readFileSync(full))
          .digest('hex');
      }
    }
  };
  walk(dir, '');
  return out;
}

module.exports = {
  LEGACY_PACKAGE,
  RETIRED_EDITED_SKILL,
  RETIRED_SKILL,
  SHIPPED_SKILL,
  authorChanges,
  commitAll,
  gitRun,
  legacyCourse,
  snapshot,
};
