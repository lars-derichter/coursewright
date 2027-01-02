# Troubleshooting

Common issues and how to resolve them, grouped by where they bite: the first
steps, the commands themselves, the website, the exports, the Canvas sync, and
the AI assistants.

## Getting Started

### The Wrong Version of Node.js

Coursewright needs Node.js 24 or later, and `node --version` says which one
answers in your terminal. With an older one, `npm` warns and installs all the
same:

```text
npm warn EBADENGINE Unsupported engine {
npm warn EBADENGINE   package: 'coursewright@2.0.0-beta.1',
npm warn EBADENGINE   required: { node: '>=24.0.0' },
npm warn EBADENGINE   current: { node: 'v22.24.0', npm: '10.9.11' }
npm warn EBADENGINE }
```

Every command then says which version it needs and stops, before it does
anything:

```text
Coursewright needs Node.js 24 or later, and this is Node.js 22.24.0.
Install the LTS version from https://nodejs.org/, open a new terminal and
run the command again. `node --version` says which one answers there.
```

Install the LTS version from [nodejs.org](https://nodejs.org/), open a new
terminal, and check `node --version` again. When it still names the old one, two
copies are installed and the old one comes first on the PATH: `where.exe node`
on Windows, or `which -a node` on macOS and Linux, lists them in order. Then run
`npm install` in the course folder once more.

### "Running Scripts Is Disabled on This System"

PowerShell on a fresh Windows refuses `npx` and `npm`, the first command of a
new course included, and no command runs:

```text
npx : File C:\Program Files\nodejs\npx.ps1 cannot be loaded because running scripts is disabled on this system.
```

Node.js installs each of the two in several forms, and PowerShell picks the
script, `npx.ps1`, while its execution policy on a fresh Windows allows no
scripts at all. Nothing is wrong with the installation. Three ways round it:

- **Type `npx.cmd` and `npm.cmd`** instead of `npx` and `npm`:
  `npx.cmd coursewright validate`, `npm.cmd install`. It is the same program
  without the script, and it is what the Course Manager types. That changes
  nothing on your computer, and you do it for every command.
- **Use a Command Prompt or a Git Bash terminal**, where `npx` works as it is.
- **Allow scripts for your own account**, once:

  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```

  It needs no administrator. From then on PowerShell runs scripts that are on
  your computer, and a script downloaded from the internet only when it carries
  a trusted signature. That goes for every script, not for `npm` alone, so it is
  your call. On a computer your institution manages, its own policy can win from
  yours; use the `.cmd` names there.

### "Could Not Determine Executable to Run"

```text
npm error could not determine executable to run
```

That is the answer to `npx course` outside a course, and in a course before
`npm install`. The command is `npx coursewright`: the name `course` on npm is
somebody else's package, which has no command in it today. If `npx course` ever
asks to install a package named `course` instead, answer `n`.

### `npx coursewright` Asks to Install a Package

```text
Need to install the following packages:
coursewright@2.0.0-beta.1
Ok to proceed? (y)
```

With `npx coursewright@beta new` that is how it goes the first time, and the
answer is yes. In the folder of a course it means that `npm install` has not run
there yet, or that the terminal is in another folder. Answer `n`, go to the
course folder, and run `npm install`.

### "No Coursewright Project Here"

```text
No Coursewright project here: no course.config.yml in C:\Users\you\Documents or any folder above it. Run the command from inside your course project, the folder that holds course.config.yml and course/.
```

The terminal is not in the course. In VS Code, choose **File > Open Folder...**
and open the course folder itself, not the one above it; a new terminal then
starts there. In a terminal of your own, `cd` to it. Only `new`, `migrate` and
`paths` run outside a course.

### "Something Is Already Running on Port 3000"

Usually that something is a preview you started earlier, in another terminal or
from the Course Manager panel: go there and press **Ctrl+C**, or use the one
that is running. In a terminal, `npm start` names the program that has the port
and asks:

```text
[WARNING] Something is already running on port 3000. Probably:
```

Answer `y` and the preview takes the next free port. To choose one yourself, run
`npm start -- --port 3001`; for the panel, set `coursewright.previewPort` in VS
Code's settings.

### `npm install` Reports Vulnerabilities

`npm install` ends with a count of vulnerabilities, some of them marked
critical, and mostly with this advice:

```text
To address all issues (including breaking changes), run:
  npm audit fix --force
```

The count is expected, on a first install and on every later one. Never run that
command.

What npm counts are published reports of weak spots in packages, whether or not
your course uses the weak spot. These are in the tools that build the website
and run the live preview on your own computer: Docusaurus and what it depends
on. The site your students read is static files and runs none of that code. The
count goes up and down as reports are published, without anything changing in
your course. Every Coursewright release checks the list, and
[Known Dependency Advisories](contributing.md#known-dependency-advisories)
records the ones a release accepts and what each reaches.

`npm audit fix --force` can only get rid of them by replacing or downgrading
packages the course runs on, Coursewright itself among them, and that can leave
the course without a working `coursewright` command or website build. If it has
already run, put both files it changes back and install again:

```bash
git restore package.json package-lock.json
npm install
```

A course you have not committed yet has nothing to restore: make it again with
`npx coursewright new`.

### `npm install` Warns About Install Scripts

```text
npm warn install-scripts 1 package has install scripts not yet covered by allowScripts:
```

Some packages run a script of their own while they are installed. npm 11 names
the ones you have not approved, one or two of them by the system you are on, and
runs them; npm 12 says they "had install scripts blocked" and does not. A course
needs none of what it names, `core-js` and, on some Macs, `fsevents`: the
commands, the preview and the website work without them. There is nothing to
approve. The same goes for a line that starts with `npm warn deprecated`, which
is for the makers of a package and not for you.

## Running the Commands

### "no module named" and "Module not found"

What `--module` (`-m`) takes is the folder name under `course/`, numeric prefix
included, or the number alone (`-m 01`), not the title Canvas shows. `sync`,
`push`, `pull`, `status`, `export` and `export-toc` also take a range or a list.
The module commands, `new-item` and `build-glossary` act on one module, so they
refuse a range or list that selects more than one with
`This command takes one module`; `movetomodule-item --to-module` takes the same
forms as their `-m`. Three messages come back for the same typo, because three
sets of commands answer the question differently:

```text
[status] Error: no module named 01-introduction. Nothing under course/ and nothing in the Canvas course answers to it.
[push] Error: no module folder named 01-introduction under course/.
[new-item] Error: Module not found: 01-introduction
```

A number or range that matches no module is caught before any of that, by every
command that takes one, as `Module not found: 09` or `No module in range 09-11`.

`sync`, `pull` and `status` read both sides, so they accept a module that exists
only in Canvas and only refuse a name neither side answers to. Push writes from
the tree alone, so a folder is all it will take. The item and module commands
never read Canvas either. All of them exit non-zero rather than reporting a
clean course. Run `ls course/` for the names.

### A Command in a Folder with `&` in Its Name Does Not Start

On Windows, in a course whose folder has an `&`, a `^` or a `;` anywhere in its
path, such as `C:\Users\you\R&D\course-databases`, no `npx coursewright` command
and no `npm start` begins. With an `&` the answer is a line like this one, for
what follows the `&`:

```text
'D' is not recognized as an internal or external command,
```

npm starts Coursewright through a small launcher of its own that reads its
folder without quotes, so Windows takes the `&` for the end of one command and
the start of the next. Nothing in the course is wrong. Rename the folder or move
the course to one without those three characters; `npx coursewright new` refuses
to make a course in such a folder for that reason. The Course Manager panel says
the same when it would have to type a command there.

### "is not recognized as an internal or external command"

On Windows, `npx coursewright` in a project folder named `R&D course` answers
with this, then with an `Error: Cannot find module` from Node, and Coursewright
does not run:

```text
'D' is not recognized as an internal or external command,
operable program or batch file.
```

The word in front is a piece of the folder's name. npm starts Coursewright
through a launcher of its own, `node_modules\.bin\coursewright.cmd`, which reads
the folder it is in without quotes. Three characters stop it, in the name of the
project folder or of any folder above it, in PowerShell and the Command Prompt
alike:

- An `&` ends the name there, and Windows runs what follows as a command. That
  is the message above, and with the name of a program behind the `&` that
  program runs.
- A `^` is dropped, so the message is `Cannot find module`, with a path your
  project is not in.
- A `;` ends the folder on npm's search path. Then it is `coursewright` that is
  not recognized, and npm warns that the path contains a delimiter.

Rename the folder or move the project to one without these characters. Spaces,
parentheses and accented letters are fine.

The way npm starts it changes one kind of argument too. A text between two `%`
signs with a `:` and a `=` in it, such as `%OS:W=w%`, is how Windows writes a
variable with a part replaced, and where a variable of that name exists it fills
that in on the way: a search for `%OS:W=w%` looks for `windows_NT`. There is no
way to pass such a text, so search for a part of it, without the `%` signs.

The Course Manager types nothing in either case and says why.

### "got no answer"

An interactive command asked a question and the input stream ended before an
answer arrived: a pipe that ran dry, `< /dev/null`, a CI step, an editor task
with no terminal, or an AI assistant driving the CLI. The message names the
question, the command and the flags that answer for you.

```text
[new-item] Error: "Item type (page/assignment/discussion/url/subsection/file)" got no answer: the input stream ended before one arrived. Run `npx coursewright new-item` in a terminal, or pass --module and --type to answer from flags.
```

Run it in a terminal, or pass the flags it names. The run exits non-zero rather
than reporting a success it never had. A destructive question behaves the other
way round on purpose: `reset-canvas`, a prune and `pull --force` all read
silence as "no" and cancel. For `reset-canvas` in a script, pass
`--confirm-course` with the name of the course.

### "the frontmatter is not valid YAML"

The block between the two `---` lines at the top of a page has a mistake in it,
so nothing in it can be read: not the title, not whether the page is published.
The message names the file, the line and, where it can tell, the fix:

```text
✗ 02-loops/01-while.md:2: the frontmatter is not valid YAML (incomplete explicit mapping pair; a key node is missed; or followed by a non-tabulated empty line). Put the value of `title` in quotes: `title: "Loops: a first look"`.
```

A colon followed by a space inside a value is the usual cause, then a quotation
mark or a bracket that is opened and not closed, and a missing closing `---`. A
block without a single `key: value` line, such as `title:Loops` without the
space, gets a message of its own: "the frontmatter holds no `key: value` line".

Until it is fixed, `validate` and `check` fail on the file, and `sync`, `push`,
`pull`, `status`, `build`, `preview` and the exports stop before they do
anything, naming every such file at once. A sync limited to other modules with
`-m` goes on and warns. Correct the line, then run `npx coursewright validate`.

### "Is Installed, and This Course Asks For"

```text
[check] managed files: Coursewright 2.0.0 is installed, and this course asks for 2.1.0 (package-lock.json). Run `npm install`.
```

Somebody updated the course and you pulled the commit, but the packages on your
computer are still the older ones. Run `npm install` and try again. `check` goes
on with the older version; `upgrade` and `skills install` refuse, because they
would undo the update. See
[Moving to a New Version](updating-your-project.md#moving-to-a-new-version).

## The Website

### Build Fails with Broken Links

The site is configured to fail the build on a broken internal link
(`onBrokenLinks: 'throw'` in the configuration Coursewright provides), in the
local build and in the deploy alike. Check that all relative `.md` links point
to existing files. `npm run build` shows the exact error location and catches
before a push what would otherwise stop the deploy.

A link to a page that is there fails the same way when that page says
`draft: true`. Docusaurus leaves a draft out of a built site, so the link leads
nowhere there, while the preview shows the page and the link works.
`npx coursewright validate` names such a link before the build does. Take
`draft: true` out of the page, take the link away, or write `published: false`
in its place: the page stays off the website and a link to it keeps its words
and loses its address. See
[What the Site Publishes](hosting.md#what-the-site-publishes).

A link that you put right builds the next time: add the file it leads to, or
correct the address, and run `npm run build` again. An open preview reads which
files are there when it starts, so a page that links to a file you added since,
or to a page whose `slug` you changed, can show the old address until you
restart the preview or edit that page.

### Node.js Warns About `localStorage`

```text
(node:80069) ExperimentalWarning: localStorage is not available because --localstorage-file was not provided.
```

Node.js 26 prints this line in every build, in one that passes as well, and it
changes nothing in the website. Docusaurus sets it off while it renders the
pages. When the build stops, the cause is in the lines that start with `[ERROR]`
and not in this one.

### "Gives Away What Should Not Be on It"

`npx coursewright build` searches the website it built, and stops when it finds
something there that no visitor should see:

```text
[build] Error: the website was built, but it gives away what should not be on it. Do not publish /Users/sam/course-databases/build:
  index.html holds the contents of the unpublished page 02-joins/04-answers.md
  assets/js/main.ca05f1cf.js names the unpublished page 02-joins/04-answers.md
  assets/js/main.ca05f1cf.js names the folder of this machine /Users/sam/course-databases
```

The site is still in `build/`, so you can open the file it names, but do not put
it online. A deploy that stops here leaves the site that is online as it was.
What to do depends on your course:

- **It has a `docusaurus.config.js`.** The configuration is the likely cause.
  Start it from `createConfig`, as
  [Customisation](customisation.md#the-packages-api) shows, which keeps the
  unpublished pages and the folders out. If it does already, look at what you
  added: everything under `themeConfig` and `customFields` is public, so a path
  or a folder has to go from there.
- **It has components or plugins of its own.** One of them may write the path of
  a page or a folder into the site. Take that out.
- **It has neither.** Then Docusaurus writes its files in a way this version of
  Coursewright does not know, most likely since an update. Go back to the
  `package-lock.json` of your last good build (`git restore package-lock.json`
  when you have not committed the new one, then `npm ci`), and
  [report it](https://github.com/lars-derichter/coursewright/issues) with the
  lines above.
- **The page may be seen.** Publish it, and the build goes through.
- **You read every line, and all of it may be seen.** A path that gives nothing
  away, for one, in a site whose configuration you cannot change. Add
  `--allow-leaks` to the `build` script in `package.json`:

  ```json
  "build": "coursewright build --allow-leaks"
  ```

  The build then searches the same way, warns of what it finds and goes through,
  and so do the deploy and the course checks, which run that script. The flag
  lets every later find through as well, not only the ones you read. So the
  warning comes in two parts. "Every visitor can read what the course hides
  here" lists the pages and files that are in the site whole, all of them: read
  that part after every build, because what it names is open to everybody. "The
  website names what should not be on it" lists paths and folders.
  `npx coursewright check` warns while the flag is there; take it out once the
  build passes without it.

A build with `--dev` always stops here, unless it has `--allow-leaks` as well:
Docusaurus puts the folder of your project in such a build, and the drafts. It
is made to find a fault in, not to publish.

The warning "A navbar item leads to the unpublished page" does not stop the
build. The navbar needs the name of the page it leads to, so the name is in the
site although the page is not. Take the item out of your `docusaurus.config.js`
until you publish the page.

### Alerts Not Rendering

Coursewright's alert plugin requires the exact syntax `> [!TYPE]` on a new line
inside a blockquote. Make sure the type is one of NOTE, TIP, IMPORTANT, WARNING,
ATTENTION (or its synonym CAUTION) and CHECK, in any case, and that no backslash
stands before a bracket: `\[!NOTE]` is text.

### The Deploy Runs, but Nothing Is Published

When every job after the first shows as skipped, GitHub Pages is not switched on
yet, or its source is still set to a branch. Set **Settings > Pages > Source**
to **GitHub Actions** and push again. [Hosting](hosting.md#troubleshooting)
covers the rarer deploy failures.

## Exports

### "pandoc 3.1.3 is too old"

An export needs pandoc 3.8 or later, and Ubuntu 24.04 packages 3.1.3. Download
the `.deb` for your machine (`amd64` or `arm64`) from pandoc's
[releases on GitHub](https://github.com/jgm/pandoc/releases) and install it over
the one you have:

```bash
sudo apt install ./pandoc-*.deb
```

On macOS and Windows, run the current installer from
[pandoc.org](https://pandoc.org/installing.html), or update pandoc with the
package manager you installed it with. `pandoc --version` says which one a
terminal finds.

### "unknown font family"

Typst warns and falls back to the next font in the style's list; the export
still succeeds. The `generic` style asks for Helvetica, then Arial, so the
warning is normal on a machine without them. Silence it by picking a font
`typst fonts` lists (`--var mainfont=Arial`), or drop font files into
`sources/export-style/fonts/`.

### "Typst cannot use the image"

The PDF stops at an image that is not what its name says, a `.png` that holds a
web page saved in its place for instance, or that is damaged. The line names the
file and gives Typst's reason. Open the file, save it again as an image, and
export again. A Word export leaves out a file that is no image at all, with a
line that names it, and takes a damaged image as it is, without a warning.

A BMP or a TIFF in `_files/` stops the PDF too: save it as a PNG or a JPEG. One
at an `https://` address is left out of the PDF, with a line that names the page
and the address, and the export goes on.

An SVG that only links to another image stops the PDF in the same way. The line
says so, and [Limitations](limitations.md) says why: embed that image in the
SVG.

### An SVG Image Is Missing from the Word Document

Pandoc puts the SVG itself in the DOCX, and a program that shows no SVG, such as
a Word older than 2016, then has nothing to show. With `rsvg-convert` on the
PATH (it ships with librsvg: `brew install librsvg`) pandoc adds a PNG of each
SVG for those programs; without it, it warns that it could not convert the image
and the document holds the SVG alone. For an SVG from the web that warning has
its page and its address where a file has its path. Install it and export again.
The PDF renders SVG natively. Use PNG for images that must appear in DOCX
everywhere.

### The Word Table of Contents Shows Empty

Word writes the TOC as a field that stays empty until you update it: open the
document, select all (Ctrl/Cmd-A), and press F9. Nothing went wrong in the
export.

### Office Fonts Not Found on macOS

On macOS, Microsoft Office keeps its typefaces (Century Gothic among them)
inside the application bundles, so `typst fonts` does not list them. The
exporter adds Office's font directories itself, so a Mac with Word exports in
the same typeface a Windows machine does; `npx coursewright export --verbose`
prints the directories it searched. Without Office, headings fall through to the
next font in the style's list.

[Export styling](export-styling.md) explains the pipeline behind all of these,
and its [DOCX degradations](export-styling.md#docx-degradations) section lists
what Word output gives up by design.

## Canvas Connection Errors

### "CANVAS_COURSE_ID is not set"

Run `npx coursewright init` to configure your Canvas API credentials. This
creates a `.env` file with your API URL, token, and course ID.

### "Git Does Not Ignore .env" or "Git Tracks .env"

`init` asks git what would happen to `.env` before it asks you for a token, and
stops when the next commit would take it along. `validate`, and with it `check`
and the pre-push hook, fails on a `.env` that git tracks.

- **Git does not ignore it**: the line `.env` is missing from `.gitignore`, in a
  course made without the starter or after an edit. Add it, or let
  `npx coursewright upgrade` put the whole block back.
- **Git tracks it**: a `.env` was committed at some point, and `.gitignore` does
  nothing for a file git already holds. `git rm --cached .env` takes it out of
  git and leaves it on your computer; commit that. If the committed file held a
  token, delete that token in Canvas and create a new one: the old commit still
  has it.

### "There Is No Server at", "Refused the Connection" or "Did Not Answer in Time"

Nothing at the address in `.env` answered. The message names the host it tried.

- Open that address in a browser. If Canvas does not load there either, the
  problem is Canvas or your connection, and waiting is the remedy.
- Read the address for a typing mistake. `CANVAS_API_URL` is the bare domain
  (e.g. `https://school.instructure.com`), without `/api/v1` or any other path
  after it. `npx coursewright init` stores another one and tries it first.
- Behind a VPN or a firewall, ask whether it allows outbound HTTPS to your
  Canvas instance. "The certificate of … was not accepted" usually has the same
  cause: something on the network reads secure connections.

### "Answered, but Not as Canvas Does"

A web page came back where Canvas's API sends data. Either the address is not
the one you use Canvas at, or the network you are on wants you to sign in first,
as guest networks in schools and hotels do. Open the address in a browser to see
which.

### "Refused the Token"

Canvas does not know the token: it is mistyped, expired or deleted (status 401).
Create a new one in Canvas under **Account > Settings > New Access Token** and
run `npx coursewright init` to store it. Press Enter at the other questions to
keep what they were.

### "Does Not Let This Token Into Course" and "Has No Course"

The token works, but not for this course.

- **Does not let this token into the course** (status 403): the account the
  token belongs to is in the course without the rights to edit it, or not in it
  at all. Verify it has a Teacher, Designer or Admin role in the Canvas course.
- **Has no course** (status 404): there is no course with that number, or this
  account cannot see it. Compare `CANVAS_COURSE_ID` in `.env` with the number
  behind `/courses/` in the address of the course.

### "This Token Sent It Too Many Requests"

Canvas limits how much one token may ask in a short time. Coursewright slows
down by itself and tries four times before it gives up. Wait a few minutes and
run the command again: what was pushed is recorded and is not pushed twice.

### Seeing the Request and the Full Answer

Every message above stands for one failed request. Put `--verbose` in front of
the command (`npx coursewright --verbose status`) to see which one it was, with
the answer Canvas gave, for a bug report or for your Canvas administrator. The
token is in neither.

### "No Modules Found"

```text
[sync] No modules found in course/ directory.
```

One of the two sides holds no module, and the run stopped before planning
anything, because every item the sync state tracks would read as deleted. It
exits non-zero. The line names the side:

- **"in course/ directory"**: the module folders are gone from `course/`, or the
  branch you are on never had them. Bring them back from git. `push` stops here
  whatever the sync state holds, since it has nothing to push.
- **"in Canvas course"**: the course `CANVAS_COURSE_ID` names has no modules.
  Check the id first. If you emptied the course on purpose, run
  `npx coursewright reset-sync-state` and push again; the push creates
  everything fresh, and [Advanced Commands](advanced-commands.md) says what the
  reset forgets. `pull` stops here whatever the sync state holds.

A first `sync` is not stopped: with nothing tracked yet, an empty side is a side
to fill.

## Push Issues

### A Stale ID on the Sync Row (404 on Update)

If a page, assignment or discussion was deleted directly in Canvas, the id
`.canvas-sync.json` holds for that file goes stale. The update comes back 404,
so the run creates the object again, puts it in the module where it was, records
the new ids on the same row, and says so as it goes:

```text
  [sync] Page 4711 is gone from Canvas; creating it again.
```

The label is `Page`, `Assignment` or `Discussion`, and the number is the id that
went stale. No manual action needed.

If the module item outlived its page, the gather meets the same 404 when it
reads the page, warns that Canvas answers 404 for it, and treats it as unchanged
on Canvas, so the next push of the file runs the recovery above. An item like
that which no file here belongs to is listed under "On Canvas with nothing
behind it" in every run and left alone: remove it from the module in Canvas.

That recovery is an update that came back 404, so it only runs while Canvas
still lists the module item, or when the object goes while the run is under way.
Deleting a page or an assignment takes the item with it, and once the item is
gone there is nothing to update, so the run writes nothing and reports the file
instead (see
[Push reconciles a module's item list](limitations.md#push-reconciles-a-modules-item-list)).

A module deleted in Canvas does not come back by itself either: the run lists
its folder and files as gone from Canvas. A file you add to that folder is the
exception. The next push or sync makes the module again for it, and leaves the
files Canvas deleted as they were. To put the whole module back, take its entry
out of `.canvas-sync.json`, and the next push creates the module and all its
items. Back the course up first: see [Backing up a Canvas course](backups.md).

### "Still on Canvas, in No Module" in the Report

A file is gone here, a new one in the same folder has its title, and the page of
the old file is still on Canvas, in no module: somebody took it out of its
module there and kept it. The new file can be that page under another name, or a
page of its own. The run cannot tell which, and each answer is a page on Canvas,
so it makes neither and lists both files:

```text
Still on Canvas, in no module
  ! 01-week/02-two.md is gone here and 01-week/02-two-again.md is new, and the page "Two" of 02-two.md is still on Canvas, in no module. …
```

Run `npx coursewright sync` or `npx coursewright push` in a terminal. It asks
once for each such file:

- `use` gives the new file the page that is there. The run writes the file over
  it and puts it back in the module, where the old one was.
- `new` makes a page for the new file. The other one stays on Canvas as it is,
  in no module, and the sync state forgets it.
- `skip`, or anything else, leaves both as they are, and the next run asks
  again.

The line can also say that the page "is on Canvas and waits for its place in a
module". Then nobody took it out: an earlier run made the page and could not put
it in its module, and the file was renamed and edited since. The question and
the three answers are the same.

The same goes for an assignment and a discussion, and for a file item that waits
for its place in a module. A dry run, `status`, `pull` and a run without a
terminal never ask, and until somebody answers they make nothing for the new
file and keep the row of the old one. A course that is only ever pushed from a
script gets the answer one of two ways: run the push once in a terminal, or
settle it in Canvas, where a page that is deleted leaves the new file to be made
and one that is put back in its module turns the question into a possible
rename. About a page that waits for its place only the terminal settles it,
because no run asks Canvas for that page: the sync state says where it is.

Where the line says that Canvas did not say whether the page is still there, the
request for it failed. Nothing was made then either: run it again.

### "May Have Made the Page All the Same"

The connection dropped, or Canvas failed, after the request to make something
went out and before its answer came. The run cannot know whether Canvas made it,
and does not ask twice, because that could make two. It fails that item and goes
on with the rest. What it did get done is recorded, so run the same command
again.

The line says what the next run does with what may be there:

- A module, and the place of a page, a link, a text header or a file in a
  module, it finds by itself, whichever command it is: the sync state keeps that
  the create was sent. What it finds is unpublished, as Canvas makes everything,
  and behind the items the cut-off run made after it. A `push` or a `sync`
  publishes it where the file says `published: true` and gives it the place it
  has here, and no run writes `published: false` into the file for it or
  renumbers a file after it. A `pull` leaves both to the next `push` or `sync`,
  and says so under "Ordering".
- A new page, assignment or discussion the next `push` or `sync` looks for in
  the list of its type in Canvas. The sync state keeps what had that title
  before the request went out, so a page of a colleague with the same title is
  never taken for yours. When exactly one has come since and it is in no module,
  the run takes it, writes the file here over it, and puts it in its module. It
  stands under ["Adopted"](#adopted-in-the-report), and nothing is made twice.
- When there is none, or more than one, the run makes the page. Both are under
  ["Made after an Earlier Run Got No Answer"](#made-after-an-earlier-run-got-no-answer-in-the-report).

A dry run and `status` say beforehand which of these it will be. A `pull` leaves
it to the next `push` or `sync`.

### "Adopted" in the Report

An item on Canvas that no row of the sync state named, and that the run matched
to a file here: it is that file's item from now on, and the run made no second
one. Each line names the file, and the type and the title in Canvas. In a dry
run and a `status` the heading is "Would be adopted".

A `push`, and a `pull`, match by type and title inside one module, which is how
a course that lost its sync state finds its items again. A line that says "taken
for the one an earlier run made without getting an answer" is about a page, an
assignment or a discussion that was in no module, with its address: the only one
of that title that came to Canvas since that run sent its request.

The run writes what the file here says over the item it adopts, as it does for
any item of that file. So look at a "Would be adopted" line before the run. The
item is nearly always the one it is taken for, but a run cannot tell the page an
earlier request made from one that a colleague made under the same title after
it, when that request never arrived. The line under the names says so, in the
preview and in the run. Where the match is wrong, give one of the two another
title before the run. When the run has been, the text a colleague's page had is
in the history of that page: open the page in Canvas, choose **View Page
History** in its options menu, and restore the version you want. Canvas shows no
earlier text of an assignment or a discussion.

### "Made after an Earlier Run Got No Answer" in the Report

An earlier run sent the request to make this page, assignment or discussion and
never heard back, and this run made it, because it could not tell that Canvas
had it already. The heading in a dry run and a `status` is "Would be made after
an earlier run got no answer". The line says why:

- Canvas has none of that title that the earlier run can have made, so that
  request never arrived. There is nothing to do.
- There is more than one that came since, one of them made by somebody else, or
  Canvas did not say at the time what it had under that title, or the file here
  became another type. The run takes none of them, because writing over a
  colleague's page is worse than making one too many. The lines below it give
  the address of each, all of them in no module: open them and delete what
  nobody wants.

Under "Skipped", `(perhaps-made)` is the same case where Canvas would not give
the list, or would not say what is in one of the modules. The run makes nothing
then. Run it again.

### Unresolved Internal Links

When pushing a course for the first time, pages that reference each other can't
all resolve on the first pass. Push automatically runs a second pass to update
links to newly-created pages. When a run is cut off before that pass, the next
`push` or `sync` makes it. Use `--verbose` to see which items needed
re-resolution.

A page that was pushed before the page it links to existed on Canvas, with
`push -m` for its own module alone, keeps the link as you wrote it until the
other page is made. The run that makes it names the first page and leaves it for
the next `push` or `sync`, which sends it with the address. The same happens
when a push finds a page gone on Canvas and makes it again: Canvas gives it
another address, and the pages that link to it go up in the next run.

In `--dry-run` mode, unresolved links are reported as warnings since the second
pass can't run without creating real pages.

### File Upload Failures

- Verify the file exists at the path shown in the error.
- Check that the file isn't too large (Canvas has per-file limits).
- Ensure the MIME type is supported.
  `node_modules/coursewright/lib/canvas/files.js` has the full list.

## Pull Issues

### "(git-dirty)" Under Skipped

A local file git holds no copy of is never overwritten and never deleted, be it
modified, untracked or ignored. The write is refused, the rest of the run
carries on, and the report names the file with the reason and the remedy:

```text
Skipped
  - 01-intro/02-variables.md (git-dirty): 01-intro/02-variables.md has uncommitted changes; writing the Canvas version over it would be the only copy of them gone. Commit or stash the file, then run sync again.
```

Commit or stash the file and run again. Untracked counts as dirty, and that is
the case worth knowing about: git holds no copy of a file it has never seen, so
overwriting one loses more than overwriting a modified file, not less.

A file git ignores is held back the same way, under the reason `git-ignored`,
because git holds no copy of it either. Committing cannot settle that one. Take
the file out of `.gitignore` and commit it, or keep a copy outside `course/` and
run `npx coursewright pull --force`. A module folder that holds ignored files is
not pruned: move them out of `course/` first. `git status --ignored` lists them.

Only a command that writes into `course/` reaches the guard, which means `sync`
and `pull`. A push writes to Canvas alone and lists the local side under "Left
alone" instead, and `status` writes to neither side. Where git cannot answer at
all, outside a checkout or wherever `git` will not run, every file counts as
dirty and a pull writes nothing. A run with a skip in it exits non-zero.

`npx coursewright pull --force` is the one lever that switches the guard off,
for overwrites and deletes alike. It asks before it does, naming how many files
it is about to write over, and a run with nobody to answer cancels. Back the
course up before you answer: see [Backing up a Canvas course](backups.md). For
what a pull does to a file it does write, see
[Push and pull are not a merge](limitations.md#push-and-pull-are-not-a-merge).

### "(cannot-unpublish)" Under Skipped

Canvas does not unpublish the course's front page, nor an assignment, a graded
discussion or a quiz once a student has handed something in. A file that says
`published: false` for one, or has no `published` key, is listed with the
reason, the item stays published, your file is left as it is, and the run exits
non-zero each time until the two agree. `status` says the same:

```text
Skipped
  - 03-loops/04-lab.md (cannot-unpublish): it says it is not published here, and Canvas does not allow unpublishing it. That is how Canvas treats the course's front page, and an assignment, a graded discussion or a quiz that students have submitted to. It stays published there, and every run says this until `published: true` is back in the file. To keep it from students all the same, give it an availability date in Canvas, or make another page the front page first.
```

Set the line back to `published: true`. To keep students out anyway, give an
assignment a `lock_at` date in its frontmatter, or do so for a quiz in Canvas.
For the front page, make another page the front page in Canvas first; the next
sync then unpublishes this one.

### "(file-locked)" Under Skipped

A page shows a file that is locked on Canvas, and the run could not unlock it.
On Canvas a file is locked when a file item on it is unpublished, and it stays
locked when that item is deleted or goes to another file. The `push` or `sync`
that removes the item then unlocks the file, when a page students can see shows
it, and says so under "Unlocked on Canvas". When Canvas refuses, or would not
list one of the modules, which could hold a file item on the same file, the file
is listed here instead and the run exits non-zero.

The next `push` or `sync` tries again. To open the file before that, open
**Files** in the Canvas course, find the file and publish it there. When
students should not have the file, take the link to it off the page.

One line says "Canvas would not say whether it is still locked" and ends in "no
later run does". The file item was deleted in Canvas, so the run had not read
its file before, and Canvas refused the one request for it. The next run would
find a lock and could not tell whose it is. Look the file up in **Files** and
publish it there when it is locked.

The report of a `pull` can list a file here as well, when Canvas would not say
whether it is locked. No later run looks at that one.

### "Unlocked on Canvas" in the Report

An unpublished file item had a file locked on Canvas, and the run took that item
off the file: you deleted it and pruned, or its `file_ref` names another file
now. A page students can see still shows the file, so the run unlocked it, and
students can open it. The line ends in the file item that had it locked. The run
says so under `--quiet` too.

A run that was cut off, or that Canvas refused, before it opened such a file
leaves that to the next `push` or `sync`, which then lists the file here. When
somebody changed the file in Canvas in the meantime, it stays locked, and the
report names it under "Locked on Canvas, and left locked".

A dry run says it beforehand, under "Would unlock on Canvas", when it has the
flags of the run it stands for. `status` tells what a plain
`npx coursewright sync` would do, and that prunes nothing. So it names the file
when the item goes to another file, and says nothing of it when you deleted the
item here: run `npx coursewright sync --prune-canvas --dry-run` for that. For an
item that somebody deleted in Canvas and that is still here, the flag is
`--prune-local`. Once the item is gone on both sides, a plain `sync` unlocks the
file and `status` says so. For an item that is gone in Canvas they ask Canvas
whether its file is still locked, as the run does.

To keep the file from students, give it a file item that says
`published: false`, or take the link to it off the page. Locking it in **Files**
in the Canvas course works after the run that unlocked it, and not before: until
then the file has the lock of the item that is gone, which is the one the run
takes off.

### "Opened on Canvas for a Published File Item Here"

A file was locked on Canvas, and a file item on it says `published: true` here:
you published the item, or it came to the file in the run that took off the
unpublished item that had the file locked. The run published the item on Canvas,
which opens the file, for the pages that show it as well. The line ends in the
item. A dry run and `status` say it beforehand, under "Would be opened on Canvas
for a published file item here".

To close the file again, unpublish the item with
`npx coursewright unpublish <path>` and sync.

### "Locked on Canvas" in the Report

A file is locked on Canvas, so students cannot open it, from a page or from a
file item. [The Lock of a File](architecture.md#the-lock-of-a-file) has the
rules a run goes by. The report has four headings that start with these words. A
dry run and `status` name the same files under "Locked on Canvas, and would be
left locked", the same "with a file item on it", "Would lock on Canvas after
all" and "Would be locked on Canvas for an unpublished file item". What only an
answer to the run can tell is in the report of the run alone: Canvas refuses a
lock, or an upload gets no answer. A line that ends in "if that file has other
contents than here" or "if that file has the contents of here already" is one
that the run prints in that case alone. The run downloads the file to compare
the two, and a preview does not.

**"Locked on Canvas for an unpublished file item".** The line names the file
item that closes the file. That item says `published: false` here, which closes
the file for the page as well. The run that uploads the file says so, a first
time or with new contents. Publish the item with
`npx coursewright publish <path>` and sync, or take the link off the page. When
more file items on that file say `published: false`, the line names each, and
the file opens once all of them are published: the command takes several paths.

The line says something else when that file item is gone on Canvas: somebody
deleted it there, and Canvas keeps the lock of an item that is deleted. To
publish the item here opens nothing then, because no run writes into an item
that is gone. The same report names the item under "Needs a decision" or
"Orphaned locally". Delete the file item here as well and a sync opens the file,
or have a push make the item anew, as that part of the report says, and the file
takes the state the item has here. Two cases differ. Where only pages that no
student can see show the file, publish the page as well: the file is named there
because the page alone opens nothing. And where the item here was pointed at the
file after it went from Canvas, a sync that finds it deleted opens nothing:
publish the file in the Files area of the course too, or have the item made
anew.

The line can say that this item is unpublished on Canvas, and published here. It
was on another file then, which was locked in Canvas since the last sync. Canvas
shows that lock as the item being unpublished, so a `sync` that finds the item
on a new file closes that one and writes `published: false` into the item. To
open the file, publish the item as above. A `push` opens the new file, unless
somebody renamed the old one in Canvas as well: then it cannot tell the two
apart, and closes the new one. The next `sync` writes that here. To open the
file, publish it in **Files** in the Canvas course.

**"Locked on Canvas, and left locked".** A page shows the file. The run found
the lock and did not take it off. A `push` or a `sync` takes a lock off only
when the unpublished file item that had closed the file is gone. An item that a
`sync` unpublished here, because somebody had locked its file or unpublished it
in Canvas, is not one of those. Any other lock may be there on purpose, such as
one on solutions that open on the day of the deadline, so the run that uploads
the file names it and fails nothing. New contents stay locked as well. When the
run sends the contents Canvas already has, Canvas unlocks the file, and the run
locks it again in the next request. If students should have the file, publish it
in **Files** in the Canvas course.

After a `pull` the report can say that an unpublished file item had the file
locked and is gone. Somebody deleted that item in Canvas, which leaves the lock,
and a pull changes nothing on Canvas. A `push` or a `sync` in its place would
have unlocked the file. After the pull no run does, because the sync state no
longer knows of the item. `npx coursewright pull --dry-run` says so beforehand,
under "Locked on Canvas, and would be left locked": run a `sync` in its place
when students should have the file.

**"Locked on Canvas, and left locked with a file item on it".** The line ends in
a file item. The run brought that item, which says `published: true` or which
somebody opened in Canvas, to a file that somebody had locked there. The file
stays locked, so the item is unpublished on Canvas. That goes for an item you
published in the same edit that had it name that file as well: `published: true`
opens the file an item is on, and not one it comes to that somebody else locked.
A `push` leaves what the item says here, and the next `sync` writes
`published: false` into it; a `sync` has done so in the same run. The line also
names the file an item is on already, when the run sent it new contents or a
binary of the same name from another folder and somebody had locked it since the
last sync.

And it names the file of an item that took over the binary of another one, when
somebody had locked the file that binary had: the two items traded their files,
or the other item is gone from `course/`. The line then says that somebody had
locked this file, and that the run sent it to another place and locked it there:
what they had closed is closed in the file it is in now. Where two items traded
their files, one file ends closed or both do, and the run names each. A lock
that somebody set stays on the file it was set on for as long as that file is in
Canvas, and it goes along with the contents it closed. The locked file can stay
through the trade, under the name of the other binary and with its contents:
that of the second of two items in a module does, and so does either of two
files of one name in two modules. It keeps its lock, and the file that its own
contents went to is locked as well, so both files are named and both items are
unpublished on Canvas: in doubt a file stays closed. Where the run deletes the
locked file, as it does with that of the first of two items in a module, a
`push` locks the one file its contents went to and leaves the other open, which
holds what students could open before. A `sync` closes that one as well: Canvas
shows the item on a locked file as unpublished, and a sync takes that state on
to the file the item goes to. A file that an unpublished file item of your
course had closed is none of these. Its lock goes where that item goes.

If students should have the file, publish it in **Files** in the Canvas course:
the next `sync` writes `published: true` back where it said otherwise. A dry run
and `status` name such a file under "Locked on Canvas, and would be left locked
with a file item on it".

It also names a new file item that says `published: true`, when somebody had
uploaded a file by that name to that folder in Canvas and locked it. The line
then says that the contents here went over it, with the id the file had: the
file in Canvas has the contents of the course now, and the lock it had. If those
contents were not yours to replace, ask whoever put the file there, and give
yours another name.

The line names a second item when an unpublished file item of the course itself
closes the file: its own file is gone here, and no prune has taken the item off
Canvas yet. A run that takes that item off with `--prune-canvas` in the same go
as it brings the other item to the file opens it, with the contents the file had
or with new ones. A later run does not. It names the file once more, with the
item that is on it and the one that had it locked. To open the file, publish the
item again: run `npx coursewright sync`, which writes `published: false` into
it, then `npx coursewright publish <path>`, and sync.

**"Locked on Canvas after all".** An earlier run uploaded the file, which opens
it on Canvas, and Canvas refused the request to lock it. That run failed and
named the file. This run locked it, or a dry run and `status` say that the next
one would, and that students can open the file until then: run
`npx coursewright sync`, or lock it in **Files** yourself. A run locks a file
after an upload for an unpublished file item, or because somebody had locked it
before.

The same title names a new file whose upload got no answer: the connection
dropped after the bytes went out, so the earlier run had no file to lock and
said that it may be open. This run found it in **Files** and locked it. A dry
run and `status` look for it there as well: they name the file only when the
upload arrived and students can open it now, or when Canvas would not list the
files. Run `npx coursewright sync`, or lock it in **Files** yourself. To give it
to students, publish the file item it is for.

If students should have a file that no file item is on, open **Files** in the
Canvas course and publish it there. If it is closed on purpose, nothing is
needed.

Without a file item in the line, the report names a file only when a page that
students can see links to it or shows it, with one exception. A file that an
unpublished file item had closed stays closed when that item goes and only an
unpublished page shows the file. The run that removes the item names the file
then and says that no student can see the page: no later run knows whose lock it
was, and the run that publishes the page reads no file. When you publish such a
page, publish its file in **Files** in the Canvas course as well.

### "Open on Canvas" in the Report

A file item says `published: false` here, and its file was open on Canvas before
the run. Somebody may have opened it there on purpose, so the run left it open,
and students can open it. The run that uploads the file names it, or the one
that puts its item back in the module.

The next `sync` writes `published: true` into the file item, as it does for any
item somebody published in Canvas. To keep the file from students, open
**Files** in the Canvas course and lock it before you sync.

### "Open on Canvas beside a File Somebody Renamed and Locked There" in the Report

A page shows a file that somebody gave another name in **Files** in the Canvas
course and locked there, and you changed that file here. A file under another
name in Canvas is taken for somebody's own, so the run left it as it is, with
its lock, and sent your contents as a new file under the name it has here.
Nothing locks that one, so students can now open the file the page shows, where
they could not before. The line names both files.

Open **Files** in the Canvas course and lock the new file if students should not
have it, and delete the renamed one if nobody wants it. No later run lists
either. A dry run and `status` announce it before anything is sent, under "Would
be open on Canvas beside a file somebody renamed and locked there". To keep the
lock, give the file in Canvas its old name back before you push: your contents
then go over it, and it stays locked.

### "A File of That Name Was on Canvas Already" in the Report

A page or a file item here sends a new file, and Canvas had a file of that name
in that folder which nothing here has a record of. Somebody else may have
uploaded it in **Files**, or the sync state was reset since a run of yours put
it there. Canvas keeps one file of each name in a folder, so your file takes its
place: the links to the old one lead to yours from then on, and what the old one
held is gone from Canvas. The line gives the id the old file had.

A dry run and `status` say it beforehand, under "A file of that name is on
Canvas already", and that is the moment to act. Look at the file in **Files**:
when it is somebody's own, give it another name there, or give yours another
name here. Where the line ends in "if that file has other contents than here",
the two are of the same size, and only the run finds out whether they differ.

A file that was locked stays locked. When a page that students can see shows it,
or a published file item is on it, its line is under
["Locked on Canvas, and left locked"](#locked-on-canvas-in-the-report) instead,
or under the same "with a file item on it", and says there that the contents
here went over it.

### "In Another Folder on Canvas than Here" in the Report

You pointed the `file_ref` of a file item at a file in another module. The run
sent that file to the folder that the item's old one is in on Canvas, which is
that of the old module. Where the two have one name, it went over the old file:
links to it go on working, and it keeps a lock that somebody set in Canvas.
Under another name it is a new file there. The line names the folder it is in,
for when you look for it in **Files**. Nothing needs doing: the run that needs
that place for another file moves this one to its own folder, and moving it
there in Canvas does no harm. When a page or another file item here still uses
the old file, the new one goes to its own folder at once.

A dry run and `status` say it beforehand, under "Would be in another folder on
Canvas than here". They do not ask Canvas for the name of the folder, so the
line names another file of yours that is in it, where there is one. Where there
is none it ends in "unless that is …": the run asks, and has no line when the
file is in the right folder after all.

### "Moved to Another Folder on Canvas" in the Report

Canvas keeps one file of each name in a folder. You moved a file here to another
folder, and a new file with its name is in the old place. The old one was still
in its old folder on Canvas, where the new one would have replaced it, so the
run moved it to the folder it has here first. Links to it go on working, and a
lock on it stays. Nothing needs doing. A dry run and `status` say it beforehand,
under "Would be moved to another folder on Canvas". Where a file of that name is
in the new folder too, Canvas puts a number behind the name of the one that
moves, and the line has that name (`map-1.png`). A preview that has not read
what is in that folder says that it can happen.

A file that is in the right folder already and only has the wrong name there is
under "Given another name on Canvas" instead, and "Would be given another name
on Canvas" beforehand. That happens when two file items trade their files in one
run. Canvas adds a number when the name is taken as well (`plan-1.docx`), which
does no harm: the links, and the name of the file here, stay what they are. Here
too a preview that has not read the folder says that it can happen.

A run with `-m` moves such a file also when it is of a module the run leaves
out, because the file of your module has nowhere else to go. The line says which
module that is. Nothing else of it changes.

### "Left under a Number on Canvas" in the Report

Two file items traded their files, and the run that did it failed or was cut off
before it was through. One of the two files has a number behind its name on
Canvas (`plan-1.docx`), and students who download it get it under that name. The
next `push` or `sync` that uploads the file gives it its own name first, and
says so under "Given its own name back on Canvas"; a dry run and `status` say
beforehand that it would. Nothing needs doing but that run. If you have put the
two items back as they were in the meantime, no run uploads the file: rename it
yourself in **Files** in the Canvas course.

Somebody can have put a file under the old name since. That one stays as it is
and yours keeps a number, which the run says under "Kept under a number on
Canvas (another file has its name)": rename or delete the other file in
**Files**, then rename yours.

A run of an earlier version of Coursewright did not record that a number came
from a trade. A file that such a run left under one is named by no `push`,
`sync` or `status`, and no run renames it: rename it yourself in **Files** as
well. The runs after that leave it alone.

### "Kept Here beside Another File of That Name" in the Report

Somebody made a file item in Canvas, and the file it is for has the name of a
file you have here that is another one: theirs, or the version of yours that
they uploaded over it in Canvas while you changed yours. A file that is new from
Canvas is not written over one that is here, and no date decides between the
two. So theirs is here with its Canvas number in its name (`notes-4711.docx`),
with the new file item on it, and yours is as it was. The line gives both paths.
A sync sends yours under its own name, and theirs gets the name it has here on
Canvas too: that line is under
["Given another name on Canvas"](#moved-to-another-folder-on-canvas-in-the-report).

Compare the two. To keep one, take the page link or the file item that names the
other out of the course, and the file with it. A dry run and `status` say it
beforehand, under "Would be kept here beside another file of that name".

### "Written over Here with the File on Canvas" in the Report

The file of a file item changed in Canvas, and the run took that version: a
`pull` always does, and a `sync` does where nothing changed here or Canvas won.
The list of changes names the item (`04-notes.md`), which can be as it was; this
section names the file behind it that has other contents now
(`_files/notes.docx`). The last commit has the version that was here:

```bash
git log --oneline -- course/01-start/_files/notes.docx
git checkout <commit> -- course/01-start/_files/notes.docx
```

A dry run and `status` say it beforehand, under "Would be written over here with
the file on Canvas". A preview downloads nothing, so for a version in Canvas of
the same size as yours the line has a condition: "if that file has other
contents than here". Only `pull --force` writes over a file with changes you did
not commit, and the line then says that git has no copy of it.

### "Closed with Another File Item on the Same File" in the Report

Two file items here are for the same file, and one of them is unpublished. A
file on Canvas is open or closed for every file item on it, so the published one
is closed as well. A `sync` writes `published: false` into it, and so does a
`pull` once the file is closed in Canvas. A `push` writes no file here, so it
keeps the file closed. It has the section again on every run for an item that
was closed from its first push, or that you published here after the file was
closed. For an item that was open until you unpublished the other one, only the
first push has the section: the later ones say "1 item unpublished on Canvas and
published here" under "Left alone in course/", until a `sync` writes the key or
the two agree. Where the line says that the other item is unpublished on Canvas,
its file here still says `published: true`: somebody closed it in Canvas, and a
`sync` writes that into the file before you can publish it again.

To let students open the file, say `published: true` in every file item on it.
To open it in one place and keep it closed in another, give one of the items a
copy of the file under another name.

A run with `-m` settles such a file only when it has every file item on it.
Otherwise it keeps the file closed, writes nothing into the items and has one
line for the file under "Publish state left as it is, for a file item outside
the run". Run the command without `-m`. When it is a `sync` that closes the
file, for an item of its own module that you unpublished, the next `sync -m`
finds the file closed on Canvas. It takes that over like any other change there,
and writes `published: false` into the items of the module that were open
before. A `sync` without `-m` writes the same into them, and into those of the
other modules as well.

### "Comments Not Brought Back" in the Report

A `pull` or a `sync` wrote the text a page has on Canvas over the file here, and
the file had comments (`<!-- … -->`). Canvas stores none, so none came back. The
line has the number for each page, assignment and discussion, and a dry run and
`status` say it beforehand under "Comments that would not come back". `git diff`
shows each comment until you commit: copy it back from there.
[Limitations](limitations.md#push-and-pull-are-not-a-merge) says what keeps a
comment safe.

### "Conflicts Resolved" in the Report

An item changed here and in Canvas since the last sync, and the run chose one
side. The line says who won and by what rule: `newest` with the time of each
side, or the side you pinned with `--conflict`. It ends in what became of the
other version. One of Canvas is overwritten there: when a colleague wrote it,
tell them, or put their change into your file and sync once more. One of yours
is in git when you had committed it, and the line says so or says that git has
no copy. A module that was given another name on both sides is listed as well,
with the name it ended with.

A dry run and `status` list the same items beforehand, under "Conflicts that
would be resolved". That is the moment to choose: run
`npx coursewright sync --conflict ask`, which asks for each item, or see
[Who Wins When Both Sides Moved](user-guide.md#who-wins-when-both-sides-moved).
A conflict whose write was refused or failed is under "Skipped" instead, as
`(conflict-unwritten)`, and both sides are as they were.

### "Left out of the Files Here" in the Report

A `pull` or a `sync` wrote a page here whose version on Canvas holds something
markdown has no form for: a merged table cell, a definition list, a `<picture>`.
The heading reads "Left out of the files here (markdown has no form for it)",
and the line names the page and each thing that was left out, with how many
there were. The text is in your file; what was around it is not, and the next
push of that page takes it off Canvas as well.

A page that is new here is written without a question, so this line is the only
word about it. For a page you already had, the run asked first, and said so when
your file had the same thing in it. To keep such a thing, look at the page in
Canvas before you push it, and write that part in your file as HTML or in
another form. [Limitations](limitations.md#push-and-pull-are-not-a-merge) lists
what a pull keeps.

### "Unrecognised Canvas Items" in the Report

A module on Canvas holds an item of a type this version of Coursewright does not
know, which happens when Canvas adds a new one. The line has the module, the
title and the name Canvas gives the type. The item stays on Canvas as it is, no
file is made for it here, and no run puts that module in another order, since
that would move an item it does not understand. Nothing has to be done. See
whether [a newer version](updating-your-project.md) knows the type, or take the
item out of the module in Canvas.

### "Left on Canvas" in the Report

A file item went to another file, and the file it left was given another name in
Canvas while the item was on it. A run deletes the file an item leaves, but a
file somebody renamed is taken for theirs: the run names it once and leaves it,
and no later run lists it. Delete it in **Files** in the Canvas course if nobody
wants it. "Orphaned on Canvas (left there, as somebody renamed, replaced or
locked it)" says the same of an old file that waited for a prune: it changed in
Canvas since, so the run names it once more and then forgets it.

The name can be one that a run of your own gave the file. Where two file items
trade their files, the run moves one of the two aside under a numbered name
(`notes-1.docx`) and deletes it at the end; a run that was cut off before Canvas
had answered the move leaves it, and the next run cannot tell it from a file a
colleague renamed.
[Limitations](limitations.md#destructive-operations-and-student-work) has the
case.

### "Once after an Update of Coursewright" in the Report

The first run after an update from 2.0.0-beta.1 or older reads every page on
Canvas once and can bring some down that nobody changed.
[The First Sync after an Update](updating-your-project.md#the-first-sync-after-an-update)
says why and what to look at before you commit.

### Missing Content After Pull

- Every module item type comes down: pages, assignments, discussions, files,
  external URLs, quizzes, LTI links and text headers. A quiz and an LTI link
  arrive as a frontmatter-only reference file, because neither has a body this
  project could hold. A quiz's questions are not pulled and never will be. See
  [Limitations](limitations.md#which-canvas-types-sync-and-how-much-of-them).
- Announcements, rubrics, outcomes and the syllabus page are not module items,
  so pull does not see them at all.
- Empty pages on Canvas produce empty markdown files. This is normal.

### Two Canvas Modules That Derive One Folder Name

A module's folder name is its position and its name together, so two Canvas
modules that agree on both derive the same folder. Only one of them can have it,
and nothing local can settle which:

```text
Skipped
  - 02-loops (folder-taken): Canvas module "Loops" would be pulled into 02-loops/, and another module already has that folder: a module's folder name is its name and its position, so two modules that agree on both derive the same one. Rename or renumber one of them in Canvas, then run again.
```

Rename or renumber one of the two in Canvas, then run again. Until you do,
`sync` and `pull` leave that module alone, and `status` reports it and exits 1
even though it wrote nothing: a preview that exits 0 on a course a real sync
refuses is answering a different question than the one it advertises.

## Sync State

### Corrupted .canvas-sync.json

A sync state that is there and cannot be parsed stops the commands that act on
the ids in it, rather than passing for a course that was never synced, so a run
that hit this changed nothing. The message names the file and says whether git
conflict markers are still in it, which is the usual reason.

A file that parses but has the wrong shape stops them the same way, before any
request to Canvas, and the message lists up to five rows and the field wrong in
each: a container that is not an object, a key that is not a path under
`course/` with forward slashes, a key filed under a module folder it does not
start with, an id that is not a number, an unknown `canvas_type`, or two rows
claiming one `module_item_id`. A hand-edited row can be fixed where it is; a row
needs only `canvas_type` and `canvas_id` (or `page_url`), and a field it does
not carry is fine.

"The key uses a backslash" names a file with a backslash in its name that a beta
of 2.0 uploaded; a sync now stops before it writes such a row. Rename the file
under `course/`, correct the links to it, and take the row the message names out
of `.canvas-sync.json`. The next push uploads the file under its new name. The
one with the old name stays on Canvas, where you delete it under **Files**.

The sync state is committed, so the first answer is git rather than the CLI.
Take the last good copy back:

```bash
git checkout -- .canvas-sync.json
```

That gives you the file as your last commit had it. Anything a push created
since that commit is missing from it, and the next push claims those objects
back by title.

If git has no good copy either, because the file was never committed or the
corruption was committed with it, delete it and run `npx coursewright push` to
regenerate it. No markdown file names the Canvas object it became, so there is
nothing to match on file by file: push claims a Canvas object of the same type
and title in the module the file sits in, and writes the pair back into the
state.

A binary in `_files/` has no frontmatter to carry an id and needs none: push
uploads it again, and Canvas overwrites the file of the same name it already
holds. Nothing about a missing sync state makes push refuse the module. See
[push reconciles a module's item list](limitations.md#push-reconciles-a-modules-item-list).

### ".canvas-sync.json describes course N"

`.env` names one Canvas course and the sync state was built against another, so
every command that acts on the ids in that file stops until the two agree:
`sync`, `push`, `pull`, `status`, the item commands and all four module
commands. `new-module` is the one that surprises people: inserting a module at
an occupied position renumbers every module above it, and each of those folder
names is a key. Each of them refuses before it does anything, so a run that
stopped changed nothing. The ids in that file only mean something in the course
they came from, and one of them is not scoped to a course at all: a Canvas file
id is global, so `push --prune-canvas` (or renaming the binary behind a file
item, which deletes the Canvas file it replaces) would delete a file belonging
to the other course.

Two ways out, and which one is right depends on what you meant:

- **You did not mean to switch.** Put the original course id back in `.env`.
  This is the usual case: a `CANVAS_COURSE_ID=` you edited to try something, a
  one-off override that wrote the sync state, or, now that the sync state is
  committed, a clone or a branch that arrived already describing another course.
- **You did mean to switch.** Run `npx coursewright reset-sync-state`, then
  push. Check first whether the new course already holds a copy. Push adopts by
  type and exact title, so anything that matches is claimed rather than copied,
  but anything that does not (a title that differs between the two sides, an
  item whose type changed) is created alongside what is already there. If the
  new course was seeded with Canvas's own Course Copy, its ids are new too, so
  the reset is required either way.

`npx coursewright init` also settles it, and settling it is what it is for:
point it at the new course and it drops the old course's mappings rather than
filing them under the new course id.

The same error names a base URL instead of a course when `CANVAS_API_URL` moved
to a different Canvas instance, where even a matching course id means a
different course.

Do not read the refusal as a guard on everything. Six commands read the
mismatched file and carry on, and none writes to Canvas: `init`, which repairs
it, `export`, which only wants the ids to footnote cross-links, `preview` and
`build`, which only want them to link a quiz page to Canvas, and `publish` and
`unpublish`, which only look at whether a publish state was recorded. A command
that never opens the file is not stopped at all: `setup`, `validate`, `search`,
`build-glossary`, `check`, `check-links`, `export-toc`, `paths`, `serve`,
`clear`, `skills status`, `skills install` (and its alias `update`),
`hooks install`, `upgrade`, `migrate`, `new`, `reset-sync-state` and
`reset-canvas`. That last one is the one to watch. It deletes everything in the
course `.env` names, and a mismatch is the situation in which `.env` may not be
naming the course you think it is.

### "Another Command Is Running in This Project"

A command that writes the sync state, the course folder or Canvas found
`.canvas-sync.lock`, the lock another such command holds while it runs, and
stopped before it did anything. The message names that command, its process id
and when it started. Two of them at once would each save a sync state that drops
the other's ids, so the next push would create those Canvas objects again.

Let the other command finish, then run yours again. It may be in another
terminal, in a second VS Code window, or still running in the Course Manager.
`status` and any `--dry-run` never take the lock, so they work in the meantime.

A lock whose process has ended is taken over without a word, so a crash or a
closed terminal does not leave the project shut. Two cases the tool cannot
check, and refuses on instead: a lock taken on another computer, when the
project sits on a shared drive, and a process id the system has since handed to
an unrelated program. If you are sure nothing is running, delete
`.canvas-sync.lock` from the project root. It is gitignored and holds nothing
else.

### Starting Fresh, or Switching Canvas Courses

Both are covered by [Advanced commands](advanced-commands.md) and, for the
yearly move to a new course, [New academic year](new-academic-year.md). Back the
Canvas course up first: [Backups](backups.md).

## AI Assistant Issues

### Skills Not Found on Windows

`.claude/skills` is a git symlink, and git on Windows only creates real symlinks
when `core.symlinks` is `true`, which requires Developer Mode (or admin rights).
Without it, the checkout silently turns the symlink into a small text file, and
Claude Code finds no skills; no error is shown anywhere.

To fix:

1. Enable Developer Mode (Settings > System > For developers).
2. Run `git config core.symlinks true` in the repo.
3. Restore the checkout: `git checkout -- .claude` (or re-clone).

Working inside WSL2 avoids the problem entirely; symlinks always work there.
`AGENTS.md` and `CLAUDE.md` are plain files and are unaffected either way.
