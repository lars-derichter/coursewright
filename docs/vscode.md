# VS Code Integration

This page is the full reference behind the beginner guides:
[your first course](first-course.md) and [the user guide](user-guide.md) name
individual panel actions as they go and point back here for the rest.

Course commands are available in the VS Code command palette (Cmd+Shift+P /
Ctrl+Shift+P). Type "Coursewright:" to filter the list. This page names every
command by that palette label; a button's tooltip and a menu entry in the Course
Manager show the same name without `Coursewright:` in front. Twelve actions are
kept out of it, because they act on the tree item you clicked and can do nothing
without one: the inline **Push This Module to Canvas** and **Open in Canvas**
buttons, the **Sync This Module with Canvas**, **Pull This Module from Canvas**
and **Status of This Module** entries that sit beside push in a module's
right-click menu, **Open External Link** in an external URL item's right-click
menu, **Publish**, **Unpublish** and their two forms for a folder (see
[Published and Unpublished Rows](#published-and-unpublished-rows)), and the
two-step **Merge: Set as Source** / **Merge with Source**. The palette has its
own whole-course commands for syncing, and **Coursewright: Publish
Everything...**, plus **Coursewright: Push Module to Canvas...** and
**Coursewright: Merge Items**, which ask which module or item you mean.

Other commands are in the palette and nowhere else, and three of those are kept
out of the view on purpose: **Coursewright: Build Glossary**, **Coursewright:
Reset Sync State (Destructive)** and **Coursewright: Reset Canvas (Deletes ALL
Canvas Content)**. The Course Manager view has no entry for any of them, in its
title bar or in a right-click menu, so no stray click in the tree can start one.
Both resets run in the terminal, where the CLI's own y/N questions still gate
them.

### A Course Without Canvas

The Canvas commands stay out of sight until the course uses Canvas. A course
uses it once its project holds `.canvas-sync.json`, or once one of
`CANVAS_API_URL`, `CANVAS_API_TOKEN` and `CANVAS_COURSE_ID` is set in `.env`,
the rule by which `npx coursewright --help` lists them (see
[Canvas Sync](user-guide.md#canvas-sync)); a value set in the environment VS
Code was started from counts too. Before that, the palette offers none of the
sync commands, their dry runs, **Coursewright: Push Module to Canvas...**,
**Coursewright: Publish Everything...** or the two resets; the view's dropdown
offers **Coursewright: Init (Canvas Setup)** in place of Sync, Push, Pull and
Status; no row shows a Canvas button, and a module's right-click menu has no
Canvas entries; a subsection cannot be published or unpublished from its row,
and a module not together with everything in it, while a subsection in a
selection of rows is left out with a message saying so; and the delete and merge
confirmations leave out their sentence about Canvas. **Coursewright: Init
(Canvas Setup)** is in the palette throughout. The extension watches both files,
so the commands appear as soon as Init has written them, without a reload.

The extension starts when you open a folder that holds a course, so the Canvas
commands of a course that uses Canvas are in the palette before you have opened
the Course Manager. A course is recognised by a file at the root of an open
folder: `course.config.yml`, or `update-from-upstream.sh` in a course made from
the 1.x template. In any other folder nothing of the extension runs until you
open its view or choose one of its commands.

## Installation

The extension drives the Coursewright CLI installed in the course project you
open, and does nothing without one. It installs from a `.vsix` file, the
download below; a contributor can also build that file from the Coursewright
repository. The commands and settings are the same either way. Its id is
`lars-derichter.coursewright`, and it is listed on neither the Visual Studio
Marketplace nor Open VSX, so a search for Coursewright in the Extensions view
finds nothing.

### As a Download

Download
[coursewright.vsix](https://coursewright.md/download/coursewright.vsix), the
extension of the latest stable release, and install it one of two ways: choose
**Install from VSIX...** from the **...** menu at the top of the Extensions
view, or run

```bash
code --install-extension coursewright.vsix
```

in the folder you downloaded it to.

A course on a prerelease of Coursewright needs the extension of that prerelease,
which the site does not have: it is attached to the prerelease's own release on
GitHub, as
[The VS Code Extension During the Beta](migrating-to-2.md#the-vs-code-extension-during-the-beta)
says.

An extension installed from a `.vsix` does not update itself: install the new
download over it when a release comes out. You will know when it matters,
because the extension warns when the project's Coursewright is newer than it
supports (see [How It Works](#how-it-works)).

### From This Repository, for Development

In a clone of the Coursewright repository (not in a course project, which has no
such script):

```bash
npm run vscode:install
```

This packages the extension in `vscode/` with `@vscode/vsce` and installs it
into VS Code. Requires the `code` CLI to be available on your PATH.
`npm run vscode:package` stops after the packaging, leaving
`vscode/coursewright.vsix`. The icon is `vscode/media/icon.png`, rendered from
`icon.svg` beside it with `npm run vscode:icon`, which needs `rsvg-convert` (the
MacPorts port `librsvg`, or your package manager's librsvg).

### Moving from the Local Install

Up to Coursewright 1.9.3 the extension was installed only with
`npm run vscode:install`, under the id `local.coursewright`. VS Code treats that
and `lars-derichter.coursewright` as two extensions, so an editor holding both
shows two Course Manager icons, and the palette has the old commands, which
start with "Course:", beside the new ones. The extension notices and offers to
uninstall the older one. Choose **Uninstall**, then **Reload Window**. **Not
Now** leaves it until the next version of the extension asks, and **Do Not Ask
Again** for good; the 2.0 and 2.1 extensions make the offer, 2.2 does not.

By hand it is

```bash
code --uninstall-extension local.coursewright
```

or uninstalling the Coursewright entry whose publisher is `local` in the
Extensions view, then reloading the window. `npm run vscode:install` removes it
for you before it installs, and says so when there is nothing to remove.

### Node.js Requirement

The extension runs the course CLI with your own Node.js, the `node` that
`npx coursewright` finds in a terminal, so that has to be Node.js 24 or later
and visible on the PATH VS Code starts with. On macOS, VS Code started from the
Dock or Finder reads your login shell's environment, so a `node` that mise, nvm
or Homebrew puts on your shell's PATH is found there too. If VS Code does not
see it, set `coursewright.nodePath` (see [Settings](#settings)).

## Sidebar

The extension adds a **Course Manager** panel to the VS Code activity bar (book
icon on the left). It shows a tree view of all modules and items in the
`course/` directory.

When there is nothing to show, the panel carries a short welcome instead of a
blank page. With no folder open it points at **File > Open Folder**; in a
project with no modules yet (no `course/`, or a `course/` whose tutorial module
was removed at setup) it offers **Coursewright: Setup (First-Run Wizard)** as a
button and links the built-in tutorial module, live and in the Coursewright
repository.

### Tree Structure

- **Modules**: shown as folders, labelled from `_category_.json` or derived from
  the folder name. The numeric prefix is shown as a description.
- **Subheaders**: subfolders within a module, shown as collapsible groups.
- **Items**: course pages, assignments, discussions, quizzes, external URLs, LTI
  links, and files. Each of the seven has an icon of its own, chosen by the
  frontmatter `canvas_type`; a file declaring a type outside that set falls back
  to the page icon. Labels come from the frontmatter `title` (the same name
  Canvas and Docusaurus show); the filename is shown in the tooltip. An item
  without a title goes by its file name, and so does one whose frontmatter the
  CLI cannot read; `npx coursewright validate` names the line to put right.
  Clicking an item opens the file in the editor.

The view title bar carries VS Code's **Collapse All** button, and the tree takes
a multiple selection: Ctrl/Cmd-click or Shift-click several rows and
**Coursewright: Export Item to PDF/DOCX...** combines them into one document,
while a drag moves them as one batch.

### Published and Unpublished Rows

A row that students do not see says **unpublished** behind its name, and its
tooltip says what that hides. The mark is there for a module, a subsection and
an item of any type, and it is the row's own: in an unpublished module the items
that are published themselves carry none, although students see none of them.

Right-click to change it. The entries act on every selected row:

| Entry                               | Rows                    | What it does                                                       |
| ----------------------------------- | ----------------------- | ------------------------------------------------------------------ |
| **Publish** and **Unpublish**       | Every row               | Set the state of the item, the module or the subsection itself     |
| **Publish with Everything in It**   | Modules and subsections | Publish the folder and all it holds                                |
| **Unpublish with Everything in It** | Subsections             | Unpublish the heading and its items, which Canvas shows without it |

They run
[`npx coursewright publish` and `unpublish`](cli-reference.md#publish-and-unpublish),
which write the [`published` key](frontmatter.md#published-or-not) into your
files. Canvas follows with the next sync or push. **Coursewright: Publish
Everything...**, in the palette, marks the whole course after a confirmation,
which is what a course whose files say nothing yet needs before its first push.

The mark is on what
[the website leaves out](hosting.md#what-the-site-publishes), by the same rule.
In a course that uses Canvas that is also a module or an item without the key,
once a sync has taken the publish state from Canvas. Until then a row without
the key carries no mark, a new page included, because the website still shows
it; the push that creates that page on Canvas does leave it unpublished there.
In a course that does not use Canvas, or that has no `.canvas-sync.json` yet,
the mark is on what the files say is unpublished: a page that says
`published: false`, a file its folder lists, and a module whose
`_category_.json` says it. The one row the website does not go by is a
subsection, which is marked in a course that uses Canvas because its heading is
hidden there. That is also why **Publish** and **Unpublish** are on a subsection
in such a course only, and on every other row in any course; the two forms for a
folder with everything in it need a course that uses Canvas. The marks and the
entries need a Coursewright with `publish`, later than 2.0.0-beta.1; with an
older one only the pages that say `published: false` are marked, and the entries
say what to update.

### Inline Actions

Hover over a tree item to see inline action buttons:

| Button        | Rows                               | Action                            |
| ------------- | ---------------------------------- | --------------------------------- |
| Cloud upload  | Modules                            | Push that module to Canvas        |
| External link | Modules and every kind of item row | Open the item in Canvas (browser) |

Push is a module-sized operation: `push --module` is the narrowest the CLI goes,
so the cloud button sits on module rows only rather than on an item it could not
push by itself.

"Open in Canvas" takes the Canvas URL from `.env` and the ids from
`.canvas-sync.json`: an item's by the file's path, a module's by its folder
name. Pages, assignments, discussions and quizzes open their own Canvas page,
file items open the Canvas file view. An external URL item and an LTI link have
no page of their own, so they open as the module item they are, and a module row
opens the course's modules page anchored at that module. A subheader row has no
button: the Canvas text header it becomes has no URL of its own. An item with no
row yet is reported as not pushed rather than guessed at; a module with no id
yet opens the modules page unanchored, and says so. A `CANVAS_API_URL` that is
no web address, one that does not start with `http://` or `https://`, is not
opened, and a message says so. When `.env` and `.canvas-sync.json` name
different Canvas courses, the button opens nothing and explains the mismatch
instead, pointing at [New Academic Year](new-academic-year.md): the ids in the
state belong to the course they came from, so every CLI command makes the same
check before it uses them. To open the URL an external URL item points at, use
**Open External Link** in its right-click menu.

The sidebar's **Coursewright: New Item** creates pages, assignments,
discussions, external URLs, subsections and file items. A quiz or an LTI link is
a file you write yourself: see [Frontmatter](frontmatter.md).

### Context Menu

Right-click a module or item to access management commands. The command acts on
the element you clicked. For the management commands, names, positions, and
confirmation are collected through native VS Code dialogs and the CLI runs in
the background (no terminal pops up); the export and Canvas entries stream their
output in the shared terminal instead:

- **Coursewright: New Item** and **Coursewright: New Module**: create items or
  modules
- **Coursewright: Rename Item**, **Coursewright: Move Item**, **Coursewright:
  Rename Module**, **Coursewright: Move Module**: rename or reorder items and
  modules (rename pre-fills the current title, from the palette as from the
  tree, and confirming it unchanged renames nothing)
- **Coursewright: Move Item to Module**: move an item to a different module (or
  one of its subsections). Subsections themselves can also be moved, but always
  to a module root: they cannot be nested inside another subsection.
- **Coursewright: Delete Item** and **Coursewright: Delete Module**: delete an
  item or module, after a modal confirmation that names it by title, with its
  module or subsection and the path that goes
- **Open External Link** (external URL items only): open the URL in the item's
  `external_url` frontmatter. It needs no Canvas configuration, so it works
  before **Coursewright: Init (Canvas Setup)** and before the first push. It
  opens an `http://` or `https://` address only, and says so instead of opening
  anything else.
- **Merge: Set as Source** / **Merge with Source**, two-step merge: right-click
  the source item first, then right-click the target item to merge them. A modal
  names both items by title and place, and says which file is kept and which is
  removed. **Coursewright: Clear Merge Source**, in the same menu and the title
  bar's dropdown while a source is set, cancels the first step. A source that is
  moved, renamed or deleted before the second step is cleared, with a message
  saying so. **Merge with Source** on the source's own row says that the item is
  the source and merges nothing; the source stays set.
- **Publish** and **Unpublish**: see
  [Published and Unpublished Rows](#published-and-unpublished-rows)
- **Coursewright: Export Item to PDF/DOCX...**: export the item, or
  **Coursewright: Export Module to PDF/DOCX...** for the whole module. Select
  several items first (Ctrl/Cmd-click or Shift-click in the tree) to export them
  together as one combined document. You then pick PDF or Word.
- **Sync This Module with Canvas**, **Push This Module to Canvas**, **Pull This
  Module from Canvas** and **Status of This Module** (module rows only): run
  `sync`, `push`, `pull` or `status` with `--module` set to the module you
  clicked. These stream in the shared terminal rather than running in the
  background: their output is a report to read, and two of them stop for an
  answer. Sync asks which side wins when local and Canvas both reordered the
  module (the `--order` default is `ask`), and whether a path that vanished and
  a new one are one item renamed: one with the same title in the same folder, or
  one with the same name and another title in a folder you renamed. Push asks
  before the first push to a Canvas course that already holds content and that
  this project has never pushed to. The background runner would hang on any of
  those, at a prompt nobody can see.

Most of these commands also work from the command palette; you then pick the
module or item from a quick-pick list, with the active editor's module (or the
file itself) offered first and marked as current, so Enter confirms it. The
tree-bound commands named at the top of this page are the exceptions. Either way
the `npx coursewright` CLI does the work, so renumbering and the sync state
behave exactly as they do in the terminal, and the full output of a background
command is in the **Coursewright** output channel (View > Output).

Two row types carry less than the rest. Rename, move and delete are contributed
for pages, assignments, discussions, external URLs, files and subheaders, and
export for the same set minus subheaders, so a quiz or an LTI link offers the
**Open in Canvas** button and, in its menu, **Publish** and **Unpublish** alone:
the file names a Canvas object rather than holding anything to rename or export.
The two merge halves are narrower still: pages and assignments only, since a
merge deletes the source item, and on a discussion that takes the Canvas topic
and its replies with it. The palette reaches all of them: its pickers list a
module's entries by title, with the file name beside it, whatever type each one
declares, and typing either filters the list. **Coursewright: Merge Items**
lists the markdown files alone, in both of its picks, since a merge takes
nothing else: a PDF is left out, and a subsection is a folder to look into,
never an item to merge.

One command sits in the editor's right-click menu instead of the tree's:
**Coursewright: Split Item at Cursor**, offered on any markdown file inside
`course/`. It splits the file at the line the cursor is on, saving it first if
it has unsaved changes, so it needs an open editor rather than a tree row. When
that save fails, the split does not run. The menu offers it on every markdown
file, but it runs only on a course item, a page at module root or one subsection
down: a file under `_files/` or another `_` folder is refused. It is in the
palette too.

### Drag and Drop

Drag tree items to reorder them:

- **Modules**: drag a module onto another module to change its position. All
  modules are renumbered sequentially.
- **Items**: drag an item within the same module to reorder, or drag it onto a
  different module or subheader to move it there. Both source and target
  directories are renumbered automatically.
- **Subsections**: drag a subheader onto another module to move it there, or
  onto a sibling subheader / top-level item to reorder it within the module
  root. Subsections are never nested, so dropping one onto an item that lives
  inside a subsection is ignored.
- **External files**: drag files from Finder or Explorer onto a module,
  subheader, or item to add them as file items at that location. Each file is
  added by a run of its own; what stops all of them, a workspace that is not
  trusted, a project without its Coursewright installed or a Node.js that is
  missing or too old, is said once.
- **Several rows at once**: select rows with Ctrl/Cmd-click or Shift-click and
  drag the selection onto a module or subheader to append the batch there, or
  onto an item to give the batch that item's slot. The whole batch is checked
  before anything moves, and a drag mixing modules with items, or carrying more
  than one module, is refused with a message saying why. The rows then move one
  at a time; if one fails, the batch stops there, the rows before it stay moved,
  and a message names how many moved, the row it stopped at and why, and the
  rows it did not move.

Drops are translated into the corresponding CLI commands (`move-module`,
`move-item`, `movetomodule-item`, `new-item --type file`), so Canvas sync state
stays correct and the next push picks the changes up cleanly.

### Auto-Refresh

The tree refreshes automatically when files in `course/` are created, deleted,
or modified. Use the refresh button in the view title bar to manually refresh.

### Title Bar Menu

The title bar carries four buttons, in this order: **Coursewright: New Module**,
which asks for a name and adds the module after the last one; **Coursewright:
Search...**, which asks for a word or phrase and shows all matches (with
context) in the terminal; **Coursewright: Preview**, which starts the Docusaurus
dev server (if not already running) and opens the course in the browser; and
**Coursewright: Refresh Tree**, above. The dropdown repeats **Coursewright:
Preview** and adds **Coursewright: Sync with Canvas**, **Coursewright: Push to
Canvas**, **Coursewright: Pull from Canvas**, **Coursewright: Status** and
**Coursewright: Validate** for quick access to sync commands, plus
**Coursewright: Export Course to PDF/DOCX...**, a quick pick to export the full
course, only flagged items, or a curated selection via a table of contents.
While a merge source is set, it also offers **Coursewright: Clear Merge
Source**. Choosing the TOC option opens the generated list for editing and
reveals **Coursewright: Export via TOC...** once it is ready; when the list
already exists, it opens that instead, unless you choose to regenerate it and
confirm.

## Commands

### Setup

| Command                                | Description                                    |
| -------------------------------------- | ---------------------------------------------- |
| Coursewright: Setup (First-Run Wizard) | Course name, language, templates, look, Canvas |
| Coursewright: Init (Canvas Setup)      | Interactive Canvas API setup                   |

### Sync

| Command                                  | Description                                |
| ---------------------------------------- | ------------------------------------------ |
| Coursewright: Sync with Canvas           | Two-way sync: newest wins, nothing deleted |
| Coursewright: Sync with Canvas (Dry Run) | Preview a sync without writing anything    |
| Coursewright: Push to Canvas             | Push all modules to Canvas                 |
| Coursewright: Push to Canvas (Dry Run)   | Preview push without making changes        |
| Coursewright: Push Module to Canvas...   | Pick a module from a list and push it      |
| Coursewright: Pull from Canvas           | Pull Canvas course into local markdown     |
| Coursewright: Pull from Canvas (Dry Run) | Preview a pull without writing anything    |
| Coursewright: Status                     | Compare local vs Canvas state              |
| Coursewright: Validate                   | Check course content for errors            |
| Coursewright: Check                      | Run every pre-ship check in the terminal   |

### Module Management

| Command                     | Description                                        |
| --------------------------- | -------------------------------------------------- |
| Coursewright: New Module    | Create a module after the last one (asks the name) |
| Coursewright: Move Module   | Move a module to a different position              |
| Coursewright: Rename Module | Rename a module                                    |
| Coursewright: Delete Module | Delete a module and renumber remaining             |

### Item Management

| Command                             | Description                                                           |
| ----------------------------------- | --------------------------------------------------------------------- |
| Coursewright: New Item              | Create a page, assignment, discussion, url, subsection, or add a file |
| Coursewright: Move Item             | Reorder an item within its module                                     |
| Coursewright: Move Item to Module   | Move an item to a different module                                    |
| Coursewright: Rename Item           | Rename an item                                                        |
| Coursewright: Delete Item           | Delete an item and renumber remaining                                 |
| Coursewright: Merge Items           | Merge two markdown items into one (asks for the source, then another) |
| Coursewright: Clear Merge Source    | Forget the item Merge: Set as Source chose                            |
| Coursewright: Split Item at Cursor  | Split the active file at the cursor into two files                    |
| Coursewright: Publish Everything... | Mark every module and item in the course as published                 |

### Search

| Command                 | Description                               |
| ----------------------- | ----------------------------------------- |
| Coursewright: Search... | Find a word or phrase across course files |

### Export

| Command                                    | Description                                              |
| ------------------------------------------ | -------------------------------------------------------- |
| Coursewright: Export Item to PDF/DOCX...   | Export the selected item(s): multi-select combines them  |
| Coursewright: Export Module to PDF/DOCX... | Export a whole module                                    |
| Coursewright: Export Course to PDF/DOCX... | Export the full course, only flagged items, or via a TOC |
| Coursewright: Export via TOC...            | Render the curated `exports/toc.md` after editing it     |

See [export styling](export-styling.md) for customising fonts, colours, and
margins.

### Preview and the Tree

| Command                    | Description                                             |
| -------------------------- | ------------------------------------------------------- |
| Coursewright: Preview      | Start the Docusaurus dev server and open the course     |
| Coursewright: Refresh Tree | Rebuild the sidebar tree by hand, when a watcher missed |

### Advanced

Palette only, by design: see the top of this page. Read
[Advanced commands](advanced-commands.md) and
[Backing up a Canvas course](backups.md) first.

| Command                                                 | Description                                              |
| ------------------------------------------------------- | -------------------------------------------------------- |
| Coursewright: Build Glossary                            | Regenerate module glossary pages from the glossary YAML  |
| Coursewright: Reset Sync State (Destructive)            | Delete `.canvas-sync.json` and the ids left in files     |
| Coursewright: Reset Canvas (Deletes ALL Canvas Content) | Delete every module, page, assignment and file on Canvas |

## Settings

Two settings, under **Course Manager** in the settings UI:

| Setting                    | Default | What it does                                         |
| -------------------------- | ------- | ---------------------------------------------------- |
| `coursewright.previewPort` | `3000`  | The port the preview runs on                         |
| `coursewright.nodePath`    | empty   | The `node` the background runner starts the CLI with |

Up to 2.0.0-beta.1 the two were called `courseManager.previewPort` and
`courseManager.nodePath`. The 2.0 and 2.1 extensions still read an old name when
the new one is not set, and 2.2 stops, so rename them in your settings. Every
command id changed the same way, from `course.<name>` to `coursewright.<name>`
(`coursewright.sync`): a keybinding made for an older extension names the old id
and needs the new one.

**Coursewright: Preview** starts the dev server with
`npx --no-install coursewright preview --port <port>` and opens that port in the
browser, so set it when something else on the machine already holds 3000, or
when two courses are open in two windows: each preview needs a port of its own,
and Preview refuses a port where another course's site answers. It is read on
every run, so a change takes effect on the next preview rather than after a
reload. A value that is not a port number between 1 and 65535 (a float, a
boolean, `0`, a string like `"007"`) draws a warning naming the value, and the
preview falls back to 3000; a plain digit string such as `"3001"` is accepted,
because that is the mistake a settings file invites.

Left empty, `coursewright.nodePath` means the first `node` on the PATH VS Code
started with. Set it to the full path of a node executable when VS Code is
started without the PATH your terminal has, which can happen on Linux and
Windows when it is launched from a desktop menu. Whichever `node` it is, the
background runner asks it for its version, in the project folder so a version
manager's shim answers for the version the project pins, and refuses to start
the CLI when that is older than `engines.node` in `package.json`. The error
names the `node` it found, its version and the version needed. A change to the
setting takes effect on the next run; a change to PATH needs VS Code restarted.
It is read from your user settings only, or from the remote settings in a remote
window. A project's `.vscode/settings.json` cannot set it, nor its old name,
because a project somebody else made must not choose the program that runs on
your machine; VS Code says beside the line that the setting applies in user
settings only.

## How It Works

- Commands whose output is a report to read run in a shared **Coursewright**
  terminal: Setup, Init, Sync, Push, Pull, Status, Validate, Build Glossary, the
  two reset commands, the three dry runs, Search, Push Module, the four
  module-scoped Canvas actions on a module row, and all four export commands.
  One step inside Export Course is the exception: choosing the table-of-contents
  option writes `exports/toc.md` through the silent runner and opens it for
  editing; only the render that follows, from **Coursewright: Export via
  TOC...**, reaches the terminal. The terminal is also where the two resets ask
  their y/N question, Reset Canvas after printing an inventory of what it is
  about to delete.
- A terminal that is still running something is never reused: while Sync waits
  for an answer about a reordering both sides made, a second command would be
  typed straight into that prompt as its answer. The next command opens
  **Coursewright 2**, and so on up to five, before falling back to the most
  recently used one. Idle terminals are reused, lowest number first, and a
  closed terminal frees its number. Preview keeps a terminal of its own, outside
  that pool.
- A terminal that was open before the window reloaded is reused only for a
  command without a value in its line, such as Sync or Validate. Which shell
  runs in it is not known, and a value is quoted differently in each shell, so a
  command that carries one opens a new terminal: Search, the commands for one
  module and every export. Close the old ones when you no longer need them: for
  these commands the five above count without them. Preview goes on using its
  own terminal from before the reload: the one value in its line is the port, a
  number, which every shell reads the same. The extension cannot see a shell you
  start by hand inside a Coursewright terminal (`cmd` typed into PowerShell,
  `bash` into either), which reads the next line by its own rules, so start a
  search or a command for one module in a terminal left as it was opened.
- Structural commands (new/rename/move/delete, merge, split, publish/unpublish,
  and every drag and drop) run the CLI silently in the background instead, and
  report three ways. A run that succeeds puts the last line of its output in the
  status bar for five seconds and refreshes the tree. A run that fails raises an
  error notification carrying the first line of the error, with a **Show Log**
  button that opens the **Coursewright** output channel. A run that succeeds and
  still writes to standard error raises a warning notification with the same
  button, because a warning that only reached the log would go unread: the case
  this exists for is a delete whose renumbering strands a Canvas object. The
  full output is in that channel either way.
- After a successful run, **Coursewright: New Item** opens the page, assignment,
  discussion or external URL it created, and selects a new subsection or file
  item in the tree; **Coursewright: Rename Item**, **Coursewright: Move Item**
  and **Coursewright: Move Item to Module** select the item where it now is. The
  runner learns the path from the `CW_RESULT` line the CLI prints when the
  runner sets `CW_RESULT=1` (see [Items](cli-reference.md#items)); that line
  stays out of the status bar and the output channel.
- Background runs are serialised: one at a time, in the order they were started,
  because two of them would renumber the same directory and rewrite
  `.canvas-sync.json` on top of each other. A ten-row drop is ten queued runs.
  Whatever is outstanding shares one status-bar spinner, which appears only once
  something has been running (or waiting) for longer than three quarters of a
  second, and goes away when the last run settles. A run that has not finished
  in five minutes is killed.
- The background runner starts the course CLI with your own `node`, checked once
  per session against the CLI's `engines.node`. The CLI is the one the project
  installed, the file `node_modules/coursewright/package.json` names as
  `bin.course`, the same file `npx coursewright` runs in a terminal; in a
  project made from the 1.x template, which carries the CLI itself, it is
  `cli/index.js`. When both exist, the installed one wins, unless its
  `bin.course` names no file that is there: then the `cli/index.js` runs, and
  the version check and the Node check read that one's `package.json` too. It
  used to run the CLI on VS Code's own Electron binary, whose bundled Node
  (20.15 in VS Code 1.93, the oldest version the extension supports) cannot load
  the CLI's dependencies, so every background command failed there before the
  CLI printed a line. Terminal commands were never affected: they run in your
  shell, typed as `npx --no-install coursewright`, the form that refuses instead
  of offering to download a package from the registry when the project has none.
- On Windows the line says `npx.cmd` in a PowerShell or Command Prompt terminal.
  In PowerShell `npx` is a script, and Windows PowerShell on a new Windows
  refuses to run one (see
  [Troubleshooting](troubleshooting.md#running-scripts-is-disabled-on-this-system)).
  `npx.cmd` is the same program and runs whatever the policy. A value with a
  character that means something to the Command Prompt, such as a `%` or a `&`
  in a search term, has a `^` before it in the line; the command gets the value
  without it. One form no line can carry: a search term such as `%PATH:a=b%`,
  which Windows fills in from the variable of that name when npm starts the
  command, in Git Bash too. The extension says so and types nothing. Nor can a
  line start Coursewright in a project whose folder has an `&`, a `^` or a `;`
  anywhere in its path, such as `R&D\loops`: npm's own launcher fails there, and
  after an `&` it runs what follows as a command. The extension says so there
  too and types nothing, so rename or move the folder; what the Course Manager
  does without a terminal works in it. Both hold for `npx coursewright` typed by
  hand as well: see
  [Troubleshooting](troubleshooting.md#is-not-recognized-as-an-internal-or-external-command).
  Stopping a command with **Ctrl+C** asks `Terminate batch job (Y/N)?`: answer
  `Y`. In Git Bash and WSL, and on macOS and Linux, the line says `npx`.
- The background runner needs one of those two in the open folder, and says what
  to do when there is neither. A project whose `package.json` lists
  `coursewright` but has not installed it is told to run `npm install` in the
  project folder; any other folder is told to open the course project folder
  itself, the one that holds `course.config.yml`. Nothing is spawned in either
  case, and the terminal commands and Preview give the same message and type
  nothing.
- The CLI both of them run is code in the open folder, so in a workspace VS Code
  does not trust (Restricted Mode) the extension shows the tree and starts
  nothing: no background run, no terminal command and no Preview. Each says so
  before it asks you anything, and names **Workspaces: Manage Workspace Trust**,
  VS Code's own command for it. What runs no Coursewright works there as well:
  the refresh button, **Open in Canvas**, **Open External Link**, and setting or
  clearing a merge source. Once you trust the workspace the next command runs,
  without a reload.
- In a workspace with several folders, the course project is the first folder
  that holds `course.config.yml`, then the first that carries a CLI, then the
  first folder. The extension never looks above or below an open folder, so open
  the project folder itself rather than a folder inside or above it.
- The workspace check blocks on one thing. `validateWorkspace` stops a command
  when no workspace folder is open at all; a workspace with no `course/`
  directory only draws a warning pointing at Setup, and the command runs
  regardless. Setup, Init and the two reset commands are exempt from the check
  altogether, because none of them reads `course/`: Setup is the command the
  warning names, so firing it during a Setup run would interrupt the run that
  answers it.
- **Coursewright: Push Module to Canvas...** presents a quick-pick list of all
  module folders so you can select which one to push, with the active file's
  module listed first.
- **Coursewright: Preview** checks whether this course's Docusaurus site is
  already running on the configured port. If not, it starts
  `npx --no-install coursewright preview --port <port>` in a Preview terminal
  and opens the browser as soon as the server responds, or gives up after two
  minutes and points at that terminal. A response counts only when it is a
  success page that Docusaurus generated and whose title is the `title` in
  `course.config.yml`; anything else on the port (another application, another
  course's preview, an error page) draws an error naming the port, with a button
  that opens the `coursewright.previewPort` setting, and nothing is opened or
  started. Running Preview again while the server is still starting says so
  instead of starting a second one, and closing the Preview terminal during
  startup stops the wait.
- At activation the extension reads the version of the project's engine from
  disk, from `node_modules/coursewright/package.json` or, in a project made from
  the 1.x template, from the project's own `package.json`, and compares it with
  the range of engine versions it declares. Outside that range it warns once per
  session and says which side to update: an engine older than the extension
  needs means updating the project (`npm install coursewright@latest`; a project
  made from the 1.x template is told to move to Coursewright 2, as
  [Migrating a 1.x Course to Coursewright 2](migrating-to-2.md) describes, and
  not to run its update script, for the reason
  [Updating Your Project](updating-your-project.md#a-course-made-from-the-1x-template)
  gives); one newer than the extension knows means updating the extension. When
  the version cannot be read it says nothing.
- The extension ships no dependencies. Everything it needs lives in its own
  JavaScript files, because the installed extension sits in
  `~/.vscode/extensions` with no `node_modules` beside it, and resolving a
  package from the opened workspace instead would let any folder you open run
  code in the extension host. That is why `helpers.js` parses `.env` itself
  instead of calling `dotenv`, which the CLI uses for the same file. A test
  keeps the two in step: it runs the shapes a hand-edited `.env` takes through
  both readers and pins the handful where they still differ, so CI reports it if
  either side moves. The frontmatter of a page is read by hand as well, for the
  keys the tree shows, and held to the CLI's own reader the same way: a list, a
  mapping or a date under one of those keys reads as a key that is not there. A
  block written in a form the tree does not read is not read at all, and its
  page goes by its file name though the CLI reads it: a value with an anchor, an
  alias or a tag, a key behind a `?`, a `<<`, a block between braces, a tab in
  front of a key, a text between quotes in a list or a mapping that runs on at
  the margin of the block.
