# Changelog

The Coursewright extension for VS Code. From 2.0 its version is the number of
the Coursewright release it was built with; up to 1.10.0 it had numbers of its
own. That is not necessarily the version a course project has installed: the
extension states which of those it supports and warns when a project is outside
that range.

## Unreleased

- **Breaking:** every id the extension declares now starts with `coursewright.`,
  before the first Marketplace release makes them permanent. The commands are
  `coursewright.<name>` (`coursewright.sync`) and carry the category
  Coursewright, so the palette shows "Coursewright: Sync with Canvas" and typing
  "Coursewright" finds them all, while the view's menus show the title alone.
  The settings are `coursewright.previewPort` and `coursewright.nodePath`; an
  old `courseManager.` name is still read when the new one is not set, until
  2.2. A keybinding made for an older extension names the old command id and
  needs the new one. The view, its container and the context keys moved with
  them.
- The extension's version follows Coursewright's: this one is 2.0.0-beta.1, the
  number `npx coursewright --version` prints for the release it was built with.
  A prerelease of the extension is not published on the Marketplace, which
  refuses prerelease versions; it is attached to the prerelease's GitHub release
  as `coursewright.vsix`.

- The tree marks what students do not see: a module, a subsection or an item
  that is unpublished says **unpublished** behind its name, and its tooltip says
  what that hides. Right-click a row, or a selection of rows, for **Publish**
  and **Unpublish**. **Publish with Everything in It** does a module or a
  subsection and all it holds, **Unpublish with Everything in It** a subsection
  and its items, and **Coursewright: Publish Everything...** in the palette the
  whole course, after a confirmation. They change your files, and Canvas follows
  with the next sync or push. An item or a module is marked when the website
  leaves it out, so a page that does not say anything about it carries no mark
  until a sync has taken the publish state from Canvas. In a course that does
  not use Canvas a subsection has none of these entries, because it hides
  nothing there, and a module has **Publish** and **Unpublish** alone; a
  subsection in a selection is left out, and a message says so. Needs a
  Coursewright later than 2.0.0-beta.1; with an older one the entries say so.
- A course that does not use Canvas no longer sees the Canvas commands. Until
  the project holds a `.canvas-sync.json`, or `.env` sets one of
  `CANVAS_API_URL`, `CANVAS_API_TOKEN` and `CANVAS_COURSE_ID`, the palette hides
  the sync commands, their dry runs, Push Module and the two resets; the Course
  Manager view's dropdown offers Coursewright: Init (Canvas Setup) instead of
  Sync, Push, Pull and Status; every row loses its Canvas buttons, and a
  module's right-click menu its Canvas entries; and the delete and merge
  confirmations leave out the sentence about Canvas. Init stays in the palette,
  and the commands appear as soon as it has written `.env`. It is the rule
  `npx coursewright --help` follows from Coursewright 2.0.
- Supports Coursewright 2.x: the engine range is now `>=1.10.0 <3.0.0`, so a
  project on 2.0 no longer gets the warning to update the extension.
- The message that refuses a drop mixing subsections and files is punctuated
  with a comma where it had an em-dash.
- The tutorial link in the empty Course Manager view points at the tutorial's
  new place in the Coursewright repository, `starter/course/01-getting-started`.
- **Needs Coursewright 1.10.0 or later.** Preview starts the site with the CLI's
  own `npx coursewright preview --port <port>` instead of `npm start`, so it
  works whatever the project's `package.json` scripts are called. A project on
  an older Coursewright gets the warning to update it.
- The commands that run in a terminal check first that the project has a
  Coursewright CLI, and when it has none they say what to do (run `npm install`,
  or open the course project folder) and type nothing. They now type
  `npx --no-install coursewright …`, which refuses instead of offering to
  download a package from the registry into a project that has not run
  `npm install` yet.
- The version check and the Node.js check read the Coursewright that actually
  runs. A project whose `node_modules/coursewright` names no usable `course`
  command falls back to its own `cli/index.js`, and both checks now read that
  one too, instead of the broken install.
- When `.env` and `.canvas-sync.json` name different Canvas courses, the message
  names the guide in `node_modules/coursewright/docs/`, where a course that
  installs Coursewright has it, and Open Guide opens that copy; a course made
  from the 1.x template still gets its own `docs/new-academic-year.md`.
