# Tests

The project uses the built-in
[Node.js test runner](https://nodejs.org/api/test.html) (`node:test` +
`node:assert`). One test runs somewhere else: the extension-host smoke test
boots a real VS Code. `@vscode/test-electron` downloads that editor and
`@vscode/vsce` packages the extension for it, and those two are the only test
dependencies in the project.

## Running Tests

```bash
npm test
```

```bash
npm run test:vscode
```

```bash
npm run test:export
```

```bash
npm run test:pack
```

The first is every test in `test/`, the
[checks on this repository's own files](#checks-on-this-repositorys-own-files)
included. The second is the
[extension-host smoke test](#the-extension-host-smoke-test) and is deliberately
not part of `npm test`: its first run downloads about 130MB of VS Code. The
third is the [export smoke test](#the-export-smoke-test), which needs pandoc and
Typst, so `npm test` cannot depend on it either. The fourth is
[the pack test](#the-pack-test), which installs from the npm registry and so
needs the network.

### Checks on This Repository's Own Files

`test/repository/` holds the tests that read this repository's files rather than
run its code: the docs, the skills, the workflows, the templates and the
starter. They run with `npm test` like every other test.

Until 2.0 they were a suite of their own, `npm run test:template`, named
`*.check.js` so the `test/**/*.test.js` glob did not reach them. A course made
from the 1.x template carried this whole repository, `test/` included, and
replaced exactly the files those checks read, so they had to stay out of the
`npm test` a course ran. A course made from the starter has no `test/` folder
and runs none of the tests here, which left the split nothing to protect.

Thirteen files are in there. `setup-integrity.test.js` holds the wizard's
pristine-detection checks: it is what catches `starter/context/writing-style.md`
drifting from `templates/writing-style-en.md`, which would make
`npx coursewright setup` refuse to install a template into a fresh project.
`docs-labels.test.js` walks every tracked markdown file, the tutorial included,
and holds each "Coursewright:" label to the extension manifest.
`workflow-permissions.test.js` pins the token permissions of every workflow in
`.github/workflows/`. It also holds the starter's callers in
`starter/.github/workflows/` to the reusable workflows they run: the file, the
inputs, the permissions it asks for, and the ref, `@v2` for a starter that
installs `^2.0.0`, which `docs/hosting.md` has to name too, and it pins the
concurrency group that keeps deployments one at a time and in order. Nothing
runs those callers here, so this is the only check they get before a course
pushes. `skills-frontmatter.test.js` holds every shipped skill to the
frontmatter [Writing Your Own Skills](writing-skills.md#the-shared-template)
prescribes, and `skills-paths.test.js` holds the same folders to the path rules
on that page. `skill-commands.test.js` holds every `npm run` script a skill
names to the starter's `package.json`, and every `npx coursewright` command to
the commands the CLI registers, with a `coursewright@<spec>` that has to resolve
to the version about to be published. `template-links.test.js` resolves every
link in the context templates as if the template sat in a project's `context/`,
with this checkout standing in for `node_modules/coursewright/`, which is where
those links are written for. A link into that folder, from a template or from
the starter's own markdown, also has to land on a file `npm pack` carries:
lychee checks the starter's links against the whole repository, which holds
files the package does not. `workflow-scripts.test.js` runs the step of the
shared workflows that checks a course's `package.json` for the scripts they run,
and holds the starter to them. `api-docs.test.js` holds the public API to
[The Package's API](customisation.md#the-packages-api) and
[The Course Tree](customisation.md#the-course-tree), both ways: every entry
point, every member a custom command's `api` holds and every field `scanCourse`
returns is named there, and nothing the code lacks. `export-job.test.js` holds
the `export` job of `test.yml` to a leg on the oldest pandoc an export accepts,
and to running every test file that skips without pandoc.
`starter-published.test.js` holds every module, subsection and item of
`starter/course/` to a `published: true`, because the tutorial would otherwise
reach Canvas hidden. `release-wording.test.js` holds the wording of the tracked
files that end in `.md`, `.yml`, `.yaml`, `.js` or `.json`, the tests, generated
records and the file of its own rules aside, to the version in `package.json`,
by the rules in `scripts/release-wording.js`: what is true of one prerelease
alone passes until the commit that ends it.
[Releasing](contributing.md#a-stable-release) says how that list is worked
through. `github-links.test.js` holds every link to a file of this repository on
GitHub, `…/blob/main/docs/first-course.md`, to a file in the tree: such a link
is for a page that is read elsewhere, and lychee runs offline and passes it
unread.

A new test that reads one of those files, rather than exercising code, goes
here.

Every job in `test.yml` is guarded by
`if: endsWith(github.repository, '/coursewright')`. A course made from the 1.x
template carried a copy of that workflow, which ran the template suite against
the very files the author is told to replace and mailed them the failure.
Matching the repository name rather than the whole `owner/name` is what keeps a
fork working: a contributor's fork keeps the name, a course does not. A course
made from the starter has no copy at all. It calls this repository's
`course-checks.yml` and `deploy.yml` through `workflow_call`, from two callers
the starter ships, and `course-checks.yml` asks about the course rather than
about the tooling: `npx coursewright check` and `npm run build`. That one is
ungated, so a break in it fails here before every course runs it.

The `test` job runs on two Node versions: 26, the one `.node-version` pins, on
Linux and Windows, and 24, the floor `engines` in `package.json` promises, on
Linux alone. Nothing else checks that floor, and what changes between Node
versions is the language and the standard library rather than the platform, so a
Windows leg on 24 would double the slowest job for nothing. `test.yml` also runs
on a pushed release tag (`v1.10.0`, never the moving `v2` that courses call the
reusable workflows at), which gives the commit `release.yml` publishes a result
of its own. The release asks how the checks of its commit ended and refuses one
without a green run, as
[What the Workflows Do](contributing.md#what-the-workflows-do) says.

The glob in that script is double-quoted (`"test/**/*.test.js"`), and it has to
stay that way. npm runs scripts through `cmd.exe` on Windows, and cmd does not
strip single quotes the way `sh` does, so the single-quoted form arrives at
`node --test` with its quote characters still attached and matches nothing. Node
does not call that an error: its guard for a run that matched no files is
skipped whenever the pattern contains glob magic, and the `*` still counts as
magic inside quotes that have made the whole string literal. So the suite
reports `tests 0`, exits 0, and passes on Windows without running a single test.
Both shells strip double quotes, which is what makes that form the portable one.

`scripts/check-test-glob.js` runs as `pretest` and holds the line: it globs the
same pattern, checks that the `test` and `pretest` scripts still spell it
identically, and fails the run when the pattern matches implausibly few files.
The mistake is loud instead of silent, on a developer's machine as well as in
CI.

The script also loads `test/helpers/temp-guard.js` into every test file
(`--require`). It keeps a list of the folders the file makes with `fs.mkdtemp`
and its two siblings, and fails the file when one is still there as its process
ends, naming each. It counts what the tests themselves made, so another program
that writes to the temp directory cannot fail a run, and neither can a command a
test starts as a process of its own. A file run on its own with `node --test` is
not checked.

## Test Structure

Tests live in `test/` and mirror the layout of the source directories they
cover: `test/canvas/` for `lib/canvas/`, `test/cli/` for `cli/` (and
`test/cli/canvas/` for `cli/canvas/`), `test/config/` for `lib/config/`,
`test/convert/` for `lib/convert/`, `test/export/` for `lib/export/`,
`test/paths/` for `lib/paths/`, `test/sync/` for `lib/sync/`, `test/plugins/`
for `src/plugins/`, `test/project/` for `lib/project/`, `test/scripts/` for
`scripts/`, `test/skills/` for the helper scripts under
`.agents/skills/*/scripts/`, and `test/vscode/` for the bundled VS Code
extension. Each file is named after what it covers, e.g.
`test/convert/course-scanner.test.js` or `test/cli/canvas/push-helpers.test.js`.

Six places break that pattern. `test/repository/` holds
[the checks on this repository's own files](#checks-on-this-repositorys-own-files),
which cover no one source directory. `test/paths/` also holds
`project-root.test.js` and `thin-project.test.js`, which cover one question
across `cli/` and `lib/` instead of one directory: which folder is the package
and which the course project. `test/helpers/` holds no tests: it is the shared
`canvas-mock.js`, which stands in for the Canvas API over `fetch`;
`prettier-config.js`, which gives a temporary course tree the same Prettier
settings the repo has, so a write in a test formats the way it does in
production; `points-cases.js`, the table of `--points` spellings that the CLI's
reader and the extension's copy of its rule are each held to in their own test;
`canvas-modules-fake.js`, a Canvas that keeps its modules and items;
`canvas-course-fake.js`, the same with pages, assignments and files behind them,
which `test/canvas-fake.test.js` holds to what a Canvas sandbox answered;
`canvas-from-course.js`, the Canvas course behind a sync state, made from it and
its `course/` tree; `publish-course.js`, a synced course with one item of every
type and a publish state on both sides; `first-sync.js`, a script rather than a
helper, described below; `resaved-course.js`, a synced course whose bodies are
recordings of a save in Canvas's editor; `files-course.js`, a course folder with
an empty Canvas course beside it; `sync-fuzz.js`, the random courses of the
planner's invariant test and the random numbers of both; and
`line-ending-twins.js`, three copies of the starter that differ in their line
endings alone (LF, CRLF, and CRLF with a byte order mark), which
`test/line-endings.test.js` holds to the same answers. `test/vscode/host/` holds
no `*.test.js` either, because nothing in it runs under `node --test`: it is the
extension-host smoke test, whose files are a launcher, the cases that run inside
VS Code, and an empty extension manifest. `test/export/smoke/` is the same kind
of thing for the [export smoke test](#the-export-smoke-test): one script, run by
`npm run test:export`, and `test/pack/` for [the pack test](#the-pack-test), run
by `npm run test:pack`. And `test/source-hygiene.test.js` and
`test/release-hygiene.test.js` sit at the root because each covers the whole
project rather than one directory: the first the source tree, the second the
version number every release has to carry into three manifests at once, and what
the npm package carries. That last part reads `npm pack --dry-run`: the `files`
whitelist, the dependencies against the `require`s in the packed code, and the
links in the packed docs and templates that lead out of the package. None is
allowed: a packed page that links to a file the package leaves behind fails, and
so does an installed template that links into a folder a course does not have.
`test/line-endings.test.js` sits there for the same reason: it holds the sync,
`setup`, the export, `split-item` and the scanner alike to the twins above. So
does `test/gfm-fixture.test.js`, which renders
`test/fixtures/every-gfm-construct.md`, one page with every GitHub Flavored
Markdown construct a course uses, three ways: through the website's markdown
pipeline (the Docusaurus compiler with the project's plugins, rendered by React
without the theme's components), through the Canvas converter, and through the
export's pandoc call to the Typst a PDF is compiled from. It makes one assertion
per construct per output, and a construct an output lacks is a `todo` test named
by its finding. The export half skips, saying so, where pandoc is missing.
`test/fixtures/` holds that page and an empty git configuration, and no tests. A
test that needs a git repository makes it with `gitInit` from
`test/helpers/git-init.js`, which turns git's background maintenance off in that
repository. A file that requires that helper runs git without the configuration
of the machine, so no test signs its commits because you sign yours.

Two files in `npm test` build a site with Docusaurus, at about 20 seconds a
build. `test/site/bundle-secrets.test.js` builds a small project with an
unpublished page, file and module, after which it searches every file under
`build/` for their names and for the folders of the machine.
`test/site/output-search.test.js` builds three: two with the guards of the site
configuration switched off on purpose, which the search after the build has to
stop, or with `--allow-leaks` to warn about, and one with a navbar item that
leads to an unpublished page, which it has to warn about.

Coverage spans the config layer (`lib/config/`), the conversion layer
(`lib/convert/`), the export layer (`lib/export/`), the reconcile engine
(`lib/sync/`), the Canvas HTTP client and helpers (`lib/canvas/`), CLI command
helpers (`cli/`), the Docusaurus remark plugins (`src/plugins/`), and the local
VS Code extension (`vscode/`). `test/sync/` is the largest of these, with one
file per stage of the engine: `gather`, `fingerprint`, `plan`, `apply-plan`,
`canvas-write`, `local-write`, `rename-detect` and `state`, plus
`apply-embedded-files` and `apply-file-items` for the two write paths that need
a filesystem. Tests that exercise filesystem behaviour (`course-scanner`,
`merge-items`, `split-item`, `renumber`, `pull-command`) create a temporary
directory with fixture files and clean it up afterwards. The export tests stay
CI-safe by never spawning pandoc or Typst: `preflight` takes an injectable exec,
and the rest operate on strings. The exceptions run pandoc with the reader and
the filters an export uses, through `test/helpers/pandoc.js`, and skip when
there is none: `filter-tables.test.js`, `page-content.test.js` (what a page's
own text becomes, and every way it could try to hand code or a file to pandoc
and Typst) and the export half of `test/gfm-fixture.test.js`.

`node test/helpers/first-sync.js <project>` shows what a first `sync` and a
first `pull` would do to a real course, without a request. It copies the
project's `course/` and `.canvas-sync.json` to a temporary folder, builds a fake
Canvas from them with a publish pattern that `--seed` picks, runs both commands
on the copy, and prints what each said, which files it wrote and whether
anything but their publish state changed. It reads no `.env` and writes nothing
in the project. `--synthetic` makes up a sync state for a project without one,
which is how `test/sync/first-sync.test.js` runs it on the starter.

`test/sync/plan-invariants.test.js` is a property test rather than a table of
cases. `test/helpers/sync-fuzz.js` builds a course from a seed: flat modules and
modules with subfolders, started on either side, the sync state kept, short of
two rows or emptied, then up to three edits on Canvas or here, and a publish
state for every module and item, recorded in the sync state or not. The test
plans each course under every command crossed with the prune flags and `-m`,
checks the invariants the helper lists (no delete without its prune flag, no
create for a pair already unlinked on both sides, nothing written into a module
the plan deletes, no two writes to one path, a dropped row counted as one and
none two subfolders deep, the same plan for the same input in any order, no
create or delete under `-m` that the whole-course run does not plan, nothing
published or unpublished on Canvas for a pair without a recorded state, no plan
that differs in anything else for having a publish state), then applies one plan
to the stateful Canvas fake (`test/helpers/canvas-modules-fake.js`) and plans
again, which has to plan nothing. Every delete the run reports has to have taken
the item and its row, wherever a reorder of the run had put them. After a `push`
it also compares the order of the linked items on the two sides: a push leaves
alone a module that looks reordered on Canvas, so there an empty second plan
does not show that the first run got the order right. The seeds are fixed, so a
failure names the one that reproduces it: 1 to 60 (`RANGE`), and the witnesses,
the seeds beyond that range that reproduce a finding the range does not reach.
The run starts no server and waits on no timer, so how long it takes depends on
the machine and its load alone, and no figure for it is given here. Where
today's planner breaks an invariant, one predicate per known defect, named by
its finding id, sets exactly that case aside; anything else fails.
`test/sync/known-violations.test.js` holds one directed test per defect in the
smallest course that shows it, marked `todo`: each runs and fails without
failing the suite. `node:test` says nothing when a `todo` test starts to pass,
so the tests are declared through `test/helpers/known-defect.js`, and the last
test of the file fails as soon as one of them passes, or stops before the
assertion that states its finding. The fix of a defect therefore turns its test
into an ordinary one and removes its predicate in the same commit.

`test/sync/file-lock-fuzz.test.js` does the same for the lock of a file. Three
binaries that pages embed and file items wrap go through a run and then four
rounds of edits here and in Canvas, each with a `push`, a `sync` or a `pull`.
After each it checks that the run opened no file on Canvas without a file item
that says `published: true`, or an unpublished one that had it closed and is on
it no longer, that a file an upload opened was locked in the next request when
the run left it closed, that no file a file item here is on is called unused or
deleted, that it closed a file only for a file item here that does not say
`published: true`, that a file a page was given holds the bytes it has here,
that the dry run before it asked Canvas nothing that the run does not, gave up
on no item halfway and named the same files under the lines about a lock, that a
line of it that hangs on what is in a locked file came true when the file had
those contents and only then, that `status` wrote nothing and has the lines of
the dry run of a `sync`, and that after a `sync` the file items on one file have
the state of that file. A run in which Canvas refuses a write or does not answer
one is left out of the comparison with its dry run, because only the answer to
the write says so. Then the same courses go through runs in which Canvas refuses
a lock, each followed by one in which it does not, and that one has to close
every file the first left open. And they go through runs that die at one of
their first eight writes, just after Canvas carried it out, each followed by the
same command run whole, and the two together may do no more than one run may.
Another variant loses something: the run before dies as it sends a write that
Canvas never gets, or at a read between two writes, or it gets no answer to a
`POST` that Canvas carried out and goes on. When the lost answer was that of an
upload which made a file, and the run after closes that file, the sync state has
to have said where it went. What the report of a run says is held to Canvas for
one that failed as well. In a variant of its own somebody opens and renames a
file in Canvas whose file item then goes to another binary, and in another a
colleague locks a file of their own in Canvas in the place of the binary of a
new file item, or of one that goes there and that the author may publish in the
same run, or throws away a page, which the next run makes again.

Three variants draw what those edits come to in no seed, or in one of hundreds.
Somebody opens the file of an unpublished file item in Canvas while its contents
change here, a page comes to show a binary in whose place a locked file is, or
an unpublished item leaves a file that no page shows and a published one comes
to it. The same edits go through a run that was cut between an upload and its
answer, with a `status` and a dry run right after the cut, and through a run and
its previews that Canvas refuses one kind of read, followed by one that it
answers: where the refusal fails the run, the preview has said that it could not
read or ask. Three changes to a preview passed 500 seeds before these were
drawn: no section for a file left open, a condition turned round, and a lock
that an upload took off.

Five seeds from beyond the range that failed once run as tests of their own,
each in the variants that it failed in, so a failure names the seed at once.

`test/sync/hand-move-fuzz.test.js` covers what neither of the two moves: a page
and its image, carried to another module in the editor or with `git mv`. A seed
is three modules whose pages show images of two names and four contents, so a
page often lands beside an image of its name. Each of three rounds moves pages,
adds one or changes an image, locks files in Canvas, runs a `pull`, a `sync`, a
`status`, a push for one module, a push that dies before a write arrives, or
nothing, and then pushes. After the push every page has to show the bytes its
link leads to here, a locked file has to be locked still, no file here may have
changed, and a second push has to send nothing.

## Manual End-to-End Checks

Some paths need the real pandoc/Typst toolchain (and, for the sidebar, VS Code),
so they are verified by hand rather than in the automated suite. The
[export smoke test](#the-export-smoke-test) covers a whole-course PDF and DOCX
export; everything below is the rest:

- `npx coursewright export --sample -f pdf` and `-f docx`: the style sample
  renders.
- `npx coursewright export --sample -f pdf --style <folder>`, with a copy of
  `export-styles/generic/` in the course whose heading colour you changed, then
  the same with `theme:` pointing at a copy of `src/css/themes/github.css` with
  another `--cw-heading`: style and theme change the output independently.
- `npx coursewright export -m 01-getting-started`: a module with alerts, a
  discussion, an SVG file item, an external URL, a subfolder and a file item
  inside a subsection renders as one document.
- `npx coursewright export -m 01-getting-started -f md`: the same module as one
  plain markdown file. Alerts are still `> [!NOTE]` blocks, images are down to
  their alt text, and file items read as `Attachment:` lines.
  `grep -nE ':::|\{#|/Users/|<!--' exports/01-getting-started.md` returns
  nothing. A bare `---` does turn up, because the tutorial teaches horizontal
  rules and shows frontmatter inside code blocks, so do not grep for it.
- The two-step TOC flow: `npx coursewright export-toc`, delete some lines, then
  `npx coursewright export --toc exports/toc.md`.
- `npx coursewright export --flagged` after setting `export: true` on a few
  items.
- VS Code: multi-select several items in the sidebar and export them together.
- The `/export-style-init` and `/export-style-update` skills: derive or tweak a
  style and confirm the regenerated sample reflects it.

## Manual Sync End-to-End Checklist

> [!WARNING]
>
> Every step here writes to a real Canvas course, and several of them delete
> content Canvas cannot bring back. Use a disposable course with no students in
> it, and read [Backing up a Canvas course](backups.md) before you start.

The checks above are one command each. This one is a sequence: it walks the
reconcile engine end to end against a live Canvas instance, and each step leaves
the course in the state the next one assumes. Point `.env` at the disposable
course, and run it from a scratch clone so its `.canvas-sync.json` never lands
in the real tree.

"Clean" below means the run planned no actions, exited 0 and left
`.canvas-sync.json` as it was: `git diff` on it shows nothing.

1. **Empty both sides.** `npx coursewright reset-canvas --dry-run`, then
   `npx coursewright reset-canvas`, then `npx coursewright reset-sync-state`.
   The dry run counts what it would delete (so many modules, pages, assignments
   and files) and deletes nothing; the only content it names one by one is the
   quiz-backed assignments it is skipping, the New Quizzes it is not, and any
   assignment carrying submissions or whose submission state Canvas would not
   say. The real run empties the course and exits 0; a declined confirmation, or
   an input stream that ends without answering, deletes nothing and exits 1.
   Only the name of the course confirms, typed or piped. `reset-canvas` leaves
   `.canvas-sync.json` alone, which is why the third command is not optional.
2. **First push.** `npx coursewright push`. Every module and item is created,
   and `.canvas-sync.json` comes back with a row per item. No first-push
   confirmation appears: that question only fires on a course that already holds
   content.
3. **The no-op quartet.** `npx coursewright push`, then `status`, `sync` and
   `pull`. All four clean, nothing written on either side, `git status` quiet
   under `course/`. This is the round-trip drift check: what Canvas's own editor
   rewrites on the way in has to be absorbed by the fingerprint rather than
   reported as a change.
4. **Exact rename.** Rename one item's file by hand, leaving its bytes
   untouched, then `npx coursewright sync`. One `rekey-base`, no Canvas write,
   the module item id unchanged.
5. **Probable rename.** Rename a second item's file _and_ edit its body, keeping
   its `title:`, then `npx coursewright sync`. Non-interactively the pair is
   reported and parked: nothing deleted, nothing created, exit 0. Answering `y`
   in a terminal re-keys the row and pushes the edit in the same run.
6. **Conflict, once per policy.** Edit one page here and the same page in
   Canvas, sync, then make the pair of edits again before each following run.
   - `--conflict newest`: both timestamps are printed and the newer side wins.
   - `--conflict local` and `--conflict canvas`: the named side wins, unasked.
   - `--conflict ask -y`: the item is skipped, the report names the remedy, and
     the run exits 1.
7. **Embedded files.** Starting from a page that embeds `_files/x.png`:
   - **Add**: `npx coursewright push` uploads the binary and repoints the
     reference at the Canvas file.
   - **Edit**: change the binary's bytes in place. The push runs off the binary
     alone, with no edit to the page, and the run after it is clean. Whether
     Canvas keeps the file id or hands back a new one is Canvas's business:
     nothing here bets on either, so do not fail the step on the id.
   - **Share**: add a file item whose binary is byte-identical to the embedded
     one and goes up under the same name, which is what Canvas deduplicates on,
     so both state rows end up carrying one file id. Delete the file item and
     run `npx coursewright --verbose push --prune-canvas`: the module item goes,
     the Canvas file stays, and the verbose log names the row still holding it
     (the ordinary report does not). Drop the page's reference too, and the next
     whole-course prune sweeps the file and removes its row.
   - **Rename a file item's binary**: rename the binary under `_files/` and
     point the file item at the new name, then `npx coursewright push`. The
     upload comes back under a new file id, so the push recreates the module
     item in place and removes the old one, which leaves a gap in the module's
     positions that Canvas never closes. Add a new item after the file item, and
     one at the end of the module, and push again: the Canvas module lists the
     items in the local order, and the next `npx coursewright status` is clean.
8. **Kill recovery.** Add six new pages, then
   `node cli/index.js sync & sleep 8; kill -9 $!` (kill node itself, not an
   `npx` wrapper). Rerun `npx coursewright sync`: it duplicates at most the one
   action that was in flight when the kill landed. Every action that completed
   was saved as it landed, so its Canvas object is recognised instead of created
   a second time.
9. **Reset the state, then adopt.** `npx coursewright reset-sync-state`, then
   `npx coursewright status`, then `npx coursewright push`. `status` (like
   `sync`) refuses each module holding items on both sides and exits 1. `push`
   pins a direction instead: it adopts every item by type and title, compared
   trimmed and case-folded rather than byte for byte, and the Canvas page and
   assignment counts come out unchanged. A duplicate here is an adoption bug.
10. **Restore.** Put the disposable course back to whatever it is meant to hold,
    and confirm the real repository is untouched.

## Writing New Tests

- Create a `*.test.js` file in the matching `test/` subdirectory.
- Use `describe`/`it` from `node:test` and assertions from `node:assert/strict`.
- The test runner discovers all `test/**/*.test.js` files automatically.
- A folder in the temp directory is removed by the test that made it, in
  `t.after`. A helper that has no test context makes its folder with `tempDir`
  from `test/helpers/temp-dir.js`, which removes it after the last test of the
  file. A removal in `process.on('exit')` comes too late for the guard
  `npm test` loads, which then fails the file.
- A test that starts a command which starts a process of its own, as
  `npx coursewright build` starts Docusaurus, does so with `runFor` or
  `spawnFor` from `test/helpers/process-tree.js`. They end the command with
  everything under it when the test ends, and `spawnSync` with a `timeout` ends
  the command alone.
- A test that runs the CLI against a throwaway project spawns it with
  `CW_PROJECT_ROOT` set to that project. Without it the CLI serves the nearest
  folder above its working directory that holds `course.config.yml`, so a child
  started with only `cwd` pointing at a fixture that lacks the file reads and
  writes whatever project is above it, or refuses. The variable exists for the
  test suite alone; nothing in the tool sets it.
  `test/paths/project-root.test.js` pins the whole order.

`test/vscode/extension.test.js` is the odd one out: the extension cannot be
loaded outside VS Code, so it reads its source as text and matches patterns
against it. It walks the extension directory rather than naming files, so a new
one is covered the day it is added, and most assertions run over every source
joined together: which of the extension's files a line lives in is not what they
are about. Prettier decides where those lines wrap, so any pattern there has to
span newlines: use `[\s\S]*?` rather than `.*` or `[^\n]*`, and allow for a
trailing comma inside a wrapped call. Assert on what the extension does, never
on how it is laid out.

`test/vscode/process-starts.test.js` holds which files of the extension may
start a process. It reads every source for a `require` of `child_process`, for
the functions of that module by name, for a terminal the editor creates or
writes to, for the tasks and the debugger, and for an address handed to the
system to open (`openExternal`), and compares what it finds with `MAY_START` at
the top of the file, which gives a reason for each: `runner.js`, `helpers.js`,
`terminal.js`, `commands/preview.js` and `commands/canvas.js`. A command of
yours goes through `runCli` or `runInTerminal` and needs no entry. It reads the
syntax, so a name put together at run time is past it.

## The Extension and CLI Contract Test

`test/vscode/cli-contract.test.js` is the guard between the two halves of this
project. It reads every `npx coursewright` command line and every `runCli` argv
the extension builds, reads the commands commander actually registers in
`cli/index.js`, and fails when the two disagree. Without it, a flag renamed on
one side would be found by whoever clicked the button in VS Code; this finds it
on the next `npm test`.

It checks two things and nothing more: the subcommand exists, and every flag
exists on that subcommand (or on the program, since commander accepts
`--verbose` and its three siblings anywhere). It deliberately does not check the
values flags are given, how many positional arguments a command line carries, or
a flag hidden inside a runtime value. The reverse direction is not asserted
either: a CLI flag the extension never uses is ordinary, and the test only
reports it.

Two things about it surprise people the first time.

**It fails on a shape it cannot read, rather than skipping it.** A scan that
quietly ignored what it did not understand would report a green contract over an
unchecked command line, so an argv that is reassigned, spliced, written by
index, spread, or handed to another function is refused by name and line.
Reading the array is fine and needs no ceremony: `args.length`,
`args.join(' ')`, `args.includes(...)`, `args.slice(...)` and `args[0]` are all
accepted, as is a `push` whose first value is a literal flag. If you are
refused, the message names the shape and, where one exists, the list to add to.
The three lists live at the top of the file: `RUNNERS` (functions that hand a
command to the CLI), `NOT_RUNNERS` (helpers that take a list of strings and are
not runners), and `READ_ONLY_CALLEES` (functions that receive an argv array and
only read it).

**It has floors, and they are the point.** A static scan whose pattern stops
matching finds nothing and passes forever, which is the failure
`scripts/check-test-glob.js` exists to prevent elsewhere in this repo. So the
test asserts a minimum number of invocations, per construction shape, and a
minimum number of subcommand+flag pairs. If you genuinely remove commands from
the extension, lower the floor in the same commit, and only then.

Adding a runner is the one change that needs the test edited: put its name in
`RUNNERS`, or everything it runs goes unchecked. The test says so itself when it
sees an argv-shaped array going somewhere it does not recognise.

## The Extension-Host Smoke Test

```bash
npm run test:vscode
```

Every other test of the VS Code extension either reads its source as text or
executes it against `test/vscode/`'s own stub of the `vscode` API. Both are
worth having, and neither can tell you what the real editor does: where the stub
and the host disagree, the stub wins and nobody finds out. This one boots a real
VS Code, installs the extension, and asserts six things inside it: the extension
is awake in a folder that holds a course before anything was clicked, with the
context key that shows the Canvas commands set, every command the manifest
declares is registered in the host and no `coursewright.` command is registered
that it does not declare (the ones VS Code adds under the view's id aside), the
tree returns the tutorial module, the provider `activate()` built is bound to a
tree view and the contributed `coursewright.tree` sidebar is the view it is
bound to, the twelve context-menu-only commands are gated out of the palette,
and the background runner starts the real CLI. That last one runs
`coursewright --version` through the installed extension's own `runCli` and
requires a clean exit, so it needs a Node.js 24 or later on the PATH the test
window inherits. It reads and writes nothing, which is why it is the one CLI
command the smoke test runs.

It boots the editor four times. The first run opens a copy of the 1.x layout the
launcher builds in the system temp directory, with the CLI in `cli/index.js`
beside the tutorial's `course/`, and runs all of the above, plus a seventh
check: the engine version the extension reads from the project is inside the
range its manifest declares. The second opens a thin project the launcher builds
in the system temp directory: a `course.config.yml`, a two-module `course/`, and
the engine installed under `node_modules/coursewright` with no `cli/` of its
own, the layout of a project that depends on the engine. There it repeats the
four checks that hold for any project (activation, the registered commands,
`--version` and the engine version) and adds three: the extension picks that
folder, its tree shows the two modules, and the background runner starts the
installed engine's `bin.course`. `coursewright validate` through that runner
checks two modules, which a CLI serving the tutorial's one module would not
report. The engine there is a copy of `cli/`, `lib/`, `src/` and `package.json`
with this checkout's `node_modules` linked in: a copy and not a link, because
Node follows a link to its real path, and a CLI whose real path is this checkout
would find a course here. The thin project also brings a `.vscode/settings.json`
that names a `node` of its own choosing, which the extension must not use. The
third run opens the same project as a workspace VS Code does not trust, and
asserts that the tree is there while the background runner, a terminal command
and Preview start nothing. It runs New Module there as well, which has to refuse
before it asks for a name. What happens once the workspace is trusted is checked
against the stub alone, because in the editor only a click gives that trust. The
last opens a folder that holds no course, with a `cli/index.js` of its own that
makes it none either, and asserts that the extension stays asleep there until
one of its commands is run. `smoke.js` learns which run it is in from
`CW_SMOKE_LAYOUT`.

It is not part of `npm test`. The first run downloads about 130MB of VS Code
into `.vscode-test/` (gitignored, and cached in CI); after that a run is about
half a minute for the four. The launcher makes one folder in the system temp
directory for each run and removes it at the end, so two runs can go at once.

Five things about how it is put together are load-bearing, and all five are easy
to undo by accident.

**It runs against the `.vsix`, not the source folder.** `npm run test:vscode`
packages the extension exactly as `npm run vscode:install` does and installs
that artifact, so what the test loads is what a course author's editor loads.
That is what makes it the packaging check [`docs/roadmap.md`](roadmap.md) asks
for before dotenv could be bundled.

**The extensions directory it installs into is outside this repository**, in the
system temp directory. Node resolves a `require` by walking up from the
requiring file, so an extension installed anywhere inside this checkout reaches
the repository's own `node_modules` a few levels up, and then a dependency that
is missing from the package resolves anyway and the test passes. Measured: with
the extensions directory under `.vscode-test/`, an unbundled `require('dotenv')`
added to `helpers.js` activated cleanly and every case passed. The user-data
directory is out there too, for the duller reason that throwaway window state
does not belong in a checkout, which leaves `.vscode-test/` holding the
downloaded editor and nothing else, the only part worth caching in CI. Its name
is kept short as a precaution and not as a fix: VS Code warns when the Unix
domain socket it opens in there passes the 103-character limit, but it survives
that, and a 210-character path under the checkout still ran every case green on
macOS 1.93.

**`test/vscode/host/harness/` is an empty extension**, and it is what puts the
window into extension development mode: VS Code runs `--extensionTestsPath` only
there. Pointing that at the real extension would load it as a development
extension instead of an installed one, which is the thing being avoided.

**It reaches the extension's modules through the require cache, never by
rebuilding their paths.** Two cases wrap a method on
`CourseTreeProvider.prototype` to watch what the live provider does, and that
only works on the module object the host actually loaded. `ext.extensionPath` is
VS Code's spelling of that path, out of a URI; the require cache is keyed by
Node's, out of module resolution; and the two are not guaranteed to agree. On
macOS they already disagree (`/var/folders/…` against `/private/var/folders/…`),
and it works anyway only because Node resolves symlinks on the way in, so both
land on one entry. Windows offers two spelling axes with no such reconciliation:
the drive letter, which VS Code lower-cases and Node does not, and 8.3 short
names, which `os.tmpdir()` hands back on a GitHub runner. A `require` built from
`extensionPath` there produced a second module object with a second prototype,
and both cases failed in 2ms saying they could not reach the provider. Asking
the cache what is already loaded sidesteps the question and adds no entry of its
own. Note that a revert to the path-built form passes on macOS and on Linux: the
Windows CI leg is the only thing that catches it.

**The launcher scrubs the environment before it spawns.** Every VS Code process
sets `ELECTRON_RUN_AS_NODE=1` and a wall of `VSCODE_*` variables in its
children, so running this from VS Code's own integrated terminal starts the
downloaded Electron as a Node interpreter, which then reads VS Code's command
line as Node options and dies on `bad option: --extensionTestsPath`.
`runTests()` from `@vscode/test-electron` does not scrub them, which is one of
the reasons the launcher spawns the host itself; the other is that a wedged
extension host is a CI job that never finishes rather than one that fails, and
neither `runTests()` nor Electron has a timeout. The host runs with
`--disable-crash-reporter`: the `chrome_crashpad_handler` the editor starts
otherwise sits in a session of its own, where that kill does not reach it, and
now and then one stayed behind after a run.

Two environment variables steer it. `CW_VSCODE_VERSION` picks the VS Code to
run, defaulting to `1.93.0`, the floor in the extension's `engines.vscode`, so
CI is reproducible. What the run backs up about that floor is what the cases
check: the extension installs, activates, registers its commands, draws its tree
and runs a CLI command in 1.93. It does not exercise every command, and the CLI
itself runs on the `node` from PATH rather than on the editor's bundled Node, so
the editor's version says nothing about which Node the CLI needs. Running it
against `stable` now and then is how you find out that the newest editor broke
something. `CW_VSCODE_TIMEOUT_MS` moves the bound, which defaults to three
minutes. Each stage has the whole of it: packaging the extension, installing it,
and each of the four host runs. A stage that runs out of it is killed, and the
message names it; packaging, which fetches `vsce` through `npx`, can take longer
than the bound on a slow machine. The download of VS Code before it has no
bound.

**One case does not run on Windows, and says so.** Proving that the contributed
sidebar is bound to the tree the extension builds means catching the read VS
Code makes when it draws that sidebar, and a Windows CI runner has no desktop to
draw on: the pane never appeared, and the case sat through its whole bound
waiting for a read on a machine that had run the eight cases it had then in
120ms. Linux is fine because it goes through xvfb, which is a display even if
nobody is looking at it. So the check is split. One case proves the binding with
no pixels at all (handing a provider to `createTreeView` makes VS Code subscribe
to its `onDidChangeTreeData` there and then, and nothing else in the extension
subscribes to that emitter), and that one runs everywhere. The other reveals the
view and catches the read, and where the pane never draws it reports itself as
`skip`, with the reason, its own line in the summary and a
`# NOT VERIFIED HERE:` line after it. It is not allowed to skip quietly: if the
pane _does_ draw and the read still does not come, that is a failure, and the
command it uses to tell those two apart is itself pinned on every run where the
read succeeds.

What it does not cover: the palette, the menus and the sidebar as pixels. VS
Code offers no way to ask "is this command in the palette right now", so the
palette assertions are made against the manifest **as the installed extension
carries it**, plus the fact that the commands are registered. Where the sidebar
does not draw, "bound to a tree view" is covered but "bound to _this_ view id"
is not: pointing `createTreeView` at `coursewright.treeX` is caught only by the
case that needs a rendered pane. Nothing here runs a CLI command that reaches
Canvas: the workspace is a throwaway copy, but a case that executed a sync would
still sync whatever course the shell's environment names. And a `when` clause
that is malformed rather than merely wrong is invisible: VS Code 1.93 accepts
`view == coursewright.tree && && (viewItem == module` without a word in any log,
and no test in this project notices.

## The Export Smoke Test

`npm run test:export` runs `test/export/smoke/run.js`: it exports the whole
course to PDF, DOCX and markdown with the real pandoc and Typst, and checks what
comes out. Nothing else does. The unit tests in `test/export/` stop at the
markdown pandoc is handed or at what pandoc writes for one page, so an export
that wrote an empty file, dropped every image or flattened every heading would
pass `npm test`.

The export runs in a throwaway copy of the project, in a temporary directory,
pointed at through `CW_PROJECT_ROOT`; `starter/course/` and `starter/exports/`
are never touched. The copy adds one fixture module next to the tutorial: a page
with two PNGs in a folder named `my pictures`, one linked as `my%20pictures/...`
and one inside angle brackets, the two ways an author writes a path with a
space. The script generates both images, so the fixture is no binary in the
repository, and gives each a size nothing else in the course has. The checks:

- **File type**, by magic bytes: `%PDF-` for the PDF, a zip holding
  `[Content_Types].xml` and `word/document.xml` for the DOCX.
- **Embedded images**: `pdfimages -list` shows an image of each fixture's size;
  `word/media/` holds a PNG of each. So does an image in a subsection with the
  file name of one of the two. An image outside the project, linked by its
  absolute path, is in neither.
- **No folder of the machine**: every part of the DOCX, and each PDF with its
  streams inflated, is searched for the project's folder, this checkout's and
  those the exporter works in, with slashes and with backslashes. So is the text
  `pdftotext` reads from the pages of each PDF, with its line breaks taken out:
  no stream holds that as letters, and a page is where a path would print. A
  failure names the part and what it found. The DOCX has each image by its path
  in the project. `test/export/machine-paths.test.js` holds the search itself to
  finding a folder in each of those spellings.
- **The style's own files**: the PDF holds the shipped style's logo, and a
  second PDF, in a copy of that style in a folder with a space and an accent,
  the logo and the banner of that copy. That style also has a `variables.yaml`
  and a `page-images.txt`, the names of the exporter's own two files in the
  folder pandoc runs in: its template prints both as they are, while
  `--var margin=3cm` and the images of the page show that pandoc read the
  exporter's.
- **Layout variables**: a PDF with a `--var` for each variable
  [Overriding Layout with `--var`](export-styling.md#overriding-layout-with---var)
  names, read back as the page size, the edges of the text, the height of a
  word, the fonts and a numbered heading.
- **A `defaults.yml` of the author's own**: a PDF of a course that has one with
  `from: markdown`, a `template:`, a `metadata: page-images:`, a margin and a
  paper size in it. The page is read as GitHub Flavored Markdown all the same,
  the margin is the file's, and a `--var papersize` wins over the file. A Word
  export of that course is made as well.
- **An image Typst cannot read**: a `.png` that is no PNG, and an SVG that links
  to another image. The export of each has to fail and to name the file of the
  course, where Typst names a copy. The same for half a PNG in a `data:`
  address, which stands in for an image from the web: that export has to name
  the address and the page.
- **Heading structure**: `pdftotext` finds the module, page and section titles
  of the fixture and two tutorial headings; in the DOCX they sit in `Heading1`,
  `Heading2` and `Heading3` paragraphs, a module, a page and a section. The two
  tutorial headings are checked only while `starter/course/01-getting-started/`
  is there, so the script also passes in a course project that has removed the
  tutorial.
- **The contents page**: a page in a subsection is on it in the PDF, and the
  contents field of the DOCX reaches level 3. The export of one module stops a
  level higher, where pandoc left to itself lists three: a section inside a
  section is in that PDF once, under its page.
- **GitHub Flavored Markdown**: a second fixture page with an `@Override`, a `$`
  in prose, a table, a task list, a footnote, strikethrough, `<br>`, `<sub>`,
  `<sup>` and `<kbd>`, `--`, `...` and the hyphen of `-5`, which Typst makes a
  dash, an ellipsis and a minus sign of, and a raw Typst block that reads a
  file. Each has to come out as the text it is, in the PDF and the DOCX, and
  unchanged in the markdown.

It needs pandoc 3.8 or later and Typst, installed as
[What You Need](exporting.md#what-you-need) describes, plus `pdftotext`,
`pdfimages` and `pdffonts` from poppler, and nothing else:

| System            | What to install                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------- |
| macOS             | `brew install pandoc typst poppler`                                                                                         |
| Windows           | `winget install JohnMacFarlane.Pandoc Typst.Typst oschwartz10612.Poppler`                                                   |
| Debian and Ubuntu | `sudo apt install poppler-utils`; pandoc (Ubuntu 24.04 packages 3.1.3, which is too old) and Typst from their release pages |

On Windows, open a new terminal afterwards, so the PATH holds the three. A
`pdftotext` that is not poppler's, such as the one from Xpdf, does not count.

```bash
npm run test:export
```

The script names whatever is missing before it exports anything. Give it a
directory to keep the exports for a look:

```bash
node test/export/smoke/run.js exports/smoke
```

In CI it is the `export` job in `test.yml`, on Linux and on Windows, and once
more on Linux with pandoc 3.8.3, gated to this repository like the others.
Windows is there because an export hands paths from one program to the next, and
a drive letter or a backslash goes wrong only on a system that has them. The job
installs pandoc and Typst as release binaries at an exact version, each checked
against its SHA-256, so a run gives the same answer on the same commit whatever
the runner image has moved to. Poppler is Ubuntu's package on Linux, and on
Windows the build winget installs, pinned the same way. Apart from 3.8.3 the
versions are the ones the exports were last checked with by hand; moving one
means moving its checksum in the same edit. The job also runs
`filter-tables.test.js`, `page-content.test.js` and `gfm-fixture.test.js`, whose
pandoc parts the `test` job skips for want of pandoc.

The leg on 3.8.3 is the only check of the oldest pandoc an export accepts, 3.8:
`MIN_PANDOC` in `lib/export/preflight.js` refuses an older one, and 3.8.3 is the
last release of 3.8. A test that reads the Typst or the Word file pandoc writes
has to hold on both versions; 3.8 writes no alt text into the Typst, for one. If
the leg fails over something an export cannot do without, the floor moves, and
`export-job.test.js` keeps a leg on whatever it is then.

## The Pack Test

`npm run test:pack` runs `test/pack/run.js`: it packs this repository as the npm
package, makes a course with that package's `new`, and drives the course the way
its author does. Every other test runs the CLI from this checkout, where the
whole dev tree is installed and every file is in reach. This one runs what
`npm publish` would ship, with nothing but the published files and their
declared dependencies, so a file the `files` whitelist leaves out, a dependency
only a hoisted copy satisfied, or a path that takes the package and the project
for one folder fails here and nowhere else.

The tarball holds the working tree, uncommitted edits included. It is installed
into a folder of its own, where `npx coursewright new` would run it from, and
that copy's `new` makes the course. The version need not be on the registry, so
`CW_NEW_ENGINE` gives `new` the tarball to install the engine from, with
`--no-save`: the course's `package.json` names the released range, as any
course's does. npm fetches the rest from the registry, which is why the test
needs the network and is not part of `npm test`. Then, through the binaries npm
linked in the course:

- `course --version` and `coursewright --version` print the package version, and
  `npx --no-install coursewright` finds the linked binary.
- `validate`, `check` and `build` pass, and the build writes `index.html`.
- `paths --json` names folders that exist, hold something and sit inside
  `node_modules/coursewright`.
- As it was made, the course is current: `check` says so, and
  `upgrade --dry-run` would change nothing. The steps on the skills and the
  upgrade below then take the skills and both records out of it first, for a
  course that was not made from the starter.
- `skills status` lists the skills as not installed; `skills install` writes
  them, their manifest and the `.claude/skills` link (or warns that it cannot,
  as on Windows without Developer Mode); `skills status` then finds them up to
  date.
- `check` warns about the managed files and names `npx coursewright upgrade`;
  `upgrade --dry-run` writes nothing; `upgrade` finds the starter's files
  current (its `.gitignore` included, which npm renamed to `.npmignore` in the
  installed package) and writes its record; `check` then warns no more.
- A custom command listed under `commands:` runs and shows in `--help`.
- `require('coursewright')`, `require('coursewright/docusaurus')` and
  `require('coursewright/package.json')` give exactly what
  [The Package's API](customisation.md#the-packages-api) promises and nothing
  deeper, `scanCourse` gives modules with the fields
  [The Course Tree](customisation.md#the-course-tree) names, and a
  `docusaurus.config.js` of the project's own, built on `createConfig`, is the
  one the build uses.
- A `.env` in the project is loaded, and one in a folder outside any project is
  not: a preload reports what the CLI's own environment held when it exited.
- Outside any project, `validate` refuses and names `course.config.yml`,
  `--version` and `paths` work, and nothing is written there. The installed
  package holds no `course.config.yml` or `course/` at its root, so it is never
  taken for a project; its `starter/` holds both, without the landing page of
  coursewright.md.
- PDF and DOCX exports, when pandoc and Typst are both on the PATH, and a line
  saying they were skipped when not.
- The starter's five npm scripts as far as they run unattended: `check`,
  `build`, `format` on a copy of nothing but the starter's own files, `serve`
  and `start` (each started, answered with a 200, then stopped with every
  process it started); then `clear`, `new-module` and `delete-module` through
  the `course` binary, and `hooks install` in a fresh git repository.
- The published starter, as
  [Publishing the Starter](contributing.md#publishing-the-starter) describes it,
  built by `scripts/publish-starter.js --tarball`: it holds the dependency at
  `^<version>`, both records at that version, the skills and no lockfile, and no
  path from the script's deny list (`node_modules`, `.env`, the sync state,
  `build`, `.docusaurus`, `exports`); `git add --all` in it ignores no file; and
  it is, file for file, the course `new` made, which is why it is not installed
  and driven a second time. In `npm test`, `test/project/starter.test.js`
  compares what the two write before the skills and the records, and
  `test/cli/new.test.js` covers the command with an npm of its own, which
  installs nothing (`test/helpers/fake-npm.js`).
- `npx coursewright migrate` on a real course made from the 1.x template, run by
  `test/pack/migrate.js` with the same tarball: the tree of the tag `v1.10.0`,
  with a renamed module, a module and a component of the author's own that
  imports `clsx`, a command added to `cli/index.js`, and a skill and a script of
  the author's own, all committed. The dry run lists the plan, names the edited
  `cli/index.js` and leaves the tree as it was; `--apply` removes the tooling
  and keeps the author's files; installed from the tarball, the course passes
  `check`, builds its pages, and `upgrade --dry-run` finds everything current.
  It needs the tag, which a clone made with `--no-tags` lacks, and is skipped
  without it; the workflow fetches the tag, and where the environment sets `CI`
  a missing tag fails the step. Not run again with `--nested`.
  `test/cli/migrate.test.js` covers the command in `npm test` with a synthetic
  1.x course instead (`test/helpers/legacy-course.js`).

Each step prints `ok`, `FAIL` or `skip` with its duration, and a failure shows
the tail of the command's output. The run goes on after a failure and exits
non-zero at the end. Everything happens in a temporary folder that is removed
afterwards, and an interrupted run stops the server it has running and removes
the folder too; give it one to keep for a look, and install nested as well:

```bash
npm run test:pack -- --keep ../pack-run
npm run test:pack -- --nested
```

`--nested` makes the course with `new --no-install` and installs it with
`--install-strategy=nested`, which gives the package a `node_modules/` of its
own. That is the layout in which a dependency the package uses but does not
declare stops resolving, where the default, hoisted install finds it anyway at
the project's root. A run takes five to seven minutes on a quiet machine with a
warm npm cache and up to twenty on a busy one, most of it the two installs (one
for the packed command, one in the course) and the four builds. Nested takes
longer, and its `node_modules/` is about eight times the size (2.2 GB against
280 MB), since every package that would be shared at the root is installed again
below each one that uses it.

In CI it is the `pack` job in `test.yml`, on Ubuntu and Windows like the `test`
job, and once more on Ubuntu with `--nested`. It needs no `npm ci` at the root,
since packing installs nothing and the script uses Node's built-ins only, and it
caches the npm cache keyed on the root lockfile and the starter's
`package.json`, which between them pin what the install fetches. The CI runners
have no pandoc or Typst, so the exports are skipped there; the `export` job
covers them.
