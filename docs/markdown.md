# Markdown

Course pages are [GitHub Flavored Markdown](https://github.github.com/gfm/)
(GFM): CommonMark plus tables, task lists, strikethrough, bare links and
GitHub's alerts. That is the baseline all three outputs are held to, the
website, Canvas and the PDF and Word exports. GitHub's own
[writing guide](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax)
is a good introduction.

## What GFM Means in Practice

- **HTML is HTML.** A tag GFM allows, such as `<br>`, `<kbd>` or `<details>`,
  works on the site and on Canvas. A PDF or Word export keeps four of them:
  `<br>` breaks the line, in a table cell too, `<sub>` and `<sup>` lower and
  raise their text, and `<kbd>` prints as code. Of any other tag it prints the
  text alone. A word between angle brackets is a tag too, so `List<String>`
  written outside backticks loses `<String>` on the page, as it does on GitHub.
  `npx coursewright validate` warns about a tag no HTML element has, with the
  file and the line: put code in backticks. A course with `markdown.mdx: true`
  gets no such warning, since a tag there can be a component and the build stops
  on one that is not.
- **Markdown in a block of HTML needs a blank line.** After a tag that opens a
  block, a `<div>` or a `<table>` on a line of its own, everything is HTML up to
  the first blank line, and markdown there shows as typed, on the website and in
  an export: `**bold**`, a link, an image. Put a blank line after the tag to
  have it read. The website of a course with `markdown.mdx: true` reads it
  either way; its exports do not.
- **Braces are text.** `{1+1}` shows as `{1+1}`. The website reads a `.md` page
  as markdown, not as [MDX](https://mdxjs.com/); a file named `.mdx` is MDX, and
  so is every page of a course that sets `markdown.mdx: true` (see
  [Markdown or MDX](customisation.md#markdown-or-mdx)). An `.mdx` file is a page
  of the website and nothing else: it never goes to Canvas and is in no export.
- **Footnotes are site and export only.** GitHub renders a footnote (`[^1]` and
  its `[^1]: note` line), and so do the website and the exports. On Canvas the
  marker and the note still arrive as plain text, and in a course that uses
  Canvas `validate` says so for every page that has one. A pull of a page that
  was edited on Canvas brings both back as you typed them. It reads the text of
  the page for that, so brackets you had made text, `\[^1\]`, come back as a
  footnote when the page also has a `[^1]:` for them, at the start of a
  paragraph or a list item or behind a space in one; one without the other stays
  text. A label that has to stay text through a pull goes in code, `` `[^1]` ``,
  which a pull never reads. A label belongs to its page: two pages of one export
  may both have a `[^1]`, or both a `[docs]: …` line for a reference-style link,
  and each prints its own.

One page with every construct above, `test/fixtures/every-gfm-construct.md` in
the Coursewright repository, is rendered through all three outputs by a test,
one check per construct per output. Besides footnotes on Canvas, it records this
gap, still to be fixed:

- A `<script>` element, which GitHub shows as text, is in what a push sends to
  Canvas as it is, and Canvas removes it when it saves the page.

On the website a `<script>` is not a gap but how HTML in a page works: the site
serves a page's HTML as you wrote it, a script included, and the test holds that
as it is. `SECURITY.md` in the Coursewright repository says what follows from it
for a course you did not write.

A pull leaves out of the HTML it copies from Canvas whatever runs a script, and
the `ping` of a link, which reports each click to an address of its author's
choosing. A `style` stays. In a page you write yourself, a push sends a `ping`
as it is written.

## Headings

A page's `title` in the frontmatter is its heading. The preview site renders it
above the body, Canvas shows it as the item name, and a PDF, Word or markdown
export opens the item with it, emoji and all. So the body carries no `#` of its
own: its sections start at `##`, and `npx coursewright validate` warns about a
body that opens with a level-1 heading, written with `#` or with a line of `=`
under it. On Canvas and in an export that line is a second heading below the
title; on the website it takes the place of the title, which is left in the
sidebar and the browser tab only.

An export shifts those levels with its scope. A module export puts each item
title at H1 and leaves the body as written; a whole-course export puts module
titles at H1 and item titles at H2, and moves the body down with them, so a
page's `##` becomes an `###`. A heading in a quote, an alert, a list item or a
footnote moves along, and is never of the first level in a PDF or a Word
document, because a chapter starts there. See [Exporting](exporting.md).

## Internal Links

Use standard relative markdown links to reference other course pages:

```md
[Alerts](02-alerts.md)
[Folder Layout](../05-organising-your-course/01-folder-layout.md)
[Section heading](../02-other-module/01-page.md#section)
```

These links work in every output:

- **Docusaurus**: resolved natively as relative links.
- **Export**: a link whose target is part of the same document becomes an
  internal reference; one whose target is not is unlinked to plain text, with a
  footnote naming the online address when one is known.
- **Push to Canvas**: automatically converted to Canvas internal URLs (e.g.
  `/courses/ID/pages/alerts`). On the first push, pages are created first, then
  any items with forward references are updated in a second pass so all links
  resolve in one go.
- **Pull from Canvas**: Canvas internal URLs are converted back to relative
  markdown paths.

Only links to a page are transformed here. Fragment-only links (`#heading`) and
every address with a scheme or a host (`https:`, `mailto:`, `tel:`) are left
unchanged, and a link to another file is the subject of the next section.

## Images and Files

Store images and other embedded files in a `_files/` subdirectory within your
module folder:

```
course/
  01-getting-started/
    _files/
      diagram.png
      handout.pdf
    01-welcome.md
```

Reference them with standard markdown syntax:

```md
![Diagram](_files/diagram.png) [Download handout](_files/handout.pdf)
```

These references work in every output:

- **Docusaurus**: relative paths work natively.
- **Export**: images are embedded in the PDF or Word document.
- **Push to Canvas**: files are uploaded to Canvas file storage and paths are
  rewritten to Canvas file URLs. Files in `_files/` are **not** added as module
  items. They only appear inline.
- **Pull from Canvas**: Canvas file URLs are downloaded to `_files/` and
  converted back to relative paths. A download onto a path git reports as
  modified, untracked or ignored is refused instead, and refused whole: no
  sync-state row is written and the URL in the page is left as it is, so the
  page still renders Canvas's copy rather than pointing at a local file that was
  never fetched. See
  [`(git-dirty)` under Skipped](troubleshooting.md#git-dirty-under-skipped).

Write an address in the capitals the file has: `_files/Photo.JPG` does not open
`photo.jpg` on the website, though it does on your own computer, and `validate`
reports it. Write `/` between folders, on Windows too: a backslash is a letter
of the name in an address, so `_files\diagram.png` names no file to the website,
and `validate` reports it with what to write. Write a space in an address as
`%20` (`_files/my%20plan.pdf`) and a `%` as `%25`. What follows a `?` is for the
website: `_files/plan.pdf?download=1` names `plan.pdf`, and on Canvas and in an
export the link leads there without it. The place behind a `#`, as in
`_files/plan.pdf#page=3`, goes to Canvas along with the link. Parentheses that
come in pairs need nothing, as in `_files/plan(1).pdf`, the name a browser gives
a second download, and an entity is the character it stands for:
`_files/a&amp;b.png` names `a&b.png` and `_files/caf&eacute;.png` names
`café.png`, in a definition (`[plan]: …`) as well.

An address from the root of the website (`/img/logo.png`, for a file in the
project's `static/` folder) or through `@site/` works on the website alone. A
push never sends the file: the page goes to Canvas with the address as you wrote
it, which shows no image there and opens nothing, and the push names the page
and the addresses, with the tag for one in an `<iframe>`, a `<video>`, an
`<audio>`, a `<track>` or a `<source>`. For a page that goes to Canvas, put the
file in a `_files/` folder. For a player or a frame that is not enough, because
a push sends no file for those: give a full address (`https://…`), or link to
the file. The same goes for `pathname:///demo.html`, which has the website give
out a file of `static/` without looking for it first. An address that starts
with `file:` is on your own computer and opens for nobody else: `validate`
reports it as an error, and a push names it too.

Canvas puts its own address in front of one from the root
(`https://school.instructure.com/img/logo.png`). When somebody changes the page
there, a pull writes it as your page has it, `/img/logo.png` again, also in the
`src` of a `<video>`, an `<audio>`, an `<iframe>`, a `<source>` or a `<track>`.
It asks the page as it is on your computer, so an address your page does not
have comes in as Canvas gives it: one a colleague wrote in Canvas, one you
changed here since the last push, and every address of a page you pull for the
first time, in a fresh clone without the page for example. A pull of an earlier
version wrote the Canvas address into every such page it changed. Search
`course/` for the address of your Canvas, and where a hit is not a link to
Canvas itself (`/courses/…`), take the host off again. An address from the page
(`../`, `#top`) is stored as you typed it and comes back the same. A page that
has one address both ways, `/plan.pdf` and
`https://school.instructure.com/plan.pdf`, gets the short one for both: Canvas
gives the two back as one.

An image can also be its own module item instead of part of a page: a file-item
wrapper with `file_ref` (see [Frontmatter](frontmatter.md#file-item)) renders
the image above its download card in the preview.

### Shared Files

A file that more than one module uses goes in `course/_files/`, a shared assets
folder at the root of the course tree; subfolders are welcome
(`course/_files/aias/`). Reference it the same way, one step further up:

```md
![AIAS level 1](../_files/aias/n1.png)
```

Every output resolves it exactly as a module's own `_files/`: one upload and one
Canvas file, however many pages embed it. On Canvas the file lands in a
`shared/` folder that mirrors the tree under `course/_files/`. A module folder
can therefore not be called `shared`, without a number: its files would go to
that same folder. `validate` reports one as an error, and a `push` and a `sync`
stop on it. `01-shared` is a name like any other. The same goes for
`course-icons`, the folder the icons of the callouts are in.

Mind the ambiguity: from a page directly in a module folder, `../_files/` is the
shared folder; from a page inside a subfolder, `../_files/` is the module's own
`_files/` and the shared folder is `../../_files/`. The path is always relative
to the file that writes it, and `npm run build` fails on an image path that
resolves to nothing, so a slip does not reach students.

One asymmetry to know about: push, the preview and the exports understand shared
files fully, but a pull never creates one: a binary first met on Canvas is
downloaded into the referencing module's own `_files/`. Move it to
`course/_files/` and repoint the references when you want it shared. See
[Limitations](limitations.md#push-and-pull-are-not-a-merge) for the details.

### Linking to `.html` Files

Inline links to `.html` files are a special case. Docusaurus treats `.html`
(like `.md`) as a page reference rather than a downloadable asset, so a plain
link such as `[example](_files/example.html)` would otherwise break in the
preview. The `remark-html-links` plugin fixes this: any relative link to an
existing local `.html` file opens that file in a new browser tab.

```md
Open the starter: [starter.html](_files/starter.html)
```

To force a download instead (the file saves under its original name rather than
rendering), set `download: true` in the page's frontmatter. The flag applies to
every `.html` link on that page:

```md
---
title: Templates
download: true
---

Download the starter: [starter.html](_files/starter.html)
```

You write a normal relative link (no special syntax) and it works in the
Docusaurus preview and on Canvas (uploaded file) alike. The `download` flag only
affects the preview; on Canvas the link always points to the Canvas file page.
Only `.html` and `.htm` are affected; `.md`/`.mdx` stay page links, and other
file types (`.pdf`, `.zip`, `.docx`, images) already worked. A link with an
anchor (`_files/example.html#top`) is left as navigation.

## Underscore Prefix Convention

Files and folders whose names start with `_` (underscore) are internal: the
course scanner never reads one as a module item, and Docusaurus skips them by
convention. That makes the prefix a drafting mechanism, a way to keep a file in
the tree without it appearing in any output. It does not keep sync out of them,
because two of them are where a local write puts things. Examples:

- `_files/`: embedded assets (images, PDFs), and where sync and pull download
  the binaries a Canvas page embeds. The same folder at the root of `course/`
  holds the [files shared across modules](#shared-files)
- `_category_.json`: Docusaurus sidebar configuration, and where sync and pull
  write the Canvas module name and whether the module is
  [published](frontmatter.md#published-or-not)
- `_draft-notes.md`: any file you want to keep local-only, which nothing here
  writes to

Names that start with `.` are skipped the same way. That is for `.DS_Store` and
its relatives, which Finder leaves in any folder it has shown and `.gitignore`
hides from git but not from the scanner: without the skip, one would sync to
Canvas as a file item. No course item starts with a dot, so nothing is lost.

## Tables

Write a table as a GFM pipe table:

```md
| Week | Topic         | Deadline |
| :--- | :------------ | -------: |
| 1    | Introduction  |        - |
| 2    | Analysis      |   15 Oct |
```

It renders on Canvas the way it does on the preview site: collapsed borders, a
1px border on every cell, room around the text, a bold header row on a subtle
background with a heavier rule under it, and every second body row striped. The
colours are the theme's `--cw-border` and `--cw-surface-subtle`, so a table
matches the site and the PDF export without a second palette to keep in step.

The styling is written into the HTML as inline `style` attributes, because
Canvas keeps no stylesheet of its own: a `<style>` block is stripped on save, so
an attribute is the only thing that survives. A pull drops all of it and writes
a plain pipe table back into your file, which is why the markdown stays readable
after a sync. Column alignment does survive: `:---`, `---:` and `:---:` go out
as the `align` attribute and come back as the same three markers.

A page that is already on Canvas keeps the table it has until the page is pushed
again, and a push writes a page only when its file has changed. Edit the page
and sync to see the new styling.

## Custom Alerts

Use GitHub-style blockquote alerts for callout boxes. These render with matching
styling in the Docusaurus preview, in PDF and Word exports, and on Canvas.

```md
> [!NOTE]
>
> Informational note.

> [!TIP]
>
> Helpful tip.

> [!IMPORTANT]
>
> Important information.

> [!WARNING]
>
> Warning message.

> [!ATTENTION]
>
> Urgent: demands immediate attention.

> [!CHECK]
>
> Verification step or checklist item.
```

The marker may be in any case, as on GitHub: `> [!note]` is the same alert as
`> [!NOTE]` on the website, on Canvas and in the exports. A pull writes it in
capitals.

Each type displays with a distinct colour, icon, and title. Titles follow the
course language set in `course.config.yml` (English: Note, Tip, Important,
Warning, Caution, Check; Dutch: Info, Tip, Belangrijk, Waarschuwing, Opgelet,
Check) and can be overridden per label; see the "Course language and labels"
section in the [user guide](user-guide.md). On Canvas, the icons are uploaded on
the first push and tracked in `.canvas-sync.json`.

One naming quirk to know: the alert you write as `[!ATTENTION]` is the one
GitHub calls `[!CAUTION]`, so its label key in `course.config.yml` is `caution`
and its default English title is "Caution". `[!CAUTION]` is accepted in your
markdown as a synonym, but a pull rewrites it to `[!ATTENTION]`: the HTML on
Canvas records the type, not which of the two spellings you wrote.
