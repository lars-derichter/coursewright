# User Guide

Coursewright lets you write course materials as markdown files on your own
computer, preview them on a local website as you write, and publish them where
you need them: a course website, PDF or Word handouts, or
[Canvas LMS](https://www.instructure.com/canvas). This guide covers the course
structure and the daily workflow; the [docs index](README.md) lists every other
guide. If anything fails along the way, check
[Troubleshooting](troubleshooting.md).

## Getting Started

[Your first course, step by step](first-course.md) is the full walkthrough:
installing VS Code, Node.js and git, making the course with
`npx coursewright new`, installing the extension, and publishing a first module.
It assumes no prior experience. The [quick start](../README.md#quick-start) has
the same route in a few lines. The rest of this guide starts from a course that
is there, installed, and open in VS Code.

The **Course Manager** panel, which the extension adds behind a book icon in the
activity bar, shows your modules and items as a tree. It is the shorter route to
everything below. Each section names the button or menu entry first and the
command second, because the panel runs the same CLI underneath. `npx` runs the
`coursewright` command that `npm install` put in `node_modules/`, on the Node.js
you installed; [Requirements](../README.md#requirements) lists that and what
else a course can use. The panel runs that same `node`, so it has to be on the
PATH VS Code starts with; [VS Code Integration](vscode.md#installation) says
what to do when it is not.

> [!WARNING]
>
> If you keep exams or tests in the `evaluations/` folder, make the repository
> **private**: a public one is findable by students. See
> [keeping your project private](git-and-github.md#keeping-your-project-private).

`course/01-getting-started/` is a real module, so it would be published to your
students along with your own. The setup wizard offers to remove it; see
[the built-in tutorial module](customisation.md#the-built-in-tutorial-module)
for how to keep it locally without publishing it.

### Optional: Pandoc and Typst

Only needed to export course materials to PDF or Word, and a Word export needs
pandoc alone, in version 3.8 or later. The
[exporting guide](exporting.md#what-you-need) covers installing both, per
platform.

## Course Structure

### Course Modules (Published)

Everything students see lives under `course/`, one folder per module. All three
outputs read this one tree: the website serves it, an export walks it in order,
and each file becomes one Canvas item when you sync.

```
course/
  _files/                    # Assets shared across modules
    logo.png
  01-module-name/
    _category_.json          # Docusaurus sidebar label/order
    _files/                  # Embedded assets and file item binaries
      diagram.png
      report.pdf
    01-page-name.md          # Canvas Page
    02-assignment-name.md    # Canvas Assignment
    03-discussion-name.md    # Canvas Discussion
    04-link-name.md          # Canvas ExternalUrl
    05-test-1.md             # Canvas Quiz (reference to a quiz in Canvas)
    06-report.md             # Canvas File (wrapper, points to _files/)
    07-subfolder-name/       # Canvas Text Header
      01-nested-page.md      # Indented module item
```

- Filenames are lowercase, hyphenated, prefixed with 00-99 for ordering. The
  commands and a pull make them from the title: an accented letter keeps its
  base letter (`Oefening één` is `oefening-een`), and `ß`, `æ` and the like
  become `ss` and `ae`. A command refuses a title without a letter from a to z
  or a digit; a pull names such an item after its type, `02-page.md`, and keeps
  the title in the frontmatter
- Files and folders prefixed with `_` are internal: the scanner never reads one
  as a module item. Sync and pull still write two of them, so they are not a
  private corner of the tree: the Canvas module name goes into
  `_category_.json`, and binaries embedded in a Canvas page are downloaded into
  `_files/`
- Names starting with `.` (`.DS_Store` and its kin) are skipped the same way, so
  a folder Finder has opened gains no phantom file item
- `published: true` says that an item is published on Canvas, for every type;
  one that says `false` or nothing is unpublished. The commands that make an
  item or a module write it for you
- A markdown file's type lives in its frontmatter: `canvas_type` marks it as a
  page (the default), assignment, discussion, external link, quiz reference or
  file item. The website renders every type as a page; Canvas gets the matching
  item
- An assignment carries `points_possible`, `submission_types` and `due_at` in
  frontmatter
- A discussion's markdown body is the opening message; frontmatter supports
  `discussion_type`, `require_initial_post`, `delayed_post_at`, `lock_at`
- A link item holds its address in `external_url`; an LTI item
  (`canvas_type: external_tool`) uses the same field for the tool's launch URL
- A quiz file is a reference, not content: it names a quiz that already exists
  in Canvas, and `quiz_ref` points at the QTI zip it was imported from (path
  from the project root). The questions never sync
- A file item wraps a binary: `file_ref` points at it in `_files/` (e.g.
  `file_ref: _files/report.pdf`). The website and exports show a styled file
  card with a download link, and an image, video or audio file also shows the
  media itself above the card; a push uploads the binary to Canvas as a module
  item
- Images and files in `_files/` can also be referenced from markdown content
  (`![Alt](_files/image.png)`): these are embedded in page content, not added as
  separate module items
- A file more than one module embeds lives in `course/_files/` at the root of
  the tree, referenced as `../_files/…` from a module page; see
  [Shared Files](markdown.md#shared-files)

### Evaluations (Private)

```
evaluations/
  2526/                      # academic year
    exam-name/
      instructions.md
      start/                 # starter code for students
      solution/              # example solution
```

### Sources (Private)

Reference materials, inspiration, and notes. Not served by Docusaurus or synced
to Canvas. See the [sources guide](sources.md) for conventions.

### Context (Private)

Per-course design facts and the style rules AI skills read before drafting
anything: `context/course-context.md` and `context/writing-style.md`. Not served
by Docusaurus or synced to Canvas. [AI assistants](ai-assistants.md) describes
both.

## Course Name, Language and Labels

`course.config.yml` at the project root names the course and sets the language
of every generated, student-facing label in one place: alert titles (Canvas
HTML, Docusaurus preview, and PDF/DOCX exports), the "External link" and "File"
cards in the preview, the attachment and online-footnote labels in exports,
default export titles and filenames, the fallback title for unnamed pulled
items, and the generated glossary page. It also sets the Docusaurus site locale,
so the site chrome ("On this page", "Next", …) follows along.

```yaml
title: Programming Fundamentals # names the site, navbar and export covers
tagline: Bachelor 1, semester 2 # optional, subtitles those covers

language: en # built-in label sets: en, nl (shipped default: en)

labels: # optional per-label overrides on top of the set
  alerts:
    caution: Watch out
  cards:
    file: Download
```

Without a `title`, the site and a full-course export fall back to the generic
label for the course language ("Course", "Cursus"). Set it. It is the one place
that names the course, and it is yours: no update of Coursewright touches it.

Override groups and keys: `alerts` (`note`, `tip`, `important`, `warning`,
`caution`, `check`), `cards` (`external_url`, `file`, `quiz`, `external_tool`),
`reference` (`notice`, `open`, the box on a quiz or external tool page),
`export` (`attachment`, `online`, `course_title`, `selection_title`), `pull`
(`untitled`), `glossary` (`title`, `intro`, `operators`, `terms`), and `site`
(`credit`, `license`, the website footer). When the file or a key is missing,
English is used.

After changing the language or a label, regenerate the glossary pages
(`npx coursewright build-glossary`): that rewrites their markdown, so the next
push sends them with the new wording. Every other Canvas page picks up a new
label the next time it is pushed, and a push writes a page only when its file
has changed: the sync compares markdown, not rendered HTML, so a label change on
its own re-sends nothing, and running `npx coursewright push` straight after it
does nothing. Edit and push a page to give it the new labels.
`course.config.yml` is yours, so no update of Coursewright overwrites your
choice.

## Markdown Files

Markdown is a simple way to format text using plain characters: for example,
`**bold**` for **bold** and `## Heading` for a heading. Your course materials
are written as markdown files, which are just regular text files that end in
`.md`.

See the [markdown guide](markdown.md) for supported syntax and custom alerts,
and the [frontmatter guide](frontmatter.md) for the metadata fields.

### Keeping Your Course Files Tidy

`npm run format` runs Prettier over your markdown. It rewraps prose at 80
characters and normalises list markers, emphasis, table alignment and
frontmatter. Nothing about the rendered page changes: this is source formatting
only, and your fenced code blocks are left exactly as you wrote them.

It is worth running, for three reasons:

- **Consistency without policing it.** Course material accumulates from many
  places: a page drafted by an AI skill, a paragraph pasted out of Word or a
  slide deck, something typed in a hurry the night before class. Each arrives
  with its own wrapping and list markers. One command makes the whole course
  look like it was written in one sitting.
- **Readable diffs across an academic year.** This is the practical win. With
  prose wrapped at 80 characters, fixing one sentence shows up in `git diff` as
  one or two changed lines. With a paragraph sitting on a single long line, the
  same fix reports the entire paragraph as changed and you cannot see what you
  actually altered.
- **It catches markdown that renders wrong silently.** A missing blank line
  before a list, a misaligned table, stray trailing whitespace: Prettier
  normalises all of it, so a page behaves the same in the preview and after
  `npx coursewright push`.

Run it whenever suits you: before a commit, or after a long writing session. It
covers what you write by hand; what the tool writes is formatted already,
because sync needs one canonical form of every file under `course/`. A page
whose bytes disagreed with Prettier's would read as changed on the next run and
be pushed straight back, unaltered.

One write is deliberately outside that: the `title:` line a run splices into a
file that declares none (see [Canvas Sync](#canvas-sync) below). The rest of
that file is yours and the run had otherwise only read it, so formatting it
would put changes you never made into your working tree.

So `.prettierignore` cannot keep Prettier out of `course/`. It still works for
the folders the tool never writes to, and whether to use it there is your call:
the file this project ships excludes only `package-lock.json`. Add lines of your
own if you would rather keep a folder exactly as you typed it:

```
evaluations/
sources/
```

## Managing Course Materials

### Managing Modules

**Coursewright: New Module** sits in the Course Manager panel's title bar. It
asks for a name and adds the module after the last one, writing the folder with
the right numeric prefix and a `_category_.json` inside it, which marks the
module as [published](frontmatter.md#published-or-not). To put it somewhere
else, move it afterwards.

Reorder a module by dragging it onto another module in the tree, or right-click
and choose **Coursewright: Move Module** to pick a position instead. Rename one
with **Coursewright: Rename Module**, which updates the folder and the label in
its `_category_.json` and pre-fills the current title. Delete one with
**Coursewright: Delete Module**, then confirm the modal; the remaining modules
renumber to close the gap.

Hide a module from students with **Unpublish** in its right-click menu, and show
it again with **Publish**. The tree says **unpublished** behind the name of
whatever is hidden. A module hides everything in it, and publishing it publishes
nothing in it: an item that is unpublished itself stays so. **Publish with
Everything in It** takes the items along. See
[Published or Not](frontmatter.md#published-or-not).

None of this touches Canvas. A module you delete here stays on Canvas until a
prune removes it, and every sync run names it under `Orphaned on Canvas` until
one does.

#### From the Terminal

```bash
npx coursewright new-module     # create a new module (asks for name and position)
npx coursewright move-module    # move a module to a different position
npx coursewright rename-module  # rename a module
npx coursewright delete-module  # delete a module and renumber remaining
npx coursewright publish        # publish a module, a subsection or an item by its path
npx coursewright unpublish      # hide one from students
```

Each command asks for what it needs, or takes flags that answer the questions
instead; a question that reaches the end of its input without an answer ends the
run with an error rather than hanging, so a script has to pass the flags. See
[CLI reference](cli-reference.md#modules) for the full flag list.

### Managing Items

Right-click a module or a subsection and choose **Coursewright: New Item**. It
asks which of six types it is and a name; an assignment also asks for its
points, an external URL for its address, and a file item opens a file picker.
The new item says `published: true` and lands at the end, so reorder it
afterwards if it belongs elsewhere.

Reorder an item by dragging it up or down inside its module, or right-click and
choose **Coursewright: Move Item**. Move it to a different module, or one of
that module's subsections, by dragging it there or with **Coursewright: Move
Item to Module**; a subsection can move the same way, always into a module root,
since subsections never nest. Rename an item with **Coursewright: Rename Item**,
which updates both the filename and the `title` in its frontmatter. Delete one
with **Coursewright: Delete Item**, then confirm the modal; the remaining items
renumber.

**Unpublish** in an item's right-click menu hides that one item, and **Publish**
shows it again. Select several rows to change them together. On a subsection
**Unpublish** hides the heading alone, because Canvas goes on showing the items
under it; **Unpublish with Everything in It** hides those too. The change
reaches Canvas with the next push or sync.

Merging takes two right-clicks, on page and assignment rows only: **Merge: Set
as Source** on the item that gets deleted, then **Merge with Source** on the
item that keeps the content. A dialog names both items by title and place and
says which file is kept and which removed; **Coursewright: Clear Merge Source**
cancels a source you set by mistake. The source's body lands at the end of the
target's, under a `##` heading carrying the source's title, so you can see where
the merged-in material starts and rename or delete that heading afterwards.
Splitting runs the other way: put the cursor on the last line that should stay
in the current file, right-click in the editor and choose **Coursewright: Split
Item at Cursor**, then give the new item a title.

None of this touches Canvas either. An item you delete or merge away stays on
Canvas until a prune removes it, and every sync run names it under
`Orphaned on Canvas` until one does.

A quiz and an LTI link carry only the inline **Open in Canvas** button in the
tree: they have no rename, move, delete or export entry in their right-click
menu. **Coursewright: New Item** does not create them either: it creates a page,
an assignment, a discussion, an external URL, a subsection or a file. A quiz or
an LTI link is a file you write yourself, following
[Frontmatter](frontmatter.md#quiz). The command palette reaches both regardless:
its pickers list a module's items by filename, whatever type each one declares,
so **Coursewright: Rename Item** run from the palette works on a quiz the same
as it does on a page.

#### From the Terminal

```bash
npx coursewright new-item           # create a page, assignment, discussion, url, subsection, or add a file
npx coursewright move-item          # reorder an item within its module
npx coursewright movetomodule-item  # move an item to a different module
npx coursewright rename-item        # rename an item
npx coursewright delete-item        # delete an item and renumber remaining
npx coursewright merge-items        # merge two items into one
npx coursewright split-item         # split an item into two files at a given line
```

Item commands auto-detect the current module when run from inside a module
folder. Items can be added to the module root or into subsections. See
[CLI reference](cli-reference.md#items) for the full flag list.

### Links Follow a Rename

Every link in `course/` is relative, so renaming or moving a page breaks two
kinds at once: the links elsewhere that point at it, and the moved page's own
links, which now start from a different folder. The commands above repair both.
Whenever one renames or moves something, including the renumbering that
creating, deleting, merging or splitting an item sets off, it rewrites every
link that pointed at the old path in every markdown file under `course/`,
`course/index.md` and anything prefixed with `_` included, and the item paths in
`exports/toc.md` and `sources/study-packs/*.toc.md`. It works whether or not the
course has ever been synced. Each file it rewrites gets a line in the output,
which Course Manager writes to the **Coursewright** output channel (View >
Output):

```
[relink] course/index.md: 1 link
[relink] course/01-intro/01-welcome.md: 2 links
```

A rewritten page is a local change like any other, so the next sync pushes it,
and that is what puts the corrected links on Canvas. Commit it together with the
rename.

A sync or a pull that takes a module's order from Canvas renumbers the files in
that folder, as does one that brings in an item inserted between two others in
Canvas, and it updates the links to them the same way, with the same `[relink]`
lines. Every page it rewrites is a local change for the next sync to push,
except one the same run has just pulled from Canvas or sent to it, which is
recorded with its corrected links. `status` and `--dry-run` rename nothing, so
they relink nothing either.

Moving an item into another module, with **Coursewright: Move Item to Module**
or by dragging it there, also takes along the binaries it uses from its module's
`_files/` folder: the images it embeds, also behind a reference (`![plan][p]`),
the files it links to, and the binary behind a file item's `file_ref`. A binary
goes only when nothing else in `course/` links to it and its name is free in the
destination module's `_files/`; otherwise it stays where it is and the moved
item's link is repointed at it, and a name clash is reported as a warning. The
shared `course/_files/` never moves. A carried binary keeps its path below
`_files/` and its sync-state row, so the next sync knows it as the file Canvas
already holds and uploads nothing; on Canvas it stays in the old module's
folder. Each one gets a line in the output:

```
[movetomodule] Moved _files/diagram.png along to 02-basics/_files/
```

Merging an item into one of another module, with **Merge with Source** or
`merge-items --source … --target …`, takes the source's binaries along by the
same rules, with `[merge-items]` in front of each line. The binary behind a
`file_ref` is the exception: a merge keeps the source's text and not its
frontmatter, so that binary stays where it is.

A file item is the one case where the move shows on Canvas at all. Its
fingerprint covers the text of the wrapper, so when its `file_ref` has to be
respelt, because the binary stayed behind or because the item moved in or out of
a subsection, the next push goes over the item. The item stays on the file it
has on Canvas. The push sends no file where a page or another file item uses the
same binary, and mostly none for an unpublished item, whose file it can compare.
For a published item that is alone on its binary it sends the binary again, and
Canvas keeps the file it has when the same contents arrive under the same name.
Either way the file keeps its id, the links students have keep working and
nothing stays behind. The command says so when a move has set that up.

A delete or a merge removes a file, and a link to it has nowhere left to go.
**Coursewright: Delete Item**, **Coursewright: Delete Module** and a merge leave
those links as they are and name every file that still has one, which Course
Manager announces with a warning and a **Show Log** button; after a merge, the
warning names the file the content went into, so you can point the links at the
right heading there:

```
[delete-item] course/index.md: 1 link to 01-intro/02-setup.md, which was deleted
```

Only renames these commands make are followed. A file renamed in the VS Code
Explorer, in Finder or with `git mv` breaks its links the old way, and
`npx coursewright check` (see [Pre-Ship Checks](#pre-ship-checks)) finds them.
[What Coursewright does not do](limitations.md#links-follow-only-the-tools-own-renames)
lists the link forms the repair skips.

### Generated Glossary Pages

```bash
npx coursewright build-glossary          # regenerate module glossary pages from the canonical glossary
npx coursewright build-glossary --check  # verify pages are up to date (CI / pre-push)
```

If your course keeps a canonical glossary in
`sources/reference-materials/glossary.yml`, this command renders a cumulative
glossary page per module. See the [lesson workflow](lesson-workflow.md) for the
file format and how it fits the authoring flow.

The command palette has a matching **Coursewright: Build Glossary** entry. It is
deliberately not in the Course Manager tree, in its title bar or in a
right-click menu, so no stray click there can ever start it.

### Pre-Ship Checks

```bash
npx coursewright check          # validate, glossary freshness, links, and your own extras
npx coursewright check-links    # the link check alone, over the configured roots
npx coursewright hooks install   # run `check` before every git push
```

`check` runs every check a course should pass before a push, each as its own
process so one failure does not stop the others, and exits non-zero naming the
ones that failed: `validate`; `build-glossary --check` when the course keeps a
glossary at `sources/reference-materials/glossary.yml`, reported as skipped when
it does not; `check-links`; then whatever `checks.extra` in `course.config.yml`
adds. `hooks install` copies the package's `pre-push` script into `.git/hooks`,
so a push that would ship a broken link or a stale glossary page stops on your
machine rather than in CI; `git push --no-verify` gets past it when you have to.
`.github/workflows/course-checks.yml` runs the same command on every push. The
command palette has a matching **Coursewright: Check** entry, palette only like
**Coursewright: Build Glossary**. See
[pre-ship checks](customisation.md#pre-ship-checks) for the two config keys.

### Searching Course Content

**Coursewright: Search...** sits in the Course Manager panel's title bar. It
asks for a word or phrase and streams every match to the shared terminal,
grouped per file with the module and item it belongs to, line numbers, and a few
lines of context around each match. As in the terminal, only `course/` is
searched by default.

The wider search options are terminal-only: more context, widening the search to
`evaluations/` and `sources/`, and matching case exactly.

```bash
npx coursewright search "flexbox"                          # find a word or phrase in course/
npx coursewright search "flexbox" -C 4                     # show more context around matches
npx coursewright search "flexbox" --evaluations --sources  # also search those folders
npx coursewright search "Flexbox" --case-sensitive         # match upper/lower case exactly
```

See [CLI reference](cli-reference.md#search) for the full flag list.

## The Website

**Coursewright: Preview** sits in the Course Manager panel's title bar. It
starts the Docusaurus dev server, if it is not already running, and opens the
course in your browser. The `coursewright.previewPort` setting (default `3000`)
changes the port it uses, for when something else on your machine already holds
that one.

```bash
npm start          # live preview at localhost:3000 while you write
npm run build      # production build, the same one publishing runs
```

`npm start` runs the same preview **Coursewright: Preview** starts, so the two
are interchangeable. `npm run build` has no extension equivalent: run it from
the terminal. The two scripts call `npx coursewright preview` and
`npx coursewright build`, which you can type instead; see
[CLI Reference](cli-reference.md#website).

The preview served by [Docusaurus](https://docusaurus.io/) is the course
website; publishing it is one GitHub Pages setting, after which every push to
GitHub rebuilds the public site. See the [hosting guide](hosting.md).

## Exporting to PDF or DOCX

Turn course materials into printable PDFs or editable Word documents: one item,
a module, the whole course, or a curated selection.

Right-click an item and choose **Coursewright: Export Item to PDF/DOCX...**, or
a module and choose **Coursewright: Export Module to PDF/DOCX...**. Select
several items first (Ctrl/Cmd-click or Shift-click in the tree) and the item
export combines them into one document. For the whole course, open the panel's
`…` dropdown and choose **Coursewright: Export Course to PDF/DOCX...**, which
also offers only the items flagged `export: true`, or a curated
table-of-contents selection. Either way you then pick PDF or Word.

```bash
npx coursewright export -m 01-intro       # one module as PDF
npx coursewright export -f docx           # the whole course as Word
```

This needs pandoc (and Typst for PDF). The [exporting guide](exporting.md)
covers the install, every scope, the curated table-of-contents flow, where the
output lands, and how to change the look. See
[CLI reference](cli-reference.md#export) for the full flag list.

## Canvas Sync

If you do not publish to Canvas, skip this whole section; nothing else in the
tool depends on it.

Until a course is connected, the Canvas commands stay out of the way. A course
counts as connected once its project holds `.canvas-sync.json`, or once one of
`CANVAS_API_URL`, `CANVAS_API_TOKEN` and `CANVAS_COURSE_ID` is set in `.env` or
in the shell, which is what `npx coursewright init` sets up (see
[Canvas setup](canvas-setup.md)). Before that, `npx coursewright --help` lists
`init` alone under its `Canvas:` heading and ends with a line saying how to
connect. The other six (`sync`, `push`, `pull`, `status`, `reset-sync-state` and
`reset-canvas`) are hidden from the help, and typed anyway they refuse and name
`npx coursewright init`. A clone of a course that is already connected holds the
committed sync file, so its commands show, and a sync there asks for `.env`
first. The VS Code extension applies the same rule to the Course Manager panel
and the palette, as [VS Code Integration](vscode.md#a-course-without-canvas)
describes.

The Course Manager panel's `…` dropdown carries the whole-course versions:
**Coursewright: Sync with Canvas**, **Coursewright: Push to Canvas**,
**Coursewright: Pull from Canvas**, **Coursewright: Status** and **Coursewright:
Validate**. Right-click a single module in the tree for the same four, scoped to
it: **Sync This Module with Canvas**, **Push This Module to Canvas**, **Pull
This Module from Canvas** and **Status of This Module**. Either way the run
streams into the shared terminal, which is where you answer any question it
stops to ask.

The three dry runs live in the command palette only: **Coursewright: Sync with
Canvas (Dry Run)**, **Coursewright: Push to Canvas (Dry Run)** and
**Coursewright: Pull from Canvas (Dry Run)**. Run one before the real thing. It
counts what the run would do on each side, and names every page, file and module
under the count by its path:

```text
Would apply
  Canvas: 1 item created, 1 item updated, 1 item unpublished, 1 item moved
    - 01-start/01-welcome.md: updated
    - 01-start/02-planning.md: unpublished
    - 01-start/04-reading-list.md: created
    - 01-start/05-glossary.md: moved from 02-basics
  Sync state: 1 row re-keyed
    - 01-start/05-glossary.md: renamed from 02-basics/02-glossary.md
```

Where everything under a count has the same thing happen to it, the count says
what, and the lines are the paths alone. A count is followed by the first twenty
names; `npx coursewright --verbose sync --dry-run` lists them all. `status`
prints the same list, and the run itself does too, for what it did.

> [!WARNING]
>
> Before your first push to a Canvas course that already has content, back it
> up: see [Backing up a Canvas course](backups.md). Canvas has no undo, and
> three flags delete things. `--prune-canvas` removes the Canvas items whose
> local file you deleted, `--prune-local` removes the local files Canvas no
> longer has, and `sync --prune` does both in one run. `pull --force` writes
> over local markdown that git holds no copy of, so commit before you use it.
> [Limitations](limitations.md) sets out exactly what each command touches.

`npx coursewright sync` is the command. `push`, `pull` and `status` are the same
engine with one decision taken out of your hands.

```bash
npx coursewright sync                   # two-way; the newest change wins; deletes nothing
npx coursewright sync --dry-run         # the same run, reported instead of carried out
npx coursewright sync -m 01-intro       # only these modules: a folder, 01, 01-03 or 01,03
npx coursewright sync --conflict local  # who wins when both sides changed one item
npx coursewright sync --order canvas    # who wins when both sides reordered a module
npx coursewright sync --prune           # also delete on both sides; counts them and asks
npx coursewright sync -y                # never ask: confirm the prune, skip the questions
npx coursewright push                   # your files win; Canvas is written, course/ is not
npx coursewright push --prune-canvas    # also delete the Canvas items you deleted locally
npx coursewright push --reorder         # also put the local order on modules reordered in Canvas
npx coursewright pull                   # Canvas wins; course/ is written, Canvas is not
npx coursewright pull --prune-local     # also delete the local files Canvas no longer has
npx coursewright pull --force           # write over local files that hold uncommitted work
npx coursewright status                 # what a sync would do; neither side is written
npx coursewright validate               # check course content for errors before pushing
```

All three writing commands take `--dry-run`. `-m` scopes any of the four to the
modules it names, by folder name, number, range or list, as many as you like
(`-m 01-intro 03-05`). A file you moved to another module yourself is followed
when either module is named: `push -m` with the module it went to moves the item
on Canvas, and with the module it left deletes nothing and creates nothing.

A prune flag, `--conflict`, `--order`, `push --reorder` and `pull --force` are
terminal-only: neither the panel nor the palette has a route to any of them, so
a run that needs one is a run you type. See
[CLI reference](cli-reference.md#syncing-with-canvas) for the full flag list.

### One Engine, Four Commands

Each of the four reads both sides, compares them against `.canvas-sync.json`
(what was true at the last sync) and works out what changed where. They differ
in what they may then do about it.

| Command  | Writes to            | When both sides changed one item           |
| -------- | -------------------- | ------------------------------------------ |
| `sync`   | Canvas and `course/` | the newest wins, or what `--conflict` says |
| `push`   | Canvas               | your file wins                             |
| `pull`   | `course/`            | Canvas wins                                |
| `status` | neither              | nothing; it names who would win            |

A write a command may not make is still worked out, and still reported: a push
lists what waits here under **Left alone in course/**, a pull lists what waits
in Canvas under **Left alone on Canvas**, and `status` lists both sides under
**A sync would apply**. Of an item that one side has published and the other has
not, a push and a pull say which is which, and which commands change that. A
change in Canvas that no file here has a place for, such as another name for a
file in **Files**, is under **Sync state** and not counted as a file here. A
push that finds a page edited in the Canvas web editor says so rather than
losing the fact.

The **Writes to** column has one exception, and only one. When a run creates a
Canvas object from a file whose frontmatter declares no `title:`, it writes the
title into that file. `push` does it too, which is the one thing it puts in your
working tree. Without it the item's name would keep coming from the filename,
and renumbering a module would quietly rename items in Canvas.

Pinning a direction is also what lets a run **adopt**. Push and pull pair a
local file with a Canvas object of the same type and title and tie the two
together from then on, which is how this tool takes over a course it did not
create. `sync` and `status` adopt nothing, on purpose: with no direction pinned
there is nothing to say which of the two copies is the real one. So when the
sync state links nothing in a module and both sides hold items, those two refuse
that module rather than write a second copy of everything in it, and point you
at `push` or `pull`. It is judged per module, so a module that is genuinely new
on one side does not trip it.

`status` reads Canvas on every run and cannot work without it. There is no
offline mode: what a sync would do is not answerable from the local side alone,
so a missing `CANVAS_COURSE_ID` or a course it cannot read ends the run with an
error that says as much.

Writing nothing does not make it always exit 0. A course mid-edit exits 0
whatever is waiting in it. A course a `sync` would refuse rather than work
through exits 1: a module both sides hold with nothing linking them, two Canvas
modules deriving one folder name, or a module Canvas would not show whole this
run: its item list, or a page, a file, or the course's assignments or
discussions while it holds one. So does a run that could not report in full or
at all: a missing course id, a side that holds no module, a list Canvas would
not give, a `-m` naming no module.

And so does a course with an item the run would refuse for something on your
side: a page that shows a file outside `course/`, or a file item whose binary is
not there or cannot be read. `status` and a dry run leave such an item out of
their counts and name it below the report, with the reason the run gives:

```text
[status] 1 error that a sync would meet:
  - 01-week/01-one.md: The file ../../outside.docx resolves outside course/, …
```

A script can read a non-zero `status` as a course that needs a person before
anything is synced.

### The First Run Takes the Publish State from Canvas

The sync state records whether each module and each item is published on Canvas.
In a course that was synced before it did, and after `reset-sync-state`, it has
nothing recorded, and then a file that says something else than Canvas could be
either out of date or a decision of yours. So the first `sync` or `pull` takes
Canvas's word for it. It writes `published: true` or `published: false` into
every file, into the `_category_.json` of every module and subsection, and
publishes or unpublishes nothing on Canvas. Expect one large change to commit,
of one line in nearly every file. Read it as you would any other change: where a
file said something else, the report names it under **Publish state taken from
Canvas**, and changing the line is how you overrule Canvas afterwards. From then
on the line and Canvas follow each other, whichever you change; see
[Published or Not](frontmatter.md#published-or-not).

That run also settles your website and your exports. Up to it they show every
page that does not say `published: false`; after it they leave out what is
unpublished on Canvas, and every page of a module that is hidden there. A module
you publish when its week comes is not on the website before that either. See
[What the Site Publishes](hosting.md#what-the-site-publishes).

`push` writes no files, so it leaves the publish state of such a pair alone on
both sides, and lists the ones that differ under **Publish state left as it
is**. Run `npx coursewright sync` or `npx coursewright pull` once to settle
them.

A course whose items are not on Canvas yet has nothing to take over. What
carries no `published` key goes up unpublished, and the run says how many that
were. When everything is meant for students, run **Coursewright: Publish
Everything...** from the palette (in a terminal,
`npx coursewright publish --all`) before the first push, or after it and push
again.

### Who Wins When Both Sides Moved

Neither `--conflict` nor `--order` comes up unless both sides moved. An item
only you changed is pushed, an item only Canvas changed is pulled, and a module
only one side reordered keeps that side's order.

- **`--conflict newest|local|canvas|ask`** (default `newest`) settles an item
  both sides changed. `newest` compares the file's modification time against
  Canvas's `updated_at`, and gives it to your file on a tie or when Canvas
  reports no usable timestamp: of the two possible mistakes, writing over Canvas
  is the one git can undo. For a file item it reads the Canvas file's
  `modified_at` instead, which publishing its module does not move. Publishing
  or unpublishing a page or an assignment in Canvas does move its `updated_at`,
  so when its text changed on both sides Canvas's copy can win for that alone
  (see
  [Push and Pull Are Not a Merge](limitations.md#push-and-pull-are-not-a-merge)).
  `ask` stops at each item and asks.
- **`--order local|canvas|ask`** (default `ask`) settles a module both sides
  reordered. There is no `newest` here, and only `sync` takes the flag. `push`,
  `pull` and `status` leave such a module in whatever order each side has it and
  name it in the report.
- **`push --reorder`** puts the local order on Canvas for every module whose two
  sides hold their items in different orders, whichever side moved. A plain push
  leaves a module reordered in Canvas as it is, because the order there is
  usually a drag somebody meant; the report names the module and both ways out,
  `sync` to renumber your files to match or `push --reorder` to put your order
  back. The flag is for the other case: a module a run put out of order in
  Canvas, such as one 1.9.0 misplaced, which looks to every later run like a
  reorder made in Canvas. Run `npx coursewright push --reorder --dry-run` first,
  so you see which modules it would reorder before any drag is undone.

A value neither flag recognises is an error rather than a fallback.
`npx coursewright sync --conflict newst` prints
`[sync] Error: --conflict newst is not one of newest, local, canvas, ask.` and
exits without reading Canvas, because a typo silently degrading to "skip
everything" would look like a clean run.

### Deleting What the Other Side No Longer Has

A run deletes nothing unless you ask for it.

| Flag             | Available on   | Deletes                                                   |
| ---------------- | -------------- | --------------------------------------------------------- |
| `--prune-canvas` | `sync`, `push` | the Canvas modules and items whose local file you deleted |
| `--prune-local`  | `sync`, `pull` | the local files and folders Canvas no longer has          |
| `--prune`        | `sync`         | both of the above, in one run                             |

Each one asks before it deletes, and each lists every item first. `sync` and
`push` check the Canvas side of that list for student work: an assignment or a
graded discussion that already holds submissions is flagged on its own line, and
the question you answer names the grades. `sync --prune` lists both sides, since
it is the only command that deletes on both. A `--dry-run` prints the same
listing and asks nothing.

When you deleted a whole module folder, `--prune-canvas` deletes the module on
Canvas and not the pages, assignments and files in it. Those stay in the course,
in no module, and the listing and the report name each one. Delete the ones
nobody wants in Canvas: no later run names them.

Two guards sit behind that question either way. A Canvas item the sync state
never tracked is never a candidate, so a prune never deletes something a
colleague built by hand. And a local file git holds no copy of, because it has
uncommitted changes, is untracked or is ignored, is reported as skipped rather
than deleted.

A module folder stays too while an item of it is still on Canvas. When a
colleague drags the items of a module into another one and deletes the empty
module, `--prune-local` leaves your folder where it is, and the report names the
items, the module they are in now and the command that moves the files after
them, `npx coursewright movetomodule-item`. And when you delete a folder of
which a colleague had moved an item to another module in Canvas,
`--prune-canvas` leaves the old module until you have decided about that item:
put its file back into the folder of the module it is in now, or delete the item
in Canvas.

Nor does a prune take a module that holds something the other side has never
had. Add a file to a folder whose module a colleague has deleted in Canvas, and
`pull --prune-local` leaves the folder and names the file. The next `push` or
`sync` makes the module again with that file in it, and the files that were
deleted in Canvas are still listed as gone there. It works the same the other
way round: an item added in Canvas to a module whose folder you deleted keeps
the module from `push --prune-canvas`, and a `sync` or a `pull` brings the
folder back with that item in it.

The same goes for a file no sync reads: a `_draft-notes.md`, or anything in a
folder two levels deep. `--prune-local` leaves a module folder that holds one,
names it under "Skipped" and exits non-zero. Move it out or delete it, and run
the prune again. The images and other assets under `_files/` do go with the
folder, except one that a page in another module shows or a wrapper there names
in `file_ref`: that holds the folder back in the same way, until the file is in
a `_files/` folder that stays or nothing in the other module uses it. It does
not matter how the page shows the file, nor whether Canvas has the page: the
home page, an `.mdx` page and a draft of yours hold the folder back as well. A
file without a wrapper, whose item is gone from Canvas, stays for the same
reason. A page or a wrapper that the same run deletes holds nothing back, so two
deleted modules that use each other's files go together.

A subfolder stays while a file in it stays. Deleting a text header in Canvas
leaves the items under it in place, so `--prune-local` deletes the subfolder
only when every file in it goes too, and otherwise lists it with the files that
kept it. A file no sync reads keeps a subfolder as it keeps a module: the run
leaves the folder, names the file under "Skipped" and exits non-zero. So does an
image or another asset in its `_files/` that a page outside the subfolder shows
or a wrapper there names.

An empty side is never read as an instruction. When `course/` holds no module,
or the Canvas course holds none, while the sync state still tracks some, the run
stops, plans nothing and exits non-zero: see
[No Modules Found](troubleshooting.md#no-modules-found).

Read [Backing up a Canvas course](backups.md) before the first one. Deleting an
assignment takes its gradebook column and every grade in it, and no course
export brings those back.

### Running without a Terminal

A scripted run (CI, a cron job, a command with its input redirected) cannot
answer a question. What each flag does then is worth knowing before you put one
in a script.

- **A prune does not happen.** The run says so, carries on with the rest and
  exits non-zero. `--yes` is what lets `sync` delete without asking. `push` and
  `pull` have no `--yes`, so `push --prune-canvas` and `pull --prune-local`
  cannot delete anything in a script at all. A prune flag on `sync` together
  with `-y` is the only scripted route to a prune.
- **A conflict under `--conflict ask` is skipped**, listed with the remedy, and
  the run exits non-zero. Pin `--conflict local` or `--conflict canvas` instead.
- **A module contested under the default `--order ask` is left as it is** on
  both sides and named in the report. That does not fail the run, so a script
  that cares should pin `--order`.
- **A possible rename goes unanswered**, and neither path is touched. An item
  that is gone from Canvas raises no such question: the new file is created. A
  page, an assignment or a discussion that is still on Canvas in no module
  raises another one, whether the new file takes it or gets one of its own, and
  so does an item that an earlier run made and could not put in its module.
  Nothing is made until a `sync` or a `push` in a terminal has the answer: see
  [Troubleshooting](troubleshooting.md#still-on-canvas-in-no-module-in-the-report).
  Neither question fails the run: it exits 0 and leaves the files it is about as
  they are, at every run until somebody answers. So the report names both, and
  `--quiet` prints those two sections as well, under "Possible renames awaiting
  an answer" and "Still on Canvas, in no module".
- **A page that would lose something is skipped.** When the Canvas version holds
  an element that no pull writes into a file, such as a merged table cell or a
  `<picture>`, `sync` and `pull` ask before they write it over your file.
  Without an answer the file stays as it is, the report names the page and the
  elements, and the run exits non-zero, at every run until somebody answers in a
  terminal or takes the element out on Canvas. When your file has the element as
  well, the report says so: make the change of your colleague in the file by
  hand and push it, and nothing is lost. See
  [The round trip is lossy](limitations.md#push-and-pull-are-not-a-merge).
- **Two questions take no flag, and a piped `y` is the only way past them.** The
  first push to a Canvas course that already holds content is one.
  `pull --force` while the git guard is holding at least one file is the other,
  which includes every run outside a git checkout, where the guard covers the
  whole tree. Both say what they wait for, and a script answers with `echo y |`
  in front of the command. Neither writes anything when nothing answers, and
  both exit 1 rather than report the run they did not make as a success.

`sync -y` behaves the same way in a terminal: it confirms the prune and skips
the other questions rather than putting them to you.

A run exits 0 only when it did what it was asked, so `push && deploy` deploys
nothing after a push that did not finish. It exits non-zero after a write that
failed, after anything under **Skipped**, when Canvas would not give a list the
run needed (its pages, assignments or discussions), when a prune had nobody to
ask, and when one side holds no module at all. Items under **Left alone** and
orphans do not count, and neither does a prune you answer with no.

### The Sync State Is Part of the Commit

The sync state, `.canvas-sync.json`, records which Canvas object each of your
files is, and it is committed like everything else in the project. `status` only
reads it; the other three keep it current, so a run leaves a change there to
commit alongside the content that caused it. See
[Commit the sync state](git-and-github.md#commit-the-sync-state) for why a
second copy of the project is lost without it.

### Global Flags

```bash
npx coursewright --verbose <command>   # show API request details
npx coursewright --quiet <command>     # only show errors
```

### New Academic Year

See the [new academic year guide](new-academic-year.md) for switching your
materials to a new Canvas course at the start of a new academic year.

## Advanced Commands

```bash
npx coursewright reset-sync-state      # delete .canvas-sync.json and clear any leftover canvas_id fields
npx coursewright reset-canvas          # delete all modules, pages, assignments, and files from Canvas
```

See [advanced commands](advanced-commands.md) for details on these destructive
operations.

The command palette has matching entries, **Coursewright: Reset Sync State
(Destructive)** and **Coursewright: Reset Canvas (Deletes ALL Canvas Content)**.
Neither is in the Course Manager tree, in its title bar or in a right-click
menu: the tree is kept free of destructive commands by design, so no stray click
there can start one. Both still run in the shared terminal, where the CLI's own
y/N questions gate them. Back the course up first; see
[Backing up a Canvas course](backups.md).
