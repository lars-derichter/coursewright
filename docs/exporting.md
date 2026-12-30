# Exporting to PDF, DOCX and Markdown

Turn course materials into a printable PDF or an editable Word document: a
handout for one lesson, a module as a chapter, or the whole course as a styled
course text with your institution's branding. A third format writes plain
markdown instead: one text file, meant to be attached to a chatbot as a study
pack or read as it is. Exports are generated from the same markdown the website
and Canvas read, so a handout never drifts from the course it came from.

## What You Need

DOCX export needs only [pandoc](https://pandoc.org/); PDF export also needs
[Typst](https://typst.app/). Both are free, and nothing else in Coursewright
needs either, so you can skip this until your first export. The markdown format
(`-f md`) needs neither.

Pandoc has to be 3.8 or later; an export refuses an older one, and
`pandoc --version` says which you have. It ships a real installer on every
platform, downloaded from
[pandoc.org/installing.html](https://pandoc.org/installing.html):

- **macOS:** a `.pkg`. Two are offered, and the choice matters: `arm64` for
  Apple Silicon (M1 and later), `x86_64` for an Intel Mac; there is no universal
  package. Apple menu > About This Mac names which: "Apple M…" is Apple Silicon,
  "Intel" is Intel.
- **Windows:** a `.msi`, which installs pandoc and adds it to the PATH.
- **Linux:** a `.deb` for Debian and Ubuntu (amd64 and arm64), opened by the
  graphical app installer on double-click. Take it from pandoc's
  [releases on GitHub](https://github.com/jgm/pandoc/releases) and not from
  `apt`: Ubuntu 24.04 packages 3.1.3, which is too old. There is no `.rpm`; on
  Fedora the package is `pandoc-cli`.

Typst ships no installer, on any platform: every release is an archive, never a
`.pkg`, `.msi` or `.deb`. It has to come from a package manager instead:

- **macOS:** `brew install typst`, via [Homebrew](https://brew.sh), the standard
  package manager for developer tools on a Mac. It is not installed by default.
- **Windows:** `winget install --id Typst.Typst`. Winget ships with Windows 11
  and current Windows 10 as part of "App Installer", so it is usually already
  present; a terminal is still needed to run it.
- **Linux:** `sudo snap install typst`, an official snap published by Typst
  GmbH, or install "Typst" from the Ubuntu App Center with no terminal at all.

Neither `apt install typst` nor `dnf install typst` exists: Typst is in neither
Debian/Ubuntu's nor Fedora's repositories.

## Exporting

Right-click an item and choose **Coursewright: Export Item to PDF/DOCX...**, or
a module and choose **Coursewright: Export Module to PDF/DOCX...**. Select
several items first (Ctrl/Cmd-click or Shift-click in the tree) and the item
export combines them into one document. Either way you then pick PDF or Word.

For the whole course, open the panel's `…` dropdown and choose **Coursewright:
Export Course to PDF/DOCX...**. It offers three scopes: the full course, only
the items flagged `export: true`, or a curated table of contents. Choosing the
table-of-contents option writes `exports/toc.md` and opens it for editing;
delete the lines you do not want, and once the file exists, **Coursewright:
Export via TOC...** appears in the `…` dropdown to render it. Choosing the
option again while the file exists offers to open your selection, the default,
or to regenerate it from every item, which asks once more before it replaces
your edits: `exports/` is not in version control, so a replaced selection is
gone. On the terminal, `export-toc` refuses to replace an existing file unless
you pass `--force`. **Coursewright: Export via TOC...** saves the file first
when it is open with unsaved changes, and exports nothing if that save fails.

The export follows the TOC file line by line, so reordering the lines reorders
the document. A module's heading appears wherever the list enters that module,
twice if the list leaves it and comes back. A line that names no course item,
usually a page renamed outside the tool since the file was written, stops the
export with every such line listed: no page is left out silently.

The flagged scope, `--flagged` on the terminal, reads the `export: true`
frontmatter flag, so you can mark the exam-relevant items once and keep
exporting just those. See [Frontmatter](frontmatter.md#common-fields).

An unpublished item is left out of every export, whatever selected it: a module,
the course, `--flagged`, a TOC line or a path you typed. That is an item that
says `published: false`, and in a course that uses Canvas also one without
`published: true` and everything in an unpublished module, by
[the same rule as the website](hosting.md#what-the-site-publishes). The export
says which items it left out, and stops when nothing else is left. A link to
such an item from a page that is in the export becomes plain text, as a link to
any page outside the document does. An image that is such an item, a file
dropped into a module, leaves its alt text, and the export names it.

A link to a path on your computer (`/Users/you/notes.md`, `C:\notes.md`,
`file:///…`) keeps its text and loses its target in all three formats, because
the path has the names of your folders in it and leads nowhere from a document.
The export names the page and the address. An address from the root of the
website, `/plan.pdf`, looks the same and goes the same way, and the line says
that it is one or the other. The root by itself, `/`, is the home page of the
website and no path: this rule leaves it alone. A markdown export keeps the tags
of a page as they are, so there the same goes for the address of a player or a
frame, and for any other attribute of a tag that holds such a path, a `poster`,
the `data` of an `<object>` or a `style` with it in a `url()`: the attribute
goes, and the export names it.

Output lands in `exports/` (gitignored). A whole-course export takes its title,
and its filename, from `title` in `course.config.yml`
(`exports/programming-fundamentals.pdf`); a module export is titled after the
module. Several modules in one export take the course title too, and their
numbers go on the filename (`exports/programming-fundamentals-03-04-05.pdf`).
Multiple items combine into one document with a title page, a generated table of
contents, and a page break between chapters. The table of contents reaches down
to the deepest item: a page in a subsection is on it, and where there is one, so
are the sections of the pages outside a subsection, which sit at the same
heading level. It lists two levels at least, so the export of one module without
subsections, or of a few pages picked from one, has the sections of its pages on
it too. Each item opens with a heading built from its `title` in the
frontmatter, page-type emoji included, whatever its body starts with; see
[Markdown](markdown.md#headings). Non-markdown items keep their place: an
external URL becomes a link card, a file item an attachment reference, and an
image file item is embedded above its attachment line.

### From the Terminal

```bash
npx coursewright export course/01-intro/03-alerts.md   # one item
npx coursewright export -m 01-intro                    # a whole module
npx coursewright export -m 03-05,07                    # modules 03 to 05, and 07
npx coursewright export                                # the full course
npx coursewright export -m 01-intro -f docx            # Word instead of PDF
npx coursewright export --flagged                      # only items with export: true
npx coursewright export-toc                            # writes exports/toc.md
npx coursewright export --toc exports/toc.md           # render a curated selection
```

`-m` takes a full folder name, a number (`03`), a range (`03-05`), a comma list
(`03,05`) or several of them (`-m 03 05`), and always exports in course order. A
range skips a missing number, but one that matches no module at all is an error,
as is a number two folders share. Because `-m` takes several values, it swallows
whatever follows it: `export -m 03 course/01-intro/03-alerts.md` reads the path
as a module and stops with `Not a module`. A path before `-m` is refused as
well: a module and item paths do not combine in one export.

`-o`, `--title`, `--subtitle`, `--style`, `--var`, `-f md` and a `-m` naming
several modules are terminal-only: the panel has no route to any of them. See
[CLI reference](cli-reference.md#export) for the full flag list.

`-o` creates the folder it names when it does not exist yet. For PDF and Word, a
name without an extension gets `.pdf` or `.docx` appended, and a name ending in
another document format's extension (`.pdf`, `.docx`, `.md`, `.html` and the
like) is refused rather than written in the wrong format. Any other dot is part
of the name: `-o handout-v1.2` writes `handout-v1.2.pdf`. It refuses a
destination that is a file the export cannot afford to lose: the TOC file the
run reads, any course item's markdown file, or the style sample. The check
follows symlinks and, on macOS and Windows, ignores case, so neither a link nor
a different spelling gets past it. The binary behind a file item is not a course
item, which is what lets a study pack go to `_files/`. Every format writes to a
hidden temporary file beside the destination and moves it into place only when
it is complete, so a failed run leaves the previous export as it was.

### Markdown

`-f md` writes the export as a plain markdown file rather than a rendered
document. It takes the same scopes as PDF and Word, one item, one module or
several, the whole course, `--flagged` or a curated TOC file, and it needs
neither pandoc nor Typst.

```bash
npx coursewright export -f md                   # the whole course as one file
npx coursewright export -m 01-intro -f md       # one module
npx coursewright export --flagged -f md         # only items with export: true
```

The result is meant to be read as text. A student attaches it to ChatGPT, Claude
or Gemini and asks the chatbot questions about the course; you can also read it
yourself as one file instead of clicking through the site. The document opens
with a header: the title as a first-level heading, the subtitle and the course
name on one italic line, then the date. The items follow at the same heading
levels the PDF uses, module titles as H1 and items as H2 for a whole course or
several modules, items as H1 for a single module. In whole modules or a whole
course, a subfolder's heading sits at item level with its pages one level below
it; a selection (a TOC file, a list of paths or `--flagged`) has no subfolder
headings and puts every page at item level. Each item heading is built from its
`title` in the frontmatter, page-type emoji included, exactly as the PDF builds
it. A single item gets no header, the way it gets no title page in PDF, and its
own title is the one H1 in the file.

Everything the chatbot cannot follow is taken out. Images become their alt text
in italics, and disappear when they have none. Links to other pages, to
`#anchors`, to files in `_files/` and to a path on your computer become plain
text, while a link to the web, a mail address or a phone number (`tel:`) keeps
its href. A link written as `<a href>` has the same rule, and loses its whole
tag, an `id` or a `title` in it included: no link in the file leads to a place
on a page. A reference-style link is written inline and its definition goes, so
no link in the file points at a line further down. HTML comments go, image TODOs
and notes to yourself included, and frontmatter goes with them. A `<!--` typed
in a sentence stays, being text on the website as well. Alerts survive as
written, `> [!NOTE]` and the rest, being readable markdown already. A file item
becomes a heading and an `Attachment:` line naming the file, an external URL a
heading and the URL, a quiz or an external tool a heading and the notice that it
is managed in Canvas. Nothing pandoc-specific reaches the file: no `:::` blocks,
no `{#anchor}` attributes, no YAML.

Output lands in `exports/<slug>.md`, next to the PDFs. `-o` writes it anywhere
else, `course/01-intro/_files/study-pack.md` for instance, when the file should
ship with the course as a download. A curated export without `-o` is refused,
because its default filename is `exports/toc.md`, the TOC file the run just
read.

This is the format the [`/study-pack-build`](ai-assistants.md#students-and-ai)
skill exports as the raw study pack, which it then condenses into the file
students attach to a chatbot together with a course prompt.

## Images from the Web

A PDF or Word export fetches an image at an `https://` address while it runs,
and leaves out one it cannot use: the alt text stays, one line names the page,
the address and the reason, and the export goes on. One kind stops a PDF export:
an image that is the format it says and damaged all the same, which only Typst
finds out. The last line of that export names the address and the page. Two
limits hold.

- **Size:** 20 MB per image. It is checked once the image is there, since
  pandoc, which does the fetching, has no limit to set. So a larger one stays
  out of the document but is downloaded all the same.
- **Time:** about 30 seconds for a server to begin its answer. That limit is
  pandoc's own, and the exporter cannot make it shorter or longer. There is none
  for the rest of the download: a server that begins at once and then sends
  slowly holds the export up for as long as it takes. Stop such an export with
  Ctrl+C.

An image in the `_files/` folder of a module needs no web and has neither limit.
[Limitations](limitations.md#the-website-and-the-exports-have-less-small-print)
says which addresses and formats an export takes.

## Changing the Look

`course.config.yml` picks the layout with `export.style` and the colours with
`theme`; `--style <name>` overrides the layout for one run, and the
`/export-style-init` and `/export-style-update` skills derive a house style from
a Word template, a PDF or a website. [Export styling](export-styling.md) has the
pipeline, the style files and every override;
[Customisation](customisation.md#branding) covers the colour side.

## When Something Fails

The failures worth knowing (a font Typst cannot find, a missing `rsvg-convert`
for SVG in Word, Word's table of contents showing empty) are covered in
[troubleshooting](troubleshooting.md#exports) and the
[DOCX degradations](export-styling.md#docx-degradations) list.
