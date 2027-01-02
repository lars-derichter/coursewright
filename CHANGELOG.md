# Changelog

## Unreleased

Coursewright 2.0 is a package a course installs rather than a template it
copies. `npx coursewright new` makes a new course from the starter, which holds
the course, its two guides in `context/`, two workflows a few lines long and a
`package.json` that depends on the npm package `coursewright`; the template
repository `lars-derichter/coursewright-starter` gives the same course. The CLI,
the site configuration, the themes, export styles, templates, documentation and
skills all live in that package, in `node_modules/coursewright/`, and an update
is `npm install` followed by `npx coursewright upgrade`. The VS Code extension
stays a download of its own. A course made from the 1.x template keeps working
as it is; moving it to 2.0 is a migration, which `npx coursewright migrate`
carries out and
[Migrating a 1.x Course to Coursewright 2](docs/migrating-to-2.md) describes.

### Breaking Changes

- **For a course on 2.0.0-beta.1:** `npx coursewright upgrade` no longer keeps
  the scripts in `package.json` current, and `npx coursewright check` no longer
  reports on them. The starter now gives a new course five scripts, `start`,
  `build`, `serve`, `check` and `format`, and they are yours from then on. Your
  course keeps the 25 it has, and all but one go on working. The one that stops
  is `hooks:install`, which ran a file the package no longer ships: replace it
  with `"hooks:install": "coursewright hooks install"`, or delete it and run
  `npx coursewright hooks install` when you want the pre-push hook. The other
  nineteen beyond the five go on working, and you may delete them: `preview`,
  `clear`, `check:links`, `course:setup` and the `canvas:*`, `module:*` and
  `item:*` aliases run the same commands as `npx coursewright <command>`, and
  `format:check` runs `npx prettier --check .`. Keep `build` and `check`: the
  shared workflows run `npm run build` and `npm run check`, and now fail naming
  the script when one is missing. The `scripts` a `.coursewright-managed.json`
  still lists are ignored and left out the next time `upgrade` writes the file.
  See [npm Scripts](docs/cli-reference.md#npm-scripts).
- **For every course:** the website reads a `.md` page as GitHub Flavored
  Markdown, as Canvas and the exports always did, and compiles only a file named
  `.mdx` as MDX. Braces are text now, so `{1+1}` shows as written rather than as
  `2`, and `<br>`, an HTML comment and an autolink such as
  `<https://example.org>` no longer stop the build. The first build or preview
  after the update compiles every page again, so the site's cache needs no
  `npx coursewright clear` for this. A `.md` page that uses MDX (an `import` or
  `export` line, a React component, a `{…}` expression meant to run) now shows
  that code as text: rename the page to `.mdx`, or set `markdown.mdx: true` in
  `course.config.yml` to read every `.md` page as MDX again. Set the key if the
  page also goes to Canvas or into an export: an `.mdx` file is a page of the
  website and nothing else. `npx coursewright validate` now warns about a tag no
  HTML element has, such as `<String>` in `List<String>` outside backticks,
  which GitHub Flavored Markdown reads as a tag that hides the word (not in a
  course with `markdown.mdx: true`, where a tag can be a component); and about a
  footnote, which shows on the website and in exports but reaches Canvas as
  plain text. See [Markdown](docs/markdown.md) and
  [Markdown or MDX](docs/customisation.md#markdown-or-mdx).
- **For every course:** the website build fails on a link, an image or a
  reference definition in a page whose target resolves outside `course/`, naming
  the file, the line and the target, where it used to copy that file into the
  public site; `npx coursewright validate` reports a reference definition that
  leads out as an error too, in a `.md` page and in an `.mdx` one, whether a
  link uses it or not. A path through the `@site/` alias counts when it names a
  file outside `course/` and `static/`, and so does a path from the site's root
  that climbs out of `static/` (`/../evaluations/key.pdf`). And the shared
  deploy workflow now runs `npm run check` before `npm run build` and publishes
  nothing when it fails. That reaches a course with the first deploy after this
  release, whatever version of the package the course has installed, because a
  course calls the workflow at the `v2` tag. From then on a deploy stops on
  everything `npm run check` fails on, where it used to publish regardless: an
  error from `validate`, a broken link between pages, a glossary that is out of
  date, a theme or an export style that cannot be found, a failing command under
  `checks.extra`, or a `package.json` without a `check` script (the starter has
  always had one). Warnings stop nothing. Run `npm run check` before the next
  push to `main` and fix each error it reports. Move what a link out of
  `course/` points at under `course/_files/` or the module's `_files/`, or drop
  the link. See
  [What the Site Publishes](docs/hosting.md#what-the-site-publishes).
- **For a course that syncs with Canvas:** a module or an item without
  `published: true` is unpublished. A file you make by hand without the key goes
  to Canvas hidden, a file item included, which Canvas used to publish on
  upload; and taking the line out of a file that has it unpublishes the item
  with the next `sync` or `push`. In a course that has synced before, run
  `npx coursewright sync` or `npx coursewright pull` once and commit what it
  writes: every file gets the state it has on Canvas, and nothing there changes.
  For pages that are not on Canvas yet, run `npx coursewright publish <path>`,
  or `npx coursewright publish --all` when the whole course is meant for
  students. A script of your own that writes pages or modules has to write the
  key, `published: true` in frontmatter and
  `"customProps": { "published": true }` in a `_category_.json`. The commands,
  the Course Manager and the skills write it for you.
  `npx coursewright validate` warns about each module and item without the key,
  in one line for a course whose publish state no sync has taken from Canvas
  yet; `npx coursewright status` lists what is unpublished; and a push says how
  many items it sent up hidden for want of the key. A course that does not use
  Canvas needs no key. See
  [Published or Not](docs/frontmatter.md#published-or-not).
- **For a course that syncs with Canvas:** the website and the exports follow
  the publish state Canvas has. They leave out an item without
  `published: true`, and every page of a module that is not published, so a
  module you keep hidden until its week comes is not on the website before that
  either. Nothing changes with the update itself: a course keeps the website it
  has until the first `sync` or `pull` has written the publish state into its
  files, and after one with `-m` until the other modules had their turn. Look at
  what that run marks as `published: false` before you push the commit, and run
  `npx coursewright publish <path>` for a module or a page that belongs on the
  website: that publishes it on Canvas with the next sync, because it is one
  state for both. An unpublished subsection hides its heading on Canvas and
  nothing on the website. A link from a published page to an unpublished file in
  a module keeps its words and loses the link, as a link to an unpublished page
  does, and the file is not built into the website. A page that shows such a
  file as an image loses the image, on the website and in the exports, and keeps
  its alt text; so does one that shows a file of an unpublished module. In a
  course that uses Canvas `npx coursewright validate` warns about each such
  page. What the files mark as unpublished stays out in every course, a module
  that says `published: false` with everything in it, so the pages Canvas hid
  are not back on the website while `.canvas-sync.json` is gone, as after
  `reset-sync-state`. A module made since the last sync, without the key, is
  left out as well once every module on Canvas has had its turn. See
  [What the Site Publishes](docs/hosting.md#what-the-site-publishes).
- **For every course:** an item marked `published: false` is no longer on the
  website or in an export. The production build leaves the page out, sidebar and
  sitemap included, while the preview still shows it under a draft banner; a
  published page that links to it keeps the words and loses the link; and every
  export, the markdown one included, leaves it out and says so. Until now such
  an item, kept unpublished on Canvas, was public on the site and in every
  handout. Check which items carry `published: false` before the next deploy:
  one you meant to show on the site needs the line removed, or set to `true`,
  which publishes it on Canvas as well. See
  [What the Site Publishes](docs/hosting.md#what-the-site-publishes).
- **For a course with an `external_url` that is not a web address:** an external
  URL item, or an external tool's launch URL, must now start with `http://` or
  `https://` and hold no space or backslash; write a space as `%20`.
  `npx coursewright validate` reports any other value (`javascript:`, `file:`,
  `data:`, `mailto:`) as an error naming the file, push refuses to send it to
  Canvas, the website and the exports show it as text rather than a link, and
  the VS Code extension's Open External Link will not open it. Run
  `npx coursewright validate` and replace each value it names with a web
  address, or turn a `mailto:` link into a sentence on a page. `new-item --url`
  takes a web address only for the same reason.
- **For a course with a frontmatter block that names a language:** a block whose
  first line is `---js`, `---yaml` or `---` followed by any other word is
  refused rather than read, by every command (with the file named) and by the
  website build, because the parser runs a `---js` block as JavaScript. Change
  the first line to `---` and write the block as YAML. A plain `---` block, the
  only kind Coursewright writes, is read as before.
- **For a course that names `thomas-more`:** the Thomas More theme and export
  style are no longer built in. `theme: thomas-more` in `course.config.yml` now
  stops the website build and preview, a PDF or Word export, and `sync`, `push`,
  `pull` and `status`, before any of them reads or writes anything;
  `export.style: thomas-more` stops a PDF or Word export. Each says so in a
  message naming the built-ins, and `npx coursewright check` fails on either.
  They live in the package `coursewright-thomas-more`, which is not on the npm
  registry yet. Copy its `theme.css` to `sources/thomas-more/theme.css` and its
  `export-style/` folder to `sources/thomas-more/export-style/`, set
  `theme: sources/thomas-more/theme.css` and
  `export.style: sources/thomas-more/export-style`, and commit the folder with
  the config. Its README has the same steps. A course made from the 1.x template
  needs none of this: `npx coursewright migrate` keeps the copy it has in
  `sources/thomas-more/` and rewrites the two keys. A theme or style that
  `course.config.yml` names by a path that does not exist also stops them now,
  where it used to warn and fall back to the default. See
  [A Theme and Style from a Folder](docs/customisation.md#a-theme-and-style-from-a-folder).
- **For a course with files in `course/` that git ignores:** `sync` and `pull`
  no longer overwrite or delete such a file. Git holds no copy of it, as with an
  untracked file, and the guard on uncommitted work passed it over. It is now
  listed under "Skipped" as `git-ignored`, with what helps, and the run exits 1;
  a module folder or a subfolder that holds one is not pruned. So a file you
  keep out of git and let a pull refresh from Canvas is no longer refreshed, and
  a script that reads the exit code fails where it passed.
  `git status --ignored -- course` lists the files. Take each out of
  `.gitignore` and commit it, or keep a copy outside `course/` and run
  `npx coursewright pull --force` when the Canvas version is the one you want:
  that still overrides the guard, and counts these files in its question. A
  `.DS_Store` or `Thumbs.db` your `.gitignore` names does not count. See
  [`(git-dirty)` under Skipped](docs/troubleshooting.md#git-dirty-under-skipped).
- **For a course with a custom command named `publish` or `unpublish`:** the two
  names are Coursewright's own now, for the commands that mark what is published
  on Canvas. A command of yours under either name is no longer loaded, with a
  warning on every run, and typing the name runs the new command instead of
  yours. Give yours another name in its own file, one that `commands:` in
  `course.config.yml` lists, and in whatever script calls it. See
  [The Publish State](docs/cli-reference.md#the-publish-state).
- **For a course with a custom command named `new`:** the name is Coursewright's
  own now, for the command that makes a course. The file that registers yours is
  no longer loaded, with a warning on every run, so a second command in that
  file is gone with it, and typing `npx coursewright new` in the course is
  refused, because a course is not made inside another one. Give yours another
  name in its own file, and in whatever script calls it. See
  [CLI Reference](docs/cli-reference.md#new).
- **For the VS Code extension:** its command ids, settings, view and context
  keys start with `coursewright.` instead of `course.` and `courseManager.`. A
  keybinding you made names the old command id, `course.sync` for instance, and
  needs the new one, `coursewright.sync`. Rename the settings
  `courseManager.previewPort` and `courseManager.nodePath` to
  `coursewright.previewPort` and `coursewright.nodePath` in your settings; the
  extension reads the old names when the new ones are not set until 2.2. In the
  palette every command now carries the category Coursewright. See
  [Settings](docs/vscode.md#settings).
- `npx coursewright` finds its project by `course.config.yml` alone, in the
  folder you run it from or a folder above it. It no longer falls back to the
  folder Coursewright itself sits in, which in a course made from the 1.x
  template was the course, from wherever the command ran. Run commands from
  inside the course project. A course without a `course.config.yml` needs one,
  even an empty file, to be found.
- `update-from-upstream.sh`, its `update-from-upstream.conf` and the
  `/upstream-update` skill are gone, and with them the 1.x route of merging each
  release into a copy of the tooling. A course that installs Coursewright
  updates with `npm install` and `npx coursewright upgrade`, or with
  `/project-update` for the whole job. A course made from the 1.x template keeps
  its own copy of the script and the skill until it migrates. In a course that
  installs the skills, the next `npx coursewright skills install` or
  `npx coursewright upgrade` deletes `.agents/skills/upstream-update/` when you
  never edited it, and keeps and reports a file of it you did edit.
  `/course-context-init` no longer looks for the update configuration. See
  [Updating Your Project](docs/updating-your-project.md).
- **For a course made from the 1.x template:** do not run
  `./update-from-upstream.sh` again until the course has migrated. The script
  merges the `main` branch of Coursewright's repository, and from this release
  that branch holds the package's own repository, which is not laid out as a
  course. Nothing in the script notices: the merge puts the tutorial project in
  `starter/` beside your course and replaces `package.json` and the deploy
  workflow with ones that act on `starter/` or wait to be called, so
  `npm start`, `npm run build` and the GitHub Pages deploy stop serving your
  course. If it has run, undo its one commit, "Import upstream updates from
  coursewright", with `git revert`. See
  [Updating Your Project](docs/updating-your-project.md#a-course-made-from-the-1x-template).
- A course no longer carries copies of Coursewright's workflows or runs its
  tests. A course that installs Coursewright runs the course checks and the
  GitHub Pages deploy that Coursewright's own repository defines:
  `course-checks.yml` and `deploy.yml` there can be called from another
  repository, and the starter's two workflows are callers a few lines long,
  pinned to `@v2`, a tag that follows the newest 2.x release, or the newest
  prerelease until 2.0.0 is out. The deploy's caller grants the token
  `pages: write` and `id-token: write`; neither needs a secret, and a course
  without Pages switched on still sees its deploys skipped rather than failed.
  The course has no `npm test` of its own: `npx coursewright check` and
  `npm run build` are what the checks ask of it. See
  [Hosting](docs/hosting.md#setting-it-up).
- **For a course made from the 1.x template:** the writing-style and
  course-context guides `npx coursewright setup` writes into `context/` link to
  the docs and templates through `node_modules/coursewright/`, where a course
  that installs Coursewright has them. In a course where Coursewright is the
  repository itself, those links point at a folder that does not exist; the
  guides read the same, but a click on such a link goes nowhere.
- React, React DOM and `@mdx-js/react` are peer dependencies: the course project
  installs them, as the starter's `package.json` does, because Docusaurus
  resolves them from the site's own folder. `clsx`, which nothing in
  Coursewright uses, is no longer installed with it.
- `sync` and `pull` ask before they write a page over your file when the page on
  Canvas holds an element markdown has no form for, such as a merged table cell
  or a preformatted block. They used to leave it out without a word, and the
  next push took it off Canvas. The question names the page and the elements. A
  run that cannot ask skips the page, says so and exits non-zero, so a scheduled
  `pull` can start to fail on such a page: run it once in a terminal and answer,
  or take the element out on Canvas. A page that is new here is written as
  before, and the report names what was left out. An element of that kind added
  on Canvas now counts as a change; a colour or a width still does not. See
  [Running without a Terminal](docs/user-guide.md#running-without-a-terminal).
- `sync`, `push`, `pull` and `status` exit non-zero when they could not do what
  they were asked, where these cases used to exit 0: Canvas would not list the
  pages, assignments or discussions of the course; a prune had nobody to ask, so
  nothing was pruned; `course/` or the Canvas course holds no module; Canvas
  would not delete the file a renamed binary left behind, or would not say
  whether an orphaned file is in use; a renumbered module's links could not be
  updated. A script that runs a command with `--prune-canvas` or `--prune-local`
  and without `-y` fails from now on whenever there is something to prune: drop
  the flag, or use `sync -y`, the one command that takes it. The messages print
  under `--quiet` too, and so does what a run lists under Skipped, which a quiet
  run used to fail on without a word. See
  [Running without a Terminal](docs/user-guide.md#running-without-a-terminal).
- `status` and a dry run exit 1 for a course with an item that the run refuses,
  where they used to exit 0: a page, an assignment or a discussion that shows a
  file outside `course/`, or a file item whose binary is not there or cannot be
  read. So does a dry run with `--prune-local` that would leave a subfolder for
  a file in it that no sync reads. The run exits 1 in both cases, as it did. A
  script that runs `status` before something else, or a course with it under
  `checks.extra`, fails on such a course from now on. The item or the file is
  named below the report with the reason: put it right, and the exit code is 0
  again. See
  [One Engine, Four Commands](docs/user-guide.md#one-engine-four-commands).
- **For the VS Code extension:** its next release needs Coursewright 1.10.0 or
  later in the project, and warns in an older one that the project needs
  updating. See
  [its changelog](https://github.com/lars-derichter/coursewright/blob/main/vscode/CHANGELOG.md).
- **For work on Coursewright itself:** the course this repository ships, the
  tutorial module, the two guides in `context/`, `course.config.yml`,
  `evaluations/`, `sources/` and `.env.example`, moved into `starter/`, the
  folder a new course is built from. The repository root is the tooling alone
  and holds no course, so `npx coursewright` refuses there; `npm start`,
  `npm run build`, `npm run check` and the other project scripts run in
  `starter/`, and `npm run course -- <command>` runs any other command there.
  The built site still lands in `build/` at the root. The root
  `docusaurus.config.js` is gone; the configuration the package ships serves
  `starter/`. A `.env` at the root is no longer read: the Canvas credentials for
  a live test of the tutorial go in `starter/.env`. Run `npm run hooks:install`,
  which now calls `npx coursewright hooks install` in `starter/`, once more: a
  pre-push hook installed before this runs the check at the root, where it now
  refuses every push. See
  [Contributing](docs/contributing.md#contributing-with-a-pull-request).
- **For work on Coursewright itself:** `npm run test:template` is gone. Its
  checks on the repository's own files, the docs, skills, workflows, templates
  and the starter's guides, moved to `test/repository/` and run with `npm test`:
  they stayed out of it only because a 1.x course ran this repository's
  `npm test` over files it had replaced, and a course made from the starter has
  no `test/` at all. See
  [Tests](docs/tests.md#checks-on-this-repositorys-own-files).
- **For a course with links or images written as HTML:** `validate` and
  `check-links` now follow an `<a href>` and an `<img src>` with a relative
  path, and report one whose target is not there as an error, so `npm run check`
  and with it a deploy stop on it. One that leads out of `course/` also fails
  the build of the website. Such a link or image was dead on the website and on
  Canvas before. Run `npm run check` after the update and fix what it names.
- **For a course with an image or a player written as HTML whose file is
  missing:** `npm run build` stops on `<img src="_files/gone.png">`, and on such
  an address in a `srcset`, naming the page, the line and the address, as it
  always did for `![](_files/gone.png)`. The website used to be built with a
  broken image. `validate`, which a deploy runs first, reports the same image as
  an error, but not in what it does not read, such as a `_partial.mdx` a page
  imports. Put the file back or take the image out. An address on the web, a
  `data:` address, one from the root of the website and one without an extension
  still pass. A picture in a `<source srcset>` or in the `poster` of a `<video>`
  has the same rule, for the build and for `validate`, and so has what plays:
  the `src` of a `<video>`, an `<audio>`, a `<source>` in either and a
  `<track>`. The website takes along each of these that is there. It was built
  without the file before, whether you had it or not, so a player with a
  relative address had nothing to play. An `<iframe>` keeps its address as you
  typed it.
- **For a course with theme components of its own:** `useDocusaurusContext()` no
  longer gives a component the `presets`, `plugins`, `themes` and
  `staticDirectories` of the site's configuration: `siteConfig.plugins` is
  `undefined` there. Docusaurus writes all it gives a component into the
  JavaScript every visitor loads, and those four named the pages the site hides
  and the folders of the machine that built it. A component that read one of
  them reads what it needs from `customFields` instead, which is public. See
  [What the Site Publishes](docs/hosting.md#what-the-site-publishes).
- **For a course with a `docusaurus.config.js`, a component or a plugin of its
  own:** `npx coursewright build` searches the website it built, and exits 1
  when a file in it names an unpublished page, file or module, holds the
  contents of one, or names the folder of the project, of the package or your
  home folder. The deploy then publishes nothing. A configuration that does not
  start from `createConfig` builds a page that says `published: false` like any
  other, so a course with one that builds today can stop. Start the
  configuration from `createConfig`, or take out what the message names. A build
  with `--dev`, which has the drafts and the project's folder in it, now exits 1
  in any course. Otherwise a course without any of the three gets the same
  search and it finds nothing today: it is there for a later version of
  Docusaurus that writes its files another way. For a find you have read and may
  publish there is a way past the stop: `--allow-leaks` in the `build` script of
  `package.json`, `coursewright build --allow-leaks`, makes it a warning in your
  own build and in the deploy. Pages and files that are in the site whole are
  listed first and apart, and `npx coursewright check` warns while a script
  there has the flag. See
  [Troubleshooting](docs/troubleshooting.md#gives-away-what-should-not-be-on-it).

- **For a course that exports to PDF or Word:** a page is read as GitHub
  Flavored Markdown there too, where pandoc's own markdown used to apply. What
  only pandoc knew now shows as typed, as it always did on the website: maths
  between dollar signs, a citation, a definition list, a grid table, a `Table:`
  caption, `^super^`, an inline note (`^[…]`), attributes in braces such as
  `{width=50%}` after an image, and a raw block marked `{=typst}` or
  `{=openxml}`. `~sub~` is struck through, as it is there. Look for those in
  your pages if you wrote them for the export: write a note as `[^1]` with its
  text below, give an image the size it should print at or write it as
  `<img src="_files/a.png" width="300">`, and leave Typst to the `template.typ`
  of a style of your own. Markdown inside a block of HTML prints as typed as
  well, up to the first blank line or the end of the list item it is in, as the
  website shows it: put a blank line after a `<div>` that holds a link, an image
  or `**bold**`. Quotes come out as you typed them rather than curled, and `--`
  and `...` stay as they are, in a PDF too and with every pandoc from 3.8 on. So
  does the hyphen of `-5`, which a PDF printed as a minus sign in most places.
  The same goes for the text of a label you set under `labels:`. See
  [How a Page Is Read](docs/export-styling.md#how-a-page-is-read).

- **For a course that exports a page with a remote image at an `http://` or a
  `//host/…` address:** a PDF or Word export leaves the image out and keeps its
  alt text, with a line that names the page and the address. An image at an
  `https://` address is fetched as before, by the machine that exports, and is
  left out in the same way when it cannot be fetched or when what comes back is
  no image, where the first used to print some twenty lines of pandoc's and the
  second stopped the PDF. One over 20 MB is left out as well, and one whose
  server gives no answer within some 30 seconds is named as such: see
  [Images from the Web](docs/exporting.md#images-from-the-web). Write the
  address with `https://`, or download the image to the `_files/` folder of the
  module.
- **For a course with a `defaults.yml` of its own that names a reader:** a
  `from:` or `reader:` in `sources/export-style/defaults.yml` is ignored, with a
  warning, and the export goes on. `from: markdown` there brought pandoc's own
  dialect back, in which `$x$` is maths and an `@Override` is a citation that
  stops the PDF; a page is now GitHub Flavored Markdown in every export, as it
  is on the website and on Canvas. Take the line out. What only that dialect
  has, maths among it, prints as typed.
- **For a course that exports to PDF or Word with a pandoc older than 3.8:** the
  export now refuses it, where it took 3.1 before. Ubuntu 24.04 packages 3.1.3.
  Run `pandoc --version`, and install a current one from
  [pandoc.org](https://pandoc.org/installing.html), on Ubuntu and Debian the
  `.deb` from its [releases](https://github.com/jgm/pandoc/releases), when it is
  older. The markdown export needs no pandoc.
- **For a course with an export style of its own:** Typst reads only the files
  that lie directly in the style's folder or in `sources/export-style/`, each by
  its name alone. A `template.typ` you copied from a shipped style needs no
  change, its logo included. One you made read another file by an absolute path
  stops with "file not found": put that file beside the template and write
  `image("banner.png")`. See
  [What a Template Can Read](docs/export-styling.md#what-a-template-can-read).

- **For a course with a `filter.lua` of its own:** in a Word export the `src` of
  an image is its path in the project, `course/01-intro/_files/a.png`, where it
  was the full path of the file. In a PDF export it still is the full path. A
  `filter.lua` you copied from a shipped style needs no change: it leaves images
  alone. One that opens the file `src` names finds none in a Word export: ask
  pandoc for the image instead, `pandoc.mediabag.fetch(el.src)`, which gives it
  in both. See [How a Page Is Read](docs/export-styling.md#how-a-page-is-read).
- **For every course:** `npx coursewright check` and `validate` now fail on a
  mistake in `course.config.yml`: a key Coursewright does not know, a value of
  the wrong type, or one outside a fixed list, such as a language there are no
  labels for. They used to warn and pass, so a course that has lived with such a
  warning fails its next `check`, and with it the pre-push hook, the course
  checks and the deploy. The message names the key and what was probably meant
  (`unknown key "titel". Did you mean "title"?`): correct the line or delete it.
  Every other command warns and goes on, as before. See
  [Mistakes in the Settings](docs/customisation.md#mistakes-in-the-settings).
- **For a script that runs `reset-canvas`:** the command asks for the name of
  the course instead of a `y`, so `printf 'y\n' | npx coursewright reset-canvas`
  now deletes nothing and exits non-zero. Pass the name or the ID of the course
  instead: `npx coursewright reset-canvas --confirm-course "API sandbox"`. In a
  terminal it shows the course's name, code, term and host, whether it is
  published and how many students it has, and starts only when you type the
  name. `--dry-run` is as it was. See
  [reset-canvas](docs/advanced-commands.md#reset-canvas).
- **For a course with a `.env` that git tracks:** `npx coursewright validate`
  fails on it, and so do `check`, the pre-push hook and the deploy workflow: a
  push would publish your Canvas API token. Run `git rm --cached .env`, which
  leaves the file on your computer, put `.env` on a line of its own in
  `.gitignore` and commit both. A token that was ever committed stays in the
  history: delete it in Canvas and create a new one. Nothing in the file is read
  or printed.
- **For a course written on macOS or Windows:** `npx coursewright validate`, and
  `check` with it, compares the capitals of an address with those of the file:
  `_files/Photo.JPG` for `_files/photo.jpg` is an error that names both
  spellings. macOS and Windows open such a file, so a course passed every check
  on the author's computer and the deploy, which runs on Linux, stopped or left
  the image out. The same goes for an address in `static/`, a link to a page, a
  `file_ref` and a `quiz_ref`. Run `npm run check` after the update and write
  each address it names as the file is named.
- **For a course written on Windows with a backslash in an address:**
  `![](_files\plan.png)` is an error in `npx coursewright validate` and in
  `check-links`, and so in `check`, and a push no longer uploads the file. A
  backslash in an address is a letter of the name to the website and a separator
  to Windows alone. Windows opens the folder for it, so a course passed every
  check on the author's computer, and the deploy, which runs on Linux, stopped
  on the image. All three read it as the website does now, on every system, and
  the two checks say to write `/`, for an address from the root of the website
  (`/img\logo.png`) too. Run `npm run check` after the update and write `/` in
  each address it names.
- **For a course with a link from the root of the website in an HTML tag or
  behind a reference:** `<a href="/plan.pdf">` and `[r]: /plan.pdf` are errors
  in `npx coursewright validate`, and so in `check`, with the form that works,
  `[text](/plan.pdf)`: the website build stops on such a link even when the file
  is in `static/`. A route of the website written that way, such as
  `<a href="/intro/welcome">`, is an error as it is in a markdown link: link to
  the page's file. An image in such a tag gets a warning, since it shows only on
  a website at the root of its address.
- **For a course whose `theme` or `export.style` is a path out of the project:**
  such a path, through a link as well, is refused by name, in
  `course.config.yml` and in the answers of `npx coursewright setup`, and stops
  `check`, the website build, an export and a sync. It worked on the computer it
  was written on and failed where the website is built, and `setup` read
  whatever file it was given. Copy the file or the folder into `sources/` and
  name that path. `npx coursewright export --style` still takes a style from
  anywhere. See
  [A Theme and Style from a Folder](docs/customisation.md#a-theme-and-style-from-a-folder).
- **For a course with a link to a file behind a reference:** `[plan][r]` with
  `[r]: _files/plan.pdf` is an error in `npx coursewright validate`, and so in
  `check`, with the form that works, `[plan](_files/plan.pdf)`. The website
  follows a link behind a reference to a page and to nothing else, so its build
  stopped on this one as on a broken link while `validate` only warned that the
  file would not reach Canvas. A link behind a reference to a page that is not
  there, `[r]: 09-gone.md`, is an error too, where `validate` said nothing and
  the build stopped. An image written that way is shown by the website, and a
  push sends it as it sends an inline one. A reference to a file on your own
  computer, `[r]: file:///…`, is an error as it is in an inline link: put a copy
  in a `_files/` folder and link to that.
- **For a course with an image behind a reference:** the website shows an image
  that takes its address from a definition, `![plan][p]` with
  `[p]: _files/plan.png`. It wrote the path into the page as typed and left the
  file out, so the image was broken on the published site. Such an image is now
  what the same image written inline is, in an `.mdx` page too, and that goes
  for one that is wrong as well: where the file is not there, is a folder, or
  has an address that does not decode, the build of the website stops and
  `npx coursewright validate` has an error, so `npm run check` and a deploy stop
  too. All of them passed with a broken image before. Run `npm run check` after
  the update, and correct the address in each definition it names or take the
  image away.
- **For a course written on macOS with accented letters in a file name:** an
  address with the letter in the other Unicode form than the file, such as
  `_files/café.pdf` with a loose accent copied from the Finder, is an error in
  `npx coursewright validate`, and so in `check`, where a Mac said nothing. The
  same goes for an address in `static/`, a `file_ref` and a `quiz_ref`. The
  deploy, which runs on Linux, stopped on it with "file not found" and a path
  that looked right. The message writes the letter out in both, and says which
  of the two to change: type the accented letters of the address again, or give
  the file a name without accents. An address with a loose accent is an error on
  a Mac also when the file has the very same name, as after a copy from the
  Finder: git commits the name with the letter as one character there
  (`core.precomposeunicode`), so the deploy has another name than your folder
  lists. Where git commits a name as it is listed, that name counts.
- **For a course that syncs with Canvas and lists a file with an accented letter
  under `unpublished_files`:** where a `_category_.json` writes the letter in
  the other Unicode form than the folder lists the file in, as in a clone of a
  course from a Mac, where git changed the form of the file name and not of the
  list, a push on macOS published the file on Canvas although the list says it
  is unpublished, and students could open it. The next sync or push closes such
  a file: students who could open it no longer can. To see whether your course
  has one, run `npx coursewright status` after the update and before the next
  sync. It says `Canvas: 1 item unpublished`, or a higher number, for what it is
  about to close, in a course where you unpublished nothing yourself since the
  last sync. A file students have to keep comes off the list with
  `npx coursewright publish <path>`.
- **For a course with a link to a folder:** `[next](../02-next/)` is an error in
  `npx coursewright validate`, and so in `check`, behind a reference and in an
  HTML tag as well, where `validate` said nothing and the website build stopped.
  Link to a page in the folder; the message names the first one. A link to the
  home page (`../`), which the website follows, was an error and passes now, and
  a push no longer refuses the page that holds it. In a project with a
  `docusaurus.config.js` of its own or a `src/pages` folder such a link is a
  warning: one of the pages those add may have that address.
- **For a course with a link to an `.mdx` file in a folder nested too deep:** a
  link to an `.mdx` file two folders or more below its module,
  `[x](01-sub/02-deep/x.mdx)`, is an error in `npx coursewright validate`, and
  so in `check`, where it was a warning. The website has no page there, so its
  build stopped on the link. Move the file up, into the module or the folder
  right below it, or take the link away.
- **For a course with a broken link on its home page:**
  `npx coursewright validate`, and so `check`, reads `course/index.md` and any
  other `.md` page beside the modules, such as `course/LICENSE.md`, and reports
  what is wrong with a link, an image or an address on it as it does for a page
  in a module. It passed those pages by, and the website build stopped on them.
  Correct each address it names, on a page that says `published: false` too,
  where the build did not look. A link from a page in a module to one of them,
  `[home](../index.md)`, was an error although the website follows it, and is a
  warning now: on Canvas it leads nowhere. A link to a page by its address on
  the website, `[start](/getting-started/first-steps)`, is right on such a page
  and in an `.mdx` page, where it was an error.
- **For a course with a download card on its home page or in an `.mdx` page:** a
  `file_ref` that names no file, a folder or a file outside `course/` is an
  error in `npx coursewright validate`, and so in `check`, on a page beside the
  modules and in an `.mdx` page as well. The website build stopped on it.
  Correct the path, or take `canvas_type: file` off the page.
- **For a course with a symbolic link to a page outside `course/`:** such a
  link, or one to a folder with a page in it, is an error in
  `npx coursewright validate`, and so in `check`. A sync and an export skip it,
  and the website build stopped on it with a message that did not name it. Put
  the page itself in the course, or take the link away. A link to a page that is
  unpublished or a draft passes, as in the build.
- **For a course with a symbolic link to a file in `course/` that is no page of
  the website:** a link named as a page, `02-link.md`, that leads to a file the
  website leaves out (a name that starts with `_` or a dot, a folder nested too
  deep) or to a file that is no markdown, and a link to a folder of such files,
  is an error in `npx coursewright validate`, and so in `check`. The website
  build stopped on it with a message that did not name it. Put the page itself
  there, or take the link away.
- **For a course with a page that says `draft: true`:** a link to such a page is
  an error in `npx coursewright validate`, and so in `check`. The key is
  Docusaurus's own: the website leaves the page out when it is built, and that
  build stopped on the link, though the preview shows the page and the link
  works there. Take `draft: true` out of the page or take the link away, or
  write `published: false` instead, which hides the page on Canvas and in an
  export as well and lets the build keep the words of the link. A draft that no
  page of the website links to is no error, and a sync and an export treat it as
  they did.
- **For a course whose website has no page at its root:** that is an error of
  `npx coursewright validate` now, so `npm run check` fails on it and the shared
  deploy workflow stops there. The website build stopped on it already, with a
  list of broken links to `/` on every page, because the title in the navigation
  bar leads there. The home page, `course/index.md`, is missing, says
  `published: false` or `draft: true`, or has another address in `slug`; the
  error says which. Write a home page, take the line out of the one you have, or
  give the page that belongs there `slug: /`. A course you only sync with Canvas
  or export, and never build a website from, needs a home page for the check as
  well: a `course/index.md` with a `title` in its frontmatter and a line of text
  is enough, and it goes to neither Canvas nor an export. A course made from the
  starter has one. In a project with a `docusaurus.config.js` of its own or a
  `src/pages` folder it is a warning. See
  [`validate`](docs/cli-reference.md#validate).
- **For a course with a tab in front of a key in the frontmatter, or an empty
  place between two commas in a list there:** that is an error of
  `npx coursewright validate` now, so `npm run check` fails on it and the shared
  deploy workflow stops there. The website build stopped on such a page already,
  because the website reads frontmatter with a stricter reader than the
  commands. The error names the page and the line: put spaces in front of the
  key, or take the extra comma out.
- **For a course with two pages whose names differ in the number alone:** that
  is an error of `npx coursewright validate` now, so `npm run check` fails on it
  and the shared deploy workflow stops there. The website knows a page by its
  path without the numbers, so `37-pub.md` and `38-pub.md` in one folder are one
  page to it, as are `01-intro/01-goals.md` and `02-intro/01-goals.md`, a `.md`
  and an `.mdx` file of one name, and `pub.md` beside `02-pub.md`. Its build
  stopped on them already, with "The docs plugin found docs sharing the same
  id", also when one of the two is unpublished or a draft. The error names the
  pages: give one of them another name in the part after the number, with
  `npx coursewright rename-item` or `rename-module`, so that the links to it
  follow. Canvas and an export never minded, so a course you only sync or export
  gets the error as well. In a project with a `docusaurus.config.js` of its own
  it is a warning. See [`validate`](docs/cli-reference.md#validate).

- **For a course with a module folder called `shared` or `course-icons`, without
  a number:** `npx coursewright validate` fails on it, and `push` and `sync`
  stop before they send anything. The files a module `shared` holds go to the
  same folder on Canvas as those of `course/_files/`, and those of a module
  `course-icons` to the folder of the callout icons. Two files of one name there
  replaced each other without a word: an `info.svg` of your own became the icon
  in every note. Give the folder a number (`01-shared`) and run
  `npx coursewright check`, which names the links to correct. `status` and
  `pull` warn about it and go on. A folder that a command or a pull made has a
  number already.
- **For a course with a backslash in the name of a file or a folder:**
  `npx coursewright validate` fails on it, and with it `check`, the pre-push
  hook, the course checks and the deploy; `sync`, `push`, `pull` and `status`
  stop on it before they ask Canvas anything, and name the file. macOS and Linux
  allow such a name, `02-a\b.md`, and a zip made on Windows can leave one
  behind: `01-week\01-a.md` as one file, where a folder and a file were meant. A
  sync reads the backslash as the `/` between two folders: a push failed on such
  a page with "no such file or directory" at every run, and for a picture with
  such a name it wrote a sync state that the next run refused to read.
  `validate` passed the file and an export read it, so nothing said what was
  wrong. Rename the file or the folder; a link to it follows when you use
  `rename-item`. A sync state that a beta wrote with such a name in it is still
  refused ("the key uses a backslash"): rename the file, take the row the
  message names out of `.canvas-sync.json`, and push. See
  [The Folder Structure Is a Contract](docs/limitations.md#the-folder-structure-is-a-contract).
- **For the VS Code extension:** `coursewright.nodePath`, the `node` the Course
  Manager runs Coursewright with, is read from your user settings only. In a
  project's `.vscode/settings.json` or in a workspace file it is ignored from
  now on, and so is its old name `courseManager.nodePath`: a project you cloned
  could name any program there, and the extension started it. If your project
  sets it, move the line to your user settings (**Preferences: Open User
  Settings (JSON)** in the Command Palette). Without it the extension uses the
  first `node` on your PATH.

### New

- Coursewright is an npm package. The package carries the CLI, the site
  configuration and plugins, the themes, export styles, templates, documentation
  and skills, the starter with its tutorial, and none of this repository's tests
  or the extension. It installs the command `coursewright`, and `course` as a
  shorter name for it. `require('coursewright')` gives `createConfig`,
  `loadCourseConfig` and `scanCourse`, and `require('coursewright/docusaurus')`
  the site configuration alone; nothing else in the package can be required. See
  [Custom Commands](docs/customisation.md#custom-commands).
- `npx coursewright new <folder>` makes a new course in one command, without a
  GitHub account: it writes the starter into a folder that is new or empty, with
  the skills and the records `npx coursewright upgrade` keeps, runs `git init`
  and `npm install`, offers on a terminal to run `npx coursewright setup`, and
  lists what comes next, with a `cd` line that is quoted for your shell, or the
  folder's path where no line is safe: a name with a `$` on Windows, or a folder
  on another drive there. It makes no commit. It refuses a folder that holds
  anything but the `.git` of a repository without files or a file the system
  left there, a folder inside a course, and on Windows a folder with an `&`, a
  `^` or a `;` in its path, where npm starts no command. When a step fails it
  says what was made and what finishes it. After the install it says what npm's
  count of vulnerabilities means, and never to run the `npm audit fix --force`
  npm suggests;
  [Troubleshooting](docs/troubleshooting.md#npm-install-reports-vulnerabilities)
  has the whole of it, and what npm's warning about install scripts is.
  `--no-install` leaves the install for later. The package carries the starter
  for it, tutorial included, which takes it from 1.5 to 2.1 MB. See
  [CLI Reference](docs/cli-reference.md#new).
- The guides and the tutorial start a first course at `npx coursewright new`:
  the README's quick start, [Your First Course](docs/first-course.md), which
  tells the steps in full, and the tutorial's setup pages. A GitHub account is
  no longer one of the first steps.
  [Git and GitHub](docs/git-and-github.md#putting-the-course-on-github) has the
  step that puts an existing course there, and the route from the template
  repository.
- The README says what Coursewright needs, with the version of each program and
  what works without it, and which systems it is tested on:
  [Requirements](README.md#requirements).
  [Troubleshooting](docs/troubleshooting.md#getting-started) opens with what
  goes wrong before the first preview, PowerShell refusing `npx` on a fresh
  Windows included.
- The starter is what a new course starts from, in the package and as the
  template repository `lars-derichter/coursewright-starter`, built from
  `starter/` by the same code at each release. It holds the tutorial module, the
  two guides in `context/`, `course.config.yml`, a `package.json` that depends
  on Coursewright, its own `README.md`, `AGENTS.md`, the two workflow callers,
  ignore files and editor settings, and the skills, already installed.
  `npx coursewright setup` offers to replace its README, as it does the 1.x
  template's. See [Your First Course](docs/first-course.md#4-make-your-course).
- `npx coursewright upgrade` brings the files Coursewright keeps in a course up
  to date after the course moves to a new version: the workflows in
  `.github/workflows/` that call Coursewright's, the block between the
  `coursewright:begin` and `coursewright:end` markers in `.gitignore` and
  `AGENTS.md`, and the skills. What you edited is kept and reported, what you
  deleted stays deleted, and everything outside the markers, a workflow of your
  own and `package.json` are never touched. `--dry-run` shows what it would
  change, and `--force` replaces your edits too. What it wrote is recorded in
  `.coursewright-managed.json`, to commit with the files. The starter's other
  files, such as `.editorconfig`, `.env.example` and the five scripts in
  `package.json`, are given once and never upgraded. See
  [CLI Reference](docs/cli-reference.md#upgrade).
- `npx coursewright check` warns, without failing, when those files or the
  skills lag the installed version of Coursewright, and names
  `npx coursewright upgrade`.
- `npx coursewright hooks install` installs the pre-push hook the package ships,
  which runs `npm run check` before every `git push`. See
  [CLI Reference](docs/cli-reference.md#hooks-install).
- **For a course made from the 1.x template:** `npx coursewright migrate` moves
  the course to 2.0. Run in the course's root, it prints the whole plan and
  writes nothing; `--apply` carries it out, in a clean git tree only. It removes
  the tooling 1.10.0 shipped, writes the starter's workflow callers,
  `AGENTS.md`, `.gitignore` (your own lines kept below the starter's, with any
  1.x rule that still ignores a file in your folder) and settings files,
  rewrites `package.json` to depend on Coursewright with your own scripts and
  dependencies kept, installs the shipped skills over their 1.x copies, and
  writes the records `npx coursewright upgrade` and
  `npx coursewright skills install` keep. A tooling file you edited, a command
  added to `cli/index.js` for one, is listed with where that kind of change goes
  now; your course and every file the tooling never shipped stay as they are. It
  never commits, pushes or talks to Canvas, reads no `.env`, and needs the
  course on 1.10.0 first. See
  [Migrating a 1.x Course to Coursewright 2](docs/migrating-to-2.md).
- A new skill, `/project-update`, moves a course that installs Coursewright as a
  dependency to a newer version. `npm install` and `npx coursewright upgrade` do
  the mechanical part and keep whatever you edited, which also means a release's
  change to a workflow, a marked block or a skill you edited never arrives. The
  skill reads the changelog between the two versions first and says what changes
  for your course, predicts what the upgrade will replace and what it will keep,
  and proposes the merge for each kept part, along with what the starter and the
  templates changed in files the upgrade never touches. After approval it
  installs, upgrades, merges, fixes what the release's new rules flag in
  `course/`, runs `npx coursewright check` and `npx coursewright build`, and
  commits at the points approved in its proposal. On a new major version it
  stops at the breaking changes and asks before anything else. It never passes
  `--force` without showing what that would discard, never syncs with Canvas and
  never pushes. In a course made from the 1.x template it stops and names the
  migration guide. Six skills now need the Coursewright CLI. See
  [AI Assistants](docs/ai-assistants.md#project).
- `npx coursewright serve` serves the website `npx coursewright build` made, and
  `npx coursewright clear` deletes that build and Docusaurus's cache.
  `npm run serve` now calls the first instead of the `docusaurus` command, which
  a project that installs Coursewright as a dependency does not have on its
  path. Extra arguments go to Docusaurus, as with `preview`. See
  [CLI Reference](docs/cli-reference.md#serve).
- `favicon:` in `course.config.yml` gives the website an icon of your own: a
  path to the file inside a `static/` folder in the project, such as
  `favicon: img/my-course.png`. A path that names no file there is ignored with
  a warning. Until now a course could replace the icon only by overwriting the
  file Coursewright ships. See
  [The Site Icon](docs/customisation.md#the-site-icon).

- `npx coursewright publish <path…>` and `npx coursewright unpublish <path…>`
  mark an item, a subsection or a module as published or unpublished on Canvas,
  with `--all` everything in a folder, and `--all` without a path the whole
  course. They change the files alone; the next `sync` or `push` carries it to
  Canvas. See [The Publish State](docs/cli-reference.md#the-publish-state).
- The Course Manager shows and changes the publish state. A module, a subsection
  or an item that students do not see says **unpublished** behind its name, and
  its right-click menu has **Publish** and **Unpublish**, for a selection of
  rows too. **Publish with Everything in It** and, on a subsection, **Unpublish
  with Everything in It** take the items along, and **Coursewright: Publish
  Everything...** in the palette marks the whole course. A row is marked by the
  rule the website goes by, so in a course that has not synced since the update
  a page without the key is not. In a course that does not use Canvas a module
  and an item have **Publish** and **Unpublish** as well, and a subsection has
  no entry, because it hides nothing there. See
  [Published and Unpublished Rows](docs/vscode.md#published-and-unpublished-rows).
- `npx coursewright validate`, and `npx coursewright check` with it, warns in a
  course that uses Canvas when a published page links to or shows a file that an
  unpublished file item wraps. The two are one file on Canvas, so students
  cannot open it from the page, while the website gives it to every visitor. The
  warning names the page, the file and the item, and says what to do: publish
  the item, or link to the item instead of to the file. It warns the same way
  about a published page that shows, as an image, a file without a wrapper that
  its folder lists under `unpublished_files`. See
  [Published or Not](docs/frontmatter.md#published-or-not).
- `npx coursewright validate`, and `npx coursewright check` with it, warns about
  a value in the frontmatter that the website reads in another way than a sync,
  an export and every other command. Without quotes, `title: 1:30` is the text
  "1:30" on the website and the number 90 on Canvas and in an export, and
  `title: 010` is 10 and 8. The warning gives the page, the line, both readings
  and the value in quotes, which is the same text everywhere. Nothing is read
  differently than before. See [`validate`](docs/cli-reference.md#validate).
- VS Code checks `course.config.yml` while you type and completes its keys, with
  the YAML extension by Red Hat and one line at the top of the file. A new
  course has the line; an existing one adds it by hand:
  `# yaml-language-server: $schema=node_modules/coursewright/schemas/course.config.schema.json`.
  See
  [Mistakes in the Settings](docs/customisation.md#mistakes-in-the-settings).

### Changed

- A command run by a Node.js older than 24 says which version it needs and which
  one ran it, and stops with exit code 1, before it reads or writes anything. It
  used to end in a stack trace that named no version (`ERR_REQUIRE_ESM` on Node
  18), and on the Node 22 of today it ran, where nobody tests it. npm itself
  still only warns (`EBADENGINE`) and installs all the same. See
  [The Wrong Version of Node.js](docs/troubleshooting.md#the-wrong-version-of-nodejs).
- An `.mdx` file is a page of the website and nothing else. A push used to
  upload it to Canvas as a download and an export to list it as an attachment,
  while the item commands renumbered it like a page. Now no sync, export,
  `publish`, item command or Course Manager row takes it for an item, and
  `npx coursewright validate` warns about each one, and about each page that
  links to one, since Canvas and an export have nothing to link to. `validate`
  and `check-links` read its own links as they read a page's. A file an earlier
  push uploaded stays on Canvas: a sync names it as orphaned, with the reason,
  and `npx coursewright push --prune-canvas` deletes its module item and the
  file there. Your page stays. See
  [Markdown or MDX](docs/customisation.md#markdown-or-mdx).
- The commands on items and modules, and the Course Manager, take for an item
  what a sync and an export take for one. A symbolic link and a folder nested
  too deep used to be renumbered, renamed and split like any other item, and
  `new-item` could write a page through a link into a file outside the course.
  They keep their name now, a command you point at one says why it is no item,
  and one that would give another item the name a link has stops before its
  first change. `new-item --subsection` takes the name of a subsection of the
  module and no other path. See
  [The Folder Structure Is a Contract](docs/limitations.md#the-folder-structure-is-a-contract).
- A link or an image whose address holds an escape or a query, such as
  `_files/my%20plan.pdf` or `_files/plan.pdf?download=1`, is the file it names
  everywhere, as it is on the website. `validate` and `check-links` reported it
  as missing, a push did not upload it, and an export left the image out. A link
  to a place in a file (`_files/plan.pdf#page=3`) reached Canvas as a dead
  relative path and now leads to the file. A page already on Canvas gets this
  when it next changes. `validate` also reports a `%` that belongs to no escape
  in the address of any file, since the website build stops on one: write it as
  `%25`. The build says so as well, with the page, the line and the address,
  where it said "URI malformed" and nothing else. See
  [Images and Files](docs/markdown.md#images-and-files).
- So is one with a backslash before a punctuation mark, which markdown takes for
  an escape: `_files/my\_plan.pdf` is `_files/my_plan.pdf`. `validate` and
  `check-links` reported it as missing and a push did not upload it.
  `![](..\..\plan.png)` names a folder of four full stops that way, and
  `validate` on Windows no longer says that it leaves `course/`, but that the
  file is missing.
- So is one with parentheses in its name, `_files/plan(1).pdf`, which is what a
  browser calls a second download, and one with an entity in it:
  `_files/a&amp;b.png` is `a&b.png`. `validate` and `check-links` read the first
  up to its first `)` and reported `_files/plan(1` as missing, and a push
  uploaded nothing for it; a push looked the second up with the entity in its
  name and left the image a dead path on Canvas. Angle brackets around the
  address, `<_files/plan(1).pdf>`, did not help and are read now. The exports
  read all of these already. `validate` and a push no longer take minutes over a
  page with tens of thousands of brackets that nothing closes either.
- So is one behind a text that has brackets or an image in it,
  `[see [1] here](_files/plan.pdf)` or
  `[![Alt](_files/a.png)](_files/plan.pdf)`. `validate` and `check-links` said
  nothing when the file was missing, and a push did not upload it. They may name
  a broken link they passed over before. `\![text](_files/plan.pdf)` is a link
  to them and no image, as on the website.
- An address is read with every entity HTML has, as the website reads it, and no
  longer with `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and the numbered ones
  alone: `![c](_files/caf&eacute;.png)` shows `café.png`, inline and behind a
  definition. `validate` and `check-links` reported the file as missing, an
  export left the picture out, a push sent the page with a dead address, and a
  prune deleted the file, on Canvas or here, since no page seemed to show it. In
  an `<img src>` or an `<a href>` such an address stopped the build as well. A
  page that went to Canvas with such an address stays as it is there, and no
  file goes up for it, until you change that page: the push after that sends
  both. A prune keeps the file in the meantime.
- A command that renames or moves an item keeps the backslashes of a `file_ref`
  typed with them: `_files\plan.pdf` follows a renamed file as
  `_files\plan-b.pdf`, where it became `_files/plan-b.pdf`. An export no longer
  stops on a `file_ref` that is a number, `file_ref: 2024`.
- A command that renames or moves an item reads and writes the address of a link
  definition as it does that of a link. `[r]: week\(1\).md` and
  `[r]: a&amp;b.md` kept the old name, and a new name with half a pair of
  parentheses was written in a form the website reads as no definition.
- A command that renames or moves an item follows every link that
  `npx coursewright validate` reads as one: one with a parenthesis in its
  address, `[notes](week(1).md)`, one with brackets two deep or with a `\]` in
  its text, one whose text has code with `](` in it, and one whose address is on
  the next line. It left those pointing at the old name, and a delete did not
  list them. What the website shows as text, `\[a](02-b.md)` for one, is no
  longer rewritten.
- A command that renames or moves an item follows the files of a player written
  as HTML as well: the `src` of a `<video>`, an `<audio>`, a `<source>` and a
  `<track>`, and the `poster` of a `<video>`. `movetomodule-item` takes such a
  file along when no other page uses it, and `delete-item` names the page that
  plays the file it deletes. They were left as typed, so a page moved to another
  module lost its player, and the website build, which now takes these files
  along, stopped on it.
- `npx coursewright check-links` asks for the file of a player and a picture
  written as HTML too, as `validate` does: the `src` of a `<video>`, an
  `<audio>`, a `<source>` and a `<track>`, the `poster` of a `<video>` and each
  address in the `srcset` of a `<source>`. It read an `<a href>` and an `<img>`
  only, so a missing film passed it. It may name a broken link it passed over
  before.
- `validate`, `check-links`, a push and a rename read no link across an empty
  line. A `[` in one paragraph and a `](gone.md)` in another are text on the
  website, and `validate` reported the file as missing.
- `npx coursewright check-links` reads a page whole, with the same eye for code
  as `validate`. It read one line at a time, so a link or an image whose text
  runs over two lines, as a formatter leaves a long one, or an `<img>` with its
  `src` on a line of its own, was no link to it, and a missing file behind one
  passed. It may name a broken link it passed over before.
- An address with a scheme, such as `tel:+3214000000`, `sms:` or
  `pathname:///demo.html`, is no file of the course to any command. `validate`
  stopped on one with "referenced file not found", a push warned about it, and a
  markdown export took the link away; it now keeps a `tel:` link as it keeps a
  mail address. An address with `pathname:` works on the website only, so
  `validate` warns about it as it does about one that starts with `/`, and a
  push names it, and one with `file:`, in its line about such addresses.
  `validate` names a `file:` link for what it is, a file on your own computer
  that nobody else can open. See
  [Internal Links](docs/markdown.md#internal-links).
- A push names an address from the root of the website, such as `/img/logo.png`,
  as you wrote it, once for each page, and says what Canvas makes of it: the
  image does not show and the link leads nowhere, because the file is in
  `static/` and a push sends `course/` only. It used to say that
  `01-intro/img/logo.png` was not found, or upload a file of the module that
  happened to have that path. See
  [Images and Files](docs/markdown.md#images-and-files).
- `npx coursewright new-item --type file`, and a file dropped on the Course
  Manager, gives the copy a name like that of every other item: `Has Space.PDF`
  becomes `13-has-space.pdf` and no longer `13-Has Space.PDF`. A file you put in
  a module yourself keeps the name it has.
- `npx coursewright new-item --type file` looks at the file before it changes
  anything. A file inside the course, a folder or a file you may not read ended
  in a stack trace with the module already renumbered; each is refused now, and
  a file that is in the course already with the command that moves it.
- `npx coursewright init` changes only its own three lines in an existing
  `.env`, and keeps its line endings, whichever they are. It wrote the file
  anew, which dropped every other variable and every comment in it, with no copy
  in git to get them back from.
- `npx coursewright split-item`, `merge-items` and `rename-item` leave the
  frontmatter as you wrote it: comments, the order of the keys and quotes, in
  the form Prettier gives the page. Each wrote the block anew, which dropped
  every comment in it and spelled a date another way. A split changes the title
  of the second half, and a rename the title, and nothing else.
- A title, or another text in the frontmatter, that looks like a number comes
  back as the text it was. A pull wrote a Canvas page titled `1_e1` as
  `title: 1_e1`, which every command read back as the number 10, and one titled
  `1e400` as Infinity; `title: +0o7` stayed a text for the commands and was the
  number 7 on the website. A pull, `new-item`, `rename-item` and every other
  command that writes a value now put such a text in single quotes,
  `title: '1_e1'`, which both read as the text. A value that is in a file
  already stays as it is written, and `npx coursewright validate` names one the
  website reads in another way.
- A page whose frontmatter cannot be read is named by its path in the project
  when `rename-item`, `split-item` or `merge-items` stops on it, as in every
  other message. A `[` or a `{` that does not close, there or in
  `course.config.yml`, is reported with the line it stands on instead of the
  line where the reading stopped.
- `npx coursewright init` takes an address typed without `https://`, such as
  `canvas.example.edu` or `canvas.example.edu/courses/12345`, and shows what it
  made of it before it asks for the token. It used to stop with the advice to
  run `npx coursewright init`. For an answer that is no address, or one with
  `http://`, it says what to type.
- `npx coursewright build-glossary` and `check` read a `glossary.yml` with every
  line commented out as an empty one, and say that it has no `terms` list. They
  stopped with a message of the YAML parser.
- A link in an export to a page with an accent in its file or folder name lands
  on that page. The accented letters were left out of the name of the place it
  points at, so `café.md` and `cafè.md` shared one.
- `npx coursewright export --var margin=2cm` works as documented and sets all
  four margins of a PDF; it used to stop on a syntax error. `--var papersize`
  takes `letter`, `legal`, `A4` and the like as well as Typst's own names, and a
  margin or a paper size in no form it knows is refused with the forms it takes.
  A `template.typ` of your own needs no change. See
  [Overriding Layout with `--var`](docs/export-styling.md#overriding-layout-with---var).
- The contents page of a PDF or Word export reaches down to the deepest item, so
  a page in a subsection is on it; a course export used to stop one level short
  and leave those pages out. It lists two levels at least, as it did, so an
  export of one module keeps the sections of its pages. A `toc-depth:` in a
  `defaults.yml` of your own in `sources/export-style/` still decides: delete
  that line to have the depth follow the items.
- A page with Windows line endings (CRLF), or with a byte order mark in front,
  exports as any other page. In a module or course export its headings used to
  stay at the level of the page's own title, and an alert with text on its
  marker line came out as a quote.
- PDF and Word exports keep `<br>`, `<sub>`, `<sup>` and `<kbd>`: a line break,
  in a table cell too, a subscript, a superscript, and a key printed as code.
  They used to print the text alone, so `one<br>two` ran together and
  H<sub>2</sub>O came out as H2O. A `<kbd> </kbd>` without a key in it prints
  nothing.
- A `<pre>` in a page prints as code in a PDF or Word export, with its lines and
  spaces as they are, by itself or in the cell of a table or a `<div>`. It used
  to be left out, text and all.
- PDF export works on Windows. Every PDF in a style with a cover logo, the
  default one included, stopped there with "path must not contain a backslash".
- An export stopped with Ctrl+C clears up after itself and ends as a failed
  export. It used to leave its working files in the system's temporary folder.
- An image a page gives by an absolute path or a `file:` address is left out of
  a PDF or Word export, as one outside `course/` already was, and its alt text
  stays. Such a page used to put any image file on the computer into the
  document.
- A Word export no longer names the folders on your computer. It held the full
  path of every image, `/Users/<your name>/…/course/01-intro/_files/a.png`, out
  of sight in the file but there for whoever you gave it to; it now holds
  `course/01-intro/_files/a.png`. Word files you exported before still have the
  full paths: export again what you hand out. The markdown that
  `--keep-markdown` leaves in `exports/` has the short paths as well, each with
  a mark before it that differs from one export to the next. With `rsvg-convert`
  installed, an SVG image now also comes with a PNG of it, for a program that
  shows no SVG.
- An image whose path has a line break in it, written `%0A`, is left out of a
  PDF or Word export and its alt text stays. Such a path could bring an image
  from outside `course/` into the document.
- A PNG named after an SVG beside it, `drawing.svg.png` and `drawing.svg`, keeps
  its own picture in a Word export. With `rsvg-convert` installed, the PNG that
  pandoc makes of the SVG took its place wherever the document showed it. The
  same goes for two remote images, `https://…/a.svg` and `https://…/a.svg.png`:
  a Word that shows no SVG got the second for the first.
- A remote SVG image comes with a PNG of it in a Word export too, with
  `rsvg-convert` installed, as an SVG of the course does. It went into the
  document alone, and a program that shows no SVG, a Word older than 2016 for
  instance, had nothing to show in its place. When no PNG can be made of it,
  because the drawing is broken or `rsvg-convert` is not installed, the export
  says so once, with its page and its address, and in the second case what to
  install.
- An image that a page names by its path in the project,
  `[r]: course/01-intro/_files/a.png` in a reference definition, is left out of
  a PDF or Word export and its alt text stays. The website shows no image for
  such a path, which starts from the page's own folder there, and an export did
  when another page showed the same file.
- An export follows a reference-style image or link, `![a][pic]` with
  `[pic]: _files/a.png` further down, as it follows an inline one, in all three
  formats: the image is in the document, a link to another page of the export
  leads there, and one to a page outside it becomes text. The image used to be
  left out with a message that it was no file of the course, and the link to
  lead to a markdown file. In a markdown export the link is written inline and
  the definition is gone. A link to a page with a title behind its address,
  `[text](other.md "Title")`, is followed as well. The definition may have its
  address or its title on the next line, and may stand in a quote or in a list.
  In a quote the address, the title or the rest of the label may be on the next
  line without the `>` of the quote, as the website reads it; a link to a page
  defined so led nowhere in an export, and nothing said so, or the title was
  printed as text under it. A tab after the colon of the definition, in the
  place of a space, had the same effect, and is read now too. A label with
  nothing behind it above a block of code, as in `[Example]:` over a fence, is
  no definition and prints as the text it is, with its code under it. Text that
  runs on right under a definition stays where the website has it, in the quote
  or the list item of the definition and as text when it is indented; in a
  markdown export a definition nothing refers to, `[//]: # ""`, holds the place
  of the one that was taken out there.
- A line of `===` under text that runs on a footnote without its indentation is
  text of the note in an export, as it is on the website. The export took it for
  the line under a heading and what is indented under it for code, so an image
  there was left out and a link stayed as typed.
- A line such as `[^1]: [docs]` that is indented right under a link definition
  is a definition as well to the website, which shows nothing of it. An export
  printed it as text with a link in it, and read none of the definitions under
  it.
- In a list in a quote, a line may run on without the `>` of the quote. A line
  under that one that looks like a link definition, or is indented like code, is
  more of the same text on the website, and is in an export now. The first was
  gone from the document, and `[docs]` elsewhere on the page became a link by
  it; a link in the second stayed as typed.
- Two quotes with nothing but a link definition between them, no blank line
  either, stay two in an export, as they are on the website. The export takes
  the definition out, and the two became one, where the HTML or the code the
  first one ended with took in the second.
- An export no longer takes minutes over a page with a very long run of spaces
  or tabs in it.
- Nor over one with tens of thousands of brackets that nothing closes, of links
  whose address never ends or of images, and one with thousands of brackets
  inside each other no longer ends it in a stack trace. A link whose address
  nests parentheses more than 32 deep is text in an export now, as it is on the
  website.
- A page that ends in a block of code without the fence that closes it shows
  right on the website, where the code runs to the end of the page. In an export
  the block ran on over the next page, its heading included, up to the first
  fence there, and what that fence was to open was read as markdown, with its
  links and images. An export closes such a block at the end of its page now,
  and in an alert, where it took the end of the alert in.
- The website and Canvas read the marker of an alert in any case, as GitHub and
  the PDF and Word exports do: `> [!note]`, `> [!Note]` and `> [!NOTE]` are the
  same alert in every output. The first two were a quote that starts with
  "[!note]" on the website and on Canvas. A push also reads `[!ATTENTION]` as an
  alert in a list item or in another quote, as it did the other markers and as
  the website does. A page that is on Canvas already gets its alert when it next
  changes, and a pull writes the marker in capitals. Where such a page is edited
  on Canvas before it changes here, a pull writes the quote that Canvas has,
  `> \[!note\]`: take the two backslashes out to have the alert.
- `npx coursewright check-links` follows a link or an image whose address is in
  a definition, `[plan][p]` with `[p]: 02-plan.md`, and reports the line of the
  definition when the file is not there. It looked at links with the address
  behind them only. A course that runs it in its own checks can see a broken
  link reported that it did not before.
- The address in a definition is read with its entities, as the website reads
  it: `[plan][p]` with `[p]: r&amp;d.md` is a link to `r&d.md`.
  `npx coursewright validate` and `npx coursewright check-links` reported the
  page as missing, and `--prune-local` and `--prune-canvas` deleted a file that
  only such a definition still showed.
- `npx coursewright validate` says of `[plan](<!-- todo -->)` that the address
  of the link is a comment, and what to do about it. It said "referenced file
  not found: !-- todo --", and nothing at all when the comment stood in a
  definition that the link uses, `[plan][p]` with `[p]: <!-- todo -->`. The
  build of the website stops on both. The same text in a comment or in an
  indented block of code is no longer reported.
- `npx coursewright check-links` says the same of such a link, inline or behind
  a definition: "a comment where the address belongs", with what to write. It
  reported `!-- todo --` as a file that is not there, and did so for a link in a
  comment as well, where it now says nothing.
- `npx coursewright validate` and `npx coursewright check-links` say of
  `[plan](<!-- old.md --> plan.md)` that the comment before the address is in
  the way: the website makes no link of it and shows `[plan]( plan.md)`. Both
  reported `!-- old.md --` as a file that is not there, and `validate` had that
  as an error: it is a warning now, because the build passes, and `check-links`
  lists it as before, so `npm run check` still stops on it. Both say the same of
  a comment behind the address, `[plan](plan.md <!-- old.md -->)`, which neither
  reported.
- `npx coursewright validate` warns about a comment on the line of a definition,
  `[p]: <!-- old.md --> plan.md` or `[p]: plan.md <!-- the plan -->`, and
  `npx coursewright check-links` lists it. The website reads no definition
  there: it shows the line as text with the comment hidden, and `[plan][p]` as
  text too. Neither command said anything of it. A comment on the line below the
  definition is fine.

- `npx coursewright validate` has an error for a comment that stops the build of
  a page the website reads as MDX: an `.mdx` page, or any page of a course with
  `markdown.mdx: true`. That is a `<!--` without a `-->`, one behind text whose
  `-->` is not in the same paragraph, an empty `<!---->`, and a comment on a
  line that starts with a tag, `</div> <!-- end -->`. Of an `.mdx` page
  `validate` said nothing, and of the others that the comment hides the rest of
  the page or shows as text. A comment between two tags with a blank line in it
  is hidden whole on such a website, and the warning says now that only Canvas
  and an export show the rest.
- A message about the address of an image behind a reference names the line of
  the definition, `[p]: _files/plan.png`, where the address is. The build of the
  website named the line of the `![plan][p]`, for an address with a `%` that
  does not decode and for a file that is not there, and
  `npx coursewright validate` named the page alone. When the page also has the
  same address in an image or a link of its own, `validate` still names the
  page, since the one message is about both.
- `npx coursewright validate` has an error for an image without an address,
  `![plan]()`, `![plan](<>)` or `![plan][p]` with `[p]: <>`. The build of the
  website stops on one, "Markdown image with empty URL", and `validate` said
  nothing of it. A link written so builds, and gets no message.
- `npx coursewright validate` has an error for an image with only a fragment or
  a query for its address, `![plan](#top)` or `![plan](?x=1)`, inline or behind
  a definition. The build of the website looks for a file there and stops, and
  `validate` said nothing. A link and an `<img>` with such an address build, and
  get no message.
- `npx coursewright validate` has an error for an image whose address is the
  root of the website or a folder of `static/`, `![plan](/)` or
  `![plan](/img/)`, inline or behind a definition: it is a folder and no image,
  as one of the course is. The build of the website stops on each. Of
  `![plan](/)` `validate` said nothing, and of a folder of `static/` that it has
  other capitals than the file, or that `static/` has no such file.
- `npx coursewright validate` warns about an image whose address is a page,
  `![plan](02-setup.md)` or the same in an `<img>`. The build of the website
  takes the file of the page for the image and passes, with a warning in its log
  that names no page: the website has the source of that page where the image
  should be and shows none, Canvas gets the address as typed, and a PDF export
  stops on it. `validate` said nothing.
- `npx coursewright validate` calls the address of an image an image.
  `![logo](/img/logo.png)` without that file was a "broken link", and so was an
  image with the address of a page that is not there, one on your own computer
  and one with a `%` that does not decode. What it says of one from the root of
  the website is that it would not show on Canvas and in an export, where it
  said that the address leads nowhere.
- `npx coursewright validate` warns about a comment that ends before its `-->`
  with text below it. In a block of HTML an empty line ends a comment: of
  `<div>`, `<!-- solution`, an empty line, `42` and `-->` the website, Canvas
  and an export all show students the 42. The warning names the line the comment
  starts on, in a course with or without Canvas.
- `npx coursewright validate` warns about every other comment without a `-->` as
  well, in a course with or without Canvas, with its line and what it hides. At
  the start of a line such a comment hides the rest of the page in every output,
  which a typing error, `->`, is enough for. In a quote, a list item or a
  footnote it hides the rest of that, and what is below shows: of
  `> <!-- solution:` with `42 is the answer` on the next line, students see the
  second line.
- `npx coursewright validate` warns about a `<!--` that starts no comment.
  Behind other text on its line, a comment has to close in its paragraph, and in
  a table in its cell: of `Text. <!-- to do`, an empty line and
  `rewrite this -->`, the website, Canvas and an export show every word, the
  `<!--` included. One written as `\<!--` or in code gets no warning.
- A pull writes a plain quote, with its title and its text, for an alert on
  Canvas of a kind Coursewright does not have. Only HTML edited by hand there
  has one, and a class of `markdown-alert-constructor` came back as a marker
  with JavaScript in it.
- A pull reads the kind of an alert from the first of its classes that names
  one. With another class before it, `markdown-alert-icon markdown-alert-tip`,
  which only HTML edited by hand on Canvas has, the alert came back as a quote
  that starts with `[!ICON]`.
- A pull keeps a table of one cell, a text in a box for instance, as HTML, with
  the links and images in it. It asked whether to write the page without the
  table, and skipped the page in a run without a terminal; after a yes the cell
  was a paragraph here, and the next push of the page took the box off Canvas. A
  caption of such a table went without a word. A table that is one heading cell
  comes back as the `| A |` and `| --- |` it was written as.
- A pull writes a footnote as it was typed. After an edit on Canvas, `Text[^1].`
  and its `[^1]: A longer note.` came back as `Text\[^1\].` and
  `\[^1\]: A longer note.`: the website and the exports then showed the
  brackets, and the note as a paragraph. A marker without a note, or a note
  nothing refers to, stays text. A page that an earlier pull brought back that
  way is not touched; take the backslashes out, or have the next pull after an
  edit on Canvas do it. No page is pulled or sent again for this.
- A PDF or Word export reads `> [!NOTE]` with a line of `===` or `---` right
  under its first text as the website does: as a quote with a heading, "[!NOTE]
  Title". It was an alert in the document only. An empty `>` line after the
  marker makes it an alert in both. With a line of a table there, `> |---|`, it
  is a table in a quote, where the document showed an alert as well.
- A push sends the same quote to Canvas as a quote with that heading, where it
  sent an alert with the marker taken out of the heading: the website, Canvas
  and the exports now show one thing. A page that is on Canvas already gets it
  when it next changes. With a line of a table right under the marker,
  `> [!NOTE]` and `> |---|`, the push of the page failed with "Cannot read
  properties of undefined"; it goes as the table in a quote that the website
  shows.
- A push sends an alert with an empty `>` line above its marker, or with more
  than one space before `[!NOTE]`, as the alert the website shows. Canvas got a
  quote that starts with "[!NOTE]". A page that is on Canvas already gets it
  when it next changes.
- A footnote of one word, `[^1]: Note.`, is a footnote to `validate` and to a
  push. Both took it for the definition of a link to `Note.`: `validate`
  reported a broken link, and Canvas got the marker as a link that leads
  nowhere, without the note. It gets the marker and the note as plain text now,
  as for a note of more words. A page that is on Canvas already gets the note
  when it next changes. A definition with a space in its label,
  `[^my note]: other.md`, is that of a link on the website too, and a rename
  follows it.
- A footnote right above a line of `---`, with no blank line between the two,
  goes to Canvas as the note and a rule, which is what the website shows. Canvas
  got a heading with the note as its text. A line of `===` there is one more
  line of the note, as on the website. A page that is on Canvas already gets it
  when it next changes.
- Canvas shows of a comment what the website shows. A `<!--` in a `<div>` whose
  comment an empty line cuts, or one that nothing closes in a quote or a list
  item, went to Canvas without an end, and a browser hides everything after such
  a `<!--`: the rest of the page was gone for students. The text behind a `--!>`
  in a comment, and the rest of a comment that ends below its quote, its list
  item or its footnote, showed there where the website hides it. A push now
  sends each of these closed, where the website ends it. Your page keeps the
  comment as you typed it. A page that is on Canvas already gets the correction
  when it next changes.
- The markdown export takes out a comment right behind the bracket of what is no
  link, `[plan](<!-- old.md --> plan.md)`, as the website hides it there. The
  export kept it, and what the comment said was in the file.
- A comment that nothing closes at the start of a footnote right under a list
  item, with no empty line between the two, is hidden on Canvas and in a
  markdown export, as the website hides it. Both printed the `<!--` and what the
  comment said.
- The site configuration sets `markdown.mdx1Compat.comments` on, where it left
  that to Docusaurus's default. The exports and Canvas end an HTML comment where
  that setting makes the website end it, and `future: { v4: true }` in a
  `docusaurus.config.js` of your own turned the default off, for the website
  alone. Nothing changes for a course without that flag.
- A markdown export keeps the words behind a link with `<!--` in its title or
  its address when a `-->` follows,
  `[plan](plan.md "<!-- old") and more --> text`. It took that for a comment and
  left the words out; on the website the title is text.
- `npx coursewright validate` no longer warns about an `<img srcset>` in an
  indented block of code, nor about a footnote in a comment or in a block of
  HTML. No output shows either, and the line it gave could be that of the
  example instead of the one that shows.
- `npx coursewright validate` warns about a footnote below a comment that
  nothing closes right under the text of a quote, in a course that uses Canvas.
  The website ends the comment with the quote and shows the note, and `validate`
  took it for a part of the comment.
- The preview and a build on your own machine show the icon of an alert in the
  colour of your theme once you change that colour, and the link on the card of
  a quiz once its first push has given it one. Both kept what they showed
  before, out of the cache of the site, until `npx coursewright clear`. So did
  every page after the engine was replaced by another of the same version, a
  checkout or an install from a branch: a page nobody had edited stayed as the
  engine before had made it.
- A preview that stayed open over the first push of a quiz gives the card of
  that quiz its link the next time you save the quiz's file. It had read
  `.canvas-sync.json` once, and the link stayed away until the next start. An
  open preview still does not watch that file, so to see the link without an
  edit, restart the preview.
- A link you have put right builds the next time. After you added the file a
  page links to, or changed the `slug` or the `id` of a page that others link
  to, a build on your own machine went on to stop on the broken link until
  `npx coursewright clear`, because it kept the pages it had compiled before.
  The first build or start of the preview after you add, rename or delete a page
  or a file now compiles every page again, so it takes longer than one after an
  edit.
- The website reads every page again after a change of `markdown.mdx` in
  `course.config.yml`, at the next build or the next start of the preview. Your
  own machine kept the pages it had read the other way until
  `npx coursewright clear`, so the setting seemed to do nothing.
- `npx coursewright validate` says of a footnote in a quote or in a list item
  what it says of one at the margin, in a course that uses Canvas: the website
  shows the note, and Canvas gets the marker and the note as text. It said
  nothing of a page whose notes were all in a quote, or four spaces into an
  item.
- `npx coursewright validate` and the website read a `file_ref` with a
  backslash, `_files\plan.png`, as a path on every system. On macOS and Linux
  both took the backslash for a letter of a name: `validate` reported a file
  that is there as missing, and the card on the website led nowhere. `validate`
  finds the file now, as it did on Windows, and warns on every system: write
  `_files/plan.png`, the spelling every system shares. It reads a `quiz_ref` the
  same way.
- `npx coursewright movetomodule-item` takes the file of a wrapper along to the
  other module when its `file_ref` is typed with a backslash, `_files\plan.pdf`.
  It read that as one name, found no such file and left the binary behind in the
  module the wrapper came from.
- The website shows a marker with a backslash before a bracket, `> \[!NOTE]`, as
  the quote that starts with "[!NOTE]" which Canvas, the exports and GitHub
  show: the way to write about an alert without starting one. It started an
  alert on the website only.
- A PDF or Word export shows a marker further down in a quote, `> [!NOTE]` under
  a line `> text`, as the text it is on the website and on Canvas. It started an
  alert there, in the document only.
- It does the same for HTML that a blank line does not end and that a page
  leaves open: a `<pre>`, a `<script>`, a `<style>`, a `<textarea>` or a
  comment. The next page, heading and all, was printed inside it or was gone.
  The note with the address of a page on Canvas, for a link to one outside the
  export, no longer ends up in such a block either, or in an open block of code.
- The markdown export leaves out a comment that a page leaves open at its end,
  `<!--` at the start of a line with no `-->` after it. The website hides
  everything from there to the end of the page, and the file had it all, the
  notes to yourself included. One in a quote, an alert or a list item goes too,
  and ends with it, as on the website.
- The markdown export keeps the text after a `<!--` typed in a sentence. On the
  website that `<!--` is text; the export took everything from there to the next
  `-->` on the page out of the file, whole paragraphs at a time, and said
  nothing. It now takes out what the website reads as a comment and no more. So
  a comment inside a `<div>` ends at its first blank line, as it does on the
  website and in a PDF or Word export: what comes after that line used to be
  left out and is in the file now. Put such a comment above the `<div>`.
- An export takes a comment out to its end where that is below the quote, the
  list item or the footnote the comment starts in. The website reads such a
  comment on to its `-->`, over empty lines and over lines outside the quote,
  and stops only at a line that starts a quote, an item or a footnote of its
  own. A PDF, Word or markdown export ended the comment with the quote and
  printed the rest of it, the notes to yourself included. A comment that begins
  on a line that runs on from a list item without its indentation, and closes on
  the next line, goes out of the markdown export as well.
- A list item, a quote or a footnote with a comment and nothing else in it goes
  out of the markdown export with its marker. `- <!-- note -->` left a `-`,
  which made a heading of a line of text right above it. An empty item of a
  numbered list stays where another item follows, so that none gets another
  number.
- A PDF or Word export on Windows reads a backslash in the address of an image,
  `![](_files\plan.png)`, as the website does: as a letter of the name, so it
  finds no picture and says so. Windows opened the folder `_files` for it, and
  the export printed a picture that the website does not show and that
  `validate` reports as missing.
- An export reads what stands under an empty footnote, `[^2]:` with nothing
  behind it, as the website does. A list, a heading or HTML right under one was
  taken for the text of the note, and a fence in it could be closed twice, which
  made code of the next page. A line indented by four under a link definition
  that is indented itself stays text too, where it became a block of code.
- A PDF or Word export leaves out the target of a link to a path on your
  computer, `[notes](/Users/you/notes.md)`, `[notes](file:///…)`, `<file:///…>`
  or an `<a href>` with one, and keeps the text of the link. The document
  carried the path, and with it the names of your folders. The markdown export
  did so for the first two only, without a word, and does for each now. All
  three say which address it is and on which page. An address from the root of
  the website, `/plan.pdf`, looks the same and goes too: it led nowhere from a
  document. The line calls it an address from the root of the website, or of a
  disk, and only a `file:` address, a drive letter or a share a path on a
  computer. A link to `/` by itself, the home page of the website, is not one of
  these.
- A Word export describes an image given as a `data:` address by the alt text
  you typed, or by nothing when there is none. Beside that text the document
  also held the address, which is the whole picture once more as letters, where
  a program that lists the images of a document shows it. A broken SVG given
  that way goes by its alt text in the warning too.
- A markdown export leaves a path on your computer out of the tag of a player or
  a frame too, `<video src="/Users/you/a.mp4">`, and says so. A PDF and a Word
  document hold no such tag.
- It does the same for every other attribute of a tag that holds an address: the
  `poster` of a `<video>`, the `data` of an `<object>`, the `src` of an
  `<embed>`, a `ping`, a `background`, a `cite`, a `srcset` and a `style` with
  the path in a `url()`. The attribute goes, the rest of the tag stays, and the
  export names the attribute and the page.
- A link in a link, `<a href="/Users/you/a"><a href="b.md">text</a></a>`, leaves
  no `</a>` behind in an export that takes the tags off. HTML has no such link:
  a browser ends the first where the second starts.
- `npx coursewright export --var margin`, without a value, is refused in one
  line that gives the form, `key=value`. It used to end in a stack trace.
- An image written as `<img src="_files/a.png" width="300">` is in a PDF or Word
  export, at the width or height it gives in pixels or as a percentage. It used
  to be left out without a word. The rules are those for an image in markdown: a
  file of the course by a relative path, or else its alt text. An export of a
  page that has such images is longer than it was.
- `~one~` is struck through in a PDF or Word export, as `~~two~~` is and as the
  website and Canvas show it; it used to print with its tildes. That goes for
  `H~2~O` too, which GitHub Flavored Markdown does not read as a subscript:
  write `H<sub>2</sub>O`. A `\~` is a tilde.
- A PDF export that stops at an image names it. Typst's error named the copy
  pandoc hands it, `media-84a8e52f655b2464/7a96fc09….png`, so a `.png` that is
  no PNG was a matter of trying one image after another. The last line now says
  which file of the course it is and what is wrong with it. The reason is there
  whole, also one that Typst gives over several lines.
- A PDF export that stops at an SVG with a link to another image in it, by a
  path on the author's machine for instance, names the SVG and says why: neither
  a PDF nor the website shows such an image. It has to be embedded in the SVG.
- PDF and Word exports embed an image whose file name has a tab in it. It was
  left out, and the warning showed the name with spaces.
- A Word export shows an image whose file name has no extension. It went into
  the document as `rId9.so`, a type Word has no picture for; the exporter now
  tells the type by the contents, as a browser and the PDF export do.
- A course on a network share (`\\server\share\…` on Windows) can be exported.
  Pandoc takes a path that starts with two slashes for a web address: it asked
  the server for the template of the export style over http, and for every image
  after that. The exporter hands it copies in its temporary folder.
- The `variables:` in a `defaults.yml` of your own take what `--var` takes:
  `margin: 2cm` and `papersize: letter`, which stopped the PDF there. A `--var`
  now wins over the file for every variable; Typst got both values as one,
  `us-lettera5`.
- A link whose text has brackets or an image in it, `[see [1]](other.md)` or
  `[![Alt](a.png)](other.md)`, is followed in every export: it leads to the page
  in a PDF or Word export and is text in a markdown export, where it used to
  stay a link to a markdown file. A link or an image with a parenthesis in its
  address or its title, `[text](other.md (Title))` or `![Alt](a(b).png)`, no
  longer leaves a `)` behind in a markdown export.
- `\![the archive](_files/code.zip)`, a link behind an exclamation mark that the
  backslash makes text, is a link in a PDF or Word export as it is on the
  website. The export took it for an image, and wrote the path of the file in
  the project where the link was.
- A page that opens with an indented code block keeps it in every export. The
  exporter cut the white space before a page's text, the four spaces of the
  first line among it, so that line and those under it printed as a paragraph.
- A `to:`, `writer:` or `output-file:` in a `defaults.yml` of your own in
  `sources/export-style/` is ignored, with a warning that names the line. With
  `to: html` there, a Word export wrote HTML into a file named `.docx` and
  reported it as written, and a PDF export stopped; with `output-file:` the
  document went to that file and the export failed looking for it.
- The same goes for the other lines of that file the exporter cannot work with,
  and each warning says what to use instead. A `page-images:` under `metadata:`
  stopped any export with the stack trace of a filter, `template:` stopped a
  Word export, and `dump-args:` either one. `ignore-args:` left an empty
  document that was reported as written, a `body:` under `variables:` took the
  place of every page of a PDF, and `strip-comments:` lost the backslash of a
  `\~`. `reference-doc:` and `pdf-engine:` never did anything.
  [What a `defaults.yml` Cannot Set](docs/customisation.md#what-a-defaultsyml-cannot-set)
  lists them all.
- `npx coursewright export --var body=…` is refused, with a line that says why:
  `body` is the name the text of the document goes to a template by. The export
  used to write a PDF with that value in the place of every page and report it
  as written.
- Three more lines of a `defaults.yml` of your own are ignored with that
  warning. A file named by `input-files:` or `input-file:` came before the page
  in the document, which then had no title page, no contents and no titles on
  its alerts, and printed the exporter's own settings as text. A `body:` under
  `metadata:` took the place of every page of a PDF, as the one under
  `variables:` did.
- A `data-dir:` with `${USERDATA}` in it, in a `defaults.yml` of your own, is
  ignored with that warning as well. Pandoc never comes back from such a line,
  where the variable stands for the very folder the line sets, so the export
  hung until you stopped it.
- A `page-images:` under `metadata:` in a file that a `defaults:` line of your
  `defaults.yml` brings in no longer stops an export with the stack trace of a
  filter. The exporter still does not read such a file, so its other lines are
  between you and pandoc: a `template:` there stops a Word export, and a `body:`
  takes the place of every page of a PDF.
- A PDF or Word export says which image it leaves out, and of which page, when
  the page names it by an absolute path, a `file:` address or a path that leads
  out of `course/`. The alt text took the image's place without a word, where an
  image left out for any other reason had its line.
- A Word export leaves out a file that is no image under a name that says it is
  one, `notes.png` with a text in it, and says which file and of which page.
  Word showed an empty frame for it. An image under the wrong extension, a PNG
  named `.jpg`, goes into the document as what it is.
- A Word export says which SVG links another image by a path on your computer,
  `<image href="/Users/you/photo.png">`. Word keeps the SVG as it is, so the
  document carries that path, and it used to do so without a word.
- `npx coursewright validate` warns about an SVG under `course/` that links to a
  picture instead of holding it, once per file, with the address. A path on your
  computer or one that leads out of `course/` comes first, because it goes along
  to the website, to Canvas and into a Word export; the Word export's own line
  now covers a path that leads out of `course/` too, and an `href` on any
  element of the drawing, on an `<a>` when it is a file on a disk or in a user's
  folder. A picture by a relative path or a web address is a warning as well:
  the website, Canvas and Word leave its place empty and a PDF export stops at
  the drawing. The warning says what becomes of the link and what to do about
  it, by the element it stands on: a picture is to be embedded, the rules of a
  linked style sheet go into a `<style>` in the drawing, and a link to click
  gets a web address or goes. Of a path on your computer or out of `course/`
  each one in a `srcset`, or in the `from`, `to` or `values` of an animation, is
  read by itself, by a Word export too. A course with such a drawing gets a new
  warning, and `validate` still passes.
- `validate` also warns about an SVG that holds a path on your computer outside
  an `href`: in a note of the program that drew it, as Inkscape keeps where a
  linked picture was (`sodipodi:absref`) and where the last export went
  (`inkscape:export-filename`), in a `url()` or an `@import` of its styles or in
  a `fill="url(…)"`, in an entity of its document type
  (`<!ENTITY x SYSTEM "/Users/…">`), or in plain words in a comment
  (`<!-- saved from /Users/you/drawing.ai -->`) or in its `<metadata>`. Nothing
  shows what is there, and the path, with your name in it, goes along to the
  website, to Canvas and into a Word export, which says nothing of it. An
  `.svgz`, a compressed SVG, is read as well. In a style, an entity or an
  `xml:base`, a path that leads out of `course/` counts too. One warning per
  file, and `validate` still passes.
- A PDF, Word or markdown export leaves a link, an image, a reference or a
  footnote marker alone in every kind of code, as the website does: an indented
  block, a fence in a quote and a fence on the line of a list marker
  (` - ``` `), where they used to be rewritten, an image to a path in the
  project for instance. After a fence on the line of a list marker the rest of
  the page was taken for code, so its images were missing and its links led
  nowhere; it is read again. So is the text after a fence without an end in a
  list item, and after a `<pre>`, a `<script>` or a `<style>` that another
  closing tag of these ends; and what a footnote holds is read as the page is, a
  block of HTML or a list in it included.
- A push, `validate` and a rename read such a fence as code too, and the page
  below it again. A fence that opens on the line of a list marker (`- ```js` or
  `1. ~~~`), which is how Prettier and a pull write a code block that starts a
  list item, was not seen, so the line that closes it opened a block instead and
  everything below counted as code. A push uploaded no image or file linked from
  there, which left the link dead on Canvas, took such a file for unused, and
  sent an `[!ATTENTION]` alert there as a plain quote; `validate` checked no
  address there; a rename rewrote no link there. A page that has such a fence
  with an image or a file below it reads as changed at the next push or sync,
  which uploads the file and sends the page again. Any other such page is sent
  right the next time you change it. `validate` may now report an address it
  never looked at.
- A remote image in a format a PDF cannot take, a BMP or a TIFF, is left out of
  the PDF with one line that names the page and the address and says which
  formats it takes. It used to stop the export under a name nobody has seen. An
  AVIF, a HEIC, an ICO, a PSD or a JPEG 2000 from the web, which no export
  takes, is called that and no longer "not an image". So is one in `_files/` in
  a Word export, under the name of a PNG or under its own: named `icon.ico` or
  `scan.jp2`, such a file went into the document without a word, and is left out
  with that line now.
- A remote SVG that links to a picture instead of holding it is left out of a
  PDF in the same way, since Typst stops at such a drawing. A remote image that
  is damaged, a PNG that ends halfway for instance, still stops the PDF, as a
  damaged file of the course does, and the last line now names its address and
  its page. Both used to stop the export under a name nobody has seen, with no
  page.
- An image or a page link whose address spells a character as an entity,
  `![Chart](_files/q&amp;a.png)` or `[next](02-next&#46;md)`, is followed in a
  PDF or Word export as it is on the website. The image was left out, and the
  link led to a markdown file.
- A markdown export of several pages gives a footnote that two of them both
  define, `[^1]` in each, a label of its own per page,
  `[^01-intro/02-setup.md:1]`. Joined into one file, every page had the note of
  the first one. A label that only one page defines stays as you wrote it.
- A PDF or Word export prints the title of a page, a module, a subsection and
  the document as the text it is, as the website and Canvas do. A title was read
  as markdown: `title: "The *best* way"` came out in italics without its
  asterisks, a web address in a title became a link, and `List<String>` lost its
  `<String>`. A markdown export writes the title as you typed it, as before.
- PDF and Word exports read a page as the website does. `@Override`, `@Test` or
  `@media` in a sentence no longer stops the PDF, `$5 and $10` no longer turns
  into maths, a list directly under a line of text is a list, and a bare web
  address is a link. A raw Typst block in a page can no longer read a file on
  your computer into the PDF; it prints as code. A code block marked `c#`, or
  with more than a language after its backticks, such as `js{1,3}`, no longer
  prints `#` or `js{1,3}` above its code in a PDF.
- With pandoc 3.8 a PDF export no longer stops at a word that goes on with a
  full stop right behind bold text or a link, as in `**notes**.txt`. Nor, with
  any pandoc, where a tag follows that full stop, as in `**notes**.<i>txt</i>`.
- A PDF or Word export of several pages gives each page its own footnotes and
  reference-style links. Where two pages each had a `[^1]`, or each a
  `[docs]: …` line, every page used to print the note and the address of one of
  them.
- On Windows, the guard on uncommitted work holds in a project opened by a short
  folder name, such as `C:\Users\RUNNER~1\course`. Git gives the repository its
  long name, so the guard compared two spellings of one folder, found no file of
  the course among what git listed, and took every file for committed: a `pull`
  or a `sync` could overwrite work that was in no commit.
- On Windows, an upload that breaks off no longer makes the same run fail a
  second time. The file it was reading stays open for some seconds there, so a
  `sync` that then gave its folder another number, or put the file of Canvas in
  its place, stopped with `EPERM: operation not permitted, rename`. It now waits
  for the file, 15 seconds at most.
- `npx coursewright publish` on a page with an empty frontmatter block, or
  without one and with an empty line on top, a rule (`---`) below that line
  included, no longer has the next `push` or `sync` send the page again with the
  body it already has.
- `sync`, `push`, `pull` and `status` are faster in a course that keeps a code
  project in a folder nested too deep to sync. As long as one synced item had no
  file, after a delete you never pruned for instance, each of them read every
  file in such a folder, a `node_modules/` included. They no longer go into a
  `node_modules/` there, and read nothing while the only thing missing is a
  subfolder. A file you move into such a `node_modules/` is therefore no longer
  recognised as moved: it reads as deleted, and `--prune-canvas` deletes its
  item.
- When more than one file in a folder nested too deep can be the file a synced
  item lost, the report names the same one on every system. It named the first
  the disk listed, and Windows lists in another order than macOS and Linux.
- An item that you deleted here and on Canvas, and that somebody made again on
  Canvas under the same title, comes in once. `sync` wrote the file and then
  took its entry out of the sync state, so the next `sync` made the item a
  second time on both sides. Where the old item is still on Canvas, a new one of
  the same title gets the next free number, so that `--prune-canvas` deletes the
  old one alone. So does a file that a `sync` or a `pull` renumbers to follow
  the order on Canvas: it could be given the number, and with it the path, of an
  item whose file is gone here while the sync state still has its entry, and was
  then taken for that item. If your course has such doubles, delete one of the
  two on Canvas and its file here.
- `--prune-local` and `--prune-canvas` find an item in a subfolder that the same
  run renumbers. With `sync --order canvas --prune-local`, an item added on
  Canvas above a text header made `02-theory` into `03-theory` before the prune
  looked for `02-theory/01-a.md`: the file stayed, the report counted it as
  deleted, and the next prune found it again. A file that was gone before the
  prune reached it is no longer counted as deleted either.
- A `push` or a `pull` that finds an item again by its type and title, after its
  row was lost from the sync state or after `reset-sync-state`, records the
  order of the module in the same run. The next run used to change
  `.canvas-sync.json` once more, with nothing in its report to say why. A file
  added to such a module in the same `push` also lands in its place on Canvas,
  where it went to the top, and a `push` that reorders a module no longer leaves
  that to the next run when one of its items is gone from Canvas.
- `sync` and `status` no longer refuse a module as one "the sync state links
  nothing in" when the only synced file in it was moved to another module by
  hand and a new file was added in its place. The moved item is still in the
  Canvas module until the move is applied, and it was counted as an item nothing
  tracks. Only a Canvas item no row of the sync state knows counts now.
- A file moved to another module by hand is followed under `-m` when either of
  the two modules is named, on `sync`, `push`, `pull` and `status`. Such a run
  used to look for renames inside its own modules only, so `push -m` with the
  module the file went to created a second copy of it on Canvas, and
  `--prune-canvas -m` with the module it left deleted the Canvas item. Now the
  first moves the item, and the second leaves it for the run that covers the
  other module and keeps the Canvas module it is still in. A move into a module
  that is not on Canvas yet and that the run does not cover is named under
  "Needs a decision". See
  [Prune Semantics](docs/architecture.md#prune-semantics).
- `sync --prune-local` and `pull --prune-local` keep the folder of a module that
  was deleted on Canvas while an item of it is still there in another module.
  They used to delete the folder, and the next run wrote its items back from
  Canvas under new names. Every sync command now names those items and the
  module they are in under "Needs a decision", with the command that moves the
  files after them, and `push` and `sync` no longer try to move an item into the
  deleted module, which failed at every run. See
  [Prune Semantics](docs/architecture.md#prune-semantics).
- `sync --prune-local` and `pull --prune-local` no longer delete a subfolder
  because its text header alone was deleted in Canvas. The folder used to go
  with every file in it, while the prompt called it one file, and the next prune
  then deleted those items on Canvas. A subfolder now goes only when every file
  in it goes in the same run; until then it is listed with the files that kept
  it. The prompt counts files and subfolders apart and says how many files each
  subfolder takes along. See
  [Prune Semantics](docs/architecture.md#prune-semantics).
- `movetomodule-item` refuses to put a subsection inside another subsection, and
  its prompts no longer offer it. It used to make a folder nested too deep to
  sync, so that everything in it read as deleted at the next `sync`. The Course
  Manager never offered the choice. See
  [CLI Reference](docs/cli-reference.md#movetomodule-item).
- A prune no longer deletes the Canvas item of a file you moved into a folder
  nested too deep to sync (`01-intro/02-basics/03-deep/`). The scan skips such a
  folder with a warning, and the file then read as deleted. The item is held
  back now, and the prune prompt and the report say where its file is. See
  [What Coursewright Does Not Do](docs/limitations.md).
- When Canvas does not return the course's assignments or discussions, or one of
  its files, `sync`, `push`, `pull` and `status` decide nothing about a module
  that holds one, as they already did for a page. The module is listed under
  "Skipped" and the run exits 1. Those items used to read as unchanged on
  Canvas, so one failed request let `sync` write a local edit over a Canvas edit
  and let a prune delete an assignment nobody had looked at. A prune also no
  longer deletes a Canvas item that has nothing behind it, nor a local file
  whose item may sit in a module Canvas did not list; the report says why. See
  [Error Recovery](docs/architecture.md#error-recovery).
- A pull into a course that reads `.md` pages as MDX (`markdown.mdx: true`)
  escapes every brace it writes outside code, so text typed on Canvas, such as
  `{alert(1)}` or `public class A { int x; }`, neither runs during the website
  build nor stops it: in a paragraph, an alert, an image's alt text, a table's
  caption, and a table that comes back as HTML, where the brace is written
  `&#123;`. The next push reads each escape back as the brace it was, and a
  course on the default GitHub Flavored Markdown gets none. In every course,
  text that sits straight in an alert on Canvas, outside a paragraph, is now
  escaped like any other text, where its `*` and `<` used to come back as
  markdown and a tag. See
  [Markdown or MDX](docs/customisation.md#markdown-or-mdx).
- The package's API is written down in one place,
  [The Package's API](docs/customisation.md#the-packages-api): the members of
  `require('coursewright')`, `coursewright/docusaurus` and
  `coursewright/package.json`, and, in
  [The Course Tree](docs/customisation.md#the-course-tree), the fields of the
  tree `scanCourse` and a custom command's `api.scanCourse()` return. Only those
  are promised across a minor release. A module required by its path on disk,
  past the `exports` field, is unsupported and may change in any release.
- A command that rewrites a page (`rename-item`, `split-item`, `merge-items`,
  the relinking after a rename) keeps a `---` block that opens the page's body,
  straight after the frontmatter, as body text. Such a block was read as
  frontmatter a second time: its keys were merged into the page's own, the block
  left the body, and one that named a language (`---js`) was run as JavaScript.
  The CLI's frontmatter parser now holds no engine but YAML, so no block can run
  on any path.
- `.canvas-sync.json` written by a newer Coursewright than the one installed is
  refused with a message naming the way to that version, `npm install` where
  `package.json` already names it and `npm install coursewright@<version>` where
  it does not, where it used to suggest `reset-sync-state`, which would have
  thrown away the ids the file holds. The schema stays at version 4; a later
  version will come with a migration that upgrades the file when it is loaded,
  and a field added to the file needs no new version at all. See
  [Sync State](docs/architecture.md#sync-state).
- `sync`, `push` and `pull` no longer write `last_sync` into
  `.canvas-sync.json`, and a run with nothing to do no longer saves the file at
  all. The stamp was rewritten by every run, nothing read it, and two clones
  conflicted on it at every merge. A file that has it still loads, and loses it
  at the next save, which leaves one line to commit. See
  [Sync State](docs/architecture.md#sync-state).
- `npx coursewright upgrade` records each file and block on its own in
  `.coursewright-managed.json`: the version it came from, a hash of what was
  written and a hash of what the last release shipped. A part you edited keeps
  the version it came from, so `/project-update` merges it from the right base,
  and the upgrade reports it loudly only in the run whose release changed it;
  after that it is one line of the report. `--diff <part>` shows how your part
  differs from the release's, and `--take <part>` takes the release's version of
  that part alone, where `--force` takes every part. A record written by
  2.0.0-beta.1 is read and rewritten in the new shape by the next upgrade; there
  is nothing to do. See [CLI Reference](docs/cli-reference.md#upgrade).
- The documented command is now `npx coursewright <command>`, in the docs, the
  skills, the starter, the CLI's own messages and help, and the lines the VS
  Code extension types into a terminal. The npm name `course` belongs to an
  unrelated package, so `npx course` in the wrong folder, or before
  `npm install`, asks the registry for that package: it holds no command today,
  so npx stops with "could not determine executable to run", and what a later
  release of it holds is its owner's to decide. The `course` command still works
  inside a project, and the scripts in `package.json` may keep calling it; only
  never put `npx` in front of it. For a shorter form in your own terminal, the
  docs give a `cw` shell alias. See
  [The Command and Its Shorter Forms](docs/cli-reference.md#the-command-and-its-shorter-forms).
- **For the VS Code extension:** its version is now Coursewright's, so the
  number in the Extensions view is the one `npx coursewright --version` prints
  for the release it was built with: 2.0.0-beta.1 for the extension in this
  beta, up from its own 1.10.0. A prerelease of the extension is attached to the
  prerelease's GitHub release as `coursewright.vsix` and is not on the
  Marketplace, which refuses prerelease versions.
- A message that points at a page of the documentation names it where you can
  open it: `node_modules/coursewright/docs/backups.md` in a course that installs
  Coursewright, instead of a `docs/` folder only the 1.x template had. That
  covers the backup warnings of `sync`, `push`, `pull` and `reset-canvas`, the
  report's advice on an item gone from Canvas, and the warning when
  `skills install` cannot create the `.claude/skills` link.
  `npx coursewright setup` names the tutorial module's place in the Coursewright
  repository as that, not as upstream.
- `npx coursewright setup` no longer deletes a `.github/FUNDING.yml` that holds
  the Coursewright author's Sponsor button. It did so because "Use this
  template" copied that file into every course; a course made from the starter
  never receives it.
- The documentation describes a course that installs Coursewright: copies of a
  theme, an export style or a template come from `node_modules/coursewright/`,
  the extension installs from the `.vsix` download, and the tutorial starts from
  the starter.
- `/ai-policy-build`, `/ai-tutor-build` and `/study-pack-build` check links with
  `npx coursewright check-links`. They asked for `npm run lint:links`, a script
  of the Coursewright repository that no course has, so in a course the link
  check never ran. `/consistency-check` runs the same command for its dead-link
  step and checks by hand only the targets of raw HTML, and every link when the
  CLI is not installed. `/project-update` names the migration of a 1.x course as
  `npx coursewright@beta migrate`, as the migration guide does; `@2` resolves to
  nothing until 2.0.0 is out.
- `/commit` recognises the Coursewright repository's own checkout by its
  `starter/course/` and `starter/.canvas-sync.json`, where the sync-test
  artifacts it leaves out now sit, and treats a clone of the starter repository
  as a course.
- A course that does not use Canvas no longer sees the Canvas commands in
  `npx coursewright --help`. Until the project holds a `.canvas-sync.json`, or
  one of `CANVAS_API_URL`, `CANVAS_API_TOKEN` and `CANVAS_COURSE_ID` is set in
  `.env` or the shell, the help lists `init` alone under a `Canvas:` heading and
  ends with a line saying how to connect. `sync`, `push`, `pull`, `status`,
  `reset-sync-state` and `reset-canvas` still run when typed, and refuse with a
  message naming `npx coursewright init`. Outside a project the help lists every
  command, and it no longer opens with "Sync course content with Canvas LMS".
  The VS Code extension's next release hides them from its palette and the
  Course Manager view by the same rule. See
  [Canvas Sync](docs/user-guide.md#canvas-sync).
- `npx coursewright reset-sync-state --help` describes what the command does: it
  deletes `.canvas-sync.json` and touches nothing under `course/`. The
  description still promised to clear Canvas ids from course files. No course
  file carries one, so the command never had anything there to clear.
- No message the CLI or the extension prints holds an em-dash any more; each got
  a colon, a comma, parentheses or a second sentence in its place. The wording
  is otherwise the same, so a script that matches a whole line of output has to
  follow and one that matches a phrase does not. The lines most likely to be
  matched:
  - `[sync] DRY RUN: nothing was written.`, and the same for `push` and `pull`.
  - `"…" got no answer: the input stream ended before one arrived.`
  - In the sync report: `local won, newest: local.`,
    `01-intro: took the local order: policy local.` and
    `02-next: left as it is: both sides reordered …`. An orphan's Canvas address
    follows `, at`, and the reason it is still listed is in parentheses.
  - A Canvas object a delete or a merge can no longer reach:
    `01-intro/02-alerts.md: page "Alerts" (Canvas id 502)`.
  - `Canvas has no undo. Back the course up first: see …`.

- `sync` and `status` stop when one side holds no module at all while
  `.canvas-sync.json` still tracks some and the other side holds them, as `push`
  already did for an empty `course/` and `pull` for an empty Canvas course. A
  `sync --prune-canvas` in a project whose module folders were gone offered to
  delete every module on Canvas, and with `-y` did. A first sync, with nothing
  tracked yet, still fills the empty side. See
  [Troubleshooting](docs/troubleshooting.md#no-modules-found).
- `sync`, `push`, `pull` and `status` check the theme before anything else, and
  refuse one that does not resolve, or that lacks a required colour, in the
  words `npx coursewright check` uses. The cause used to turn up late, inside a
  message about alert icons that could not be uploaded. What that stops in a
  course whose theme does not resolve is under Breaking Changes.
- A page, an assignment or a discussion that was opened in Canvas's editor and
  saved unchanged no longer counts as changed on Canvas. The editor rewrites the
  HTML at every save, which made `pull` and `sync` write the file again and made
  a local edit of that page a conflict it could lose. A run now also compares
  the markdown a pull would write. Each row of `.canvas-sync.json` gains a
  `canvas_markdown_hash` for it, so the first `sync`, `push` or `pull` after the
  update reads every page once, which takes longer than usual in a large course,
  and leaves a change to that file to commit; it changes nothing else on either
  side. A run with `-m` does none of that reading, so the first run without it
  does. An edit that markdown cannot hold, such as a text colour, is no longer
  seen as a change. See
  [Push and Pull Are Not a Merge](docs/limitations.md#push-and-pull-are-not-a-merge).
- Two files with the same name in two subfolders of one module, two
  `_files/diagram.png` for example, no longer overwrite each other on Canvas.
  Every file of a module went into one Canvas folder, where the second upload
  replaced the first, and the first page showed the wrong image from then on. A
  file now goes into the folder on Canvas that it is in here:
  `03-week/01-theory/_files` instead of `03-week`. A file Canvas already holds
  stays where it is and is replaced there when it changes, so an update uploads
  nothing again, except the embedded files that had overwritten each other: the
  next `push` or `sync` uploads those and pushes their pages, and `status` lists
  them before it. Two file items that had overwritten each other are not
  repaired by themselves: before any `pull` brings the wrong file here, change
  the title of the item that shows the wrong file on Canvas and `push` it. See
  [Where a File Goes on Canvas](docs/architecture.md#where-a-file-goes-on-canvas).
- A new file at the path a moved file had no longer replaces that file on
  Canvas. A page that moves to another module with its `_files/diagram.png`
  leaves the file in the old module's folder on Canvas. A new `diagram.png` in
  the old module went into that folder too, and the moved page showed the new
  image from then on. The next `push` or `sync` now first moves the older file
  to the folder it is in here. See
  [Where a File Goes on Canvas](docs/architecture.md#where-a-file-goes-on-canvas).
- A file that a page links and a file item also wraps, as the tutorial does with
  its Word export, stays one file on Canvas when you change it, and its contents
  go up once. The file item keeps its place in the module and its id, so links
  to it and a completion requirement set on it in Canvas hold, and an
  unpublished one is hidden from students throughout the push. A push used to
  send the contents once for the page and once for the file item. Where the page
  came second, the file item read as changed on Canvas in the next run, and
  Canvas unlocks a file that gets the same contents again, which would have
  published an unpublished file item. When a file item does have to be made
  again on Canvas, because it now wraps another file, `push --reorder` puts the
  new one in its place in the same run. It used to warn that the item was gone.
  A file item that `movetomodule-item` took to another module and that you
  changed before the push is no longer in that module twice afterwards. See
  [Where a File Goes on Canvas](docs/architecture.md#where-a-file-goes-on-canvas).
- A text file that syncs as a file, such as an SVG, a `.csv` or an HTML page, is
  no longer uploaded again because only its line endings changed. A Windows
  checkout without the `.gitattributes` rule, or a tool that saves with CRLF,
  used to give every such file a new upload and a new id on Canvas, and two
  people on two platforms took turns doing so. A file saved with LF keeps the
  hash it has on record; one that was last synced with CRLF is uploaded once
  more after the update. `npx coursewright check` now warns when
  `.gitattributes` has no rule that keeps line endings the same on every
  platform.
- A pull keeps an embedded `<iframe>`, `<video>` or `<audio>`, a `<details>`
  block and `<sub>`, `<sup>`, `<kbd>`, `<mark>` and `<abbr>`, as HTML in the
  markdown file. It used to drop the tags without a word, so a video a colleague
  had put in a page was gone here after a pull and gone from Canvas after the
  next push. What a `<details>` block holds is written as markdown, with its
  images and links resolved. Of that HTML a pull copies nothing that runs: no
  event handler, no `srcdoc`, no script, and an address only when it is a web
  address, one on Canvas itself, a mail or phone link, or a recording written
  out in a player's own address. A page that lost such a tag to an earlier pull
  gets it back only if Canvas still has it and the page is pulled again after a
  change there. See
  [Content Conversion](docs/architecture.md#content-conversion).
- A table a pull keeps as HTML, one with a list or a heading in a cell, is
  written by the same rules as the other HTML it keeps. It used to come through
  as Canvas had it, an `onclick` or a `<script>` included. It keeps its
  `colspan`, `rowspan`, `scope`, `headers`, alignment and styles, has a row to a
  line, and no longer gets a `<div class="joplin-table-wrapper">` around it. A
  file that has that `<div>` keeps it until the page is pulled again. A table
  with a code block in a cell is kept as HTML too: it became a pipe table with
  the code on one line, and every pull wrote the page differently. See
  [Content Conversion](docs/architecture.md#content-conversion).
- A link or an image written as HTML, `<a href>` or `<img src>`, works like one
  in markdown. In the HTML a pull keeps, such as a `<summary>` or a table with a
  list in a cell, a link to another page of the course kept its address on
  Canvas, which stopped the build of the website as a broken link; it now comes
  here as a path and goes back as an address, and an image in it is downloaded.
  The same goes for one you write yourself: a push uploads the file and resolves
  the address, the website shows the image, a rename is followed, and `validate`
  and `check-links` report one that leads nowhere (see Breaking Changes). A page
  that shows a file of the course this way and was already on Canvas is pushed
  once by the next `sync` or `push`. `validate` no longer warns about these two
  tags, only about players and frames. See
  [Limitations](docs/limitations.md#push-and-pull-are-not-a-merge).
- An item Canvas still lists in a module after its page, assignment, discussion
  or file was deleted there is left alone when nothing here belongs to it. Every
  `sync` and `pull` tried to write a file for it, ended in an error on the read,
  and renumbered the files behind it in the module. The report now has one line
  for it under "On Canvas with nothing behind it", in `status` too, until you
  remove the item in Canvas. Neither a `pull` nor a `push` matches it to a file
  with the same title. A push made the page or the assignment again for such a
  file and recorded the old item for it, which stays on the object that is gone:
  the new one was in no module, and every later run warned about a 404. The file
  now gets an object and an item of its own.
- `push --prune-canvas` and `sync --prune-canvas` no longer delete a file from
  Canvas that a page here shows by its Canvas address, such as
  `/courses/42/files/7/preview`. A pull leaves such an address in HTML it keeps,
  and an author can paste one. Only a link to the local copy counted, so
  `status` listed the file as one nothing embeds any more and the prune left the
  page with a broken image. See
  [Destructive Operations and Student Work](docs/limitations.md#destructive-operations-and-student-work).
- A file that no page links any more is no longer listed under "Orphaned on
  Canvas" by the run that gives it a new file item, and `--prune-canvas` no
  longer counts on deleting it. The prune found the new item in time and left
  the file, except when the upload for that item failed in the same run: then it
  deleted the file.
- `npx coursewright publish` says so when it opens nothing, because another file
  item for the same file is still unpublished, and names that item. It only said
  "1 marked published", and the next `sync` marked the item unpublished again.
  `unpublish` names the items whose file it closes as well.
- A `push` leaves a lock that somebody set in Canvas on the file it was set on.
  When a file item that says `published: true` went to another file afterwards,
  the push took the lock along: it closed the new file, and every other file
  item on that one, and only said "1 item marked unpublished". The item now has
  the state of the file it goes to. A new file is open, and one that is locked
  already, or closed by another file item, stays closed and is named. **An item
  that somebody unpublished in Canvas on purpose is therefore open to students
  again when you push it with another `file_ref`, or with a new name for its
  file.** To keep it closed, run a `sync` before you change `file_ref`, or write
  `published: false` into the item. A `sync` still closes the new file and
  writes `published: false` here, and now names the file, the item and the
  reason under "Locked on Canvas". See
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
- A file that somebody locked in Canvas stays locked when a file item that says
  `published: true` gets a `file_ref` that names it. A `push` and a `sync`
  opened it to students, without a line in the report. The run now leaves it
  locked and names it with the item under "Locked on Canvas, and left locked",
  and a dry run and `status` say so beforehand. The item is unpublished on
  Canvas then: a `sync` writes `published: false` into it, and a `push` leaves
  that to the next `sync`. To open the file, publish it in **Files** in the
  Canvas course. A new file item that says `published: true`, or one you publish
  in the same edit, still opens its file. So does one that takes the place of an
  unpublished file item, once that item is gone from Canvas. See
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
- A `sync` leaves such a file locked for an unpublished file item that somebody
  opened in Canvas as well. It took the state from Canvas along to the file that
  `file_ref` names now, opened that one to students and wrote `published: true`
  here. The item now ends unpublished on both sides, and the report names the
  file. On a file that is open, or new to Canvas, a `sync` still takes the state
  along.
- A `push` names a locked file that it sends new contents for a file item that
  says `published: true`. Somebody had locked the file in Canvas, and the push
  only said "1 item marked unpublished" under "Left alone". That goes for a
  `file_ref` that names a file of the same name in another folder too, which
  Canvas takes for the same file. The file and the item are under "Locked on
  Canvas, and left locked" now, also after a `sync`, and a dry run and `status`
  say so beforehand.
- The report names the course's own file item that keeps a file closed. A file
  item that says `published: true` can go to a file that an unpublished one had
  closed and that is still on Canvas, because its file here is gone and no prune
  took it off yet. The run said that somebody may have locked the file in Canvas
  on purpose. It now names the item that closes the file and says what opens it,
  and so does a dry run. The later run with `--prune-canvas` that takes that
  item off names the file as well, with the item that is on it: the file stays
  closed until you publish that item again. See
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
- `status` no longer lists the file behind a file item as one nothing embeds any
  more, and a dry run with `--prune-canvas` no longer says it would delete it.
  That happened once no page linked the file itself any longer, for instance
  after a pull, which writes such a link as a link to the file item. The prune
  left the file alone and still reported "1 file deleted". What a prune finds in
  use, or renamed in Canvas, is now listed with the reason it was left. When the
  file item, or its whole module, goes along with the last link, the prune
  deletes the file in the same run, or in the next one when Canvas refused to
  delete the module. While Canvas will not list one of the modules, a prune
  deletes no such file and says why, because a file item somebody made in that
  module may use it. See
  [Prune Semantics](docs/architecture.md#prune-semantics).
- A file that a page embeds no longer stays closed to students after a `push` or
  a `sync` removed the unpublished file item on it. Canvas locks the file of an
  unpublished file item, and kept it locked when `--prune-canvas` deleted that
  item or its module and when the item came to wrap another file, so the page
  kept a link students could not open. The run that removes the item now unlocks
  the file, when a page students can see shows it, and lists it under "Unlocked
  on Canvas". A file that some file item is still on keeps the state that item
  has. Any other lock stays: a file you locked in the Files area of the course
  is still locked after a run that changed its contents, and so are one that an
  earlier version left locked and one that somebody locked while its file item
  said `published: true` here. Only a file item that says `published: true`
  opens such a file, because publishing the item and unlocking its file are one
  thing on Canvas. The run that uploads such a file names it under "Locked on
  Canvas", with the page students would open it from, and fails nothing; publish
  it in the Files area if they should have it. When Canvas will not unlock a
  file, it is under "Skipped" as `file-locked` and the run exits non-zero. See
  [Published or Not](docs/frontmatter.md#published-or-not) and
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
- A push of a page no longer publishes an unpublished file item that wraps a
  file the page embeds. Canvas unlocks a file that gets the contents it already
  has, and the page sent those again after a run with `-m` had pushed the file
  item alone, after an interrupted run, and with a sync state that had lost the
  file. Students could then open the file, the file item read as published on
  Canvas, and the next `sync` wrote `published: true` into it here. The run now
  locks the file again at once, and fails the page when Canvas will not. It does
  so for a file you locked in the Files area as well, which Canvas opened the
  same way, and for a file item as for a page: a new file item on a locked file
  that a page embeds sends the contents Canvas already has, and an unpublished
  one used to leave the file open until its module item was made. Students can
  open the file for the moment between the two requests. See
  [The Lock of a File](docs/architecture.md#the-lock-of-a-file).
- The file of an unpublished file item is locked right after its upload. Canvas
  opens every new file to students, and a push closed it again only through its
  module item, three or more requests later. A push that stopped in between left
  the file open until the next one. The module item is now made once the file is
  closed, and when Canvas will not close it the item fails and no module item is
  made. The run takes no request more. A new page that embeds the same file goes
  up before its file item when it comes first in the module, and it was the page
  that sent the file: students could open it until the file item had its turn,
  for 3.7 seconds in a measured push. The page now locks the file right after
  that upload too, also when somebody opened and renamed the file the item was
  on in Canvas, and when another file item on the new file is published.
- A page that links the file of a file item for the first time no longer uploads
  it again. Canvas had the file already, and the second upload opened it to
  students until the next request, also when the file item is unpublished. The
  page now takes the file as it is, which saves two or three requests. It still
  uploads when the file changed here or on Canvas since the last sync.
- A file that a page shows is also unlocked when somebody deleted its
  unpublished file item, or the module of that item, in Canvas. The `push` or
  `sync` that then drops the item from the sync state unlocks the file, as one
  that removes the item itself does. It used to stay closed through every later
  run. A `pull` changes nothing on Canvas, so it names the file under "Locked on
  Canvas" for you to publish by hand. See
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
- A `push` or a `sync` that uploads a file an unpublished file item closes,
  while a page students can see shows it, names the file, the page and the item
  under "Locked on Canvas for an unpublished file item". A file the run found
  locked is under "Locked on Canvas, and left locked". The report only counted
  the items it updated, and only `npx coursewright validate` said that students
  could not open the file. See
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
- An upload that fails no longer leaves an unpublished file item marked as
  published in `.canvas-sync.json` while its file is still locked on Canvas. A
  later run put it right, but the wrong state could be committed in between.
- `sync --prune-canvas` no longer says "nothing to remove from course/", a side
  it was not asked to prune, and neither does `sync --prune-local` of Canvas. A
  `sync` with one of the two flags says when there was nothing to prune there,
  as `push` and `pull` do.
- A dry run of `push` or `sync`, and `status`, name the files that the run would
  open to students, under "Would unlock on Canvas". A dry run of a prune said "1
  item deleted" and nothing of the file behind it. And a run under `--quiet` now
  prints what is under "Unlocked on Canvas" and "Locked on Canvas", as it prints
  "Skipped". See
  [Troubleshooting](docs/troubleshooting.md#unlocked-on-canvas-in-the-report).
- Two file items for the same file that differ in `published` no longer take
  turns. They are one file on Canvas, open or closed for both, so the item that
  a push wrote last decided, and the next `sync` wrote its state into the other
  one: an unpublished file item could be opened to students that way and be
  marked published here. Now unpublished wins. The file stays closed, the `sync`
  writes `published: false` into the other item in the same run, and the report
  names the two. `npx coursewright validate` warns about such a pair in a course
  that uses Canvas. To open the file, publish every file item on it. An item
  whose `file_ref` names another file since the last sync counts for that one.
  See [Published or Not](docs/frontmatter.md#published-or-not).
- A file item whose `file_ref` changes to a file that is on Canvas already, for
  a page or for another file item, gets that file. Its contents used to go up as
  a second copy in the folder of the old file, with a lock of its own, so one of
  two file items on one file here could be open to students and the other
  closed. The old file is deleted when nothing in the course names it any more,
  as after a rename.
- New contents for a file that a page embeds stay locked when the file item on
  it goes to another file at the same time. The run moved the locked file to the
  place of the other one and uploaded the new contents as a new file, which
  Canvas opens: a file you had locked in the Files area was open to students
  after it, and nothing said so. The new contents now replace the locked file.
  So does the file of a page that comes to show it in that same run: the push
  deleted the locked file, as one the file item had left behind, and sent the
  page's copy as a new file. The file is kept for an unpublished page as well,
  and for a page in a module that a push with `-m` leaves out. It keeps its
  lock, because an unpublished page opens nothing: when you publish the page
  later, look in **Files** in the Canvas course whether the file is published.
  `--prune-canvas` keeps a file that somebody locked in Canvas in the same way,
  when it removes the file item on it and a page outside the run links it.
- A file that somebody locked in the Files area of the course stays locked when
  a page sends it for the first time, or for the first time after
  `reset-sync-state`. The upload replaced the locked file and opened it to
  students when the contents were the same, without a word. A run in which a
  page sends a file that the sync state has no place for, a new one included,
  now reads the list of the course's files first: once, one request for every
  hundred files in the course. It looks up the folder when a locked file of that
  name is in the list. A run that takes a published file item to a file the
  state does not know reads the same list, and so do a dry run and `status`
  before it. It locks the file again and names it under "Locked on Canvas". When
  Canvas will not give that list, the file is not sent and its page fails with
  the reason; the next run sends both.
- A dry run and `status` name a file that the run would open to students because
  its unpublished file item was deleted in Canvas, under "Would unlock on
  Canvas". They only said "1 row dropped", and the run after them unlocked the
  file. It costs them the request the run makes, one for each such file.
- They also name a file that the run would unlock once it has deleted the module
  item an earlier run left on it. A run that was cut off between the new module
  item of a file item that went to another file and the delete of the old one
  leaves the old one on the file. A preview counted it as a file item that stays
  there, said "1 item removed" and nothing of the file, and the run unlocked it
  for the page that shows it.
- A `push` or a `sync` that uploads the file of an unpublished file item, and
  finds that somebody opened it in Canvas, names the file and the item under
  "Open on Canvas with an unpublished file item here". It said that the file was
  locked when a page shows it, and nothing when it made the module item again.
  The file stays open as before, and the next `sync` writes `published: true`
  into the item. See
  [Troubleshooting](docs/troubleshooting.md#open-on-canvas-in-the-report).
- A file that a run could not lock again is locked by the next one. An upload of
  the contents Canvas already has opens the file, and the run locks it in the
  next request; when Canvas refused that request, the file of a page stayed open
  to students and no later run closed it. The sync state now keeps such a file
  under `pending_locks`, from before the upload, so a run that is cut off counts
  as well. The next `push` or `sync`, for any module, locks the file and names
  it under "Locked on Canvas after all", unless it opens the file again for a
  file item you published or for a page; a dry run and `status` announce it. See
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
  `reset-sync-state` names such a file before it asks, because nothing knows
  that it was to be locked once the sync state is gone.
- A run that is cut off between the upload of a closed file and its lock no
  longer gets the file item published. Where the sync state had no publish state
  for the item, as after an update from an older version, the next `sync` read
  the file as published on Canvas, wrote `published: true` into the item and
  left the file open. It now locks the file and leaves the item as it is.
- A run that is cut off while a file item goes to another file no longer leaves
  two module items. When `file_ref` names another file, or the file is renamed
  here, the item gets a new module item on Canvas and the old one is deleted
  after it. A run that ended just after the new one was made had not recorded
  it: the next run made a second one, and a `sync` took the first for an item
  somebody had added in Canvas, wrote a second file item for it here and
  numbered the module anew. `--prune-canvas` did not remove it. The sync state
  now says which file the item is going to before the request, as `next_file` on
  its row, and the next `push` or `sync` takes the module item that is there.
  The same went for a run that ended, or that Canvas refused, before the old
  module item was deleted: it stayed in the module, and a `sync` wrote a file
  item for it here. The row now names it as `left_item` until it is gone, and
  the next `push` or `sync` removes it, as "1 item removed" in the report.
- The file such a run was to delete last is no longer left on Canvas without a
  word. Once the old module item was gone, no row named the old file, and no
  run, not even a prune, ever mentioned it. The sync state now keeps it under
  `left_files` until it is deleted: every run lists it under "Orphaned on
  Canvas", and `--prune-canvas` deletes it, unless a page or a file item uses
  it, or somebody renamed or locked it in Canvas. The same goes for a file
  Canvas refused to delete. It costs one request a run for each such file, while
  it is there. The `left_item` and `next_file` such a run leaves on a row now go
  when the module item they name is gone, too.
- Such a file that somebody renamed or locked in Canvas is listed by one run and
  no more. The run said that it was left, and so did every later run of the
  whole course, at one request each, because no prune takes such a file and the
  mark stayed. The mark now goes with that line, which says to delete the file
  in the Files area if nobody wants it, and a later `--prune-canvas` leaves it.
  A preview says the same and keeps the mark.
- A push or a sync that takes a file item to another file no longer deletes the
  old one when somebody renamed it in Canvas since. A prune already left such a
  file; this delete, which no flag asks for, did not look at its name, and the
  line that a conflict was settled for the copy here said nothing of it. The
  report now names the file under "Left on Canvas", once, with the name it has
  there and the one it had, and it is yours to keep or to delete in the Files
  area. It takes no request more.
- A `push` that finds a page, an assignment or a discussion on Canvas as it is
  in `course/` takes it as sent, also when the sync state says otherwise. A run
  that was cut off once Canvas had the page left it reading as changed on
  Canvas: every later `push` left it alone, with it any later change to its
  images, and a `sync` or a `pull` could write the page back over the file here.
  It asks Canvas nothing more.
- A new image that two pages show reaches both when the run is cut off, or
  Canvas refuses the second page, after the image went up. The second page kept
  a link that led nowhere until somebody changed its text. The next run does not
  send the image again either.
- A file no longer opens to students when a run takes one unpublished file item
  off it and could not make another one for it. The new item says
  `published: false` here, and its upload failed, so nothing in the sync state
  spoke for it: the run unlocked the file for a page that shows it, until the
  next run made the item. It stays closed now. And a file the run had locked for
  such an item is named with the item, and no longer as one that somebody may
  have locked in Canvas.
- A dry run and `status` no longer name a file under "Would unlock on Canvas"
  that another unpublished file item comes to in the same run. When no page
  shows the file that item was on, the preview did not see that it goes to
  another one, and the run after it left the file closed, as it should.
- A file item that goes to another file no longer takes the old file from a
  module item that is still on it in Canvas: one a colleague added there, or one
  whose file here is deleted and that waits for your decision. The run asked
  only the sync state whether something uses the old file, deleted it, and left
  that item with nothing behind it.
- A `push` names the new file it closes for a file item whose old file somebody
  locked and renamed in Canvas. Nothing tells such a run that the item goes to
  another file, so it keeps the item closed, and it said only "1 item marked
  unpublished" under "Left alone". The file is under "Locked on Canvas for an
  unpublished file item" now, with the way to open it.
- A `push` names the file of a published file item that it closes for an
  unpublished one. That happened when somebody had opened the file of the
  unpublished item in Canvas and its `file_ref` then went to the file of the
  published one: the push locked that file without a line in the report, and the
  next `sync` wrote `published: false` into the published item. Both items and
  the file are under "Closed with another file item on the same file" now, also
  in a dry run. When you publish the other item in that same push, its file
  stays closed too, as unpublished wins for every other pair; that push used to
  leave it open.
- A new file that is to be locked no longer stays open when the answer to its
  upload is lost. Canvas opens a new upload to students, and the run locks the
  file in the next request for an unpublished file item here; that request needs
  the id of the file, which only the answer gives. When the connection dropped
  in between, the file was on Canvas, open, and nothing here knew of it until
  the item was pushed again. The sync state now keeps where such a file goes
  under `unanswered_uploads`, from before the upload until its answer is in. The
  run that got no answer says that the file may be open, and the next `push` or
  `sync`, for any module, looks for it and locks it, under "Locked on Canvas
  after all". That costs the list of the course's files, one request for each
  hundred, and one for the folder, in the run that finds such a mark.
  `reset-sync-state` names such a file before it asks.
- `movetomodule-item` no longer warns that a file item whose `file_ref` it had
  to respell goes up "as a new Canvas file", with the old one left behind, nor
  that a binary which could not come along would overwrite the file of the same
  name in the other module's folder. Neither happens: the next push sends the
  bytes over the Canvas file the item has, in the folder that one is in, and
  Canvas keeps the id of a file for the same contents under the same name, so
  the module item and the links to the file stay as they are. The command now
  says that in a line of its output, and
  [Links Follow a Rename](docs/user-guide.md#links-follow-a-rename) says the
  same.
- A `sync` no longer writes `published: false` into a published file item whose
  file stays open, when a second file item for the same binary is unpublished
  and somebody renamed the first one's file in Canvas. The binary then has two
  files there, the renamed one the first item stays on and one under its own
  name for the second, each with its own lock, and the engine treated them as
  one: it reported the first as "Closed with another file item on the same file"
  and closed it here, while its file stayed open to students. Two file items now
  count as one file only while they are on one. Without a rename in Canvas
  nothing changes.
- The file of a published file item is no longer closed for a moment when the
  item is made beside an unpublished one for the same binary whose file somebody
  renamed in Canvas. The new file is another one than that item's, and the run
  locked it after the upload and opened it again with the item, two requests
  that did nothing. Nor does a `push` list the new file under "Open on Canvas
  with an unpublished file item here": it said that somebody had opened it in
  Canvas and that the next `sync` would write `published: true` into the
  unpublished item, and neither was so.
- The sync state says that an unpublished file item is unpublished while a run
  takes it to another file. From before the upload to the end it said published,
  so a run that was cut off left that in `.canvas-sync.json` until the next one,
  although nothing had opened the file.
- A `push` or a `sync` no longer uploads a file that Canvas already has when a
  file item comes to it. Canvas opens a file for the same bytes sent again, also
  one that somebody locked there, and students could open it until the next
  request locked it. The run now takes the file as it is where the sync state
  proves which bytes it has: from the page that shows it, from another file item
  on it, or from a run that was cut off after it sent them. That is three
  requests fewer. A file that an earlier version uploaded goes up once more
  first, because the state did not keep when Canvas got it.
- A `pull`, or a `sync` that Canvas wins, no longer writes the file of one item
  over the binary of another. A pull downloads a file item's Canvas file onto
  the path its `file_ref` names. When the author had pointed the wrapper at the
  binary of another file item, or at one a page shows, and somebody changed the
  item in Canvas in the meantime, the bytes of the first Canvas file landed over
  the binary of the second, and the next push sent them up over that file for
  every item and page that uses it. A `file_ref` that names a binary the sync
  state has for another Canvas file is now not followed: the file comes down
  beside the wrapper under the name it has on Canvas, `file_ref` is rewritten to
  say so, as for a ref that leaves `_files/`, and a warning names both. A ref to
  a binary no other Canvas file has is kept as before, also when two items share
  one file, and when an upload in Canvas gave the file a new id.
- The report no longer says to publish a file item that is gone on Canvas. Under
  "Locked on Canvas for an unpublished file item", the run that uploads a file
  names the file item that closes it and said to publish that item and sync.
  When somebody deleted the item in Canvas, that opens nothing: the file keeps
  its lock, and the item stands under "Needs a decision" or "Orphaned locally"
  until you say what becomes of it. The line now says so, and what does open the
  file: deleting the file item here as well, or having a push make it anew.
- A file that stays locked for an unpublished page is named by the run that
  removes the unpublished file item on it. The lock was that of the item, Canvas
  keeps it, and no run opens a file for a page students cannot see. Nothing said
  so, and nothing did when the page was published later: students got a link
  that would not open. The run now names the file and the page under "Locked on
  Canvas, and left locked", and says to publish the file in the Files area when
  you publish the page. A `pull` that finds the item deleted in Canvas says the
  same, for one more request.
- A `sync` or a `pull` with a sync state from before an upload keeps the file of
  a page under its own name. That happens after a run that was cut off just
  after it updated the page, and when the state was not committed. New contents
  give a file a new id on Canvas, the state knew the old one only, and the run
  downloaded the same contents a second time as `course-7003.docx` and pointed
  the page at that copy. When the file was in the folder of another module and
  locked, the next upload also gave students an open copy of it.
- A `push` no longer opens the new file of an unpublished file item. When
  somebody had opened the old file in Canvas, or another file item on it was
  published, and `file_ref` then named another file, the push gave students the
  new one although the item says `published: false`. The new file is now closed,
  and the old one stays as it is, also when somebody renamed the old file in
  Canvas since the last sync. A `sync` still opens the new file and writes
  `published: true` here.
- The report names an embedded file that got a file of its own on Canvas and is
  closed there. An older version could put two files of one name on one Canvas
  file. The next upload of one of them gives it its own file, which stays closed
  when the shared one was, and nothing said so when a file item closed that one.
  It is under "Locked on Canvas, and left locked".
- A push of a file item goes over the file its module item is on, when somebody
  replaced that file in the Files area of the course since the last sync. For a
  file that an earlier version had put in the module's folder, the push made a
  second copy in another folder and a new module item, and left the old file
  behind with nothing on it. See
  [Where a File Goes on Canvas](docs/architecture.md#where-a-file-goes-on-canvas).
- `sync --prune-canvas` and `push --prune-canvas` no longer delete a file that a
  page on Canvas still shows after the run, when no page here links it any more:
  a colleague put the link back in Canvas, or the page is on Canvas only. The
  `sync` brought the page down and deleted its file in the same run, so the page
  on Canvas had a dead link until a later run uploaded the file again. `status`
  and a dry run no longer list such a file as one nothing embeds. Only the
  pages, assignments and discussions that changed on Canvas since the last sync
  are read for this. See
  [Prune Semantics](docs/architecture.md#prune-semantics).
- `push --prune-canvas` and `sync --prune-canvas` no longer delete a file that
  somebody uploaded in the Files area over one of the course's. Canvas gives
  such an upload an id of its own and answers the old id with it, and the prune
  of an embedded file followed that answer: it deleted bytes that no run had
  brought here. It leaves the file now, and the report says which file it is and
  to download or delete it in the Files area. A dry run of a prune says the
  same, and also names a file that stays because it was renamed in Canvas; it
  asks Canvas for each embedded file to be deleted, as the prune itself does.
- The list a prune shows above its question says that a file in it can be left.
  A prune asks Canvas about each file as it comes to delete it, and leaves one
  that somebody replaced or renamed there or that something still uses. The list
  said "to remove from Canvas" of such a file all the same, and the question
  counted it. A preview already leaves such a file out.
- A `push` or a `sync` no longer opens a file that somebody locked in Canvas
  when the file item on it goes. A `sync` writes `published: false` into an item
  whose file was locked there, or that came to such a file. The item then looked
  like one you had unpublished, and the run that later took it off its file
  unlocked the file for a page that shows it. The sync state now says when the
  lock was there before the item was unpublished (`lock_found`), and such a file
  stays locked and is named in the report. That also holds for an item that
  somebody unpublished in Canvas: publish its file in the Files area if students
  should have it. An item in a state from before this release has no such note,
  so its file is opened as before.
- `pull --prune-local` and `sync --prune-local` no longer delete a module folder
  that holds a file no sync reads: one in a folder nested too deep, or one you
  keep out of every output with a name such as `_draft-notes.md`. The folder
  went with that file in it, and neither the question nor the report named it.
  The run now leaves the folder, says what is in it and exits non-zero. Assets
  under `_files/` still go with the folder, unless a page in another module
  shows one: that keeps the folder too. The same holds for a subfolder whose
  text header was deleted in Canvas. See
  [Deleting What the Other Side No Longer Has](docs/user-guide.md#deleting-what-the-other-side-no-longer-has).
- `pull --prune-local` and `sync --prune-local` no longer delete a subfolder
  whose `_files/` holds an image or another asset that a page outside the
  subfolder shows, in the same module or in another. The asset went with the
  folder, the page showed nothing in its place, and no later run said so. The
  run now deletes the subfolder's own pages, leaves the folder, names the file
  and the page that shows it, and exits non-zero. See
  [Deleting What the Other Side No Longer Has](docs/user-guide.md#deleting-what-the-other-side-no-longer-has).
- A prune no longer deletes a file that a page shows in a way it did not count:
  an image or a link with its address in a definition (`![plan][p]`), an address
  through `@site/course/`, a video or its still (`poster`), a version of a
  picture (`<source srcset>`), an `<object>`, an `<embed>`, and anything on the
  home page or on an `.mdx` page. `--prune-canvas` deleted such a file from
  Canvas, and `--prune-local` the folder it was in. A draft whose name starts
  with `_` and a page nested too deep keep the folder here as well. They keep
  nothing on Canvas, which has neither page, and the prune question and the
  report now name the one that still shows the file. See
  [Deleting What the Other Side No Longer Has](docs/user-guide.md#deleting-what-the-other-side-no-longer-has).
- `pull --prune-local` and `sync --prune-local` no longer delete a module folder
  or a subfolder that holds the file a wrapper elsewhere names in `file_ref`.
  The file went with the folder, and when you had changed it and its upload
  failed in that same run, the change was on neither side. The run now leaves
  the folder, names the file and the wrapper, and exits non-zero. The same holds
  for a file without a wrapper whose own item is gone from Canvas, while a page
  or a wrapper that stays uses it. See
  [Deleting What the Other Side No Longer Has](docs/user-guide.md#deleting-what-the-other-side-no-longer-has).
- A prune no longer deletes a module that holds something the other side never
  had. A file added to a folder whose module was deleted in Canvas keeps the
  folder from `--prune-local`, and an item added in Canvas to a module whose
  folder you deleted keeps the module from `--prune-canvas`; the report names
  them. `push` and `sync` now make the Canvas module again for such a file,
  where they used to fail on it at every run, and `sync` and `pull` bring the
  folder back under its own name for such an item. What was deleted on purpose
  stays deleted. See
  [Deleting What the Other Side No Longer Has](docs/user-guide.md#deleting-what-the-other-side-no-longer-has).
- Moving an item into a module that was never pushed, with
  `npx coursewright movetomodule-item` or by hand and then a `pull`, no longer
  leaves a course that cannot be pushed. The push stopped on "no Canvas module
  id for 02-new", at that run and at every later one; it now creates the module
  and moves the item into it. A course stuck this way needs no repair: push
  again.
- `push --prune-canvas` and `sync --prune-canvas` no longer report an item as
  pruned that a colleague had moved to another module in Canvas before you
  deleted its folder. The item stayed on Canvas and came back as a new file with
  the next `sync`. The report now asks what should happen to it, and keeps its
  old module on Canvas until that is settled.
- `npx coursewright movetomodule-item --to-subsection` takes only a subsection
  of the destination module, and names the ones there are when you give it
  something else. It used to accept any folder: `_files`, a folder two levels
  deep and `..` each put the item where the course no longer saw it, or in
  another module.

- The sync state records whether each module and each item is published on
  Canvas, whatever its type. The first `sync`, `push` or `pull` after an update
  adds a `published` field to every entry in `.canvas-sync.json`, one change to
  commit. It costs no request, because the lists a run reads already say it.
- The first `sync` or `pull` of a course after this update writes the publish
  state Canvas has into the course: a line `published: true` or
  `published: false` in the frontmatter of nearly every item, and
  `customProps.published` in the `_category_.json` of each module and each
  subsection. A file dropped into a module without a wrapper is listed under
  `customProps.unpublished_files` in the `_category_.json` of its folder when it
  is unpublished. Nothing is published or unpublished on Canvas. The report
  names each file that said something else than Canvas; change its line back
  when it was the file that was right. Expect one large change to commit. What
  is unpublished on Canvas leaves the website and the exports with it, a whole
  module included. A `push` before that first `sync` or `pull` leaves the
  publish state alone on both sides and lists the items that differ, where it
  used to publish or unpublish an assignment or a discussion on Canvas along
  with any other change to it. The same goes after `reset-sync-state`. See
  [The First Run Takes the Publish State from Canvas](docs/user-guide.md#the-first-run-takes-the-publish-state-from-canvas).
- Whether an item is published on Canvas syncs both ways, for every type: a
  page, a file, a link, a text header, a quiz and an external tool too, where
  only an assignment and a discussion had it. Change `published` in the file and
  `sync` or `push` publishes or unpublishes the item; publish it in Canvas and
  `sync` or `pull` changes that one line and nothing else in the file. It is no
  longer part of the content, so a colleague who publishes an assignment in
  Canvas while you edit its text causes no conflict and no lost edit. A new file
  goes to Canvas with the state it says; a new one that says `false`, a file
  item included, is unpublished there from the first push. Canvas does not
  unpublish the course's front page, nor an item students have submitted to:
  that is reported under "Skipped", the file stays as it is, and the run exits
  non-zero. A binary dropped into a folder without a wrapper is unpublished by
  naming it under `customProps.unpublished_files` in the folder's
  `_category_.json`, and the commands that rename, move or delete it keep the
  list right. See [Published or Not](docs/frontmatter.md#published-or-not).
- A module has a publish state of its own here: `customProps.published` in the
  `_category_.json` of its folder, synced both ways like that of an item. It
  publishes or unpublishes the module and nothing in it. Until now a module was
  published in Canvas by hand, and a new one stayed hidden until somebody did
  that. That goes for the new module a folder renamed outside the Coursewright
  commands becomes on Canvas as well: it is published when the old one was.

- `npx coursewright validate` reports frontmatter that is not valid YAML again.
  A file whose frontmatter does not parse was read as one without any the second
  time a command looked at it, so `validate` passed it, and a sync could take it
  for a page that says nothing about itself. The message now names the line and
  the correction where it can tell one, a value with a colon in it that needs
  quotes for instance, and `validate` also looks at `course/index.md`, at pages
  nested too deep to be an item, and at a block without a single `key: value`
  line, such as `title:Loops`.

  Every command that needs the frontmatter stops on such a file, names it and
  changes nothing: `sync`, `push`, `pull` and `status` before their first write,
  `build`, `preview` and the exports before they start, and renaming, moving,
  splitting or merging an item before it touches a file. They went on with a
  block they had not read: a pull wrote Canvas's version over the file, and
  `export --flagged` left the page out without saying so. A sync of other
  modules with `-m` goes on with a warning. See
  ["the frontmatter is not valid YAML"](docs/troubleshooting.md#the-frontmatter-is-not-valid-yaml).

- Renaming, moving or renumbering a module or a subsection leaves a
  `_category_.json` it cannot read as it is, with a warning. It used to put a
  new file in its place, and everything else the old one said was lost, the
  publish state included. It also keeps the file's indentation and line endings
  now, and a list on the line Prettier has it on.
- The built site no longer names what it hides. The JavaScript every visitor
  loads held the path of each unpublished page and file, taken from the site's
  configuration, from Docusaurus's own list of drafts and from
  `unpublished_files` in `_category_.json`, and the folders of the machine that
  built it. Their content was never in it. Publish your site again to replace
  the one that is online. See
  [What the Site Publishes](docs/hosting.md#what-the-site-publishes).
- An accented letter in a title keeps its base letter in the file or folder
  name. `npx coursewright new-item -n "Oefening één"` makes
  `03-oefening-een.md`, where it used to make `03-oefening-n.md`, and `ß`, `æ`,
  `ø`, `œ` and `ł` are written `ss`, `ae`, `o`, `oe` and `l`. That holds for
  `new-item`, `new-module`, `rename-item`, `rename-module`, `split-item`, a pull
  and the name of an export alike. No existing file is renamed by it; rename an
  item to its own title when you want the better name. A title without any
  letter from a to z or digit, one in another script or an emoji, used to give a
  file called `04-.md`: the commands refuse it now, and a pull names the file
  after its type, `04-page.md`, with the title in its frontmatter.
- `check` under `checks.extra` in `course.config.yml` no longer starts itself
  over and over until the computer runs out of memory. `check`,
  `npx coursewright check` and `npm run check` are refused as an entry, and a
  `check` that one of your own commands starts for the same course stops, names
  the entry that led to it, and fails the run.
- A `course.config.yml` that is not valid YAML stops a command with one line
  that names the line of the mistake, where it ended in a stack trace. `check`
  names each problem in the file once, where it repeated them for every check it
  ran.
- `npx coursewright setup` checks its flags before it writes anything, with
  `--yes` and without: a language there are no labels for, an empty title, a
  theme or an export style that does not exist, and a writing style that is not
  on the list are refused, each named with what the flag takes. It wrote them
  into `course.config.yml` as they came, and the mistake showed later, in a
  build, an export or a push.
- Renaming an item or a module onto a name that is taken is refused, with both
  files left as they were. With two items on one number, renaming one to the
  other's name used to replace the other without a word. `rename-item`,
  `move-item`, `movetomodule-item`, `delete-item`, `split-item` and
  `merge-items` also refuse a path that is not an item of the course: they
  renamed, and `merge-items` deleted, a file in `sources/` as readily as one in
  `course/`. A new name written as a path, such as `../02-more/notes`, is
  refused as well; a title with a slash in it, such as `TCP/IP`, is fine.
- `move-item` and `move-module` move the item or the module you name when
  another one has the same number, and renumber that other one too. They moved
  whichever came first in the folder, and could write one file over another.
- After you pull an update somebody else made and before you run `npm install`,
  `npx coursewright check` says to run `npm install`. It said the managed files
  were not current and to run `npx coursewright upgrade`, which put the older
  release's workflows and skills back over the newer ones. `upgrade` and
  `skills install` now refuse when the installed version is older than the one
  `package.json`, `package-lock.json` or the record of the last upgrade names.
- `npx coursewright init` asks Canvas for the course before it writes anything.
  It shows the course's name, code and term, asks whether that is the right
  course, and writes `.env` and `.canvas-sync.json` only after a `y`; it used to
  store whatever was typed. A host that does not answer, a token Canvas refuses
  and a course the token cannot see each get a message of their own, and leave
  both files as they were. You can paste the address of your course, or of any
  page in it, at the first question: that answers the course ID as well. A
  course that is published or has students is announced before the question. A
  script that piped three answers into `init` needs a fourth, `y`, and a
  connection to Canvas.
- `npx coursewright init` stops before it asks for the token when git would
  commit `.env`, because no ignore rule covers the file or because git already
  tracks it, and says what to add or run. It used to print a reminder.
- `sync`, `push`, `pull`, `status` and `reset-canvas` say what a Canvas error
  means and what to do next, in one line, where most used to end in a stack
  trace. A refused token, a course the token may not enter or cannot find, too
  many requests, a fault on Canvas's side, a host that does not exist, refuses
  or does not answer, a certificate that is not accepted and an address that is
  not a Canvas each have their own message, and `init` uses the same ones. When
  it happens halfway a run, each item says what went wrong and the remedy
  follows once. A missing `CANVAS_API_URL` or `CANVAS_API_TOKEN` is one line
  too. `--verbose` adds the request, Canvas's answer and the stack, never the
  token. Exit codes are as they were. See
  [Canvas Connection Errors](docs/troubleshooting.md#canvas-connection-errors).
- `npx coursewright setup` keeps a `course.config.yml` with CRLF line endings
  whole. It used to add a second `export:` and `footer:` block to one, which
  every later command refused to read. It now changes the lines of the answers
  that differ from what the file says and no others, whatever the line endings
  or a byte order mark in front: a comment behind a value stays, a setting you
  left out is not written with its default, and an answer with a `$` arrives as
  typed. A setting written in a way it cannot edit, such as
  `export: { style: generic }` on one line, is named with the value to put
  there, and the file is left as it is.
- `npx coursewright split-item --line` and **Split Item at Cursor** cut a page
  with Windows line endings (CRLF), or with a byte order mark in front, at the
  line you point at. They did not count its frontmatter, so the cut landed that
  many lines too low, or the command refused a line near the end of the page.
  Both halves keep the line endings the page had, and so does a page in which an
  item or module command only respells a link.
- A byte order mark in front of a file, which Windows PowerShell 5.1 writes with
  `Set-Content -Encoding UTF8`, no longer changes what Coursewright reads. In a
  `_category_.json` it hid the label, so the next push or sync renamed the
  module and its text headers on Canvas to their folder names; the next one now
  gives them their labels back. In `.canvas-sync.json` or in one of the two
  records of what was installed it stopped every command that reads them. A page
  without frontmatter gets its `title` behind the mark and no longer in front of
  it, which put the mark in the text. The Course Manager reads these files the
  same way.
- `sync`, `push`, `pull` and `status` read the lists of a Canvas course a
  hundred entries at a time, the most Canvas gives, where they took the ten it
  gives by default. A module of 27 items takes one request instead of three.
- `rename-item` and `merge-items` keep the line endings and the byte order mark
  of the page they change, as every command now does that changes a file you
  write yourself. A page a pull writes has LF line endings and no mark.
- `npx coursewright build-glossary --check`, and with it `check` and the
  pre-push hook, no longer calls a glossary page out of date because it has
  Windows line endings (CRLF) or a byte order mark. A page that is rebuilt keeps
  them.
- `npx coursewright validate`, and `check` with it, looks up a link or an image
  whose address starts with `/` or `@site/` where the website does: in your
  project's `static/` folder, or in `course/`. Each was reported as a missing
  file before, which stopped the deploy of a course with nothing wrong in it.
  One that no build finds is still an error, now with the place it was looked
  for. One that is found gets a warning, because such an address works on the
  website only, and not on Canvas or in an export.
- `npx coursewright merge-items --source … --target …`, and **Merge with
  Source** in the Course Manager, close the gap in the folder the source was in
  when the two pages are in different folders. The numbers after the source
  stayed as they were, and the target's folder was renumbered in its place. A
  name in the source's folder that a command does not number, a link for one, is
  now seen before anything is written.
- `npx coursewright merge-items --source … --target …`, and **Merge with
  Source** in the Course Manager, write the addresses in the source's text from
  the folder of the target when the two pages are in different folders, and take
  along the binaries only the source uses when they are in different modules, as
  moving an item to another module does. An image written as `_files/plan.png`
  in the source stayed as it was written, so the merged page named a file its
  own module does not have, and `validate` reported a missing file. A binary
  that another page uses, or whose name is taken in the target's module, stays
  where it is, and the merged page names it there.
- `npx coursewright merge-items`, **Merge Items** and **Merge with Source**
  refuse two pages that each define one label for another address, such as
  `[1]: https://example.org/a` in one and `[1]: https://example.org/b` in the
  other, or one footnote label for two notes. A page uses the first definition
  of a label, so every link, image and footnote of the second page under that
  label showed what the first page gave it, and nothing said so. The refusal
  names both lines and changes nothing; give the label another name in one of
  the two pages and merge again. Text in brackets that one page leaves as text
  and the other has a definition for is refused the same way, since it would be
  a link in the merged page. Two pages that give a label the same address merge
  as before.
- `npx coursewright split-item` and **Split Item at Cursor** give each half the
  definitions it uses from the other half: the address of an image or a link
  behind a label (`![plan][p]` with `[p]: _files/plan.png` at the end of the
  page) and the text of a footnote. The half without the definition showed
  `![plan][p]` and `[^1]` as text, with no image, no link and no note, and
  `validate` passed. The command says which labels a half got a copy of.
- `npx coursewright setup` lists the theme or the export style a course has as a
  choice when it is one of the course's own, a path such as
  `sources/school/theme.css`, so Enter keeps it. The question took the built-in
  names only and offered that path as the answer Enter gives, which it then
  refused: it came back for as long as Enter was pressed, and the only ways on
  were a built-in theme or Ctrl-C.
- A pull or a sync that takes the order of a module from Canvas no longer
  replaces a symbolic link whose target is gone with the page it renumbers onto
  that name. Such a link is left where it is, like one that leads somewhere, and
  the page keeps its number with a warning that something is already there.
- A link to a page whose file name has an accented letter leads there in either
  form of that letter: `é` as one character, as a keyboard types it, or as an
  `e` with a loose accent, as the Finder names a file. A push left such a link
  dead on Canvas, an export took it away, and a rename or a delete did not see
  it. The website build still finds no page behind one, so
  `npx coursewright validate` still fails on it, and now says why, with the
  letter written out, where it named two paths that look the same. `check-links`
  gives the same answer on Linux as on macOS. See
  [`validate`](docs/cli-reference.md#validate).
- A file whose name has an accented letter is one file to a sync and an export,
  in whichever form a page writes the letter. On Linux a push left it out as
  "not found" and an export dropped the image; on macOS two pages that each used
  a form of their own sent it to Canvas twice.
- A file a folder lists as unpublished stays hidden when the list has the other
  form of an accented letter, as in a clone of a course from a Mac, where git
  changed the form of the file name and not of the list. A website took such a
  file along for a page that links to it, and `npx coursewright publish` said it
  was published already. What it means for a file that is on Canvas is under the
  breaking changes.
- The Course Manager marks a page or a module with an accented letter in its
  name as unpublished where the website leaves it out, in either form of the
  letter, also while other modules wait for their first sync.
- A file or a folder with a line break in its name no longer breaks a line of
  the CLI in two: the break shows as `\u000a` in what every command says of it,
  from the list `rename-item` lets you choose from to the warnings of a sync. A
  file that could not be read was named as far as the break and no further. A
  question that offers a title or the name of the course as its answer shows a
  line break in it the same way.
- A character that sets the direction of text (U+202E and the others of its
  kind) shows as its escape, `\u202e`, in what every command says of a name that
  has one. A terminal turned the rest of such a name round, so a file read as
  one with another name. A name in Arabic or Hebrew letters shows as it is, and
  no name on disk or on Canvas changes.
- A control character in an address, which a `%00` or a `%0A` in it stands for,
  shows as an escape (`\u0000`) in what `validate`, `check-links` and a sync say
  about it, where a terminal swallowed it or broke the line on it.
- A pull or a sync no longer writes a new item through a symbolic link that has
  its name. The write followed the link, so it replaced a file outside the
  course or made one there, and a link in place of a module folder or a
  subsection took the whole folder along. Such an item is skipped now, with a
  line that names the link, and the rest of the run goes on. A file from Canvas
  that would land in a `_files/` folder at the name of a link is skipped too,
  where one whose target was gone was replaced.
- A pull of a page somebody changed in Canvas leaves an address from the root of
  the website as you wrote it, `/img/logo.png`, in markdown and in an HTML tag,
  that of a video, a sound or a frame included (`<video src="/clip.mp4">`).
  Canvas gives such an address back with its own host in front, and the pull
  wrote that into the page: the image was gone from the website, and `validate`
  and a push no longer said anything of it. Where an earlier pull wrote the host
  into a page, take it out by hand. An address on Canvas that your page does not
  have still comes in as Canvas gives it. One from the page itself, `[up](../)`,
  which Canvas gives back as it was sent, stays as you typed it, beside a link
  to `/` too.
- The error about an address in other capitals than its file ends with the
  address to type (`Write it as ../_files/my%20plan.pdf`), where it gave the
  file's path under `course/`. The error about an address from the root of the
  website that leads nowhere says at once that a file there would still not
  reach Canvas or an export. A push and the warning of `validate` no longer
  advise to link to "the page's own .md file" for an address of a picture or a
  document: each ends with the one sentence that fits the addresses it names.
- A sync finds the rows of a module, an item and an embedded file with an
  accented letter in its name whichever form of that letter `.canvas-sync.json`
  and the folder have it in. The file kept the form of the computer that pushed,
  an `e` with a loose accent for a name given in the Finder, while git commits
  the name with `é` as one character. In a clone, a colleague's or your own, no
  such row matched: the next sync or push made the module on Canvas a second
  time, moved its items into it and listed the first module as orphaned, and
  `rename-module` and the other item commands left the rows behind. The file now
  has every path in the form in one character on every computer, so the next run
  that saves it may rewrite such keys once: commit that change with the rest.
  The website, an export and the extension find the Canvas id of such a path in
  either form too.
- `validate` and a push name the address behind a picture that is a link,
  `[![logo](/img/logo.png)](/plan.pdf)`, when it starts from the root of the
  website or has a `pathname:` or `file:` scheme. They named the picture alone,
  and counted it as a link: a `/plan.pdf` with no file behind it passed
  `validate` and stopped the website build, and one that is there went to Canvas
  as a dead link without a line about it.
- No command writes a `_category_.json` that is a symbolic link. A pull or a
  sync that took the name, the position or the publish state of a module from
  Canvas wrote it through the link, into the file it leads to, in the course or
  anywhere else on the computer, and so did `publish`, `unpublish` and every
  command that renames or renumbers a module; a link that led nowhere got its
  file made. Each now leaves the link and its file alone and says that the file
  is a link: a pull or a sync reports the module and goes on with the rest,
  `publish` and `unpublish` count it as one they could not mark, and the
  commands on modules print a warning and go on.
- `npx coursewright movetomodule-item` no longer moves a binary out of the
  course. When the `_files/` folder of the module an item moves to was a
  symbolic link to a folder elsewhere, the pictures and documents of the item
  were moved there. Such a binary now stays in the module it was in, with a line
  that says why, and the links to it are repointed, as for one that cannot be
  moved for another reason. A link to a folder inside the course is followed as
  before.
- `npx coursewright validate` warns, in a course that uses Canvas, about two
  items of one type and title in a module, or two subfolders with one label, and
  names them. Only the sync state tells those apart: without it, after
  `reset-sync-state` or in a first sync with a course that has them, a `push` or
  a `pull` claims none of them on Canvas and makes a second copy of each. It is
  no error, since a course may mean them to share a title. See
  [`validate`](docs/cli-reference.md#validate).
- A new page with a link to another new page leads there on Canvas after a
  `sync` that also takes the Canvas order of its module. The link stayed as it
  is in the file, `../02-more/02-goals.md`, which leads nowhere there, and no
  later run put it right, because the file had not changed. A page this happened
  to is sent again after any edit to it.
- A file that `--prune-local` was to delete and that somebody deleted while the
  run was at work stands under "Gone on both sides", with how to have it back.
  It stood under "Orphaned locally", whose advice is for a file that is there.
- A subfolder you deleted comes back whole when Canvas has a new item under its
  text header: at its old number, with its `_category_.json` and the new item in
  it, and without the files you deleted. The item was put in a folder with
  another number and no `_category_.json`, and the next `sync` renamed it,
  published the header again and sent a new order. With `--prune-canvas` the
  header was deleted from Canvas and made again by the next run.
- A file you move out of a subfolder and into another place, while you rename
  that subfolder by hand, is settled in one run. The sync state kept a row for
  the file under the new name of the subfolder, where it never was, until the
  next run took it away.
- A file you edited in a folder you renamed by hand, a module, a subfolder or
  both, keeps its item on Canvas, as long as it keeps its title. Under another
  title it can be a new file with the name of a deleted one, so `sync` asks
  whether it is the same file, and a run that cannot ask leaves both alone until
  you answer: the old item is not written over and not pruned, and no second one
  is made. It was made a second time, its old item stayed behind, and the next
  `sync` wrote that one here again in a folder under the old name.
- A new item goes below the one before it when Canvas holds that one under
  another number than the sync state: after a run that was cut off, or when you
  took it out of its module in Canvas and added it again. It went above it, and
  the next `pull` renumbered both files here to match.
- The report of a `sync` or a `pull` that renumbered files names each one as the
  run left it, with the old name beside it:
  `01-intro/02-start.md (was 01-intro/01-start.md)`. Some lines had the new name
  and most the old one, which was on no file any more or on another one.
- `push` and `pull` without a sync state, or with new files on both sides, claim
  each of two items in a module whose titles differ only in case or in the
  Unicode form of an accented letter. They adopted neither and made a second
  copy of both. The title as it is written is compared first, and only what has
  no exact twin more loosely. The same goes for two modules, and for two files
  renamed and edited in one go.
- `-m` takes the name of a module with an accented letter in either Unicode
  form, in a sync and in the commands on modules and items. A name typed on the
  keyboard for a folder named in the Finder was refused as "Module not found",
  with two names that look the same.
- `--path` of `move-item`, `rename-item`, `delete-item`, `movetomodule-item` and
  `merge-items`, and `--to-subsection`, take a name with an accented letter in
  either Unicode form on a Mac, where the file opens in both. A path typed on
  the keyboard for a file named in the Finder was refused: "has no numeric
  prefix or is not a course item" by `move-item`, "Destination subsection not
  found" for the subsection.
- `npx coursewright publish` and `unpublish` take a path typed in other capitals
  than the file or the folder has, on a Mac and on Windows, and in the other
  Unicode form of an accented letter, on a Mac. The file opens there under
  either spelling, and the path was refused as "not an item, a subsection or a
  module, so it has no publish state".
- `npx coursewright export --toc` takes a path in the list with an accented
  letter in either Unicode form. A list made on a Mac whose folder had the name
  from the Finder was refused in a clone of the course, as naming a path that is
  no course item.
- The website leaves out a link to an unpublished page when the link has an
  accented letter in the other Unicode form than the name of the page, as it
  does for a link in the same form. The link stayed, and the build stopped on
  it. `npx coursewright validate` still reports such a link, whatever the page
  it leads to.
- The website leaves out a link to an unpublished page or file that starts from
  the root of the site, `[x](/01-intro/05-later.md)`, or goes through `@site/`,
  as it does one that starts from the page. The build stopped on the first. For
  the second, `[x](@site/course/01-intro/05-later.md)`, it put the markdown of
  the page, or the file, in the website for a download. To find out whether a
  site of yours has one, search `course/` for `(@site/`: if such a link leads to
  a page or a file that is unpublished, build and deploy the website again after
  the update.
- The website gives away no page that says `draft: true`. Docusaurus leaves such
  a page out and stops the build on a link to it, but not on two forms: for an
  inline link through `@site/`, `[x](@site/course/01-intro/05-later.md)`, it put
  the markdown of the draft in the website for a download, and for the page
  shown as an image, `![x](05-later.md)`, it put that text into the page itself.
  Both passed `npx coursewright validate` and the build. The build now leaves
  the link out and keeps its words, and leaves the alt text of the image, as it
  does for an unpublished page. To find out whether a site of yours has one,
  search `course/` for `@site/` and for `![` with an address that ends in `.md`
  or `.mdx`; if one leads to a draft, build and deploy the website again after
  the update.

- A link to a page behind a symbolic link in the course, one that leads to
  another page of the course, is a warning in `npx coursewright validate` where
  it was an error: the website has that page and follows the link, and on Canvas
  it leads nowhere. A page beside the modules or an `.mdx` page may name it by
  its address on the website.
- `npx coursewright new-item` names the folder of the new item as its path in
  the project, `Created 03-new.md in course/02-week-2/`, whatever folder you ran
  it in. Run inside the module folder it said `in /`, and from a subsection
  `in ../`.
- The warning of `npx coursewright validate` about a body that opens with a
  level-1 heading says what each output does with that line: Canvas and an
  export show it as a second heading below the title, and the website shows it
  in place of the title. It said the title showed twice everywhere, which the
  website never did.
- An `.mdx` file in a folder nested too deep is no page of the website, and
  `npx coursewright validate` no longer says it is one or reports its links; it
  names the folder, as it does for a `.md` page there. `npx coursewright search`
  passes the file by, as it does a `.md` page there.
- A page that names a file by the number it had on Canvas before you uploaded a
  changed copy counts as using it, so `push --prune-canvas` and
  `sync --prune-canvas` no longer delete the file under it. Canvas goes on
  answering the old number, and the page works. `.canvas-sync.json` now keeps
  the earlier numbers with the file, under `earlier_ids`; a file replaced before
  this release has none, and an address with its old number does not count until
  you change it. See
  [Destructive Operations and Student Work](docs/limitations.md#destructive-operations-and-student-work).
- A regenerated PDF or picture no longer makes the pages that link to it read as
  changed on Canvas. Canvas serves them with the new number of the file, and the
  next `sync` pulled each one and rewrote a file nobody had touched, or asked
  about a conflict where you had edited it.
- A new file no longer replaces another file of the course that somebody moved
  into its folder in the Files area. The sync went by the folder it had put that
  file in, so the new `diagram.png` went over it and the page that showed it got
  the new picture. It now asks Canvas where each file of that name is, only
  before the upload of a new file, and moves the one in the way to the folder of
  its module. That is one request for each of those files, or one for all of
  them where that is fewer.
- A callout icon that goes up no longer replaces a file of the course that is in
  its place on Canvas. That is the `info.svg` of a module folder `course-icons`
  that an earlier version pushed and no prune took off Canvas since: the icon of
  a note went over it, and the file item of that module showed the icon. The
  file gets out of the way first, as before any other upload, under a name with
  its id, and its item keeps it.
- A file of `course/_files/` no longer replaces the file of a module called
  `shared` that you deleted here and did not prune from Canvas. Both go to the
  folder `shared` there, so the new `logo.png` went over the module's, and the
  item it still has on Canvas showed the new picture. The module's file now gets
  its number in its name first, `logo-7000.png`.
- New contents for a file that a sync moved to its own folder in the Files area
  go over that file, also where Canvas gave it another name there because yours
  was taken. A `diagram.png` that Canvas had made `diagram-1.png` used to go up
  as `diagram.png`, which replaced the file somebody else had put there and left
  the old picture behind; and a prune never deleted it, because it had "another
  name on Canvas". `.canvas-sync.json` keeps the name Canvas gave it, as
  `canvas_name`.
- A prune keeps a file that a page names by its address on Canvas in other
  spellings than the plain one: percent-encoded in the address of a viewer
  (`…/embed?src=https%3A%2F%2F…`), with character references, escaped for JSON,
  or run together with the next address without a space.
- **A save in Canvas's editor no longer reads as a change of an embedded player
  or frame.** The editor puts the attributes of an `<iframe>`, a `<video>` or an
  `<audio>` in another order and spells `controls` and `allowfullscreen` in
  another way, and `status` named the page as changed on Canvas although nobody
  had changed it. A pull now writes the attributes of every tag it keeps as HTML
  in one order and one spelling, so only what a save added counts: the `height`
  the editor gives a `<video>` without one. A page pulled before stays as it is
  until it is pulled for another reason, and its tags take the new order then.
- **An image or a handout moved in the editor or with `git mv` is no longer
  uploaded again.** A sync knows it by its name and its contents and goes on
  with the file it has on Canvas, with its lock and without a push of the page.
  One that got another name goes up as before, and so do two files with the same
  contents.
- **A page moved by hand to a folder that has an image of the same name shows
  that image on Canvas.** When both images had the same contents, nothing read
  as changed, so the page kept showing the one in the folder it came from, and
  with that whatever that one became later. The sync pushes the page now.
- **Such a page is also pushed when another run came first.** A `pull`, a run
  with `-m` for the module the page left, or a push that failed recorded the
  move, and with it went the only sign that the page still showed the image of
  the folder it came from. The row of the page now keeps a mark, `relink`, until
  the page is pushed or pulled.
- **The `srcset` of an `<img>` goes along with its `src`.** Each address in it
  is now read like that of the image: a push uploads the file and writes its
  address on Canvas, a pull downloads it and writes the path here, the website
  bundles it, a rename follows it, and `validate` and `check-links` report one
  that is not there. A push used to send the path as written, and a pull left a
  `srcset` with a full web address out of the page. Canvas itself drops the
  attribute from an `<img>`, so students there see the image in its `src` alone,
  and in a course that uses Canvas `validate` now warns about such a page, with
  the line and the `<picture>` to write instead. So a page that is on Canvas
  already is not pushed for its `srcset`: it would be the same there afterwards.
  A file that the `srcset` alone names goes up when you change that page, with
  the page, and a prune keeps the file in the meantime. See
  [Push and Pull Are Not a Merge](docs/limitations.md#push-and-pull-are-not-a-merge).
- **A `<source srcset>` in a `<picture>` reaches Canvas.** A push sent
  `<source srcset="_files/wide.png 2x">` as written, and Canvas drops a relative
  address there, so students got the `<img>` alone. Each file in it is now
  uploaded and written as its address on Canvas, which Canvas keeps, with the
  descriptor behind it. A prune holds such a file, a rename follows it,
  `movetomodule-item` takes it along, and a pull writes the path here again in a
  table it keeps as HTML. A page that is on Canvas already is not pushed for it:
  it gets the address when it next changes, and a file that only a `<source>`
  names goes up then. Until that push Canvas has the `<source>` without its
  `srcset`, and so has the page here once a pull writes it from Canvas. A pull
  still asks before it takes a `<picture>` out of a page, since markdown has
  none.
- **A pull no longer copies the `ping` of a link in HTML it keeps.** It has the
  browser report each click to another address, and whoever edits the page on
  Canvas could set it. The `style` of such HTML stays, and a `ping` you write in
  a page yourself is pushed as it is.
- A push no longer prints "Referenced file not found: ./" for a link to the home
  page, `[home](../)`, or for one to a folder of the course. The link was no
  missing file: it works on the website, and Canvas has no page for it. The push
  says that now, in one line for each page, also for `[home](../index.md)`,
  where it was silent, and `npx coursewright validate` warns in the same words,
  for `../` as well. The line about a link to an `.mdx` page has these words
  too. What goes to Canvas is the same: the link as it is written.
- A push that cannot find a file whose address on the page has a backslash says
  what `validate` and the website build say: a backslash is part of a name in an
  address, on every system, so write `/` between folders. On Windows it named
  the file with `%5C`, which is not what the page has. For an image whose
  address is a folder it says that an image needs a file, and calls the course
  folder `course/` and not `./`.
- `npx coursewright setup`, `init`, `reset-canvas` and `reset-sync-state` show a
  line break and any other control character in the title of the course or in a
  name on Canvas as its escape, `\u000a`, as the other commands do. So do the
  messages about a theme and an export style that cannot be found. At the
  question of `reset-canvas` you may type the name of the course as it is shown.
- A title that is made from the name of a file or a folder goes to Canvas with
  each accented letter in one character: that of a text header, of a module
  without a `label`, of a page without a `title` and of a file without a
  wrapper. The Finder writes `é` as two characters and git as one, so two clones
  of one course sent Canvas the title in turn, each time as an update. A title
  that is on Canvas in the other form gets one update at the next push, and then
  none. A `title` or a `label` you wrote is sent as you wrote it.
- The warning of `npx coursewright validate` about a module or a subsection that
  is unpublished for want of a `_category_.json` says so, with the command that
  writes one. It named a key in that file, as if the file were there.
- A pull no longer writes `canvas_type: page` into the frontmatter of a page
  that did not have it, nor into a page it makes. A page is what a file without
  the key is. A page that has the key keeps it, and every other type is written
  as before.
- An export that is stopped by Ctrl+C at the moment it starts pandoc cleans up
  after itself, as one that is stopped later does. It left its working files
  among the temporary files of the system, the text of the pages among them.
- The writing style guide of the starter, and the four baselines in
  `templates/`, say what a level-1 heading at the top of a page does: Canvas and
  an export show two headings, and the website shows that line in place of the
  title. They said the title showed twice everywhere. Your own
  `context/writing-style.md` stays as it is.
- A pull, and a sync that takes a change from Canvas, leave a file without a
  wrapper the file it is. One whose item got another title in Canvas, whose file
  was replaced there, or that a pull adopted after the sync state lost its row,
  was written over with the frontmatter of a wrapper, its contents put in a
  `_files/` folder beside it, and the next push or sync sent that frontmatter to
  Canvas as the file students download. That goes back to 1.0.0. Now the bytes
  Canvas has go into the file itself, under the same guard for uncommitted work,
  and the same bytes leave it untouched. A title given in Canvas stays there,
  since such a file takes its title from its name, and the run says so. A file
  that is no text, an image or an archive, was spared and refused on every run
  as "changed-since-read"; it is pulled and adopted like any other now. If a
  file of yours holds such a block, which starts with `---` and has a `file_ref`
  line that names its copy in `_files/`, put that copy back over the file,
  delete the copy and push.
- A `pull` or `sync` settles two file items on one binary in one run. When the
  Canvas file both are on got other bytes, the run wrote the binary for the
  first, took that write for a change of yours when it came to the second, left
  that one as `changed-since-read` and exited 1. The file is also downloaded
  once now, where every item on it had it downloaded again.
- Two file items on one file that you publish together take one request to
  Canvas. Canvas publishes the second with the first, and the request for it
  changed nothing.
- A command that renames or moves an item or a module takes the note of an
  upload without an answer along. When the connection drops while a file goes up
  for an unpublished item, the next run looks for that file on Canvas and locks
  it. A rename in between left the note under the old path, so `status` and the
  run after it named a file that is not there.
- That note is no longer lost when Canvas refuses the lock and the same run
  sends the file again from its new place. The run said that the first file was
  open and that the next one would try again, and the next one knew of nothing:
  the file stayed open. The note of the first upload is kept beside that of the
  second now, and the next `push` or `sync` locks the file.
- `status` and a dry run say that students can open a file whose upload got no
  answer, and to lock it in the Files area until the next `push` or `sync` does.
  They named the file and what a run would do, but not that it may be open now,
  which only the run that was cut off had said. They look for the file in Canvas
  as the run does, name it with its id there, and say nothing of an upload that
  never arrived or of a file that somebody locked since.
- They say the same of a file that Canvas refused to lock after an upload: that
  students can open it now, unless somebody locked it since, and to lock it in
  the Files area until a run does. They said only that the run would lock it.
- A name with a line break, another control character or one that turns the
  direction of text is shown as an escape in every line about the lock of a file
  too, in the errors of a sync and in what `publish` and `unpublish` say of a
  file with two items.
- `npx coursewright preview` and `build`, stopped by a signal that reaches the
  CLI alone at the moment it starts Docusaurus, stop Docusaurus too. In that
  moment the signal ended the CLI and left Docusaurus running, a preview holding
  its port. A signal that comes later was passed on already.
- An export that is stopped by Ctrl+C before it has started pandoc cleans up
  after itself too. By then it has written the text of the pages to a working
  file among the temporary files of the system and made the folder pandoc runs
  in, and both stayed behind. It now ends as a failed export, a moment later,
  with "pandoc was stopped by SIGINT".
- A push writes a page that links to the home page, `[home](../index.md)`, once.
  It sent the page a second time at the end of the run, with the same text, as
  it does for a link to a page it still has to make: one request too many for
  each push of such a page, since 1.0.0.
- A push says of a link to a page behind a symbolic link what
  `npx coursewright validate` says of it: that it is left as written and leads
  nowhere on Canvas. It said nothing, and wrote the page twice as well.
- `npx coursewright setup` takes the picture of the landing page away with it
  when it replaces that page, and `npx coursewright validate` no longer warns in
  such a course about `course/_files/buymeacoffee.svg`. It stays where another
  page shows it or where you changed it.
- A command that a message or the report of a sync tells you to run has the path
  in it in quotes where your terminal needs them, as in
  `npx coursewright publish '01-intro/02-b c'`. A folder with a space in its
  name was read as two, and not found. On Windows such a command runs in cmd and
  in PowerShell, with a `%` in the name too. One with a `$` or a backtick in it
  is written for PowerShell, and so is one with `%NAME%` in it that starts with
  a sign or an accented letter. A path that starts with a hyphen has `./` in
  front, as it was read as an option.
- `[home](/)` on a page of a module gets a line in a push and a warning in
  `npx coursewright validate`. On Canvas it opens the front page of Canvas, and
  neither said so. A PDF or Word export keeps the words and leaves the link out,
  as it does for one to a folder. A link written as `<a href>` to the home page,
  a folder or an `.mdx` page is left out of an export in the same way.
- A PDF or Word export keeps the words of a link to a file outside `course/`,
  `[key](../../sources/key.pdf)`, or to one behind a symbolic link that leads
  there, and leaves the link out. The document had the path in it, and nobody
  who reads it has the file. `npx coursewright validate` reports such a link as
  an error, as before.
- The markdown export takes the tags off a link written as `<a href>` to
  anything in the course, a page, a file, a folder or a place on the page, and
  to a path on your computer, and keeps what is between them, as it does for a
  link in markdown. It left the tag in the file, and with it the name of a page
  that is not published.
- A PDF or Word export keeps the words of a link to a folder of the course,
  `[home](../)` or `[extra](../extra/)`, and leaves the link out, as it does for
  a link to the home page or to an `.mdx` page. The link stayed in the document,
  where it led nowhere. The warning of `npx coursewright validate` and the line
  of a push about such a link say so. A link with an address longer than the
  name of a file can be is no folder, and stays as it is written.
- An export moves every heading of a page down with its title, also one written
  as a line of text with `=====` or `-----` under it, and one in a quote or a
  list item. Only a `#` at the start of a line was moved, so in a whole-course
  export such a heading stood above the title of its own page, and `Important`
  over `=====` took a new page and a line in the table of contents. A heading of
  the first level in a quote, an alert, a list item or a footnote no longer
  stops a PDF export with "pagebreaks are not allowed inside of containers": a
  PDF and a Word export print it at the second level.
- `npx coursewright validate` warns about a page that opens with a level-1
  heading written with a line of `=` under it, as it does about one with `#`.
- `npx coursewright reset-sync-state` names a file that an earlier run was still
  to open, before its question, as it names one that a run could not lock again.
  The sync state alone says that the next run is to open it, which the entry
  below is about: after a reset the file stays closed, and no run says so. It
  also names the old file of a file item that went to another one, while no run
  has deleted it: without the sync state no run lists that file and no prune
  deletes it.
- A file no longer stays locked without a word after a run that was cut off just
  before it opened the file. When an unpublished file item goes to another file,
  or is pruned, and a page students can see shows the file it had closed, the
  run opens that file at its end. A run that stopped before that left it locked
  with no item on it, and no later run or `status` said so. The sync state now
  keeps the file under `pending_unlocks` from before the item is taken off, and
  the next `push` or `sync`, for any module, opens it and says so under
  "Unlocked on Canvas"; a dry run and `status` announce it. When somebody
  touched the file in Canvas since, it stays closed and the report names it. The
  same goes for a file that Canvas would not open: the next run tries again,
  where no later one did. It costs one request a run for each such file, while
  the mark is there.
- A new file item that says `published: true` no longer opens a file that
  somebody else locked. When a file by that name was in that folder on Canvas
  already, uploaded by hand and locked, the push sent the contents of the course
  over it and then published the item, which opened the file to students. The
  file stays locked now, as it does for an item whose `file_ref` changes, and
  the report names it under "Locked on Canvas, and left locked", with the word
  that the contents here went over it. The item is unpublished on Canvas, the
  next `sync` writes that here, and publishing it after that opens the file. A
  file that the course sent itself, for a page or for another item, opens for a
  new item as before. A `push` or a `sync` that makes a published file item for
  a new file reads the list of the course's files for this, once, one request
  for every hundred files, and so do a dry run and `status` before it. See
  [Troubleshooting](docs/troubleshooting.md#locked-on-canvas-in-the-report).
- A dry run and `status` name more files whose lock the run after them would say
  something about, and the run prints what they announced. A `push` that brought
  a published file item to a locked file said nothing of it when another,
  unpublished item for the same binary was on a file that somebody had renamed
  in Canvas; its dry run did name the file. And a preview said nothing of a file
  whose new contents stay locked for students, whether an unpublished file item
  here closes it or somebody locked it in Canvas, nothing of one that somebody
  opened under an unpublished file item, and nothing of one that only an
  unpublished page shows. They do now, under "Would be locked on Canvas for an
  unpublished file item", "Locked on Canvas, and would be left locked" and "Open
  on Canvas, and would be left open". A preview asks Canvas for a file that a
  published page sends, as the run does: one request for each changed file, and
  the list of the course's files once when one is new.
- A run with `-m` keeps a file closed for a file item in a module outside the
  run that is still to be made and does not say `published: true`. It opened the
  file for the items it had, and the next run without `-m` closed it again and
  wrote `published: false` into them.
- `sync -m` writes no `published: false` into a file item that shares its file
  with one in another module. A file on Canvas is open or closed for every file
  item on it, so with one outside the run the file stays closed, the items stay
  as they are and the report has one line for the file. Three items on one file
  that you publish together could be unpublished again by a run for one module;
  now the next run without `-m` opens the file.
- A file that somebody replaced in Canvas, and that a page shows and a file item
  is on, no longer goes back up after a `pull`. The next `sync` or `push` sent
  the very bytes the pull had taken down, and Canvas opened a locked file for
  the moment until the run had locked it again. Now only the page is sent, which
  names the new file.
- A dry run and `status` name a file that a removal leaves locked. Where
  somebody had locked the file in Canvas before a file item here was on it, a
  run that takes that item off leaves the lock and says so under "Locked on
  Canvas, and left locked", and its preview said only "1 item deleted".
- New contents for a file that a page shows, that an unpublished file item is
  for and that somebody renamed in Canvas go up once. A push sent them for the
  item, locked them, and sent them again for the page, for which Canvas opened
  the file and left it open.
- A prune names an embedded file that somebody renamed or replaced in Canvas
  once. It leaves such a file, as before, and now forgets it, where every later
  prune and every `status` listed it again with nothing left to do. The heading
  is "Orphaned on Canvas (left there, as somebody renamed, replaced or locked
  it)".
- A prune lists and deletes an embedded file whose file item is gone both here
  and in Canvas in one run. The first prune dropped the row of the item and did
  not name the file, which only the next one listed.
- A push puts the icon of a callout back where another file took its place in
  Canvas. Up to 2.0.0-beta.1 a file of a module folder `course-icons`, an
  `info.svg` for one, could go over an icon, and every note then showed that
  file until you changed the theme. The push already asked Canvas for each icon
  before it sent a page, and now sees that the answer is another file. An icon
  that you replaced in the Files area on purpose is overwritten by this too:
  change the colours of the callouts through the `theme` setting instead. As
  with a new theme, a page shows the icon again once it is pushed.
- A push warns when the icon of a callout is locked in Canvas. Students then see
  no icon in the callouts of that type, and nothing said so. Somebody locked it
  in the Files area, and no run opens a file that somebody else locked, so the
  warning names the icon and where to publish it: the folder `course-icons`. The
  answer that the push already has of each icon says it, so no request is added.
- Two errors of an upload to Canvas, one that runs out of time and one that is
  confirmed at another address, show a line break or an escape sequence in the
  name of the file as text. And with `--verbose`, a run names a file it could
  not ask Canvas about at its end, which no run printed.
- A new file whose upload got no answer, and whose module you renamed before the
  next push, no longer goes up a second time beside the first, which stayed in
  **Files** as a locked file that nothing here knew of. The next `push` or
  `sync` locks the first file as before, compares it with what was sent, and
  puts the item on it. When you renamed the file itself or deleted its item, the
  first file is listed as orphaned on Canvas from then on and `--prune-canvas`
  deletes it. The comparison takes one download, in the run that finds such a
  file.
- Before a new file goes up under a name that other modules use as well
  (`diagram.png`), a push reads the list of the folder it goes to only where
  that costs fewer requests than asking Canvas for each file of that name. The
  list takes one request for every hundred files, so in a folder of thousands it
  cost more than it saved.
- A page, an assignment or a discussion that somebody deleted in Canvas while a
  run was under way, and that the run made again, is in its module once more, in
  the place it had, with the publish state the file here says. The run made the
  object and left it out of every module, later runs listed the file under
  "Orphaned locally", and `--prune-local` then deleted it here. The same goes
  for one whose module item Canvas still lists: that item is replaced by one on
  the new object.
- A page that links to a page of the same push no longer keeps a link that leads
  nowhere on Canvas when that push was cut off, or when Canvas refused the other
  page. A push writes such a page twice, the second time with the address of the
  other one. When the second write never came, no later run sent the page again.
  The next `push` or `sync` does now; a page an earlier release left that way
  goes up when you edit it.
- A page keeps no dead link on Canvas to a page that was made after it. A
  `push -m` of one module sent a page with a link to a new page in another
  module as it is written here, and the push that made the other page later left
  the first one alone, with `status` saying there was nothing to do. So did a
  push that found a page gone on Canvas and made it again under another address:
  the pages that link to it kept the old one. The run that gives the item its
  address now names the pages that link to it and were no part of the run, and
  the next `push` or `sync` sends them.
- `--prune-local` deletes modules that are gone from Canvas and use each other's
  files in one run. Two that each used a file of the other were left at every
  run, and where one used a file of the other it took two runs, the first of
  which exited 1 and named a page that it had just deleted as what held the
  folder. A page or a wrapper that stays holds a folder back as before, and the
  report names that one.
- A `push` or a `sync` that finishes the work of a run that could not lock a
  file after its upload, or that was cut off there, no longer sends the same
  bytes again. Canvas opens a file for those, so it locked the file, opened it
  with the upload and locked it once more: students could open a file that you
  or a colleague had locked for most of a second. The row of the file item now
  has `next_file` and `next_sha256` from the answer to the upload on, and the
  next run reads there that nothing is left to send.
- A page goes on to its new file when a run ends just before that file is
  locked. Where the new contents of a file went up beside the old one, as they
  do when somebody renamed that in Canvas, and Canvas refused the lock or the
  run was cut off there, the page kept showing the old file: no later run sent
  it again.
- A `push` or a `sync` no longer opens a locked file on Canvas for a moment by
  sending it the bytes it has already. Canvas unlocks a file for those, and the
  run locked it again in the next request: a file that you or a colleague had
  locked was open to students for most of a second, after an edit of its file
  item for instance, or for a page that came to link a file uploaded by hand.
  The run now downloads a locked file of the same size first and sends nothing
  when it is the same one. That goes for a new file item with `published: false`
  over a file somebody uploaded and locked by hand as well: a `push` or a `sync`
  that makes a file item for a new file now reads the list of the course's files
  first, once, one request for every hundred files, whatever the item says about
  `published`. So does one that takes an unpublished file item to a file it has
  not sent before, and so do a dry run and `status`, which name the file that is
  there. When Canvas will not give the list, such an item is not sent, and the
  run says why.
- A prune says so when the file of a file item it is about to delete is locked
  in Canvas. The file goes with its item, also when a colleague locked it, and
  nothing said so. `status`, a dry run of the prune and the list above its
  question now have "its file is locked in Canvas" beside such an item, and ask
  Canvas nothing for it. Not where the item itself closed the file with
  `published: false`.
- A prune says which embedded files it is about to delete are locked in Canvas.
  A file that a colleague had locked and that nothing in the course used any
  more was deleted with the others, and nothing said so. The list above the
  question, a dry run of the prune and `status` now have "it is locked in
  Canvas" beside it, at a request a file at most. A prune that you confirm still
  deletes it.
- "Locked on Canvas for an unpublished file item" names the file items that say
  `published: false` as what closes a file. Where several file items are on one
  file it could name one that says `published: true`, and publishing that one
  opened nothing. It names all of them when more than one says so, because the
  file opens once each is published.
- A `pull` writes `published: false` into a file item whose file another file
  item here closes, as a `sync` does. After a push it said "Canvas: 1 item
  published" under "Left alone" for such an item, on every run, although no push
  would have published it.
- A new file under the title of a page, an assignment or a discussion that was
  deleted in Canvas, and whose own file is gone, is created by a `push`. It was
  held as a possible rename of the old file, a question that only a `sync` in a
  terminal asks, so a course that is only pushed never got the page. A question
  about an item that Canvas still has is unchanged.
- A page that a sync sends in the run that also renumbers files here, because
  their order changed in Canvas, is not sent a second time by the next sync. The
  run corrects the links to those files in the page after it sent it, and the
  sync state kept the page as it was before that.
- A push or a sync says where a file is in Canvas when a file item was pointed
  at a file of the same name in another module. Such a file goes over the one
  the item had, in the folder of the old module, and it was looked for in the
  folder of the new one. A new section of the report, "In another folder on
  Canvas than here", names the folder.
- A push or a sync says so when a file you changed goes up beside the one a page
  showed, because somebody renamed and locked that one in Canvas. It is left as
  it is, and the new file is one students can open: the run said nothing of it.
  A new section of the report, "Open on Canvas beside a file somebody renamed
  and locked there", names both files, under `--quiet` as well. A dry run and
  `status` announce it, under "Would be open on Canvas beside a file somebody
  renamed and locked there". See
  [Troubleshooting](docs/troubleshooting.md#open-on-canvas-beside-a-file-somebody-renamed-and-locked-there-in-the-report).
- A new file under the title of a page, an assignment or a discussion that
  somebody took out of its module in Canvas and kept, and whose own file is
  gone, no longer gets a second page without a word. No module held the old
  page, so it counted as deleted. A run now asks Canvas for it, with one request
  and only in this case, and while it is there a `sync` or a `push` in a
  terminal asks whether the new file takes that page or gets one of its own. A
  dry run, `status`, `pull` and a run without a terminal make nothing and list
  both files under "Still on Canvas, in no module". See
  [Troubleshooting](docs/troubleshooting.md#still-on-canvas-in-no-module-in-the-report).
- A dry run and `status` say of the lock of a file what the run says. They
  worked that out by rules of their own, which missed cases: they announced a
  lock for a file item that the run did not get to, as with `-m`, or for one
  that is gone in Canvas, they announced files that the run left closed as files
  it would open, and they left out files that the run then named as locked. They
  now go through the uploads and the file items as the run does, without writing
  anything. So a preview asks Canvas for each changed file that a page or a file
  item sends, as the run does before it sends one, for hidden pages too, and for
  a file whose upload got no answer it reads the list of the course's files. It
  does not download a locked file to compare its contents, as the run does: a
  line that depends on them ends in "if that file has other contents than here".
  An item that a run refuses, as a page with a file outside `course/`, it names
  as an error the run would meet, and says nothing about the locks of its files.
  "May unlock on Canvas" is no longer in the report.
- The run after one that was cut off while it sent a page knows that page as
  sent when it has a `<picture>` in it. Canvas writes a `verifier` into the
  `srcset` of a `<source>` and drops that of an `<img>`, so the page read as
  changed on both sides: a `push` or a `sync` sent it again and reported a
  conflict, and a `pull` skipped it.
- A push or a sync names the file item that closes a file when you unpublish one
  of two items for that file in the same run in which the other comes to it. It
  named the published one, and said that its old file was locked in Canvas since
  the last sync, which it was not.
- A sync or a pull no longer writes the old contents of a file over a committed
  edit of yours when somebody added a module item on that file in Canvas. The
  wrapper it writes for the new item names the binary that is here, and it took
  the file from Canvas for it, though only the binary here had changed: the edit
  was gone, nothing was sent, and the report said "1 item updated, 1 item
  created". An edit that was not committed was spared by the git check. Such a
  binary now stays as it is, the run says so, and it goes to Canvas in the same
  sync or with the next push. Where somebody uploaded another version over that
  file in Canvas as well, both are kept: theirs comes down beside yours with a
  number in its name (`notes-4711.docx`), and no date and no `--conflict`
  decides between the two. See
  [Limitations](docs/limitations.md#push-and-pull-are-not-a-merge).
- `npx coursewright validate` says what will not sync in a course that uses
  Canvas alone. A player or a frame written as HTML, a link to a file behind a
  definition (`[l]: _files/LICENCE`) and a footnote show on the website and in
  the exports as far as those can show them, and in a course without Canvas each
  page that had one got a warning about a push all the same. In a course that
  uses Canvas the warning about a player or a frame is gone for one in a comment
  or in an indented block of code, which no output shows as a player. Nor does
  `validate` name a tag that does not exist in a comment that is never closed.
- A PDF or Word export reads a line of a table that has no `|` as a row, as the
  website does. A table of one column whose head is written without one, `Name`
  over `|---|`, was printed as text, and a line of text right under the last row
  of a table, which the website shows as one more row, as a paragraph below the
  table. A table that starts right under a line of text, with no empty line
  between the two, is still text in an export; see
  [Limitations](docs/limitations.md#the-website-and-the-exports-have-less-small-print).
- A line of three backticks inside a comment no longer hides the links below the
  comment. With `<!--`, a line of backticks and `-->`, a page you had put a code
  example aside on, every link and image under the comment counted as code down
  to the end of the page: `validate` and `check-links` did not check them, a
  rename did not follow them, and a push sent the page without the files they
  name, with links that led nowhere on Canvas. A block that opens in a comment
  now ends with it. A block that is closed inside the comment is still code. The
  next push of such a page uploads the files it missed and sends the page once
  more, with their addresses.
- A command that renames, moves or deletes an item or a module reads a backslash
  in a link as part of a name on every system, as the website does. On macOS and
  Linux one file with a backslash in its name, `02-a\b.md`, stopped such a
  command with an error, most often after it had renamed the files and before it
  had followed the links to them. Such a file is now renamed and moved like any
  other, and the links to it follow. A link with a backslash between folders,
  `..\02-setup\01-start.md`, leads nowhere on the website and is left as it is,
  where a rename used to write it with `/`. `npx coursewright validate` reports
  it as a broken link, on Windows too, and now says what to write: `/` between
  the folders. A course written on Windows may hold such links: run `validate`
  and correct the ones it names. A new name never holds a backslash: the
  commands write a hyphen for it, or refuse a name that reads as a path.
- A file that somebody locked in Canvas stays locked when you point an
  unpublished file item at it and publish that item in the same edit. A `push`
  or a `sync` then opened the file to students and put the contents of the
  course in it, and neither the run nor its dry run said a word. It goes now as
  for an item that was published already: the contents go over the file, it
  stays locked, the item is unpublished on Canvas, and the report and its
  preview name the file under "Locked on Canvas, and left locked". To open it,
  publish it in **Files** in the Canvas course; the next `sync` writes
  `published: true` into the item. The same holds for a file that a page of the
  course shows and that somebody locked. An item that stays on its file still
  opens it when you publish it, and so does one that comes to a file which only
  an unpublished file item of the course had closed.
- `status`, a dry run and a run ask Canvas for less before a new file goes up in
  a course with many files. To see whether somebody locked a file of that name
  in its place, they read the list of all the files of the course, one request
  for every hundred, on every `status` for as long as the new file waited. They
  ask the folder the file goes to now. In a course with 3,000 files a `status`
  with one new file makes 7 or 8 requests where it made 36. A course of up to a
  hundred files takes the one request it took, and a run that brings files to
  many modules at once still reads the list of the course, where that is less.
- `status` and a dry run take less time with large files. They read each changed
  file whole two or three times to hash it, and now use the hash they made when
  they read the course. With forty changed files of 5 MB and one of 200 MB, a
  `status` took 8.6 seconds and takes 3.8. A run still reads a file at the
  moment it sends it.
- A run with `-m` no longer leaves a conflict behind in another module. When the
  same file was used in two modules, by a file item in one and a page or a
  second file item in the other, and new contents went up with a `push` or a
  `sync` for one of the two, the next `status` reported a conflict for the file
  item in the other module and exited 1, and the next `sync` settled it as
  "local won". A title that a colleague had given that file item in Canvas in
  the meantime was lost with it. The same came of a `pull` or a `sync` for one
  module that brought down a file somebody had replaced in Canvas. Now the other
  module has nothing left to do, as after a run of the whole course, and a page
  there is no longer sent again for a file it already shows.
- A file item whose `file_ref` has a backslash between folders,
  `_files\plan.pdf`, syncs on macOS and Linux as it does on Windows. A sync
  planned it as `_files/plan.pdf` and then opened a file with the backslash in
  its name, so a push stopped on the item with "no such file or directory" and
  `status` said that it could not read it. A pull that rewrites such a file item
  writes `/`, and what a push says to import for a quiz names its `quiz_ref`
  with `/` too. A file item typed with `/` is not sent again.
- `status`, a dry run and the report of a `sync`, `push` or `pull` name what
  they count. Under "Canvas: 3 items created, 1 item updated" stands each page,
  file and module by its path, with what happens to it where the count holds
  more than one kind of change
  (`01-start/05-glossary.md: moved from 02-basics`). A module that goes whole
  has its items under it, in the list above the question of a prune as well. A
  count is followed by its first twenty names, and `--verbose` before the
  command lists them all; `--verbose` used to add only where a file that comes
  down lands. The counts read as they did, and `--quiet` prints no more than
  before. If a script of yours reads this output, it now finds these lines,
  which start with four spaces and a dash, under each count. See
  [Canvas Sync](docs/user-guide.md#canvas-sync).
- A run that moves a file to another folder on Canvas says so, and so do its dry
  run and `status`. That happens when you moved a file here and a new one with
  its name is in the old place: the old one goes to the folder it has here, so
  that the new one does not replace it. The report showed the page that was
  created and nothing about the file. Under `-m` the line also says when the
  file is of a module that the run leaves out. See
  ["Moved to Another Folder on Canvas" in the Report](docs/troubleshooting.md#moved-to-another-folder-on-canvas-in-the-report).
- A dry run of a prune holds back what the run holds back. `--prune-local`
  leaves a subfolder that holds a file no sync reads, such as a
  `_draft-notes.md`; its dry run announced the delete, and now names the files,
  as the run does. Every folder, file and item that a prune leaves says why on
  its own line, one in a module that stays included; a folder left for files
  that other pages use has all of those files named, where the report had "and 1
  more such file"; and a report without the flag no longer promises that
  `--prune-local` deletes a subfolder it would leave.
- The heading over what a command holds back says what is true of that command.
  "Left alone (this command does not write to that side)" is now "Left alone in
  course/ (this command writes to Canvas only)" under a `push`, "Left alone on
  Canvas (this command writes to course/ only)" under a `pull`, and "A sync
  would apply" under `status`, which writes to neither side.
- A `pull` or a `sync` counts a file as updated here only when it wrote one. A
  file renamed in the Files area of Canvas, or another title there for a file
  without a wrapper, has no place in a file here: the report said "Locally: 1
  item updated" and nothing here had changed. It now names the file under "Sync
  state", since the run does record what Canvas has, and a `push` no longer
  lists it.
- "Orphaned on Canvas" no longer calls a file gone here that is still in
  `_files/`. Each line now says what is true of what it names: gone here, still
  here and no longer in a page, or left on Canvas by an earlier run that was to
  delete it and could not. The heading is "Orphaned on Canvas (nothing in
  course/ uses it any more)", and the list above the question of a prune says of
  each embedded file whether it stays here.
- A prune counts as deleted only what it deleted. A file that was gone from
  Canvas already is a dropped row of the sync state, "gone from Canvas already".
  A module that is deleted whole names what was in it: a page, an assignment, a
  discussion, a quiz or a file is "out of the module, and still in the course",
  and no later run names it. The sentence that Canvas has no undo no longer
  stands under files that would be deleted here, nor under a `pull`. Where a
  command has no flag for the side, the report names the one that has it,
  `npx coursewright sync --prune-canvas` or `--prune-local`.
- The first run after an update from 2.0.0-beta.1 or older says what it does
  once, under "Once after an update of Coursewright": that it reads every page
  on Canvas, and which items count as changed there because they were saved in
  Canvas before the update, also when no word in them changed. `status` and a
  dry run say it beforehand.
  [The First Sync after an Update](docs/updating-your-project.md#the-first-sync-after-an-update)
  explains both.
- The lines of a report about a locked file say whose lock it is. A file that an
  unpublished file item had locked, and that the run took off it, names that
  item ("01-start/02-word.md had it locked"), also where new contents went over
  the file: that line said that somebody may have locked it in Canvas on
  purpose. A file that a run opens by publishing a file item is named, with the
  item, under "Opened on Canvas for a published file item here", which no line
  said. "Unlinked …: the file stays in Canvas" adds that the file is still
  locked there, or open now. The heading "Locked on Canvas before this run, and
  left locked" is "Locked on Canvas, and left locked", since some of those locks
  are of the course itself. A dry run and `status` say the same beforehand.
- A line about a conflict, a run that was cut off or a file that was skipped
  says what is left behind. "Conflicts resolved" ends in what became of the
  version that lost: a change in Canvas that was overwritten, the name a module
  has now, or the file on Canvas that a file item went away from, deleted or
  left there. A dry run and `status` name a file that somebody renamed in Canvas
  and that the run would leave. A request that got no answer may have landed all
  the same: the line says so, and what the next run does with it. A file item
  whose old module item could not be removed no longer speaks of a renamed
  binary, and the next run counts that as "1 old module item removed". "Add
  `published: false` by hand" names the file and the key. See
  [Troubleshooting](docs/troubleshooting.md#may-have-made-the-page-all-the-same).
- A question that a run could not ask is printed under `--quiet` as well:
  whether a file was renamed, and whether a new file takes a page that is on
  Canvas in no module. Such a run exits 0 and touches neither file, so a
  scripted run held the question for ever without a word. The exit code stays 0.
  See
  [Running without a Terminal](docs/user-guide.md#running-without-a-terminal).
- `push` asks in a terminal about a file that was renamed and edited while its
  page, assignment, discussion or file item waited for its place in a module,
  because an earlier run had made it and could not put it there. Only `sync`
  asked, so a course that is only pushed held both files at every run. The
  question is the one about a page in no module: `use` it for the new file, make
  a `new` one, or `skip`. `sync` puts it in the same words, where it asked "Is
  that the same item, renamed?" before, and a run that cannot ask lists it under
  "Still on Canvas, in no module".
- The report says that the old module of a renamed folder is empty and where its
  items went. It gave the number of items the module had before the run. The
  module stays on Canvas until a `--prune-canvas`, as before, and the line under
  it names that flag.
- `movetomodule-item` says what the next push does with a file item whose
  `file_ref` it had to spell anew. It said that the push sends the file again,
  and the push often sends none: not where a page or another file item uses the
  same binary, and not for an unpublished item. The line says that the item
  keeps the file it has on Canvas, that the push moves the item, and that it may
  send the file once more, which changes nothing there while the contents are
  the same.
- `status` and a dry run no longer count an item that the run refuses: a page,
  an assignment or a discussion that shows a file outside `course/`, or a file
  item whose binary is not there or cannot be read. They said "1 item updated"
  for it, and the run then did nothing for the item and exited 1. They name it
  below the report now, as an error that the run would meet, with the run's own
  reason. The reason for a file outside `course/` no longer repeats the path of
  the item.
- `reset-sync-state` also names what the sync state knows of a single item and
  the next push could not find out from Canvas, before it asks: an item that a
  run was cut off with, so that it can be in its module twice; a page, an
  assignment or a discussion that a run made and could not put in its module; an
  unpublished file item on a file that was locked before the item came to it;
  and a file that Canvas has under another name. After the reset the first two
  end up on Canvas twice, the third is opened by the run that takes the item
  away, and the fourth goes over a file of somebody else.
  [Advanced Commands](docs/advanced-commands.md#reset-sync-state) says which
  marks it does not name, and why.
- A `push` or a `sync` no longer opens a file somebody locked in Canvas when a
  page comes to show a binary with the name of that file in one of two
  situations: a file item goes to the same binary in that run, or somebody gave
  the page's own file another name in Canvas. The file was opened to students
  without a word where it had the contents of here, and a preview said nothing
  of it either way. It stays locked now, the report names it, and `status` and a
  dry run say so beforehand. Such a run asks Canvas for the files of that folder
  before it sends the binary.
- A run that gives a file another name on Canvas, in the folder it is in, no
  longer says that it went from a folder to the same folder. It is under "Given
  another name on Canvas" with both names, and under "Would be given another
  name on Canvas" in a dry run and in `status`. That happens when two file items
  trade their files in one run.
- A dry run and `status` name the right files when a run is to give a file
  another name on Canvas because its own is taken there, as when two file items
  trade their files. They left out that name and could announce that a file
  would be left locked, or opened, where the run then said something else about
  it. That holds as well when the file that has the name is one a page shows.
- When two file items trade their files in one run while a page shows one of
  them, the file of that page keeps its name on Canvas. It got the name of the
  other file, so a student who downloaded it from the page saved `plan.docx` as
  `own-1.docx`, and the item that came to it was put on a second file.
- A file item in a module outside a run with `-m` is in no conflict either when
  you pointed it at another file here and the run replaces the file it was on.
  The next run said "Conflicts resolved" of it, and could lock its new file.
- A dry run says of a module whose order differs that it "would take the local
  order" or "would take the Canvas order", where it said "took".
- A `pull` or a `sync` that writes the text of Canvas over a page, an assignment
  or a discussion here says how many comments (`<!-- … -->`) went with the old
  text, under "Comments not brought back (Canvas keeps none)", also under
  `--quiet`. Canvas stores no comment, so none can come back, and the report
  said only that the page was updated. `status` and a dry run name them before
  the pull. A comment that is an example in code does not count.
- A file item that comes to the file of a page goes onto that file, also when an
  earlier run sent its new contents and was cut off before Canvas answered. It
  got a second copy of the file, in the folder of the module it came from. When
  the author published the item later, that copy opened, and the link on the
  page stayed closed.
- A `pull` or a `sync` that brings down another title for a page, an assignment
  or a discussion, or another setting such as the points of an assignment,
  leaves the text of the file as you wrote it when the text on Canvas is the
  same: only the frontmatter changes. It wrote the whole file from Canvas, which
  stores no comment, so every `<!-- … -->` in the text was gone for a change
  that touched no word, and your own line breaks with it. Where the text changed
  on Canvas as well it comes down as before, and the report names the comments
  that went.
- A published file item that comes to a file opens it when the run also takes
  off the unpublished file item that had it locked, with new contents for the
  file as well. A `push --prune-canvas` that did all three in one go (the
  unpublished item deleted here, the published one pointed at its file, the
  binary edited) left the file locked and the item unpublished on Canvas, a
  `sync` then wrote `published: false` over the `published: true` here, and the
  report named the file under "Locked on Canvas, and left locked". With the
  contents the file had, the same run opened it. Both open it now, under "Opened
  on Canvas for a published file item here", and a dry run and `status` say so
  beforehand without a condition. So it is for a file whose unpublished item
  somebody deleted in Canvas.
- A module, a link, a text header or the place of a page in a module that Canvas
  made while the answer got lost is taken up by the next run as the one it is,
  whichever command that is. The sync state keeps that the create was sent
  (`unanswered_creates`, which a run writes and removes by itself). Until now
  only a `push` found such an item. A `sync` made a second one on Canvas and
  brought the first down as a new file, and for a module or an item that a run
  did find, a `sync` or a `pull` wrote `published: false` over the
  `published: true` here, because Canvas makes everything unpublished and no
  publish state was recorded. A page whose place in its module got no answer
  ended up behind the items made after it, and the next `sync` renumbered the
  files here after that order. Now the file stands: a `push` or a `sync`
  publishes what says `published: true` and puts the item where it is here, and
  a `pull` leaves both to them and says so. A first `push` after a module's
  create got no answer no longer asks whether to continue into a course that
  "this project has never pushed to". See
  [Troubleshooting](docs/troubleshooting.md#may-have-made-the-page-all-the-same).

- **A page, an assignment or a discussion that Canvas made while the answer got
  lost is taken up by the next `push` or `sync`.** Until now that run made a
  second one, and the first stayed in the course in no module, where no report
  named it. The sync state now keeps what Canvas had under that title before the
  request, so the run knows the one that came since: it writes the file here
  over it, puts it in its module and lists it under "Adopted" with its address.
  A page of a colleague with the same title is never taken. Where there is more
  than one that it may be, the run makes another as before, and "Made after an
  earlier run got no answer" has the address of each, to delete what nobody
  wants. A dry run and `status` say beforehand which of the two it will be, and
  their heading over an adoption is "Would be adopted" now. It costs one request
  for the list of a type, in the run that makes the first of that type and in
  the one after a lost answer, where the run had not read that list already. The
  line of such a failure reads "could not make the page 01-start/02-loops.md" in
  place of "create-canvas-item failed for". `reset-sync-state` names what it
  would forget of this. See
  [Troubleshooting](docs/troubleshooting.md#may-have-made-the-page-all-the-same).

- **A file that a run could not open is opened by the next one, as its line
  says, and the line says what Canvas refused.** Two sentences under "Skipped"
  were untrue for a file whose unpublished file item had been deleted in Canvas.
  When Canvas refused the request to unlock it, the line ended in "the next
  `push` or `sync` tries again", and the next run named the file under "Locked
  on Canvas, and left locked" and left it: the note that run goes by had no
  date, and one without a date is never opened. It takes the date of the file
  now. And when Canvas refused to give the file at all, the line said "Canvas
  would not unlock it", which nobody had asked of it. It says "Canvas would not
  say whether it is still locked" now, and that no later run opens the file,
  because none can tell whose lock it would find. See
  [Troubleshooting](docs/troubleshooting.md#file-locked-under-skipped).

- **A run no longer says where a file went that it then deletes.** Where two
  file items swap their binaries, the file of the one makes place for the upload
  of the other and is of no use once both items are on their new files, so the
  run deletes it. The report still listed it under "Moved to another folder on
  Canvas" or "Given another name on Canvas", with a name such as `c-1.docx` that
  was nowhere in the course afterwards, and so did the preview.

- **The dry run of a `pull` names the file that the pull would leave locked.** A
  `pull` after somebody deleted an unpublished file item in Canvas drops the row
  of that item, and is then the last run that knows whose lock its file has: it
  says so under "Locked on Canvas, and left locked", and no later run opens the
  file. Its dry run said nothing of it, with or without `--prune-local`. It
  names the file under "Locked on Canvas, and would be left locked" now, and
  says that a `push` or a `sync` in its place would unlock it. That costs the
  dry run the one request for the file that the pull itself makes.
- **The Course Manager reads the frontmatter of a page as the CLI does.** A page
  `npx coursewright build-glossary` wrote, which has its values between quotes,
  kept the quotes in its type, and its row had no menu and no buttons. **Open
  External Link** refused the address of a link item whose `external_url` starts
  with `>-` on its own line, the way a pull used to write a long address. And a
  title showed `\U0001F4D8` for an emoji and `O''Reilly` for an apostrophe where
  the file writes them so. Each reads as it does on Canvas and on the website
  now. A page whose frontmatter the CLI refuses, for a key that is there twice
  or a title with a colon and no quotes (`title: Loops: part 1`), goes by its
  file name in the tree until `npx coursewright validate` has nothing left to
  say of it.
- **The Course Manager extension starts when you open a course.** It used to
  wait until you opened its view or ran one of its commands, and until then the
  palette offered no Canvas command in a course that uses Canvas. It starts in a
  folder with `course.config.yml` at its root, and in a course made from the 1.x
  template. The warning that a project's Coursewright is too old or too new for
  the extension comes at that moment too. In any other folder it stays asleep
  until you ask for it.
- **The Course Manager extension offers to uninstall the one from 1.9.3 or
  before.** Up to then it had another id, so a new install came beside it and
  not in its place: two Course Manager icons, and two sets of commands that act
  on the same course. The extension names the older one and asks, once per
  version. It removes nothing unless you choose **Uninstall**, and **Do Not Ask
  Again** ends the question.
- **The Course Manager shows a course in a workspace you have not trusted.** VS
  Code used to switch the extension off there. Now the tree is shown, and a
  command that would run Coursewright says that the workspace has to be trusted
  first, and how: Coursewright is installed in the project, so running it is
  running the project's code. It says so before it asks for a name, a choice or
  a confirmation. Once you trust the workspace the commands work, without a
  reload.
- **Several files dropped on the Course Manager get one message where none of
  them can be added.** In a project whose Coursewright is not installed yet, in
  a workspace you have not trusted, and with a Node.js that is missing or too
  old, every file of the drop said so in a notification of its own.
- **The Course Manager's terminal commands work in PowerShell on a new
  Windows.** It typed `npx`, which is a script there, and Windows PowerShell
  refuses scripts until you allow them: "running scripts is disabled on this
  system", and no command ran. In a PowerShell or Command Prompt terminal it
  types `npx.cmd` now, which runs under every policy. Stopping one with Ctrl+C,
  the preview for example, asks `Terminate batch job (Y/N)?` first. A folder
  name or a search term with a curly apostrophe (`Lina’s page`) also broke the
  line in PowerShell, and no longer does.
- **The Course Manager says where a newer extension is.** The warning that a
  project's Coursewright is newer than the extension supports sent everybody to
  the `coursewright.vsix` on the site. A stable extension now says to choose
  Update in the Extensions view first, and names that file for when the view
  offers no update, as it does for an extension installed from the file. A
  prerelease, which VS Code does not update, names the file alone. For a
  prerelease of Coursewright each names the file on that prerelease's release.
- **Preview in the Course Manager knows its own site by a title written in any
  form.** Before it opens the browser on a port that is taken, the extension
  checks that the site there is this course's, by the `title` in
  `course.config.yml`. It read that title on one line only: folded onto the next
  line, or with an escape between double quotes (`"\U0001F4D8 Loops"`), it was
  no title to the extension, and any Docusaurus site on the port passed for this
  course's. It reads the title with the reader the tree has for frontmatter now.
  A title that is a number (`2026`) is still checked by the site's generator
  alone.
- **On Windows the Course Manager refuses a search term of the form
  `%PATH:a=b%`.** It is how the Command Prompt writes a variable with one text
  replaced by another, and npm fills it in when it starts Coursewright, whatever
  the terminal: a search for `%OS:W=w%` looked for `windows_NT`. The extension
  cannot keep npm from it, so it says that the value cannot be passed and types
  nothing. `npx coursewright search` typed by hand on Windows still has it.
- **On Windows the Course Manager types no command in a project whose folder has
  an `&`, a `^` or a `;` in its path.** npm starts Coursewright there through a
  launcher of its own that reads its folder without quotes: in a folder named
  `R&D course` every terminal command ended in "'D' is not recognized as an
  internal or external command", and what stands after the `&` ran as a command.
  The extension now says that the folder has to be renamed or moved, and types
  nothing. What it does without a terminal works there as before.
  `npx coursewright` typed by hand in such a folder still fails.
- **The Course Manager types no folder name or search term into a terminal whose
  shell it does not know.** After a window reload it reused a **Coursewright**
  terminal that was still open, and quoted the value for the shell a new
  terminal would have. Where the old one ran another shell, PowerShell in the
  one and the Command Prompt in the other, a part of the value could run as a
  command. A command with a value in its line now opens a new terminal there,
  and the old one is still used for Sync, Validate and the others without one.
  Preview keeps its own terminal: the one value in its line is the port, a
  number, which every shell reads the same.
- **Merge Items in the palette no longer offers the item you picked as the
  source for the target as well.** Choosing it again ended in "Source and target
  must be different files", after the confirmation. Where it is the only item in
  the folder you pick, a message says that there is nothing to merge it with.
- **Merge Items in the palette lists markdown files only.** It also offered a
  PDF or another file of a module, and a subsection as an item of its own, and
  choosing one ended in "Both files must be markdown (.md) files", after the
  confirmation. A subsection is still listed as a folder to look into, and a
  folder without a markdown file to offer says so.
- **Merge with Source on the source's own row says at once that it is the
  source.** The menu offers the entry on that row too, and it asked you to
  confirm a merge of the item into itself before Coursewright refused it. The
  source stays set for the row you meant.
- **Open in Canvas opens a web address only.** The address comes from
  `CANVAS_API_URL` in `.env`, a file that comes with the folder, and whatever
  stood there went to the system's handler, which opens a `file:` address as
  readily as a site. An address that does not start with `http://` or `https://`
  is not opened now, and a message says so, as it does for **Open External
  Link**.

- **A run names the file on Canvas that an upload takes the place of.** Canvas
  keeps one file of each name in a folder. When a colleague had put their own
  `plan.png` in the folder of a module, and a page here came to show a new
  `_files/plan.png`, the upload replaced theirs, and no line of the run or of
  its previews said so. Each now names it with the id it had, under "A file of
  that name was on Canvas already", and a dry run and `status` say it
  beforehand, while there is still time to give that file another name. So does
  a file that was locked and that an unpublished file item here comes to. Where
  a page shows a locked one, or a published file item is on it, the line about
  its lock says that the contents here went over it, and which file it was. What
  is uploaded and what is locked does not change. It takes one request for each
  folder in which such a file may be, and none in a course without one. See
  [Troubleshooting](docs/troubleshooting.md#a-file-of-that-name-was-on-canvas-already-in-the-report).

- A file that somebody locked in Canvas stays locked when two file items trade
  their binaries, and when a file item of another module takes the binary of one
  that is gone here. The item on the locked file left it, the run deleted that
  file, and the binary it held went up for the other item as a new file, which
  Canvas opens: students could open what a colleague had locked, and no line
  said so. That new file is now locked in the request after its upload and named
  under "Locked on Canvas, and left locked with a file item on it", in a dry run
  and `status` as well. The item on it is unpublished on Canvas with that; a
  `push` leaves what it says here and a `sync` writes `published: false`.
  Publish the file in **Files** in the Canvas course when students should have
  it.

- Two file items that trade their binaries leave no third file on Canvas. Each
  of them has the file that the other one comes to, so the run gives the first a
  name with a number there (`plan-1.docx`) until its new file is up, and then
  deletes it. It took the file of the other item for that one, which has come to
  its old name by then, and left it in the Files area: on no item, and named by
  no later run. Where Canvas refuses the delete, the run and the next ones name
  the file by the name it has, and `--prune-canvas` deletes it. A file that an
  earlier release left this way is not known to any run: look for a name with a
  number that no file here has, and delete it in the Files area.

- A dry run and `status` say of three more things what the run says: which names
  files get, and where they are.
  - A file that is new from Canvas and goes beside another file of its name here
    is named, with both paths, under "Would be kept here beside another file of
    that name", and by the run under "Kept here beside another file of that
    name". Neither said so: the report named the file item and not its file. The
    name that such a file then gets on Canvas is in the preview as well, under
    "Would be given another name on Canvas".
  - A file that moves to a folder on Canvas where its name is taken, or that
    comes to a taken name in the folder it is in, has the name that Canvas will
    give it (`map-1.png`) in the preview. Where no list that the run reads says
    what is in that folder, the preview says that it gets a number if so.
  - "Would be in another folder on Canvas than here" names a file that would
    stay in the folder of another module. It does not ask Canvas which folder
    that is, which the run does, and names a file of yours that is in it.

  No command sends a request more for it. See
  [Troubleshooting](docs/troubleshooting.md#kept-here-beside-another-file-of-that-name-in-the-report).

- A pull or a sync that takes the version on Canvas of a file item's file names
  the file here that it wrote over, and says that the last commit has the
  version that was there. The report named the file item alone (`04-notes.md`),
  often with nothing changed in it, and never `_files/notes.docx`, which had
  other contents since. A dry run and `status` say it beforehand, and
  `pull --force` says for which files git has no copy. See
  ["Written over Here with the File on Canvas"](docs/troubleshooting.md#written-over-here-with-the-file-on-canvas-in-the-report).

- A push sends an image behind a reference, `![plan][p]` with
  `[p]: _files/plan.png`, as it sends the same image written inline: the file is
  uploaded, locked or open by the same rules, and sent again when you redraw it.
  Only its path went to Canvas, which showed nothing there, unless the file was
  up already for an inline image. A page that you pushed before stays as it is,
  and no file goes up for it, until you change that page: search your course for
  `]: _files/`, edit each page with such an image and push. A link to a file
  behind a reference is still no link the website or Canvas follows. See
  [Limitations](docs/limitations.md#push-and-pull-are-not-a-merge).

- `npx coursewright validate` no longer warns that an image behind a reference
  "will not sync", now that a push sends it, nor that a definition which nothing
  uses will not: nothing of that one goes to Canvas. The warning stays for a
  link behind a reference that is no error already, which is one to a file
  without an extension (`[licence][l]` with `[l]: _files/LICENCE`), and says to
  write the link inline. Sending the file of such a link as well would take more
  than a push: the website does not follow it either.

- `npx coursewright validate` names a link or an image that leaves `course/` as
  the page has it (`../../outside.pdf`), as a push does since this release. It
  printed the path from `course/` (`../outside.pdf`), which stands nowhere on
  the page.

- `npx coursewright validate` says of a link or an `<img>` whose address is a
  folder of `static/`, `[photos](/img/)` or `<img src="/img/">`, that it is a
  folder and no file. It said that the address "has other capitals than the
  file", which it has not, or that `static/` has no such file.

- A second `push` or `sync` right after the first sends nothing, where it sent
  one page once more. That page had a link to a file that is an item of its
  module (`[plan](03-plan.pdf)`), or a definition of a later page that nothing
  used (`[later]: 04-later.md`), and the first run said that "the next push or
  sync sends it", though the page on Canvas was right. So it was after a `pull`
  of a file that somebody replaced in Canvas, for each page that shows the file.
  And a run in which Canvas would not return a file it had just been sent for a
  page no longer sends it a second time for an unpublished file item, which had
  it open for a moment and had the next `status` report a change that nobody
  made.

- The question of a first `push` to a Canvas course that already holds content,
  and that of `pull --force`, say what they wait for when there is no terminal:
  a `y` on the input, `echo y | npx coursewright push` in a script. No flag
  answers them, which `push --help` and the
  [command reference](docs/cli-reference.md#push) say now as well. A scheduled
  run stood still at "Continue? (y/N)", or stopped with "Cancelled" alone.

- Eight places in a report that said something else than what was so:
  - "Locked on Canvas, and left locked" held two lists. The files with a file
    item on them stand under a heading of their own now, "Locked on Canvas, and
    left locked with a file item on it", and under "Locked on Canvas, and would
    be left locked with a file item on it" in a preview. See
    ["Locked on Canvas" in the Report](docs/troubleshooting.md#locked-on-canvas-in-the-report).
    A script that matches the old heading finds the files without a file item
    under it, and no longer the others.
  - `status` listed an item that changed on both sides under "A sync would
    apply" and again under "Skipped", as a change no sync would make. It stands
    under "Conflicts that would be resolved" now, as in a dry run of the sync,
    and a module in another order on both sides says what a sync would do as
    well.
  - "Orphaned locally" is "(in no module on Canvas now, still here)": a page
    that somebody took out of its module is not gone from Canvas.
  - "Unlinked …: the file stays in Canvas" names the file item that has the file
    open. It said "and is open there now", as if the unlink had opened it.
  - A page that links to an item which got its address on Canvas in the run "has
    still to be sent with it". The line said that the page was not part of the
    run, also in a run of the whole course, and a preview did not say it.
  - A link to a file outside `course/` is named as the page has it
    (`../../outside.pdf`), not as a path under `course/`.
  - A run that lists files nothing uses on Canvas, and that did not ask whether
    somebody locked one there, says so and names `status`, which does ask.
  - `reset-sync-state` no longer says "it can be in the module twice" of a new
    file item that an earlier run never got into the module.

- More lines of a report that said something else than what was so:
  - "Ordering", for a module with an item of a type this version does not
    understand, named the module twice and ended in two full stops ("01-start:
    left as it is: 01-start holds 1 module item(s) of a type …"). It reads
    "01-start: left as it is: it holds 1 module item of a type this version does
    not understand, so its order stays exactly as it is on both sides."
  - "Would unlock on Canvas" advised to lock the file in the Files area, in a
    preview as after the run. Before the run the file is locked already, and
    that lock is the one the run takes off, so the preview says to lock it after
    the run, as
    [Troubleshooting](docs/troubleshooting.md#unlocked-on-canvas-in-the-report)
    does now.
  - "Unlinked …: the file stays in Canvas, still placed in "Start"" was said of
    a file that no module had any more: the other file item on it went to
    another file in the same run, or was unlinked with it. The line is written
    at the end of the run and says "in no module now: this run took it out of
    "Start" as well" then. The file stays in the Files area of the course;
    delete it there when nothing else uses it.

- The report's last three sections without an explanation have one in
  Troubleshooting:
  ["Conflicts resolved"](docs/troubleshooting.md#conflicts-resolved-in-the-report),
  ["Left out of the files here"](docs/troubleshooting.md#left-out-of-the-files-here-in-the-report)
  and
  ["Unrecognised Canvas items"](docs/troubleshooting.md#unrecognised-canvas-items-in-the-report).
- A line that `push`, `pull` or `status` prints during its work starts with its
  own name. "Unlinked …" in a push, and every other such line, started with
  `[sync]`. A script that matches `[sync]` in the output of one of the three has
  to follow.
- A push that warns about an address from the root of the website names one in
  an `<iframe>`, a `<video>`, an `<audio>`, a `<track>` or a `<source>` too,
  with the tag, and says what can be done about it there. It named images and
  links alone.

- **A page with a `<picture>` is skipped with a reason that is true.** When a
  colleague changed a word of such a page on Canvas, `pull` and `sync` said that
  it holds something "which markdown cannot", although the file here held the
  same `<picture>`. The report and the question now say that no pull or sync
  writes it into a file, that the file here has it as well and would lose it,
  and how to keep it: make the change by hand in the file and push it. What a
  pull does has not changed. See
  [The round trip is lossy](docs/limitations.md#push-and-pull-are-not-a-merge).

- A `pull` or a `sync` takes another title or another setting from Canvas for a
  page that holds something no pull writes into a file, a `<picture>` or a
  merged table cell say, without a question. When a colleague corrected the
  title alone, the run asked whether to write the file without the `<picture>`,
  skipped the page where there was no terminal and exited non-zero, and after a
  yes listed the `<picture>` under "Left out of the files here", although the
  text here stayed as it was. A changed word on Canvas still asks.

- **A file is opened by the run after one that was stopped, also right after an
  upload.** When a run took an unpublished file item off a file that a page
  shows and could not open the file, because it was cut off or Canvas refused,
  the next `push` or `sync` opens it, unless the file has another date by then.
  Canvas moves that date by itself in the seconds after an upload, so a file
  that had just been sent was listed under "Locked on Canvas, and left locked"
  as if somebody had locked it, and no later run opened it. A date that moved
  within thirty seconds of the upload no longer counts.

- **A file item that a prune takes away is gone before its file opens.** When
  you published one file item and deleted another for the same file, a `push` or
  `sync` with `--prune-canvas` published the file first. Canvas then showed
  students the other item as well, for the second or two until its delete. The
  delete now goes first, and the file opens after it.

- **A file gets its own name back after a push that stopped in a trade.** When
  two file items trade their files in one run, one of the two goes under a
  number on Canvas until the run is through (`notes-1.docx`). A run that failed
  or was cut off in between left it there, and the next one sent the new
  contents under that name and said nothing: students downloaded `notes-1.docx`
  from then on. The next `push` or `sync` now gives the file its own name first,
  under "Given its own name back on Canvas", with no request more in all than a
  trade that was not stopped. "Left under a number on Canvas" names a file that
  still waits for that, and "Kept under a number on Canvas (another file has its
  name)" one whose name somebody else's file has taken since. A file that a run
  of an earlier version left under a number stays there: that version did not
  record where the number came from, so no report names the file and no run
  renames it. Rename it in **Files** in the Canvas course. See
  ["Left under a Number on Canvas" in the Report](docs/troubleshooting.md#left-under-a-number-on-canvas-in-the-report).

- **What a colleague had closed stays closed when two file items trade their
  files, whichever of the two was locked.** Where the locked file was that of
  the item that comes first in the module, the run deletes it and locks the new
  file that its contents go to, as it did. A `push` leaves the other item's file
  open there, which holds what students could open before, and a `sync` closes
  that one too: Canvas shows an item on a locked file as unpublished, and a sync
  takes that on to the file the item goes to. Where the locked file was that of
  the item that comes second in the module, the lock stayed on that file, which
  got the contents of the other, and the contents it had held went up with the
  first item as a file students could open. A `push` or a `sync` now locks that
  file as well, in the request after its upload: one request more. Both are
  named under "Locked on Canvas, and left locked with a file item on it", in a
  dry run and `status` too. Both items are unpublished on Canvas; a `push`
  leaves what they say here, and a `sync` writes `published: false` into both.
  So it is after a run that was cut off in between. Publish either file in
  **Files** in the Canvas course when students should have it. `status` lists
  both under "Unpublished", where it named the one of them that it knew before
  it went through the run.

- What a colleague had closed also stays closed when the item that takes the
  place of their locked file is a new one, and the run is cut off between the
  move of the locked file and the lock of what goes up in its place. The next
  `push` or `sync` sent those contents as a file students could open, for a new
  file item that says `published: true`. The sync state now says by the path of
  the binary that what goes up there is to be locked (`locked_places`), the next
  run locks it and names it under "Locked on Canvas, and left locked with a file
  item on it", and its dry run and `status` say so first.
  `npx coursewright reset-sync-state` names such a place before it asks, and one
  that the row of an item has.

- **What a `push` or a `pull` leaves alone is no longer told as done.** Under
  "Left alone in course/ (this command writes to Canvas only)", a push said "1
  item marked unpublished" of a file item that still says `published: true`. It
  now says "1 item unpublished on Canvas and published here", and that a `sync`
  or a `pull` would write `published: false` here. A pull says the same of what
  waits on Canvas, and any other change that waits is "not updated", "not
  created" or "not moved".

- **A run says what it could not do in words an author knows.** A push whose
  connection was lost said "update-canvas-item failed for 01-intro/02-word.md",
  which names a step of the program and not the upload that failed. It now says
  "could not upload 01-intro/\_files/word.docx to Canvas for
  01-intro/02-word.md", and what else can fail has words of its own: "could not
  update the page …", "could not unpublish the file item …", "could not write
  `published: false` for … here". A connection that is lost during the upload
  itself says so as well, instead of "fetch failed".

- **The line about a page an earlier run may have made says that it can be a
  colleague's.** Under "Adopted", a page, an assignment or a discussion "taken
  for the one an earlier run made without getting an answer" can be one that
  somebody else made under that title after that run, because Canvas gives a run
  nothing to tell the two apart by. The report says so now. A dry run and
  `status` say to open it first, and what to do when it is not yours; the run
  says where the text it had can be found.

- **The preview of a lock names the item that closes the file as it is.** A
  `status` or a dry run could say "Would be locked on Canvas for an unpublished
  file item here" of a file whose item says `published: true` here: somebody had
  locked the file it was on before, which unpublishes the item on Canvas. The
  heading no longer says "here", in the report of a run either, and the line
  says that the item is unpublished on Canvas, and published here.

- Under "Locked on Canvas, and left locked with a file item on it", in a run, a
  dry run and `status`, the sentence below several files speaks of their file
  items: "So the file items are unpublished on Canvas, whatever they say here".
  It said "the file item is" under two files as under one.

- A dry run and `status` say the number that a moved file gets on Canvas where a
  page of the same run sends a file of that name to the folder first. They named
  the move, and the run added "as a-1.docx". The links to the file held either
  way.

- A dry run and `status` no longer announce another name, another folder or a
  file left on Canvas for a file that the run deletes, where the last file item
  on it goes to a file that another item sends first.

- A `push` and a `sync` name the file they sent and locked for an unpublished
  file item that is gone on Canvas where only a page that no student can see
  shows it. Until now they said nothing, and the page that was published later
  had a link that did not open. The line also says what opens the file when the
  item here was pointed at it after the item went from Canvas: a push that makes
  the item anew, not deleting the item here. A dry run and `status` say the
  same.

- A dry run and `status` say that a file would be left locked with a file item
  on it after a run that was cut off right after it sent that file. The next run
  said so, and its preview did not. The preview knows the folder on Canvas by
  the other files of the same folder in `course/`, and asks for nothing more.

- Moving an item to another module takes along an image that the page shows
  behind a reference (`![plan][p]` with `[p]: _files/plan.png`), as it does an
  inline one. The image stayed in the module the item left, and the page showed
  it from there. An image that another page shows as well still stays.

- "In another folder on Canvas than here" tells a file that has the name of the
  old one from one that has another. It said of both that the item keeps the
  file it has, with its links and its lock, and under another name the run sends
  a new file to the folder of the old one.

- The message about an address in other capitals names "the name on disk", where
  it said "the file", also of a folder.

- `npx coursewright validate` names the line of a definition that leads out of
  `course/`, `[key]: ../../sources/key.pdf`, where a link uses it, as it did for
  an image.

- It names that line where nothing on the page uses the definition as well: the
  website build stops on such a definition all the same, and the message had the
  page alone.

### For Work on Coursewright Itself

- `sync`, `push`, `pull` and `status` run through one runner,
  `cli/canvas/run.js`. Each command file describes its command to it (a policy,
  its words, a question of its own) and no longer carries the sequence itself.
- `npm run test:export` runs on Windows as well: it needs pandoc, Typst and
  poppler and nothing else, `unzip` no longer among them, and the `export` job
  in CI has a Windows leg beside the Linux one. It refuses a `pdftotext` that is
  not poppler's, which would read the PDF another way.
  [The Export Smoke Test](docs/tests.md#the-export-smoke-test) says what to
  install on each system.
- `test/gfm-fixture.test.js` renders one page with every GitHub Flavored
  Markdown construct, `test/fixtures/every-gfm-construct.md`, through the
  website's markdown pipeline, the Canvas converter and the export's pandoc
  call, with one assertion per construct per output. A construct an output lacks
  is a `todo` test named by its finding: footnotes on Canvas (S-14) and a
  `<script>` in what a push sends (S-32). That the website serves a `<script>`
  as the author wrote it is held as an ordinary test. The export half skips,
  saying so, without pandoc; the `export` job in CI runs it, with
  `test/export/page-content.test.js`, which holds what a page's own text can and
  cannot do in an export. `docs/markdown.md` and `docs/limitations.md` list the
  gaps.
- Every release commit bumps `vscode/package.json` with
  `npm --prefix vscode version` and renames `## Unreleased` in
  `vscode/CHANGELOG.md`, and `npm test` fails when the extension's version
  differs from the engine's. An extension release is a stable engine release
  with a second tag, `extension-v<version>` on the same commit, and the release
  workflow refuses one that names a prerelease, another version than
  `vscode/package.json` has, or a commit that is not on `main`. For a
  prerelease, `release.yml` packages the extension and attaches it to the GitHub
  release instead, and the notes say so under their first line.
- The release and test workflows start on version-shaped tags only (`v1.10.0`,
  `v2.0.0-rc.1`), so moving the `v2` tag that courses call the workflows at
  publishes nothing. coursewright.md is published by `site.yml`, which packages
  the extension download in a job of its own and builds the site through the
  same `deploy.yml` every course calls.
- `npm run test:pack` packs the package, installs it into a copy of `starter/`
  and drives the CLI, the starter's npm scripts and `require` through the
  installed binaries, the way a course would. It needs the network, so it is not
  part of `npm test`; CI runs it on Ubuntu and Windows, and once more with a
  nested install. See [Tests](docs/tests.md#the-pack-test).
- `scripts/publish-starter.js` builds what the starter repository holds for a
  release: `starter/` with the dependency at `^<version>`, the skills and both
  `upgrade` records written by that version, and a lockfile, without the
  coursewright.md landing page. `--tarball` builds the same tree from a packed
  checkout, without the lockfile, before the version is on npm, and
  `npm run test:pack` checks a tree built that way. A `starter` job in the
  release workflow pushes the tree as one commit per release, to the default
  branch for a stable release and to the branch `next` for a prerelease. It
  waits until npm serves the version, and fails until the starter repository and
  its deploy key are set up. A push that fails names what to check, the key's
  write access first. See
  [Publishing the Starter](docs/contributing.md#publishing-the-starter).
- A pushed release tag now publishes the npm package too. A `publish` job in the
  release workflow publishes through an npm trusted publisher, with provenance
  and no stored token, under `latest` for a stable release and under the
  prerelease's first word for a prerelease (`2.0.0-beta.1` under `beta`), and
  skips a version the registry already has, which the notice at its end then
  says, with the command that shows where that version's dist-tags are. A `plan`
  job decides the dist-tag, whether the release is a prerelease and whether `v2`
  should follow, in `scripts/release-plan.js`. Only the newest stable version
  takes `latest` on npm, the Latest mark on GitHub and the starter: 2.0.5
  released after 2.1.0 goes out under `release-2.0.5`, and a prerelease that a
  newer version has overtaken under `release-2.0.0-rc.1`, so its word's dist-tag
  stays on the newer one. The job refuses a tag that is not the version in
  `package.json`, a version npm would rewrite, such as `2.0.0-beta.01`, a
  prerelease word npm reads as a version range, such as `vx`, and a stable tag
  that is not on `main`. A prerelease is cut from `develop`, its GitHub release
  is marked as one with `## Unreleased` as its notes, and it does not publish
  the site. `v2` is moved by hand, when the run's notice says to: the workflow's
  token cannot move a tag onto a commit that changes a workflow. See
  [Releasing](docs/contributing.md#releasing).
- The Canvas code has a boundary inside the package. Its seven commands and
  their helpers moved to `cli/canvas/`, which registers them through
  `register(program, api)` like a custom command file, listed in the one
  composition root, `cli/builtin-modules.js`. What Canvas needs beyond `api` it
  adds to small internal registries in the core: its rows in the lock table, the
  sync-state guard as a before-command hook, the listener that carries renames
  into the sync state, and the setup wizard's Canvas step. The item and module
  commands no longer write the sync state, the export and the preview read it
  through one lenient reader (`lib/project/sync-file.js`), and the lock, the
  hashes, `toPosixPath`, the relinker and the asset carrying moved out of
  `lib/sync/`. An ESLint rule stops a core file requiring `lib/canvas/`,
  `lib/sync/` or `cli/canvas/`. See
  [The Canvas Seam](docs/architecture.md#the-canvas-seam).
- The extension's release workflow publishes to the Visual Studio Marketplace
  through trusted publishing, with no stored token: Azure DevOps set 27 January
  2027 as the last day of the global personal access token it used. The
  Marketplace publisher holds a policy naming the workflow and its environment;
  Open VSX still takes the `OVSX_PAT` secret. The job installs without running
  install scripts, since any step in it could ask for the publishing credential.
  See [Releasing the Extension](docs/contributing.md#releasing-the-extension).
- The two jobs that publish run in an environment each, `npm` and `extension`,
  which the owner limits to release tags and names at each registry, so a run of
  an edited workflow from a branch cannot publish. A release checks out
  `refs/tags/<tag>`, which no branch can stand in for, and refuses a manual run
  that was not started from the tag. See
  [The Publishing Environments](docs/contributing.md#the-publishing-environments).
- A release publishes nothing until the checks of its commit are green. The
  release workflow asks GitHub how `Checks` and `Course checks` ended on the
  tagged commit, waits up to sixty minutes for a run that is still going, and
  refuses a commit whose checks failed or never ran, naming the run. See
  [What the Workflows Do](docs/contributing.md#what-the-workflows-do).
- Every action in this repository's workflows is pinned to a commit, the two
  workflows every course calls included, and Dependabot proposes updates of the
  actions and the npm packages once a month. See
  [Pinned Actions and Dependabot](docs/contributing.md#pinned-actions-and-dependabot).
- The two checks that need the tag `v1.10.0`, the regeneration of the record of
  what 1.10.0 shipped in `npm test` and the migration of a real 1.10.0 course in
  `npm run test:pack`, now run in CI: the test workflow fetches the 1.x release
  tags. Where the environment sets `CI`, both fail without the tag instead of
  skipping; a local clone without tags still skips them.
- The export job of the test workflow installs `rsvg-convert` on Linux, so the
  test of an image that has the name pandoc gives its rendering of an SVG runs
  in CI. It skips without the program, and no CI machine had it.
- `npm run test:vscode` makes a folder of its own in the system temp directory
  for each run, packages the extension into it and removes it at the end, so two
  runs at once no longer install from and delete each other's files.
- The tests run git without the configuration of the machine. With commit
  signing on, every commit a test makes was signed, and one failed under load.
- When a stage of `npm run test:vscode` runs out of time, the message names it.
  `CW_VSCODE_TIMEOUT_MS` bounds packaging the extension, installing it and each
  run of the extension host by itself, and every one of them was reported as
  "killing the host". See [Tests](docs/tests.md#the-extension-host-smoke-test).
- `npm test` leaves no folder behind in the temp directory. Eleven test files
  made one for each test and removed none, some 550 a run. They are removed now,
  and `npm test` fails a test file that leaves one
  (`test/helpers/temp-guard.js`).
- The test that sends a SIGTERM to `npx coursewright build` no longer fails now
  and then on a busy machine. It read the file Docusaurus writes its process id
  to as soon as the file was there, which is before anything is in it: an empty
  file read as process 0, which is always alive, so the test waited ten seconds
  and said "Docusaurus outlived the CLI". It waits for the number now.
- `validate` parses each page once a run, where it did so up to seven times:
  `markdownTokens` in `lib/convert/markdown-tokens.js` gives the tokens, and
  what asks a page something takes them. On fourteen copies of the module of the
  starter in one course, 310 pages together, that halves the time it takes.
- The export job of the test workflow has a third leg, on Linux with pandoc
  3.8.3: 3.8 is the oldest pandoc an export accepts, and nothing ran on it. See
  [The Export Smoke Test](docs/tests.md#the-export-smoke-test).
- `validate` and `movetomodule-item` read a `file_ref` through
  `lib/paths/file-ref.js`, as the sync does. Each joined it to the folder of the
  wrapper in its own lines, which gave the same path as long as nobody changed
  one of them. `test/source-hygiene.test.js` fails a file that takes the key
  from a frontmatter without that module, and names the five that still do: the
  relinker, the two exports and the plugin of the file card.
- `npm test` fails a release on wording that is no longer true of its version: a
  command that installs another prerelease, a passage on that one, and, in a
  stable release, a sentence that says no marketplace has the extension or what
  holds until the stable release. It reads the tracked files that end in `.md`,
  `.yml`, `.yaml`, `.js` or `.json`, the tests, generated records and the file
  of its own rules aside, and names the line and what the passage has to say
  instead. The rules are in `scripts/release-wording.js`, which prints the same
  list for a version that is not set yet. It replaces a check that read `docs/`
  and the README for a stable version only. See
  [A Stable Release](docs/contributing.md#a-stable-release).
- The extension's release workflow publishes nothing until the checks of its
  commit are green, and refuses a manual run that was not started from the tag,
  as the engine's release does and with the same scripts. Both questions are
  asked in a `plan` job that holds no secret and no publishing identity. See
  [Releasing the Extension](docs/contributing.md#releasing-the-extension).
- The release workflow's `starter` job runs in an environment of its own,
  `starter`, which the owner limits to release tags and stores the deploy key
  in, so a run of an edited workflow from a branch cannot read the key. See
  [The Publishing Environments](docs/contributing.md#the-publishing-environments).
- A re-run of the release workflow's `publish` job minutes after a publish no
  longer fails on a version npm already has. npm serves a version some minutes
  after it took it, so a re-run inside that time found nothing on the registry,
  published again and was refused. A later attempt of a run, and a manual run
  for the tag, now ask npm for up to five minutes before they publish; the first
  attempt of the tag's own run publishes at once, as before.

## 1.10.0 (2026-12-09)

- `npx course` finds the course it works on by looking for `course.config.yml`
  in the folder you run it from and in every folder above it, and falls back to
  the project it is installed in, as before. Nothing changes for a course
  repository made from the template. The difference shows only when the terminal
  is inside another Coursewright project: the command now serves that one. When
  it finds no project at all, every command but `paths`, `--help` and
  `--version` stops with a message saying no `course.config.yml` was found.
- `npx course paths` prints where Coursewright keeps the files it ships: the
  export styles, themes, templates, docs and skills, one per line, or as a JSON
  object with `--json`. Skills and scripts that copy a built-in style or
  template ask it instead of assuming the folder. It runs outside a course
  project too. See [CLI Reference](docs/cli-reference.md#paths).
- A bare theme name (`github`) or export-style name (`generic`) in
  `course.config.yml` now always selects the built-in that ships with
  Coursewright, and a path keeps pointing into your project, as before. In a
  course made from the template the two are the same folder, so nothing changes
  there.
- The website's configuration moved from `docusaurus.config.js` into
  `lib/site/create-config.js`, as a function that builds it for a course folder.
  `docusaurus.config.js` is now two lines that call it, and the site looks and
  builds as before. If you changed `docusaurus.config.js` yourself, the update
  will conflict there: keep the two-line file and redo your change on what
  `createConfig(__dirname)` returns, in the same file.
- `npx course preview` and `npx course build` start the live preview and build
  the website, with the Docusaurus that Coursewright installs. `npm start` and
  `npm run build` now call them, so both keep working the same way, extra
  arguments such as `npm start -- --port 3001` and the `CW_SITE_URL` and
  `CW_BASE_URL` the deploy workflow sets included. The build still lands in
  `build/`, and Docusaurus still sees nothing from `.env`. See
  [CLI Reference](docs/cli-reference.md#website).
- A course can add commands of its own to `npx course`. List JavaScript files
  under the new `commands:` key in `course.config.yml`; each exports
  `register(program, api)` and declares its commands the way the built-in ones
  are declared, so they show up in `npx course --help` and can be gated through
  `checks.extra`. A file that cannot be used (missing, outside the project,
  without `register`, throwing, or claiming a name another command already has)
  is skipped with a warning naming it, and every other command runs as usual; a
  custom command can never replace a built-in. Typing a command from a skipped
  file is refused with the reason. A custom command takes the project lock only
  when it asks for it. See
  [Custom Commands](docs/customisation.md#custom-commands).
- The VS Code extension moved from `.vscode/extensions/course-manager/` to
  `vscode/` at the root of the repository. `npm run vscode:install` builds and
  installs it from there; its commands, settings and view keep their names, so
  your keybindings and settings carry over. A course repository keeps a copy of
  the old folder after the update that brings this change, because the update
  runs the previous `update-from-upstream.sh`; the next update removes it. To
  remove it now, run `git rm -r .vscode/extensions/course-manager` and commit.
- The VS Code extension also works in a course project that installs
  Coursewright as a dependency instead of carrying it: it runs the CLI from
  `node_modules/coursewright` when that is there, and the `cli/index.js` of a
  course made from the template otherwise. In a window with several folders it
  picks the one holding `course.config.yml`. When it finds no CLI, its message
  now says what to do: run `npm install` when the project lists `coursewright`
  in `package.json`, or open the course project folder itself.
- The VS Code extension now has a version number of its own, and states which
  versions of Coursewright it works with. When the course you open has a
  Coursewright outside that range, it warns once per session and says what to
  update: the project, when its Coursewright is older than the extension needs,
  or the extension, when the project's is newer than the extension knows.
- The VS Code extension has an id of its own, `lars-derichter.coursewright`,
  with an icon and a changelog in `vscode/CHANGELOG.md`. That prepares it for
  the Visual Studio Marketplace and Open VSX, where it is not listed yet. Its id
  was `local.coursewright`, and VS Code treats the two as separate extensions,
  so remove the old one once: run
  `code --uninstall-extension local.coursewright`, or uninstall the Coursewright
  entry whose publisher is `local` in the Extensions view.
  `npm run vscode:install` now removes it for you before installing. See
  [VS Code Integration](docs/vscode.md#installation).
- The VS Code extension can also be downloaded as one file, from
  [coursewright.md/download/coursewright.vsix](https://coursewright.md/download/coursewright.vsix),
  and installed with Install from VSIX... in the Extensions view or with
  `code --install-extension coursewright.vsix`. An extension installed that way
  does not update itself; it warns when your project's Coursewright has moved
  past it. The deploy workflow adds the file to the site only in the
  Coursewright repository itself, so your course's site does not carry it.
- Every skill now says what it needs. Six need the Coursewright CLI, because
  what they produce comes out of it: `/course-setup`, `/export-style-init`,
  `/export-style-update`, `/ai-tutor-build`, `/study-pack-build` and
  `/upstream-update`. Each checks for the CLI before anything else and stops
  with one sentence when it is missing, instead of failing halfway. The other
  twenty need only the folder layout (`course/`, `context/`, `sources/`,
  `evaluations/`), so they also do their job in a repository that never
  installed the CLI. There they skip the commands they would have run and say so
  in their report: `/consistency-check` checks frontmatter by hand and reports
  the course as not validated, `/lesson-module-build` and `/issue-fix` name the
  glossary pages still to rebuild, and no skill tells you to run a command you
  do not have. In a course made from the template nothing changes, except that
  the skills ask for `npx course preview` and `npx course build` where they said
  `npm start` and `npm run build`. A `compatibility` line is recommended for a
  skill of your own as well, and nothing fails without one. See
  [AI Assistants](docs/ai-assistants.md#skills) and
  [Writing Your Own Skills](docs/writing-skills.md#the-shared-template).
- The skills no longer depend on where they are installed. A skill names your
  own files (`context/writing-style.md`, a page under `course/`) by their path
  from the project root, and finds the files Coursewright ships (its docs,
  templates, themes and export styles) by asking `npx course paths`, so the same
  skill works in a course made from the template and in a project that installs
  Coursewright as a dependency. Without the CLI, a skill that needs a page of
  the docs reads it on GitHub. The helper scripts of `/study-pack-build` and
  `/upstream-update` run from the skill's own folder, wherever that is, and
  `pack-tool.js` finds your project by its `course.config.yml` instead of by its
  own location. Nothing changes in how you call a skill. For a skill of your
  own, write a path from the project root, as `context/writing-style.md`, rather
  than a link out of its folder (`../../../context/writing-style.md`), which
  resolves only while the skill sits in your project. See
  [Writing Your Own Skills](docs/writing-skills.md#the-shared-template).
- `npx course skills install` copies the skills Coursewright ships into your
  project's `.agents/skills/`, and `npx course skills update` (the same command
  under a second name) brings them up to date after you update Coursewright. It
  replaces only the files you never changed: a file you edited is kept and named
  in the report, unless you add `--force`, and a skill you wrote yourself is
  never touched. One that carries the name of a shipped skill is left alone as
  well, and reported as a name that is taken; `--force` replaces it with the
  shipped skill, which is the one case in which a skill of your own is
  overwritten. A shipped skill you delete stays deleted, which is how you opt
  out of one: every later update leaves it out and says so, and `--force` brings
  it back. What it installed is recorded in
  `.agents/skills/.coursewright-skills.json`; commit that file with the skills.
  It also links `.claude/skills` to `.agents/skills` for Claude Code when your
  project has no such link yet. `npx course skills status` shows per skill what
  an update would change, and `--dry-run` does the same for the update itself.
  In every project that exists today the package and the project are one folder:
  a project that installs Coursewright as a package exists from version 2.0. In
  a course made from the template the skills already come with each update, so
  the three commands say so and change nothing. See
  [CLI Reference](docs/cli-reference.md#skills).
- The skills can be installed without the template and without Coursewright
  itself, as a Claude Code plugin: run
  `/plugin marketplace add lars-derichter/coursewright` and then
  `/plugin install coursewright@coursewright` in Claude Code. A skill from the
  plugin answers to `/coursewright:proofread` as well as to `/proofread`, and
  works in any repository that follows the Coursewright folder layout, started
  from the folder that holds `course.config.yml`. The six skills that need the
  Coursewright CLI say so and stop where it is not installed. For other tools,
  copying the `.agents/skills/` folder into your repository is enough.
  [AI Assistants](docs/ai-assistants.md#installing-the-skills) describes every
  route and what keeps each one up to date.

## 1.9.3 (2026-12-09)

- A sync that takes a module's order from Canvas now puts a file you moved in
  from another module where it renumbers it, after the item before it locally,
  and does the same for an item an interrupted push left out of its module. When
  Canvas had reordered the items of a subfolder and the file came right after
  that subfolder, Canvas got it among the subfolder's items while the file was
  renumbered after them, and the next sync renumbered again. A push in the same
  situation, for a moved file or a new one, no longer records the file inside
  the subfolder in the sync state, which made the next sync read both sides as
  reordered and ask which order wins.
- `.github/FUNDING.yml`, the Sponsor button for Coursewright's author, stays out
  of course repositories: `npx course setup` deletes the shipped copy, and
  `update-from-upstream.sh` never brings it in. A `FUNDING.yml` you write
  yourself is kept. See [Updating Your Project](docs/updating-your-project.md).

## 1.9.2 (2026-12-09)

- `npx course push --reorder` puts the local order on Canvas for every module
  whose two sides hold their items in different orders, whichever side was
  reordered. It is the one-command fix for a module 1.9.0 put out of order in
  Canvas, which reads as reordered in Canvas alone: a plain push leaves it, and
  a `sync` renumbers your files to match. Run
  `npx course push --reorder --dry-run` first and check the modules its
  **Ordering** section lists. A plain push still leaves a Canvas reorder alone,
  so nobody's drag is reverted by accident, and its report now names both ways
  out: `npx course sync` to renumber the files, `npx course push --reorder` to
  put the local order back. The flag is terminal-only. See
  [Who Wins When Both Sides Moved](docs/user-guide.md#who-wins-when-both-sides-moved).
- A pull or sync now records an item it pulls into a module at its place in the
  module's base order, after the file it lands behind. When Canvas gained an
  item between two others and the pull fitted it into a free number, such as
  `11-` between `10-` and `20-`, the sync state still recorded it last, and the
  next run had to repair the order before anything else could be compared
  against it. That repair only worked while the order had changed on neither
  side in between.
- A sync that takes a module's order from Canvas now keeps a file you added to
  that module after the item before it locally, both in Canvas and in your
  files. It used to put the item after its neighbour in Canvas but renumber the
  file to the end of the module, so the next sync read Canvas as reordered and
  renumbered the file back: two runs to settle. A file added at the top of a
  subfolder stays at the top of it, and a new subfolder moves with its items as
  one block.

## 1.9.1 (2026-12-09)

- A push or sync now puts an item it creates or moves into a module right after
  the item before it locally, read off the module's live positions in Canvas. It
  used to send the item to its local index, and Canvas never closes the gap a
  deleted module item leaves, so in a module with a gap every new item landed
  one slot early. Renaming a file item's binary leaves such a gap every time,
  because the push recreates the module item and removes the old one: six items
  added after the last item of that module all went in before it, and the next
  `status` read the module as reordered. A module Canvas will not list falls
  back to the local index and says so. A module that already went out of order
  this way stays out of order in Canvas, and the next `status` reports it as
  "would have taken the Canvas order (only this side reordered)": a `sync` would
  then renumber your files to match it. Run `npx course status` before your next
  sync, and where a module shows up like that, put its items back in order in
  Canvas first. See
  [Manual Sync End-to-End Checklist](docs/tests.md#manual-sync-end-to-end-checklist).
- The sync state now records an item a push or sync creates, or moves into
  another module, at its place in the module's base order, after the item before
  it locally. It used to record it last, so a file added between two others left
  a base order that matched neither side once Canvas drifted, and the next run
  read the module as reordered on both sides and would not repair it. A base
  order an earlier version recorded this way repairs itself; see the next entry.
- A sync, push or pull now repairs a module's recorded item order when local and
  Canvas agree on the order and only the sync state differs, by writing the
  shared order to `.canvas-sync.json` and nothing else. Every version up to
  1.9.0 recorded an item it created at the end of that order, and a pull still
  does when the item takes a free number, so a state file could hold a base
  order that matched neither side. Nothing showed until the module really
  changed: a reorder made in Canvas then read as both sides having reordered, so
  a push left it and a sync asked, instead of taking the Canvas order. Existing
  state files repair themselves on the next sync, push or pull, which mention it
  only under `--verbose`. `status` and `--dry-run` still write nothing.
- The `--prune-canvas` question now names what the prune does: "Delete these
  from Canvas?" when it only deletes, "Unlink these from their modules?" when it
  only removes the module item of an object placed in a second module, and
  "Delete and unlink these in Canvas?" for both. Push asked to delete in every
  case, over a listing that said the item would only be unlinked. The warning a
  run without a terminal prints names the same thing. `sync --prune-canvas` used
  to unlink without listing or asking at all when unlinks were all the prune
  held; it now lists them and asks, as for a delete. And a prune that was not
  confirmed no longer ends its orphan listing with "`--prune-canvas` is what
  deletes these", which pointed at a flag the run had been given: it now says
  "Nothing was deleted: the prune needs a yes, and this run could not ask for
  one." after a run without a terminal, and "Nothing was deleted: you answered
  no to the prune." after a no. The same goes for `--prune-local` under `sync`
  and `pull`.

## 1.9.0 (2026-12-09)

- The release workflow audits the production dependencies before it creates a
  GitHub release, and stops on a high or critical advisory that nobody has
  recorded, or whose recorded review date has passed. The advisories already
  listed under
  [Known Dependency Advisories](docs/contributing.md#known-dependency-advisories)
  are warnings until 8 March 2027. `node scripts/audit-gate.js` runs the same
  check by hand, and the release procedure now asks for it before anything is
  pushed. See [The Release Audit](docs/contributing.md#the-release-audit).
- `npm run test:export` exports the course to PDF and to DOCX with the real
  pandoc and Typst and checks the result: the file type, that a fixture page's
  images in a folder with spaces are embedded, and the heading structure. CI
  runs it in a new job on pinned, checksummed pandoc and Typst release binaries.
  Nothing used to run either tool in CI, so an export that produced an empty or
  imageless document passed every check. See
  [The Export Smoke Test](docs/tests.md#the-export-smoke-test).
- The tooling's CI tests Node 24 again, the lowest version `package.json`
  accepts, alongside Node 26 on Linux and Windows, and also runs on a pushed
  release tag. It moved to 26 alone with the toolchain, which left the version a
  course author is promised unchecked; and the release workflow's comment said
  the tests ran on the tag when nothing started them there. See
  [The Two Suites](https://github.com/lars-derichter/coursewright/blob/v1.10.0/docs/tests.md#the-two-suites).
- Course Manager now shows you what a command made or moved. **Course: New
  Item** opens the page, assignment, discussion or external URL it created, and
  selects a new subsection or file item in the tree; **Course: Rename Item**,
  **Course: Move Item** and **Course: Move Item to Module** select the item
  where it now is. Each used to leave you to find the result yourself, under a
  name and number that could both have changed. See
  [How It Works](docs/vscode.md#how-it-works).
- `new-item`, `rename-item`, `move-item` and `movetomodule-item` print a
  machine-readable `CW_RESULT` line naming the paths they created, renamed or
  moved, when `CW_RESULT=1` is set in the environment. Nothing changes in a
  terminal, where the variable is not set. See
  [Items](docs/cli-reference.md#items).
- A multi-row drop in Course Manager's tree that stops part-way now says how far
  it got: how many rows moved, the row it stopped at and the CLI's reason, and
  the rows it did not move, in one notification. It used to show the CLI's error
  for the failing row alone and refresh the tree, leaving the author to work out
  which rows had moved. See [Drag and Drop](docs/vscode.md#drag-and-drop).
- Course Manager's item pick, which the palette shows when a command such as
  **Course: Rename Item** has no tree row to act on, now lists items by title
  with the file name beside it, as the module pick already did. It used to list
  file names only. Typing either filters the list.
- Course Manager's delete and merge confirmations now say what they act on. The
  modals for **Course: Delete Item**, **Course: Delete Module** and a merge name
  each item by title, with its module or subsection and its path, where they
  used to show a bare file name; the merge says which file is kept and which is
  removed. Each adds that the change is local: Canvas changes on the next push,
  and a push without a prune flag deletes nothing there. A merge source that was
  moved, renamed or deleted is now cleared, on the next tree refresh or when the
  merge runs, instead of merging from a path that names nothing, and a new
  **Course: Clear Merge Source** cancels one set by mistake. See
  [Context Menu](docs/vscode.md#context-menu).
- Course Manager's **Open in Canvas** now checks that `.env` and
  `.canvas-sync.json` name the same Canvas course before it opens anything, the
  check every CLI command already made. It used to pair the ids in the sync
  state with whatever course `.env` named, so after switching `.env` to a new
  academic year without resetting the state it opened last year's ids in this
  year's course. On a mismatch it now explains the difference and points at
  [New Academic Year](docs/new-academic-year.md). An external URL item's button
  now opens its Canvas module item, like an LTI link; the URL itself moved to a
  new **Open External Link** entry in the item's right-click menu, which needs
  no Canvas configuration. A module that has not been pushed says that the
  modules page opens unanchored. See
  [Inline Actions](docs/vscode.md#inline-actions).
- A curated TOC is no longer replaced by accident. `export-toc` refuses to write
  over an existing file unless given `--force`, and Course Manager's
  table-of-contents option, chosen while `exports/toc.md` exists, now offers to
  open that selection (the default) or to regenerate it after a modal
  confirmation. It used to regenerate every time, and `exports/` is gitignored,
  so the curated list was lost. **Course: Export via TOC...** now saves an open
  TOC with unsaved changes before exporting it, and stops if the save fails. See
  [Exporting](docs/exporting.md#exporting).
- **Course: Split Item at Cursor** no longer splits a file whose unsaved changes
  could not be saved. It used to ignore the result of the save and split the
  file on disk at the cursor's line, which then meant something else, with the
  editor's next save writing over the halves. It also refuses a markdown file
  that is not a course item, such as a study pack under `_files/`.
- **Course: Rename Item** run from the command palette now pre-fills the item's
  title, as it does from the tree. It used to offer the file name, so pressing
  Enter renamed `03-loops.md` to `03-03-loops-md.md` titled "03-loops.md".
  Confirming the name unchanged now does nothing, from either place.
- `validate` and `check-links` read links more carefully. `validate` now checks
  a link with a fragment, such as `page.md#section`, which it used to skip
  entirely, and decodes `%20` before it looks for the target. Both read an
  angle-bracketed destination with a space, such as `[x](<my page.md>)`, whole,
  where they used to cut it at the space and report a broken link; push reads a
  file link written that way the same way. A malformed `%` escape is reported as
  one broken link instead of ending `check-links` in a stack trace.
- The CLI now serves the project it lives in, from any working directory. It
  used to walk up from the current directory to the first `package.json`, so a
  command run inside a lesson's starter code with a `package.json` of its own,
  or from another project, read the wrong `course/` and the wrong `.env`. Course
  Manager now drives the first workspace folder that holds `cli/index.js` rather
  than always the first folder, so a multi-root workspace that lists another
  folder first still finds the course.
- Course Manager's **Course: Preview** now opens the port only when this
  course's site answers there. Any HTTP response used to count, so another
  application, another course's preview or an error page on the port was opened
  as the preview. It now needs a success page generated by Docusaurus and titled
  after the course, and shows a port-conflict error with a button to the
  `courseManager.previewPort` setting otherwise. Running Preview again during
  startup no longer types a second `npm start` into the running terminal, and
  closing that terminal stops the wait. See
  [How It Works](docs/vscode.md#how-it-works).
- The `thomas-more` theme now meets WCAG AA contrast for text. Links, the active
  sidebar entry and the table of contents' current heading take a darker
  `--cw-link` (#c53707, 5.35:1 on white), and the site now colours that text
  from `--cw-link` rather than `--cw-accent`, which keeps drawing the bars and
  borders. Alert titles take a new optional `--cw-alert-<kind>-title` token, the
  same hue darkened to at least 4.5:1 on the alert's background, while the
  pastel `fg` keeps the rule and the icon. The site, Canvas pages and both PDF
  templates read the title token, falling back to `fg` in a theme without one,
  so a custom theme renders as before. A test checks every shipped theme's text
  pairs at 4.5:1. A Canvas page shows the new colours once it is pushed again,
  and the first push re-uploads the alert icons because the theme's colours
  changed. See [Colour: The Theme](docs/customisation.md#colour-the-theme).
- The website now leaves out a folder below a module's one level of subfolders,
  as Canvas and the exports already did. The CLI warned and dropped such a
  folder, but Docusaurus published its pages, so a page could reach the site and
  nowhere else. A link from a published page to one of them is now a broken link
  in the build. See
  [the folder structure is a contract](docs/limitations.md#the-folder-structure-is-a-contract).
- A Word export with an extensionless `-o` used to come out as HTML: pandoc
  guessed its writer from the filename, fell back to HTML with a warning and
  exited cleanly, and the CLI reported the file as written. The export now names
  the writer explicitly, appends `.pdf` or `.docx` to a name without an
  extension (a dot that names no document format, as in `handout-v1.2`, counts
  as part of the name) and refuses a name whose extension belongs to another
  format.
- `export -o` now refuses a destination that is one of the export's inputs: the
  TOC file it reads, any course item's markdown file, or the style sample for
  `--sample`. Only the markdown export checked anything before, and only the
  TOC's spelling, so a reused `-o` could replace a page or a recipe with the
  document built from it. The check follows symlinks and ignores case on macOS
  and Windows. PDF and Word now create a missing `-o` folder as markdown already
  did, and every format writes to a temporary file and moves it into place on
  success, so a failed pandoc run no longer leaves a truncated file over the
  previous export. A study pack under `_files/` is still allowed. See
  [Exporting](docs/exporting.md#from-the-terminal).
- PDF and Word exports now keep every valid image. An image path used to be cut
  at its first space, so a project folder with a space in its name, or an
  angle-bracketed path such as `![](<_files/my image.png>)`, lost the image; a
  filename with parentheses was cut short, a `%20` escape was looked up
  literally and an image title was dropped. The exporter now parses the image as
  markdown does, alt text and title intact, and hands pandoc a path it reads
  whole.
- A curated export (`export --toc`) now keeps the order of its TOC file. It used
  to put the modules back in course order and merge a module's entries that the
  list had separated, so a TOC listing Beta, Alpha, Gamma across two modules
  came out as Alpha, Beta, Gamma. A module heading now repeats where the list
  returns to a module. A line naming a path that is no longer a course item
  stops the export with every such line listed, where it used to be skipped with
  a warning and the rest exported. See [Exporting](docs/exporting.md#exporting).
- Renaming or moving an item no longer breaks the links to it. Every command
  that renames, moves or renumbers (`rename-item`, `rename-module`, `move-item`,
  `move-module`, `movetomodule-item`, and the renumbering in `new-item`,
  `new-module`, `split-item`, `delete-item`, `delete-module` and `merge-items`)
  now rewrites each relative link that pointed at an old path in every markdown
  file under `course/`, `course/index.md` included, along with the moved item's
  own outgoing links and the item paths in `exports/toc.md` and
  `sources/study-packs/*.toc.md`. Course Manager runs these commands, so its
  rename, move and drag actions do the same. The output names each file it
  rewrote, and the next sync pushes those pages like any other edit. A course
  with no `.canvas-sync.json` is relinked too. `delete-item`, `delete-module`
  and `merge-items` leave links to the removed file as they are and warn, naming
  every file that still has one; after a merge the warning names the file that
  now holds the content. A rename made outside the tool, in the VS Code
  Explorer, in Finder or with `git mv`, is still not followed;
  `npx course check` finds what it broke. See
  [Links Follow a Rename](docs/user-guide.md#links-follow-a-rename).
- `movetomodule-item` now takes an item's own binaries along into the
  destination module's `_files/`: the images it embeds, the files it links to
  and the binary behind a file item's `file_ref`, each keeping its path below
  `_files/`. A binary moves only when no other markdown file in `course/` links
  to it and its name is free at the destination; otherwise it stays and the
  moved item's link is repointed at it, with a warning for a name clash. The
  shared `course/_files/` never moves. A carried binary keeps its sync-state
  row, so the next push uploads nothing and the Canvas file keeps its id. The
  command also warns when a moved file item's `file_ref` has to be respelt,
  because the next push then uploads its binary again as a new Canvas file. See
  [Links Follow a Rename](docs/user-guide.md#links-follow-a-rename).
- A sync or pull that takes a module's order from Canvas now updates the links
  to the files it renumbers, the way the renaming commands do: every relative
  link into the module, the renumbered pages' own links and the item paths in
  the TOC files. The output names each file it rewrote. A rewritten page is a
  local change the next sync pushes, unless the same run had just pulled it from
  Canvas. A link into a reordered module used to keep the old number, and the
  next push sent the broken link to Canvas. `status` and `--dry-run` relink
  nothing. See
  [Links Follow a Rename](docs/user-guide.md#links-follow-a-rename).
- Pruning a file item now removes its module item from Canvas even when the same
  run replaced the binary behind it. A page that links the same binary uploads
  it first, Canvas replaces the file under a new id and moves the module item
  onto it, and the prune went on with the old id: it reported the item deleted
  while the module item stayed, and the next `status` offered to pull it back. A
  pruned file item's module item is now always removed by its own request, and
  the Canvas file is looked up under its current id before anything is deleted,
  so a file a page still links is never deleted under an id that has gone stale.
  The sync state now follows such a replacement as well: every row that named
  the replaced file, the page's or a second file item's, moves onto the new id.
  See [Prune Semantics](docs/architecture.md#prune-semantics).
- A sync or pull that both creates a local item and renumbers the module to
  Canvas's order now keeps the new item in the recorded order. The item was left
  out of `item_order` in `.canvas-sync.json`, so a later reorder of it on either
  side went unnoticed until some other change brought it back in.
- `sync --prune-local` and `pull --prune-local` now delete a local item Canvas
  deleted even when the same run renumbers the module to Canvas's order. The
  renumber used to rename the item first, so the delete missed it and the file
  stayed under its new number.
- A pull or sync now writes an item that is new on Canvas into the folder its
  module already has, even when that folder's name differs from the one the
  Canvas module name derives. A module whose folder was shortened locally, or
  that was renamed in Canvas after it was first pulled, used to get its new
  items in a second folder named after the Canvas module, with
  `.canvas-sync.json` filing them under the right module and the wrong path. The
  same holds for an item under a text header: it lands in the header's own
  subfolder. See
  [What a Run Writes into Your Tree](docs/architecture.md#what-a-run-writes-into-your-tree).
- An item inserted in Canvas between two others now takes its place in the local
  order in the same pull or sync. It used to be named after its Canvas position,
  next to the local file that already had that number, and the next run read
  both sides as reordered and asked which one won. The new file now gets a free
  number first, and the files after it are renumbered to make room, links
  included; under `sync`, a local item going up to Canvas in the same run is
  placed to match. An item added at the end, or one that fits between gapped
  numbers such as 10 and 20, renames nothing. See
  [What a Run Writes into Your Tree](docs/architecture.md#what-a-run-writes-into-your-tree).
- With `--verbose`, the closing report of `sync`, `push`, `pull` and `status`
  now lists the path each local create lands at under its count, the item's
  final path after any renumber in the same run and a new module's folder, so a
  preview shows where files will be written before anything is. See
  [Global Flags](docs/cli-reference.md#global-flags).
- An asset outside `course/` is no longer published. A file item's `file_ref`,
  an embedded image or a linked file that resolves outside `course/`, by a `../`
  path or through a symlinked folder, is now an error in `npx course validate`;
  a push refuses the item that names it, uploads nothing and reports it; and an
  export leaves the image out. A pull no longer writes a downloaded binary
  through a `_files/` folder that is a symlink leading out of `course/`: it
  skips the item and says why. A push used to upload such a file and record it
  in the sync state, so a stray `../../sources/answers.pdf` reached Canvas.
  Shared assets belong in `course/_files/`. See
  [What Coursewright Does Not Do](docs/limitations.md#the-website-and-the-exports-have-less-small-print).
- The website build now fails, naming the page, when a file item's `file_ref` or
  a link to an `.html` file resolves outside `course/`, by a `../` path or
  through a symlink. Both used to be bundled into the public site. A plain
  markdown image or an MDX `import` outside `course/` is still bundled, as
  Docusaurus always does; `npx course validate` reports the markdown ones. See
  [What Coursewright Does Not Do](docs/limitations.md#the-website-and-the-exports-have-less-small-print).
- The Canvas token is sent only to the configured Canvas instance. A pagination
  link or an upload confirmation that points at any other host is now refused
  before a request is made, and the run says which address it refused. A
  `CANVAS_API_URL` that does not use `https://` is refused, by `init` before it
  asks for the token and by every Canvas command before it sends one;
  `http://localhost` and `http://127.0.0.1` stay allowed for a local test
  server. `--verbose` lines and error messages leave the query string out of a
  URL. The client used to attach the token to any absolute URL it was handed,
  including the address an upload server named in its redirect. See
  [Canvas API URL](docs/canvas-setup.md#canvas-api-url).
- `npx course init` no longer shows the Canvas token. The question no longer
  prints the token already in `.env` as its default, only that Enter keeps it,
  and what you type or paste is not echoed; Ctrl-C or an ended input puts the
  terminal back. `.env` is now written through a temp file and renamed into
  place, readable by your account alone. If you ran `init` with a token in place
  before, that token may be in a terminal's scrollback: see
  [If an Earlier `init` Showed Your Token](docs/canvas-setup.md#if-an-earlier-init-showed-your-token).
- `SECURITY.md` now names every place a course file can run code: the CLI's
  frontmatter parser, including the three item commands that call gray-matter
  directly; the website build's own frontmatter parser, which has the same
  JavaScript engine; and MDX, since every `.md` page is compiled as MDX and its
  `import`, `export` and `{…}` run at build time and in the reader's browser. It
  used to say there was one parser. The risk stays accepted. See
  [Markdown in `course/` Is Executable](https://github.com/lars-derichter/coursewright/blob/v1.10.0/SECURITY.md#markdown-in-course-is-executable).
- The workflows give the GitHub token only what each job uses. Every workflow
  defaults to read-only; in `deploy.yml` only the job that publishes gets
  `pages: write` and `id-token: write`, while the jobs that install dependencies
  and build the course read the Pages settings and nothing more. No checkout
  leaves the token in `.git/config`. The build job used to hold the deployment
  rights while it ran `npm ci` and compiled course content.
- The dependencies are refreshed within their ranges, and the Docusaurus
  packages now ask for `^3.10.2` rather than `^3.7.0`. `npm audit` drops from 31
  entries to 25: the `cross-spawn`, `ws`, `http-proxy-middleware` and `terser`
  advisories are gone. The rest come from packages Docusaurus 3.10.2 itself
  pins, all in the build or the development server rather than the published
  site, and are recorded with an expiry under
  [Known Dependency Advisories](docs/contributing.md#known-dependency-advisories).
  The raised range also stops a plain `npm audit fix` from resolving them by
  downgrading Docusaurus to 3.7.0.
- Course Manager's background commands (new, rename, move, delete, merge, split
  and every drag and drop) run the CLI with your own `node`, the one
  `npx course` uses in a terminal, instead of VS Code's built-in one. On VS Code
  1.93, the oldest the extension supports, the built-in Node is 20.15, which
  cannot load the CLI, so every one of those commands failed there. Before the
  first run the extension checks that `node` against `engines.node` in
  `package.json` and, when it is missing or too old, says which `node` it found,
  its version and what to do instead of starting the command. A new setting,
  `courseManager.nodePath`, points it at a specific `node`. See
  [VS Code Integration](docs/vscode.md#settings).
- `update-from-upstream.sh` no longer tags a merge that failed. When `git merge`
  exits with an error and leaves no conflicts behind, the script stops with that
  error, makes no commit and leaves `last-upstream-merge` where it was; before,
  it carried on, reported nothing to update and moved the tag anyway, so the
  next run believed the update had already landed. A file deleted on one side
  and changed on the other is now resolved like any other conflict: choosing the
  deleting side deletes the file instead of stopping the script halfway. A file
  name with an accented or other non-ASCII character, which git quotes in its
  plain listing, no longer fails to resolve, and the script checks that no
  unmerged file remains before it commits. See
  [Resolving Conflicts](https://github.com/lars-derichter/coursewright/blob/v1.10.0/docs/updating-your-project.md#resolving-conflicts).
- A page, an assignment or a discussion placed in more than one module no longer
  binds to the wrong placement. The sync matched a tracked row to the first
  module item Canvas listed for its content, so with the same page in two
  modules, the result depended on module order: one way round, the run planned a
  move that dragged the untracked placement into the tracked module. A row now
  matches its own module item first, and only when that item holds the object
  the row names. The content id is a fallback, used only when it finds one
  placement, or one in the module the row is tracked under. Anything else is
  listed under "Needs a decision" with the modules that hold the candidates, and
  nothing is done about that item or its module's order until its row names a
  module item id.
- `--prune-canvas` no longer deletes a page, an assignment or a discussion that
  another module still links to. When a deleted file's Canvas object is placed
  in a second module as well, the prune now removes only that file's module
  item, leaves the object and its other placement in Canvas, and reports the
  item as unlinked; the prune listing names the module that still holds it. A
  file item is treated the same way when another module item names the same
  Canvas file. While Canvas would not list one of the course's modules, every
  such prune unlinks instead of deleting. A link from inside a page body is
  still invisible to a prune, and every delete of a Canvas file still asks only
  `.canvas-sync.json` what else names it, which
  [Destructive Operations and Student Work](docs/limitations.md#destructive-operations-and-student-work)
  now says.
- A pull no longer writes one Canvas file over another whose name comes out the
  same. `Study Guide.pdf` and `study-guide.pdf` both became
  `_files/study-guide.pdf`: the second download replaced the first file's bytes
  and only its row was kept. A binary path now belongs to the Canvas file that
  has it already, by its row, a file item that names it, or an earlier download
  in the same run, and another file goes beside it as `study-guide-<id>.pdf`. An
  image of your own at the path is no longer written over even when git has a
  copy of it: the Canvas file goes beside it unless the bytes are the same. One
  Canvas file that a page embeds and a file item names still shares one path.
  Downloads now land in a temporary file in the same folder and are renamed into
  place once whole, so a failed download leaves nothing half written. See
  [Push and Pull Are Not a Merge](docs/limitations.md#push-and-pull-are-not-a-merge).
- A push that creates a page, an assignment, a discussion or a file and then
  fails to add it to its module no longer loses track of it. The object's id was
  recorded only once the module item existed, so the next push created a second
  copy beside the first. The id is now recorded, and the sync state saved, as
  soon as Canvas has made the object, and the next push places that same object
  in the module, writing the file over it first, instead of creating another. A
  row written by hand with only `canvas_type` and `canvas_id`, for an object no
  module holds, is placed the same way rather than read as deleted. See
  [Adopting an Item You Made by Hand in Canvas](docs/frontmatter.md#adopting-an-item-you-made-by-hand-in-canvas).
- A push no longer leaves a renamed binary's file item without a link when
  Canvas fails halfway. It deleted the old module item before creating the one
  that points at the new Canvas file, so a create that failed in between took
  the link away from students and placed the new file nowhere. The new item now
  goes in first, at the old item's position, and is recorded and saved before
  the old one is removed. If Canvas refuses that removal, the push names both
  module items, keeps the old file the old item still shows, and asks you to
  remove the old item by hand; an old item already gone is no longer an error.
  See
  [Push Reconciles a Module's Item List](docs/limitations.md#push-reconciles-a-modules-item-list).
- Two commands that write no longer run side by side in one project. A push in
  one terminal and a pull in another each loaded `.canvas-sync.json` and saved
  it at the end, so the second save dropped the first run's ids and the next
  push created those Canvas objects again; an item command renaming files under
  a running push did the same damage. `sync`, `push`, `pull`, every item and
  module command, `setup`, `init`, `reset-sync-state` and `reset-canvas` now
  take a project lock, `.canvas-sync.lock`, and a second one refuses with the
  command that holds it named. `status` and every `--dry-run` never take it. A
  lock whose process has ended is taken over, so a crash does not leave the
  project shut. The sync state is also saved through a temp file of its own,
  `.canvas-sync.json.tmp-<pid>-<random>`, where every save used to share one
  `.tmp` name; both are gitignored, so a course repository that pulls this
  release picks up the two `.gitignore` lines. See
  ["Another Command Is Running in This Project"](docs/troubleshooting.md#another-command-is-running-in-this-project).
- A file saved while a push or a pull is busy with Canvas is no longer lost. A
  push recorded a fresh read of the file, after Canvas had answered, as what it
  had sent, so an edit saved during the push read as already pushed and never
  went up; it now records the bytes it actually sent, and for a file item the
  binary bytes it uploaded. A pull wrote Canvas's version over a file saved
  after the run had read it, which the git check could not see because git is
  asked before the run starts; it now hashes the file again just before writing
  over it, and leaves one that changed since, reported as `changed-since-read`,
  even under `--force`. See
  [Push and Pull Are Not a Merge](docs/limitations.md#push-and-pull-are-not-a-merge).
- `status` and every `--dry-run` no longer rename files. A renumbering killed
  halfway leaves files parked under a temporary `__cw_order_` name, and every
  run, previews included, renamed them back before it read the tree, so a
  command that promises to write nothing did. The previews now name each parked
  file in a warning and leave it where it is; the next `sync`, `push` or `pull`
  that writes still puts it back first. See
  [Error Recovery](docs/architecture.md#error-recovery).
- A pull whose download of an embedded image or attachment fails now says so.
  The failure was one log line: the run exited 0 and recorded the page as in
  step with Canvas, so no later pull asked for the file again. It is now a
  skipped entry against the page, the run exits 1, and the page, written with
  the Canvas link standing in, is recorded so the next pull writes it again and
  retries the download. The other way round, a push now uploads a binary a page
  embeds that has no `.canvas-sync.json` row, such as an image added after its
  page was pushed, or one whose upload failed, even when the page's text has not
  changed. Before, it went up only when the text next changed, and the page
  linked to nothing on Canvas until then. See
  [Sync State](docs/architecture.md#sync-state).
- One Canvas page that will not load no longer stops every command. A page
  listed in a module whose own fetch failed threw out of the whole Canvas read,
  so `sync`, `push`, `pull` and `status` all failed for the entire course. A
  page that answers 404 now reads as unchanged on Canvas, so the next push of
  the file recreates it, as the stale-id recovery already does for an update.
  Any other failure walls off that page's module for the run, the way a module
  whose items could not be listed is walled: nothing in it is written, created
  or pruned on either side, the skipped entry names the page, and the rest of
  the course syncs. See
  [A Stale ID on the Sync Row](docs/troubleshooting.md#a-stale-id-on-the-sync-row-404-on-update).
- A `.canvas-sync.json` with the wrong shape is now refused on load, before any
  request to Canvas, with the row and the field named. It was read as it stood,
  and a mistyped key, a row filed under the wrong module folder, an id that was
  not a number or two rows claiming one module item each turned into a create, a
  delete or a move on Canvas several steps later. Missing fields and fields this
  version does not know still load, so a row written by hand with only
  `canvas_type` and `canvas_id` is as valid as before. See
  [Corrupted .canvas-sync.json](docs/troubleshooting.md#corrupted-canvas-syncjson).
- Canvas file transfers no longer hang on a dead connection or hold a whole file
  in memory. A download had no timeout at all and an upload none for its bytes,
  so a stalled transfer stopped the run for good, and both read the entire file
  into memory first. Both now stream. A download is abandoned after 60 seconds
  with nothing arriving, is checked against the length Canvas announced, and
  lands in a temporary file that is renamed into place only when whole, so a
  failed one leaves nothing behind. An upload gets 60 seconds plus its size at
  32 KiB a second. A pulled embedded file also costs one metadata request
  instead of two. See [Error Recovery](docs/architecture.md#error-recovery).
- A markdown link to a file item, an external URL or an external tool now
  reaches Canvas as a working link. Every kind without a page of its own fell
  back to the page shape, so the link went up as `/pages/<id>`: dead, or a link
  to whichever page carried that number. A file item now links to the file's
  preview and an external URL or tool to its module item, and both pull back as
  links to the wrapper; a kind with no address is left as written, with a
  warning. A pulled link on another Canvas host is now left alone too. It was
  matched on its path alone, so a link to course 42 on another instance became a
  link to this course's own item, and a file there was downloaded from this
  instance under its id. See
  [Link Resolution](docs/architecture.md#link-resolution).
- The user guide and the customisation guide said that re-pushing the modules
  with alerts after a language or label change makes Canvas pick up the new
  labels. It does not: a push writes a page only when its markdown changed, and
  a label change alters no markdown, so that push sent nothing. Both guides now
  say what the theme and table sections already did: a page gets the new labels
  the next time it is pushed after an edit, and `npx course build-glossary`
  works because it rewrites the glossary's markdown. See
  [Language](docs/customisation.md#language).

## 1.8.1 (2026-11-23)

- A fill-in table in a PDF export now has room to write in. A body row whose
  cells are all empty, such as the rows of a trace table for a loop, gets cells
  at least 3.5 cm wide and 8 mm high, in both the generic and the Thomas More
  style. Typst used to size those cells to their padding alone, so the table
  came out a few millimetres across with no room for a pen. A row with any
  content keeps its natural size, so a data table with the odd blank cell
  renders exactly as before, and the DOCX export is unchanged. See
  [Export Styling](docs/export-styling.md#tables).

## 1.8.0 (2026-11-21)

- A new skill, `/upstream-update`, pulls a Coursewright release into a course
  project. `update-from-upstream.sh` settles every file changed on both sides
  whole, usually to upstream, so a course's own edits to a tooling file (an
  extra command, a `package.json` script, an ignore-file entry) vanish without a
  word, and upstream's changes to the protected files never arrive at all. The
  skill reads the release first and predicts each conflict, then runs the script
  and re-applies the dropped hunks rather than restoring whole files. It carries
  template changes into `AGENTS.md`, `context/` and the other protected files,
  fixes what the release's new rules flag in `course/`, runs every check and
  commits at the points approved in its proposal. A bundled script,
  `scripts/upstream-drift.js`, reports the files that still differ from upstream
  outside the protected paths, plus the protected entries upstream's
  `update-from-upstream.conf` has and the local one lacks.

## 1.7.1 (2026-11-04)

- `.node-version` and `.tool-versions` pin Node 26.13.0, the current LTS
  release, and the GitHub Actions workflows run on Node 26, including the deploy
  and course-check workflows a course project inherits. The requirement does not
  change: Node 24 still works, so a course author on 24 need do nothing.

- The dependencies are upgraded to their newest releases, all within the range
  `package.json` allows: `@vscode/vsce` to 4.1.0, eslint to 10.14.0, globals to
  17.14.0, marked to 18.1.3 and turndown to 7.2.5, along with the transitive
  tree. marked's two releases fix parser bugs, so unusual markdown (emphasis
  delimiter runs, lazy lines in a blockquote, link labels) can render
  differently. The pages shipped in `course/` render exactly as before, and a
  page already on Canvas changes only when a push next renders it. Run
  `npm install` after the upstream update, as the update script reminds you to.
  `npm audit` still reports advisories in the Docusaurus build and preview
  toolchain and in eslint and `@vscode/vsce`. `npm audit fix` still resolves the
  Docusaurus ones by nesting an older Docusaurus, and the only fix it offers for
  the other two is a downgrade, so leave it alone.

## 1.7.0 (2026-10-24)

- A push puts the alert icons back when they are gone from Canvas. It used to
  trust `.canvas-sync.json` alone: an icon recorded under the current theme was
  taken to exist, whatever had happened to the file since. So after
  `npx course reset-canvas` followed by a push, without
  `npx course reset-sync-state` in between, or after deleting the
  `/course-icons` folder by hand in Canvas, every callout the push rendered
  pointed at a file that no longer existed and showed a broken image, while
  `status` reported the course in sync. Each run that renders a page, an
  assignment or a discussion now asks Canvas whether every recorded icon is
  still there, one request per icon, and uploads any that Canvas answers is
  gone, recording its new id. If Canvas cannot be asked, for a lapsed token or a
  network fault, the recorded icon is kept and a warning names it, so the push
  goes ahead as it did before.

  Only the pages a push renders pick up the new icons. After `reset-canvas` that
  is every page, because the push creates them all again. After a hand-deleted
  `/course-icons`, a page you have not changed since keeps its broken icon until
  you next edit and push it.

- A selection export puts a page from a module subfolder at the same heading
  level as every other page. A TOC file, a list of paths and `--flagged`, on the
  whole course or with `-m`, all leave out the subfolder's own heading, but the
  page under it kept the extra level it has in a whole-module export. In a PDF,
  a Word document and an `-f md` file alike, such a page came out one level
  below the other pages, under a heading that was never printed: across several
  modules, a third-level heading straight under its module's title. Every page
  of a selection is now a second-level heading under its module, or a
  first-level heading when the selection covers one module. Whole-module and
  whole-course exports are unchanged: they keep the subfolder headings, with the
  pages one level below.

  `/study-pack-build` always exports from a TOC file, and its check pairs the
  raw and the compact pack page by page on those second-level headings, which is
  also where the `verbatim:` prefixes apply. A verbatim page in a subfolder
  escaped both, so the compact pack could condense it without the check
  noticing. Regenerate any study pack whose recipe lists a subfolder page with
  `/study-pack-build`.

- `export -m` and `export-toc -m` take several modules, and take them by number.
  `-m` used to want the one full folder name, so exporting modules 3 to 5 as one
  document meant writing a TOC file. It now takes a folder name as before, a
  number (`-m 03` or `-m 3`), a range (`-m 03-05`) or a comma list (`-m 03,05`),
  and several values in one go (`-m 03 05`), as `sync`, `pull` and `status`
  already did. The modules come out in course order, each once. A range skips a
  missing number; one that matches nothing, an unknown number or name, and a
  number two folders share are errors that name the culprit. Several modules
  export as one document titled after the course, with a first-level heading per
  module and their subfolder headings intact, to
  `exports/<course>-03-04-05.pdf`; one module exports exactly as before. Because
  `-m` now takes several values, `export -m 03-css course/x.md` reads the path
  as a module and stops with `Not a module`, and `export course/x.md -m 03-css`
  stops too, where both used to export the module and drop the path without a
  word. A module and item paths never combined in one export. The VS Code
  extension passes a full folder name and is unaffected.

- `sync -m`, `push -m`, `pull -m` and `status -m` take modules by number too, in
  the forms `export -m` takes: a folder name, a number (`-m 03`), a range
  (`-m 03-05`), a comma list (`-m 03,05`) or several values. `push -m` used to
  take one folder name and no more; it now takes several modules, like the other
  three. A number finds whatever the full folder name would: a module under
  `course/`, one only the sync state remembers, such as a module deleted here,
  and on `sync`, `pull` and `status` a Canvas module not yet pulled. A number or
  range that matches nothing, and a number two folders share, stop the run with
  an error naming it. A full folder name works exactly as before, including the
  refusal when nothing answers to it, so a script or the VS Code extension
  passing one is unaffected.

- `move-module -m`, `rename-module -m`, `delete-module -m`, `new-item -m`,
  `movetomodule-item --to-module` and `build-glossary -m` take a module by
  number. Each used to want the full folder name; `-m 03` or `-m 3` now finds
  the module whose folder starts with 03. These commands act on one module, so a
  range or list that selects more than one (`-m 03-05`, `-m 03,05`) stops with
  `This command takes one module` and names the folders it would have meant, and
  a number two folders share is refused the same way. An unknown name or number
  stops with `Module not found`, as an unknown name always did; `build-glossary`
  now words it that way too, in place of its own
  `Module "…" not found in course/ directory`. A number makes a typo easier to
  commit: `delete-module -m 3 -y` deletes whichever module is number 03, where a
  mistyped name failed. It names the folder it deleted, as it always has, and it
  deletes nothing on Canvas, so a commit brings the module back. `new-item -m`
  and `--to-module` no longer take a path below the module, such as
  `-m 03-css/02-sub`; `-s` and `--to-subsection` name the subfolder. The VS Code
  extension passes a full folder name and is unaffected.

## 1.6.0 (2026-10-24)

- The tutorial's **Setting Up** pages say where Coursewright comes from. **What
  You Need** opened with the four installs and never named the project, and
  **Your Course Project** linked it only as "the Coursewright project page", so
  a visitor reading coursewright.md had to go back to the home page to find the
  GitHub address. **What You Need** now opens with the address and says you get
  Coursewright by copying that project rather than installing it, and **Your
  Course Project** spells the address out in its first step. A course syncing
  this repository to Canvas sees the two pages reported as modified locally
  once.

- The website footer is set in `course.config.yml` instead of
  `docusaurus.config.js`. It used to read "Copyright © 2026" and nothing else,
  and changing it meant editing a file every upstream update overwrites. A new
  `footer:` block takes a notice of your own in one line of markdown (`text`,
  with `{year}` for the year of the build), a Creative Commons licence button
  linking to its deed (`license`, an SPDX identifier such as `CC-BY-NC-SA-4.0`),
  and a "Made with Coursewright" link to the project (`credit`). The buttons
  load from the Creative Commons press-kit mirror rather than shipping with the
  template, because they are Creative Commons trademarks. The footer is the
  website's alone: exports and Canvas do not carry it. The template's
  `course.config.yml` sets `license: CC-BY-NC-SA-4.0` to match
  `course/LICENSE.md`. An existing course keeps its own `course.config.yml`,
  which has no `footer:` block, so its next build shows the same copyright line
  plus the new credit, and no button. To drop the credit, add `footer:` with
  `credit: false`; to show the button, add `license:` with the identifier of the
  licence in your `course/LICENSE.md`.
  [The Site Footer](docs/customisation.md#the-site-footer) has the details.

- `npx course setup` asks for the website footer's notice and licence, after the
  export style. The wizard used to leave the new `footer:` block alone, so the
  one place a course states who wrote it and under which licence had to be found
  and edited by hand. It now offers the current notice as the default (answer
  `none` for no notice) and lets you pick the licence button from the seven
  Creative Commons licences or `none`, with a reminder to keep it in step with
  `course/LICENSE.md`. An entry is written only when your answer changes it, and
  every comment in `course.config.yml` survives. Two new flags answer the
  questions from a script: `--footer <text>` and `--license <id|none>`, which
  stops with an error naming the valid identifiers on anything else. The summary
  line after the run names the licence.

- `npx course setup` writes the course `title`, `tagline`, `language` and
  `theme` at the top level of `course.config.yml` only. It used to rewrite the
  first line that set the key at any indentation, so a course with an active
  `labels:` block that overrides `glossary.title` and sits above the top-level
  `title:` had its glossary heading replaced by the course name, and the course
  name left as it was. Nested keys are now left alone.

## 1.5.4 (2026-10-24)

- The dependencies are upgraded: dotenv to 18, `@vscode/vsce` to 4, and
  everything else to its newest release within the range `package.json` allows.
  `.node-version` and `.tool-versions` pin Node 24.22.1, the newest 24 LTS
  release. No command behaves differently. Run `npm install` after the upstream
  update, as the update script reminds you to, so the project runs on the new
  versions. `npm audit` still reports advisories in the Docusaurus build and
  preview toolchain; they wait on a Docusaurus release, and `npm audit fix`
  resolves them by nesting an older Docusaurus, so leave it alone.

## 1.5.3 (2026-10-02)

- A pull now downloads a file item's binary onto the path its `file_ref` names
  when that path is inside a `_files/` folder under `course/`, and leaves the
  `file_ref` as written. It used to download into the `_files/` beside the
  wrapper, under the Canvas file's name, and repoint the wrapper there. So a
  wrapper in a subfolder that names the module's own folder as
  `../_files/pack.md`, the way `/study-pack-build` writes one, was pointed at a
  second copy in a new `_files/` inside the subfolder, and a `file_ref` into the
  shared `course/_files/` was pointed at a module-local copy. The filename is
  kept too, so a file renamed in Canvas no longer leaves the old copy behind. A
  `file_ref` that leaves `course/` or points outside every `_files/` folder is
  still repointed, because the bytes come from Canvas and could otherwise land
  over a page.

- Pushing a file item whose binary you edited keeps its module item. Canvas
  gives new bytes uploaded under the same name a new file id and repoints the
  module item at it by itself, but a push read the new id as a renamed binary,
  deleted the module item and created another at the end of the module. So every
  edited binary cost its item the id, and with it any `/modules/items/:id` link
  and completion requirement, and the next `status` or `sync` read the move as
  Canvas reordering the module and offered to renumber the local files to match.
  A push now reads the module item after the upload and leaves one Canvas
  already repointed alone. A renamed binary still gets a new module item, now at
  the position the old one held.

## 1.5.2 (2026-10-01)

- A pull no longer rewrites a file item's wrapper that already says what Canvas
  says. A pull that brought down the binary regenerated the wrapper beside it as
  well, so one whose title and `file_ref` had not changed still came back
  normalised: `title: 'Syllabus'` lost its quotes, a file without a final
  newline gained one, keys were reordered and any body was dropped. The wrapper
  is now rewritten only when its title, its type or the path its `file_ref`
  resolves to would read differently. A `file_ref` into the shared
  `course/_files/` folder is still repointed at the module-local copy, as
  before.

- Publishing or unpublishing a module in Canvas no longer makes the file items
  in it read as changed on Canvas. Canvas locks a file when its module is
  unpublished and unlocks it on publish, and each lock moves the file's
  `updated_at`, which a file item's fingerprint hashed. So after one publish
  click the next pull or sync downloaded every binary in the module again and,
  before the entry above, rewrote its wrapper as well. A file item is now
  fingerprinted by the file's `modified_at`, which moves only when the file's
  content is replaced, and the `newest` conflict tiebreak reads the same
  timestamp, so a publish click no longer makes Canvas look newer than a binary
  replaced here.

  The first pull, push or sync after updating re-records the fingerprint of
  every file item in `.canvas-sync.json` and touches nothing else, so expect a
  diff in that file worth committing. A file item whose module was published or
  unpublished since the last sync reads as changed on Canvas that one time, as
  it would have without the update: the publish moved the `updated_at` the old
  fingerprint was taken from.

## 1.5.1 (2026-09-25)

- Tables in PDF and DOCX exports size their columns to their content. A pipe
  table with a row longer than 72 characters took its column widths from the
  dashes in its separator row, which Prettier pads to the widest cell, markup
  and link URLs included: a column of numbers beside a column of links came out
  2% wide, and inline code ran out of its cell. `filter.lua` now resets the
  widths, so Typst sizes the columns and Word autofits the table.

- A table column without explicit alignment is left-aligned in the PDF. It
  inherited the centring of the block pandoc wraps every table in; an explicit
  `:---:` or `---:` still wins.

- The Thomas More style no longer justifies text inside table cells. Its body
  text is justified, and in a narrow cell that stretched the spaces and
  hyphenated words, down to a two-word header split as "Metho-de".

## 1.5.0 (2026-09-18)

- A heading whose text opens with inline code, `` ## `void` `` for instance,
  kept its level in every export, so a page's own sections sat at page level in
  a combined PDF, DOCX or markdown export. The mask that hides code from the
  heading shift blanked the code span along with the rest, and the shift then
  saw no text after the hashes. The mask now decides only whether the hashes are
  real; the text is read from the line itself.

- A new skill, `/study-pack-build`, owns the study packs: one recipe per pack in
  `sources/study-packs/`, the raw export kept in `raw/` next to it, and the
  compact pack the course ships condensed from that export per the skill's
  rulebook. A helper script checks that the compact keeps every heading, every
  code block and every verbatim section, and lists the sections a re-run has to
  re-condense. Packs were raw exports before, 125 to 190 KB each in a course of
  twenty lessons: heavy for a chatbot's context and for a student's free tier.
  `.prettierignore` now covers the recipes and the raw exports.

- `/ai-tutor-build` no longer builds the study packs itself: it proposes them
  and hands the approved proposal to `/study-pack-build`, which skips its own
  approval gate when handed one. The AI module's intro page now says a pack is a
  condensed snapshot of the course.

## 1.4.0 (2026-09-16)

- PDF exports no longer split what reads as one thing. An alert, a code block or
  a table up to half the page's text area, and a list up to a quarter, moves
  whole to the next page instead of breaking; a taller one still breaks, with
  Typst's own guard against a lone first or last line. An alert that does break
  keeps its title with the body; the generic style's H2 rule and both styles'
  H5/H6 labels are sticky like every other heading; and `filter.lua` keeps a
  paragraph that ends in a colon or is at most three words long ("Voorbeeld:",
  "Bijv.") with the code, list, table or alert it introduces. A table taller
  than the page used to run off it, because pandoc wraps every table in a figure
  and Typst does not break figures: it now breaks with its header row repeated.
  The `keep-together` helper in `template.typ` takes a `ratio`, so a forked
  template can tune the threshold. The price is a few more pages, since a block
  that moves whole leaves a gap above the break.

- Heading numbering is off by default, in both export formats and both shipped
  styles; `export.number_headings: true` in `course.config.yml` turns it on.
  Every module or page title that carried a number of its own came out doubled
  ("1. 1. Je eerste website", "5. 5a. CSS"), because `template.typ` numbered
  headings in Typst and `reference.docx` numbered Heading 1-4 natively, and a
  `--flagged` export numbered items "1.0.1." where it drops a subfolder heading.
  With the key on, pandoc's `--number-sections` numbers both formats the same
  way, "1", "1.1". The native numbering is gone from both shipped
  `reference.docx` files; a forked style keeps its own copy and should drop the
  `numPr` from its heading styles too, or the DOCX doubles again with the key
  on. `--var section-numbering=1.1.` still numbers a single PDF run with a Typst
  pattern of your choice.

- The style sample rendered its alerts, link card, attachment and page break as
  literal `::: {...}` text: an earlier Prettier pass had joined every fenced div
  onto one line, which pandoc does not read as a div. The fences are back on
  their own lines and `export-styles/sample.md` is in `.prettierignore`, since
  Prettier's markdown parser has no notion of a fenced div.

- `.github/workflows/release.yml` publishes the GitHub release when a `v*` tag
  is pushed, titled with the version and carrying that version's `CHANGELOG.md`
  section as the notes. Step 5 of the release procedure was the only step with
  no command attached, and both 1.2.0 and 1.3.0 were tagged without a release to
  show for it, so pushing the tag is now the whole of it. It is gated to this
  repository the way `test.yml` is, so a course project that tags its own
  material hears nothing from it. `scripts/changelog-section.js` cuts the
  section out and fails loudly when the changelog has none for the version, and
  `npm test` now checks that the version in `package.json` has a section at all,
  which catches a skipped step 1 before the tag is cut rather than after it is
  public.

## 1.3.0 (2026-09-08)

- The theme comment in the shipped `course.config.yml` pointed at
  `docs/customization.md`; the guide is `docs/customisation.md`. A course made
  from an earlier release keeps its own copy of the file, so fix the path there
  by hand if it bothers you.

- **Course: Check** in the command palette runs `npx course check` in the shared
  terminal, the way **Course: Validate** does. Palette only, like **Course:
  Build Glossary**: no entry in the Course Manager tree or its menus.
  `check-links` has no entry of its own, since Check runs it.

- `npx course check` runs every pre-ship check in one go and exits non-zero
  naming the ones that failed: `validate`; `build-glossary --check` when the
  course keeps a glossary at the default path, skipped and said so when it does
  not, since the glossary command fails without one; `check-links`; and every
  entry of `checks.extra` in `course.config.yml`. Each runs as its own process,
  so one failure does not stop the rest. `npm run hooks:install` installs it as
  a git pre-push hook, and `.github/workflows/course-checks.yml` runs it in
  place of `validate` alone, so a course's CI now covers glossary freshness, the
  plain link check and the course's own extras as well.

- `npx course check-links` reports every relative markdown or image link whose
  target does not exist on disk, under the folders `checks.links.roots` names
  (`course` alone by default) or a repeated `--root`. `validate` resolves the
  links between the items it scans and nothing else, so `course/index.md`,
  `course/LICENSE.md`, a folder nested deeper than a module takes and any
  markdown kept outside `course/` went unchecked; this is the plain filesystem
  check beside it. Code blocks and inline code are ignored, external URLs and
  site-absolute paths are left alone, and the run lists every broken link and
  exits non-zero when there is one.

- `course.config.yml` takes a `checks:` section for the pre-ship checks.
  `links.roots` lists the folders `check-links` scans for broken relative links,
  `course` alone unless a course says otherwise; `extra` lists the subcommands
  `check` runs after its built-in list, so a course that registered a command of
  its own (a games build, say) has it gated by the same command and the same
  pre-push hook without patching the tooling after every update. A value of the
  wrong shape warns and falls back, entry by entry where it can, like every
  other key in the file.

## 1.2.1 (2026-09-08)

- A pipe table pushed to Canvas carries its own styling: collapsed borders, a
  border and padding on every cell, a bold header row on a subtle background
  with a heavier rule under it, and a stripe on every second body row, which is
  the look the preview site has always had. Before, the table went out as bare
  `<table>` markup, and since Canvas strips a `<style>` block and links no
  stylesheet, every cell ran into the next. The two colours are the theme's
  `--cw-border` and `--cw-surface-subtle`, the same tokens the website and the
  PDF export read, so a custom theme now has to define both and is refused with
  an error naming the missing one if it does not. A pull is unchanged: it drops
  the styling and writes a plain pipe table back, column alignment included. A
  page already on Canvas shows the new tables after its next push, which happens
  the next time its file changes.

- The theme section of the customisation guide said that exports and Canvas
  pages pick up a colour change on the next run. Exports do; a Canvas page does
  not, because a push writes a page only when its markdown changed, and a theme
  change alters no markdown. The guide now says a page is recoloured the next
  time it is pushed after an edit.

## 1.2.0 (2026-09-08)

- `npx course validate` warns about a page whose body opens with a level-1
  heading, quoting the line it found. The frontmatter title is the page heading
  in every output: Canvas renders its own page name above the body, Docusaurus
  synthesises an H1 from the title, and both exporters write it as the per-page
  heading. A body that starts with `# Introduction` therefore shows the title
  twice, and the fix is to delete the line and open the first section with `##`.
  Like the other warnings it never fails the run, because the page renders and
  pushes either way.

- Every item in a PDF, Word or markdown export opens with a heading built from
  its frontmatter title, emoji included, whatever the body starts with. Before,
  a leading heading in the body supplied the chapter heading instead, so a page
  whose title carried an emoji printed an emoji-free heading while a file or an
  external-URL item printed one, and the two disagreed inside the same document.
  A page that still opens with `#` now prints its title twice, and
  `npx course validate` names those pages.

- **Course: New Item** and `npx course new-item` write the frontmatter and
  nothing else. The `# Name` line they used to put under it repeated the title,
  which the preview site, Canvas and both exports already show as the page
  heading, so deleting it was the first edit an author made in every new file.

- **Course: Merge Items** and `npx course merge-items` introduce the merged-in
  body with the source item's title as a `##` heading, taken from its
  frontmatter or, failing that, from its filename. The source's own `# Title`
  used to travel along inside its body and marked where the appended material
  began; with no H1 in a page body that seam went to the bin with the source
  file, leaving two pages' prose to run together under one title. Level 2
  because level 1 is the page heading and comes from the target's frontmatter.
  An empty body on either side is left out rather than padded with blank lines,
  so merging a page that was still only frontmatter appends its heading alone.

- `npx course setup` recognises the shipped course home by its frontmatter title
  as well as by the H1 that older copies carry, and the two course-home
  templates it installs put the welcome in the title (`title: Welcome`,
  `title: Welkom`) with no heading in the body. The frontmatter title is the
  page heading in every output now, so the landing page this project publishes
  as its own site carries no `# Title`, while the check deciding whether
  `course/index.md` is still that page read nothing else. `course/` is a
  protected directory in `update-from-upstream.sh`, so a course project that
  pulls this release keeps the landing page it already had: the H1 form stays
  recognised for exactly those copies, which are the ones that still need the
  replacement offer.

- The tutorial module and this project's own landing page no longer repeat their
  title as the first line of the body. On the published site each page heading
  now carries the page-type emoji its title has always had, and in a PDF, Word
  or markdown export the chapter headings match the sidebar instead of dropping
  the sign. The landing page keeps its headline as its title, with
  `sidebar_label: Coursewright` so the sidebar entry stays short, and the
  licence page gains the title it never had. A course syncing this repository to
  Canvas sees every tutorial page reported as modified locally once, because the
  fingerprint covers the whole file.

## 1.1.1 (2026-09-01)

- **Course: New Item** and `npx course new-item` create a discussion. The list
  of types the two offer was five long while push and pull handled eight, so the
  one content type they left out was the one a course actually writes: a
  discussion had to be hand-written or copied off another file and edited. It
  now sits second in the list, after an assignment, and scaffolds the same shape
  a page does — a title, `canvas_type: discussion` and a heading.
  `discussion_type`, `require_initial_post` and the two dates stay optional and
  are added by hand, because a value nobody chose written into a new file reads
  exactly like one that was.

- A discussion row in the Course Manager tree offers the same right-click menu a
  page row does: **Rename Item**, **Move Item**, **Move Item to Module**,
  **Delete Item** and **Export Item**. The clauses gating those five were
  written when a discussion was sync-only and never widened, so the row carried
  nothing but **Open in Canvas** — and the tree could now create a discussion it
  could not then rename or delete. The CLI behind all five was never the
  problem: it reads files by name whatever type they declare, which is why the
  same commands have always worked on a discussion from the command palette.
  Merge is unchanged and stays pages and assignments only.

## 1.1.0 (2026-09-01)

- A file reused across modules gets a home: `course/_files/`, a shared assets
  folder at the root of the course tree, with subfolders welcome
  (`course/_files/aias/`). Reference it from a module page as `../_files/…` and
  from a page inside a subfolder as `../../_files/…`; the preview, both exports,
  `validate` and the Canvas sync all resolve it, one upload and one Canvas file
  however many pages embed it. On Canvas such a file lands in a `shared/` folder
  mirroring the tree under `course/_files/`, taken from the file's own path
  rather than from whichever module's page happened to push first — the old rule
  left a re-upload triggered from another module in another folder, where
  overwrite-on-name could not see the previous file, so Canvas minted a new id
  and stranded the old file beyond any prune. Pull preserves shared files but
  never creates one: a binary first met on Canvas still lands in the referencing
  module's own `_files/`.

- `npx course validate` reads the `_files/` folders themselves, which nothing
  else does: the scanner skips `_`-prefixed names, sync knows a binary only once
  markdown references it, and prune reads only `state.files` rows, so what sits
  in a `_files/` folder unreferenced is invisible to every command. Two new
  warnings, neither of which fails the run: a binary no markdown references (a
  pull once left twelve orphaned alert icons that way, and nothing could ever
  notice them), and a group of byte-identical copies in more than one `_files/`
  folder, which one shared file under `course/_files/` would replace.

## 1.0.3 (2026-09-01)

- A pull no longer downloads the alert icons into a module's `_files/`. The scan
  for embedded binaries reads the raw Canvas HTML, so it saw the icon `<img>` in
  every alert title — the one thing the markdown conversion throws away — and
  the guard against that was a list of the icon ids the sync state currently
  holds. That list is empty on a first pull, holds the wrong generation for a
  page not pushed since a theme change, and can never hold the ids in content
  copied from another Canvas course, so each of those wrote a set of SVGs
  nothing would ever reference or clean up: no markdown names them, no
  `state.files` row records them, and the scanner does not look inside
  `_files/`. The icons are now recognised by their place in the markup instead.
  Copies already on disk are not removed; delete them by hand, and note that a
  foreign-course one is the only thing in `_files/` with no row of its own.

- The alert icons upload under their own names again, so re-uploading them
  replaces the six in the Canvas `/course-icons` folder instead of adding six
  more. The theme-coloured copy went up from a temp file whose name carried the
  process id, and Canvas matches `on_duplicate=overwrite` on the name, so only a
  run that happened to draw the same pid ever matched. Every other run orphaned
  the previous six — still referenced by every page not pushed since — and left
  `course-icon-20452-info.svg` and its siblings in the author's own Files area.
  The run's uniqueness moved to the temp directory, where it costs nothing.
  Uploads from earlier versions are not cleaned up; delete them from the Canvas
  Files area if you want them gone.

## 1.0.2 (2026-08-31)

- Frontmatter is written with the emoji intact. `gray-matter` bundles a js-yaml
  3 of its own, whose dumper walks a string by UTF-16 code unit, so a page
  pulled from Canvas with an emoji in its title landed on disk as
  `title: "\U0001F3E5 Afwezig"`. Nothing was lost — every parser reads the
  escape back — but the file was unreadable, its diffs were noise, and the
  Course Manager tree showed the escape where the icon should be. Every
  frontmatter write now dumps through the top-level js-yaml, `new-item`,
  `rename-item`, `split-item` and `merge-items` included. Files already on disk
  keep their escapes until something rewrites them.

## 1.0.1 (2026-08-31)

- The course home page leads with the tutorial module. Its **Start Here** list
  opened by sending a first-time visitor back out to the documentation on
  GitHub, while the module the site exists to show off was a tip halfway up the
  page. The module is the first entry now, the tip shrinks to a nudge, and
  `docs/first-course.md` follows as the same path in one page.

- The tutorial module now starts from a computer with nothing installed. A
  **Setting Up** subsection covers VS Code, Node.js, git and a GitHub account,
  then **Use this template**, `git clone` and `npm install`, so a reader who
  lands on the module can follow it through instead of being sent to the
  documentation for the first half. The old **VS Code** page moves in as **The
  Course Manager** and keeps the extension install and the panel tour.
  `docs/first-course.md` is unchanged and remains the same path as one page,
  with the per-system detail the module links out to.

- The emoji legend in the writing-style guides gains `🔑` for a solution page,
  in all four language variants. Courses that publish worked solutions were
  already using it and each picked their own marker.

- Prettier leaves `.canvas-sync.json` alone. `lib/sync/state.js` writes that
  file, and `JSON.stringify` does not lay out a single-element array the way
  Prettier would, so every sync left a course repository failing
  `npm run format:check` on a file nobody had edited by hand. Running Prettier
  over it held only until the next sync.

- The tooling's own test workflow no longer runs in course projects. Every
  project created from the template inherited `.github/workflows/test.yml`, and
  it ran the template-only suite: the checks that read the README, the course
  home page and the two guides in `context/`, every one of which a course author
  is told to replace. The result was failure mail about a workflow the author
  never wrote. Both of its jobs are now guarded on the repository name, so a
  fork of the tooling keeps its CI while a course skips it.

- A pull no longer writes markdown the preview cannot build. Text a Canvas page
  held as `&lt;tel nr&gt;` came back as a bare `<tel nr>`, which MDX reads as an
  unclosed tag, so `npm run build` failed on a page the author never wrote. The
  same escape fixes the push: unescaped, that text went back to Canvas as markup
  and the words disappeared from the page. A spaced comparison like `a < b` is
  left alone, since MDX only starts a tag on a non-space.

- `npm test` no longer fails in a course project that has synced with Canvas.
  One test of `merge-items` reached past its own fixture and loaded the
  project's real `.canvas-sync.json`, where the mismatch guard refused it for
  describing a different course than the test's fake credentials. The command
  itself was never affected; only the test read the wrong file.

- Generated folder and file names are capped at 60 characters, cut on a word
  boundary. A Canvas title can be a whole sentence — a text header telling the
  author what to put in the module is a real example — and uncapped it became a
  folder name of nearly 200 characters. Two of those nested under `course/`
  carried a course past Windows' 260-character path limit, where `git clone`
  fails outright and the repository cannot be checked out on Windows at all.
  Only newly generated names are affected; nothing already on disk is renamed.

- A `Course checks` workflow takes its place in a course project, running
  `npx course validate` and `npm run build` on every push. It reports on the
  material rather than on the tooling, and unlike the Pages deploy it runs on
  every branch and without Pages being switched on, so a page that cannot
  compile is caught where it was written rather than at a deploy the project may
  not reach for months.

## 1.0.0 (2026-08-30)

First public release. Write your course as markdown, preview it as a Docusaurus
site, sync it two ways with Canvas LMS, export it to PDF and Word, and pull
later improvements to the tooling into your project without touching a line of
your course. Ships with a VS Code extension, a set of AI skills for lesson
design and quality checks, and a tutorial module that doubles as the demo site
at [coursewright.md](https://coursewright.md/).
