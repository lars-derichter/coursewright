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
   does the same for any `npx coursewright` command,
   `npm run course -- export -m 01` for instance. `npm run build` writes the
   site to `build/` at the root, where the deploy workflow takes it from. A bare
   `npx coursewright` at the root refuses any command but `--help`, `--version`
   and `paths`. Inside `starter/`, never run `npx coursewright` at all: that
   folder's own `package.json` makes it a project whose `coursewright`
   dependency is not installed there, so npx would offer to download the
   published package from the registry and run that release instead of this
   checkout.

   CI runs the first three, `npm run format:check`, the extension-host smoke
   test (`npm run test:vscode`) and the export smoke test
   (`npm run test:export`), that last one on the pandoc the exports were checked
   with and on 3.8, the oldest an export accepts. It does not run
   `npm run lint:links`, which is the only check that covers links under
   `docs/`: the Docusaurus build validates what it builds, and its docs plugin
   is scoped to `starter/course/`. That one needs
   [lychee](https://lychee.cli.rs/) (`brew install lychee`, or a binary from its
   releases page); skip it if you changed no markdown.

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
next `npx coursewright skills install` or `npx coursewright upgrade` in a course
deletes the old folder when the author never edited it, and keeps and reports it
when they did. Say so in the changelog entry, so an author with an edited copy
knows to carry the edits across to the new name. A renamed docs file needs
nothing at all: the docs ship inside the package, and an install replaces them
whole.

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

