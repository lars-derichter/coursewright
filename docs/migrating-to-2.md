# Migrating a 1.x Course to Coursewright 2

A course made with "Use this template" before 2.0 is a full copy of the tooling:
`cli/`, `lib/`, `docs/`, the tests, the extension's source and an update script,
about four hundred files around your own course. From 2.0 a course holds only
itself and installs Coursewright as an npm package, the way a course made from
the starter does. `migrate` makes that move for you: it removes the tooling the
1.x template copied, brings in the starter's files, installs the skills, and
lists what it found you had changed, so you can carry it across by hand.

Your course is not part of the move. `course/`, `context/`, `sources/`,
`evaluations/`, `course.config.yml`, `.canvas-sync.json`, `.env` and your README
stay exactly as they are, and so does every file the 1.x tooling never shipped.
Nothing talks to Canvas, and the sync state is untouched, so the next sync picks
up where the last one left off.

> [!IMPORTANT]
>
> **Coursewright 2 is in beta.** The commands are:
>
> ```bash
> npx coursewright@beta migrate
> npx coursewright@beta migrate --apply
> ```
>
> The migrated course depends on the beta it was migrated with, at
> `^2.0.0-beta.N`, which npm also lets move on to later betas and to 2.0.0. When
> 2.0.0 is out, the commands are `npx coursewright@2 migrate` and
> `npx coursewright@2 migrate --apply`.

## Before You Start

- **Commit everything.** `git status` must show nothing to commit. The migration
  refuses to write in a tree with uncommitted changes, so that git holds your
  course exactly as it was and the migration is the only change to review.
- **Be on 1.10.0.** `migrate` knows what 1.10.0 shipped, file by file, and reads
  the release your course is on from `version` in its `package.json`. A course
  on an older 1.x release gets there with `./update-from-upstream.sh`, which is
  safe for as long as the `main` branch of Coursewright's repository holds
  1.10.0: during the 2.0 beta it does. Commit the update before you go on.
- **Do not run `./update-from-upstream.sh` once 2.0 is on `main`.** From then
  on, that branch is the package's own repository, and the script would merge it
  into your course without noticing; see
  [Updating Your Project](updating-your-project.md#a-course-made-from-the-1x-template).
- **Use Node.js 24 or later**, as 1.10.0 already required, and a terminal in the
  root of the course repository: the folder with `update-from-upstream.sh` in
  it.

## The Dry Run

Run the first command from the note above. It downloads Coursewright 2 into
npm's cache, reads your course, prints the whole plan and writes nothing. Run it
as often as you like.

It does not read `.env`, and does not load the custom commands listed in your
`course.config.yml`: those may well depend on the tooling it is about to remove.

The plan reads from top to bottom:

- **Remove the 1.x tooling**: every file 1.10.0 shipped that a course no longer
  holds, grouped by folder. `cli/`, `lib/`, `docs/`, `test/`, `scripts/`,
  `src/`, `export-styles/`, `templates/`, `vscode/`, `static/img/favicon.ico`,
  the tooling's own documents (`CHANGELOG.md`, `CONTRIBUTING.md`,
  `CODE_OF_CONDUCT.md`, `SECURITY.md`, `THIRD-PARTY.md`), its `LICENSE`, which
  covered the tooling and has none of its code left to cover,
  `docusaurus.config.js`, the update script and its configuration, the tooling's
  workflows and issue forms, a copied `.github/FUNDING.yml`, and
  `package-lock.json`, which the `npm install` afterwards writes anew. A folder
  goes only when the removal empties it; one that still holds a file of yours
  stays, and the plan names those files, or counts them per folder when there
  are more than a dozen.
