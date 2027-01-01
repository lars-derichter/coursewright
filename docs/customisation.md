# Making the Starter Yours

The starter ships as a working example: a generic course README, English
student-facing labels, an English writing style guide, and a neutral look for
the website and the exports. Together they show what a fully configured course
looks like, but they are starting points, not requirements. This page covers
replacing each of them with your own language, course name, README, course
context, branding, and licence, in that order, because the language you pick
decides which of the later templates you want.

> [!NOTE]
>
> Everything this page asks you to edit is yours, and no
> [update](updating-your-project.md) touches it: `README.md`,
> `course.config.yml`, both files under `context/`, and anything you keep in
> `sources/`. The folders you copy _out of_ (`templates/`, `export-styles/`,
> `src/css/themes/`) ship inside the package, in `node_modules/coursewright/`,
> where the next `npm install` puts them back as they were: take a copy into
> your project rather than editing one in place. `npx coursewright paths` prints
> where each of them is, which is also the way a script or a skill finds them.

## Run the Wizard First

`npx coursewright new` offers the setup wizard as it makes the course. To run it
later, or again:

```bash
npx coursewright setup
```

The wizard asks the questions on this page in this order, writes
`course.config.yml`, and installs the templates that match the language you
pick. It ends by offering the two things a fresh course still needs: removing
the built-in tutorial module, and connecting Canvas. Run it again whenever you
want to change an answer. It offers your current settings as the defaults, and
never replaces a file you have written in without asking.