`.github/workflows/release.yml` runs the script before it creates the release
and publishes the package, and step 3 of [A Stable Release](#a-stable-release)
runs it before anything is pushed. The workflow alone would come too late: by
the time a stable release's tag arrives, `main` has been pushed and the site
published from it.

The workflow audits only when it is about to create a release. A re-run that
refreshes the notes of a release that already exists skips the audit, and so
does a tag cut before the script existed. A release the audit stopped stays
unpublished on a re-run, because the workflow reads the tag's own allowlist:
record the advisory on `develop` and cut a patch release.

### Pinned Actions and Dependabot

Every action in `.github/workflows/` is named by the full commit of its release,
with the version in a comment behind it (`actions/checkout@11d5960… # v4.4.0`).
A tag can be moved by whoever holds the action's repository, and an action runs
with the token of its job; in `deploy.yml` that is a token of every course.
`npm test` refuses an action named by a tag, and one that two workflows name at
different versions. `git ls-remote https://github.com/actions/checkout 'v4*'`
lists the commits; of an annotated tag, take the line that ends in `^{}`.

`.github/dependabot.yml` moves the pins and the npm packages: once a month,
grouped into few pull requests, against `develop`. Two things it cannot do from
there. GitHub reads the file from `main`, so a change to it takes effect with
the next stable release. And a security update always opens against `main`,
whatever the file says: change its base branch to `develop` before anything
else, because `main` holds released states only. A pull request that moves an
action in `deploy.yml` or `course-checks.yml` reaches every course when `v2`
next moves, so read that action's release notes before merging it.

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
  here, and a prerelease (`2.0.0-beta.1`) is tagged here: it is published to npm
  under its own dist-tag, so nobody gets it without asking for it, it does not
  publish the site, and its starter goes to a branch no new course is made from.
- **`main`** holds released states only. It is the branch
  `.github/workflows/site.yml` publishes to
  [coursewright.md](https://coursewright.md/), so every commit on it is one
  every visitor sees, and the branch a stable release is tagged on: the version
  tag that `release.yml` turns into a GitHub release, an npm package under
  `latest` and the published starter. It moves at a stable release and at no
  other time.

`main` stays the repository's default branch, so the repository page on GitHub
shows the README and docs of the release a course installs rather than work in
progress. That is also why a pull request opens against `main` by default and
has to be pointed at `develop` by hand.

The moving `v2` tag, which every course's workflow callers run this repository's
reusable workflows at, follows the newest 2.x release, and a prerelease only
while 2.x has no stable release: [Releasing](#releasing) says when it moves.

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

Pushing a version tag is the release: `.github/workflows/release.yml` turns it
into a GitHub release, an npm package and a new commit in the starter
repository. Everything before the tag is preparation, and what is left after it
is what the run's notices ask for, moving `v2` above all. This section is the
engine's release; the extension carries the same number and goes out on a tag of
its own, described under [the extension's version](#the-extensions-version).

There are two kinds. A **stable release** (`2.1.0`) is cut from `main` after
`develop` is merged into it, and goes to everyone: npm publishes it under
`latest`, the site is rebuilt from `main`, and the starter is rebuilt from the
tag. A stable version older than the newest one is the exception, and
[What the Workflows Do](#what-the-workflows-do) says what happens to it. A
**prerelease** (`2.0.0-beta.1`) is cut from `develop` and goes only to whoever
asks for it: npm publishes it under the dist-tag its name starts with (`beta`,
so `npm install coursewright@beta`), the site does not move, and the starter
goes to the branch `next` of its repository, where no new course starts. A
prerelease name starts with a word of lowercase letters, `beta`, `rc` or
`alpha`, because that word becomes the dist-tag.

A bug fix bumps the patch number, a new feature the minor, and a change that
breaks an existing project (a renamed command, a `schema_version` bump in
`.canvas-sync.json` without a migration) the major. A field added to the sync
state needs no bump at all, and a bump that comes with a migration, which
upgrades the file when a newer release loads it, breaks nothing for a course
moving forward: see [Sync State](architecture.md#sync-state).

### Where the Version Lives

Each of these has to agree with the version being released, and a test or the
workflow stops the release when one does not:

| What                                                                  | Release commit                                                                        | What catches a miss                                                                                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `version` in `package.json` and its two copies in `package-lock.json` | set by `npm version`                                                                  | `npm test`: "carries one version number into every manifest"                                                                                |
| the plugin `version` in `.claude-plugin/marketplace.json`             | set by hand; `npm version` does not know the file                                     | the same test                                                                                                                               |
| `version` in `vscode/package.json`                                    | set by `npm --prefix vscode version`                                                  | the same test                                                                                                                               |
| the heading in `vscode/CHANGELOG.md`                                  | as in `CHANGELOG.md`                                                                  | `npm test`: "has a changelog section under its version"                                                                                     |
| the heading in `CHANGELOG.md`                                         | stable: `## Unreleased` renamed to `## 2.1.0 (2027-01-15)`; prerelease: left as it is | `npm test`: "has a changelog section under the version it records", which wants a non-empty `## Unreleased` for a prerelease                |
| `coursewright.engine` in `vscode/package.json`                        | widened when the version crosses its upper bound                                      | `npm test`: "accepts the engine version this repository is at"; a prerelease counts as its stable version, so `2.0.0-beta.1` needs `<3.0.0` |
| the `coursewright` range in `starter/package.json`                    | moved only at a new major, with the callers' `@v2` and the docs                       | `npm test`: "pins the starter to the major line it installs"; the starter job refuses another major                                         |
| the tag                                                               | `v` and the version, on `main` for a stable release                                   | the workflow's `plan` job refuses another version, and a stable tag that is not on `main`                                                   |

The starter's range is the major line, `^2.0.0`, and not the release: the
starter job writes `^<version>` into the tree it publishes, so the published
starter always names the release it was built from.

### A Stable Release

The example releases 2.1.0. Start on an up-to-date `develop` with a clean tree.

1. Rename `## Unreleased` in `CHANGELOG.md` to the version and today's date,
   `## 2.1.0 (2027-01-15)`. The next change in behaviour opens a fresh
   `## Unreleased` above it. Do the same in `vscode/CHANGELOG.md`, with "No
   changes to the extension." under the heading when its `## Unreleased` is
   empty.

2. Bump the version. `npm version` also updates `package-lock.json`, which is
   why the number is not edited by hand:

   ```bash
   npm version 2.1.0 --no-git-tag-version
   npm --prefix vscode version 2.1.0 --no-git-tag-version
   ```

   Then set the same number as the plugin's `version` in
   `.claude-plugin/marketplace.json`. Claude Code keeps everyone who installed
   the plugin on the version they have until that string changes. If the version
   crosses the extension's upper bound, widen it now, as
   [the extension's version](#the-extensions-version) says.

   Then change the wording that was true until now. Some passages hold only
   until a release: a command that names the dist-tag of a prerelease, a section
   on what to do during one, a sentence that says no marketplace has the
   extension. With the new version set, `npm test` fails on each of them, and
   says the file, the line and what the passage has to say instead, so this is a
   walk down that list. The same list comes from
   `node scripts/release-wording.js 2.1.0`, also before the version is set. The
   rules, each with its reason, are in that script; a passage that is right as
   it stands is an exception there, with the reason too. A passage on the
   extension has to be true with a marketplace listing and without one, because
   nothing here can vouch that a listing is open on the day it is read.

3. Run every check, and the two that only a release runs:

   ```bash
   npm run format:check && npm run lint && npm test
   npm run build && npm run lint:links && npm run course -- validate
   npm run test:vscode
   npm run test:pack
   node scripts/audit-gate.js
   ```

   Add `npm run test:export` when the release touches `lib/export/` or
   `export-styles/`. `npm run test:pack` packs the package, makes a course with
   its `new` and migrates a 1.x course with it, which is the nearest thing to
   the published package before it exists; it needs the network.
   `node scripts/audit-gate.js` is [the release audit](#the-release-audit),
   which the workflow runs again.

4. Commit as `Release 2.1.0`, push `develop`, and wait for `Checks` and
   `Course checks` to pass on that commit, on every leg, Windows included. None
   of the checks in step 3 ran on Windows, and the npm publish cannot be taken
   back. The release workflow holds the tag to this: it publishes nothing for a
   commit without a green run of both.

   ```bash
   git commit -am "Release 2.1.0"
   git push origin develop
   ```

5. Fast-forward `main` onto that commit, tag it there, and push both.
   `--ff-only` is the check that `main` holds nothing `develop` does not: if it
   refuses, something was committed to `main` outside a release and has to be
   sorted out first.

   ```bash
   git checkout main
   git merge --ff-only develop
   git tag -a v2.1.0 -m "Release 2.1.0"
   git push origin main v2.1.0
   git checkout develop
   ```

   Naming the tag in the push is what sends it; a plain `git push` leaves it
   behind on your machine, and then `main` publishes the site while the release
   never happens.

6. Watch the Release workflow under **Actions**. What each job does is under
   [What the Workflows Do](#what-the-workflows-do).

7. Move `v2` if the run's notice says to. It says either "Move v2" with the
   command, or "Leave the major tag" with the reason. The command, run from this
   checkout:

   ```bash
   git tag -f v2 'v2.1.0^{}'
   git push --force origin refs/tags/v2
   ```

   `^{}` points `v2` at the commit rather than at the annotated tag. The same
   decision can be had before the run, from the tags you have fetched:
   `git tag --list 'v*' | node scripts/release-plan.js v2.1.0 --on-main true`.

8. Check the release, as [Checking a Release](#checking-a-release) lists.

### A Prerelease

The example releases 2.0.0-beta.1. Start on an up-to-date `develop` with a clean
tree. `main` is not touched.

1. Leave `## Unreleased` in `CHANGELOG.md` as it is: it is the prerelease's
   notes, and the workflow publishes it under a line saying what a prerelease is
   and how to install it. Read it as those notes, and make sure it says what the
   prerelease holds. The stable release renames it, so the changelog keeps one
   section for 2.0.0 however many prereleases lead up to it. The same goes for
   `## Unreleased` in `vscode/CHANGELOG.md`, which `npm test` wants non-empty.

2. Bump the version, as for a stable release:

   ```bash
   npm version 2.0.0-beta.1 --no-git-tag-version
   npm --prefix vscode version 2.0.0-beta.1 --no-git-tag-version
   ```

   Set the same number in `.claude-plugin/marketplace.json`. A first prerelease
   of a new major crosses the extension's upper bound, so widen
   `coursewright.engine` in `vscode/package.json` to the next major
   (`>=1.10.0 <3.0.0`) once the extension has been checked against the engine;
   `npm test` fails until it is.

   A prerelease under another word than the one before it, the first `rc` after
   a `beta`, also changes the wording: a guide that still says
   `npx coursewright@beta` installs the last beta. `npm test` fails on each such
   passage, as [A Stable Release](#a-stable-release) describes in the same step.

3. Run the checks in step 3 of [A Stable Release](#a-stable-release).

4. Commit as `Release 2.0.0-beta.1`, push `develop`, and wait for `Checks` and
   `Course checks` to pass on that commit, as for a stable release.

5. Tag that commit on `develop` and push the tag alone:

   ```bash
   git tag -a v2.0.0-beta.1 -m "Release 2.0.0-beta.1"
   git push origin v2.0.0-beta.1
   ```

6. Watch the Release workflow. It is the same run a stable release gets, with
   the starter pushed to the branch `next`, so a release candidate is the
   rehearsal of the release. Nothing publishes the site.

7. Move `v2` if the notice says to, with the commands in step 7 of
   [A Stable Release](#a-stable-release) and the prerelease's tag. A prerelease
   moves it only while 2.x has no stable release, so the first beta creates `v2`
   and every later one moves it, until 2.0.0.

8. Move `latest` if the run's notice says "Move latest", or "Check that latest
   is on" after a re-run and `npm view coursewright dist-tags` shows it
   elsewhere. npm publishes a prerelease under its own word and leaves `latest`
   where it is, so while npm holds no stable version, a plain
   `npm install coursewright` keeps installing an older prerelease. Signed in to
   npm as an owner of the package, once
   `npm view coursewright@2.0.0-beta.1 version` answers:

   ```bash
   npm dist-tag add coursewright@2.0.0-beta.1 latest
   ```

   The first stable release takes `latest` by itself, and no notice asks for
   this again.

9. Check the release, as [Checking a Release](#checking-a-release) lists.

### What the Workflows Do

`release.yml` runs on the pushed tag, in five jobs.

- **`plan`** reads the tag and decides everything that depends on the version,
  through `scripts/release-plan.js`, which has tests of its own: the npm
  dist-tag, whether the release is a prerelease, whether it is the newest stable
  version, and whether the starter and `v2` should follow. It fails when the tag
  names another version than `package.json` at that commit, when a stable tag is
  not on `main`, when a prerelease name would make a dist-tag npm refuses, and
  when a manual run was not started from the tag. Then it asks GitHub how
  `Checks` and `Course checks` ended on the tagged commit, whatever started
  them, and `scripts/release-checks.js` decides: a green run of each lets the
  release go on, one that has no result yet is waited for, up to sixty minutes,
  and a failed, cancelled or missing run refuses it, naming the run.
- **`release`** runs [the release audit](#the-release-audit) and creates the
  GitHub release, titled with the version. A stable release's notes are its
  `CHANGELOG.md` section; a prerelease's are `## Unreleased`, and the release is
  marked as a prerelease. The repository page's Latest goes to the newest stable
  version, and to no other.
- **`publish`** publishes the package to npm through a
  [trusted publisher](#setting-up-the-npm-publish), with provenance, under the
  dist-tag the plan named. It holds no npm token: npm takes the job's OIDC
  identity instead. A version that is already on the registry ends the job with
  a notice, so a re-run is safe. npm serves a version some minutes after it took
  it, so a re-run, and a manual run for the tag, ask for up to five minutes
  before they take the version for unpublished; the first attempt of the tag's
  own run publishes at once. It closes with two notices, one saying where
  `latest` is and whether to move it, one saying whether to move `v2`. For a
  version npm already had, the first says that nothing was published and that
  its dist-tags are what they were, and gives the command that shows them.
- **`starter`** waits until npm serves the version, rebuilds the starter and
  pushes it to the starter repository: to the default branch for a stable
  release, to the branch `next` for a prerelease. It fails when the key it
  pushes with is not set up; see
  [Publishing the Starter](#publishing-the-starter).
- **`extension`**, for a prerelease only, packages the VS Code extension and
  attaches it to the GitHub release as `coursewright.vsix`, the one place a
  prerelease of the extension is published; the notes say so under their first
  line. A re-run replaces the attachment.

A stable version with a newer one already tagged, 2.0.5 when 2.1.0 is out, moves
none of the things a newcomer starts from. npm gets it under a dist-tag of its
own, `release-2.0.5`, its GitHub release is not marked Latest, the `starter` job
is skipped and `v2` stays. `npm install coursewright@2.0.5` installs it. The
same holds for a manual run for an old tag: it refreshes that release's notes
and takes `latest` from nobody. What counts is the version tags in the
repository, so delete the tag of a release that never went out.

The plan still wants the commit on `main`, so this is a version whose commit
`main` already holds and whose tag came late. A fix for an older line made on a
branch of its own, 2.0.5 cut from `v2.0.4` when `main` is at 2.1.0, is refused:
there is no maintenance release. Such a fix goes out in the next version of the
newest line.

A prerelease with a newer version of any kind already tagged, 2.0.0-rc.1 run
late or once more when 2.0.0-rc.2 is out, moves as little: npm gets it under
`release-2.0.0-rc.1`, `rc` stays on the newer candidate, and the starter and
`v2` stay. A version npm already has keeps the dist-tags it has, and a later run
says so where it would have named the one it publishes under.

The workflow does not move `v2`. The token a workflow gets cannot move a tag
onto a commit that changes a file under `.github/workflows/`, which most
releases do, so step 7 is yours.

Pushing `main` for a stable release also starts `site.yml`, which publishes
coursewright.md from `main`. A tag starts `Checks` and `Course checks` once more
on the tagged commit. A commit that already passed on `develop` does not wait
for them.

### Checking a Release

1. The dist-tags: `npm view coursewright dist-tags`. A stable release is
   `latest`. A prerelease is under its word, `beta: '2.0.0-beta.1'`, and
   `latest` has not moved, unless there was no stable version yet and you moved
   it in step 8 of [A Prerelease](#a-prerelease).
2. The provenance: `npm view coursewright@2.1.0 dist.attestations` names a
   provenance statement, and the package page on npmjs.com shows the workflow
   run and commit it was built from.
3. The GitHub release under **Releases**: the version as its title, the notes,
   and **Latest** on a stable release or **Pre-release** on a prerelease.
4. `v2`: `git ls-remote --tags origin v2` gives the same commit as
   `git rev-parse 'v2.1.0^{}'`, when the notice said to move it.
5. The starter repository `lars-derichter/coursewright-starter`: the last commit
   on its default branch, or on `next` for a prerelease, is
   `Coursewright 2.1.0`, and the `package.json` there depends on `^2.1.0`.
6. A scratch install, in an empty folder outside this repository:

   ```bash
   npm init -y > /dev/null
   npm install coursewright@2.1.0
   npx coursewright --version
   npm audit signatures
   ```

   `npx coursewright --version` prints the version; `npm audit signatures`
   checks the registry signature and the provenance of what was installed. For a
   prerelease, install `coursewright@beta` and expect its version.

### When a Release Goes Wrong

- **npm never takes a version back.** A published version can be deprecated but
  not replaced, and its number cannot be published again, not even after an
  unpublish. A mistake in a published release is fixed by the next version:
  `2.1.1`, or `2.0.0-beta.2`. Tell people off a broken one with
  `npm deprecate coursewright@2.1.0 "Broken: use 2.1.1"`.
- **The workflow failed before `publish`** (the plan refused, the audit failed,
  the notes were missing): nothing reached npm, so the version number is still
  free and the tag is still yours to replace. A cause outside the repository is
  fixed where it is and the workflow re-run, as below. A cause in the repository
  is fixed by a commit on `develop`: delete the GitHub release if the `release`
  job made one, and the tag on GitHub and on your machine, then release again
  from step 1, which tags the new commit.

  ```bash
  gh release delete v2.1.0 --yes
  git push origin :refs/tags/v2.1.0
  git tag -d v2.1.0
  ```

- **The plan refused the checks of the commit**: nothing was published. The
  error names the run. Checks that failed on something other than the commit, a
  runner or the network, are re-run from that run's page (**Re-run failed
  jobs**), and checks that were still running need only time. Once they are
  green, release the same tag with a manual run, which the next point shows. A
  commit that is to blame is the point above: fix it on `develop` and tag again.
- **`publish` failed after the tag was pushed**: check the registry first,
  `npm view coursewright@2.1.0 version`. Empty means nothing went out. A cause
  outside the repository (the trusted publisher not set up, a registry outage)
  is fixed where it is, and **Re-run failed jobs** on the failed run then tries
  `publish` again on the same tag. A manual run with the tag as its input runs
  all of it again, the release job finding its release and refreshing the notes.
  Start it from the tag, by choosing the tag under **Use workflow from** as well
  as typing it, or from a terminal:

  ```bash
  gh workflow run release.yml --ref v2.1.0 -f tag=v2.1.0
  ```

  A run started from a branch, which is what the button offers first, is
  refused: its `release.yml` belongs to another release, and the environment
  lets in no branch. A cause in the repository is handled as in the point above.
  Once the registry has the version, the tag stays where it is, for good.

- **`publish` passed and the `starter` job failed**: the package is out and
  stays out, and the run is red because the starter is not. The job's error says
  what is missing: the deploy key, the starter repository, a first commit in it,
  or a registry that did not serve the version in time. A push that git refused
  names what to check, the key's **Allow write access** first. Set that up as
  [Publishing the Starter](#publishing-the-starter) says, then **Re-run failed
  jobs** on the same run finishes the release. Nothing else has to be done
  again.
- **`v2` was moved to the wrong commit**: move it again with step 7's commands
  and the right tag. Courses run whatever it points at on their next push, so do
  it at once.

### Setting Up the npm Publish

Once, before the first release that publishes, on
[npmjs.com](https://www.npmjs.com/) signed in as an owner of the `coursewright`
package:

1. Open the package's **Settings**, find **Trusted Publisher**, and choose
   **GitHub Actions**. Fill in the organisation or user `lars-derichter`, the
   repository `coursewright`, the workflow filename `release.yml` and the
   environment name `npm`, which is
   [the environment](#the-publishing-environments) the `publish` job runs in.
   npm compares each of them to the letter, and does not check any of it when
   you save, so a typo shows only when the publish fails.
2. Under the configuration's allowed actions, allow `npm publish`. npm makes
   every new configuration allow `npm stage publish` and leaves direct
   publishing for you to choose, and the workflow publishes directly. Leave
   **Allow npm dist-tag** off: the workflow sets the dist-tag as it publishes.
   npm documents that switch for the `npm dist-tag` command and does not say
   whether `npm publish --tag` needs it, so if the first publish is refused over
   the dist-tag, switch it on and re-run the failed job.
3. Push the first release tag within two days. npm's documentation gives a new
   configuration two days for its first publish, after which it expires and has
   to be made again.
4. Once that release is on npm, set **Publishing access** to require two-factor
   authentication and disallow tokens, so the workflow is the only way a version
   gets out.

The publisher that 2.0.0-beta.1 went out through was made without an
environment, as this section said to while the workflow named none. **Before the
first tag whose `release.yml` names the environment, the publisher has to name
it too.** npm's documentation does not say whether a publisher without an
environment takes a run that has one, so do not find out with a release: with
`npm` filled in on both sides the question does not come up. How to get there
depends on which of two settings pages npm shows for the package. Its
documentation describes both and does not say which an account gets:

- **The page offers to add a trusted publisher beside the one that is there.** A
  package can then have up to ten, and one cannot be changed once it is made.
  Add a second one as in steps 1 and 2, no more than two days before the tag,
  and leave the first in place. Once that release is on npm, delete the first:
  while it is there, a run of any branch's copy of `release.yml` can still
  publish through it.
- **The page shows one publisher, to edit or to delete.** A package then has
  one. Edit it and fill in the environment `npm`, also no more than two days
  before the tag. The change holds from the next publish on, so from then on
  only a tag whose `release.yml` names the environment can publish, which is
  every tag from this one on.

A tag pushed before this is not lost. If npm refuses it, the `publish` job
fails, nothing is on the registry, and the job's error says what npm compares:
do the step above, then **Re-run failed jobs** on that run.

`repository.url` in `package.json` has to name this repository, which it does;
npm compares the two before it accepts a provenance statement.

### The Publishing Environments

A registry recognises a release by the repository and the name of the workflow
file, and a copy of that file on any branch has the same name. So each of the
two jobs that publish to a registry runs in a GitHub environment, which only a
run of a release tag can enter, and each registry is told the environment's
name. There is one per workflow, because one for both would let an extension tag
into the npm publish. The `starter` job has a third, for the same reason in
another form: it pushes with a deploy key, and a secret of the repository is
there for a run of any workflow on any branch, while a secret of an environment
is there only for a job that the environment lets in.

Once, under **Settings**, **Environments**, **New environment**:

1. Name it `npm`. Under **Deployment branches and tags**, choose **Selected
   branches and tags**, then **Add deployment branch or tag rule**, set the ref
   type to **Tag** and the name pattern to `v*.*.*`. Add no branch. Untick
   **Allow administrators to bypass configured protection rules**.
2. Make a second one, `extension`, in the same way, with the tag pattern
   `extension-v*`. Under **Environment secrets**, add `OVSX_PAT`, which
   [Releasing the Extension](#releasing-the-extension) describes.
3. Make a third, `starter`, with the tag pattern `v*.*.*` as for `npm`. Under
   **Environment secrets**, add `STARTER_DEPLOY_KEY`, which
   [Publishing the Starter](#publishing-the-starter) describes.
4. Give each name to its registry: `npm` in
   [npm's trusted publisher](#setting-up-the-npm-publish), `extension` in
   [the Marketplace's policy](#releasing-the-extension). Open VSX takes a token
   and compares no environment, and the starter repository knows the key and
   nothing else.

GitHub makes an environment that a workflow names and nobody has created,
without any rule. So a release before this setup is not held up by GitHub, and
is not protected by it either. The job's token names the environment all the
same, which is why [npm's publisher](#setting-up-the-npm-publish) has to name it
before the first tag whose `release.yml` does. An environment is no protection
without [the tag rulesets](#protecting-the-tags): whoever can push a version tag
can enter.

### Protecting the Tags

Two tag rulesets, under **Settings**, **Rules**, **Rulesets**, **New tag
ruleset**, keep a pushed release from changing under the courses that use it:

1. **Release tags**: target `v*.*.*` and `extension-v*`; restrict creations,
   updates and deletions; bypass for the **Repository admin** role. A version
   tag then never moves, and only the owner can push one.
2. **Major tags**: target `v2`, and each later `vN` as its major arrives;
   restrict creations, updates and deletions; bypass for **Repository admin**.
   The owner moves it in step 7, and nobody else can.

The workflow needs no bypass: it creates no tag and moves none.
`gh release create --verify-tag` refuses to create one.

### Publishing the Starter

A new course starts from the package, with `npx coursewright new`, or from the
template repository `lars-derichter/coursewright-starter`. Both get the same
files, which `lib/project/starter.js` writes, and the package carries its copy
in `starter/` through `files` in `package.json`, where a new file of the starter
has to be added. This repository is where the template repository's content
comes from as well: `starter/`, rebuilt for each release by
`scripts/publish-starter.js` and pushed there by the `starter` job in
`.github/workflows/release.yml`. Nobody edits the starter repository by hand: a
change made there is replaced by the next release, so make it in `starter/`.

The script writes the tree to a folder and pushes nothing. Beside `starter/` as
git tracks it, the tree holds the `coursewright` dependency at `^<version>`, so
a new course installs that release or a later one on the same major line and
never one older than its files; the skills, with `.claude/skills` linked to
them, and the two records `npx coursewright upgrade` reads, both written by that
release's own `skills install` and `upgrade`, so a new course starts current and
a later upgrade can tell an untouched file from an edited one; and a
`package-lock.json`. The landing page of coursewright.md, which sells the
tooling, is swapped for the course-home template, which `npx coursewright setup`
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
`npm run test:pack` builds a tree this way and compares it with a course made by
`npx coursewright new`; see [the pack test](tests.md#the-pack-test).

To try `new` from a checkout whose version is not on npm, pack it and name the
tarball in `CW_NEW_ENGINE`. The course then installs the engine from that file,
with `--no-save`, so its `package.json` names the release all the same:

```bash
npm pack --pack-destination ..
cd ..
CW_NEW_ENGINE="$PWD/coursewright-2.0.0-beta.1.tgz" node coursewright/cli/index.js new try-out
```

The job runs after the `release` and `publish` jobs, and only in this
repository. `scripts/release-starter.js` decides where the tree goes:

- **A stable release** goes to the default branch, which is what **Use this
  template** copies. The first one, 2.0.0, replaces the first commit's content
  with the starter; until then the default branch holds nothing a course can be
  made from.
- **A prerelease** goes to the branch `next`, and never to the default branch.
  `next` is there for the rehearsal: a prerelease walks the whole path before
  the stable release does, and the tree it leaves can be read and tried. Nobody
  makes a course from it otherwise. A course made from `next` installs that
  prerelease, through a range (`^2.0.0-rc.1`) that later candidates and the
  stable release satisfy, and its workflow callers run at `v2` like any other's.
  **Use this template** copies it only when **Include all branches** is ticked.
  To rehearse, clone it:
  `git clone --branch next https://github.com/lars-derichter/coursewright-starter`.

The starter installs the published package, so the job first asks npm for the
version. npm accepts a package some minutes before it serves it (2.0.0-beta.1
took under three), so the job asks again for up to fifteen minutes, and then
fails. It builds the tree in release mode, clones the starter repository,
replaces everything on the branch with the tree, and commits as
`github-actions[bot]` with the message `Coursewright <version>`. A plain push
sends that one commit; nothing forces, so a branch that moved since the clone
refuses it. A branch whose last commit already names the version, or whose
content is already the same, is left alone with a notice. The job's token is
read-only, and the deploy key is in the one step that pushes.

Without the deploy key the job fails, for a prerelease as well: every document
sends a newcomer to the starter repository, and a green release would say that
it is there. The package is on npm by then, so a re-run of the failed job
finishes the release once this is set up. Once:

1. Create `lars-derichter/coursewright-starter` as a public repository **with a
   first commit** on `main`, a README saying that the starter arrives with
   2.0.0, and tick **Template repository** in its settings. The first branch
   pushed to an empty repository becomes its default branch, so the job refuses
   to push a prerelease to one.
2. Make a key pair for it, `ssh-keygen -t ed25519 -f starter-key -N ""`, and add
   the public half, `starter-key.pub`, as a deploy key of the starter repository
   with **Allow write access**.
3. Store the private half, `starter-key`, as the secret `STARTER_DEPLOY_KEY` of
   the environment `starter` of this repository, which
   [The Publishing Environments](#the-publishing-environments) sets up, then
   delete both files. The job finds a repository secret of that name as well,
   but so does a run of any workflow on any branch.

A release whose run is too old to re-run, which GitHub allows for thirty days,
gets its starter from a manual run of the release workflow, started from its tag
as [When a Release Goes Wrong](#when-a-release-goes-wrong) shows.

### The Extension's Version

The VS Code extension in `vscode/` carries the engine's version number, in
`vscode/package.json`: the number VS Code shows next to Course Manager in the
Extensions view is the one `npx coursewright --version` prints for the release
it was built with. Every release commit bumps both, the extension with npm,
which keeps the manifest's formatting:

```bash
npm --prefix vscode version 2.1.0 --no-git-tag-version
```

So a fix to the extension alone goes out as a patch release of the engine, and
an engine release that changes nothing in `vscode/` still moves the extension's
number. A prerelease such as `2.0.0-beta.1` is never published as an extension,
because the Visual Studio Marketplace refuses a prerelease version: the release
workflow attaches it to the prerelease's GitHub release as `coursewright.vsix`
instead, a checkout of `develop` installs it with `npm run vscode:install`, and
its notes stay under `## Unreleased` in `vscode/CHANGELOG.md`, as the engine's
do. A stable release renames that section to its version, and writes "No changes
to the extension." under the heading when nothing changed.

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
been checked against that engine, and that is the first prerelease of the major
when there is one: the extension reads `2.0.0-beta.1` as `2.0.0`, so the
`2.0.0-beta.1` release commit is where `<2.0.0` becomes `<3.0.0`.

`test/release-hygiene.test.js` holds the two together: it fails when the
extension's version differs from the engine's, when the engine's version is
outside the extension's range, and when the range is not in the form the
extension reads. So an engine release that crosses the upper bound cannot pass
`npm test` until the range has moved. It also fails when `vscode/CHANGELOG.md`,
the extension's own changelog, has no section for the extension's version, or a
non-empty `## Unreleased` for a prerelease.

### Releasing the Extension

The extension is released from `main` like a stable engine release, on a tag of
its own, `extension-v<version>`. Never a tag starting with `v`: `release.yml`
and `test.yml` trigger on a tag shaped like a version, `v1.10.0` or
`v2.0.0-rc.1`, and the prefix keeps the two apart whatever those filters become.
They were plain `v*` once, a glob that matches every tag starting with that
letter, so `vscode-v1.10.0` would have started the engine release as well.

Before the first one, the owner sets up the two ways the workflow publishes:

- **The Visual Studio Marketplace takes no token.** On
  [marketplace.visualstudio.com/manage](https://marketplace.visualstudio.com/manage),
  open the `lars-derichter` publisher, or make it with **Create publisher** and
  that ID, which is the `publisher` of `vscode/package.json`. Choose **Trusted
  Publishing** and create a policy with the repository owner `lars-derichter`,
  the repository `coursewright`, the workflow `release-extension.yml` and the
  environment `extension`. The publish step exchanges the job's GitHub identity
  for a credential that lasts fifteen minutes. Azure DevOps set 27 January 2027
  as the last day of the global personal access tokens a Marketplace publish
  used to need.
- **Open VSX takes a token**: the secret `OVSX_PAT` of the environment
  `extension`, an access token for the `lars-derichter` namespace. The namespace
  has to exist first. Open VSX's
  [guide to publishing](https://github.com/eclipse/openvsx/wiki/Publishing-Extensions)
  asks for an Eclipse account that names your GitHub user, its publisher
  agreement signed on [open-vsx.org](https://open-vsx.org/), a token made under
  **Settings**, **Access Tokens**, and once
  `npx ovsx create-namespace lars-derichter -p <token>`.
  [The Publishing Environments](#the-publishing-environments) says where the
  secret goes.

Until both exist, push no `extension-v` tag: the `release` job fails in its
first step when the secret is missing, and in its publish step when the policy
is, and the version's release waits on a re-run. The extension's number moves
with every release in the meantime; only the tag waits.

An extension release is a stable engine release with a second tag. The release
commit already carries the extension's version and its changelog section,
because [A Stable Release](#a-stable-release) bumps and renames both, so:

1. In step 5 of [A Stable Release](#a-stable-release), tag the same commit on
   `main` for the extension as well, and push the two tags together:

   ```bash
   git tag -a v2.1.0 -m "Release 2.1.0"
   git tag -a extension-v2.1.0 -m "Release extension 2.1.0"
   git push origin main v2.1.0 extension-v2.1.0
   ```

   Leaving the extension tag out is allowed: that version of the extension is
   then never published, and the Marketplace goes from the last tagged version
   straight to the next one. An `extension-v` tag naming a prerelease is refused
   by the workflow.

2. Nothing. `.github/workflows/release-extension.yml` runs on the pushed tag.
   Its `plan` job asks what the engine's asks, with the same scripts: it refuses
   a tag that names another version than `vscode/package.json` has, a
   prerelease, a commit that is not on `main` and a manual run that was not
   started from the tag, waits up to sixty minutes for `Checks` and
   `Course checks` on the tagged commit, and refuses a commit whose checks
   failed or never ran. A commit that passed on `develop` does not wait. After a
   refusal over the checks, release the same tag with
   `gh workflow run release-extension.yml --ref extension-v2.1.0 -f tag=extension-v2.1.0`
   once the checks are green. The `release` job then takes the notes from
   `vscode/CHANGELOG.md`, packages the extension, publishes it to the Visual
   Studio Marketplace and to Open VSX, and creates the GitHub release with the
   package attached as `coursewright.vsix`, through the policy and the secret
   above. Re-running the workflow on the same tag is safe: both publishers skip
   a version they already have, and an existing GitHub release has its notes and
   package replaced. The release is not marked Latest, so the repository page
   keeps pointing at the engine.

The site serves the extension too, at
[coursewright.md/download/coursewright.vsix](https://coursewright.md/download/coursewright.vsix),
which is how a course author installs it while it is listed on no marketplace.
`site.yml` packages it on every push to `main`, in a job of its own that hands
it to the reusable `deploy.yml` every course calls, which carries nothing of the
extension itself, and builds it from the files at the `extension-v<version>` tag
that `vscode/package.json` names rather than from `main` itself. So the download
and the GitHub release carry the same files, and a change to `vscode/` on `main`
reaches neither until it is released. The rule that follows: a release that
changes anything under `vscode/` is an extension release too, with its tag.
Until the tag for the current version exists, the site packages `main` and the
deploy run carries a warning saying so.
