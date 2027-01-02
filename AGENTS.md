# AGENTS.md

Guidance for AI coding agents working in this repository.

Coursewright is a course development system: course materials are written as
markdown, served as a website by Docusaurus, exported to PDF and Word, and
synced with Canvas LMS through its REST API. All tooling is JavaScript on
Node.js 24 or later, CommonJS throughout.

The repository root is the tooling, the npm package `coursewright`. The course
project it builds its demo site from, and that a course starts from, is
`starter/`: the root holds no `course.config.yml`, so no command finds a project
there. [Commands](#commands) says how to run one against `starter/`.

## Which Guide Governs What You Write

- **`starter/course/` and `starter/evaluations/`: read
  [`starter/context/writing-style.md`](starter/context/writing-style.md) first,
  every session.** It defines the language, tone, structure, headings, callouts,
  punctuation and AI-tell patterns for student-facing content. Apply it from the
  first draft; never write course prose, assignment instructions or exam text
  without having read it. If the user asks you to change how you write, offer to
  run `/writing-style-update` so the preference lands there as a durable rule.
- **Lesson design and module generation: read
  [`starter/context/course-context.md`](starter/context/course-context.md)
  first.** It describes the course itself (learning goals, assessment, pedagogy,
  lesson-plan and module conventions, code and download rules, glossary, scope
  boundaries) and drives `/lesson-design`, `/lesson-summarize` and
  `/lesson-module-build`. A section still marked `TODO` means: get the fact from
  the repo or the user, and offer to save it back. `/course-context-init` fills
  the whole document. When the user settles a course-design decision in
  conversation (a learning-goal notation, an assessment rule, a scope boundary,
  a module convention), offer to run `/course-context-update` so it lands there
  as a durable fact.
- `starter/sources/` (lesson plans, notes, drafts) takes the colleague-facing
  register of the same style guide.
- `docs/`, `README.md` and this file belong to the tooling project, not to the
  course: colleague-facing register, UK spelling, Chicago title case for every
  heading.
  [`docs/contributing.md#documentation-style`](docs/contributing.md#documentation-style)
  is the rule.

## Before Handing Work Back

- `npm run format` (Prettier) and `npm run lint` (ESLint, defects only).
  Prettier owns code formatting and markdown wrapping alike; never hand-format
  code or hand-wrap prose. CI runs `lint` and `format:check`.
- `npm test` and `npm run build`, which builds `starter/` into `build/` at the
  root, where the deploy workflow takes it from. CI runs both, plus the
  extension-host smoke test (`npm run test:vscode`) and the export smoke test
  (`npm run test:export`), which needs pandoc, Typst and poppler; run it after
  touching `lib/export/` or `export-styles/`.
- `npm run test:pack` after touching `package.json` (its `files`, `exports`,
  `bin` or dependencies), `cli/project-root.js`, anything that resolves a path
  into the package, or `starter/`. It packs the repository, makes a course with
  the packed `npx coursewright new` and drives the CLI and the course's scripts
  through the installed binaries, so it needs the network and between five and
  twenty minutes, by how busy the machine is: it installs everything twice, once
  for the packed command and once in the course. CI runs it on Ubuntu and
  Windows. [`docs/tests.md`](docs/tests.md#the-pack-test) says what it covers.
- **`test/repository/` holds the checks on this repository's own files**: the
  docs, the skills, the workflows, the templates and the starter's guides, the
  files a course author replaces. They are part of `npm test` like every other
  test, because a course has no `test/` folder and runs none of them. See
  [`docs/tests.md`](docs/tests.md#checks-on-this-repositorys-own-files).
- Two checks pin prose in `docs/`, and neither is obvious from the files.
  `test/repository/docs-labels.test.js` reads every tracked markdown file and
  requires each run of text starting with "Coursewright:" to match the palette
  label (category and title) of a command the VS Code extension manifest
  declares, character for character, and every declared title to appear in some
  markdown file. `test/cli/canvas/sync-state-guard-docs.test.js` parses
  backticked `npx coursewright …` names out of named passages in
  `docs/troubleshooting.md`, `docs/new-academic-year.md` and
  `docs/advanced-commands.md`; keep those names in backticks.
- A sentence that is true only until a release, such as a command that installs
  the newest prerelease, stays as it is until the release commit, where
  `npm test` names it. `scripts/release-wording.js` holds the rules for such
  wording; a new kind of it gets a rule there.
- `npm run lint:links` after any markdown change
  ([lychee](https://lychee.cli.rs/), `brew install lychee`). It resolves every
  relative link and heading anchor in `README.md`, `AGENTS.md`, `CHANGELOG.md`,
  `docs/`, `starter/course/`, `starter/context/`, the skills and the extension's
  two markdown files in `vscode/`. Nothing else does: `onBrokenLinks: 'throw'`
  covers only what Docusaurus builds, and its docs plugin is scoped to
  `course/`, so a stale `user-guide.md#canvas-sync` fails no build. It is not in
  CI, so it is on you. `templates/` is deliberately left out, and `lychee.toml`
  says why; a link into `starter/node_modules/coursewright/` is checked against
  the repository root, which is what that folder holds in a course. The context
  templates are checked by `test/repository/template-links.test.js` instead.
- `npm run course -- validate` after touching `starter/course/`.
- A change in behaviour gets an entry under `## Unreleased` in `CHANGELOG.md`,
  **in the same commit as the change itself**. The changelog is written as the
  work lands, never reconstructed from the log at release time. Its shape is
  read by `/project-update` in every course: a breaking change goes under
  `### Breaking Changes` and nowhere else, as
  [`docs/contributing.md`](docs/contributing.md#the-changelog) describes.

## Branches

Work goes on `develop`, directly or on a branch off it. `main` holds released
states only. It is the branch `.github/workflows/site.yml` publishes to
[coursewright.md](https://coursewright.md/), so a commit on `main` is one every
visitor sees, and the branch a stable release is tagged on: the version tag that
`release.yml` turns into a GitHub release, an npm package under `latest` and the
published starter. A prerelease (`v2.0.0-beta.1`) is tagged on `develop`; it
does not publish the site, and its starter goes to the branch `next` of the
starter repository. The moving `v2` tag every course's workflow callers run this
repository's reusable workflows at is moved by hand after a release, when the
workflow's notice says to.

So never commit to `main` outside a release, and never merge `develop` into it
except as the release itself. That overrides any general "commit on main"
default. [`docs/contributing.md`](docs/contributing.md#releasing) has the
procedure.

## Commands

`npx coursewright --help` lists every command; `npx coursewright <cmd> --help`
its flags. [`docs/cli-reference.md`](docs/cli-reference.md) has the same in
prose.

In this repository, run a command that needs a project as
`npm run course -- <cmd>` from the root (`npm run course -- validate`), which
starts this checkout's CLI in `starter/`. `npm start`, `npm run build`,
`npm run serve`, `npm run clear`, `npm run check` and the other project scripts
in the root `package.json` do the same. A bare `npx coursewright <cmd>` at the
root refuses, because the root is no project; `npx coursewright --help`,
`--version` and `paths` work there. Never run `npx coursewright` inside
`starter/`: its own `package.json` makes it a project whose `coursewright`
dependency is not installed there, so npx would offer to download the published
package from the registry and run that release against the starter instead of
this checkout. Never write `npx course` anywhere: before `npm install`, or
outside a project, npx asks the registry for an unrelated npm package named
`course` and would run the command that package has. It has none today, so npx
stops with "could not determine executable to run" and fetches only the
package's description; its owner can change that with any release.

`npx coursewright sync` is the primary command: two-way, newest wins. `push`,
`pull` and `status` are the same engine with one policy pinned: push writes only
to Canvas and makes the local copy win, pull writes only to `course/` and makes
Canvas win, status writes to neither and previews what a sync would do. A run
without a prune flag deletes no item on either side; the one exception is the
Canvas file a renamed binary orphaned, deleted because nothing else would ever
clear it out. [`docs/user-guide.md`](docs/user-guide.md) walks through the four;
[`docs/advanced-commands.md`](docs/advanced-commands.md) covers the two
destructive ones, `reset-sync-state` and `reset-canvas`.

Item commands auto-detect the current module when run from inside a module
folder.

`npx coursewright publish <path…>` and `unpublish <path…>` (`cli/publish.js`)
set the publish key of an item, a file without a wrapper, a subsection or a
module, and with `--all` of everything in a folder or in the course. They edit
files under `course/` and neither call Canvas nor write the sync state; the next
sync carries the change.

`npx coursewright preview` and `npx coursewright build` wrap the Docusaurus
binary the package resolves, with the project as site dir and every extra
argument passed through; `npm start` and `npm run build` call them
(`cli/site.js`). `build` searches what it built and stops when it gives away a
hidden page or a folder of the machine; its one flag, `--allow-leaks`, makes
that a warning, and `check` warns while a script in the course's `package.json`
has it. Docusaurus gets the shell's environment without what the CLI loaded from
`.env` (`cli/project-env.js`): never hand it the Canvas credentials. A project
without its own `docusaurus.config.js` gets `lib/site/docusaurus.config.js`.
`npx coursewright paths` prints the package's own asset folders.

`npx coursewright skills install` (alias `update`) copies the skills the package
ships into the project's `.agents/skills/` and keeps them current;
`skills status` previews it. A file the author edited is kept and one the author
deleted stays out, which is how a shipped skill is opted out of. A skill the
project already holds under a shipped skill's name, never recorded as installed
and with a file that differs from the shipped one, is a taken name and is left
alone whole. `--force` overrides all three, which makes it the one case in which
a skill of the author's own is overwritten, and only one that carries a shipped
skill's name. In a project of Coursewright's own, `starter/` here or the package
root through `CW_PROJECT_ROOT` (`isPackageOwnProject` in `cli/project-root.js`),
all three say so and change nothing: `starter/` holds no copy of the skills in
this repository.

`npx coursewright upgrade` brings the rest of what the engine keeps in a project
up to date after a version bump, then runs the skills install: the workflow
callers in `.github/workflows/` (whole files), the block between the markers in
`.gitignore` and `AGENTS.md`, recorded in a committed
`.coursewright-managed.json` (`lib/project/upgrade-record.js`): per part the
version it came from, the hash written and the hash the last release shipped, so
a kept part is reported loudly only when the release changed it. `--diff <part>`
and `--take <part>` work on one part. The source is the starter's own files,
which the package ships through the `starter/…` entries in `files`, so
`starter/` is what every course gets: change a workflow caller, the `.gitignore`
block or the managed section of `starter/AGENTS.md` and every course's next
upgrade carries it. The five scripts in `starter/package.json` (`start`,
`build`, `serve`, `check`, `format`) are not managed: a course gets them once,
and a change to them reaches new courses only. The shared workflows run a
course's `npm run build` and `npm run check`, so a course can hang a `prebuild`
on them, and fail naming the script when one is missing.
`npx coursewright hooks install` copies `scripts/pre-push` into the project's
git folder. Keep the markers in those two files intact; a release whose starter
lacks one, either file or every workflow caller refuses to upgrade, because read
as no longer shipped they would be removed from every course. npm renames a
packed `.gitignore` to `.npmignore` on install, which `cli/upgrade.js` allows
for. In `starter/` here it is a no-op that says so. `npx coursewright check`
warns, and never fails, when any of it lags the installed engine. The hooks in
`cli/index.js`, and the before-command hooks a built-in module adds through
`cli/command-hooks.js`, classify a command by `commandKey`
(`cli/command-name.js`), the whole path below the program, so a nested command
is keyed `skills status` in the lock and guard tables and never borrows the
policy of the `status` it shares a word with. They run in this order: logging,
the custom-command warnings, the refusal outside a project, the before-command
hooks (Canvas's refusal of a command it hides in a course that does not use it,
then its sync-state guard), the project lock.

`npx coursewright new <folder>` (`cli/new.js`) makes a course from the starter
in the package, in a folder that is new or empty, where what a system drops into
a folder (`.DS_Store`) and the `.git` of a repository without files do not
count: the files, the skills and both records, a git repository on `main`
without a commit unless the folder is in one already, `npm install` unless
`--no-install`, and on a terminal the offer to run `setup` with the engine it
just installed. Every refusal comes before the first write; a step that fails
later leaves what was made and names what finishes it. What a course gets is
`lib/project/starter.js`, which `scripts/publish-starter.js` calls as well, so
the template repository and `new` give the same course, and the release job runs
that script before any `npm ci`: keep that module and `lib/project/npm.js` to
Node built-ins. A file added to `starter/` outside `course/`, `context/` and
`.github/`, which `files` in the root `package.json` names as folders, also goes
on that list, where the starter's entries name what `new` copies;
`test/release-hygiene.test.js` fails naming one that is missing. In the tables
it is in `RUNS_WITHOUT_PROJECT`, `NEVER_OPENS` and `NO_LOCK`. `CW_NEW_ENGINE`
names a tarball to install the engine from, for the pack test and a checkout.

`npx coursewright migrate` (`cli/migrate.js`) turns a course made from the 1.x
template, a full copy of the tooling, into a thin project; dry run by default,
`--apply` to write, in a clean git tree only, and never a commit, a push, a git
ref, Canvas or `.env`. Like `new` it is for a folder that is not a project yet,
so `cli/index.js` reads the invoked command from `argv` before it loads anything
of a project and, for these two, loads neither `.env` nor the custom commands;
it is in `RUNS_WITHOUT_PROJECT`, `NEVER_OPENS` in the guard table and
`LOCKS_WITH_APPLY` in the lock table, because a 1.x sync holds the same lock
file while it runs the `cli/` and `lib/` being removed. It knows a 1.x course by
`cli/index.js`, `update-from-upstream.sh` and no `coursewright` dependency, and
requires 1.10.0. An interrupted `--apply` leaves a note in the git folder, which
lets the next run go on in the dirty tree only while every uncommitted change is
the migration's own (`foreignChanges`), and carries the list of what to port by
hand. What 1.10.0 shipped is `lib/migrate/legacy-1.10.0.json`, generated from
the tag by `scripts/legacy-manifest.js` and never edited by hand, and read when
`migrate` asks for it (`legacyManifest`), never when the module loads, so no
other command depends on it; `test/migrate/legacy-manifest.test.js` regenerates
it when the tag is in the clone. The class of each path (removed, kept, given,
managed, a skill) is `lib/migrate/legacy.js`; `managed-files.js` and
`managed-parts.js` know nothing of migration, and the records are written by
`skills install --force` and `upgrade`'s own code at the end. Tests build a
synthetic 1.x course (`test/helpers/legacy-course.js`) and never need the tag,
which a clone made with `--no-tags` lacks; `npm run test:pack` migrates the real
`v1.10.0` tree when the tag is there. CI fetches the 1.x tags, and there a
missing `v1.10.0` fails both the regeneration test and the pack test's
migration. [`docs/migrating-to-2.md`](docs/migrating-to-2.md) is the guide. It
and every other page that gives `new` or `migrate` write the command for the 2.0
beta, `npx coursewright@beta migrate`, and all change at 2.0.0:
`node scripts/release-wording.js 2.0.0` lists what is left, and `npm test` fails
on it from that version on.

A course adds commands of its own through `commands:` in `course.config.yml`:
project-relative CommonJS files exporting `register(program, api)`, loaded by
`cli/custom-commands.js` after the built-ins. A file that cannot be used
(missing, outside the project, no `register`, a throw, a name clash) is skipped
with a warning and never fails the run; typing a command nothing registered is
refused with the cause. `api` is the documented surface
(`docs/customisation.md#custom-commands`); keep it small. A custom command skips
the sync-state guard and takes the project lock only through
`api.useProjectLock`.

**Read [`docs/limitations.md`](docs/limitations.md) before answering what the
tool does or does not do.** In short: a page, an assignment, a discussion and a
file sync as content, a quiz and an external tool only as a reference to a
Canvas object; quiz questions never cross in either direction; an LTI install
cannot be rebuilt from this repository, because Canvas withholds
`shared_secret`; a push reconciles the item list of every module it manages
rather than rebuilding it; a module takes one level of subfolders, and a deeper
one is dropped with a warning naming it; push and pull are not a merge. Never
suggest a destructive command without pointing at
[`docs/backups.md`](docs/backups.md).

## Architecture

[`docs/architecture.md`](docs/architecture.md) describes the reconcile engine
the four sync commands share, the state schema, resilience, content types,
alerts, link resolution and embedded files.
[`docs/frontmatter.md`](docs/frontmatter.md) documents every frontmatter field.

**The Canvas seam.** `lib/canvas/`, `lib/sync/` and `cli/canvas/` are the Canvas
zone; Canvas may require the core, and the core (the rest of `cli/`, `lib/`,
`src/` and `scripts/`) may not require the zone. `npm run lint` fails a core
file that does, except `cli/builtin-modules.js`, the composition root. What
Canvas needs from the core it adds to internal registries by `require`; the
public `api` of custom commands gains nothing for it. Reading
`.canvas-sync.json` is core (`lib/project/sync-file.js`), writing it is Canvas
(`lib/sync/state.js`). [The Canvas Seam](docs/architecture.md#the-canvas-seam)
is the reference.

### Key Directories

- `starter/`: the course project, laid out like any course's and the author's
  throughout: the three folders below, `context/`, `course.config.yml` and
  `.env.example`. The `.env` and `.canvas-sync.json` of a live sync of it land
  there too, never at the root.
- `starter/course/`: the course itself, one folder per module, numbered 00-99,
  and the only tree the website, the exports and the Canvas sync read.
  Subfolders become Canvas text headers; a `_files/` subfolder holds a module's
  embedded assets. A page's frontmatter `title` is its heading in every output,
  so no body opens with a level-1 heading and every section starts at `##`;
  `npx coursewright validate` warns about one. The built-in tutorial module
  `01-getting-started/` is published live at https://coursewright.md/ from this
  repository and doubles as the demo and the Canvas-sync acceptance test
  ([`docs/contributing.md`](docs/contributing.md#documentation-style)): keep one
  live example in it of every content type a fresh course can create, and name
  the Course Manager action first and the terminal command second, as the user
  guide does.
- `starter/evaluations/`: exam and test material, by academic year (convention:
  `2526/`). Not served by Docusaurus.
- `starter/sources/`: reference material, lesson plans, notes. Not served by
  Docusaurus or synced to Canvas.
- `export-styles/`: shipped PDF/DOCX styles, one folder per style, plus the
  shared pandoc pipeline files (`filter.lua`, `defaults.yml`, `sample.md`).
- `src/css/themes/`: shipped colour themes, one CSS file each.
- `schemas/course.config.schema.json`: what `course.config.yml` may hold, the
  one description of it. `lib/config/config-schema.js` reads it for the CLI and
  the starter's first line points an editor at it, so a new setting goes there
  first; its path is one courses write down, so it does not move.
- `src/plugins/`: the remark plugins the preview needs (alerts, link and file
  cards, `.html` links, links and images written as HTML, images behind a
  reference), and the three that guard a build: `remark-course-boundary.js`
  fails it on a link or an image that leaves `course/`,
  `remark-malformed-address.js` on an address with a `%` that does not decode,
  and `remark-unpublished-links.js` unlinks an unpublished page, which the
  `markdown.parseFrontMatter` hook in `lib/site/create-config.js` turns into a
  draft. What is unpublished is `lib/project/visibility.js`, which the exports
  ask as well.
- `lib/site/create-config.js`: the Docusaurus configuration as a factory,
  `createConfig(projectDir)`, which serves `course/` as docs at the site root
  with an autogenerated sidebar. `lib/site/docusaurus.config.js` calls it for a
  project without a config of its own, `starter/` included. Package files
  (plugins, `custom.css`, a built-in theme, `static/`) are passed by absolute
  path, because the site dir is the project. Its preset, `lib/site/preset.js`,
  is Docusaurus's classic one with what names a hidden page or a folder of the
  machine kept out of the site's JavaScript: anything else Docusaurus writes
  there (`themeConfig`, `customFields`) is public. The build keeps a compiled
  page in its cache while the page's file and the options of the docs plugin are
  what they were, so what a plugin reads besides those has a key in
  `lib/site/page-inputs.js`. `npx coursewright build` searches every site it
  built for what the course hides and for folders of the machine
  (`lib/site/output-search.js`), and exits 1 on a find, whatever configuration
  built it.
- `lib/canvas/`: the Canvas REST client (`client.js`: pagination, rate limiting,
  retry), what a failed request means to the author (`problems.js`, the one
  place those sentences are written; `cli/canvas/explain.js` puts them at the
  end of every Canvas command) and one module per resource: `modules`, `pages`,
  `assignments`, `discussions` and `files` with full CRUD, `courses`, `quizzes`
  and `external-tools` read-only by design, `icons` for the alert icons a theme
  uploads.
- `lib/convert/`: markdown to Canvas HTML and back, link resolution, and
  `course-scanner.js`, which reads the `course/` tree for every command, plus
  the local half of a rename: `relink-files.js` respells the links across the
  course and `carry-assets.js` moves an item's binaries with it. Every
  frontmatter write goes through `serializeFrontmatter` in `frontmatter.js`,
  never `matter.stringify` directly: gray-matter bundles a js-yaml 3 whose
  dumper escapes an emoji into `\U0001F4D8`, so that function swaps the
  top-level js-yaml in for the dump and keeps gray-matter's parser. A command
  that changes a page the author wrote keeps its block, comments included,
  through `setFrontmatterKey`, `withTitle` and `replaceBody` there. Every read
  goes through `parseFrontmatter` there, which refuses a block that names a
  language (`---js`), since gray-matter would run one; the module also removes
  every engine but YAML from gray-matter and is the only one that may require it
  (`test/source-hygiene.test.js`).
- `lib/sync/`: the reconcile engine. Every sync decision lives here; the four
  commands only choose a policy for it. `gather.js` reads the three inputs (the
  `course/` tree, the Canvas course, and one `git status` per run);
  `fingerprint.js` hashes each side, so a change is detected by content rather
  than by mtime; `plan.js` is the whole decision as one pure function of base,
  local, canvas and policy, returning ranked actions plus every section of the
  report; `apply.js` executes them; `canvas-write.js` and `local-write.js` hold
  the per-type writes for each side; `rename-detect.js` pairs a vanished path
  with a new one; `state.js` loads, saves and validates `.canvas-sync.json`. The
  planner never prompts and never touches the network: an `ask` policy parks the
  question and the command re-plans with the answer.
- `lib/project/managed-files.js`: files the engine ships into a project and
  keeps current there. `planManagedFiles` is a pure function of the shipped
  hashes, the project's and a committed manifest's; a file the engine never
  shipped or recorded is the author's and never reaches it, and a recorded file
  the project no longer has was removed on purpose and is not written again.
  Given a `groupOf`, a group the project holds without a record of it, with a
  file that differs from the shipped one, is `taken` and left alone whole. It
  knows nothing of skills, which are its first user (`cli/skills.js`), so keep
  it that way. Hashes are text-normalised for text and raw for a binary.
  `lib/project/managed-parts.js` does the same for parts of files the author
  also writes, a block between `coursewright:begin` and `coursewright:end`
  marker lines, through the same `decideFile`; it knows nothing of which files
  those are either (`cli/upgrade.js` names them). Beside them, the helpers the
  sync shares with the rest of the CLI: `lock.js` (the project lock), `hash.js`
  (the text and binary hashes every record keeps), `category-file.js` (the one
  reader and writer of the publish keys in a `_category_.json`) and
  `unpublished-files.js` (carries its list of unpublished files through a
  rename); `lib/paths/posix.js` holds `toPosixPath`.
- `cli/`: the `commander` entry point (`index.js`, with global `--verbose` and
  `--quiet`) and one file per core command. The first thing `index.js` does is
  ask `node-version.js` whether this Node.js is older than `engines` in
  `package.json` asks, and stop with a sentence that says so; Node.js parses a
  whole file before it runs a line of it, so those two files keep to ECMAScript
  2017 (no `?.`, no `??`, no object spread), which
  `test/cli/node-version.test.js` holds them to. `builtin-modules.js` lists the
  built-in modules, which `index.js` registers with `register(program, api)`
  after the core commands and before the custom ones; it is the one core file
  that names one. The item and module commands never write the sync state: each
  ends in `applyRenames` (`course-changes.js`), which hands its batches to the
  course-change listeners and then relinks the course, and the sync state's
  listener is `cli/canvas/sync-renames.js`, one load and one save per command.
- `cli/canvas/`: the Canvas module. `index.js` registers its seven commands
  (`init`, `sync`, `push`, `pull`, `status`, `reset-sync-state`, `reset-canvas`)
  under a `Canvas:` help heading, hands their rows to the lock table
  (`registerLockPolicies` in `cli/project-lock.js`), adds the sync-state guard
  as a before-command hook (`cli/command-hooks.js`), attaches the course-change
  listener and adds the wizard's Canvas step (`addSetupStep` in `cli/setup.js`).
  `run.js` is the one runner the four sync commands share: it resolves the
  theme, gathers, plans, asks the questions the planner parked, applies and
  prints the report. `sync.js`, `push.js`, `pull.js` and `status.js` each
  describe one command to it (its policy, its words, a question of its own) and
  decide nothing else, so a rule all four must keep goes in `run.js`. The
  guard's table (`sync-state-guard.js`) stays whole here, the core's command
  names included. In a course that does not use Canvas
  (`lib/project/canvas-in-use.js`: no `.canvas-sync.json` and no Canvas variable
  after `.env` is loaded), the six commands other than `init` are registered
  hidden and refuse when typed, and `--help` ends with a line naming
  `npx coursewright init`.
- `vscode/`: the VS Code extension, a product of its own that drives the CLI and
  nothing else; see [VS Code Extension](#vs-code-extension).

### Package Root and Project Root

`cli/project-root.js` exports two folders. `PACKAGE_ROOT` is where
Coursewright's own files are (the folder above `cli/`); `PROJECT_ROOT` is the
course project, the nearest folder above the working directory that holds
`course.config.yml`, and nothing else: the package folder is never a project,
not even one holding a course. Anything the package ships (themes, export
styles, templates, icons, the CLI entry itself) resolves from `PACKAGE_ROOT` or
`__dirname`; anything the author owns resolves from `PROJECT_ROOT`. A bare theme
or export-style name is a built-in in the package, a path is in the project.
Loading the module never throws: outside a project a `preAction` hook in
`cli/index.js` refuses every command but `paths`, `migrate` and `new`.
`npx coursewright paths` prints the package folders, so skills never guess one.

What the published package carries is the `files` whitelist in `package.json`,
so a new folder the CLI reads from `PACKAGE_ROOT` has to go on it.
`test/release-hygiene.test.js` holds that list to `npm pack --dry-run`, and
holds `dependencies` to the bare `require`s in the packed code, both ways. The
public API is `exports`: `lib/index.js`, `coursewright/docusaurus` and
`coursewright/package.json`, as "The Package's API" in `docs/customisation.md`
lists them and `test/repository/api-docs.test.js` holds them; a deep require
into the package fails.

### Sync State

- `.env`: Canvas API credentials, gitignored.
- `.canvas-sync.json`: **committed, not gitignored.** The single source of item
  identity: which Canvas object each file is, keyed by the file's path under
  `course/`, plus the ids of modules, icons and embedded files
  (`lib/sync/state.js`, its only writer and its only strict loader). No markdown
  file carries an id, so a push or a pull leaves a change here to commit
  alongside the content that caused it. What reads it without syncing (the
  export's footnotes, the preview's quiz cards) goes through the lenient reader
  in `lib/project/sync-file.js`, which answers null for a file it cannot use and
  owns the file name, the schema version, the migrations from an older schema
  (`registerMigration`, one line per migration, none yet: an added field needs
  no new version) and `normaliseBaseUrl`. A path in the file has each accented
  letter in one character; in memory it has the Unicode form `course/` lists,
  which both readers and the save see to through `lib/project/sync-paths.js`, so
  never compare a path with a key read any other way. Only
  `.canvas-sync.json.tmp-*`, the half-written temp file an interrupted save
  leaves behind, is ignored.
- `.canvas-sync.lock`: gitignored. The project lock a writing command holds
  while it runs (`lib/project/lock.js`, with the list of commands that take it
  in `cli/project-lock.js`), so two runs cannot each save a sync state that
  drops the other's ids. A lock whose process is gone is taken over.

### Course Configuration

`course.config.yml` holds the committed, per-course settings, loaded by
`lib/config/course-config.js`. [`docs/customisation.md`](docs/customisation.md)
describes them for the author; the rules that matter to code are these.

- `title` names the course: the preview site and its navbar
  (`lib/site/create-config.js`), and the document title and filename of a
  whole-course export (`cli/export.js`). It is the machine-readable answer to
  "what is this course called"; unset, it falls back to the language's
  `export.course_title` label, because Docusaurus requires one. `tagline` is an
  optional one-line descriptor: the Docusaurus tagline and the cover subtitle of
  those exports.
- `language` is the machine-readable answer to "what language is this course
  in". It drives every generated student-facing label (alert titles, link and
  file cards, export labels, glossary) and the Docusaurus locale. The built-in
  `en` and `nl` label sets live in `lib/config/labels.js`; `labels:` overrides
  single entries.
- Course markdown is GitHub Flavored Markdown in all three outputs. The site
  reads a `.md` page as CommonMark with GFM and only an `.mdx` file as MDX
  (`markdown.format: 'detect'`); `markdown.mdx: true` is the opt-in that reads
  every `.md` page as MDX again, and the one setting under which a pull escapes
  the braces it writes (`escapeBraces` in `lib/convert/html-to-markdown.js`). An
  `.mdx` file is a page of the website and nothing else: the scanner skips it,
  so it is no item to a sync, an export or an item command, and `validate` warns
  about each one. What reads pages rather than items (`validate`, `check-links`,
  `search`, a relink) reads it too, through `findSitePages` in
  `lib/convert/course-scanner.js`. Never rename a page to `.mdx` when it has to
  reach Canvas or an export.
- `theme` selects a CSS file of `--cw-*` design tokens from `src/css/themes/`
  (or a path) and is the **single source of truth for colour**.
  `lib/config/theme.js` parses it; the preview site, the Canvas HTML
  (`lib/convert/markdown-to-html.js`), the alert icons (`lib/canvas/icons.js`,
  `src/plugins/remark-gfm-alerts.js`) and the PDF export all read it. Never
  hardcode a colour in those files. DOCX is the exception: its colours live in
  the style's `reference.docx`.
- `export.style` selects a folder from `export-styles/` (or a path) that owns
  PDF/DOCX typography, margins, cover and bundled fonts.
  `lib/export/style-resolver.js` resolves it, and also honours per-file
  overrides in `sources/export-style/` and a `--style` flag.

### Naming Conventions

Filenames and folder names are lowercase, hyphenated and prefixed with a
two-digit number (00-99) for ordering; the prefix is stripped when deriving
Canvas item titles and Docusaurus sidebar labels. A name prefixed with `_` or
`.` is internal: `isInternal` in `lib/convert/course-scanner.js` skips it, so
`_files/`, `_category_.json` and `.DS_Store` are never Canvas items. What else
is no item (a symbolic link, an `.mdx` page, a folder in a subsection) is
`whyNoItem` there, the one place that decides it: a command that lists a folder
of `course/` itself asks it, and never renumbers past a name such an entry keeps
(`refuseKeptNames` in `cli/renumber.js`). `isCourseEntry` in `vscode/helpers.js`
is the extension's copy, held to it by a test. Hidden from the scanner is not
hidden from sync, though: a local write puts the Canvas module name into
`_category_.json` (`writeCategoryFile`) and downloads embedded binaries into
`_files/` (`downloadReferencedFiles`), both in `lib/sync/local-write.js`.
`_category_.json` is also what Docusaurus reads for a sidebar label and
position.

## VS Code Extension

`vscode/` is the extension that exposes the CLI in the command palette and in a
Course Manager view. Users install it from the `.vsix` the site serves, and
nowhere else: it is on no marketplace, so never tell a user to search for it in
the Extensions view. In this repository `npm run vscode:install` packages and
installs the working copy. [`docs/vscode.md`](docs/vscode.md) is the reference.
Two placement rules are deliberate, so keep them:

- **The view holds no destructive command.** `reset-canvas`, `reset-sync-state`
  and `build-glossary` exist in the palette only, with no entry in the view, its
  title bar or its menus, so no stray click in the tree can start one. The two
  resets run in a terminal, where the CLI's own confirmation prompts still gate
  them.
- Twelve commands go the other way, hidden from the palette with a
  `when: "false"` entry under `menus.commandPalette`, because each acts on the
  tree row it was invoked from and does nothing without one.

The Canvas commands are also hidden, never unregistered, in a course that does
not use Canvas: the `coursewright.canvasInUse` context key gates the sync
commands, their dry runs, the two resets and Publish Everything in the palette,
Sync, Push, Pull and Status in the view's title menu, and the Canvas entries on
rows, and while it is false the title menu offers Init. Publish and Unpublish
are gated on a subsection row only: a page or a module that says
`published: false` is off the website in any course, and a subsection hides
nothing outside Canvas. Their two forms for a folder with everything in it are
gated on every row. What the tree marks as unpublished is `unpublishedNotes` in
`helpers.js`, and `test/vscode/publish-state.test.js` holds it to the CLI's
answer, `lib/project/visibility.js`. `registerCanvasCommands` in
`commands/canvas.js` sets it at activation and on every change to `.env` or
`.canvas-sync.json`, from `canvasInUse` in `helpers.js`, a copy of the CLI's
rule in `lib/project/canvas-in-use.js` that `test/vscode/helpers.test.js` holds
to it. **Open External Link** opens only what `isWebUrl` in `helpers.js`
accepts, a copy of `lib/convert/web-url.js` held to it the same way; `validate`,
the site, the exports and the push apply the original.

`extension.js` is activation wiring only. Every command handler but the tree
refresh lives in `commands/`; `CourseTreeProvider.js` builds the tree; the three
things the handlers share each own a file (the terminal pool in `terminal.js`,
the silent CLI runner in `runner.js`, the palette quick picks in `pickers.js`),
with the workspace checks in `workspace.js`, the settings in `settings.js` and
the vscode-free parts in `helpers.js`. `legacy-settings.js` reads the old
`courseManager.*` setting names until 2.2: upgrade code, registered by one line
in `extension.js` and required nowhere else
(`test/vscode/legacy-settings.test.js`). `legacy-publish-fallback.js` is the
same for the publish state, a copy of the engine's file of that name
(`test/project/legacy-publish-fallback.test.js`); the two go together.
`legacy-installs.js`, the offer to uninstall an extension from before it had its
present id, goes with them.

The extension's version in `vscode/package.json` is the engine's, bumped in
every release commit, and `test/release-hygiene.test.js` fails when the two
differ. A prerelease of it never goes to the Marketplace, which refuses one:
`release.yml` attaches it to the prerelease's GitHub release instead. It also
declares the engine versions a project may have installed as
`coursewright.engine` (`>=a.b.c <d.e.f`, the only form it reads); the same test
fails when the engine's version leaves that range. The range names only engine
versions that exist and were tested with the extension: widen it in the commit
that bumps the engine past it, never ahead of one.
[`docs/contributing.md`](docs/contributing.md#the-extensions-version) has the
rules.

**`helpers.js` requires Node built-ins only: never `vscode`, never an npm
package.** It holds the parts that do not touch the editor API precisely so
plain `node --test` can load them, and the packaged extension has no
`node_modules` of its own to resolve anything from. That is why it parses `.env`
by hand rather than with `dotenv`; [`docs/vscode.md`](docs/vscode.md) explains
the reasoning and [`docs/roadmap.md`](docs/roadmap.md) records why bundling
dotenv was declined.

## Skills

- Skills (packaged workflows) live in `.agents/skills/<name>/SKILL.md`, in the
  open Agent Skills format. `.claude/skills` is a committed symlink to the same
  directory, so Claude Code discovers them natively. Docs and skill instructions
  write a skill name as `/name` (`/proofread`).
- A project that depends on the engine gets them with
  `npx coursewright skills install`, which records what it wrote in
  `.agents/skills/.coursewright-skills.json`, so an update replaces only files
  the author never edited and leaves a skill of the author's own alone. The
  published starter already holds them and that record, written by
  `scripts/publish-starter.js` at the release, and `npx coursewright upgrade`
  keeps them current from there.
- `.claude-plugin/marketplace.json` makes this repository a Claude Code
  marketplace with one plugin, `coursewright`, whose source is `./.agents`, so
  the plugin's default `skills/` folder is `.agents/skills/` and nothing is
  moved or duplicated. Its entry is the whole manifest (there is no
  `plugin.json`); its `version` equals the engine's, which
  `test/release-hygiene.test.js` enforces, and `npm version` does not bump it. A
  plugin skill runs as `/coursewright:<name>` and from outside the project,
  which is why no skill may reach a file through its own location.
- A skill name is `<object>-<verb>`, object first so related skills sort
  together, with a small verb vocabulary and a few named exceptions.
  [`docs/writing-skills.md`](docs/writing-skills.md) holds the template and the
  naming rule; follow it for a new skill rather than this summary.
- "Session scratchpad" in a skill means a temporary directory outside the repo:
  Claude Code's session scratchpad, or whatever temp directory your tool
  provides. Never write temp files into the repo or `/tmp`.
