# Contributing

Contributions are welcome: a bug report, a feature suggestion, or a pull request
with a fix. Everyone taking part is expected to follow the
[code of conduct](https://github.com/lars-derichter/coursewright/blob/main/CODE_OF_CONDUCT.md).
For a technical overview of the codebase (the three layers, the sync state, the
reconcile engine the four sync commands share, and link resolution), start at
[architecture](architecture.md).

## Reporting an Issue

If something isn't working as expected, open an issue on GitHub:

1. Go to the **Issues** tab on
   [the original Coursewright project page.](https://github.com/lars-derichter/coursewright)
2. Click **New issue**.
3. Pick the form that fits (bug report, idea, or documentation problem) and fill
   it in. The forms ask for exactly what's listed below, so you don't have to
   remember it. "Open a blank issue" is still there for anything that fits none
   of them.

A good issue report includes:

- **A descriptive title**: e.g. "Push fails when module folder contains spaces"
  rather than "push broken"
- **What you expected** vs **what actually happened**
- **Steps to reproduce** the problem: what commands did you run, in what order?
- **Error messages or screenshots**: copy the full error output from the
  terminal if possible
- **Your environment**: operating system and Node.js version (`node --version`)
  if relevant

> [!TIP]
>
> Even if you're not sure whether something is a bug, feel free to open an
> issue. It might reveal a documentation gap or an edge case worth handling.

> [!WARNING]
>
> One exception: if what you found is a security vulnerability, don't open a
> public issue. Report it privately as described in the
> [security policy](https://github.com/lars-derichter/coursewright/blob/main/SECURITY.md).
> The same page explains how to handle your Canvas API token: never paste it
> into an issue or a log excerpt.

## Suggesting Improvements

For a new feature or a better workflow, open an issue the same way, but
describe:

- **What you'd like**: the feature or change you have in mind
- **Why it would help**: the use case or problem it solves
- **How you use Coursewright today**: this helps prioritise what matters most

Check the [ideas list](roadmap.md) first: your idea may already be there.

## Contributing with a Pull Request

If you'd like to contribute a fix or improvement yourself, follow these steps:

1. **Fork** the original Coursewright project. On the project page, click the
   **Fork** button in the top-right corner to create a copy under your account.

2. **Create a branch** off `develop`, not off `main`:

   ```bash
   git checkout develop
   git checkout -b fix-push-spaces
   ```

   Use a short, descriptive branch name that reflects what the change does.
   [Branches](#branches) explains why `develop` is the one to build on.

3. **Make your changes** and commit them:

   ```bash
   git add .
   git commit -m "Fix push failing when module folder contains spaces"
   ```

4. **Test your changes** (see [Tests](tests.md) for the test setup and how to
   write new tests):

   ```bash
   npm run build                 # the production build publishing runs
   npm test                      # the automated tests
   npm run lint                  # code defects
   npm run format                # apply Prettier
   npm run lint:links            # documentation links and anchors
   npm run course -- validate    # the starter course, after touching it
   ```

   The repository root is the tooling, published as the npm package
   `coursewright`, and holds no course project: the course it builds its demo
   site from is `starter/`, the folder a new course starts from. So every
   command that needs a project runs there. `npm start`, `npm run build`,
   `npm run check` and the other project scripts in the root `package.json`
   start this checkout's CLI in `starter/`, and `npm run course -- <command>`
   does the same for any `npx course` command, `npm run course -- export -m 01`
   for instance. `npm run build` writes the site to `build/` at the root, where
   the deploy workflow takes it from. A bare `npx course` at the root refuses
   any command but `--help`, `--version` and `paths`. Inside `starter/`, never
   run `npx course` at all: that folder's own `package.json` makes it a project
   whose `coursewright` dependency is not installed here, so npx would offer to
   download the unrelated `course` package from the registry.

   CI runs the first three, `npm run format:check`, the extension-host smoke
   test (`npm run test:vscode`) and the export smoke test
   (`npm run test:export`). It does not run `npm run lint:links`, which is the
   only check that covers links under `docs/`: the Docusaurus build validates
   what it builds, and its docs plugin is scoped to `starter/course/`. That one
   needs [lychee](https://lychee.cli.rs/) (`brew install lychee`, or a binary
   from its releases page); skip it if you changed no markdown.

5. **Push** your branch to your fork:

   ```bash
   git push -u origin fix-push-spaces
   ```

6. **Open a pull request**. Go to your fork on GitHub, and you'll see a banner
   offering to create a pull request. Click **Compare & pull request**. **Change
   the base branch to `develop`**: GitHub offers `main`, because that is the
   default branch, and a pull request against it will be asked to move. The
   description comes prefilled with a short template; write over the prompts and
   tick the checklist.

### What Makes a Good Pull Request

- **Keep it focused**: one fix or feature per pull request. Smaller changes are
  easier to review and merge.
- **Write a clear title and description**: explain what the change does and why.
  If there's a related issue, mention it (e.g. "Fixes #12").
- **Run the checks in step 4 first**, and make sure `npm run format` leaves
  nothing to change.

> [!TIP]
>
> If you are not sure your idea is worth a pull request, open an issue first to
> discuss it. That way you won't spend time on something that might not fit the
> project direction.

The tooling is [MIT licensed](../LICENSE); by opening a pull request you agree
your contribution is released under the same licence.

## Contributing a Skill

Skills follow a shared template, described in
[Writing your own skills](writing-skills.md). A skill that would help other
courses is welcome as a pull request; the template's course-agnostic and
language-agnostic rules apply doubly to one meant for courses other than your
own.

A change that renames or removes a skill needs nothing more than the change. The
next `npx course skills install` or `npx course upgrade` in a course deletes the
old folder when the author never edited it, and keeps and reports it when they
did. Say so in the changelog entry, so an author with an edited copy knows to
carry the edits across to the new name. A renamed docs file needs nothing at
all: the docs ship inside the package, and an install replaces them whole.

## Code Style

Prettier owns formatting and ESLint reports defects, so neither needs to come up
in review. Run `npm run format` before you commit; `npm run lint` and
`npm run format:check` both run in CI.

The Prettier config is deliberately small. The defaults already matched the
codebase, so only three options are set:

- `proseWrap: always` wraps prose at 80 characters, the rule the next section
  describes.
- `embeddedLanguageFormatting: off` keeps Prettier out of fenced code blocks,
  which in this repo are instructional content: a deliberately indented YAML
  example in [Frontmatter](frontmatter.md), or a course code sample showing a
  particular style, has to render exactly as written. It also switches off YAML
  frontmatter formatting, which is what lets the CLI splice a line into a file's
  frontmatter without reformatting it and still pass `prettier --check`. Under
  `auto`, Prettier normalises key spacing and the whitespace inside an inline
  list, and moves a value onto its own line when it shares that line with a
  comment.
- YAML keeps double quotes; everything else uses single.

`.prettierrc.json` is read at runtime as well as by `npm run format`: the CLI
formats every markdown file it writes into `course/` against the same resolved
config, which is why `prettier` is a runtime dependency rather than a
development one. Sync fingerprints files by their contents, so it needs one
canonical form of each, and changing an option above changes what a pull writes.

One write is carved out. `writeTitleIfAbsent` in `lib/sync/apply.js` splices a
`title:` line into a file that declares none, through `insertFrontmatterKey`,
and formats nothing: the rest of the file is the author's, the run had otherwise
only read it, and reformatting it would put changes they never made into their
working tree. It costs nothing against `prettier --check`, because the option
above leaves frontmatter alone.

`.editorconfig` covers the file types Prettier cannot parse: `scripts/pre-push`,
`export-styles/filter.lua`, the Typst templates.

One repo-wide reformat is recorded in `.git-blame-ignore-revs`. GitHub skips it
automatically; to skip it locally too:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

## Known Dependency Advisories

`npm audit` is not clean, and the advisories it reports have no fix this project
can take without leaving the supported Docusaurus 3 line. Each is recorded here
with what it reaches and when to look again. **Review by 8 March 2027**, or at
the next Docusaurus release if that comes first: run `npm audit`, update what
has moved, and delete every entry that no longer applies.

The audit counts every package that depends on an affected one as an entry of
its own, so the 25 entries it listed on 8 December 2026 (16 critical, 2 high, 7
moderate) come from five root packages. Every Docusaurus package in the list is
there only because it depends on `@docusaurus/core`.

| Package                            | Pulled in by                                                                            | What it reaches                                                                                                                   |
| ---------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `tinypool` 1.1.1                   | `@docusaurus/core` 3.10.2, which asks for `^1.0.2`; the fix is in 2.1.2                 | The worker pool of `npm run build`. Exploiting it takes prototype pollution in code the build already runs with your permissions. |
| `websocket-driver` 0.7.5, `uuid` 8 | `sockjs` 0.3.24, the latest, under `webpack-dev-server`                                 | The development server behind `npm start`, which listens on your own machine. The published site has no server at all.            |
| `serialize-javascript` 6.0.2       | `copy-webpack-plugin` 11 and `css-minimizer-webpack-plugin` 5, in `@docusaurus/bundler` | The build, serialising the project's own configuration. Nothing a site reader sends reaches it.                                   |
| `minimatch` 10                     | `@vscode/vsce` 4                                                                        | Packaging the VS Code extension, a development step. The fix the audit offers is a downgrade to `vsce` 3.                         |

Two rules follow. Never run `npm audit fix --force`: it fixes nothing above
without downgrading or replacing Docusaurus. And keep the `^3.10.2` ranges on
the Docusaurus packages in `package.json`: under the old `^3.7.0`, a plain
`npm audit fix` resolved these advisories by downgrading Docusaurus to 3.7.0,
which brings back older ones.

### The Release Audit

A release checks the production dependencies by itself.
`node scripts/audit-gate.js` runs `npm audit --omit=dev` and fails on a high or
critical advisory that is not recorded in `scripts/audit-allowlist.json`, or
whose review date there has passed. A recorded advisory in date is a warning.
Moderate and low advisories, and everything in the development dependencies, are
left to the full `npm audit` at each review date above.

The plain `npm audit --omit=dev --audit-level=high` cannot be the gate: the
first three rows of the table are production dependencies, through Docusaurus,
and it reports them as 16 critical and 2 high, so it would fail every release
until Docusaurus moves. The allowlist turns that into a question with an answer:
has anyone looked at this advisory, and recently enough?

The allowlist holds each gated advisory by its GHSA id, with the package and the
review date, and the table above holds what the advisory reaches. They change
together. When the gate fails:

- **A new advisory**: update the package if a fix exists. If not, find out what
  it reaches, add a row above and an entry to the allowlist with a review date,
  and release.
- **A review date passed**: do the review this section asks for, then delete the
  entry or move its date.
- **An entry no longer reported**: the run names it as stale and passes. Delete
  it, and its row above if nothing else holds it there.

`.github/workflows/release.yml` runs the script before it creates the release,
and step 3 of [Releasing](#releasing) runs it before anything is pushed. The
workflow alone would come too late: by the time the tag arrives, `main` has been
pushed and the site published from it.

The workflow audits only when it is about to create a release. A re-run that
refreshes the notes of a release that already exists skips the audit, and so
does a tag cut before the script existed. A release the audit stopped stays
unpublished on a re-run, because the workflow reads the tag's own allowlist:
record the advisory on `develop` and cut a patch release.

## Documentation Style

Everything in this project is written in English, and every heading takes its
case from the starter's writing style guide, `starter/context/writing-style.md`
(the English baseline in [`templates/`](../templates/writing-style-en.md)):
Chicago title case, with the carve-out that guide defines for the sentence-case
labels the tooling generates.

The project's own docs (`docs/`, the README, and `AGENTS.md`) add UK spelling
(customise, colour), lines wrapped at 80 characters, and the
**colleague-facing** register from the same guide: direct and dry, no
readability cap, front-load the point, no trailing summaries, and a list of AI
tells to avoid. Write for a colleague who teaches, not for a student and not for
a compiler.

`starter/course/` and `starter/evaluations/` follow the guide in full, in its
**student-facing** register: warm, direct, second person, CEFR B2, with the
page-title emoji and callouts it defines for course pages. The built-in tutorial
module is a course in its own right, the first thing a new user reads, and the
end-to-end acceptance test for Canvas sync, so it has to keep exercising every
content type a repository can create on its own: pages, an assignment, a
discussion, an external URL and file items, one of them inside a subsection. The
other two types, a quiz and an external tool, are references to Canvas objects a
fresh course does not have, so neither can ship as a working example.

Two of those file items are the course exported to PDF and to Word, committed
under `starter/course/01-getting-started/_files/`, so the module demonstrates
the export route with its own output. They go stale the moment you edit a page
in it, and nothing in CI notices, so regenerate both after any change under
`starter/course/01-getting-started/`, once Prettier has run:

```bash
npm run course -- export -f pdf -o course/01-getting-started/_files/coursewright.pdf
npm run course -- export -f docx -o course/01-getting-started/_files/coursewright.docx
```

Each document ends with an attachment card pointing at itself, because the two
file items are part of what gets exported. That is intended, and it settles
after one run: the wrappers do not change, so a second export has the same
content as the first.

The per-course guides in `starter/context/` govern course content. A course
author is free to rewrite them; the project's own docs are not theirs to
restyle, because they ship inside the package and every install replaces them.

Two sets of files are deliberate exceptions. The style baselines in `templates/`
are each written in the language and variety they prescribe, so two of the four
are in Dutch and one is in US English. And the Dutch course scaffolds
(`course-context-nl.md`, `README-course-nl.md`, `course-index-nl.md`) keep
sentence-case headings, because that is Dutch convention. Leave both sets that
way. Prettier does reflow their prose and normalise their list markers, but it
changes neither language nor heading case, so what the exception protects is
untouched.

## Branches

Two branches, and the split is not a formality.

- **`develop`** is where the work goes. Everything since the last release lives
  here.
- **`main`** holds released states only. It is the branch
  `.github/workflows/site.yml` publishes to
  [coursewright.md](https://coursewright.md/), so every commit on it is one
  every visitor sees, and the branch a release is tagged on: the version tag
  `release.yml` turns into a GitHub release, the moving `v2` tag every course's
  workflow callers run this repository's reusable workflows at, and the
  published starter, which is built from `starter/` at the release tag. It moves
  at a release and at no other time.

`main` stays the repository's default branch, so the repository page on GitHub
shows the README and docs of the release a course installs rather than work in
progress. That is also why a pull request opens against `main` by default and
has to be pointed at `develop` by hand.

Every change carries its own `## Unreleased` entry in `CHANGELOG.md`, in the
same commit as the change. Writing the changelog as the work lands is what makes
a release a rename rather than an archaeology session.

## The Changelog

`CHANGELOG.md` runs newest first, one `## <version> (<date>)` section per
release below `## Unreleased`, written for a course author. Two programs read it
besides people. `scripts/changelog-section.js` cuts one release's section out as
the notes of its GitHub release, from its `## ` heading to the next. And
`/project-update` reads every section between the version a course is on and the
one it moves to, to tell the author what changes for them. A course runs the
skill its installed version shipped, so the shape below has to hold from 2.0.0
on: a release that marks a breaking change some other way is read as breaking
nothing by every course still on an older skill.

- **A breaking change goes under `### Breaking Changes`**, the first heading of
  its release, and nowhere else. A release that has that heading puts every
  other entry under a heading too, in this order and leaving out the ones it has
  nothing for: `### New`, `### Changed`, `### For Work on Coursewright Itself`.
  The 2.0.0 section is the model. A release that breaks nothing may stay one
  flat list, as the 1.x releases are.
- **An entry for some readers only opens with a bold lead-in naming them**:
  `**For work on Coursewright itself:**`,
  `**For a course made from the 1.x template:**`,
  `**For the VS Code extension:**`. Keep those three spellings. The skill leaves
  out the first two, and everything under `### For Work on Coursewright Itself`,
  because neither reader is a course that installs the package.
- **No `## ` heading inside a release's section**: it would end the section for
  both readers.

## Releasing

A release merges `develop` into `main` and tags it there. This section is the
engine's release; the extension has a version line of its own, described under
[the extension's version](#the-extensions-version).

The engine's version number lives in three files: `package.json`, which
`npx course --version` prints and the package a course installs carries;
`package-lock.json`, which repeats it; and the plugin entry in
`.claude-plugin/marketplace.json`, which is the version of the skills as a
[Claude Code plugin](ai-assistants.md#installing-the-skills).
`test/release-hygiene.test.js` fails while they differ, so `npm test` catches a
bump that reached only one. A bug fix bumps the patch number, a new feature the
minor, and a change that breaks an existing project (a `schema_version` bump in
`.canvas-sync.json`, a renamed command) the major.

1. On `develop`, rename `## Unreleased` in `CHANGELOG.md` to the new version
   number and today's date. The next change in behaviour opens a fresh
   `## Unreleased` above it.

2. Bump the version. `npm version` also updates `package-lock.json`, which is
   why the number is not edited by hand:

   ```bash
   npm version 1.0.1 --no-git-tag-version
   ```

   `npm version` does not know `.claude-plugin/marketplace.json`, so set the
   same number in its `version` by hand. Claude Code keeps everyone who
   installed the plugin on the version they have until that string changes.

   If `npm test` then fails on the extension's engine range, the new version
   falls outside it: see [the extension's version](#the-extensions-version)
   before going on.

3. Run the checks in
   [step 4 of the pull request guide](#contributing-with-a-pull-request), then
   [the release audit](#the-release-audit), and commit as `Release 1.0.1`:

   ```bash
   node scripts/audit-gate.js
   ```

4. Fast-forward `main` onto that commit and tag it there. `--ff-only` is the
   check that `main` holds nothing `develop` does not: if it refuses, something
   was committed to `main` outside a release and has to be sorted out first.

   ```bash
   git checkout main
   git merge --ff-only develop
   git tag -a v1.0.1 -m "Release 1.0.1"
   git push --follow-tags
   git checkout develop && git push
   ```

   `--follow-tags` is the word that carries the tag, and a plain `git push` here
   leaves it behind on your machine: `main` publishes, the release never
   happens, and nothing anywhere says so. Making it the default costs nothing,
   since the flag pushes only annotated tags reachable from what is being pushed
   anyway:

   ```bash
   git config --global push.followTags true
   ```

5. Nothing. `.github/workflows/release.yml` runs on the pushed tag and creates
   the GitHub release from it, titled with the version and carrying that
   version's `CHANGELOG.md` section as its notes.

   It fails rather than publishing empty notes when the changelog has no section
   for the version, which is what a skipped step 1 looks like from here.
   `npm test` catches that before the tag is cut, so it should not get this far.
   If it does, fix the changelog on `develop` and re-run the workflow from the
   Actions tab, or publish by hand:

   ```bash
   node scripts/changelog-section.js v1.0.1 > notes.md
   gh release create v1.0.1 --title 1.0.1 --notes-file notes.md
   ```

Pushing `main` is what publishes the site. Pushing the tag is what announces the
release, through the release workflow above, and what rebuilds the starter (see
[Publishing the Starter](#publishing-the-starter)).

These steps predate the npm package. Publishing the engine to npm, which the
starter job checks for and fails without, and moving the `v2` tag that course
workflows call this repository's reusable workflows at, are added to them with
the first 2.0 release.

### Publishing the Starter

A new course starts from the template repository
`lars-derichter/coursewright-starter`, and this repository is where that
repository's content comes from: `starter/`, rebuilt for each release by
`scripts/publish-starter.js` and pushed there by the `starter` job in
`.github/workflows/release.yml`. Nobody edits the starter repository by hand: a
change made there is replaced by the next release, so make it in `starter/`.

The script writes the tree to a folder and pushes nothing. Beside `starter/` as
git tracks it, the tree holds the `coursewright` dependency at `^<version>`, so
a new course installs that release or a later one on the same major line and
never one older than its files; the skills, with `.claude/skills` linked to
them, and the two records `npx course upgrade` reads, both written by that
release's own `skills install` and `upgrade`, so a new course starts current and
a later upgrade can tell an untouched file from an edited one; and a
`package-lock.json`. The landing page of coursewright.md, which sells the
tooling, is swapped for the course-home template, which `npx course setup`
offers to replace. The script refuses a tree that holds `node_modules`, `.env`,
the sync state, a build or exports.

It has two modes. Release mode, the default, installs the version from the npm
registry and refuses when the registry does not have it, when `starter/` has
uncommitted changes, or when the version is not on the major line the starter's
workflow callers name. Tarball mode packs this checkout and installs from that
file, uncommitted changes included, so a tree can be built and inspected before
anything is published:

```bash
node scripts/publish-starter.js --out ../starter-check --tarball
```

The folder has to be new or empty, and outside this repository: a tree built
inside it would sit in the checkout as untracked files, and under `starter/` it
would be packed into the tarball it installs from.

The two trees differ in one file: tarball mode leaves out `package-lock.json`,
because the lockfile npm writes there names the tarball's path on your machine.
`npm run test:pack` builds a tree this way and checks it; see
[the pack test](tests.md#the-pack-test).

The job runs after the `release` job for a release tag, never for a prerelease
such as `v2.0.0-rc.1`, and only in this repository. It checks that the version
is on npm and fails, saying so, when it is not: the starter installs the
published package, so the package has to be there first. It builds the tree in
release mode, clones the starter repository, replaces everything in it with the
tree, and commits as `github-actions[bot]` with the message
`Coursewright <version>`. A plain push sends that one commit to the default
branch; nothing forces, so a repository that moved since the clone refuses it. A
starter repository whose last commit already names the version, or whose content
is already the same, is left alone with a notice. The job's token is read-only,
and the deploy key is in the one step that pushes.

The job does nothing until the owner has set it up, and says so on every run
until then, in a notice naming the missing secret. Once:

1. Create `lars-derichter/coursewright-starter` as a public repository, empty or
   with a first commit, and tick **Template repository** in its settings.
2. Make a key pair for it, `ssh-keygen -t ed25519 -f starter-key -N ""`, and add
   the public half, `starter-key.pub`, as a deploy key of the starter repository
   with **Allow write access**.
3. Store the private half, `starter-key`, as the repository secret
   `STARTER_DEPLOY_KEY` of this repository, then delete both files.

A release that went out before this setup gets its starter from a manual run of
the release workflow on its tag, from the Actions tab.

### The Extension's Version

The VS Code extension in `vscode/` is versioned on its own line, in
`vscode/package.json`: the number VS Code shows next to Course Manager in the
Extensions view. An engine release leaves it alone, and an extension release
leaves the engine alone. The same bump rules apply, judged by what a course
author sees of the extension: a fix is a patch, a new command or setting a
minor, a renamed command id or setting key a major. Bump it with npm, which
keeps the manifest's formatting:

```bash
npm --prefix vscode version 1.10.0 --no-git-tag-version
```

The extension declares which engine versions it works with, as
`coursewright.engine` in the same manifest, in the one form it reads:
`>=a.b.c <d.e.f`, the lower bound included and the upper excluded. At activation
it reads the engine's version from the open project, and warns once per session
when that is outside the range: below it, the author is told to update the
project; at or above the upper bound, to update the extension. Raise the lower
bound when the extension starts relying on something only a newer engine has, a
new command or flag that `test/vscode/cli-contract.test.js` would otherwise miss
in an older project. The range names only engine versions that exist and that
the extension was tested with, so the upper bound is the next engine major
(`<2.0.0` while the engine is on 1.x) and is never set ahead of a release. The
commit that bumps the engine to a new major widens it, once the extension has
been checked against that engine.

`test/release-hygiene.test.js` holds the two lines together: it fails when the
engine's version in `package.json` is outside the extension's range, and when
the range is not in the form the extension reads. So an engine release that
crosses the upper bound cannot pass `npm test` until the range has moved, and a
range that moved is an extension release. It also fails when
`vscode/CHANGELOG.md`, the changelog the Marketplace shows, has no section for
the extension's version.

### Releasing the Extension

The extension is released from `main` like the engine, on a tag of its own,
`extension-v<version>`. Never a tag starting with `v`: `release.yml` and
`test.yml` trigger on a tag shaped like a version, `v1.10.0` or `v2.0.0-rc.1`,
and the prefix keeps the two apart whatever those filters become. They were
plain `v*` once, a glob that matches every tag starting with that letter, so
`vscode-v1.10.0` would have started the engine release as well.

1. On `develop`, rename `## Unreleased` in `vscode/CHANGELOG.md` to the new
   version and today's date, and bump the version:

   ```bash
   npm --prefix vscode version 1.10.0 --no-git-tag-version
   ```

2. Run the checks, `npm run test:vscode` among them, and commit as
   `Release extension 1.10.0`. If an engine release is going out too, the two
   can share the trip to `main`; they keep separate tags.

3. Fast-forward `main` onto that commit as in step 4 above, and tag it there:

   ```bash
   git tag -a extension-v1.10.0 -m "Release extension 1.10.0"
   git push --follow-tags
   ```

4. Nothing. `.github/workflows/release-extension.yml` runs on the pushed tag. It
   checks that the tag names the version in `vscode/package.json`, takes the
   notes from `vscode/CHANGELOG.md`, packages the extension, publishes it to the
   Visual Studio Marketplace and to Open VSX, and creates the GitHub release
   with the package attached as `coursewright.vsix`. It needs two repository
   secrets: `VSCE_PAT`, an Azure DevOps token with the Marketplace (Manage)
   scope for the `lars-derichter` publisher, and `OVSX_PAT`, an Open VSX token
   for the `lars-derichter` namespace. A missing one fails the run in its first
   step, naming it. Re-running the workflow on the same tag is safe: both
   publishers skip a version they already have, and an existing GitHub release
   has its notes and package replaced. The release is not marked Latest, so the
   repository page keeps pointing at the engine.

The site serves the extension too, at
[coursewright.md/download/coursewright.vsix](https://coursewright.md/download/coursewright.vsix),
which is how a course author installs it while it is listed on no marketplace.
`site.yml` packages it on every push to `main`, in a job of its own that hands
it to the reusable `deploy.yml` every course calls, which carries nothing of the
extension itself, and builds it from the files at the `extension-v<version>` tag
that `vscode/package.json` names rather than from `main` itself. So the download
and the GitHub release carry the same files, and a change to `vscode/` on `main`
reaches neither until it is released. The rule that follows: a release that
changes anything under `vscode/` is an extension release too, with a version
bump and its tag. Until the tag for the current version exists, the site
packages `main` and the deploy run carries a warning saying so.
