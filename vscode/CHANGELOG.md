# Changelog

The Coursewright extension for VS Code. Its version numbers are its own, and are
not the version of Coursewright a course project has installed: the extension
states which of those it supports and warns when a project is outside that
range.

## Unreleased

- The tutorial link in the empty Course Manager view points at the tutorial's
  new place in the Coursewright repository, `starter/course/01-getting-started`.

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