- **Write from the starter**: the two workflows become the starter's callers
  (`course-checks.yml` and `deploy.yml`, a few lines each that run the steps in
  Coursewright's own repository), `AGENTS.md` becomes the starter's course
  edition, `.gitignore` becomes the starter's with the lines you had added kept
  below it, and the starter's settings files replace the 1.x ones you never
  edited. `.github/dependabot.yml` is new. The rules of the 1.x `.gitignore`
  that the starter has no use for (`dist/`, `*.vsix`, `.claude/settings.json`)
  go with it, except one that ignores a file in your folder right now: that rule
  is kept below the block too, and the plan says so, because without it the file
  would turn up in `git status` and in the migration commit.
- **package.json**: the tooling's scripts and dependencies go, the starter's
  come in (five scripts: `start`, `build`, `serve`, `check` and `format`), with
  `coursewright` itself, and yours stay. From then on the scripts are yours; no
  upgrade changes them. A script of yours that carries the name of one of the
  starter's is replaced by the starter's, and the plan names it with the command
  it had. A package still named `coursewright`, as the template left it, is
  renamed after the folder, because npm refuses a project that depends on a
  package of its own name. `clsx`, which the 1.x tooling installed and nothing
  in it used, stays only when your own code imports it.
- **The skills**: the set Coursewright 2 ships, installed over the 1.x copies,
  as `npx coursewright skills install --force` does, and a record of them. A
  skill 2.0 no longer ships, such as `/upstream-update`, is removed. A skill of
  your own is not touched, unless it carries the name of a skill Coursewright 2
  ships and 1.10.0 did not, `/project-update`: the shipped skill then replaces
  its files, and the plan lists it under the files to port.
- **Kept, as yours**, with notes on anything that needs a look: a theme or an
  export style of your own that `course.config.yml` names by its bare name, a
  workflow of your own that still runs `cli/index.js`, a README that is still
  the tooling's, and a file of yours that links to a tooling file that goes: the
  guides in `context/` that 1.x wrote link to `../docs/` and `../templates/`,
  which are in `node_modules/coursewright/` from now on.
- **To port by hand**: every tooling file you had edited, which the migration
  removes or replaces all the same, each with where that kind of change goes in
  2.0. See [Porting by Hand](#porting-by-hand).
- **Kept for you to decide**: an edited file that may well be yours, such as a
  replaced favicon, editor settings or the issue forms, and a settings file such
  as `.prettierrc.json` you changed. These stay where they are.
- **In git**: what the migration never touches, with the command for each: the
  `upstream` remote and the `last-upstream-merge` tag the update script used,
  and a pre-push hook that runs the 1.x CLI.

The last lines say how to apply the plan.

## Applying It

Run the second command from the note. It plans again, refuses if the tree is not
clean, and then carries the plan out. It never commits, never pushes and never
changes a git ref.

The end of its output is what to do next:

1. `npm install`, which installs Coursewright 2 and the website's dependencies
   into `node_modules/` and writes a new `package-lock.json`.
2. `npx coursewright check`, the pre-ship checks.
3. `npx coursewright build`, the website.
4. `npx coursewright hooks install`, when the course had the 1.x pre-push hook:
   that hook runs `node cli/index.js check`, which no longer exists, so until it
   is replaced every `git push` fails.
5. `git status` and `git diff`: review the change, port what was listed, and
   commit.

An apply that was interrupted, by a closed terminal or a crash, leaves a note in
`.git/` and a half-migrated tree. Run the same command again: it recognises the
note, accepts the uncommitted changes it made itself, and finishes, with the
list of what to port by hand that the first run never got to print. It accepts
no other uncommitted change: when the tree also holds one that is not the
migration's own, an edit of yours made since, it refuses and names the files,
and goes on once they are committed, stashed or restored. Undoing the half
migration instead, as [Going Back](#going-back) describes, makes the next run
start afresh. A second run after a finished one refuses, because it finds a
Coursewright 2 project.

## Porting by Hand

Everything in this section is listed by the migration when it applies to your
course. Git keeps every removed file: before you commit, `git show HEAD:<path>`
prints your version of it, and afterwards `git show <commit>~1:<path>`, with the
migration commit for `<commit>`. When the course still has the
`last-upstream-merge` tag, `git diff last-upstream-merge HEAD -- <path>` shows
what you changed against the release you last merged, before you delete the tag.

- **Commands you added to `cli/index.js`.** A course registers commands of its
  own through `commands:` in `course.config.yml`: a file of yours, inside the
  project, that exports `register(program, api)`. They run as
  `npx coursewright <name>` like the built-in ones. See
  [Custom Commands](customisation.md#custom-commands). A change to the CLI's own
  behaviour belongs in Coursewright itself: open an issue.
- **An edited `docusaurus.config.js`.** A project with a `docusaurus.config.js`
  of its own uses it instead of the one the package ships. Start it from the
  package's, and change what you changed before:

  ```js
  const { createConfig } = require('coursewright/docusaurus');

  module.exports = createConfig(__dirname);
  ```

  See [Website](cli-reference.md#website). The 1.x file loaded the plugins and
  styles from `./src/` and `./lib/`, which are gone, so it cannot be kept as it
  was.

- **Components and styles of your own under `src/`.** They stay, and the site
  still finds them: Docusaurus reads `src/` in the course folder, so an
  `@site/src/components/...` import in a page keeps working. An edit to
  Coursewright's own `src/css/custom.css` or a built-in theme goes in a theme of
  your own instead, named by its path in `theme:`; see
  [Colour: The Theme](customisation.md#colour-the-theme).
- **`clsx`.** The 1.x template installed it, and a component of yours may import
  it without your `package.json` ever naming it. The migration keeps it as a
  dependency when a file of yours imports it, and drops it otherwise. A
  component it missed fails the build with "Can't resolve 'clsx'":
  `npm install clsx` fixes that.
- **A theme or export style of your own.** 1.x found `theme: my-theme` in
  `src/css/themes/my-theme.css` and `export.style: mine` in
  `export-styles/mine/`, because those folders were part of the course. In 2.0 a
  bare name is a built-in in the package, so name your own by its path:
  `theme: src/css/themes/my-theme.css`, `style: export-styles/mine`. The dry run
  says so when it applies. An edit to a built-in export style goes in an export
  style of your own, or in the overrides in `sources/export-style/`; see
  [Layout: The Export Style](customisation.md#layout-the-export-style).
- **The Thomas More theme and export style.** 1.x shipped them as built-ins,
  `theme: thomas-more` and `export.style: thomas-more`; Coursewright 2 does not.
  A course that names either keeps the copy it has, edits and all, in
  `sources/thomas-more/` (`theme.css` and the folder `export-style/`), and the
  migration points the two keys at it. See
  [A Theme and Style from a Folder](customisation.md#a-theme-and-style-from-a-folder).
- **Edited skills.** A shipped skill you had changed is replaced by the version
  Coursewright 2 ships. Carry your change across, or keep your version under a
  name of your own, which no update ever touches. A skill 2.0 no longer ships is
  kept when you had edited it; delete it if you have no use for it.
- **Edited workflows.** The two 1.x workflows become callers whatever you had
  changed in them, because the 1.x versions run the 1.x CLI. A step of your own
  goes in a workflow of your own beside them. A workflow of your own is kept;
  the dry run names one that still runs `cli/index.js` or the update script. See
  [Hosting](hosting.md#setting-it-up).
- **`AGENTS.md`.** The 1.x template copied the tooling's own guide, and the
  update script never touched it again. The starter's course edition replaces
  it. A version no 1.x release shipped is listed: carry your own guidance across
  outside the block between the `coursewright:begin` and `coursewright:end`
  markers, which `npx coursewright upgrade` keeps current.
- **The pre-push hook.** `npx coursewright hooks install`, after `npm install`,
  replaces it with the one the package ships.
- **The update script's leftovers.** Delete the remote and the tag once you no
  longer want them: `git remote remove upstream`,
  `git tag -d last-upstream-merge`.

## The VS Code Extension During the Beta

The extension download on [coursewright.md](https://coursewright.md/) is the
1.10.0 extension, which supports engines below 2.0.0 and warns, in a migrated
course, that the project's Coursewright is newer than it supports. Every beta's
release on [GitHub](https://github.com/lars-derichter/coursewright/releases)
carries the extension for that beta, as `coursewright.vsix` under **Assets**.
Download the one of the beta your course was migrated with, and install it:

```bash
code --install-extension coursewright.vsix
```

or choose **Install from VSIX…** in the Extensions view's `…` menu. That needs
the `code` command on your path; see [As a Download](vscode.md#as-a-download).
If the Extensions view also lists an older copy named `local.coursewright`,
installed from a checkout of the repository, uninstall it, as
[Moving from the Local Install](vscode.md#moving-from-the-local-install) says.

The Extensions view then shows it as version 2.0.0-beta.1, the same number
`npx coursewright --version` prints in the migrated course: from 2.0 the
extension carries the version of the Coursewright release it was built with.

## Committing

Commit the migration as one commit of its own, once `npx coursewright check` and
`npx coursewright build` pass and you have ported what was listed:

```bash
git add -A
git commit -m "Migrate to Coursewright 2"
```

`git add -A` stages the deletions with the rest. Check `git status` first for
anything that should not be in the commit; `.env`, `node_modules/` and `build/`
are ignored by the new `.gitignore`, and so is every file the 1.x one kept out
of git. The two records the migration wrote, `.coursewright-managed.json` and
`.agents/skills/.coursewright-skills.json`, belong in the commit: they are how a
later `npx coursewright upgrade` tells your edits from its own.

The workflows call Coursewright's at `@v2`, a tag in Coursewright's repository;
during the beta it points at the newest beta. The GitHub Pages setting needs no
change: the deploy still runs on every push to `main`.

From here on, the course updates like any course that installs Coursewright; see
[Updating Your Project](updating-your-project.md).

## The First Sync Afterwards

In a course that syncs with Canvas, the first `npx coursewright sync` or `pull`
after the migration does more than the ones before it. Coursewright 2 keeps a
publish state for every module and every item, which 1.x did not, and that first
run takes it from Canvas: it writes `published: true` or `published: false` into
nearly every file, and publishes or unpublishes nothing on Canvas. Run it once
the migration is committed, so the two changes stay apart, read what it changed,
and commit that too.

From that run on, the website and the exports leave out what is unpublished on
Canvas, a whole module included. Until then they are what they were.
[The First Run Takes the Publish State from Canvas](user-guide.md#the-first-run-takes-the-publish-state-from-canvas)
describes the run, and what a `push` before it does.

That first run also reads every page on Canvas once, and a page that somebody
saved in Canvas since your last sync comes down once, also when no word in it
changed:
[The First Sync after an Update](updating-your-project.md#the-first-sync-after-an-update)
says why.

## Going Back

Git is the way back, and nothing else is needed.

- **Before you commit**: `git reset --hard` restores every file the migration
  changed or removed, and `git clean -fd` removes the files it added. The tree
  was clean when it started, so that removes nothing of yours. Then `npm ci`
  puts back the 1.x `node_modules/`.
- **After you commit**: `git revert <commit>` undoes the migration commit in a
  new commit, which is the safe choice once it is pushed. Then `npm ci`.
