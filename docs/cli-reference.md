# CLI Reference

Every `npx coursewright` subcommand but eleven is also a command in the
[VS Code extension](vscode.md): the palette, the sidebar tree, or both. What the
extension does not reach is the flags. This page lists every flag each
subcommand declares, the npm scripts, and the handful of capabilities (listed at
the bottom) that have no extension route at all.

Use this page to look up a flag. For what each command actually does and why,
see the [user guide](user-guide.md); for the sidebar and palette, see
[the VS Code extension](vscode.md).

Every command also takes `-h, --help` to print this same information at the
terminal; [`preview`](#preview) and [`serve`](#serve) take `--help` only.

## The Command and Its Shorter Forms

Every command on this page is written as `npx coursewright <command>`, and that
is the form to type. `npx` finds the `coursewright` command that `npm install`
put in the course's `node_modules/`. Run it from inside the course project, all
but [`new`](#new), which makes one: before `npm install`, or in a folder that is
not a course, npx finds nothing installed and offers to download a release from
the registry, so answer no and install first.

The package also installs the same command under the shorter name `course`,
which the scripts in an existing course's `package.json` may call. Use it in
scripts if you like, never with `npx`: the npm name `course` belongs to an
unrelated package, so `npx course` in the wrong folder, or before `npm install`,
asks the registry for that package instead and runs nothing of Coursewright's.
Today that package holds no command, and npx stops with
`could not determine executable to run`. Should a later release of it hold one,
npx would offer to download and run it.

To type less in your own terminal, add a shell alias. For zsh or bash, put this
line in `~/.zshrc` or `~/.bashrc`:

```bash
alias cw='npx coursewright'
```

For PowerShell, put this function in the file `$PROFILE` names:

```powershell
function cw { npx coursewright @args }
```

Then `cw sync` runs `npx coursewright sync`. Coursewright does not ship `cw` as
a command of its own, because the npm name `cw` is another package too, and a
`cw` command would bring back the problem `course` has.

## A New Course

### `new`

Make a new course in a folder that is new or empty, and install Coursewright in
it. Run it from the folder you keep your courses in, where no project is. During
the 2.0 beta:

```bash
npx coursewright@beta new <folder> [options]
```

From 2.0.0 on, `npx coursewright@latest new <folder>`.

| Flag           | Description                                       |
| -------------- | ------------------------------------------------- |
| `--no-install` | Leave `npm install`, and with it setup, for later |

In order, it:

1. writes the course: the starter this version ships, the same files a release
   puts in the template repository, with the tutorial module, the skills and the
   records [`upgrade`](#upgrade) and [`skills install`](#skills-install) keep.
   The `package.json` names Coursewright at the version that ran, or a later one
   of the same major line;
2. makes a git repository with `main` as its branch, unless the folder is one
   already or is inside one. Any version of git does. It makes no commit: the
   first one is yours, under your name;
3. runs `npm install`, which needs the network, and says what the count of
   vulnerabilities npm ends it with
   [means](troubleshooting.md#npm-install-reports-vulnerabilities);
4. asks, on a terminal, whether to run [`setup`](#setup) now;
5. lists what comes next. The `cd` line there is quoted for your shell, by the
   `SHELL` of a Mac, Linux or Git Bash, and on Windows so that PowerShell and
   the command prompt read it alike. For a name no such line is safe for, one
   with a `$` in it on Windows for example, it gives the folder's path instead,
   and so it does on Windows for a folder on another drive or on a share, where
   `cd` in the command prompt does not go.

It refuses a folder that holds anything, hidden files included, and names what
is in it; a file; and a folder inside a course, also when the command is run in
one. Nothing is written then. Two things may be in the folder, because the
course has nothing by their name and so writes over nothing: the `.git` of a
`git init` or of a repository you just cloned, which stays as it is, and a file
the system left there unasked (`.DS_Store`, `Thumbs.db`, `desktop.ini`). For a
repository that was there, the command says so when its branch is not `main`,
the one the course's website is published from. On Windows it also refuses a
folder with an `&`, a `^` or a `;` anywhere in its path, where
[npm could start no command](troubleshooting.md#a-command-in-a-folder-with--in-its-name-does-not-start)
once the course was made. It reads no `.env` and loads no custom command.

A step that fails later leaves what the ones before it made. Without git, or
with a git that does not work, the course is made without a repository, and the
command says what to run once git is there. When `npm install` fails or you stop
it, the command exits non-zero and names what is done, what is not, and the one
command that finishes it: `npm install`, in the course folder. A second run into
that folder is refused, because it is not empty.

## Setup

### `setup`

First-run wizard: course name, language, templates, look, and Canvas.

```bash
npx coursewright setup [options]
```

| Flag                            | Description                                               |
| ------------------------------- | --------------------------------------------------------- |
| `--language <lang>`             | Course label language (en, nl)                            |
| `--title <title>`               | Course name                                               |
| `--tagline <text>`              | One-line course descriptor                                |
| `--theme <name>`                | Colour theme name or path                                 |
| `--export-style <name>`         | Export style folder name or path                          |
| `--footer <text>`               | Website footer notice, markdown ("none" for none)         |
| `--license <id\|none>`          | Footer licence button (an SPDX id, or none)               |
| `--readme <copy\|keep>`         | Install the course README template                        |
| `--course-home <copy\|keep>`    | Install the course home page template (`course/index.md`) |
| `--course-context <copy\|keep>` | Install the course-context template                       |
| `--writing-style <variant>`     | Writing style baseline (en, en-us, nl-be, nl, keep)       |
| `--tutorial <keep\|remove>`     | Keep or remove `course/01-getting-started`                |
| `--no-canvas`                   | Skip the Canvas connection question                       |
| `-y, --yes`                     | Take the answers from the flags and never prompt          |

Run with no flags for the interactive wizard. `-y` is what makes it scriptable:
it never prompts, and a question without a flag takes the answer that changes
nothing. A setting in `course.config.yml` keeps its current value, no template
is installed, the tutorial module stays, and Canvas is not connected. A flag is
held to what the wizard takes as an answer, before anything is written: a
language Coursewright has labels for, a title that is not empty, a theme and an
export style that exist, a licence and a writing style from their lists, and one
line for a text. The command then stops, names every flag it cannot use and
leaves the project as it was. Without a terminal to prompt in, the command
behaves as if `-y` were given.

In `course.config.yml` it changes the line of each answer that differs from what
the file says, and nothing else: comments, quotes, line endings and the settings
you left out stay as they are. A setting that is not on a line of its own, such
as `export: { style: generic }`, is yours to change: the command names it and
exits non-zero. No file is written before every answer is in and every file can
take it, so a run that stops leaves the project as it was.

`--footer` and `--license` set the two footer entries
[The Site Footer](customisation.md#the-site-footer) describes. `--footer none`,
or an empty string, writes `text: ""` for no notice at all. `--license` takes
one of the identifiers listed there, in any case, or `none`, and stops with an
error naming them on anything else. Leave either flag out and its entry stays as
it is.

### `init`

Interactive setup for Canvas API credentials and sync file.

```bash
npx coursewright init
```

It asks for the Canvas address, an API token and the course ID; the address of
the course answers the first and the last at once. Then it makes one request,
for that course, shows the course's name and asks whether it is the right one.
Only a `y` writes `.env` and `.canvas-sync.json`. An unreachable host, a refused
token, a course the token cannot see and an `n` each end the run with a non-zero
exit and both files as they were. So does a `.env` that git tracks or does not
ignore, before the first question.

No flags beyond `-h`: it runs in a terminal, or with every answer piped in. See
[Canvas setup](canvas-setup.md).

`init`, the four sync commands below and the two resets under
[Advanced](#advanced) are listed under their own `Canvas:` heading in
`npx coursewright --help`. In a course that is not connected to Canvas yet, with
no `.canvas-sync.json` in the project and none of `CANVAS_API_URL`,
`CANVAS_API_TOKEN` and `CANVAS_COURSE_ID` set in `.env` or the shell, the help
shows `init` alone there and ends with a line saying how to connect, and `sync`,
`push`, `pull`, `status`, `reset-sync-state` and `reset-canvas` refuse when
typed, naming `npx coursewright init`. Outside a project the help lists them
all. See [Canvas Sync](user-guide.md#canvas-sync).

## Syncing with Canvas

`sync`, `push`, `pull` and `status` are one reconcile engine with the direction
pinned differently; see
[One engine, four commands](user-guide.md#one-engine-four-commands) for what
each one decides and [Backups](backups.md) before you run any of them against a
course that already holds content.

### `sync`

Two-way sync with Canvas: newest wins, nothing is deleted.

```bash
npx coursewright sync [options]
```

| Flag                       | Description                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------- |
| `--dry-run`                | Show what would happen without writing anything                                         |
| `-m, --module <module...>` | Only sync these modules: a folder name, a number, a range or a list                     |
| `--prune-canvas`           | Delete Canvas items and modules gone locally                                            |
| `--prune-local`            | Delete local files and folders gone from Canvas                                         |
| `--prune`                  | Both `--prune-canvas` and `--prune-local`                                               |
| `--conflict <policy>`      | Who wins when both sides changed: `newest`, `local`, `canvas`, `ask` (default `newest`) |
| `--order <policy>`         | Who wins when both sides reordered: `local`, `canvas`, `ask` (default `ask`)            |
| `-y, --yes`                | Never ask: confirm a prune, and skip every other question                               |

`--conflict` and `--order` only come up when both sides changed the same item or
reordered the same module; see
[Who wins when both sides moved](user-guide.md#who-wins-when-both-sides-moved).
A prune only runs unattended with `-y`; without it, `sync --prune-canvas` in a
script skips the deletion, says so and exits non-zero.

`-m` takes the same four forms as it does for [`export`](#export), here and on
`push`, `pull` and `status`:

```bash
npx coursewright sync -m 03-css-basics   # a folder name
npx coursewright sync -m 03              # a number, the module whose folder starts 03
npx coursewright sync -m 03-05           # a range, every module from 03 to 05
npx coursewright sync -m 03,05           # a list, also written -m 03 05
```

A number finds whatever its full folder name would: besides the folders under
`course/`, a module only the sync state remembers, such as one deleted here,
and, except on `push`, a Canvas module not yet pulled. A number or range that
matches nothing stops the run, and so does a number two folders share. A full
folder name nothing answers to is refused as it always was; see
[Troubleshooting](troubleshooting.md#no-module-named-and-module-not-found).

### `push`

Push local course content to Canvas.

```bash
npx coursewright push [options]
```

| Flag                       | Description                                                                         |
| -------------------------- | ----------------------------------------------------------------------------------- |
| `-m, --module <module...>` | Only push these modules: a folder name, a number, a range or a list                 |
| `--dry-run`                | Show what would happen without writing to Canvas                                    |
| `--prune-canvas`           | Delete Canvas modules and items that no longer exist locally                        |
| `--reorder`                | Put every module's Canvas items in the local order, also where Canvas was reordered |
| `--prune`                  | Gone: errors out and names `--prune-canvas`                                         |

`--prune` is not a silent alias: `push --prune` exits with an error pointing at
`--prune-canvas`, because push only ever writes to one side, and the old flag
name no longer says which. `push` has no `-y`: it cannot run a prune unattended,
so a scripted `push --prune-canvas` skips the deletion and exits non-zero.

The first push to a Canvas course that already holds content asks whether to
continue, and no flag answers that either. Without a terminal the run says that
it waits for a `y` on its input, and it stops with nothing done when none comes:
`echo y | npx coursewright push` gives it one. See
[Running without a Terminal](user-guide.md#running-without-a-terminal).

A plain push takes a module's order to Canvas only when the files are the side
that was reordered. A module reordered in Canvas, or on both sides, it leaves as
it is and names in the report. `--reorder` puts the local order on Canvas for
every module whose two sides disagree, whichever side moved, which makes it the
fix for a module an earlier run put out of order in Canvas. It reverts a drag
made in Canvas on purpose just the same, so run `push --reorder --dry-run`
first: the **Ordering** section lists each module it would reorder. See
[Who Wins When Both Sides Moved](user-guide.md#who-wins-when-both-sides-moved).

### `pull`

Pull course content from Canvas into local markdown files.

```bash
npx coursewright pull [options]
```

| Flag                       | Description                                                         |
| -------------------------- | ------------------------------------------------------------------- |
| `-m, --module <module...>` | Only pull these modules: a folder name, a number, a range or a list |
| `--dry-run`                | Show what would happen without writing anything                     |
| `--prune-local`            | Delete local files and folders that no longer exist in Canvas       |
| `-f, --force`              | Write over local files git holds no copy of                         |

`--force` switches off the git guard that otherwise protects a local file that
is modified, untracked or ignored. Commit before you use it; see
[Backups](backups.md). It asks first, and no flag answers that question: in a
script, `echo y | npx coursewright pull --force` does.

A page that holds an element no pull writes into a file, a merged table cell or
a `<picture>` say, is written over your file only after you say so. Without a
terminal it is skipped and the run fails; see
[Running without a Terminal](user-guide.md#running-without-a-terminal). `sync`
asks the same.

### `status`

Show what a sync would do, without writing anything.

```bash
npx coursewright status [options]
```

| Flag                       | Description                                                              |
| -------------------------- | ------------------------------------------------------------------------ |
| `-m, --module <module...>` | Only report on these modules: a folder name, a number, a range or a list |

`status` reads Canvas on every run: there is no offline mode. Below the report
it lists every module and item that is
[unpublished](frontmatter.md#published-or-not).

It exits 1 for a course that a sync would refuse, and for one with an item that
the run would refuse, which it names below the report; a course with changes
waiting exits 0. A dry run of `sync`, `push` or `pull` follows the same rule.
[One Engine, Four Commands](user-guide.md#one-engine-four-commands) lists the
cases.

### `validate`

Check course content for errors before pushing.

```bash
npx coursewright validate
```

No flags beyond `-h`. An error makes it exit non-zero, a warning does not.

A `.env` that git tracks is an error, because a push would publish your Canvas
API token. Only git is asked, and nothing in the file is read or printed. See
["Git Tracks .env"](troubleshooting.md#git-does-not-ignore-env-or-git-tracks-env).

A page whose frontmatter cannot be read is an error, with the file, the line and
the correction where it can tell one. It looks at every `.md` and `.mdx` file
under `course/` for that, `index.md` and a page nested too deep to be an item
included. `sync`, `push`, `pull`, `status`, `build`, `preview`, `export` and
`export-toc` stop on such a file with the same message, before they send or
write anything. See
["the frontmatter is not valid YAML"](troubleshooting.md#the-frontmatter-is-not-valid-yaml).

A link or an image whose address starts with `/` is looked up where the website
finds it: a file in your project's `static/` folder, or a markdown file in
`course/`. One that starts with `@site/` is a path from the project folder, into
`course/` or `static/`. What the build does not find is an error, and what it
does find a warning, because such an address works on the website only: Canvas
and an export need the path from the page. An address with `pathname:` gets the
same warning, and is not looked up. Write such an address inline, as
`[text](/plan.pdf)` or `![alt](/img/logo.png)`. In an HTML tag
(`<a href="/plan.pdf">`) or behind a reference (`[r]: /plan.pdf`) the website
build stops on a link to a file, so that is an error too; an image in an HTML
tag shows only while the website is at the root of its address, which gets a
warning.

A link to a file behind a reference that starts from the page, `[plan][r]` with
`[r]: _files/plan.pdf`, is an error as well, with the inline form that works:
the website follows such a link to a page (`[r]: 02-setup.md`) and to nothing
else, and its build stops on it. An image written that way is to the website the
same image written inline, so it is shown, and one whose file is not there is an
error, because the build stops on it. A push sends it to Canvas as it sends an
inline image. In a course that uses Canvas, the one link behind a reference that
is no error, to a file without an extension (`[l]: _files/LICENCE`), gets a
warning that it will not sync: a push uploads the file of an inline link only.

A link or an image with a comment for an address, `[plan](<!-- todo -->)` or
`[plan][p]` with `[p]: <!-- todo -->`, is an error: the website reads the
comment's angle brackets as those around an address, and its build stops on the
file it does not find. Write the address there, or take the brackets away. A
comment behind a definition that no link uses gets no error. A comment beside
the address, before it in `[plan](<!-- old.md --> plan.md)` or behind it in
`[plan](plan.md <!-- old.md -->)`, gets a warning: the build passes, and the
website makes no link of either and shows the brackets as text, with the comment
hidden. Take the comment out of the parentheses. A comment on the line of a
definition, `[p]: <!-- old.md --> plan.md` or `[p]: plan.md <!-- the plan -->`,
gets a warning as well: the website reads no definition there, and shows that
line as text and `[plan][p]` with it. A comment on the line below the definition
is fine.

A comment that ends before its `-->` gets a warning when something below it
shows, since that may be a solution its author meant to hide: one between two
tags, which
[a blank line ends](limitations.md#the-website-and-the-exports-have-less-small-print),
and one in a quote or a list item that the next quote or item ends. Any other
comment without a `-->` gets a warning that says what it hides: the rest of the
page, or the rest of the quote, the list item or the footnote it is in, below
which the text shows again. A typing error, `->`, is enough for that. A comment
that is closed and hidden whole gets none, blank lines in it or not. A `<!--`
that starts no comment gets a warning too: behind other text on its line it
starts one only when its `-->` is in the same paragraph, or the same cell of a
table, and else the website, Canvas and an export show it as text with
everything behind it. One written as `\<!--` or in code is meant as text and
gets none.

In a page the website reads as MDX, an `.mdx` page or any page of a course with
[`markdown.mdx: true`](customisation.md#markdown-or-mdx), a comment that is not
closed hides nothing: the build stops on it. So there `validate` has an error,
with the line, for a comment without a `-->`, for one behind text whose `-->` is
not in the same paragraph, heading or cell, for an empty one, `<!---->`, and for
one on a line that starts with a tag or a `{…}`, `</div> <!-- end -->`, closed
or not. A blank line between two tags does not end a comment on that website.
Canvas and an export read a `.md` page as in any course, so what is below the
blank line shows there, and that is a warning.

A link to a folder, `[next](../02-next/)`, is an error in every form, with a
page of that folder to link to instead: the website has no page at the name of a
numbered folder, and its build stops on the link. One that leads to the page of
a folder without a number (`../extra/` with an `extra/index.md`) or to the home
page (`../`) gets a warning: it works on the website only, and Canvas has no
page for a folder. A markdown image that names a folder is an error too, one of
the course or of the website (`![plan](/)`, `![plan](/img/)`), and so is one
without an address, `![plan]()` or `![plan][p]` with `[p]: <>`, on which the
build stops where it passes a link written so, and one with only a fragment or a
query for its address, `![plan](#top)` or `![plan](?x=1)`. An image whose
address is a page, `![plan](02-setup.md)`, is a warning: the build passes, the
website and Canvas show no image there, and a PDF export stops on it. In a
project with a `docusaurus.config.js` of its own or a `src/pages` folder the
link is a warning: `validate` does not read the pages those add, and one of them
may have that address.

A link to a page that says `draft: true` is an error. That is a key of
Docusaurus's own: the website leaves the page out when it is built, and that
build stops on a link to it. The preview shows a draft, so the link works there,
and `validate` speaks of the build. A sync and an export do not know the key and
take the page as any other. To keep a page from students everywhere, write
`published: false` instead: the build then keeps the words of a link to it. Two
forms the build does not stop on, an inline link through `@site/` and the page
shown as an image, are no error: the website leaves the link or the image out,
as it does for an unpublished page.

A website without a page at its root is an error too: the title in the
navigation bar leads there from every page, and the build stops on it. That is
what a course has whose home page, `course/index.md`, is missing, says
`published: false` or `draft: true`, or has an address of its own in `slug`. A
`course/README.md` is as good, and so is any other page that says `slug: /`. In
a project with a `docusaurus.config.js` of its own or a `src/pages` folder it is
a warning, because the page may be among those that `validate` does not read; a
`src/pages/index.md` counts.

Two pages the website cannot tell apart are an error as well. It knows a page by
its path without the numbers, so `37-pub.md` and `38-pub.md` in one folder are
one page to it, and so are `01-intro/01-goals.md` and `02-intro/01-goals.md`, a
`.md` and an `.mdx` file of one name, and `pub.md` beside `02-pub.md`. The build
stops on them, also when one of the two is unpublished or a draft. Give one of
them another name in the part after the number. Canvas and an export have no
such rule, and a project with a `docusaurus.config.js` of its own, which can
keep the numbers, gets a warning.

A value in the frontmatter that the website reads in another way than the
commands is a warning, with its line, both readings and the value in quotes. The
website reads frontmatter as YAML 1.2, and a sync, an export and every other
command as YAML 1.1, where `1:30` is ninety and `010` is eight: a page with
`title: 1:30` is called "1:30" on the website and 90 on Canvas. In quotes,
`title: "1:30"`, it is the same text everywhere. A few forms the website does
not read at all, such as a tab in front of a key, and its build stops on that
page, so they are an error. Only a page the website has is read this way. Should
the reader of the website not load, one warning says that none of this was
checked.

An address in other capitals than its file (`_files/Photo.JPG` for `photo.jpg`)
is an error with both spellings, and so is a `file_ref` or a `quiz_ref`. The
error ends with the address as you have to type it, `%20` for a space included.
Such an address opens on macOS and Windows, but not where the website is built,
which is a Linux machine, and Canvas counts capitals in a file name as well. A
`file_ref` or a `quiz_ref` with a backslash between its folders,
`_files\photo.jpg`, gets a warning: write `/`.

An accented letter has two forms that look the same: one character, or a letter
with an accent behind it. A keyboard types the first, and the Finder gives a
file the second. An address in the other form than its file is an error that
writes both out (`caf\u00e9.pdf` and `cafe\u0301.pdf`): macOS opens the file all
the same, and the machine that builds the website does not. That machine has the
names as git commits them, and on a Mac git commits an accented letter as one
character whatever the Finder gave the file (the `core.precomposeunicode`
setting, which `git init` and `git clone` turn on there). So on a Mac one case
passes, a typed address of a file named in the Finder, for anything but a page,
and one that looks right is an error: an address with the loose accent, also
when the file has the very same name. In a repository without that setting, and
on Linux and Windows, the name as the folder lists it is the one that counts. A
name without accents avoids the question.

An `.mdx` file is
[a page of the website only](customisation.md#markdown-or-mdx), so there is a
warning for each, and one for each page that links to one. Its frontmatter and
its links are checked like those of a page.

The home page, `course/index.md`, and any other `.md` page beside the modules,
such as `course/LICENSE.md`, are on the website only as well. Their frontmatter,
their links and images, and the HTML tags in them are checked like those of a
page in a module; what concerns Canvas and an export alone is not. They and an
`.mdx` page may also name a page by its address on the website, as in
`[start](/getting-started/first-steps)`, which is an error in a page that can go
to Canvas. A page in a module that links to one of them gets a warning, since
the link leads nowhere on Canvas. A push says the same of each of these links,
in the same words, and leaves them as they are written.

An `.svg` under `course/` that links to a picture instead of holding it is a
warning, with the file and the address: the picture shows nowhere, and a path on
your computer is published with the drawing. So is a path that a drawing program
left in a note of its own, which is a warning too. See
[Limitations](limitations.md#the-website-and-the-exports-have-less-small-print).

`course.config.yml` is checked as well: a key Coursewright does not know, or a
value it cannot use, is an error with the path of the key. See
[Mistakes in the Settings](customisation.md#mistakes-in-the-settings).

In a course that uses Canvas it warns about each module, subsection and item
without a [`published` key](frontmatter.md#published-or-not), which is
unpublished. Those whose publish state no sync has taken from Canvas yet are one
line together, which says to run `npx coursewright sync`. There it also warns
about a published page that links to or shows a file an unpublished file item
wraps, and names the two. They are
[one file on Canvas](frontmatter.md#published-or-not), so students cannot open
it from the page either. The same goes for a published page that shows, as an
image, an unpublished file without a wrapper, or a file in an unpublished
module: the website and the exports leave the image out.

Two items of one type and title in a module are a warning there as well, one in
a subsection and one outside it included, and so are two subsections with one
label. Only `.canvas-sync.json` tells a sync which is which on Canvas. Without
it, after `reset-sync-state` or in a first sync with a course that has them, a
`push` or a `pull`
[claims none of them](limitations.md#push-reconciles-a-modules-item-list) and
makes a second copy of each. Keep them if they are meant to share the title.

What shows on the website and not on Canvas is a warning there too. A page with
an `<img srcset>` gets one with the line of the first: Canvas shows the image in
its `src` alone, and the warning gives the `<picture>` to write instead. So does
a page with a footnote, and each file in `_files/` that a player or a frame in
HTML names, or a definition (`[d]: _files/diagram.png`): a push uploads neither.
None of them counts in a comment or in code, a fenced or an indented block as
well as a span. See
[Push and Pull Are Not a Merge](limitations.md#push-and-pull-are-not-a-merge).

## Modules

### `new-module`

Create a new course module folder with `_category_.json`, marked as
[published](frontmatter.md#published-or-not).

```bash
npx coursewright new-module [options]
```

| Flag                      | Description                                      |
| ------------------------- | ------------------------------------------------ |
| `-n, --name <name>`       | Module name (skips the interactive prompt)       |
| `-p, --position <number>` | Position number (default: after the last module) |

### `move-module`

Move a course module to a different position.

```bash
npx coursewright move-module [options]
```

| Flag                      | Description                                                                     |
| ------------------------- | ------------------------------------------------------------------------------- |
| `-m, --module <folder>`   | Module folder name or number (with `--position`, skips the interactive prompts) |
| `-p, --position <number>` | New position                                                                    |

### `rename-module`

Rename a course module.

```bash
npx coursewright rename-module [options]
```

| Flag                    | Description                                                                 |
| ----------------------- | --------------------------------------------------------------------------- |
| `-m, --module <folder>` | Module folder name or number (with `--name`, skips the interactive prompts) |
| `-n, --name <name>`     | New module name                                                             |

### `delete-module`

Delete a course module and renumber remaining modules.

```bash
npx coursewright delete-module [options]
```

| Flag                    | Description                                                   |
| ----------------------- | ------------------------------------------------------------- |
| `-m, --module <folder>` | Module folder name or number (skips the interactive prompt)   |
| `-y, --yes`             | Confirm deletion without prompting (required with `--module`) |

`-m` names one module, by its folder name or by its number (`-m 03` or `-m 3`).
A range or list that selects more than one module is refused, and so is a number
two folders share. A number makes a typo easier to commit:
`npx coursewright delete-module -m 3 -y` deletes whichever module is number 03,
where a mistyped name only failed. The output names the folder it deleted.
Nothing leaves your machine, so a commit is what brings it back; see
[What Git Backs Up](backups.md#what-git-backs-up-and-what-it-does-not).

A folder is named after the module: lowercase, with hyphens, and with an
accented letter as its base letter, so `--name "Één inleiding"` makes
`02-een-inleiding/`. `new-module` and `rename-module` refuse a name without a
letter from a to z or a digit, which leaves nothing for the folder; give another
name and write the one you want as `label` in the module's `_category_.json`.
The item commands name a file the same way, and there the title is `title` in
the frontmatter.

None of the module commands touch Canvas; the object stays there, reported as
`Orphaned on Canvas`, until a prune removes it.

## Items

Item commands auto-detect the current module when run from inside a module
folder.

With `CW_RESULT=1` in the environment, `new-item`, `rename-item`, `move-item`
and `movetomodule-item` also print one line saying what they did, for a program
that runs them rather than a person: `CW_RESULT` followed by a JSON object, with
paths relative to the project root and written with forward slashes, such as
`CW_RESULT {"created":["course/03-loops/04-arrays.md"]}`. A rename prints
`{"renamed":{"from":…,"to":…}}` and both moves `{"moved":{"from":…,"to":…}}`.
The line is never printed otherwise, and never for a run that failed.

A path these commands take, as `--path`, `--source`, `--target` or the `--file`
of `split-item`, has to name an item: a page, another file or a subsection
inside a module folder. A file outside `course/`, the course home page, a module
and an internal file such as `_category_.json` are refused, and so is what a
sync and an export
[skip as well](limitations.md#the-folder-structure-is-a-contract): a symbolic
link, a folder nested too deep and an `.mdx` page. None of them is renumbered
along with the items around it either.

### `new-item`

Create a new item (page, assignment, discussion, url, subsection, file) in a
module, marked as [published](frontmatter.md#published-or-not).

```bash
npx coursewright new-item [options]
```

| Flag                        | Description                                                                 |
| --------------------------- | --------------------------------------------------------------------------- |
| `-m, --module <folder>`     | Module folder name or number (with `--type`, skips the interactive prompts) |
| `-s, --subsection <folder>` | Subsection folder name within the module                                    |
| `-t, --type <type>`         | Item type: page, assignment, discussion, url, subsection, file              |
| `-n, --name <name>`         | Item name (required unless `--type` is file)                                |
| `-p, --position <number>`   | Position (default: after the last item)                                     |
| `--url <url>`               | External URL (for type url): an `http://` or `https://` address             |
| `--points <number>`         | Points possible (for type assignment)                                       |
| `--file <path>`             | Path to the file to add (for type file)                                     |

`--file` names a file outside `course/`, which is copied and stays where it is.
One that is in the course already is refused: `move-item` and
`movetomodule-item` move an item. A file is copied under a name of the kind
every item has: `Has Space.PDF` becomes `13-has-space.pdf`. Its title on the
website and on Canvas is read from that name. For a title of your own, put the
file in `_files/` and write [a file item](frontmatter.md#file-item) for it. A
markdown file is copied as what it is in a module, a page: `Notes.MD` becomes
the page `13-notes.md`. An `.mdx` file is refused, because it is
[a page of the website only](customisation.md#markdown-or-mdx) and no item: put
it in the module folder yourself.

### `move-item`

Move an item to a new position within its module.

```bash
npx coursewright move-item [options]
```

| Flag                      | Description                                                         |
| ------------------------- | ------------------------------------------------------------------- |
| `--path <path>`           | Path to the item (with `--position`, skips the interactive prompts) |
| `-p, --position <number>` | New position                                                        |

### `movetomodule-item`

Move an item to a different module.

```bash
npx coursewright movetomodule-item [options]
```

| Flag                       | Description                                                          |
| -------------------------- | -------------------------------------------------------------------- |
| `--path <path>`            | Path to the item (with `--to-module`, skips the interactive prompts) |
| `--to-module <folder>`     | Destination module folder name or number                             |
| `--to-subsection <folder>` | Destination subsection folder name                                   |
| `-p, --position <number>`  | Position in the destination (default: last)                          |

`--to-subsection` takes the folder name of a subsection of the destination
module. Anything else is refused with the names of the subsections there are: a
path, `..`, or an internal folder such as `_files`.

A subsection moves to the root of a module only, because subsections never nest.
`--to-subsection` with one as the item to move is refused, and nothing changes.

### `rename-item`

Rename an item in a module.

```bash
npx coursewright rename-item [options]
```

| Flag                | Description                                                     |
| ------------------- | --------------------------------------------------------------- |
| `--path <path>`     | Path to the item (with `--name`, skips the interactive prompts) |
| `-n, --name <name>` | New item name                                                   |

A name another file or folder beside it already has is refused, and nothing is
renamed. Capitals make no difference there, because `05-Lists.md` and
`05-lists.md` are one file on a Mac and on Windows; a file can still be given
its own name in another spelling. The name is a title: a slash between words is
part of it (`TCP/IP`), and a name written as a path (`../02-more/notes`) is
refused, since a rename never moves a file. `rename-module` keeps to the same
rules.

### `delete-item`

Delete an item from a module and renumber remaining items.

```bash
npx coursewright delete-item [options]
```

| Flag            | Description                                                 |
| --------------- | ----------------------------------------------------------- |
| `--path <path>` | Path to the item (skips the interactive prompts)            |
| `-y, --yes`     | Confirm deletion without prompting (required with `--path`) |

### `merge-items`

Merge two items in a module into one. The source's body is appended to the
target's under a `##` heading carrying the source's title, so the merged-in
material keeps its name and its start is visible on the page.

```bash
npx coursewright merge-items [options]
```

| Flag                  | Description                                                                                         |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `-s, --source <path>` | Source file, appended under its title then deleted (with `--target`, skips the interactive prompts) |
| `-t, --target <path>` | Path to target file (keeps frontmatter)                                                             |
| `-y, --yes`           | Confirm deleting the source without prompting (required with `--source` and `--target`)             |

The prompts take both items from one folder. With `--source` and `--target` the
two may be in different folders, as they may in the Course Manager: the items
left in the source's folder are renumbered to close the gap, and the target's
folder is left as it is. The addresses in the source's text are written from the
target's folder. From another module the binaries only the source uses go along
to the `_files/` folder of the target's module, by the rules the user guide
gives under [Links Follow a Rename](user-guide.md#links-follow-a-rename), each
with a line that starts with `[merge-items] Moved`.

A page has one definition for a label (`[plan]: _files/plan.png`) and one text
for a footnote (`[^1]: …`), and uses the first of two. So two pages that define
one label for two addresses, or one footnote for two notes, are not merged: the
command names both lines and changes nothing. Give the label another name in one
of the two pages, where it is defined and in each place that uses it, and merge
again. The same holds for text in brackets in one page that the other page has a
definition for, which would be a link in the merged page.

### `split-item`

Split an item at a given line into two files.

```bash
npx coursewright split-item [options]
```

| Flag                  | Description                                                              |
| --------------------- | ------------------------------------------------------------------------ |
| `-f, --file <path>`   | Path to the file to split (with `--line`, skips the interactive prompts) |
| `-l, --line <number>` | Line number to split at                                                  |
| `--title <name>`      | Title for the new second file (only read with `--file` and `--line`)     |

The line `--line` names is the last one of the first half, counted as an editor
counts it: from the top of the file, frontmatter included. Both halves keep the
line endings the file has.

A definition stands once in a page, mostly at its end: the address behind a
label (`[plan]: _files/plan.png` for `![The plan][plan]`) and the text of a
footnote. A half that uses one from the other half gets a copy of it, and the
command says so:

```
[split-item] 02-page.md uses [plan], defined in the other half, and has a copy of that definition.
```

None of the item commands touch Canvas either; see the note under
[Modules](#modules).

## The Publish State

### `publish` and `unpublish`

Mark items, subsections and modules as published or unpublished on Canvas. They
set the [`published` key](frontmatter.md#published-or-not) in the files and
nothing else: no request to Canvas and no change to the sync state. The next
`sync` or `push` carries it over. In the Course Manager they are **Publish** and
**Unpublish** in a row's right-click menu, and **Coursewright: Publish
Everything...** in the palette; see
[Published and Unpublished Rows](vscode.md#published-and-unpublished-rows).

```bash
npx coursewright publish [paths...] [options]
npx coursewright unpublish [paths...] [options]
```

| Flag        | Description                                                                  |
| ----------- | ---------------------------------------------------------------------------- |
| `-a, --all` | Also everything in the folders given; the whole course when no path is given |

A path is read from the folder you are in, so inside a module folder the
filename alone will do, and else from `course/`. What it names decides which key
changes:

| Path                            | What changes                                                        |
| ------------------------------- | ------------------------------------------------------------------- |
| A markdown item                 | `published` in its frontmatter, and no other line                   |
| A file without a wrapper        | Its place in `unpublished_files` in the `_category_.json` beside it |
| A subsection or a module folder | `customProps.published` in its own `_category_.json`                |

A module's key is the module's alone: publishing one publishes nothing in it,
unless you add `--all`. A path that names something else (a file in `_files/`,
the course home page) is refused, and then nothing is changed for the other
paths either.

Two file items can be for one file, which on Canvas is open or closed for both.
Unpublished wins, so a `publish` of one of them names the other when that one is
still unpublished: students cannot open the file until both are published, and
the next `sync` would unpublish the first again. An `unpublish` names the items
it closes the file for as well. Neither changes the other item; see
[Published or Not](frontmatter.md#published-or-not).

```bash
npx coursewright publish course/03-loops/02-lab.md   # one item
npx coursewright publish --all course/03-loops       # a module and all in it
npx coursewright unpublish course/03-loops           # hide the module, keep the rest
npx coursewright publish --all                       # the whole course
```

Where the publish state was never taken from Canvas, in a course that has not
synced since Coursewright records it, the next `sync` writes Canvas's state over
yours. The command says so; run `sync` first and mark afterwards. In a course
that does not use Canvas, what is marked as unpublished is kept off the website
and out of the exports: a page, a file, and a module with everything in it. The
key of a subsection does nothing there, and neither does a key that is not
there.

## Glossary

### `build-glossary`

Regenerate module glossary pages from the canonical glossary YAML.

```bash
npx coursewright build-glossary [options]
```

| Flag                    | Description                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------ |
| `-m, --module <name>`   | Only rebuild one module: a folder name or number                                     |
| `-g, --glossary <path>` | Path to the glossary YAML file (default: `sources/reference-materials/glossary.yml`) |
| `--check`               | Do not write; exit non-zero if any page is out of date                               |

`--check` is the one built for CI or a pre-push hook. It compares what the page
says: the line endings a Windows checkout gave it do not make it out of date.
See the [lesson workflow](lesson-workflow.md) for the glossary file format.

## Checks

### `check`

Run every pre-ship check and exit non-zero if any failed.

```bash
npx coursewright check
```

No flags beyond `-h`. The checks run in this order, each as its own process so
one failure does not stop the rest: `validate`; `build-glossary --check` when
`sources/reference-materials/glossary.yml` exists, reported as skipped when it
does not; `check-links`; then every entry of `checks.extra` in
`course.config.yml`, split on whitespace into a subcommand and its flags. An
entry the CLI does not know fails the run, and `check` itself is refused as an
entry, because it would never end. [`hooks install`](#hooks-install) installs
the package's `pre-push` hook, which runs this command before every `git push`;
`git push --no-verify` bypasses it. The course CI workflow,
`.github/workflows/course-checks.yml`, runs it too.

Then it fails when `theme:` or `export.style:` in `course.config.yml` names
neither a built-in nor a file or folder in the project that exists, which a
build, an export and a push would otherwise each stop on.

It warns while a script in `package.json` has `--allow-leaks`, and names the
script. In the `build` script, or in one that script runs, a deploy then
publishes the site whatever [`build`](#build) finds in it.

It warns when nothing in `.gitattributes` keeps the line endings of the course
the same on every platform, and names the line to add (`* text=auto eol=lf`,
which the starter ships). Git is asked, so any rule that comes to the same
counts, and a folder that is no git repository is skipped.

Last, it warns when the files [`upgrade`](#upgrade) keeps current, or the
skills, lag the installed version of Coursewright, or have no record yet, and
names `npx coursewright upgrade`. When it is the installed version that lags,
behind what the course asks for, it names `npm install` instead. Both are
warnings and never a failure: a course that has just moved to a new version
would otherwise fail every push until somebody ran the upgrade.

### `check-links`

Report every relative markdown or image link whose target does not exist on
disk.

```bash
npx coursewright check-links [options]
```

| Flag              | Description                                                   |
| ----------------- | ------------------------------------------------------------- |
| `--root <folder>` | Scan this folder instead of the configured roots (repeatable) |

The roots are `checks.links.roots` in `course.config.yml`, `course` alone by
default. `validate` already resolves the links of the pages of the website; this
is the plain filesystem check beside it. It reads every `.md` and `.mdx` file
under each root, `course/index.md`, `course/LICENSE.md` and folders nested
deeper than a module takes included, and asks of each relative link only whether
the target exists. A link is one in markdown, with its address behind it or in a
definition (`[plan][p]`, `[p][]` or `[p]` with `[p]: 02-plan.md`), or one
written as HTML: an `<a href>`, an `<img>`, and the file of a player or a
picture (the `src` of a `<video>`, an `<audio>`, a `<source>` and a `<track>`, a
`poster` and a `srcset`). A definition is checked once, on its own line, however
many links use it, and not at all when none does, as `validate` has it. A
footnote is no link. A link in markdown inside a comment is checked, as
`validate` checks it, and a definition there is not. An address that is itself a
comment, `[plan](<!-- todo -->)`, or that has one beside it in the parentheses,
`[plan](<!-- old.md --> plan.md)` or `[plan](plan.md <!-- old.md -->)`, is
reported as that, with what to do, unless the link stands in a comment or in
code. So is a definition with a comment on its line,
`[p]: <!-- old.md --> plan.md`, which is none on the website. Links in code
blocks and inline code are ignored, and addresses with a scheme (`https:`,
`mailto:`, `tel:`) and site-absolute paths are left alone. Exits non-zero when
any link is broken. See [pre-ship checks](customisation.md#pre-ship-checks) for
the config key.

### `hooks install`

Install the git hook the package ships, so every `git push` from the project
runs `npm run check` first and stops when it fails.

```bash
npx coursewright hooks install
```

No flags beyond `-h`. It copies the package's `pre-push` script into the `hooks`
folder of the project's git repository and makes it executable, replacing a
`pre-push` hook that is already there. Run it again after an update to take a
newer copy. Outside a git repository it says so and exits 0. It takes no project
lock and does not check the sync state.

## Search

### `search`

Find a word or phrase in your course markdown files.

```bash
npx coursewright search [options] <keyword>
```

| Flag                    | Description                                             |
| ----------------------- | ------------------------------------------------------- |
| `-C, --context <lines>` | Lines of context to show around each match (default: 2) |
| `--evaluations`         | Also search the `evaluations/` directory                |
| `--sources`             | Also search the `sources/` directory                    |
| `--case-sensitive`      | Match upper/lower case exactly                          |

By default only `course/` is searched.

## Export

### `export`

Export course materials to PDF, DOCX or plain markdown (PDF and DOCX need pandoc
and typst).

```bash
npx coursewright export [options] [paths...]
```

| Flag                       | Description                                                      |
| -------------------------- | ---------------------------------------------------------------- |
| `-m, --module <module...>` | Export whole modules: a folder name, a number, a range or a list |
| `--toc <file>`             | Export the items listed in a TOC file, in its order              |
| `--flagged`                | Only include items with frontmatter `export: true`               |
| `-f, --format <format>`    | Output format: pdf, docx or md (default: pdf)                    |
| `-o, --output <path>`      | Output file path; never the TOC file or a course item            |
| `--title <text>`           | Title-page title                                                 |
| `--subtitle <text>`        | Title-page subtitle                                              |
| `--style <name\|path>`     | Export style to use, overriding `course.config.yml`              |
| `--template <path>`        | Override the Typst template                                      |
| `--reference-doc <path>`   | Override the reference.docx                                      |
| `--var <key=value>`        | Pandoc variable (repeatable)                                     |
| `--keep-markdown`          | Also write the intermediate combined markdown                    |
| `--sample`                 | Export the kitchen-sink style sample                             |

`-m` names its modules in four forms, which mix freely:

```bash
npx coursewright export -m 03-css-basics   # a folder name
npx coursewright export -m 03              # a number, the module whose folder starts 03
npx coursewright export -m 03-05           # a range, every module from 03 to 05
npx coursewright export -m 03,05           # a list, also written -m 03 05
```

One module is titled after the module; several take the course title and come
out as one document with a heading per module. `-m` takes several values, so it
swallows any path after it and stops with `Not a module`; a path before it is
refused too, since a module and item paths do not combine in one export.

`-f md` writes the same selection as a plain markdown file, needs neither pandoc
nor typst, and ignores `--style`, `--template`, `--reference-doc`, `--var` and
`--keep-markdown`.

`--var section-numbering=1.1.` numbers the headings of one PDF run, whatever
`export.number_headings` in `course.config.yml` says; see
[Customisation](customisation.md#branding).

With no path, module, TOC or `--flagged` scope, `export` renders the whole
course. See [Exporting](exporting.md) for the install requirements and every
scope, and [Export styling](export-styling.md) for `--var` and the style files.

### `export-toc`

Write a TOC file listing course items, for a curated export.

```bash
npx coursewright export-toc [options]
```

| Flag                       | Description                                                                    |
| -------------------------- | ------------------------------------------------------------------------------ |
| `-m, --module <module...>` | Only list items from these modules: a folder name, a number, a range or a list |
| `--flagged`                | Only list items with frontmatter `export: true`                                |
| `--title <text>`           | Title for the TOC frontmatter                                                  |
| `--subtitle <text>`        | Subtitle for the TOC frontmatter                                               |
| `-o, --output <path>`      | Output file path (default `exports/toc.md`)                                    |
| `--force`                  | Replace the TOC file when it already exists                                    |

`-m` takes the same forms as it does for `export`:

```bash
npx coursewright export-toc -m 03-05       # list the items of modules 03 to 05
```

An existing TOC file is refused rather than replaced: it holds the selection you
made by deleting lines, and `exports/` is not in version control. Pass `--force`
to start over from the full list.

## Website

`npm start`, `npm run build` and `npm run serve` call the first three, so either
spelling works. They run the [Docusaurus](https://docusaurus.io/) that
Coursewright installs, on the course project: the site reads `course/`, and the
build and Docusaurus's own cache (`build/`, `.docusaurus/`) land in the project.
A project with a `docusaurus.config.js` of its own uses it; one without gets the
configuration the package ships. To change that configuration rather than
replace it, start your own file from it:

```js
const { createConfig } = require('coursewright/docusaurus');

module.exports = createConfig(__dirname);
```

Docusaurus gets the environment of your shell and nothing from `.env`. The
Canvas credentials in that file are for the commands that talk to Canvas, and a
page can print an environment variable into the built site.

### `preview`

Start the live preview of the course website, at `localhost:3000` unless you
pick another port.

```bash
npx coursewright preview [docusaurus options]
```

No flags of its own. Every argument after `preview` goes to `docusaurus start`
unchanged, and so does the environment:

```bash
npx coursewright preview --port 3001     # the same as npm start -- --port 3001
npx coursewright preview -h 0.0.0.0      # -h is the host here, as in docusaurus start
npx coursewright preview -- --help       # the docusaurus start options
```

The page of a quiz links to the quiz on Canvas once a push has recorded which
one it is, in `.canvas-sync.json`. A preview that is open does not watch that
file: restart the preview after the first push of a quiz to see the link.

`preview` prints its own help for `--help` alone, because `-h` belongs to
Docusaurus.

### `build`

Build the course website into `build/`, the same build publishing runs.

```bash
npx coursewright build [options] [docusaurus options]
```

| Flag            | Description                                                               |
| --------------- | ------------------------------------------------------------------------- |
| `--allow-leaks` | Warn of hidden pages and folders found in the built site, and do not stop |

Every other argument after `build` goes to `docusaurus build` unchanged, and so
does the environment, which is how the deploy workflow passes the site address
in through `CW_SITE_URL` and `CW_BASE_URL`. A broken internal link fails it, so
run it before you push.

Once the site is built, the command searches it for what the course hides and
for the folders of your machine, and exits 1 when it finds one. With
`--allow-leaks` it lists what it finds as warnings, `--quiet` or not, and exits
as the build did. The flag is for a find you have read and may publish; it
belongs in the `build` script of `package.json`, which a deploy runs, and
[`check`](#check) warns while it is there. It takes no value
(`--allow-leaks=false` is refused), it counts wherever it stands among the
arguments, and `preview`, `serve` and `clear` refuse it. See
[Troubleshooting](troubleshooting.md#gives-away-what-should-not-be-on-it).

### `serve`

Serve the site `build` made, at `localhost:3000` unless you pick another port,
to see what publishing will put online.

```bash
npx coursewright serve [docusaurus options]
```

No flags of its own. Every argument after `serve` goes to `docusaurus serve`
unchanged; `--build` builds first. Like `preview`, it prints its own help for
`--help` alone, because `-h` is the host.

### `clear`

Delete the website build and the cache Docusaurus keeps (`build/` and
`.docusaurus/`), for a preview that shows stale pages after an upgrade.

```bash
npx coursewright clear
```

No flags of its own.

## Package Paths

### `paths`

Print where the package keeps the files it ships: export styles, themes,
templates, docs and skills.

```bash
npx coursewright paths [options]
```

| Flag     | Description                        |
| -------- | ---------------------------------- |
| `--json` | Print the folders as a JSON object |

The JSON keys are `package`, `exportStyles`, `themes`, `templates`, `docs` and
`skills`, each an absolute path. A skill or a script that needs a built-in
export style or template asks here rather than assuming a path: in a course that
installs Coursewright they live inside `node_modules/`, and in a course made
from the 1.x template they sit in the repository itself. It is the one command
that also runs outside a course project.

## Skills

The skills Coursewright ships, copied into the project's own `.agents/skills/`
and kept current there. They are committed with the course, because that is
where coding agents look and because an agent that clones the repository has to
find them without `npm install`. `npx coursewright upgrade` runs the same
install along with the rest of what it keeps current. In the Coursewright
repository itself the skills ship from `.agents/skills/` and `starter/` holds no
copy of them, so the three commands say so there and change nothing.
[Installing the Skills](ai-assistants.md#installing-the-skills) lists every
route, the Claude Code plugin and a copy by hand included.

Each command runs on the files the engine ships and on nothing else: a skill
folder of your own, or a file of your own inside a shipped skill, is never
touched and never listed. The exception is a skill of your own that carries the
name of a shipped skill: it is listed, as name taken, and left alone like the
rest. `--force` replaces it with the shipped skill, which is the one case in
which these commands overwrite a skill of your own, and only one with a shipped
skill's name.

### `skills status`

Show, per skill, what an install would change. Writes nothing.

```bash
npx coursewright skills status [options]
```

| Flag     | Description                       |
| -------- | --------------------------------- |
| `--json` | Print the report as a JSON object |

Each skill is up to date, has an update available, is edited locally, is removed
locally, has its name taken, is not installed, or was removed upstream. A skill
can be on two lines: one you edited or removed a file of is also listed with an
update available when an install would still change another of its files.

`--json` prints the engine version, the source and destination folders, the
version the skills were installed from, and every skill with its `status`, its
files, and `updateAvailable`: whether an install would write or delete any file
of it, which the status alone does not say for a skill you edited.

### `skills install`

Copy the shipped skills into the project, or bring them up to date. `update` is
an alias: the two do the same thing, so use whichever reads better.

```bash
npx coursewright skills install [options]
npx coursewright skills update [options]
```

| Flag        | Description                                                                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--dry-run` | Show what would change without writing anything                                                                                                    |
| `--force`   | Also replace files you edited and a skill already there under a shipped name, restore files you removed, and delete edited files no longer shipped |

Per file:

- A file the project never had is written: on a first install, and when a
  release adds one.
- A file the project holds as it was installed is replaced by the new one.
- A file you edited is kept and reported, even under `--quiet`, unless you pass
  `--force`. The exit code stays 0: a kept file is not a failure.
- A file you removed stays out. It is reported like an edited one, and its
  record is kept, so every later update leaves it out as well, whatever the
  engine changes in it. `--force` writes it again, and so does copying it back
  from the folder `npx coursewright paths` lists as Skills.
- A file the engine no longer ships is deleted when you did not edit it, and
  kept and reported when you did.

Deleting a skill's folder is therefore how you opt out of a shipped skill: it
stays out, a file a later release adds to it included, and `skills status` lists
it as removed locally.

Per skill, one rule comes before those: a name that is taken. When the project
already has a folder with a shipped skill's name, nothing in the record says
this command ever wrote it, and one of its files differs from the shipped one,
the skill there is not the shipped one. Nothing is written into that folder, not
even the shipped files it lacks; every install says so, even under `--quiet`,
and `skills status` lists the skill as name taken. `--force` takes the name
over: it replaces the files that differ and writes the ones that are missing,
and the report names the skill and the files it replaced. A folder whose files
all equal the shipped ones is a copy of the shipped skill: it is adopted, and
what it lacks is written.

What was installed is recorded in `.agents/skills/.coursewright-skills.json`:
the engine version and a hash of each file as it was written, with line endings
normalised, so a Windows checkout does not read as an edit. Commit it with the
skills. Without it, a skill whose files all equal the shipped ones is adopted, a
skill with a file that differs has its name taken, and a file you removed is
written again: the record is all that tells it from a file the project never
had. That is where a 1.x course repository stands when it moves to an installed
engine: it holds older copies of the shipped skills and no record, and an older
copy reads no differently from a skill of your own. The first run reports every
outdated skill as name taken, and `npx coursewright skills install --force` is
the way through.

After an install, when the project has nothing at `.claude/skills`, the command
creates it as a relative symlink to `../.agents/skills`, which is where Claude
Code looks. Something already at that path is left alone. When the link cannot
be created, as on Windows without Developer Mode, it warns and points at
[Skills Not Found on Windows](troubleshooting.md#skills-not-found-on-windows).

Neither command takes the project lock or checks the sync state: they write
nothing a sync reads.

## Upgrading

### `upgrade`

Bring the files Coursewright keeps in the project up to date with the installed
version, and the skills with them. Run it after the course moved to a new
version of the `coursewright` package.

```bash
npx coursewright upgrade [options]
```

| Flag               | Description                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------------- |
| `--dry-run`        | Show what would change without writing anything                                                      |
| `--force`          | Also replace what you edited, restore what you removed, and append a block to a file without markers |
| `--take <part...>` | What `--force` does, for the named parts alone: a workflow's path, `.gitignore` or `AGENTS.md`       |
| `--diff <part>`    | Show how one part differs from the one this release ships; writes nothing                            |

What it keeps current comes from the starter, the folder a new course starts
from, which the package ships:

- **The workflows in `.github/workflows/`** that the starter has, the two
  callers of the checks and the deploy in Coursewright's repository, whole. A
  workflow of your own beside them is never touched.
- **A block in `.gitignore` and in `AGENTS.md`**: the lines between a line
  holding `coursewright:begin` and one holding `coursewright:end`, each in a
  comment (`#` in `.gitignore`, `<!-- -->` in `AGENTS.md`). Everything outside
  the two markers is yours and is never changed. A file without the markers is
  reported and left alone, and so is one whose markers are damaged: one without
  the other, two of one, or the end before the beginning. `--force` appends the
  block to a file without markers, and never touches a damaged one.
- **The skills**, as `npx coursewright skills install` does.

`package.json` is not among them: its scripts are yours from the first day, and
an upgrade never reads or writes the file. See [npm Scripts](#npm-scripts).

Each file and block follows the rules `skills install` gives per file: one you
never touched is replaced, one you edited is kept and reported, one you deleted
stays deleted, and one the engine stopped shipping is removed unless you edited
it. `--force` overrides the first two, and `--take` does so for the parts it
names: `--take AGENTS.md` takes the release's block in `AGENTS.md` and leaves an
edited `.gitignore` as it is. A name that is not one of the parts is refused,
with the list of parts. A kept or left-out part is reported even under `--quiet`
in the run whose release changed it, with the `--diff` and `--take` that apply;
in a later run, until a release changes it again, it is one line of the report,
`kept as you edited it, not changed by a release since the last upgrade`. The
exit code stays 0. A file missing from the project and never recorded is written
whole from the starter. Nothing is written through a link or outside the
project.

`--diff <part>` prints a unified diff of your part (`-`) against the one the
installed release ships (`+`), a whole workflow or a block with its two marker
lines, through `git diff --no-index`. It plans nothing and writes nothing, and
prints even under `--quiet`.

What was written is recorded in `.coursewright-managed.json` at the project
root, with no paths outside the project and no dates. Its `version` is the
release that last ran the command; each file and block has its own entry: the
`version` it was last written from, the `hash` of what was written, and the hash
of what the last release `shipped`. A kept part keeps its `version` and `hash`,
so they stay the base of a merge, and its `shipped` hash moves on every run,
which is how a later run knows the release has not changed it since. Commit it
with the files. Without it, a file that equals the shipped one is adopted and
one that differs counts as yours, so a release could not tell your edit from its
own older version. The command says so when it keeps a part in a project that
had no record: compare it with the shipped copy, and pass `--force` if the
difference is not yours.

It refuses, dry run included, when the installed package is older than the
course asks for: an older version than `package.json` or `package-lock.json`
names, which `npm install` puts right, or than the one that last wrote either
record. `skills install` refuses with it. Nothing is asked of the network.

[`check`](#check) warns when any of this lags the installed engine, or when
either record is missing. In the Coursewright repository, whose `starter/` is
where the files come from, the command says so and changes nothing. It takes no
project lock and does not check the sync state.

## Migrating

### `migrate`

Turn a course made from the 1.x template, a full copy of the tooling, into a
project that installs Coursewright as a package. Like [`new`](#new) it is for a
folder that is not a project yet, so it runs from the package, before the course
has installed it. During the 2.0 beta:

```bash
npx coursewright@beta migrate [options]
```

From 2.0.0 on, `npx coursewright@2 migrate`.

| Flag      | Description                                                                 |
| --------- | --------------------------------------------------------------------------- |
| `--apply` | Carry out the migration, in a clean git tree; without it nothing is written |

Without `--apply` it is a dry run: it prints the whole plan and writes nothing.
With it, it refuses a tree with uncommitted changes, then removes the tooling
1.10.0 shipped, writes the starter's workflow callers, `AGENTS.md`, `.gitignore`
and settings files, rewrites `package.json` to depend on Coursewright, installs
the shipped skills over their 1.x copies, and writes the two records
[`upgrade`](#upgrade) and [`skills install`](#skills-install) keep, so that
`npx coursewright upgrade --dry-run` finds everything current afterwards. A
tooling file the author edited is removed or replaced all the same, and listed
with where that kind of change goes in 2.0; an edited file that may be the
author's own, such as a replaced favicon, is kept and listed. The course itself
and everything the tooling never shipped stay as they are.

It refuses a folder that is not a 1.x course, a Coursewright 2 project and
Coursewright's own repository, and a course on a release other than 1.10.0,
which it reads from `version` in `package.json`. It never commits, pushes,
changes a git ref or talks to Canvas, and reads neither `.env` nor the custom
commands in `course.config.yml`. An apply that was interrupted is finished by
running it again, in a tree that holds no uncommitted change but the migration's
own. With `--apply` it takes the project lock, which a 1.x sync running in the
same course holds too; it never checks the sync state.
[Migrating a 1.x Course to Coursewright 2](migrating-to-2.md) is the guide.

## Advanced

`reset-sync-state` and `reset-canvas` are destructive. Read
[Advanced commands](advanced-commands.md) and
[Backing up a Canvas course](backups.md) before running either.

### `reset-sync-state`

Delete `.canvas-sync.json`, so the course forgets every Canvas id it holds.

```bash
npx coursewright reset-sync-state
```

No flags beyond `-h`.

### `reset-canvas`

Delete all modules, pages, assignments, and files from the Canvas course.

```bash
npx coursewright reset-canvas [options]
```

It asks for the name of the course before it deletes anything.

| Flag                        | Description                                                        |
| --------------------------- | ------------------------------------------------------------------ |
| `--dry-run`                 | Show what would be deleted without deleting anything               |
| `--confirm-course <course>` | Delete without asking, if this is the name or the ID of the course |

## Custom Commands

A course can register commands of its own through `commands:` in
`course.config.yml`. They run as `npx coursewright <name>`, appear in
`npx coursewright --help`, and take whatever flags their file declares; none of
them reaches the VS Code extension.
[Custom Commands](customisation.md#custom-commands) describes the file format
and the `api` each one receives.

## Global Flags

These sit before the subcommand: `npx coursewright --verbose sync`, not
`npx coursewright sync --verbose`.

| Flag            | Description                                                                                                                                                                                              |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-V, --version` | Output the version number                                                                                                                                                                                |
| `-v, --verbose` | Show detailed output including API request info, and in the closing report of `sync`, `push`, `pull` and `status` every name under a count, where the report otherwise stops at twenty                   |
| `-q, --quiet`   | Only show errors, a question a run could not ask, and what `sync`, `push` and `pull` say about files they opened or locked on Canvas, or left open or locked, and about comments they did not bring back |

```bash
npx coursewright --verbose sync   # show API request details
npx coursewright --quiet push     # only show errors
```

## npm Scripts

The starter gives a new course five scripts in its `package.json`. From then on
they are yours: [`upgrade`](#upgrade) never changes them, so a later release
cannot either.

| Script           | Runs                                           | Extension equivalent      |
| ---------------- | ---------------------------------------------- | ------------------------- |
| `npm start`      | `npx coursewright preview`, the live preview   | **Coursewright: Preview** |
| `npm run build`  | `npx coursewright build`, the production build | none                      |
| `npm run serve`  | `npx coursewright serve`, serves that build    | none                      |
| `npm run check`  | `npx coursewright check`, every pre-ship check | **Coursewright: Check**   |
| `npm run format` | `prettier --write .`                           | none                      |

`npm start` and `npm run check` are the two the extension covers. `npm install`,
the build, the formatter and every git command are yours to type.

Keep `build` and `check`. The shared workflows a course's `.github/workflows/`
calls run `npm run check` and `npm run build`, not the CLI, so a step you hang
on either (a `prebuild` script that generates files, for one) runs in CI as
well; a workflow run on a `package.json` without one of them fails and names the
script that is missing. Add a flag to a script, or a script of your own beside
them, as you like: `npx coursewright <command>` is the form the docs use
throughout, and works whatever the scripts hold.

## What Only the Terminal Can Do

The extension reaches every `npx coursewright` subcommand but `check-links`,
which **Coursewright: Check** runs as one of its checks, `build`, `serve`,
`clear`, `paths`, `hooks install`, the `skills` commands, `upgrade`, `migrate`
and `new`, and not every flag. These have no route through the sidebar or the
palette:

| Capability                                                                                                        | Terminal only |
| ----------------------------------------------------------------------------------------------------------------- | ------------- |
| Every prune flag (`sync --prune`, `--prune-canvas`, `--prune-local`; `push --prune-canvas`; `pull --prune-local`) | yes           |
| `sync --conflict`, `sync --order`, `sync -y`                                                                      | yes           |
| `push --reorder`                                                                                                  | yes           |
| `pull --force`                                                                                                    | yes           |
| `search -C`, `--evaluations`, `--sources`, `--case-sensitive`                                                     | yes           |
| `export -o`, `--title`, `--subtitle`, `--style`, `--var`, `-f md`                                                 | yes           |
| `build-glossary --check`, `-m`, `-g`                                                                              | yes           |
| `check-links` on its own, and its `--root`                                                                        | yes           |
| `build`, `serve`, `clear`, and any Docusaurus option to `preview` but the port                                    | yes           |
| `paths` and its `--json`                                                                                          | yes           |
| `skills status`, `skills install` and `skills update`                                                             | yes           |
| `upgrade`, its `--dry-run` and `--force`                                                                          | yes           |
| `new`, which makes a course before there is one to open                                                           | yes           |
| `reset-canvas --dry-run` and `--confirm-course`                                                                   | yes           |
| `new-item --position` and `new-module --position` (the panel appends; reorder afterwards with move or drag)       | yes           |
| Multi-module `-m` on `sync`, `push`, `pull` or `status` (the panel only ever passes one module)                   | yes           |
