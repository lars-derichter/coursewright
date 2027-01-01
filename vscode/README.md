# Coursewright for VS Code

[Coursewright](https://coursewright.md/) is a course development system for
teachers: you write a course as markdown files, preview it as a website, export
it to PDF and Word handouts, and sync it with Canvas LMS. This extension adds
Course Manager to VS Code, a sidebar and a set of palette commands for working
on a Coursewright course without the terminal.

## What It Needs

The extension drives the Coursewright CLI installed in the course project you
open, and does nothing without it. Open the course project folder itself, the
one that holds `course.config.yml`. The extension runs the CLI the project
installed in `node_modules/coursewright`, or the `cli/index.js` a course made
from the 1.x template carries. If the project lists `coursewright` in its
`package.json` but has not installed it, run `npm install` there first.

The CLI runs on your own Node.js, version 24 or later, found on the PATH VS Code
starts with; the `coursewright.nodePath` setting points it elsewhere.

No course yet?
[Your First Course](https://github.com/lars-derichter/coursewright/blob/main/docs/first-course.md)
walks through creating one from the Coursewright starter.

## What It Does

Browse your modules and items in a tree view, drag them into a new order or into
another module, drop files from Finder or Explorer straight into a module, push
to and pull from Canvas, publish items and hide them from students, create,
move, rename and delete items, search course content, and export to PDF or DOCX,
all without leaving VS Code.

The command palette reaches the same actions: type "Coursewright" there to list
them. The two commands that delete on a large scale, resetting the sync state
and emptying the Canvas course, exist in the palette only: no button, menu entry
or tree row starts one, so a stray click cannot.

## Versions

The extension has the version number of the Coursewright release it was built
with, and works with a range of Coursewright versions, older ones included. When
the project you open has one outside that range, the extension warns once per
session and tells you what to update: the project, when its Coursewright is
older than the extension needs, or the extension, when the project's is newer
than the extension knows.

How the extension is updated goes by where you installed it from. From the
Visual Studio Marketplace or Open VSX, VS Code updates it unless you turned
automatic updates off. From a file, `coursewright.vsix`, it does not update
itself: download the next one and install it over this one with **Install from
VSIX...** in the Extensions view. The latest stable version is
[coursewright.vsix](https://coursewright.md/download/coursewright.vsix) on the
Coursewright site. A prerelease, with a hyphen in its number such as
`2.0.0-beta.1`, is published to neither marketplace: its file is on
[the release of that version](https://github.com/lars-derichter/coursewright/releases).

## Documentation

- [VS Code Integration](https://github.com/lars-derichter/coursewright/blob/main/docs/vscode.md):
  every command, setting and tree action, and how the extension runs the CLI.
- [User Guide](https://github.com/lars-derichter/coursewright/blob/main/docs/user-guide.md):
  the day-to-day workflow, from writing to syncing with Canvas.
- [coursewright.md](https://coursewright.md/): the tutorial course, built with
  Coursewright.
- [Issues](https://github.com/lars-derichter/coursewright/issues): report a bug
  or ask for a change.

## Licence

The extension is released under the MIT licence; see `LICENSE`.

The C in the icon is drawn from the
[Special Elite](https://fonts.google.com/specimen/Special+Elite) typeface by
Brian J. Bonislawsky (Astigmatic), licensed under the
[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0). The VSIX
includes the licence as `media/LICENSE-special-elite.txt`.
