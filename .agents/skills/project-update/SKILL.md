---
name: project-update
description: Move a course that installs Coursewright as an npm package to a newer version, and do what npm install and npx coursewright upgrade cannot. Reads the changelog between the two versions and says what changes for this course, merges the release's changes into the workflows, marked blocks and skills the upgrade kept because the author edited them, carries over what the starter changed outside the upgrade's reach, fixes what new rules flag in course/, runs the checks, and commits at the points Phase A named. Phase A reads the release and proposes; Phase B installs, upgrades and lands the commits. Use for "update coursewright", "update the project to coursewright 2.1", "upgrade the course project", "coursewright bijwerken", "het project bijwerken naar coursewright 2.1", "de nieuwe versie van coursewright installeren".
compatibility: Requires the Coursewright CLI (npx coursewright), installed in a Coursewright project.
---

# Project Update

`npm install` moves the engine, and `npx coursewright upgrade` updates the files
the engine keeps in the project. This skill owns the judgement around the two:
what the release changes for this course, what becomes of the parts the upgrade
keeps because the author edited them, and what reaches the course only by hand.

## Input

An optional version, such as `2.1.0`; without one the target is the newest
release. A course whose dependency already moved, through a merged Dependabot
pull request or an `npm install` of the author's own, is taken from where it
stands: step 8 has nothing left to install, and the rest of the job is the same.

## Steps

### Phase A: Review and Propose (Writes Nothing)

1. **Preflight.** Run `npx --no-install coursewright --version`: it prints a
   version number when the Coursewright CLI is installed in this project, and
   fails when it is not. Without the CLI, stop and tell the author in one
   sentence that this skill needs it: `npm install` in a course project,
   `npm install coursewright` in a repository that has only the folder layout.

   The skill updates a course that installs Coursewright as a package, one whose
   `package.json` names `coursewright` among its dependencies. A project root
   that holds `cli/index.js` and `update-from-upstream.sh` instead is a course
   made from the 1.x template, a full copy of the tooling: stop, change nothing,
   and say that moving it to 2.0 is a migration, which
   `npx coursewright@beta migrate` carries out and the guide `migrating-to-2.md`
   describes. That course has no copy of the guide, since its own docs are
   1.x's: read it at
   `https://github.com/lars-derichter/coursewright/blob/main/docs/migrating-to-2.md`.

   `git status --porcelain` must be empty, so every commit of this run holds the
   update and nothing else. Otherwise ask the author to commit or stash first.

2. **Find the two versions.** `<from>` is the version the project's files came
   from: `version` at the top of `.coursewright-managed.json`, the release that
   last ran the upgrade, or the installed version, which step 1 printed, when
   that record does not exist yet. Each part in that record also carries a
   `version` of its own, the release it was last written from: a part the author
   edited keeps the version it had before the edit, which can be older than
   `<from>`. That per-part version is the base of its three-way merge in step 5;
   fetch it too when it differs from `<from>`, as step 3 fetches any version.
   `<to>` is the version the author asked for, or the newest release, which
   `npm view coursewright version` prints. Stop when `<from>`, the installed
   version and `<to>` are the same and `npx coursewright upgrade --dry-run`
   would add, update and remove nothing: the course is current. A `<to>` below
   the installed version is a downgrade; say so and ask before going on.

3. **Fetch both versions** into a fresh folder of the session scratchpad,
   `<scratch>`, running npm from the project root so the project's npm
   configuration applies:

   ```bash
   npm pack coursewright@<version> --pack-destination <scratch>
   mkdir <scratch>/<version>
   tar -xzf <scratch>/coursewright-<version>.tgz -C <scratch>/<version>
   ```

   `<old>` and `<new>` are the two folders `<scratch>/<version>/package` from
   here on. Each holds that version's `CHANGELOG.md`, `docs/`, `starter/`,
   `templates/` and `.agents/skills/`, and neither changes when Phase B replaces
   the installed package. A version npm cannot fetch but that is the installed
   one is copied instead, `cp -R <package> <scratch>/<version>/package`. Without
   `<new>`, stop: the install would fail the same way. Without `<old>`, go on
   and say in the proposal that the kept parts are compared two ways only.