That leaves the writing itself: the README prose, and the course context. Both
sections below say what goes in them. Working with an AI assistant,
[`/course-setup`](ai-assistants.md#project) drives the same command and then
writes those two for you.

The rest of this page is what each choice means and how to change it by hand
afterwards. You never have to run the wizard; every question it asks is a file
you can edit yourself.

## Language

`course.config.yml` sets the language of every generated student-facing label:
alert titles ("Note"/"Info"), link and file cards, export labels, the glossary
heading, and the locale of the website.

```yml
language: nl # built-in label sets: en, nl
```

The shipped default is `en`. Change it to `nl`, restart `npm start`, and the
website and all generated labels switch to Dutch. Individual labels can be
overridden under `labels:`; the file contains a commented block showing every
overridable key.

Answer this one first. It also decides which README, course context and writing
style guide you want below: each of those ships in more than one language.

After changing the language or a label, regenerate the glossary pages
(`npx coursewright build-glossary`): that rewrites their markdown, so the next
push sends them with the new wording. Every other Canvas page picks up a new
label the next time it is pushed, and a push writes a page only when its file
has changed: the sync compares markdown, not rendered HTML, so a label change on
its own re-sends nothing. Edit and push a page to give it the new wording.

## The Course Name

`course.config.yml` holds the name of the course. It titles the website and its
navbar, and heads the cover of a full-course PDF or Word export:

```yml
title: Programming Fundamentals
tagline: Bachelor 1, semester 2 # optional, sits above the title on covers
```

Leave `title` out and it falls back to the generic label for your course
language ("Course", "Cursus"), which is a nudge, not a name. Set it once.

The `tagline` is optional and does double duty: Docusaurus keeps it in the site
metadata, and it subtitles the cover of an export covering the whole course. A
module export gets the course name under its title instead, since the tagline
describes the course rather than the module.

Do not put the title in a `docusaurus.config.js`. A project has none until you
write one, and the configuration the package ships reads `title` from
`course.config.yml`, where the exports read it too; a title set in a Docusaurus
config of your own reaches the website alone.

## The README

The `README.md` the starter ships is a generic one: how to install the project
and start the preview, with nothing about your course. Replace it with the
course README template, which ships inside the package:

```bash
cp node_modules/coursewright/templates/README-course-en.md README.md
```

Courses taught in Dutch want
[`templates/README-course-nl.md`](../templates/README-course-nl.md) instead; it
is the same template with its headings, prose and TODO comments in Dutch, and it
links to the same English guides.

Then work through the copy: change `Course Name` to the name of your course,
write the course overview, fill in the module table, check that the licence line
matches `course/LICENSE.md`, and trim the "Useful links" list to the guides your
colleagues will actually need. Delete the tip at the top when you are done. The
TODO comments in the template mark the sections that need writing.

## The Course Context

`context/course-context.md` describes what your course _is_: learning goals,
assessment, pedagogy, module conventions, scope boundaries. The lesson skills
(`/lesson-design`, `/lesson-summarize`, `/lesson-module-build`) work from it
instead of guessing, and it is equally the document to hand a colleague who
takes the course over, a co-teacher joining you, or yourself next academic year:
it holds the reasoning behind the course rather than its contents.

Those first three sections are in that order on purpose: what students should be
able to do, how you will know they can, and only then how you teach it. That is
backward design ([didactic foundations](didactics.md)), the chain every lesson
skill reads from top to bottom. Filling in the first two sections is the single
highest-value thing you can do for the skills.

It ships as the English fill-in template, every section marked `TODO`.
`/course-context-init` completes it in whatever language you work in, reading
the repo first and interviewing you for the rest, and `/course-context-update`
keeps it current by folding in the design decisions you settle while working.
For a Dutch scaffold to start from, copy
[`templates/course-context-nl.md`](../templates/course-context-nl.md) over it
first.

Three documents describe your course, and each answers a different question:

| File                        | Answers                                                    | Written for                                          |
| --------------------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| `course.config.yml`         | What is it called, in what language, in which colours?     | The tooling                                          |
| `README.md`                 | What is this course, and how do I work in this repository? | Whoever opens the repository                         |
| `context/course-context.md` | Why is the course built this way, and what are its rules?  | The lesson skills, and anyone taking the course over |

The name and the language live in `course.config.yml`: the other two point at it
rather than restating it. `/course-context-init` reads `course.config.yml` and
`README.md` before it asks you anything, so writing a fact in the README saves
you typing it again.

## The Writing Style Guide

`context/writing-style.md` holds the rules the authoring skills follow:
language, tone, headings, callouts, punctuation. It ships as the English
baseline, usable as it stands, but make it yours early. `/proofread` derives its
checks from whatever the guide says, so it follows your rules in whatever
language you write as soon as you change them.

Two routes, and they combine:

- Run `/writing-style-init` with your AI assistant to replace it with a guide
  matching your own language, voice, and audience. It reads samples of your
  writing and interviews you about the rest.
- Or copy one of the baselines below over `context/writing-style.md` for a ready
  guide with no interview, then edit it by hand or run `/writing-style-init` on
  top of it.

Each baseline is a complete guide, not a fill-in-the-blanks template. All four
keep the same two registers, the page-title emoji and the callout set, and each
is written in the language it prescribes.

| Baseline                                                                  | Language                                                                                    |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [`templates/writing-style-en.md`](../templates/writing-style-en.md)       | English, UK spelling, title-case headings. Already installed as `context/writing-style.md`. |
| [`templates/writing-style-en-us.md`](../templates/writing-style-en-us.md) | English, US spelling, title-case headings                                                   |
| [`templates/writing-style-nl-be.md`](../templates/writing-style-nl-be.md) | Nederlands, Vlaamse variant                                                                 |
| [`templates/writing-style-nl.md`](../templates/writing-style-nl.md)       | Nederlands, variant Nederland                                                               |

## Branding

Branding splits along two axes, both set in `course.config.yml`:

```yml
theme: github # colour everywhere, plus the site's fonts
export:
  style: generic # PDF and DOCX layout, fonts and cover
  number_headings: false # 1, 1.1, 1.1.1 in front of every heading
```

The shipped defaults are deliberately neutral, and they are the only built-ins:
`github` for the theme and `generic` for the export style. Both keys also take a
path in the project, which is how a course carries its institution's house
style; [A Theme and Style from a Folder](#a-theme-and-style-from-a-folder) shows
how. A name that is neither a built-in nor a path that exists is refused, with
the built-ins named.

Headings come out unnumbered unless `export.number_headings` is `true`. Module
and page titles often carry a number of their own ("1. Je eerste website"),
which a generated one in front would double. The switch numbers PDF and DOCX the
same way, "1", "1.1", "1.1.1", down to the fourth level;
`npx coursewright export --var section-numbering=1.1.` numbers a single PDF run
instead, with a Typst numbering pattern of your choice.

### Colour: The Theme

A theme is a CSS file of custom properties, and it is the single source of truth
for colour. The website, the alert and table colours in Canvas pages, the alert
icons uploaded to Canvas, and PDF exports all read the same file, so a colour
you change in one place changes everywhere.

Built-in themes live in [`src/css/themes/`](../src/css/themes/):

| Theme                                        | Look                                                                                                                            |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [`github.css`](../src/css/themes/github.css) | The default. GitHub's light-mode palette, near-black headings, a blue accent, and a system font stack with no web-font request. |

Every token is prefixed `--cw-` and sits under a comment saying what it colours,
so [`github.css`](../src/css/themes/github.css) reads as the token reference.
Two groups are worth knowing before you open it: the alert colours come as a
`--cw-alert-<kind>-fg` / `-bg` pair for each of `note`, `tip`, `important`,
`warning`, `caution` and `check`, where `fg` is the left rule, the icon and the
title and `bg` fills the box; and the font tokens set the website's typography
only: export typography belongs to the export style below.

Text colours have to stay readable. `--cw-link` colours every link, the active
sidebar entry and the current heading in the table of contents, so it needs a
contrast of at least 4.5:1 against both `--cw-surface` and
`--cw-surface-subtle`; `--cw-accent` draws bars, borders and fills and can stay
a lighter brand hue. An alert title needs 4.5:1 against its `bg`, because Canvas
renders it at body weight. When a pastel `fg` is too light for that, add an
optional `--cw-alert-<kind>-title` for the title alone and keep `fg` for the
rule and the icon. A test checks every shipped theme against these thresholds.

Some tokens are required. Alongside the twelve alert values, a theme has to
define `--cw-border` and `--cw-surface-subtle`: they draw the tables in Canvas
pages and the borders and row stripes on the website, and nothing falls back to
a colour of its own if they are absent. A theme missing one is refused with an
error naming it.

To make a theme of your own, copy one into `sources/` and point `theme:` at the
path:

```bash
cp node_modules/coursewright/src/css/themes/github.css sources/my-theme.css
```

```yml
theme: sources/my-theme.css
```

The path has to stay in the project, a link in it included: the website is built
from the project alone. Any other path is refused before the file is read, and
the same goes for `export.style`.

Then edit the colours. Restart `npm start` to see the site change; an export
picks it up on its next run. A Canvas page picks it up the next time it is
pushed, and a push writes a page only when its file has changed: the sync
compares markdown, not rendered HTML, so a theme change on its own re-sends
nothing. Edit and push a page to recolour it.

> [!NOTE]
>
> One surface does not follow the theme: **Word output**. Colours in DOCX
> exports are baked into the export style's `reference.docx` and cannot be
> injected. Use `/export-style-update` to recolour it to match.

[`src/css/custom.css`](../src/css/custom.css) holds no colours of its own: it
maps the `--cw-*` tokens onto Docusaurus's `--ifm-*` variables and styles the
components. The site title and navbar label come from `title` in
`course.config.yml`, above.

### Layout: The Export Style

An export style decides how a PDF or Word document is laid out: typography,
margins, the cover, and any fonts it ships. Built-in styles live in
[`export-styles/`](../export-styles/):

| Style     | Look                                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| `generic` | The default: a neutral A4 layout with a "Built with Coursewright" cover watermark. |

`npx coursewright export --style sources/my-style` overrides the config for one
run.

The comfortable route to a style of your own is AI-assisted:
`/export-style-init` derives a complete style from a reference you give it, and
`/export-style-update` makes plain-language tweaks to an existing one (see
[the catalogue](ai-assistants.md#export-styling)).

By hand, copy the closest style out and point `export.style` at it:

```bash
cp -r node_modules/coursewright/export-styles/generic sources/my-style
```

Inside are `template.typ` for PDF, `reference.docx` for Word, an optional
`logo.png` for the cover, and an optional `fonts/` for typefaces to embed. Only
put a font there if its licence allows you to redistribute it, and note it in
`THIRD-PARTY.md`. To change one file without forking a whole style, drop it in
`sources/export-style/` instead: that path wins per file over whatever style is
selected.

See [export-styling.md](export-styling.md) for what each file controls and for
the full export pipeline.

### What a `defaults.yml` Cannot Set

A `defaults.yml` of your own, in `sources/export-style/` or in a style folder,
holds [options for pandoc](https://pandoc.org/MANUAL.html#defaults-files), and
most of them are yours. The exporter has its own answer to the ones below. It
ignores such a line with a warning that names it, reads the rest of the file,
and the export goes on.

| Line                                  | What holds instead                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `from:`, `reader:`                    | A page is [GitHub Flavored Markdown](export-styling.md#how-a-page-is-read), as on the website and on Canvas.                                                  |
| `to:`, `writer:`                      | `-f` says the format.                                                                                                                                         |
| `output-file:`                        | `-o` says the file.                                                                                                                                           |
| `template:`                           | The template of a PDF is the `template.typ` of the style, one in `sources/export-style/`, or what `--template` names. A Word document has none.               |
| `reference-doc:`                      | The styles of a Word document come from the `reference.docx` of the style, one in `sources/export-style/`, or what `--reference-doc` names.                   |
| `pdf-engine:`                         | Typst makes the PDF.                                                                                                                                          |
| `ignore-args:`, `dump-args:`          | The exporter hands pandoc the page, the filters and the file to write as arguments. With the first of these the document was empty.                           |
| `strip-comments:`                     | No comment of a page is in an export as it is, and the exporter marks a `\~` with one of its own.                                                             |
| `metadata: page-images:`              | The list of images a page may use goes to the exporter's filter by that name. Give a value of your own another.                                               |
| `input-files:`, `input-file:`         | The page is the one file an export reads. A file before it took the title page, the contents and the titles of the alerts out of the document.                |
| `metadata: body:`, `variables: body:` | The text of the document goes to a template by that name, from either place. Give a value of your own another. `--var body=…` is refused for the same reason. |
| `data-dir:`                           | Only with `${USERDATA}` in it, pandoc's name for that very folder: pandoc never comes back from such a line. Write the path of the folder instead.            |

Pandoc also reads the files a `defaults:` or a `metadata-files:` line brings in,
and the exporter does not look into those: a `template:` there stops a Word
export as it always did, and a `body:` takes the place of every page of a PDF.

### A Theme and Style from a Folder

An institution's house style, a theme and an export style made to go together,
lives outside Coursewright and reaches a course as a folder of files. Copy the
folder into `sources/`, which is the course's own and which no update touches,
and point both keys at it:

```text
sources/
  my-house-style/
    theme.css
    export-style/
      template.typ
      reference.docx
      logo.png
      fonts/
```

```yml
theme: sources/my-house-style/theme.css
export:
  style: sources/my-house-style/export-style
```

Commit the folder with the config. `npx coursewright check` and a build then
read the theme from there, and every export the style; nothing else in the
course changes. To take a newer version of the house style, copy it over the
folder again.

A house style published as an npm package needs no copy: install it, and point
the two keys into `node_modules/`, for example
`theme: node_modules/<package>/theme.css`. The course's workflows run `npm ci`,
so the package is installed in CI as well, as long as it is on the public
registry; a private package would need a token in every workflow.

The Thomas More theme and export style, built-ins until 2.0.0-beta.1, are such a
house style now, in a package of their own that is not published yet. Its README
says which files to copy where; a course migrated from 1.x with
`npx coursewright migrate` already holds them in `sources/thomas-more/`.

### The Site Footer

The course website ends every page with one line, set under `footer:` in
`course.config.yml`. It belongs to the website alone: PDF and DOCX exports do
not print it, and a push does not send it to Canvas.

```yml
footer:
  text: "© {year} Jane Doe, [Example University](https://example.edu)"
  license: CC-BY-NC-SA-4.0
  credit: true
```

The line has up to three parts, in this order:

- **`text`** is your notice, one line of markdown: a link, a badge image,
  `{year}` for the year of the build. Left out, it reads "Copyright © {year}".
  An empty string (`text: ""`) shows no notice at all.
- **`license`** adds a Creative Commons licence button that links to the
  licence's deed. It takes an SPDX identifier: `CC-BY-4.0`, `CC-BY-SA-4.0`,
  `CC-BY-NC-4.0`, `CC-BY-NC-SA-4.0`, `CC-BY-ND-4.0`, `CC-BY-NC-ND-4.0` or
  `CC0-1.0`. Left out or set to `none`, there is no button; an identifier not on
  that list is [an error](#mistakes-in-the-settings). The button loads from the
  Creative Commons press-kit mirror, `mirrors.creativecommons.org`, so a
  visitor's browser fetches it from there; Coursewright ships no copy. Offline,
  the preview shows the button's alternative text instead.
  [THIRD-PARTY.md](../THIRD-PARTY.md) records the trademark terms.
- **`credit`** is the "Made with Coursewright" link to the Coursewright project.
  It is on unless you set it to `false`.

The starter ships with `license: CC-BY-NC-SA-4.0` to match its own
`course/LICENSE.md`; see [Licence](#licence) for keeping the two in step. A
course that sets no `footer:` at all gets the notice and the credit, without a
button. The labels around the button and the credit follow the course language
and can be overridden under `labels.site` (`credit`, with `{coursewright}` for
the link; `license`, the button's alternative text, with `{license}` for the
licence name). The footer's colours come from the theme, like everything else on
the site.

The wizard asks for the notice and the licence, offering the current ones as
defaults; answer `none` to either for no notice or no button. It writes an entry
only when your answer changes it, so a notice you leave at "Copyright © {year}"
stays the default rather than being written out. `credit` it leaves to you.

### The Site Icon

The website shows Coursewright's icon in the browser tab until you give it one
of your own. Put the file in a `static/` folder in your project, under a name of
its own, and point `favicon` at it, as a path inside `static/`:

```yml
favicon: img/programming-fundamentals.png # the file is static/img/programming-fundamentals.png
```

An `.ico`, `.png` or `.svg` all work. A path that names no file, or one that
climbs out of `static/`, is ignored with a warning when the site builds, and the
default icon stays. Use a name of your own rather than a file called
`img/favicon.ico`: the default icon is served under that name too, and which of
the two a build keeps is not up to you.

## Markdown or MDX

Course pages are GitHub Flavored Markdown, on the website as on Canvas and in
the exports: [Markdown](markdown.md) has what that covers. The website reads a
`.md` file as markdown and only a file named `.mdx` as
[MDX](https://mdxjs.com/), where an `import` line, a React component and a `{…}`
expression are code that runs when the site is built and in every visitor's
browser.

A course that wrote MDX in its `.md` files under an earlier version can opt back
in:

```yaml
markdown:
  mdx: true # read every .md page as MDX, as Coursewright 1.x did
```

Prefer renaming the few pages that need MDX to `.mdx` instead, when those pages
are for the website alone. An `.mdx` file is a page there and nowhere else: no
sync, export or item command takes it for an item, and `validate` warns that it
reaches the website only, while it checks its frontmatter and its links as those
of any page. A link to it from a page that does go to Canvas leads nowhere
there, and `validate` and the push both say so. With the key on, text in a `.md`
page that MDX reads as code (`{1+1}`, `List<String>`, an autolink such as
`<https://example.org>`) runs or stops the build, and a pull from Canvas writes
into `.md` files text that anyone with edit rights on the Canvas page typed.
With the key on, a pull escapes every brace it writes outside code (`\{` and
`\}`, or `&#123;` and `&#125;` in a table that comes back as HTML), so such text
stays text, and the next push reads each escape back as the brace it was. It
covers what a pull writes, not what you type, and braces only: inside a table or
a `<details>` block that comes back as HTML, MDX still reads an asterisk or an
underscore as markup, and a code block in such a table loses its indentation on
the website. The key is optional and `false` by default; a value other than
`true` or `false` is [an error](#mistakes-in-the-settings). After a change to
it, the next build reads every page again, and a preview that is open does so
once you restart it.

With either value, the website reads an HTML comment with Docusaurus's
`markdown.mdx1Compat.comments` on. The site configuration sets it, so
`future: { v4: true }` in a `docusaurus.config.js` of your own, which turns the
rest of that group off, leaves it on. The exports and Canvas follow that
reading: a configuration that sets it to `false` changes where some comments end
on the website alone.

## Pre-Ship Checks

`npx coursewright check` runs every check a course should pass before a push,
and `npx coursewright hooks install` installs it as a git pre-push hook. Its
built-in list is `validate`, `build-glossary --check` when the course keeps a
glossary, and `check-links`. The `checks:` section of `course.config.yml` shapes
it for your course:

```yaml
checks:
  links:
    roots: [course, games]
  extra:
    - build-games
```

`links.roots` lists the folders `check-links` scans for broken relative links,
each relative to the project root. The default is `course` alone; add a folder
here when you keep markdown students read elsewhere. `extra` lists subcommands
`check` runs after its built-in list, each written as you would type it after
`npx coursewright`, so a command your course registered itself (see
[Custom Commands](#custom-commands)) is gated by the same command and the same
hook. An entry the CLI does not know fails the run, which is the point: a typo
here should not pass as green. `check` itself is no extra check and is refused
as an entry, and a `check` that a command of your own starts for the same course
stops with a message and fails. Both keys are optional. The
[CLI reference](cli-reference.md#checks) has the two commands and their flags.

## Mistakes in the Settings

`npx coursewright validate`, and so `check`, the pre-push hook and the deploy
workflow, fails on a key in `course.config.yml` that Coursewright does not know
and on a value it cannot use, and names the key and what was probably meant:

```text
Errors (2):
  ✗ course.config.yml: unknown key "titel". Did you mean "title"?
  ✗ course.config.yml: "language": "fr" is not one of: en, nl.
```

Every other command leaves such a setting out, goes on with the default and
warns. A key without a value counts as not set, and so does one that is
commented out.

Some values are yours to fill in, and are checked no further than that they are
text: the course name, the tagline, the footer notice, and the wording of a
label under `labels:`. The names of the labels are not: a label Coursewright
does not have is an error. `theme` and `export.style` take a name or a path, and
`check` fails when that leads nowhere. A file under `commands:` that cannot be
used is a warning, as [Custom Commands](#custom-commands) says, and an entry of
`checks.extra` is checked by running it. Coursewright has no key for settings of
your own: keep what a script of yours needs in a file of its own.

VS Code can say the same while you type, and complete the keys. That takes the
[YAML extension](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml)
by Red Hat and this first line in `course.config.yml`, which a new course has:

```yaml
# yaml-language-server: $schema=node_modules/coursewright/schemas/course.config.schema.json
```

The file it names is a [JSON Schema](https://json-schema.org/) that comes with
the installed version of Coursewright, so it knows the settings of that version.
Any editor that reads JSON Schemas can use it.

## Custom Commands

A course can add commands of its own to `npx coursewright`: a script that builds
an exercise set, a check that only this course needs. List the files under
`commands:` in `course.config.yml`, each relative to the project root:

```yaml
commands:
  - scripts/build-games.js
```

Each file is a CommonJS module that exports `register(program, api)`. `program`
is the [commander](https://github.com/tj/commander.js) program the built-in
commands are registered on, so a custom command is declared the same way theirs
are, and shows up in `npx coursewright --help` beside them:

```js
// scripts/build-games.js
exports.register = (program, api) => {
  program
    .command('build-games')
    .description('Build the games pages from sources/games/')
    .option('--dry-run', 'Show what would be written')
    .action((options) => {
      const { title } = api.loadCourseConfig();
      const modules = api.scanCourse();
      api.log.info(`[build-games] ${title}: ${modules.length} module(s)`);
    });
};
```

The files load after the built-in commands, on every run. A file that cannot be
used is skipped with a warning naming it and the cause, and everything else runs
as usual, so a slip in a helper script never stops a sync. That covers a file
that is not there or sits outside the project, one that exports no `register`
function, one that throws while it loads or registers, and one that registers a
name or alias another command already has: a custom command can never replace a
built-in. A file that fails halfway registers nothing. `--quiet` hides the
warning, and `--verbose` adds the stack of an error the file threw.

Typing a command that no file registered, while one was skipped, is refused with
those same causes in place of a bare "unknown command". A wrong shape for
`commands:` itself (a single string rather than a list) is
[an error in `check`](#mistakes-in-the-settings) and a warning everywhere else,
and explained the same way when you type a command that is not there.

A skipped file is a warning, so make the commands that matter fail loudly: put a
custom command under `checks.extra` and `npx coursewright check` and the
pre-push hook run it with the [pre-ship checks](#pre-ship-checks), and fail when
it did not load.

`api` is the whole of what Coursewright promises a custom command, and
[The Package's API](#the-packages-api) the whole of what it promises a script
that requires it.

| Member                    | What it is                                                                                                                                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api.projectRoot`         | The absolute path of the course project, the folder that holds `course.config.yml`                                                                                                    |
| `api.log`                 | The CLI's logger: `info`, `warn`, `verbose` and `error`, which follow `--quiet` and `--verbose` like the built-in commands' output                                                    |
| `api.loadCourseConfig()`  | The resolved `course.config.yml`: `title`, `tagline`, `favicon`, `language`, `labels`, `theme`, `export`, `checks`, `commands`, `footer` and `markdown`, with every default filled in |
| `api.scanCourse()`        | The `course/` tree as the sync and the exports read it: one entry per module, in order, with its items, in the shape [The Course Tree](#the-course-tree) gives                        |
| `api.useProjectLock(cmd)` | Makes the command take the project lock while it runs; pass it the command `program.command()` returned. Returns the command                                                          |

A custom command does not take the project lock unless it asks with
`api.useProjectLock`. Ask when the command renames, moves or deletes files under
`course/` or writes `.canvas-sync.json`, so it cannot run beside a push; a
command that only reads, or writes files nothing in a sync reads, needs no lock.
The check that stops a command when the sync state names another Canvas course
never stops a custom command, because nothing in `api` reaches the sync state.

### The Course Tree

`api.scanCourse()`, and `scanCourse` from `require('coursewright')`, return the
`course/` tree as an array of modules, sorted by their number prefix. The fields
below are the promise; anything else an entry carries may change in any release.

| Field        | Of             | What it is                                                                                            |
| ------------ | -------------- | ----------------------------------------------------------------------------------------------------- |
| folderName   | module, header | The folder's name: a module's under `course/`, such as `01-getting-started`, or a text header's       |
| moduleName   | module         | Its label in `_category_.json`, or the folder name without its number prefix                          |
| position     | every entry    | The number prefix of the name, which the array is sorted by                                           |
| items        | module, header | The module's items and text headers, or a text header's items, sorted by `position`                   |
| type         | item, header   | `item` for a file, `subheader` for a subfolder, which Canvas shows as a text header                   |
| title        | item, header   | The page's frontmatter `title`, or a header's `_category_.json` label, or the name without its prefix |
| file         | item           | The file's name                                                                                       |
| relativePath | item           | Its path under `course/`, with forward slashes on every platform                                      |
| canvasType   | item           | Its frontmatter `canvas_type`, `page` when there is none, and `file` for a file not in markdown       |
| indent       | item, header   | 0 at the top of a module, 1 inside a text header                                                      |
| frontmatter  | item           | The page's parsed frontmatter, `{}` for a file not in markdown                                        |

Internal names, starting with `_` or `.`, are left out, and so are an `.mdx`
page, which is on the website only, and a folder one level deeper than a text
header.

### The Package's API

What a script of the course gets by requiring the package, and the whole of what
Coursewright promises it across a minor release:

| Require                                                | What it gives                                                                                         |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| `require('coursewright').createConfig(projectDir)`     | The Docusaurus configuration `npx coursewright preview` and `build` use for a project without its own |
| `require('coursewright').loadCourseConfig(projectDir)` | The resolved `course.config.yml`, as `api.loadCourseConfig()` gives it                                |
| `require('coursewright').scanCourse(courseDir)`        | The tree of the `course/` folder at `courseDir`, as [The Course Tree](#the-course-tree) describes     |
| `require('coursewright/docusaurus').createConfig`      | The same `createConfig`, for a `docusaurus.config.js` of the project's own                            |
| `require('coursewright/package.json')`                 | The package's `package.json`, for its `version`                                                       |

Nothing else in the package is supported. Its `exports` field refuses a require
of a path into it, such as `coursewright/lib/export/pandoc`, and a module
required by its path on disk instead, found through
`require.resolve('coursewright/package.json')` or in
`node_modules/coursewright/`, may change, move or go in any release, a patch
release included. A course that needs more than this asks for it, so the promise
can grow on purpose.

## Licence

The licences follow the tooling/content split:

- The **tooling** is [MIT licensed](../LICENSE). Its licence file travels inside
  the package, in `node_modules/coursewright/LICENSE`, so your repository needs
  no copy: it holds none of Coursewright's code.
- Your **course content** defaults to CC BY-NC-SA 4.0, declared in
  `course/LICENSE.md`. That file is yours: edit it to change or replace the
  licence for your own material, and update the licence section of your README
  to match. If you change the licence, change `footer.license` in
  `course.config.yml` with it, so the button under every page of the website
  names the same licence (see [The Site Footer](#the-site-footer)).

## The Built-In Tutorial Module

`course/01-getting-started/` is two things at once. It is a guided walk through
the project, sidebar first: markdown, alerts, course structure, git, the three
publish routes and working with an AI assistant, with every step taken in the VS
Code Course Manager panel and the terminal command named alongside. And it is a
working example of every content type a course can create on its own, which
makes it the handiest reference while you build your first module. It is also
the tool's own site: [coursewright.md](https://coursewright.md/) is the
starter's `course/` folder in the Coursewright repository, published as a
website.

It is also a real module in `course/`, which means `npx coursewright push`
publishes it to your students along with everything else.

> [!WARNING]
>
> Remove it, or move it out of `course/`, before your first push to a course
> students can see. Otherwise a full module about Coursewright appears in their
> module list.

`npx coursewright setup` offers to delete it. Deleting is safe: the module stays
readable at [coursewright.md](https://coursewright.md/), and in the
[Coursewright repository](https://github.com/lars-derichter/coursewright/tree/main/starter/course/01-getting-started),
so you can consult it, or copy it back, long after your own course has replaced
it. To keep it locally without publishing it, rename the folder with a leading
underscore (`_01-getting-started`), which excludes it from Canvas syncing while
the website still ignores it too.