- The warning that a course made from the 1.x template has an engine too old for
  the extension no longer tells you to run `update-from-upstream.sh`. It says to
  move the course to Coursewright 2 with `npx coursewright@2 migrate`, as
  [the migration guide](https://github.com/lars-derichter/coursewright/blob/main/docs/migrating-to-2.md)
  describes, and not to run that script: from 2.0 it would merge the layout of
  Coursewright's own repository into the course.
- The warning that a project's Coursewright is newer than the extension supports
  says where the newer extension is. A stable version says to choose Update in
  the Extensions view, and names the `coursewright.vsix` on the site for when
  the view offers none, as it does for an extension installed from that file. A
  prerelease, which VS Code does not update, names the file alone, and for a
  prerelease of Coursewright the file on that prerelease's release.
- **Open External Link** opens a web address only. An `external_url` that does
  not start with `http://` or `https://`, or that holds a space or a backslash,
  is not opened, and a message says so; any value used to go to the system's
  handler, a `file:` or `vscode:` address included. **New Item** asks for the
  same when the item is an external URL.
- The tree reads frontmatter as Coursewright does: a value between quotes, one
  that runs over more lines, an escaped emoji, a comment behind a value, a
  number. A glossary page Coursewright wrote has its menu and its buttons again,
  and **Open External Link** opens an address that stands on the line under
  `external_url: >-`. A page whose frontmatter Coursewright refuses is shown by
  its file name.
- The extension starts when you open a folder that holds a course, where it used
  to wait for a first click. In a course that uses Canvas the palette has the
  Canvas commands from the start. In a folder without a course it stays asleep.
- An extension from Coursewright 1.9.3 or before is still installed under
  another id, `local.coursewright`, and shows a second Course Manager with
  commands of its own. This one offers to uninstall it, once per version, and
  **Do Not Ask Again** ends the offer. Reloading the window finishes the
  uninstall. The offer goes in 2.2.
- **Breaking:** `coursewright.nodePath` is read from your user settings only. In
  a project's `.vscode/settings.json` it is ignored, under its old name
  `courseManager.nodePath` too, because a project you cloned could name any
  program there. Move it to your user settings if a project of yours sets it.
- The extension works in a workspace that is not trusted, where VS Code used to
  switch it off. It shows the tree and starts nothing; a command says how to
  trust the workspace, before it asks you anything, and works once you have.
- Several files dropped on the tree say once that the workspace is not trusted,
  that the project has no Coursewright installed, or that Node.js is missing or
  too old, where each file said it.
- On Windows a command typed into a PowerShell or Command Prompt terminal starts
  with `npx.cmd`. `npx` is a script in PowerShell, which Windows PowerShell
  refuses to run until you allow scripts. Ctrl+C asks
  `Terminate batch job (Y/N)?` before it stops one. A curly apostrophe in a
  value no longer ends it early in PowerShell.
- **Preview** knows its own site by a title that `course.config.yml` folds onto
  the next line or writes with an escape between quotes. It took any Docusaurus
  site on the port for this course's then.
- On Windows a search term of the form `%PATH:a=b%` is refused, with the reason.
  npm fills that form in from the variable when it starts Coursewright, in every
  terminal, so the search looked for something else.
- On Windows a terminal command is refused, with the reason, in a project whose
  folder has an `&`, a `^` or a `;` in its path. npm cannot start Coursewright
  from such a folder, and after an `&` it ran what followed as a command.
- After a window reload a command that carries a value (Search, a command for
  one module, an export) opens a new terminal, where it used to reuse one that
  was still open and guess which shell ran in it. A wrong guess could run a part
  of the value as a command. Commands without a value still reuse it, and
  Preview its own: the port in its line is a number.
- **Merge Items** in the palette no longer offers the item picked as the source
  for the target as well, and says so when a folder holds no other.
- **Merge Items** lists markdown files only, in both of its picks. A file of
  another kind, and a subsection as an item of its own, were offered too and
  refused after the confirmation.
- **Merge with Source** on the row that is the source itself says so before it
  asks for a confirmation, and leaves the source set. It used to ask first and
  fail after.
- **Open in Canvas** opens a web address only, as **Open External Link** does. A
  `CANVAS_API_URL` in `.env` that does not start with `http://` or `https://` is
  not opened, and a message says so.

## 1.10.0 (2026-12-09)

- The extension has an id of its own, `lars-derichter.coursewright`, and is a
  download at
  [coursewright.md/download/coursewright.vsix](https://coursewright.md/download/coursewright.vsix).
  Install it with Install from VSIX... in the Extensions view, and install the
  new download over it when a release comes out, because it does not update
  itself. A listing on the Visual Studio Marketplace and on Open VSX is prepared
  and not open yet. Until now it was installed from a course project with
  `npm run vscode:install`, under the id `local.coursewright`. VS Code treats
  the two ids as two extensions, so remove the old one once: run
  `code --uninstall-extension local.coursewright`, or uninstall the Coursewright
  entry whose publisher is `local` in the Extensions view.
  `npm run vscode:install` now does this for you.
- The extension works in a course project that installs Coursewright as a
  dependency, as well as in one made from the template: it runs the Coursewright
  CLI from `node_modules/coursewright` when the project has it there, and the
  template's own `cli/index.js` otherwise. In a window with several folders it
  picks the one holding `course.config.yml`. When it finds no CLI, its message
  says what to do: run `npm install` when the project lists `coursewright` in
  `package.json`, or open the course project folder itself.
- At startup the extension reads which version of Coursewright the open project
  has, and warns once per session when that is outside the versions it supports.
  The warning says what to update: the project, when its Coursewright is too old
  for the extension, or the extension, when the project's is newer than the
  extension knows.
- The extension has an icon of its own in the Extensions view.

## 1.9.3 (2026-12-09)

- The extension as it shipped inside Coursewright 1.9.3, installed from a course
  project with `npm run vscode:install`. Its history up to here is in
  [the Coursewright changelog](https://github.com/lars-derichter/coursewright/blob/main/CHANGELOG.md).