4. **Read the release.** `<new>/CHANGELOG.md` runs newest first, one
   `## <version> (<date>)` section per release, its entries in one list or under
   `###` headings. Read every section from `<to>` down to, and not including,
   `<from>`, and sort the entries:
   - **Breaking**: the entry stands under the heading `### Breaking Changes` of
     its release, or opens with `**Breaking` in a release without that heading.
     Check each against this project: the key it names in `course.config.yml`,
     the command in a script or a workflow, the Node.js version `node --version`
     prints.
   - **Not this course's**: the entry stands under the heading
     `### For Work on Coursewright Itself`, or opens with
     `**For work on Coursewright itself` or
     `**For a course made from the 1.x template`, breaking or not. Leave it out.
     Any other bold lead-in, such as `**For the VS Code extension:**`, names
     whom the entry concerns: keep it when that is this author.
   - **A rule for course content**: a new `npx coursewright validate` warning, a
     frontmatter convention, an export behaviour. These come back in step 6.
   - **A setting**: a key in `course.config.yml` renamed or read differently, a
     new minimum Node.js version. Propose the edit.
   - **Sync**: anything that changes what a sync, push or pull writes or deletes
     on either side. It goes into the proposal as a notice; step 13 repeats it,
     and the sync itself stays with the author.

   A doc an entry links to is under `<new>/docs/`.

   **A major bump stops here first.** When `<to>` is a higher major version than
   `<from>`, read the breaking entries before any other, and put them to the
   author before doing any further work: what each breaks in this course, what
   it takes to fix, and the choice between `<to>`, the newest release of the
   current major when `npm view coursewright versions --json` lists one above
   the installed version, and not now. When the dependency already stands at the
   new major, say so: holding back then means installing the previous major
   again. Stop. Go on with the version the author picks, and from step 2 again
   when it is another one.

