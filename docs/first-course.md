# Your First Course, Step by Step

This guide takes you from a computer with nothing installed to a published
course module: on a course website, as a PDF or Word handout, or in Canvas. You
choose the route in the final step, and the built-in tutorial module you preview
along the way is a working example of every content type a course can create on
its own. It assumes no experience with VS Code, the command line, or git. Most
of what follows is clicking a labelled button in VS Code, with the terminal
command named alongside for anyone who would rather type.

Set aside about an hour for the first run. You do most of it once and never
again.

If a step fails, [Troubleshooting](troubleshooting.md#getting-started) opens
with what goes wrong before the first preview. If you would rather read what the
tool does before installing it, the [user guide](user-guide.md) is the reference
and [limitations](limitations.md) is the honest list of what it will not do.

## What You Will Install

Three programs, all free, all standard:

- **[VS Code](https://code.visualstudio.com/)**: the editor you will write in.
- **[Node.js](https://nodejs.org/)**: the engine the tool runs on. You will
  never use it directly.
- **[Git](https://git-scm.com/downloads)**: keeps the history of your course.

The versions they need, and the systems Coursewright is tested on, are under
[Requirements](../README.md#requirements). Two more programs come into it at the
first PDF or Word handout, in step 11.

You need no account to write a course, preview it and export it. Putting it
online, as a backup or as a website, takes a free
[GitHub](https://github.com/signup) account, and step 11 is early enough for
that.

## 1. Install VS Code

Go to [code.visualstudio.com](https://code.visualstudio.com/), download the
version for your system, and run the installer. The defaults are fine.

On Windows, one checkbox in the installer is worth ticking: **Add to PATH**. It
is on by default. On macOS, drag the app to your Applications folder, then open
VS Code and do this once:

1. Press **Cmd+Shift+P** to open the command palette, a search box for
   everything VS Code can do. You will use it a lot.
2. Type `shell command` and choose **Shell Command: Install 'code' command in
   PATH**.

That step lets you install the Coursewright extension from the terminal in step
6 as well; the route by clicking works without it.

## 2. Install Node.js

Go to [nodejs.org](https://nodejs.org/) and download the **LTS** version, which
is 26 at the start of 2027. Anything from 24 on works. Run the installer and
accept the defaults.

## 3. Install Git

**Windows:** download the installer from
[git-scm.com/downloads](https://git-scm.com/downloads) and click through it. The
defaults are fine.

**macOS:** open VS Code, then open its built-in terminal with **Ctrl+\`** (the
backtick key, top-left on most keyboards). Type this and press Enter:

```bash
xcode-select --install
```

**Linux:** `sudo apt install git` on Ubuntu or Debian, `sudo dnf install git` on
Fedora.

Then tell git who you are. This name appears in your course history:

```bash
git config --global user.name "Your Name"
git config --global user.email "your.email@example.com"
```

[Git and GitHub basics](git-and-github.md) explains what git is and what each
git command in this guide does; copying them as they come is enough to follow
along.

> [!NOTE]
>
> **The terminal** is the panel where you type commands instead of clicking. VS
> Code has one built in: **Ctrl+\`** opens and closes it. A handful of install
> steps in this guide need it; once the Course Manager panel is up, most of what
> follows is clicking a labelled button instead. You type a command, press
> Enter, and wait for the prompt to come back before typing the next one.

## 4. Make Your Course

One command makes the course, in a folder of its own. In VS Code, choose
**File > Open Folder...** and open the folder where you keep your work:
`Documents`, for example. Open the terminal with **Ctrl+\`** and type this, with
a name that says which course it is. You will thank yourself when you have four
of them.

```bash
npx coursewright@beta new course-databases
```

On Windows, the terminal may answer with red text that ends in "running scripts
is disabled on this system". Type `npx.cmd` instead of `npx` and it works;
[Troubleshooting](troubleshooting.md#running-scripts-is-disabled-on-this-system)
has the remedy that lasts.

`@beta` is for now: during the 2.0 beta it picks the newest beta. From 2.0.0 on,
type `npx coursewright@latest new course-databases`.

The first time, `npx` shows the name and version of what it is about to
download, `coursewright`, and asks `Ok to proceed? (y)`. Press Enter. The
command then:

1. writes the course into the new folder `course-databases`;
2. starts its git history, without saving a first version yet: step 10 does
   that;
3. runs `npm install`, which downloads Coursewright and what it needs into
   `node_modules/`. It takes a minute or two and prints a lot of text. The last
   lines count vulnerabilities, which is expected:
   [Troubleshooting](troubleshooting.md#npm-install-reports-vulnerabilities)
   says what they are and why `npm audit fix --force` is a command to leave
   alone;
4. asks `Set up the course now: its name, its language and its look? [Y/n]`.
   Press Enter for yes.

The setup wizard turns the starter, a working example, into your course. It asks
for the language of the labels students see, the course name and a line to go
under it, the look of the site and the exports, and the notice and licence in
the website's footer. Where it offers to replace a file with a template, say
yes. Pressing Enter takes the answer it shows, and every answer can be changed
later. Two questions at the end are worth a No today, which is what Enter gives
you: keep the tutorial module, because step 8 uses it, and leave Canvas for
step 11.

> [!NOTE]
>
> Five things in the course are yours: `course/` (what students see), `sources/`
> (lesson plans and notes), `context/` (the style guide and course-design
> facts), `evaluations/` (exams and tests), and `README.md`. The rest is
> settings you rarely open, and the tool itself stays in `node_modules/`.

If something stops halfway, the command says what was made and which command
finishes it. [The `new` command](cli-reference.md#new) has the details.

Some people would rather have the course on GitHub before they write a word:
[Starting from the Template Repository](git-and-github.md#starting-from-the-template-repository)
is the route for them. It gives the same course and comes back here at step 6.

## 5. Open the Course

Choose **File > Open Folder...** again and open the new folder,
`course-databases`. Open that folder itself and not the one above it: from here
on, every step in this guide happens with the course folder open in VS Code.

> [!TIP]
>
> **Terminal:** with the shell command from step 1, `code course-databases`
> opens it.

## 6. Install the Course Manager

The **Course Manager** extension turns every command from here on into a click:

1. Download
   [coursewright.vsix](https://coursewright.md/download/coursewright.vsix).
   During the 2.0 beta, take the one under **Assets** of the newest beta on the
   [releases page](https://github.com/lars-derichter/coursewright/releases)
   instead: the download on coursewright.md belongs to 1.10.0 and warns that
   your course is newer than it supports.
2. In VS Code, open the Extensions view (the four squares in the activity bar),
   click the **...** menu at its top and choose **Install from VSIX...**.
3. Pick the file you downloaded.

A book icon appears in the left-hand activity bar: that is the Course Manager
panel. If it does not, run **Developer: Reload Window** from the command
palette.

> [!NOTE]
>
> VS Code may offer to install the extensions this project recommends. That
> covers Prettier and EditorConfig; Course Manager is on no marketplace, so it
> comes from the download above, and a download does not update itself.
> [VS Code integration](vscode.md#installation) says how to install a newer one.

> [!TIP]
>
> **Terminal:** with the shell command from step 1, run
> `code --install-extension coursewright.vsix` in the folder you downloaded it
> to.

## 7. The Course Manager Panel

Click the book icon in the activity bar. The panel shows your course as a tree:
modules, the subsections inside them, and the items inside those. Click a row to
open that file in the editor.

Four buttons sit in the panel's title bar: **Coursewright: New Module**,
**Coursewright: Search...**, **Coursewright: Preview** and **Coursewright:
Refresh Tree**. The `…` dropdown beside them adds the whole-course Canvas
commands and the course export. Right-click a row for the actions that apply to
it, which differ for a module and an item.

The tree already has one module in it, **Getting Started**, so there is
something to click straight away. [VS Code integration](vscode.md) is the full
reference for the panel.

To change an answer you gave the setup wizard, or to run it for the first time,
open the command palette and run **Coursewright: Setup (First-Run Wizard)**. It
asks its questions in the shared **Coursewright** terminal.
[Customisation](customisation.md) explains every choice. If you work with an AI
assistant, the `/course-setup` skill walks the same ground and writes the prose
the command cannot; see [AI assistants](ai-assistants.md).

> [!TIP]
>
> **Terminal:** `npx coursewright setup` runs the same wizard. Inside a course,
> `npx` runs the Coursewright that `npm install` put in `node_modules/`, so no
> version goes behind the name. Every command in this project starts with
> `npx coursewright`, and `npx coursewright --help` lists them all.

## 8. Preview Your Course

Click **Coursewright: Preview** in the panel's title bar. It starts the dev
server, if it is not already running, and opens your browser at `localhost:3000`
showing your course. Leave it running: it updates as you write. The
`coursewright.previewPort` setting changes the port, for when something else on
your machine already holds 3000.

> [!TIP]
>
> **Terminal:** `npm start` runs the same preview. It keeps the terminal busy
> while the preview is open; press **Ctrl+C** to stop it, or open a second
> terminal for other commands with the **+** button at the top right of the
> terminal panel.

Read the **Getting Started** module in that preview. It is the built-in
tutorial, a working example of every content type a course can create on its
own, and it teaches markdown, the folder layout and the daily workflow from the
panel you just installed. Every page in it survives the trip to each of the
publish routes in step 11. The same module is live at
[coursewright.md](https://coursewright.md/), so you can compare what you see
with the published version.

## 9. Write Something

Click **Coursewright: New Module** in the panel's title bar. It asks for a name
and adds the module after the last one; move it afterwards if it belongs
somewhere else.

Right-click the new module and choose **Coursewright: New Item**. It asks which
of six types you want and a name; a page is the one to pick for a first try. The
item lands at the end of the module too.

Write in the file that appears and watch it change in the preview.

> [!TIP]
>
> **Terminal:** `npx coursewright new-module` and `npx coursewright new-item`
> create the same things. Unlike the panel, `new-module` also asks where to put
> the new module.

## 10. Save Your Work

Committing is how you keep a version you can return to.

Open the Source Control panel: the branch icon in the activity bar, or
**Ctrl+Shift+G** (Windows, Linux) / **Cmd+Shift+G** (macOS). It lists every file
you have changed, which the first time is the whole course. Stage a file with
the **+** next to it, or stage everything with the **+** next to **Changes**.
Type a short message in the box and click **Commit**.

> [!TIP]
>
> **Terminal:** the same two steps, typed:
>
> ```bash
> git add .
> git commit -m "Start the course"
> ```

`add` selects the changes and `commit` records them with a message. Do this at
the end of every writing session. Small, frequent commits are far easier to undo
than one big one.

Those versions are on your computer and nowhere else. For a copy online,
[put the course on GitHub](git-and-github.md#putting-the-course-on-github): you
do it once, and after that a click on **Sync Changes** sends every commit there.
[Git and GitHub](git-and-github.md) also explains what is actually happening
here.

## 11. Publish It

The same files publish three ways. Pick the route your course needs today; the
other two stay open.

### A Website

The website is published from GitHub, so
[put the course there](git-and-github.md#putting-the-course-on-github) first.
Then, on GitHub, go to **Settings > Pages** and set **Source** to **GitHub
Actions**; from then on, every push to GitHub rebuilds the public site at
`https://YOUR-USERNAME.github.io/your-project-name/`. [Hosting](hosting.md)
covers the paid-plan requirement for private repositories (free for educators)
and what the site does and does not include.

### A PDF or Word Handout

A Word export needs only pandoc (3.8 or later), a free tool with a double-click
installer on every platform; a PDF export also needs Typst, which is more work
to install. [Exporting](exporting.md#what-you-need) has both, per platform.

Then right-click your module in the tree and choose **Coursewright: Export
Module to PDF/DOCX...**, and pick PDF or Word. The styled file lands in
`exports/`.

> [!TIP]
>
> **Terminal:** `npx coursewright export -m 01-your-module` does the same, using
> your module's folder name. Add `-f docx` for Word, or drop `-m` to export the
> whole course as one document.

### Canvas

Before you connect Canvas, read [Backing up a Canvas course](backups.md). It
takes five minutes and it is the one step in this guide you cannot undo by
retrying. If your Canvas course already has content in it, export it first; if
you can get an empty sandbox course, point the tool at that until you trust it.

Open the command palette and run **Coursewright: Init (Canvas Setup)**. It asks
for three things: your Canvas web address, an access token, and the course ID.
[Canvas setup](canvas-setup.md) shows where to find each one. It then looks the
course up in Canvas and shows you its name; answer `y` when that is the course
you mean. The three go into a `.env` file that stays on your computer and is
never uploaded.

> [!TIP]
>
> **Terminal:** `npx coursewright init` runs the same setup.

Check what would happen on Canvas before anything happens. Open the command
palette and run **Coursewright: Push to Canvas (Dry Run)**. Read that output: it
names each page and file it would create in Canvas. When it says what you
expect, open the panel's `…` dropdown and choose **Coursewright: Push to
Canvas**.

> [!TIP]
>
> **Terminal:** `npx coursewright push --dry-run`, then `npx coursewright push`.

Open the course in Canvas. Your module is there.

Whichever route you took, the other two read the same files: no route locks the
others out, and nothing you wrote belongs to just one of them.

## Where to Go Next

- **[User guide](user-guide.md)**: the course structure and every daily command.
- **[VS Code integration](vscode.md)**: the full reference for the Course
  Manager panel, the palette, and every command.
- **[CLI reference](cli-reference.md)**: every command and flag, for when you
  need one the panel does not reach.
- **[Markdown guide](markdown.md)**: the formatting syntax, links, images, and
  the coloured alert boxes.
- **[Lesson workflow](lesson-workflow.md)**: designing a course with an AI
  assistant, starting from what students should be able to do.
- **[Hosting](hosting.md)** and **[exporting](exporting.md)**: the full guides
  for the publish routes, including the ones you skipped today.
- **[Limitations](limitations.md)**: what the tool will not do, and what to do
  instead.
