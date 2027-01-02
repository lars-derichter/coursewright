# What Coursewright Does Not Do

Coursewright is opinionated. It expects one folder layout, treats your markdown
as the source of truth, and holds the full content of only some of the things a
Canvas module can hold. That is what makes it small enough to trust, but it also
makes it a poor fit for some courses, and you should find that out now rather
than in week six.

Read this before you commit a semester to it. Everything below is a description
of how the tool works today, not a list of bugs.

## The Website and the Exports Have Less Small Print

Their short list, in full:

- **Only `course/` is published, and the boundary is checked rather than
  assumed.** An asset reference that resolves outside `course/`, by a `../` path
  or through a symlinked folder, is an error in `npx coursewright validate`; a
  push uploads nothing for the item that names it and reports it; an export
  leaves the image out; the website build fails on a link, an image, a reference
  definition or a file item that points there, naming the file and the line, and
  the deploy workflow runs `check` before it builds; and a pull never writes a
  download through a symlink that leads out of `course/`. Keep shared assets in
  `course/_files/`. One route stays open, because it is how MDX works: an
  `import` in an MDX page (an `.mdx` file, or any page when `markdown.mdx` is
  on) is bundled into the website when you build it, and nothing checks it. See
  [What the Site Publishes](hosting.md#what-the-site-publishes).
- **One level of nesting.** A subfolder inside a module becomes a section
  heading; a folder one level deeper is dropped, with a warning naming it. Every
  output drops it: the scanner does so for Canvas and the exports, and the
  website's docs plugin leaves out the same paths through an `exclude` pattern
  in the site configuration Coursewright provides, so a page at that depth is
  published nowhere. See
  [the folder structure is a contract](#the-folder-structure-is-a-contract).
- **An unpublished item is hidden from the site and the exports, not from the
  repository.** The build and every export leave it out, but the markdown stays
  readable wherever the repository is, and a file a published page also links to
  is published through that page. See
  [What the Site Publishes](hosting.md#what-the-site-publishes).
- **The search of a built site finds names and whole files, not copied text.**
  `npx coursewright build` stops when the site names an unpublished page, file
  or module by its path, holds one unchanged, or has a page at the address of an
  unpublished one. It does not notice a paragraph of it that you pasted into a
  published page, a title, or a file that was converted on the way, and it says
  nothing about a name your published pages have in their own words. The preview
  and `npx coursewright serve --build` do not search.
- **An unpublished subsection hides only itself.** On Canvas its heading goes
  and its items stay visible, so on the website and in an export they stay too.
  The heading stays there with them: the sidebar and the document have no other
  place for its items. To hide the items, choose **Unpublish with Everything in
  It** on the subsection, or unpublish the module.
- **The website knows that a course uses Canvas by `.canvas-sync.json`.**
  Without that file, right after `reset-sync-state` for one, a page is on the
  site unless it says `published: false` itself, also in a module you keep
  hidden. Commit the deletion together with the new file the next `push` writes.
- **The Course Manager marks a row by its own state.** An item that is published
  in a module that is not carries no mark, although students do not see it and
  the site leaves it out. The module's row says so.
- **An `.mdx` file is a page of the website and nothing else.** It never goes to
  Canvas, no export has it, and it has no row in the Course Manager; the
  commands that number, move and publish items pass it by, so rename it and
  write `published: false` in it by hand. `npx coursewright validate` names each
  one, and each page that links to one: on the website such a link opens the
  page, on Canvas it leads nowhere (a push says so and leaves it as written),
  and an export keeps its words alone. See
  [Markdown or MDX](customisation.md#markdown-or-mdx).
- **A link to the home page or to a folder works on the website only.** Canvas
  has no page for `[home](../)`, `[home](../index.md)` or `[extra](../extra/)`.
  A push leaves such a link as it is written and says so, once for each page,
  and `npx coursewright validate` warns about it. A PDF or Word export keeps the
  words of the link and leaves the link out. `[home](/)`, the home page by its
  address on the website, is the same, but on Canvas it opens the front page of
  Canvas.
- **GitHub Flavored Markdown is the baseline, with known gaps.** Pages are GFM
  in all three outputs (see [Markdown](markdown.md)), and a `.md` page is never
  read as MDX unless the course opts in with `markdown.mdx: true`. Footnotes are
  the largest gap: the website and the exports render them, Canvas gets the
  marker and the note as plain text, and in a course that uses Canvas
  `npx coursewright validate` warns about each page that has one. A pull writes
  both back as a footnote, but for a second paragraph of a note: Canvas gets
  that as a block of code, and so does the page here after an edit there. A note
  with a non-breaking space before its `[^1]:`, which the editor of Canvas can
  put there, comes back as it stands: the website reads no note in that line and
  shows it as text, the marker too. Delete the space. In an export the markup of
  an inline tag is another, for every tag but `<br>`, `<sub>`, `<sup>` and
  `<kbd>`: a `<mark>` prints as plain text. See
  [What GFM Means in Practice](markdown.md#what-gfm-means-in-practice).
- **A link in the alt text of an image is checked as a link.** The website shows
  `![see [this](other.md)](_files/plan.png)` as the image alone, with "see this"
  as its alt text. `npx coursewright validate`, `check-links` and a push read
  the link in it as well: a missing `other.md` is reported, and a file it names
  is uploaded. Keep a link out of the alt text and they agree.
- **Brackets that open in one block and close in the next are read as a link.**
  `[a` with `- b](other.md)` right under it is a line of text and a list item on
  the website, and a link to `npx coursewright validate`, `check-links` and a
  push. So is one that runs from a line into a heading, or from one cell of a
  table into the next. An empty line between the two ends the brackets, as on
  the website.
- **A blank line ends a block of HTML, a comment in it included.** That is
  GitHub Flavored Markdown, so the website, Canvas and a PDF or Word export all
  show what follows the blank line in a comment between two tags, an image TODO
  inside a `<div>` for instance. Take the blank line out of the comment, or put
  the comment above the block, where it may have as many as it likes. A `<pre>`
  between two tags is cut the same way: what comes after its blank line is a
  paragraph and no longer code. The markdown export takes the comment out up to
  the blank line and keeps what follows as well. `npx coursewright validate`
  warns about each such comment with text below it, with its line.
- **A comment that nothing closes can hide more in an export than on the
  website.** At the start of a line, with no `-->` after it, it hides the rest
  of the page everywhere. Unless a `--!>` follows, which ends a comment to a
  browser: the website and Canvas show what stands behind that, and an export
  does not. Right under the text of a quote or a list item, with no empty line
  between the two, the website has it in that quote or item: it hides that line
  and every line of the quote or the item under it, and shows what follows.
  Canvas does the same, and an export leaves out everything down to the end of
  the page. Below one that starts a line in a quote or a list item, the website
  can also read a fenced block of code as lines of that quote, and a `<!--` in
  it as one more comment, where Canvas and an export show the code. Under a list
  item that holds such a comment, with a line of text below it, the website has
  a further line that is indented four spaces in the item too, and a `<!--`
  there is one more comment, where Canvas and an export print it. Close the
  comment: `npx coursewright validate` warns about each that is open, with its
  line.
- **`validate` can misjudge a `<!--` that is indented four spaces.** Right under
  a line that starts with a whole comment and has text behind it,
  `<!-- note --> text`, the website shows such a `<!--` as text, and so it does
  under an item of a list in a quote, on a line without its `>`.
  `npx coursewright validate` says nothing of either. Under an item that holds a
  comment with its `-->` at the margin, it is the other way round: the website
  hides the `<!--` and what follows it in the item, and `validate` warns that
  students see it, which they do on Canvas and in an export. Start a comment at
  the margin.
- **`validate` takes no `--!>` for the end of a comment that shows its rest.** A
  browser ends a comment there. Between two tags, in a comment such as
  `<!-- one --!>`, a blank line and `two -->`, students see the second line on
  the website and on Canvas, and no warning says so. End a comment with `-->`.
- **`validate` misjudges a second comment without a `-->` right below one that
  opens a quote or a list item.** Of `> <!-- one`, with `<!-- two` at the margin
  on the next line and text below that, the website hides both comments and
  shows the text. `npx coursewright validate` warns about each, and says of the
  second that it hides the rest of the page. Close each comment with `-->`.
- **`validate` misses some comments that stop the build of a page read as MDX.**
  One starts a list item and has its `-->` in the next item, `- <!-- one` with
  `- two -->` under it. The others start behind text and have their `-->` below
  what ends that text without a blank line: a quote, a table, a tag or a `{…}`
  on a line of its own, or another comment that starts its line. Close a comment
  in the item or the paragraph it starts in.
- **`validate` misjudges a comment in a title or a definition made of
  comments.** The title of a link or an image,
  `[plan](02-plan.md "<!-- old -->")`, is a title whatever is in it, and the
  website shows it when the pointer is over the link.
  `npx coursewright validate` warns that its `<!--` starts no comment. Of
  `[p]: <!-- old --> <!-- new -->`, two comments with no address, the website
  makes no definition and shows the line as text, and there `validate` says
  nothing. Write no comment in either.
- **`check-links` can name a link in a comment.** When a link on the page has a
  comment for its address, `[plan](<!-- todo -->)`, and the same link also
  stands in a comment, `npx coursewright check-links` lists both, though the
  website has no link at the second. Write the address of the first and both
  lines go.
- **Text behind a comment that starts its line is not formatted on Canvas or in
  a PDF or Word export.** `<!-- note --> See **this** [page](02-setup.md)` is a
  sentence with bold text and a link on the website. To GitHub Flavored Markdown
  a line that starts with a comment is a block of HTML to its end, so Canvas and
  an export print the rest as typed, asterisks and brackets included, and the
  link leads nowhere. Write the comment behind the text or on a line of its own.
- **A comment can leave an empty item in the markdown export.** A list item, a
  quote or a footnote that held nothing else goes with its marker, but for an
  item of a numbered list with another item under it, since that one would get
  another number, and a footnote the page refers to: `2. <!-- note -->` leaves
  `2.` and `[^1]: <!-- note -->` leaves `[^1]:`. Right under a line of text,
  with no empty line between the two, `1.` joins that line and the items under
  it do as well; with an empty line above the list it is an empty item. An item
  with a comment above an indented block of code keeps its marker on a line of
  its own, and the code stands outside the item. Put the comment above the list.
- **The markdown export and Canvas can misread a `<!--` beside a footnote.**
  Where a footnote has another line right above or under it, or a line of a
  quote lacks its `>`, a `<!--` in those lines that is text or code on the
  website can be a comment to the export and to a push, which leave it out with
  what follows it there, and a comment can be text. Put an empty line before and
  after the footnote and type every `>`, and they agree.
- **An export reads one form of an empty list item in another way.** Right under
  a line of text, or as the first thing after an indented block of code, `- -`
  with nothing behind it is one item with a hyphen in it to the website, and a
  list in a list to an export. When the lines under it are HTML, the two can end
  that HTML at another line: `[text](other.md)` below it may then be a link in
  the document where the website shows it as typed. Write the text of the item
  behind its marker, `- - text`, and the two agree.
- **An export can misread a quote with a line that lacks its `>`.** The website
  lets a line of a paragraph in a quote go without the sign, and an export reads
  most of those the same way. It does not where such a line stands under an
  empty list item, under a label without an address (`[label]:`) or is a closing
  `</pre>`: a link below it may then be text in the document, or a link where
  the website shows code, a line that looks like a definition may be left out,
  and an open block of code may run on over the next page. Type the `>` before
  every line of the quote and the two agree. A tag with a capital right under a
  line of text, `<Pre>`, is misread as well: write `<pre>`. In the same places a
  line of text over `===` or `---` can be a heading in the document where the
  website shows text, or text where the website shows a heading. And where the
  marker of a list item stands alone on its line, right under a link definition
  that is indented by four spaces, a link by its label in the text of that item
  is text in the document, and the definition is printed when it says a label
  again. Write a definition at the margin and the text of an item behind its
  marker.
- **A line of `=` or `-` under the first text of an alert makes it a heading.**
  `> [!NOTE]` with `> Title` and `> ===` right under it is a quote with the
  heading "[!NOTE] Title" on the website, on Canvas and in an export, as in any
  markdown: the line turns all the text above it into a heading. Put an empty
  line, `>`, after the marker and all three show an alert with a heading in it.
  In the same way a line like `> |---|` right under the marker makes a table of
  the quote, with the marker in its head.
- **A table right under a line of text is text in a PDF or Word export.** The
  website starts a table inside a paragraph: `| a |` and `|---|` right under a
  line of text are a table there and on Canvas. An export needs an empty line
  above the table, and prints its lines as text without one. `npm run format`
  puts the empty line there. A line of a table that has no `|`, the head of a
  table of one column or text right under the last row, is a row in an export as
  it is on the website.
- **An alert in a quote or behind the marker of a list item is a quote in a PDF
  or Word export.** `> > [!NOTE]` and `- > [!NOTE]` are alerts on the website
  and on Canvas. An export reads an alert only on a line that starts with the
  `>` of its quote, and prints these two as a quote that starts with "[!NOTE]".
  Write the alert at the margin.
- **A marker with a link or a definition made of it is read three ways.**
  `> [!NOTE](page.md)` and `> [!NOTE][label]` are a quote with a link whose text
  is "!NOTE" on the website, an alert with that link in it on Canvas, and an
  alert that starts with "(page.md)" in a PDF or Word export. `> [!NOTE]: word`
  is the definition of a link to the website and to Canvas, which show a quote
  without that line, and an alert that starts with ": word" in an export. Leave
  a space or the end of the line behind the marker.
- **An image that an SVG only links to is shown nowhere.** A drawing can hold a
  picture by its path, as `<image href="/Users/you/photo.png">`. The website,
  Canvas and a Word export leave its place empty, and a PDF export stops and
  names the drawing. That goes for a picture beside the SVG and for one at a web
  address too. Such a drawing at a web address is left out of the PDF, with a
  line that names the page. Embed the picture when you place it in the drawing,
  or save the drawing as a PNG. A style sheet the drawing links to
  (`<?xml-stylesheet href="…"?>`) reaches no reader either: put its rules in a
  `<style>` in the drawing. The website, Canvas and a Word export take the SVG
  as it is, so a path in it goes along, and with it the name of your folders.
  `npx coursewright validate` names each such drawing and the address in it, and
  a Word export says so again for a path on your computer. For such a path both
  read a `srcset` as well, and the `from`, `to` and `values` with which an
  animation changes an `href`. `validate` also names a path that a drawing
  program left outside an `href`, in a note such as the `sodipodi:absref` and
  `inkscape:export-filename` of Inkscape, in a `url()` or an `@import` of a
  style or in an entity of the `<!DOCTYPE>`, and in each but a note a path that
  leads out of `course/`: save as "Plain SVG" there. It names a path written out
  in a comment or in the `<metadata>` of the drawing as well, when it is a
  `file:` address, a path with a drive letter or one in the folder of a user. A
  Word export carries a note, a comment and the `<metadata>` without a word, and
  a PDF has none of them. A path in the `<title>`, the `<desc>` or the text of a
  drawing is not looked for.
- **An export takes a remote image from an `https://` address only.** Pandoc
  fetches it while it builds the PDF or the Word file, so the server sees a
  request from the machine of whoever exports. An image at `http://…`,
  `//host/…` or an address with any other scheme is left out: its alt text
  stays, and the export names the page and the address. The same goes for one
  that cannot be fetched and for an address that answers with something else
  than an image, a page of HTML for instance: one line, and the export goes on.
  What the export shows is a PNG, a JPEG, a GIF, a WebP or an SVG, and in a Word
  document a BMP or a TIFF as well, by what the file holds and not by its name.
  An image over 20 MB is left out as well, and so is one whose server gives no
  answer in time: see [Images from the Web](exporting.md#images-from-the-web).
  Pandoc follows a redirect, also one that leads to an `http://` address, and an
  export has no way to keep it from that. The website and Canvas give a reader's
  browser every address as it is.
- **Word gives up a few things PDF keeps.** SVG images need an extra converter,
  Word's table of contents starts empty until refreshed, and fonts must be
  installed on the machine that opens the document. The
  [DOCX degradations](export-styling.md#docx-degradations) list has all of it.

Everything else on this page is about the Canvas sync. That is where the
surprises live, because Canvas is the one output Coursewright does not build
from scratch on every run: it reconciles against a live course that other
people, and Canvas itself, can also change.

## Which Canvas Types Sync, and How Much of Them

Every type of item a Canvas module can hold crosses in both directions. What
differs is how much of it crosses.

| Canvas type               | Push | Pull | What crosses                                    |
| ------------------------- | ---- | ---- | ----------------------------------------------- |
| Page                      | yes  | yes  | the whole thing: title and body                 |
| Assignment                | yes  | yes  | title, body, and the fields listed below        |
| Discussion                | yes  | yes  | title, message body, and its posting settings   |
| File                      | yes  | yes  | the binary itself                               |
| External URL              | yes  | yes  | the link and its place in the module            |
| Quiz                      | yes  | yes  | a reference: which quiz sits where in a module  |
| External tool (LTI)       | yes  | yes  | a reference: the launch URL and its place       |
| Text header (`SubHeader`) | yes  | yes  | the heading, generated from your subfolder name |

Two of those rows are the ones to read twice. **A quiz and an LTI link are
references, not content.** The markdown file says which Canvas object goes where
in a module; it does not hold the object. Push never creates, updates or deletes
a quiz or an LTI tool, but for publishing or unpublishing it when you change
`published` in its file, and pull writes a frontmatter-only file for either. A
page, an assignment and a discussion are the opposite: the markdown file _is_
the content, and pushing it rewrites what Canvas holds.

Push skips an unknown `canvas_type` with a warning; `npx coursewright validate`
rejects one before you get that far.

Announcements, rubrics, outcomes, groups, the syllabus page and course settings
are outside the tool entirely: none of them is a module item, and modules are
what this tool reads and writes.

## Quiz Questions Never Sync

The quiz's place in a module syncs. Its questions do not, in either direction.

Nothing here writes to a quiz but whether it is
[published](frontmatter.md#published-or-not): no create, no other update, no
delete. Push reads the course's quiz list to find the one a module item points
at, places the item, and stops. The [`/quiz-build`](ai-assistants.md) skill
generates a QTI 1.2 `.zip` that you import through the Canvas web interface by
hand, and Canvas has no API for that import, which is why it stays a manual
step.

How push decides which quiz an item means:

1. The id on the item's row in `.canvas-sync.json`, when it has one. Push goes
   straight to it and never reads the quiz list at all.
2. Otherwise a quiz item already sitting in that module under the same title,
   which push claims for the file the way it claims any other object. See
   [Push reconciles a module's item list](#push-reconciles-a-modules-item-list).
3. Otherwise a quiz anywhere in the course whose **title** matches the item's
   title exactly. Push places the item and records the id it found on the row,
   so it only has to look once.

The two ways that search ends badly are refusals, not guesses, and both are
errors rather than skips: the action fails with its reason, the rest of the run
carries on, and the run exits non-zero.

- **No quiz by that title.** The error is the QTI import procedure, naming the
  `.zip` in `quiz_ref`, or, when the file names no `quiz_ref` either, saying
  there is no package to import and asking you to create the quiz under that
  title.
- **Two quizzes by that title.** The error names every id it found. A second
  import of the same package is the ordinary way to arrive here; delete the
  stale quiz in Canvas, or place the one you mean in the module by hand so push
  can claim it there.

Two edges are worth knowing:

- **`--dry-run` cannot tell you any of this.** Which quiz an item means is
  resolved while the item is written, and a dry run writes nothing, so it never
  reads the quiz list. A quiz item with no row is reported as one push would
  create, including when the quiz is not in the course and a real push would
  refuse it.
- **Pull refuses a quiz item that names no quiz.** A Canvas module item whose
  `content_id` is empty, which is what a deleted quiz leaves behind, would
  produce a reference file pointing at nothing. Pull writes no file and says so,
  rather than leaving one that looks synced and is never retried.

What that leaves you with:

- **Import is manual and one-way.** Nothing pulls a quiz back into markdown. A
  quiz pulled from Canvas becomes a reference file with no `quiz_ref`, and
  `validate` warns about exactly that, because a quiz with no local package is
  the one a rollover cannot rebuild.
- **Re-importing duplicates.** A second import creates a second quiz; delete the
  old one yourself, or push cannot tell them apart by title.
- **Six question types.** Multiple choice, multiple answers, true/false, short
  answer, numerical, and essay. Matching, ordering and hotspot questions have to
  be rephrased or downgraded.
- **QTI carries no dates or time limit.** Set availability and the time limit in
  Canvas after importing.

If your course leans heavily on Canvas quizzes, Coursewright carries their place
in the course and nothing else.

## An LTI Install Cannot Be Rebuilt from This Repository

An `external_tool` item is a launch URL in a module. Canvas resolves which
installed tool answers that URL every time a student clicks it, which is why the
item survives a rollover while a stored tool id would not: the URL still means
something in next year's course.

What does not survive is the installation itself. Canvas never returns an
external tool's `shared_secret` from the API, so a **course-level** LTI 1.1
install cannot be recreated from anything in this repository. Two ways round it:

- **Ask your Canvas admin to install the tool at account level.** A course
  resolves a tool by searching itself and then its account chain, so an
  account-level install is present in every course you will ever be given. This
  is the durable fix.
- **Seed the new course with Canvas's own Course Copy**, which carries the tool
  installation across. It is the only path that carries a course-level secret.

Canvas fails silently when a launch URL matches nothing: it accepts the item,
returns a 200, shows a normal-looking module item, and produces "Couldn't find
valid settings for this link" the first time a student clicks it. So push asks
Canvas first whether any installed tool claims the URL. When none does, push
warns, names the tools that _are_ installed, and creates the item anyway. A
visible broken item you can fix beats content dropped on the floor.

## Push Reconciles a Module's Item List

A push does not clear a module and rebuild its item list; it reconciles it: each
item is matched against what `.canvas-sync.json` recorded at the last sync, and
only what differs is written.

- **An item you added by hand in Canvas is adopted, not dropped.** Push looks
  for a local file of the same type and title. When it finds one, that file
  claims the Canvas object, and from then on it is an item like any other, with
  the file as the source of its content. When nothing matches, push leaves the
  item exactly where it is and names it in the report. A quiz you placed in the
  module, a discussion, an LTI link, a page that is not in your repository: all
  of them survive a push of the module they sit in.
- **An ambiguous adoption is refused.** Two local files, or two Canvas objects,
  sharing one type and one title, and push claims neither. It names them and
  asks you to retitle one, or to link them by hand in `.canvas-sync.json`.
  `npx coursewright validate` warns about two files of one type and title in a
  module before a sync meets them.
- **A request that got no answer is followed up by title, and by the path of the
  file.** When a run is cut off, or Canvas does not answer, after the request to
  make a page, an assignment or a discussion went out, the next `push` or `sync`
  takes the only one of that title that came to Canvas since and is in no
  module, and writes the file here over it
  (["Adopted"](troubleshooting.md#adopted-in-the-report)). It cannot tell the
  one its request made from one that a colleague made under that title in the
  meantime when the request never arrived: that one is taken just the same, and
  its text is written over. A dry run names it under "Would be adopted" first.
  What the state keeps of the request goes by the path of the file. Rename the
  file or delete it by hand before that next run, and the run knows nothing of
  the request any more: what it made stays on Canvas in no module, no report
  names it, and a renamed file is made once more. The commands of Coursewright
  that rename or move an item carry it along. An item that a run makes again
  because its object is gone from Canvas is not followed up this way either:
  when that request gets no answer, the next run makes another.
- **Module item ids survive a push**, so a direct link of the form
  `/courses/123/modules/items/456` keeps working. An item whose local file moved
  to another module folder is moved on Canvas rather than recreated, and
  reordering a module sends new positions to the items already in it. One
  exception: a file item whose binary you renamed. Canvas keys an upload on the
  filename, so a new name is a new Canvas file, and the module item is recreated
  to point at it: the new item first, then the old one removed, so the module is
  never without the link. If Canvas refuses that removal, the push reports both
  module item ids, keeps the old file the old item still shows, and leaves the
  old item for you to delete by hand. The file it replaces is deleted, because
  nothing points at it any more and nothing else would ever clear it out. Push
  checks all three parts of that before it does: Canvas came back with a
  different file id, the name Canvas holds the old file under really did change,
  and no other row in `.canvas-sync.json` still names it. Miss any one and the
  old file stays where it is. So does one that somebody renamed in Canvas since,
  which the report names.
- **A text header is an ordinary item.** It is matched on its module item id
  like anything else, so one added by hand in Canvas is adopted or left alone by
  the same rules. Push never regenerates the set from your subfolder names.
- **A plain push deletes one thing on Canvas**, and only one: the file a renamed
  binary orphaned, above. Everything else is `push --prune-canvas`'s job, and
  even there the only candidate is an item the sync state already tracked and
  whose local file you deleted. Something push has never seen is never one. See
  [Destructive operations and student work](#destructive-operations-and-student-work)
  for what that flag reaches and what it costs.
- **An item you deleted by hand in Canvas is not recreated once Canvas stops
  listing its module item.** Deleting a page or an assignment removes the item
  with it; should the item still be listed, the recovery in
  [A stale id on the sync row](troubleshooting.md#a-stale-id-on-the-sync-row-404-on-update)
  puts the object back by itself. Past that, the row in `.canvas-sync.json`
  names an object no run can see, so push writes nothing and names the item on
  every run: under `Orphaned locally` while the local file is unchanged, under
  `Needs a decision` once you have edited it. Putting a Canvas deletion back is
  not the tool's call to make.

The report names both routes out of that last case. Delete the local file, which
`sync --prune-local` does for you in the unchanged case; or take the item's row
out of `.canvas-sync.json` and push, which reads the file as new and creates a
fresh Canvas object under a new id. Check first that the object really is gone:
this tool reads a course through its modules, so one sitting outside every
module reads exactly like a deleted one, and pushing a row-less file at that
state gives you a second copy of it.
[Frontmatter reference](frontmatter.md#adopting-an-item-you-made-by-hand-in-canvas)
says what those rows hold and which objects a push cannot see.

A module folder you rename or renumber outside the Coursewright commands is a
new module on Canvas. Its items move into it with their ids, and it is published
or not as the old one was, but a prerequisite, an unlock date and the
requirement to go through it in order stay behind on the old one.
`npx coursewright rename-module` and `move-module` keep the module itself.

One thing does hold part of a push back: an item of a type this version does not
recognise. The content and the membership of that module are still reconciled,
but its order is left exactly as it stands on both sides, because placing the
items around something the tool cannot identify would move it without knowing
what it is. The report names the type it did not understand.

Reconciling needs a sync state to tell a changed item from a new one. When
`.canvas-sync.json` links nothing in a module and both sides hold items, every
local item reads as new here and every Canvas item as new there, so writing both
would duplicate the module. That is the state a
[`reset-sync-state`](advanced-commands.md) leaves behind, and the one a first
run against a course that already has content starts from.
`npx coursewright sync` and `npx coursewright status` refuse that module rather
than duplicate it, per module and not for the whole course, so a module that is
genuinely new on one side does not trip it. Push and pull never hit the refusal:
each pins a direction, which is what the refusal asks for, and adoption pairs
the two sides up from there.

## Destructive Operations and Student Work

Deleting on Canvas happens two ways: a prune (`push --prune-canvas` or
`sync --prune-canvas`) and `reset-canvas`. A plain push deletes one thing as
well, the Canvas file a renamed binary orphaned, but a file carries no grades,
so that case belongs above rather than here. What separates a prune from
`reset-canvas` is not how much they delete but which kind of object they delete,
and only one of those kinds takes student work with it.

- **Deleting a module item is safe.** A module item is a link. Removing it
  leaves the page, assignment or file it pointed at exactly where it was, with
  its gradebook column and its submissions untouched.
- **A quiz and an LTI link are only ever unlinked.** A prune and `reset-canvas`
  remove the module item for either one and stop there: the quiz, its questions
  and every submission on it stay in Canvas, and so does the LTI installation
  that other courses launch. Neither is this project's to delete.
- **A discussion is deleted like a page.** It is authored content here, so a
  prune deletes the topic itself when you delete its local file, and the replies
  go with it. `reset-canvas` leaves discussions alone.
- **Deleting an assignment is not.** A prune calls `DELETE` on the assignment
  object itself, unless another module item also points at it (below), and
  Canvas takes its gradebook column and every submission on it. Canvas's
  `/undelete` sometimes brings the assignment back; the submissions frequently
  do not come with it, so the grades are gone for good.
- **`reset-canvas` does that to every assignment in the course**, alongside
  every module, page and file (except the assignments that are really quizzes,
  below). See [Advanced commands](advanced-commands.md#reset-canvas).
- **Some assignments are quizzes.** A graded Classic Quiz is two objects: the
  quiz that holds the questions, and an assignment that holds its gradebook
  column. Canvas returns that assignment from the assignments API like any other
  (`is_quiz_assignment: true`, with the quiz's id in `quiz_id`), and a `DELETE`
  on it deletes the quiz, its questions and every submission. Neither command
  does that: `reset-canvas` skips those assignments and names them, and a prune
  refuses to delete one, reports it as an error, and leaves it tracked. If a
  local file claimed `canvas_type: assignment` for an id that Canvas holds as a
  quiz, that mismatch is yours to settle: delete the quiz in Canvas if that is
  what you meant. A practice quiz has no gradebook column and never appears
  among the assignments, so it is never at risk.
- **A New Quiz is not covered by any of that**, and cannot be: it is genuinely
  an assignment that launches an LTI tool (`is_quiz_lti_assignment: true`, no
  `quiz_id`, no separate quiz object), so this project manages it as the
  assignment it is, and a prune and `reset-canvas` delete it like one. That
  takes the quiz, its questions and every submission with it, and nothing in
  this repo could rebuild the questions: a New Quiz has no markdown source here
  the way an assignment body does. Both commands name each one they are about to
  delete, so a count of "n assignments" cannot hide it; see
  [What the warnings tell you](#what-the-warnings-tell-you).

Pages and files carry no grades, so pruning one costs you the content and
nothing else, recoverable from git, or from a course export.

A prune deletes the object behind a module item only when no other module item
points at it. One page can sit in two modules, and an assignment can be linked
from a second module by hand. Before a prune deletes a page, an assignment, a
discussion or the file behind a file item, it looks at every module item the run
read, and when another one names the same object it removes only the module item
of the file you deleted: the object stays, with its other placement, its
gradebook column and its submissions, and the run reports the item as unlinked
rather than deleted. While one of the course's modules could not be read whole,
every such prune unlinks instead of deleting, because that module could hold a
placement the run cannot see.

What no prune can see is a link from inside a page. Canvas has no API that says
what links to a page or a file short of reading every body in the course, so a
link you added by hand in a Canvas page, an announcement or the syllabus, or in
a page this repository does not track, counts for nothing. One case is seen: a
page, an assignment or a discussion in a module that was changed in Canvas since
the last sync, or is new there, is read by the run, and an embedded file that
its body names is not deleted while the run leaves that body on Canvas. For a
file the check is narrower still: every delete of a Canvas file (a pruned file
item, an embedded binary nothing embeds any more, and the file a renamed binary
orphaned in a plain push) asks, besides the module items that Canvas listed,
only this repository whether anything else names that file: `.canvas-sync.json`,
and the pages under `course/`, where the file's address on Canvas counts as well
as a link to the local copy, also inside the address of a viewer or in a piece
of JSON. The address counts by the number in it, and by a number the file had
before a changed copy was uploaded, which Canvas goes on answering:
`.canvas-sync.json` keeps those with the file. It does not know one from before
Coursewright kept them, nor that of an embedded file somebody replaced in
Canvas, and an address with such a number does not count. A file linked from a
page that is in no module, or from an announcement or the syllabus, is deleted
all the same. Take a [backup](backups.md) before a prune if you link course
files from content you edit in Canvas.

One sweep sits out any run you narrow with `-m`. A prune also looks for embedded
binaries nothing points at any more: the `_files/` image or PDF you renamed, or
whose last reference you deleted, leaves its uploaded copy behind in the course
Files area, and `--prune-canvas` clears those out along with the items. A file
that a file item still wraps, here or in Canvas, is in use: it is not listed and
not deleted. While Canvas will not list one of the modules, a prune deletes none
of these files, since a file item in that module may be on one. On a scoped run
it does not, and it does not list them either, because "no item references this
file" is a question about the whole course and `-m` is you saying which modules
this run may touch: a Canvas file belonging to a module you did not name is not
that run's to delete, and a shared binary under the root `course/_files/`
belongs to no module at all, which is the same answer taken further. Run the
prune over the whole course when you want the orphaned binaries gone.

The file a renamed binary leaves behind waits for that sweep as well when a page
ever embedded the binary, even if only a file item uses it by now. The push that
uploads the new name deletes the old file only when nothing in the sync state
names it, and the state still does. That no page uses the file takes the whole
course to say, so the old copy stays under `Orphaned on Canvas` until a prune.
So does one whose push was cut off before the delete, or was refused it: the
next run no longer knows what happened to the file in between, and lists it.
When somebody renamed or locked it in Canvas, one run says so and leaves it, and
after that no run lists or deletes it: delete it in the Files area if nobody
wants it.

Where two file items trade their binaries, a run first moves one of the two
files on Canvas aside under a numbered name (`notes-1.docx`) and deletes it at
the end. A run that fails or is cut off in between leaves the trade half done:
students can find a file under that number, and one item still on its old file.
The next `push` or `sync` finishes it, and gives the file its own name back
where it still uses it; the report says so under
["Given its own name back on Canvas"](troubleshooting.md#left-under-a-number-on-canvas-in-the-report).
Two leftovers stay. A run that was cut off after the item had its new file
leaves the old one under the number, listed under `Orphaned on Canvas` until a
prune. And a run that was cut off before Canvas had answered the move has no
record of it, so the next run reads the numbered file as one that somebody
renamed in Canvas: it names it once under
["Left on Canvas"](troubleshooting.md#left-on-canvas-in-the-report) and leaves
it. That file is yours to delete.

A prune leaves an embedded file that somebody renamed in Canvas, or uploaded
other bytes over in the Files area. Those bytes are nowhere in your course, so
the report of that prune names the file that is there now: download it from the
Files area if you want it, or delete it there. No later run lists it. Finding
out takes a request for each file, which the prune makes right before the delete
and a dry run with `--prune-canvas` makes as well. The question the prune asks
first lists such a file by what the sync state says of it, so a prune can delete
fewer files than its question named.

A lock does not keep an embedded file that nothing in your course uses from a
prune: it is deleted with the others. The list above the question, a dry run
with `--prune-canvas` and `status` say "it is locked in Canvas" beside it, which
takes one request for each such file at most. A run without that flag does not
ask, and says so under its list. Answer no when a colleague may have locked it
to keep it. The same goes for the file of a file item you deleted here, which a
prune deletes with the item: those lists say "its file is locked in Canvas"
where somebody locked it, and not where the item itself had it closed with
`published: false`.

### Deleting a Module Folder Is Safer Than Deleting an Assignment File

The asymmetry runs the wrong way round from what you would expect:

- **Delete a whole module folder**, and prune deletes the Canvas _module_. The
  module and its item links go; the pages, assignments and files that were in it
  stay in the course, unlinked but intact, gradebook columns and submissions
  included. Prune looks for missing items only inside module folders that still
  exist, so nothing inside a folder you deleted is ever considered for deletion.
- **Delete one assignment file** from a module that still exists, and prune sees
  an item no local file claims. That is a `DELETE` on the assignment object, and
  the grades go with it.

Removing the bigger thing is the safer move. What deleting a module folder costs
you instead is orphans: assignments and pages no module links to any more. The
tool does not forget them. The sync state keeps its row for the module and for
every item that was in it, so each is named under `Orphaned on Canvas` on every
run until you deal with it, and a prune can reach the module. What a prune
removes is the module, not the pages behind it, so the unlinked content is still
yours to clear out in Canvas. The question the prune asks and its report name
each of them as "out of the module, and still in the course". Note them then:
the prune takes the module out of the sync state with all that was in it, and no
later run lists them.

### Fields That Move Grades Already Given

Push sends the whole assignment on every update, and three of the fields it
sends act on work students have already handed in. Canvas applies each one
silently: its web editor warns about them, its API does not.

- **`points_possible`**: Canvas does not rescale the grades already given. The
  raw scores stay as they are, so every percentage in that gradebook column
  moves.
- **`due_at`**: Canvas recomputes late status against the new date, so an
  automatic late policy re-applies or drops its deductions on submissions that
  are already graded.
- **`submission_types`**: Canvas accepts this change only while the assignment
  has no submissions. Once there are any it ignores the change, reports the push
  as a success, and keeps the value it holds. Frontmatter and Canvas disagree
  from then on, and nothing but the warning says so.

Push names the assignment, the field and both values, and then sends the update
anyway. Nothing is blocked: a re-weighting can be entirely deliberate, and only
you know which one this is.

### What the Warnings Tell You

Before it deletes anything that can hold grades, the tool asks Canvas whether
that content already holds student work:

- **`push --prune-canvas`** flags each doomed assignment in its listing
  (`<-- HAS STUDENT SUBMISSIONS: deletes the gradebook column and every grade in it`),
  counts them in a warning, and names them in the question itself:
  `[push] Delete these from Canvas, including the student submissions and grades? (y/N)`.
- **A graded discussion is checked the same way.** Canvas puts an assignment
  behind the topic and the grades live on that assignment, not on the topic, so
  prune fetches the topic, resolves the assignment behind it and flags the item:
  `<-- GRADED DISCUSSION WITH STUDENT WORK: deletes the topic and its 14 replies, plus the gradebook column and every grade`.
  Once a discussion is in the count, the summary line counts "items" instead of
  "assignments", because it is no longer counting one type.
- **An ungraded discussion is flagged for its replies.** No grades are at stake,
  but deleting the topic still deletes everything students wrote in it, so a
  topic with replies in it is never listed as a bare path:
  `<-- 14 REPLIES FROM STUDENTS: no grades at stake, and deleting the topic still deletes every one of them`.
  An empty topic is listed plainly.
- **A New Quiz is flagged for its questions**, which go with it and which
  nothing here could write again, so the item never reads as an ordinary path:
  `<-- NEW QUIZ: deletes the quiz and its questions, which nothing here could rebuild`,
  or, once students have handed work in,
  `<-- NEW QUIZ WITH STUDENT SUBMISSIONS: deletes the quiz, its questions and every submission and grade on it; nothing here could rebuild the questions`.
  It gets a warning line of its own, ahead of the submission counts:
  `WARNING: 1 assignment being deleted is a New Quiz. Deleting it deletes the quiz, its questions and every submission on it, and nothing here could rebuild the questions.`
  The question says it too:
  `[push] Delete these from Canvas, including the questions of a New Quiz and the student submissions and grades? (y/N)`.
- **`reset-canvas`** prints the same warning and lists the assignments by name,
  plus any New Quiz among them.
  [Advanced commands](advanced-commands.md#reset-canvas) shows the full output.
- **`push`** prints one warning per changed field for each of the three fields
  above, including under `--dry-run`, the only mode where the warning arrives
  before the change rather than with it.

One limit on all of that. A check that fails is reported as unknown, never as
safe (`SUBMISSION STATUS UNKNOWN`, or "could not determine whether 1 item being
deleted has student submissions"), and silence from a failed check is not a
clean bill of health, so treat an unknown as a yes. A topic that says it is
graded but whose assignment Canvas does not list counts as unknown for the same
reason. The same call is what says an item is a New Quiz, so an unknown covers
that too: the questions may be going as well. Take a course export first.

All of the above is about Canvas. The tool can also destroy local work: `pull`
overwrites whole files, `pull --prune-local` deletes the ones Canvas no longer
has, and `pull --force` does either over a file that holds uncommitted work. See
[Push and pull are not a merge](#push-and-pull-are-not-a-merge).

## The Folder Structure Is a Contract

The scanner is strict, and quiet about most of it:

- **Only top-level directories under `course/` are modules.** Loose markdown at
  the root of `course/` is ignored, including `course/index.md`, which is why
  that file appears on the website but never in Canvas.
- **One level of nesting, and one only.** A subfolder inside a module becomes a
  text header. A folder inside _that_ is **dropped**, along with everything in
  it. The drop is announced, not silent: `sync`, `push`, `pull`, `status`,
  `validate`, `search`, `export` and `export-toc` each name the folder once per
  run and say what to do about it.

  ```
  [warn] Skipping 01-intro/02-basics/03-deep/ and everything in it: a module takes one level of subfolders and this is one deeper. Move its files into 01-intro/02-basics/, or make it a subfolder of 01-intro/.
  ```

  A file you had synced before you moved it into such a folder keeps its Canvas
  item. A prune holds the delete back and the report says where the file is now;
  move the file up a level and the next sync picks it up again. It is recognised
  by its content first and by its filename second, so one you renamed and edited
  on the way reads as deleted. So does one you moved into a `node_modules/`
  folder there, which no run looks into.

  The filename is a guess, and the report says when it is all a match went by. A
  file in a skipped folder that is another item's moved file, content unchanged,
  never holds back an item that only shares its name. Any other file there does:
  delete `02-other/01-notes.md` while an unrelated `01-notes.md` sits in a
  skipped folder and the prune leaves the item in Canvas, at every run, until
  you rename or move that file or remove the item in Canvas yourself. When two
  skipped folders hold the name, the one under the item's own subfolder or
  module is taken.

  A folder prefixed with `_` at that depth is internal by design and says
  nothing. The warning is the whole of the change: the folder is still dropped,
  and `validate` does not count it among the warnings it tallies at the end. The
  website drops it too, without a warning of its own: the preview and the built
  site have no page for it, and a link to it from a published page is a broken
  link there.

- **A symbolic link is no item.** A link to a file or a folder kept elsewhere is
  skipped, by a sync and an export as by the commands on items and modules: they
  leave its name and its number alone, and refuse one you point them at. They
  also stop before they give another item the name a link has. A pull and a sync
  write nothing through a link: an item or a file from Canvas that would land at
  the name of one is skipped, with a line that names the link. A
  `_category_.json` that is a link is read and never written, by a pull, by
  `publish` and `unpublish` or by a command that renames or renumbers its
  folder: each says so and leaves the file the link leads to as it is.
  `movetomodule-item` moves no binary into a `_files/` folder that is a link out
  of the course: the binary stays in the module it was in, and the links to it
  are repointed. The website does follow a link. To a page of the course it has
  a page for the link as well, one that only the website has, so `validate`
  warns about a link from another page to it, and a push says the same and
  leaves the link as it is written. On a link to anything else its build stops,
  a page from outside `course/` or a file in it that is no page of the website
  itself (a name that starts with `_` or a dot, a folder nested too deep, no
  markdown), so `validate` reports such a link as an error. Put the file itself
  in the module, or offer it through a [`file_ref`](frontmatter.md#file-item) in
  a `_files/` folder.
- **Numeric prefixes drive order.** A file or folder without a `NN-` prefix gets
  position 0, so it sorts first and ties with every other unprefixed sibling in
  whatever order the filesystem returns. `validate` warns, but push proceeds.
  Three module commands are stricter than push: `move-module`, `rename-module`
  and `delete-module` answer "Module not found" for a module folder without a
  number. `new-item` and `movetomodule-item` take one by its full name, the
  Course Manager lists it, and push syncs it.
- **No module folder is called `shared` or `course-icons`.** The files of
  `course/_files/` go to a folder with the first name on Canvas and the icons of
  the callouts to one with the second, and Canvas keeps one file per folder and
  name. With a number in front, `01-shared`, it is a folder of its own
  ([Shared Files](markdown.md#shared-files)).
- **No name holds a backslash.** macOS and Linux allow one in the name of a file
  or a folder, Windows does not, and a sync reads it as the `/` between two
  folders, so it would look for a page in a folder that is not there. `sync`,
  `push`, `pull` and `status` stop on such a name before they ask Canvas
  anything, wherever under `course/` it is and with `-m` too, and `validate`
  fails on it, a picture in `_files/` included. Rename the file. A zip made on
  Windows and opened elsewhere is the usual cause: `01-week\01-intro.md` as one
  file.
- **A leading underscore or dot hides a path from the scanner, not from sync.**
  `_files/`, `_category_.json` and anything else you prefix with `_` is never
  read as a module item, handy for drafts and easy to trip over; `.DS_Store` and
  its kin are skipped the same way, so Finder cannot plant a phantom file item
  in a module. Neither prefix makes a private corner of the tree: sync and pull
  write the Canvas module name into `_category_.json` and download the binaries
  a Canvas page embeds into `_files/`. Both writes stop at a file git reports as
  holding uncommitted work, which is why a pull sometimes refuses to touch a
  `_category_.json` it would otherwise have relabelled.
- **Canvas item indent is 0 or 1.** Canvas supports five levels; this tool uses
  two.

See [User guide](user-guide.md#course-structure) for the layout the scanner
expects.

## Links Follow Only the Tool's Own Renames

The commands that rename or move an item rewrite the links to it
([Links Follow a Rename](user-guide.md#links-follow-a-rename)). Renames made
elsewhere and a few kinds of link fall outside that:

- **Renames made elsewhere.** A file renamed in the VS Code Explorer, in Finder,
  with `git mv` or by a merge from a colleague is not seen until the next sync,
  and the sync re-keys its row without touching a link. The row of an image or a
  handout in `_files/` is re-keyed as well when its name and its contents are
  the same and no second file has them; otherwise it is uploaded again.
  `npx coursewright check` lists the links it broke.
- **Other HTML.** An `<a href>` and an `<img src>` written as HTML are followed
  like a link and an image in markdown, and so is every other address whose file
  the website takes along: each in a `srcset`, the `poster` of a `<video>`, and
  the `src` of a `<video>`, an `<audio>`, a `<source>` and a `<track>`. An
  address in any other tag or attribute, the `src` of an `<iframe>` or the
  `data` of an `<object>` say, is not.
- **Code.** A link inside a fenced block or an inline code span is an example
  and is left alone on purpose. An indented code block, or a fence inside a
  blockquote, is not recognised as code, so links in it are rewritten like any
  other. A fenced block inside a comment is code where it is closed in the
  comment; one that is left open there ends with the comment, so the links below
  it are read. Where the website ends a comment early, at a list item that
  follows the one it starts in, a block in the rest of it is read as text.
- **Comments.** A link in markdown inside an HTML comment is followed, so a line
  you commented out leads to the right file when you put it back. An address in
  a tag inside a comment, `<!-- <a href="02-setup.md">…</a> -->`, is not. Code
  in a comment that reads as a link, `a[i](j)`, is one to a rename and to
  `validate`, which reports `j` as a file that is not there: write it between
  backticks.
- **A backslash between folders.** It is part of a name in an address, on every
  system, as it is to the website, so `[setup](..\02-setup\01-start.md)` leads
  nowhere and is left as it is. `npx coursewright validate` reports such a link:
  write `/`. A `file_ref` and a `quiz_ref` are paths and no addresses: there a
  sync reads a backslash as the `/`, and so do the website, an export and a
  rename in a `file_ref`. A rename writes a `file_ref` that has backslashes
  alone with backslashes again, and a pull that rewrites the file item writes
  `/`.

Moving an item into another module carries along the binaries only it uses
([Links Follow a Rename](user-guide.md#links-follow-a-rename)), and "only it" is
decided from the same links. A binary another page reaches only through another
tag, an `<iframe>` say, therefore counts as unused: it moves, and that page's
frame is empty. On Canvas a carried binary stays in the old module's folder in
Files, because the sync keeps the Canvas file rather than uploading it again;
pages reach it by id, so nothing breaks, but anyone browsing Files sees it
there.

A pull leaves a link on any host other than the configured Canvas instance as it
is, even when its path matches an item of this course, because on that host the
same numbers name something else
([Link Resolution](architecture.md#link-resolution)). The flip side is a course
reached under a second hostname, such as a vanity domain beside
`*.instructure.com`, or one that moved between instances: an absolute link under
the other hostname is not recognised as this course's and stays absolute.

A pull writes a link to a Canvas file as a link to the file item, when the file
is one. That is how a markdown link to a file item goes up, as the address of
the file, so it is how one comes back. It also catches a link you wrote straight
to a binary: link to `_files/slides.pdf` from a page while a file item in the
same module wraps that binary, and Canvas holds one file for both, so the next
pull that rewrites that page turns your link into one to the item,
`05-slides.md` say. Canvas shows the same address either way; on the website and
in an export the link now leads to the item's page rather than straight to the
PDF. It happens once, and the link then stays as it is. An image is never
rewritten this way, only a link.

## Two Identical Files Can Trade Places with a Deleted One

A curiosity rather than a fault, and worth knowing only because it looks like a
bug when you meet it.

Renames are detected by content. A path the sync state knows that has no file
any more, paired with a new file whose bytes hash identically, is read as that
item having moved, and the row is re-keyed without asking. That is what makes a
rename in Finder, or one arriving with a merge, cost nothing. A file you edited
as well is followed in one case: the folder it is in was renamed and the file
kept its name and its title. Under another title it can be that file or a new
one with the name of a deleted one, and nothing tells the two apart, so `sync`
asks you. A run that cannot ask leaves both alone and lists them under "Possible
renames awaiting an answer": the old item stays on Canvas, under
`--prune-canvas` too, and the new file is not sent until you answer. What says
where the folder went are the files in it that you did not edit, or the title of
a subfolder that stayed in its module. Where nothing does, the folder counts as
deleted and made anew.

The row of a deleted item stays behind on purpose, so that the Canvas object it
names can be reported and pruned. Those two facts meet in one narrow case.
Delete an item, then create another whose file is **byte-identical** to the
deleted one, and the new file is taken for the old one moved. It adopts the
Canvas object, which moves to the new item's module, and the deleted item is
never offered for pruning.

Real content never collides this way, because two pages a person wrote are not
identical to the byte. `npx coursewright new-item` is the exception: it writes a
deterministic stub, so two untouched stubs of the same type and title are the
same file. Delete one you never filled in, create one like it elsewhere, and
this is what you get.

What you end up with is one Canvas page in the module you wanted, carrying the
content you eventually write, under the older page's id and URL. Nothing is lost
and nothing is duplicated; the run says `1 item moved`, and names the module it
came from, where you expected `1 item created`, and the id is not the one you
would have guessed. Writing anything into either file before the next run avoids
it entirely.

The sync state cannot do better here. A row whose file is gone looks the same
whether the file was deleted or moved, and nothing records which happened.

## Push and Pull Are Not a Merge

A run settles an item by choosing a side and writing that copy whole. Nothing
here blends two versions of one page, and nothing can: `.canvas-sync.json` holds
a fingerprint of each side rather than its text, so there is no stored ancestor
to merge against even in principle.

- **Pull overwrites whole files.** It regenerates the markdown from the Canvas
  object rather than merging your changes into it, and push is the mirror image:
  it sends the whole page, assignment or discussion. Whichever side loses an
  item loses its version of that item entirely.
- **What changed is decided by content, not by a timestamp.** Each side is
  compared against the fingerprint the last sync recorded for it, which is what
  separates "changed here" from "changed there" and both from "changed on both
  sides", and is why a fresh `git clone` reads as unchanged. The one timestamp
  still read is the `newest` tiebreak, for an authored item both sides changed;
  an item Canvas keeps no timestamp on falls to your copy with a reason saying
  so. Push and pull never reach any of it, because pinning a direction has
  already answered that question. See
  [The reconcile engine](architecture.md#the-reconcile-engine).
- **Publishing in Canvas can decide a conflict.** Publishing or unpublishing a
  page or an assignment in Canvas moves its `updated_at`, and nothing Canvas
  reports tells that apart from an edit. So when its text was changed on both
  sides, `newest`, the default of `sync`, can let Canvas's copy win because
  somebody published it after your edit, however old the edit in Canvas is. A
  discussion has no such time in Canvas's answers, and a conflict over one goes
  to your copy. `npx coursewright status` names an item changed on both sides
  before anything is written; `--conflict local` or `--conflict ask` leaves the
  choice to you.
- **A change on Canvas that markdown cannot hold is not seen as one.** Canvas's
  editor rewrites the HTML of a page on every save, so a run compares the
  markdown a pull would write rather than the HTML. A page opened and saved
  unchanged is therefore no change, and neither is one where somebody only
  coloured a word or widened a column. The next push of that page overwrites
  such formatting without reporting a conflict. An element that would be lost, a
  merged table cell say, does count. So does the `height` the editor gives a
  `<video>` that has none, once.
- **A file holding uncommitted work is never overwritten and never deleted.** A
  single `git status` covers the whole run, and any file it reports as modified,
  untracked or ignored is left exactly as it is, named in the report with the
  reason it was left. An ignored file is one git has no copy of either, a
  lecture video kept out of git for its size being the ordinary case. Where git
  cannot answer at all, outside a checkout or wherever `git` will not run, every
  file on disk reads as dirty and a pull writes nothing. `pull --force` is the
  one lever that switches the guard off, for overwrites and deletes alike, and
  it asks before it does. Commit before you reach for it: git is the undo this
  tool is built around.
- **A save that lands while a run is busy is not lost.** That `git status` and
  the read of your files both happen before the run spends its time on Canvas,
  so a file you save in the middle is one neither of them saw. Just before a
  pull writes over a file, it hashes the file again, and one that changed since
  the read is left as it is and reported as `changed-since-read`; even `--force`
  does not write over it, because nothing has compared your new version with
  Canvas yet. A push records the bytes it sent rather than the file as it is
  afterwards, so an edit saved during the push still reads as yours to push next
  time. Run the command again to take either one in.
- **With no sync state, pull adopts rather than skips.** Right after a
  [`reset-sync-state`](advanced-commands.md), or on a clone that has never
  synced, no fingerprint is recorded for anything. Pull pairs each local file
  with the Canvas object of the same type and title, writes Canvas's version
  into the file it matched, and ties the two together from then on. That is how
  the tool takes over a course it did not create, and it is also why a first
  pull onto a tree you have already written is a rewrite of it. The git guard
  above is what stands between those two outcomes.
- **The round trip is lossy.** Canvas HTML becomes markdown through a converter.
  Embedded frames, videos and audio players, `<details>` blocks, `<sub>`,
  `<sup>`, `<kbd>`, `<mark>` and `<abbr>` are kept as HTML, and so is a table
  with a list, a heading, a code block or a quotation in a cell, or of one cell
  that is no heading. A PDF or Word export has no use for the block tags of HTML
  and keeps the text: such a table comes out as one paragraph per cell, the
  summary line of a `<details>` block as a paragraph above its content, and a
  `<pre>` block as code. Other elements markdown has no form for, such as a
  definition list, a preformatted block without code in it, or a merged table
  cell, lose their tag and keep their text. `sync` and `pull` name them and ask
  before they write over a file, page by page, and a run without a terminal
  skips the page
  ([Running without a Terminal](user-guide.md#running-without-a-terminal)). A
  page that is new here is written without asking, and the report names what was
  left out of it. How something looks goes without a word: colours, widths, the
  wrappers and classes the Canvas editor adds.
- **A `<picture>` goes to Canvas and does not come back.** A push sends it, and
  no `pull` or `sync` writes one into a file, also when the page on Canvas has
  it from that same file. So a page with a `<picture>` is as you wrote it until
  a colleague changes a word of it on Canvas: then a `pull` or a `sync` asks
  before it writes that version over your file, and without a terminal it skips
  the page and exits non-zero. On yes the file keeps the image in the `<img>`
  and loses the `<picture>` around it with every `<source>`. To keep it, answer
  no, make your colleague's change in the file by hand, and run
  `npx coursewright push`, which writes your file over the page on Canvas.
  Another title or another setting for the page on Canvas, with its text as it
  is here, asks nothing: that comes down and your text stays, `<picture>` and
  all. A table of one cell, a text in a box say, is no such thing either: a pull
  keeps it as the HTML it is.
- **A pull brings no comment back.** Canvas stores a page without its HTML
  comments, so a `<!-- … -->` is in your file and nowhere else. When a colleague
  edits the page on Canvas and a `pull` or a `sync` writes that version over the
  file, every comment the file had is gone from it: a note to yourself, a
  solution, an image TODO. The report names each page, assignment and discussion
  with how many it had, under "Comments not brought back", and a dry run and
  `status` say it beforehand. `git diff` shows each one before you commit, and
  that is where to put it back from. A change on Canvas that leaves the text as
  it is here, another title or other points for an assignment, brings down what
  changed and leaves your text alone, comments and all. A note you want to keep
  for good is safer in `sources/`.
- **A video or a sound uploaded on Canvas stays there.** When a colleague embeds
  one in a page with the Canvas editor, a pull keeps the player with its address
  on Canvas and does not download the file. It plays in Canvas; on the website
  it needs a Canvas login or does not play at all, and a course copied to a new
  year still points at the old one. Put the file in `_files/` and make it a
  [file item](frontmatter.md#file-item) when it has to be part of the course
  here.
- **An alert written as `[!CAUTION]` comes back as `[!ATTENTION]`.** The two
  spellings are one alert type: both are accepted and render identically, but
  the HTML carries only the one kind, and a pull writes it back in this
  project's spelling. See [Custom alerts](markdown.md#custom-alerts).
- **A URL written with `&amp;` comes back written with `&`.** The two spellings
  are one URL to CommonMark and reach Canvas as the same link, but a pull reads
  the address back off the attribute with a real HTML parser and writes the
  decoded spelling; the file settles on it after the first pull and stays there.
  The same goes for an image's alt text and a link's title. What this rules out
  is an address meant to carry the six characters `&amp;` as text, because every
  cycle resolves one level of it: `&amp;amp;` becomes `&amp;` becomes `&`.
- **A file a player or a frame names in HTML is neither uploaded nor
  rewritten.** A `<video src="_files/clip.mp4">` in your markdown reaches Canvas
  exactly as you typed it, pointing at a relative path that does not exist
  there. An `<img src="_files/diagram.png">` and an
  `<a href="_files/handout.pdf">` do go up, like an image and a link in
  markdown, and so does each file in the `srcset` of a `<source>` in a
  `<picture>`. Write a link to what a player or a frame names instead; in a
  course that uses Canvas `npx coursewright validate` warns about the attribute
  each of the other tags names its file with, but not in a comment or in code:
  `src` on `video`, `audio`, `source`, `iframe` and `embed`, and `data` on
  `object`. A path in the `poster` of a `<video>` or on a `<track>` tag is just
  as dead on Canvas and is not warned about. The website does show the picture
  of a `poster` and of a `<source srcset>`, and plays the file of a `<video>`,
  an `<audio>`, a `<source>` and a `<track>`, so `validate` and the build report
  one whose file is not there. A relative path in an `<iframe>` is left as you
  typed it on the website too, and its file is not in the build.
- **Canvas takes some attributes out of the HTML of a page.** The `srcset` of an
  `<img>` goes, whatever address is in it, so students get the image in its
  `src` and never one of the others. `npx coursewright validate` warns about a
  page that has one, in a course that uses Canvas. A push uploads the files in
  it all the same, though nothing on Canvas shows them. Once a pull has written
  the page as Canvas has it, without the `srcset`, a sync lists each as
  "Orphaned on Canvas", also while the file is still in `_files/`. Write
  `<picture><source srcset="_files/large.png 2x"><img src="_files/small.png"></picture>`
  instead: Canvas keeps a `<picture>`, and the `srcset` of a `<source>` in it
  when the address is a full one, which is what a push writes there. A pull
  writes no `<picture>` into a file, so it asks before it writes over such a
  page: see above. The `ping` of a link goes as well. An `<iframe>` with an
  address from the root of the website (`/frame.html`) gets the host of Canvas
  in front of it, so it frames a page of Canvas and not one of the website; the
  same address in a `<video>` or an `<audio>` stays as you typed it.
- **A link to a file through a definition is not followed, and an older image
  through one waits for an edit.** `[handout][h]` with `[h]: _files/handout.pdf`
  further down the page uploads nothing and reaches Canvas as the relative path,
  which leads nowhere there, unless the file is on Canvas already for another
  reason. The website does not follow it either: its build stops on it as on a
  broken link, so `npx coursewright validate` makes it an error. Write the
  address inline (`[handout](_files/handout.pdf)`). A link to a page behind a
  definition (`[h]: 02-setup.md`) works everywhere, and an image
  (`![diagram][d]` with `[d]: _files/diagram.png`) goes to Canvas as an inline
  one does. Up to 2.0.0-beta.1 such an image went there as the path you typed,
  which shows nothing, and a page that was sent so is not sent again by itself:
  change something on the page, or write the image inline, and push. The same
  goes for a page you pushed before the file of such an image was there. A
  definition that leads out of `course/` is an error, used or not, because the
  build refuses it.
- **A file embedded from another course becomes this course's.** Content copied
  over from another Canvas course can keep file URLs that point at the source
  course, links students of this course cannot always open. Pull downloads such
  a binary into `_files/` and warns, but records it nowhere, because the id in
  that URL belongs to a course this one cannot vouch for. The next push of the
  page that embeds it uploads the file into this course and takes ownership,
  rather than leaving the embed pointing across courses.
- **A pull never decides a file is shared.** Push, the preview and the exports
  all resolve a binary under the root `course/_files/`
  ([Shared Files](markdown.md#shared-files)), but a binary a page embeds that
  pull first meets on Canvas is always downloaded into the referencing module's
  own `_files/`, because pull cannot know the file is meant to be shared. One
  that already has a row is preserved: later pulls link every page to it rather
  than downloading a second copy. To share a file pull brought down, move it
  under `course/_files/` and repoint the references yourself.
- **A pull keeps a file item's `file_ref` only when it points into a `_files/`
  folder.** A `file_ref` into any `_files/` folder under `course/` stays as you
  wrote it, and the binary is downloaded onto the path it names: the module's
  own `_files/`, the shared `course/_files/`, or, from a subfolder, the module's
  `_files/` as `../_files/pack.md`. The filename is yours too, so a file renamed
  in Canvas still lands under the name the wrapper gives it. Any other
  `file_ref`, one that leaves `course/` or names a path outside every `_files/`
  folder, is not followed, because the bytes come from Canvas and could land
  over a page. The binary goes into the `_files/` beside the wrapper instead,
  under the Canvas file's name, and the wrapper is rewritten with
  `file_ref: _files/<name>`. For a wrapper in a subfolder that is the
  subfolder's own `_files/`, not the module's. The same goes for a `file_ref`
  that names the binary of another Canvas file, one that another file item is on
  or that a page shows: the bytes of this item's file never land over it, and
  the run says in a warning which file it left alone. A file item first met on
  Canvas has no `file_ref` to keep, so its binary lands there too.
- **A file item first met on Canvas does not write over a binary you changed.**
  When somebody adds a module item in Canvas on a file the course has already,
  the wrapper a pull or a sync writes names the binary that is here. That binary
  is written only where Canvas has other contents than the last sync left. One
  you changed since, while Canvas still has the old contents, stays as it is,
  committed or not; the run says so in a warning, and a push or a sync sends it.
  Where both sides changed, a pull takes the contents of Canvas and a sync
  follows `--conflict`: both name the file they wrote over, and a sync that was
  to ask leaves the item and says how to choose.
- **A file without a wrapper stays one.** A pull puts the bytes Canvas has into
  the file itself, under its own name, and leaves a file that already holds them
  untouched; it writes no wrapper for it. A title somebody gave its item in
  Canvas has no place here, because such a file takes its title from its name:
  the title stays on Canvas, the run names it in a warning, and it holds until
  you rename the file here. Give the file a [wrapper](frontmatter.md#file-item)
  when it needs a title of its own.
- **A pull writes a binary path only for the Canvas file that owns it.** The
  name a pull chooses is the Canvas file's name made lowercase and hyphenated,
  accents taken off (`file-<id>` when it has no letter from a to z and no
  digit), so `Study Guide.pdf` and `study-guide.pdf` want the same path. The
  path belongs to the file that has it already, by a row in `.canvas-sync.json`,
  a file item that names it, or an earlier download in the same run, and the
  other file goes beside it as `study-guide-<id>.pdf`, with the page or wrapper
  pointing there. So is a file of a page that you edited here while somebody
  uploaded another version over it in Canvas and made a file item on that:
  Canvas gives their version a new id, both files are kept, and the report names
  both
  (["Kept here beside another file of that name"](troubleshooting.md#kept-here-beside-another-file-of-that-name-in-the-report)).
  That line is about the file of a file item only. A file that a page shows and
  that lands beside another one is named by the link in the page, and by no line
  of the report or of a preview. A file at that path that nothing in the state
  explains, an image of your own, say, is never written over: when its bytes are
  Canvas's it is reused, and otherwise the Canvas file goes beside it the same
  way. One Canvas file that a page embeds and a file item names keeps one path.
  New contents give a file a new id on Canvas, and the old id answers with it:
  when the state still has the old one, the run asks Canvas for that, and the
  file is not another one as long as its bytes are those here. Every download
  lands in a hidden temporary file in the same folder and is renamed into place
  only once it is whole.
- **Pull does not rename your files.** A Canvas title lands in the file's
  frontmatter as `title:` and a Canvas module name lands in the folder's
  `_category_.json`, while the filename stays as you wrote it, because that path
  is the key of the item's row. The numeric prefix is the one exception, because
  it _is_ the local order: a module reordered in Canvas has the files in that
  folder renumbered to match, and the links to them are updated with them
  ([Links Follow a Rename](user-guide.md#links-follow-a-rename)). So does an
  item inserted in Canvas between two others: it is numbered into its slot, and
  the files after it move up one.
- **A plain pull deletes nothing.** `pull --prune-local` does, and only ever an
  item the sync state already tracked whose Canvas object is gone. A file the
  tool has never seen has no row, so it is never a candidate, and a module
  folder is left alone while it still holds local changes that need a decision
  first.

`npx coursewright status` is the command for "what would this do": it reads both
sides, writes to neither, and names who would win each item. Every writing
command takes `--dry-run` for the same question under one pinned policy.

## Which Fields Reach Canvas

Whether an item is published syncs for every type, both ways; see
[Published or Not](frontmatter.md#published-or-not). Canvas does not unpublish
the course's front page, nor an assignment, a graded discussion or a quiz that
students have submitted to, so there the file has to give way.

A file that a page links to or shows has no publish state of its own, and
unpublishing the page hides the link and not the file. Two things close the
file, for the page as well: a file item for it that says `published: false`, and
a lock you set in the Files area of the course. A `push` or a `sync` takes away
the lock of such a file item once the item is gone and a page students can see
shows the file. A lock you set stays until you publish the file there, or a file
item on it here, and so does the one you set by unpublishing a file item in
Canvas: a `sync` writes `published: false` into that item here, and to take the
item off later opens nothing.
[The Lock of a File](architecture.md#the-lock-of-a-file) has the rules in full.
A lock does not follow a file you rename here: under its new name it is a new
file to Canvas, and open.

The same goes for the file of a file item. When somebody locked it in Canvas, or
unpublished the item there, and you then have `file_ref` name another file or
give the file another name, a `push` opens the new file to students, because the
item says `published: true` here. Run a `sync` before you change `file_ref`: it
writes what was set in Canvas into the item. Or say `published: false` in the
item yourself. A `sync` after the change keeps the item closed and names it.

That file is not opened when somebody locked it in Canvas already, or when
somebody renamed the old one there as well. The item is unpublished on Canvas
then, a `sync` writes that here, and the report names the file. To open it,
publish it in **Files** in the Canvas course.

A lock that somebody sets on a file that is locked already leaves no trace on
Canvas: neither of the two dates of the file moves. So when an unpublished file
item here has the file closed and a colleague locks it as well, no run can see
that the colleague wants it closed. Once that item is off the file, the run
opens it where a page students can see shows it. Your chance to stop it is the
preview: a dry run and `status` list the file beforehand under "Would unlock on
Canvas". Locking it once more in **Files** before the run does not help, for the
same reason. Leave the unpublished item where it is, or lock the file after the
run. A colleague who opens the file and locks it again between two runs is not
seen either. Only the run after one that was stopped before it could open a file
compares the date of that file, and leaves it closed when it moved. One move it
does not count: Canvas moves that date by itself in the seconds after an upload,
so a date that moved within thirty seconds of the upload of the file is taken
for Canvas's own. A colleague who opens the file and locks it again in that half
minute, right after a run that was stopped in it, is not seen, and the next run
opens the file.

Whether a file is locked, a run knows from what Canvas answered earlier in that
run. When somebody opens the file in Canvas in between, the run sends one
request too many to open it and lists it under "Unlocked on Canvas" all the
same. Nothing changes by that request. Asking again first would cost one for
every file a run opens.

A dry run and `status` name a file that the run would leave locked with a file
item on it, with one exception. When an earlier run was cut off right after it
sent a file, and the sync state knows no other file from the same folder of
`course/`, the preview cannot tell which folder on Canvas that file is in, and
says nothing of it. The run finds it locked, leaves it locked and says so under
"Locked on Canvas, and left locked with a file item on it". Asking Canvas for
the folder would cost a request in every preview with a new file.

Of an assignment, push sends `points_possible`, `submission_types`, `due_at`,
`unlock_at` and `lock_at`. Everything else in an assignment's frontmatter is
ignored: group assignments, peer review, allowed attempts, grading type,
assignment groups, and Canvas's per-section date overrides all have to be set in
Canvas.

Pages take only their title and body.

Discussions take their title, their message body, `discussion_type`,
`require_initial_post`, `delayed_post_at` and `lock_at`. **A graded discussion
keeps its grading in Canvas only.** Points, due date, grading type and group set
belong to the assignment Canvas puts behind the topic, which this tool never
touches: they appear nowhere in the markdown, and changing them locally changes
nothing. Push and pull both say so when they meet a graded topic. Set them in
Canvas.

See [Frontmatter reference](frontmatter.md) for the fields each type accepts.

## Not a Collaboration Tool

Collaboration here is git collaboration. Two colleagues can share the
repository, branch and review each other's changes, and the website and the
exports rebuild from whatever is merged; what does not exist is real-time
co-editing, or an in-browser editor for a colleague who will not touch git. On
the Canvas side the assumption is stronger: one person owns the markdown. The
only lock is local: within one project folder, a second command that writes
refuses while another runs, so a push in one terminal and a pull in another
cannot each save a sync state that drops the other's ids (see
[Another Command Is Running](troubleshooting.md#another-command-is-running-in-this-project)).
Nothing locks the Canvas course, and if two of you push to it from your own
clones, the last push wins. That goes for the icons of the callouts too: while
two clones have another `theme`, each push sends its own colours over those of
the other, until both have the same `course.config.yml` and `.canvas-sync.json`.
Sort out who owns which module the way you would sort out who owns which file.

## What to Do Instead

- **Quiz-heavy course?** Build the quizzes in Canvas, by hand or from a QTI
  package, and keep a one-file reference here for each so they hold their place
  in the module. Everything about the questions stays a Canvas job, every year.
- **Course that lives in Canvas already, edited by several people in the web
  editor?** This tool will fight you. It wants to be the source of truth.
- **Just want version control for your handouts?** Use the repository and the
  PDF export, and skip the Canvas sync entirely.