5. **Predict the upgrade.** `npx coursewright upgrade` keeps these current: the
   workflows under `.github/workflows/` that the starter has, whole; the block
   between the `coursewright:begin` and `coursewright:end` lines of `.gitignore`
   and of `AGENTS.md`; and the skills. It never touches `package.json`: the
   starter's scripts are the author's from the first day. A part the author
   never touched is replaced, an edited one is kept, a removed one stays out.

   Run `npx coursewright upgrade --dry-run`. With the installed engine it
   already names what the author changed: `Kept <part>: edited locally`,
   `Left out <part>: removed locally`, and `Left alone <file>` for a file
   without markers or with damaged ones. A kept part the release did not change
   since the last upgrade is a line of the report instead, under
   `kept as you edited it, not changed by a release since the last upgrade`.
   `npx coursewright upgrade --diff <part>` shows how the project's part differs
   from the one the installed release ships. Then list what the release changed
   in those same parts, with `git diff --no-index <old>/starter <new>/starter`
   and the same for `.agents/skills`, and give every part one line:
   - **Changed by the release, untouched here**: the upgrade replaces it.
   - **Changed by the release and kept**: the author's version stays and the
     release's change does not arrive. Propose the merge. For a whole file, a
     workflow or a skill's file,
     `git merge-file -p <project file> <old file> <new file>` prints the
     three-way result; for a block, write out the merged lines. A kept workflow
     matters most on a major bump: its `uses:` line goes on calling the previous
     major's workflow.
   - **Kept, unchanged by the release**: nothing to do. Say so in one line.
   - **Left out**: it stays out. Name what the release changed in it, in case
     the author wants it back.
   - **Left alone**: say why. `--force` appends the block to a file without
     markers; where the file already holds Coursewright's lines, the markers go
     around them by hand first.
   - **A skill whose name is taken**: a skill of the author's own under a
     shipped skill's name. It is left alone whole; name it and go on.

   In a project without `.coursewright-managed.json`, a part that is only older
   reads as edited: when it equals the copy in `<old>`, the difference is not
   the author's, and the plan takes the shipped part.

   Then what the upgrade never touches, because the file is the author's. Every
   other difference between the two `starter/` folders reaches the course by
   hand: `dependencies`, `devDependencies` and `engines` in `package.json`,
   `.github/dependabot.yml`, the editor and Prettier settings, `.env.example`,
   `CLAUDE.md`, and whatever changed outside the markers of `.gitignore` and
   `AGENTS.md`. The same goes for `templates/`, which the two guides in
   `context/`, `course/index.md` and `README.md` were copied from: diff
   `<old>/templates` with `<new>/templates` and carry a changed fact into the
   file that descends from it, without touching what the author wrote there.
   Propose each edit, and name the changes that do not apply here.

   `--force` is never the default. Offer it only when the author wants the
   shipped version of everything they edited or removed, and only beside the
   output of `npx coursewright upgrade --dry-run --force`, which names every
   edit it would discard and everything it would restore, skills included. For
   one part, `npx coursewright upgrade --take <part>` does the same to that part
   alone (a workflow's path, `.gitignore` or `AGENTS.md`; skills are not parts).

6. **Check the course against the new rules.** For each entry step 4 marked as a
   rule for course content, scan `course/` for what it now flags, the two root
   pages `course/index.md` and `course/LICENSE.md` included: `validate` applies
   to them only what holds for a page of the website. Propose the fixes, marked
   as the author's call: `course/` is theirs.

7. **Propose.** One report: `<from>` to `<to>` and what kind of bump it is; what
   changes for this course, breaking entries first; the table of parts from step
   5 with what the upgrade will do to each and the merge proposed for it; the
   edits by hand; the content fixes; the sync notices; the verification list
   from step 12; and the commit points: the dependency, what the upgrade wrote,
   then one commit per merge, by-hand or content concern.

   Adjust on request and stay in Phase A. Stop. Wait for explicit approval
   before starting Phase B.

### Phase B: Update and Verify (Only After Approval)

8. **Install**, unless the installed version is already `<to>`:

   ```bash
   npm install coursewright@<to>
   ```

   Name in the same command every package whose range step 5 found changed in
   the starter's `dependencies` (`npm install coursewright@<to> react@<range>`),
   so the peer dependencies resolve in one go. An `ERESOLVE` or `EBADENGINE` in
   npm's output names what else has to move: stop and tell the author when it is
   not in the plan. Confirm `npx --no-install coursewright --version` prints
   `<to>`, then commit `package.json` and `package-lock.json` now, before step 9
   writes to `package.json` as well.

9. **Upgrade.** Run `npx coursewright upgrade`, with `--force` only when the
   plan says so in as many words. Read the report against step 5: what it added,
   updated and removed, and every `Kept`, `Left out` and `Left alone` line. A
   line the plan did not predict is a finding: report it before going on. Commit
   what the command wrote, which on a tree that was clean before it is
   everything `git status --porcelain` lists: the workflows and blocks it named,
   the skills, and the two records, `.coursewright-managed.json` and
   `.agents/skills/.coursewright-skills.json`.

10. **Merge and carry over.** Apply the merges approved for the kept parts.
    `git merge-file <project file> <old file> <new file>` writes the three-way
    result into the project's file and leaves markers where the two sides
    collide: resolve them, and confirm
    `grep -nE '^(<{7}|\|{7}|={7}|>{7})' <file>` finds none. Edit a block between
    its markers in place. Then apply the by-hand edits, and run `npm install`
    when one changed a dependency step 8 did not carry. Run
    `npx coursewright upgrade` once more, without `--force`: a merged part still
    reads `Kept`, because it still differs from the shipped one, and will on
    every later upgrade; a part that took the shipped version reads as up to
    date, and this run writes that into `.coursewright-managed.json`. Commit,
    one concern each, the record with the part it belongs to.

11. **Fix the course.** Apply the content fixes approved in Phase A, then run
    `npx coursewright validate`. What the new version flags beyond the plan is
    reported and left for the author to decide; nothing in `course/` changes
    without their word. Commit per concern.

12. **Verify.** `npx coursewright check`, then `npx coursewright build`. The
    check ends its list with the managed files: it says they are current, kept
    parts included, or names what still lags. Anything that passed before the
    update and fails now is a regression: find the changelog entry behind it
    before touching the course.

13. **Report.** The commits that landed; what was merged, and what stays the
    author's version by their choice; the verification results; and what stays
    open: each sync notice from step 4, with the advice to run
    `npx coursewright status` before the next sync, a change that belongs in the
    Coursewright repository instead of here, and `git push`, which is the
    author's.

## Rules

- **Language.** The skill is English; report in the language the author writes
  to you in. Edits to `course/` and to the two guides in `context/` follow
  `context/writing-style.md`.
- **Engine files.** `<package>` is the folder the installed engine is in:
  `npx --no-install coursewright paths --json` prints it under `package`. After
  step 8 it holds the same files as `<new>`, with one difference: npm renames
  the shipped `starter/.gitignore` to `starter/.npmignore` when it installs a
  package, so that is the name to compare with there.
- Never run `npx coursewright sync`, `push`, `pull` or `status`, or any other
  command that talks to Canvas, and never read `.env`.
- Never edit a file under `node_modules/` or in `<package>`: the next install
  replaces it, so a fix it needs goes to the Coursewright repository.
- Commits only at the points Phase A named, files staged by name. Never
  `git push`.
- The upgrade can replace this skill's own file. Finish the run on the
  instructions it started with.
- Temp files go to the session scratchpad, never into the project.

$ARGUMENTS
