# Updating Your Project

A course installs Coursewright as an npm package, named in its `package.json`
like any other dependency. A new release reaches the course in two steps: move
the dependency, then let `npx coursewright upgrade` bring the handful of files
Coursewright keeps in your repository up to date with it. Your course itself is
never part of either step.

> [!TIP]
>
> Commit your own work before you update. Run `git status`: when it shows
> nothing to commit, the update lands in commits of its own and is easy to
> review or undo.

## Moving to a New Version

Move the dependency, to the newest release or to one you name:

```bash
npm install coursewright@latest
npm install coursewright@2.1.0
```

Then see what the upgrade would change, and run it:

```bash
npx coursewright upgrade --dry-run
npx coursewright upgrade
```

Commit what it changed, together with `package.json`, `package-lock.json` and
the two records it keeps: `.coursewright-managed.json` at the root and
`.agents/skills/.coursewright-skills.json`. Until you run it,
`npx coursewright check` warns, without failing, that those files lag the
installed version. [CLI Reference](cli-reference.md#upgrade) has every flag.

Everybody else who works on the course runs `npm install` after pulling that
commit. Until they do, the older release is still in their `node_modules/`, and
an upgrade with it would put the older files back. `npx coursewright check` says
so, and `upgrade` and `skills install` refuse:

```text
[upgrade] Coursewright 2.0.0 is installed, and this course asks for 2.1.0 (package-lock.json). Run `npm install`. Nothing in the project was changed.
```

## What Upgrade Keeps Current

The files a course gets from the starter fall into two groups. A few belong to
Coursewright as much as to you, and a new release may need to change them:

- the two workflows in `.github/workflows/`, which call the course checks and
  the GitHub Pages deploy in Coursewright's own repository;
- the block between the `coursewright:begin` and `coursewright:end` markers in
  `.gitignore` and in `AGENTS.md`;
- the skills in `.agents/skills/`, as `npx coursewright skills install` keeps
  them.

Those are what `upgrade` keeps current. It compares three versions of each part:
what the new release ships, what your project holds, and what the last upgrade
wrote, as recorded in `.coursewright-managed.json`.

- **A part you never touched** is replaced with the new release's version.
- **A part you edited** is kept and reported, and the release's change to it
  does not arrive. Merge it by hand, or let `/project-update` do it (below).
- **A part you deleted** stays deleted, in this upgrade and every later one.
- **A file without its markers**, or with damaged ones, is left alone and
  reported.

A kept part is reported loudly in the run whose release changed it, and as a
line of the report in every run after: until a release changes it again, there
is nothing new to merge. `--diff <part>` shows how yours differs from the
release's. `--take <part>` replaces that one part with the release's version,
and `--force` does it for every part and restores what you deleted; run either
with `--dry-run` first to see what it would discard. Everything outside the
markers and a workflow of your own are never touched, and neither is
`package.json`.

The other starter files are given once and never upgraded: the scripts in
`package.json`, `.editorconfig`, `.prettierrc.json`, `.prettierignore`,
`.gitattributes`, `.env.example`, `CLAUDE.md`, `.github/dependabot.yml` and
`.vscode/extensions.json`. That is a decision, not a gap: they are settings a
course makes its own, and nothing in a release depends on them. The same holds
for your content and everything that makes it a particular course: `course/`,
`context/`, `sources/`, `evaluations/`, `course.config.yml`, `README.md` and the
dependencies in `package.json`.

One thing in a release does lean on your scripts: the two workflows run
`npm run check` and `npm run build`, so keep both. A step of your own hung on
either, such as a `prebuild` script, runs in CI with it; a `package.json`
without one fails the workflow with a message naming the script.

## The First Sync after an Update

After an update from 2.0.0-beta.1 or older, the first `sync`, `push` or `pull`
of the whole course does two things once. It says so under "Once after an update
of Coursewright", and `npx coursewright status` says it beforehand.

- **It reads every page on Canvas**, one request each, where a sync otherwise
  reads only the pages that changed. The sync state gets a record of what each
  page says, which an older release did not keep. It is what tells a page that
  somebody opened and saved in Canvas's editor from one that somebody changed.
- **What was saved in Canvas before the update counts as changed there**, also
  when nobody changed a word in it: there was no such record to compare it with.
  The report names each one. A `sync` or a `pull` writes it into your file, in
  the layout a pull writes: another marker for a list, other line breaks. Look
  at `git diff` before you commit. When you edited the same page here since the
  last sync, it is a conflict, and the newest side wins it:
  `npx coursewright sync --conflict ask` asks for each instead.

## With an AI Assistant

`/project-update` runs the whole update and does what the two commands cannot.
It reads the changelog between your version and the new one and says what
changes for your course, breaking changes first; it proposes the merge for every
part the upgrade will keep because you edited it, and for what the starter
changed in files the upgrade never touches; then, once you approve, it installs,
upgrades, merges, fixes what the release's new rules flag in `course/`, runs the
checks and commits. See [AI Assistants](ai-assistants.md#project).

## Dependabot

The starter ships `.github/dependabot.yml`, so once your course is on GitHub,
Dependabot checks once a week and opens a pull request for each new release of
Coursewright and of the packages the website needs, with React and its MDX
bindings in one pull request because they move together. Merging one moves the
dependency and nothing else: pull the merge, run `npm install`, then
`npx coursewright upgrade`, and commit the result. Until you do,
`npx coursewright check` warns that the managed files lag the installed version.

## A New Major Version

A major version (2.x to 3.0) is the one that may break something in your course.
Its breaking changes are listed first in that version's section of the
[changelog](../CHANGELOG.md), under Breaking Changes, and `/project-update`
stops at them before doing anything else. The workflow callers name the major
line they call, `@v2` for every 2.x release, so a major upgrade replaces them
too; a caller you edited keeps calling the old line until you merge the change.
See [Hosting](hosting.md#setting-it-up) for what that tag means.

## Which Version You Are On

`npx coursewright --version` prints the version installed in `node_modules/`,
and `package.json` names the range your course accepts. The `version` at the top
of `.coursewright-managed.json` is the release that last ran
`npx coursewright upgrade`, so a difference between the two means it has not run
since the last install. Each part in the file has a `version` of its own, the
release it was last written from; a part you edited keeps the version it came
from until an upgrade writes it again. The [changelog](../CHANGELOG.md) lists
what each release changed.

## A Course Made from the 1.x Template

A course made with "Use this template" before 2.0 holds a full copy of the
tooling, its own `docs/` and its own update script, and none of this page
applies to it. Moving it to 2.0 is a migration, which `npx coursewright migrate`
carries out and [Migrating a 1.x Course to Coursewright 2](migrating-to-2.md)
describes.

Until it has migrated, do not run its `./update-from-upstream.sh` again. The
script merges the `main` branch of Coursewright's repository, and from 2.0 that
branch holds the package's own repository, which is not laid out as a course.
Nothing in the script notices. The merge puts the tutorial project in `starter/`
beside your course and replaces `package.json` and the deploy workflow with ones
that act on `starter/` or wait to be called, so `npm start`, `npm run build` and
the GitHub Pages deploy stop serving your course. If it has run, it made one
commit, "Import upstream updates from coursewright": undo that commit with
`git revert` before anything else. A 1.x course goes on working without updates.
