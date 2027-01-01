# Coursewright

Write your course in markdown, in your own editor, with git underneath. Publish
it as a website for your students, hand it out as a styled PDF or DOCX, or sync
it straight into Canvas LMS, whichever you need. Bundled AI skills pitch in on
lesson design, module building and proofreading when you ask. Both the AI and
Canvas are optional: your course is plain files, and it works without either.

Course material tends to live wherever it was last edited: an LMS editor, a Word
file, a slide deck. Maintaining a whole course that way means losing history,
search and replace, and any review of changes before students see them.
Coursewright moves the source of truth to plain markdown files on your computer,
and every output is built from that one source: the website, the handout, the
Canvas modules.

The suggested workflow has a didactic backbone: backward design and constructive
alignment. Learning goals come first, then the assessment that evidences them,
then the lessons; the skills read that chain from one file, check your material
against it, and a retro folds what happened in class back into next year's plan.
It is a proven base that never becomes a straitjacket: every structure is a
default your own conventions override. The reasoning is in
[didactic foundations](docs/didactics.md).

## Requirements

- **[Node.js](https://nodejs.org/) 24 or later**, for everything. Take the
  version the site marks LTS, which is 26 at the start of 2027.
- **[git](https://git-scm.com/downloads)**, any version, for the history of the
  course and for GitHub. Without git you can still write, preview, export and
  `push` to Canvas, but a `sync` or a `pull` then writes nothing into the
  course.
- **[pandoc](https://pandoc.org/installing.html) 3.8 or later**, only for an
  export to PDF or Word, and
  **[Typst](https://github.com/typst/typst#installation)** only for a PDF. The
  exports are tested with Typst 0.15; an older one is not refused.
- **[VS Code](https://code.visualstudio.com/) 1.93 or later**, only for the
  Course Manager panel. Any editor and a terminal do the same work.

A course takes about 300 MB, nearly all of it in `node_modules/`, and installing
one needs the network. Canvas and GitHub accounts are only for publishing there.

**Windows and Linux** are tested on every change, on the newest Windows and
Ubuntu that GitHub Actions offers: the commands, the website, the VS Code
extension, the PDF and Word exports, and a course made from the packed release.
Those runs use Node 26, and Node 24 once more on Linux. **macOS** has no such
run: Coursewright is written on a Mac, and the checks before a release are run
there by hand. Nothing else is tested. On Windows, PowerShell may refuse the
first command you type;
[Troubleshooting](docs/troubleshooting.md#running-scripts-is-disabled-on-this-system)
has the way round it.

## What You Get

- **Your own tools.** Write in VS Code or any editor, keep everything in git,
  and review every change before it goes live.
- **Instant preview, publishable.** A local website
  ([Docusaurus](https://docusaurus.io/)) shows your course as you write, in the
  same structure students will see. One GitHub setting
  [publishes it](docs/hosting.md) as a public course website, and any static
  host can serve the same build. The tool's own site,
  [coursewright.md](https://coursewright.md/), is the built-in tutorial module
  published this way.
- **PDF and DOCX export.** Hand out a styled course text or a single chapter,
  with your institution's branding. See [exporting](docs/exporting.md).
- **A VS Code extension.** Every command is reachable from the sidebar or the
  command palette, so daily work needs no terminal. The two destructive ones and
  the glossary builder are palette-only, kept out of the tree so no stray click
  can start them. What the panel does not reach is flags, not commands.
- **One-command Canvas sync.** `npx coursewright sync` reconciles modules,
  pages, assignments, discussions and files with
  [Canvas LMS](https://www.instructure.com/canvas) in both directions, and
  deletes nothing unless you ask. `push` and `pull` are the same run with the
  direction pinned, and `status` shows what a sync would do without doing it.
- **AI-assisted authoring on didactically sound foundations.** Bundled skills
  help design lessons, build student modules, generate Canvas quizzes,
  proofread, and check course consistency, with any AI coding agent that reads
  `AGENTS.md`. The [lesson workflow](docs/lesson-workflow.md) shows how they
  chain from idea to published module.
- **A dependency that updates like any other.** Your course repository holds
  your course and a `package.json` that names Coursewright; a new release is an
  `npm install` and an `npx coursewright upgrade`, and never touches your
  content.

## Four Parts

Coursewright is four products, all built and released from this repository:

- **The engine**, the npm package `coursewright`: the `coursewright` command,
  the website, the exports and the Canvas sync, with the themes, export styles,
  templates and these docs. A course installs it as a dependency, and runs it as
  `npx coursewright`.
- **The starter**, what a new course starts from: a tutorial module, the two
  guides your AI assistant writes from, the workflows that check and publish the
  course, and a `package.json` that installs the engine. It ships inside the
  engine, and `npx coursewright new` makes a course from it. From 2.0.0 on it is
  a template repository on GitHub as well, for an author who would rather
  [start there](docs/git-and-github.md#starting-from-the-template-repository).
- **The VS Code extension**, Course Manager: a sidebar and command palette for
  every command, as a download,
  [`coursewright.vsix`](https://coursewright.md/download/coursewright.vsix). It
  is on neither the Visual Studio Marketplace nor Open VSX.
- **The skills**, packaged workflows for AI coding agents: lesson design, module
  building, proofreading, quizzes. They ship inside the engine and
  `npx coursewright skills install` copies them into your course; Claude Code
  users can also install them as a plugin, with
  `/plugin marketplace add lars-derichter/coursewright` and
  `/plugin install coursewright@coursewright`. See
  [AI assistants](docs/ai-assistants.md#installing-the-skills).

A course made from the 1.x template, before 2.0, holds its own copy of all four
and goes on working as it is. Moving it to 2.0 is a migration, which
[Migrating a 1.x Course to Coursewright 2](docs/migrating-to-2.md) describes,
and until then its `update-from-upstream.sh` must not be run again:
[Updating Your Project](docs/updating-your-project.md#a-course-made-from-the-1x-template)
says why.

## What It Does Not Do

Worth knowing before you commit a semester to it. Every entry here is about the
Canvas sync, because that is where the surprises live; the website and the
export have far less small print, and [limitations](docs/limitations.md) opens
with their short list.

- **Not every type syncs as content.** Pages, assignments, discussions and files
  live in your markdown and are rebuilt from it. A quiz and an external tool
  (LTI) sync as references: the file says which Canvas object goes where in a
  module, and push never creates or changes the object itself.
- **Quiz questions never sync.** A bundled skill generates a QTI package you
  import into Canvas by hand, once, in one direction.
- **A push makes your markdown win.** It reconciles a module item by item, so
  anything you added by hand in Canvas stays where it is. But a Canvas object
  whose type and title match a local file is claimed by that file, and from then
  on the file decides what it holds.
- **The folder layout is a contract**: one folder per module, one level of
  nesting, numbered prefixes.
- **Nothing merges two versions of one item.** A sync decides which side wins
  and writes that copy whole; it never blends the two. Git is the undo, which is
  why a local file holding uncommitted work is never written over, and only
  `pull --force` overrides that.

The full list, with what to do instead, is in
[limitations](docs/limitations.md). Before pointing it at a course that already
has content, read [backups](docs/backups.md).

## Who It's For

Lecturers and teaching teams who want course material in files, folders and
version control, whatever it ends up published to: a course website, a printed
reader, Canvas, or all three. You don't need to be technical:
[your first course](docs/first-course.md) starts from a computer with nothing
installed, and there is a [git and GitHub guide](docs/git-and-github.md) for
complete beginners. Day to day, `course/`, `sources/`, `context/`,
`evaluations/` and `README.md` are the folders and files you edit; the tooling
stays in `node_modules/`.

## Quick Start

**New to this?** [Your first course, step by step](docs/first-course.md) goes
from a computer with nothing installed to a published course, assuming no
experience with VS Code, the terminal, or git.

The short version, if you have done this sort of thing before:

1. With [Node.js and git](#requirements) installed, go to the folder where you
   keep your work and make the course:

   ```bash
   npx coursewright@beta new my-course
   ```

   During the 2.0 beta that is the command; from 2.0.0 on it is
   `npx coursewright@latest new my-course`. It writes the course into
   `my-course/`, starts its git history, installs Coursewright in it, and offers
   to run the setup wizard, which asks for the language, the name and the look
   (see [customisation](docs/customisation.md)). No GitHub account needed.

2. Preview it, tutorial module included, at `localhost:3000`:

   ```bash
   cd my-course
   npm start
   ```

3. Open `my-course` in VS Code and install the Coursewright extension
   ([where to get it and how](docs/first-course.md#6-install-the-course-manager)).
   A book icon appears in the activity bar: the Course Manager panel, which is
   where the rest of this happens by clicking.
4. Commit the course, and
   [put it on GitHub](docs/git-and-github.md#putting-the-course-on-github) when
   you want it there.
5. Publish, to whichever of the three targets you need:
   - **Website**: switch on [GitHub Pages](docs/hosting.md); publishing is one
     setting of the repository on GitHub.
   - **PDF or Word**: [export](docs/exporting.md) an item, a module, or the
     whole course.
   - **Canvas**: back up the Canvas course ([how](docs/backups.md)), connect it
     with `npx coursewright init` ([Canvas setup](docs/canvas-setup.md)), and
     push your first module.

## Documentation

The [docs folder](docs/README.md) has the full map. It ships inside the package,
so a course that has run `npm install` holds the docs of the version it
installed in `node_modules/coursewright/docs/`. Start with:

- [The built-in tutorial module](https://coursewright.md/): the tool's own
  course, a guided walk through the sidebar and the three publish routes, and a
  live example of every content type; every new course starts with a copy of it
  in `course/01-getting-started/`
- [Your first course](docs/first-course.md): the complete beginner walkthrough,
  from installing nothing to a published module
- [VS Code extension](docs/vscode.md): the Course Manager panel and command
  palette reference
- [User guide](docs/user-guide.md): course structure and every daily command
- [CLI reference](docs/cli-reference.md): every command and flag, and the npm
  scripts
- [Markdown guide](docs/markdown.md): supported syntax, links, and alerts
- [Hosting](docs/hosting.md): the course website on GitHub Pages
- [Exporting](docs/exporting.md): PDF, DOCX and markdown handouts and course
  texts
- [Canvas setup](docs/canvas-setup.md): connecting a Canvas course
- [Limitations](docs/limitations.md): what the tool does not do
- [Backups](docs/backups.md): protecting a Canvas course before you sync
- [Customisation](docs/customisation.md): README, language, branding, and
  licence
- [AI assistants](docs/ai-assistants.md): the bundled skills and how to add your
  own
- [Didactic foundations](docs/didactics.md): the course-design ideas the
  workflow is built on
- [Troubleshooting](docs/troubleshooting.md): common issues and fixes

## Support

Coursewright is free and stays free. If it saved you a week of clicking through
an LMS editor, you can
[buy me a coffee](https://buymeacoffee.com/larsderichter). Full disclosure: I
never drink coffee, so it'll go to tea, mostly ginger.

## Licensing

- **Tooling** (CLI, libraries, site, VS Code extension): [MIT](LICENSE). Free to
  use, change and redistribute, as long as the copyright notice travels with it.
- **Course content** (the tutorial and the starter's `course/`):
  [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) by
  default, as `starter/course/LICENSE.md` in the repository declares. Content
  you write in your own course is yours to license as you wish.
- **Borrowed assets** (the alert icons, the extension's icon and a logo on the
  home page): each under its own licence, see [THIRD-PARTY.md](THIRD-PARTY.md).

## Contributing

Bug reports, ideas and pull requests are welcome: see the
[contributing guide](docs/contributing.md) and the
[ideas list](docs/roadmap.md). Taking part means following the
[code of conduct](https://github.com/lars-derichter/coursewright/blob/main/CODE_OF_CONDUCT.md);
security problems have their own
[private reporting route](https://github.com/lars-derichter/coursewright/blob/main/SECURITY.md).
