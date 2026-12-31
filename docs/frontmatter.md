# Frontmatter Reference

Every markdown file in `course/` uses YAML frontmatter to define its Canvas type
and metadata.

The block opens with a line that holds `---` and nothing else. A first line that
names a language, such as `---js` or `---yaml`, is refused by every command and
by the website build, naming the file: the parser Coursewright and Docusaurus
share would run a `---js` block as JavaScript, so no block with a language tag
is read at all.

A block that is not valid YAML, or that holds no `key: value` line at all, is an
error in `npx coursewright validate`, and the sync commands, the website and the
exports stop on it: a page is never read as if it had no frontmatter because its
frontmatter has a mistake in it. A page without a block, or with an empty one,
is fine. See
["the frontmatter is not valid YAML"](troubleshooting.md#the-frontmatter-is-not-valid-yaml).

Four types hold their content here: a page, an assignment and a discussion are
written in the markdown body, and a file item wraps a binary. Three do not: a
quiz and an external tool are references to something that lives in Canvas, and
an external URL is a link. `npx coursewright new-item` creates pages,
assignments, discussions, external URLs, subsections and file items; for a quiz
or an external tool, write the file yourself with the frontmatter below.

## Common Fields

| Field         | Type    | Description                                                                                                                                                                                                                                                |
| ------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `title`       | string  | The page heading on the site, on Canvas and in every export, and the item's display title on Canvas. The body never repeats it. Derived from the filename if omitted, and written into your file the first time a run creates or adopts the Canvas object. |
| `canvas_type` | string  | One of `page`, `assignment`, `discussion`, `quiz`, `external_url`, `external_tool`, `file`. Defaults to `page`.                                                                                                                                            |
| `export`      | boolean | Set `true` to include this item in `npx coursewright export --flagged`. See [Exporting](exporting.md).                                                                                                                                                     |
| `published`   | boolean | Whether students see the item on Canvas, for every type. Synced both ways: change the line and push, or publish in Canvas and pull. An unpublished item is also kept off the website and out of every export. See [Published or Not](#published-or-not).   |

That `title:` line is spliced in as text; nothing else in the file is touched,
and a file that already declares a title is left alone. `push` writes it too,
the one thing `push` puts in your working tree: without it the Canvas item's
name would keep tracking the filename, and renumbering a module would quietly
rename items in Canvas. See
[One Engine, Four Commands](user-guide.md#one-engine-four-commands).

One file cannot take it: one whose opening `---` has no closing fence. There is
no frontmatter block to add a line to, so the run warns and moves on.

```text
  [sync] Left the frontmatter of 01-intro/02-variables.md alone: its opening "---" has no closing fence this could read, so there is nowhere to add a title. Add one by hand, or the Canvas item keeps taking its name from the filename.
```

No field here says which Canvas object a file became. That link lives in
`.canvas-sync.json`, keyed by the file's path under `course/`. A `canvas_id` key
in frontmatter is not part of the format: the tool ignores it, and pull strips
it.

Only the fields listed on this page reach Canvas; push ignores the rest
silently, and [Limitations](limitations.md#which-fields-reach-canvas) says what
that leaves out. Pull takes those same fields from Canvas, including clearing
one that Canvas no longer has, and carries over every other key you added:
`export`, `lesson`, anything of your own. `quiz_ref` is one of those: Canvas has
never heard of the QTI package, so a pull leaves the path exactly as you wrote
it.

### Published or Not

`published: true` or `published: false` says whether an item is published on
Canvas. It works for every type, a link, a quiz and an external tool included,
and in both directions: `sync` and `push` publish or unpublish the item when you
change the line, and `sync` and `pull` change the line, and nothing else in the
file, when somebody publishes or unpublishes it in Canvas. It is never a
conflict with an edit to the text. A pull writes the line into every new file.

Three things have no frontmatter to put it in, and keep it in the
`_category_.json` of a folder:

```json
{
  "label": "Practice",
  "position": 4,
  "customProps": {
    "published": true,
    "unpublished_files": ["03-solutions.zip"]
  }
}
```

- **A module** has `published` in the `_category_.json` of its folder, under
  `customProps`. It is the state of the module alone: publishing it publishes
  nothing in it, and unpublishing it hides all of it from students while each
  item keeps its own state. The publish button of a module in Canvas can take
  the items along, and the next `sync` or `pull` then writes the state each item
  has into its file.
- **A subsection**, which is a text header on Canvas, has the same key in its
  own `_category_.json`. Its items stay visible when it is unpublished.
- **A file you dropped into a folder without a wrapper** is published, as Canvas
  does with every upload, unless `unpublished_files` in the `_category_.json` of
  that folder names it. The commands that rename, move and delete items keep the
  list right. When you rename such a file in the file manager, change its name
  in the list as well. Until you do, the run warns, and pushes the file as an
  unpublished one.

An image or a file that a page embeds has no key of its own. When a file item
wraps the same file, the two are one file on Canvas, and `published: false` on
the item closes it for the page as well, while the website gives the file to
every visitor of the page. `npx coursewright validate` warns about each such
page. Publish the item, or have the page link to the item rather than to the
file: the website then leaves the link out and keeps the words, and on Canvas
the link stays and leads to a file students cannot open. An unpublished file
without a wrapper is such an item itself: a link to it is a link to the item,
and a page that shows it as an image loses the image, on the website and in an
export as on Canvas, and keeps the alt text. `validate` warns about that page
too. A file in an unpublished module is left out in the same way, but Canvas
still shows its image on a page outside the module. The `push` or `sync` that
removes the last file item on a file, an unpublished one, opens the file again
when a page students can see shows it, and says so. A file you locked in the
Files area of the course stays locked. Only a file item you publish on it opens
it, because publishing the item and unlocking the file are one thing on Canvas.
An item that was published already and gets another `file_ref` does not.
[The Lock of a File](architecture.md#the-lock-of-a-file) has all the rules.
Unpublishing the page that shows a file hides the link and leaves the file open.

Two file items for the same file are one file on Canvas too, open or closed for
both. When one says `published: true` and the other does not, unpublished wins:
students can open the file from neither, a `sync` or a `pull` writes
`published: false` into the other one, and the report names the pair. To open
the file, publish both. To open it in one place only, give that item a copy of
the file under another name. `npx coursewright validate` warns about such a
pair. A run with `-m` that leaves one of the items out keeps the file closed and
changes none of them.

Without the key an item or a module is unpublished. A new one goes to Canvas
hidden, and taking the line out of a file that said `published: true`
unpublishes it with the next `sync` or `push`. `npx coursewright new-item` and
`new-module` write `published: true`, and so do the Course Manager and the
skills. A file or a folder you make by hand needs the line. In a course that
uses Canvas, `npx coursewright validate` names each one without it,
`npx coursewright status` lists everything that is unpublished, and a push says
how many it sent up hidden for want of the key. A course that does not use
Canvas needs no key: every page is on the website and in the exports unless it
says `published: false`, or its module does.

The Course Manager marks what is unpublished, and sets the key for you with
**Publish** and **Unpublish** in a row's right-click menu. In a terminal
[`npx coursewright publish` and `unpublish`](cli-reference.md#publish-and-unpublish)
do the same, for one item, a folder with everything in it, or the whole course.

The website and the exports leave out what is unpublished, and everything in an
unpublished module; see
[What the Site Publishes](hosting.md#what-the-site-publishes).

Canvas does not unpublish the course's front page, nor an assignment, a graded
discussion or a quiz that students have submitted to. The run says so under
**Skipped**, leaves it published and leaves your file as it is; see
[Troubleshooting](troubleshooting.md#cannot-unpublish-under-skipped).

## Page

```yaml
---
title: Getting Started
canvas_type: page
published: true
---
```

Pages are the default type. The `canvas_type` field can be omitted.

| Field      | Type    | Default       | Description                                                                                                                                                                                                       |
| ---------- | ------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `download` | boolean | `false`       | Force inline `.html` links on this page to download in the local preview instead of opening in a new tab. Only affects Docusaurus; Canvas links are unchanged. See [Markdown](markdown.md#linking-to-html-files). |
| `lesson`   | number  | module prefix | Glossary pages only: the lesson number the generated glossary renders up to (`npx coursewright build-glossary`). Without it, the module's numeric prefix is used.                                                 |

## Assignment

```yaml
---
title: Lab 1
canvas_type: assignment
points_possible: 100
submission_types:
  - online_upload
due_at: 2026-03-20T23:59:00Z
published: true
---
```

| Field              | Type     | Default | Description                                                                                                                           |
| ------------------ | -------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `points_possible`  | number   | –       | Maximum score for the assignment.                                                                                                     |
| `submission_types` | string[] | –       | How students submit. Options: `online_upload`, `online_text_entry`, `online_url`, `media_recording`, `none`. Multiple values allowed. |
| `due_at`           | string   | –       | Due date in ISO 8601 format (e.g. `2026-03-20T23:59:00Z`).                                                                            |
| `lock_at`          | string   | –       | Date after which submissions are no longer accepted. ISO 8601.                                                                        |
| `unlock_at`        | string   | –       | Date when the assignment becomes available. ISO 8601.                                                                                 |

## Discussion

```yaml
---
title: Week 3 Reading Discussion
canvas_type: discussion
discussion_type: threaded
require_initial_post: true
published: true
---

Post your answer to the two questions below before Friday.
```

The markdown body is the discussion's opening message, exactly as a page's body
is the page. Push creates and updates the topic; pull brings the message back
into markdown. Replies stay in Canvas and never appear here.

| Field                  | Type    | Default | Description                                                                                       |
| ---------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------- |
| `discussion_type`      | string  | –       | `threaded` (replies to replies), `not_threaded`, or `side_comment`. Canvas decides when left out. |
| `require_initial_post` | boolean | –       | Students must post before they can read other replies.                                            |
| `delayed_post_at`      | string  | –       | When the topic becomes visible. ISO 8601.                                                         |
| `lock_at`              | string  | –       | When the topic closes for new posts. ISO 8601.                                                    |

> [!WARNING]
>
> A **graded** discussion keeps its grading in Canvas. Points, due date, grading
> type and group set belong to the assignment Canvas puts behind the topic, and
> nothing here reads or writes it: those keys have no effect in this file. Push
> and pull both warn when the topic they touched is graded. A prune deletes a
> discussion whose local file you deleted, replies and grades included; the
> listing flags a topic that holds replies or grades before you confirm. See
> [What the warnings tell you](limitations.md#what-the-warnings-tell-you).

## Clearing a Date

The five date fields above (`due_at`, `lock_at` and `unlock_at` on an
assignment, `delayed_post_at` and `lock_at` on a discussion) are the only fields
where deleting the value and never having written one mean different things.

Empty the key and the date is cleared on Canvas:

```yaml
due_at:
```

Leave the key out altogether and Canvas keeps whatever date it has. That is the
safe reading for a course whose frontmatter has never mentioned a date, and it
has to be the reading, because nothing else can hold the distinction: a sync row
stores a hash of the whole file rather than the values in it, so the engine can
see that a file changed but never that the change was a date going away. The
frontmatter is the only place the difference can be written down.

All three spellings of empty clear the date, because a YAML author does not
think of them as three things:

```yaml
due_at:
due_at: null
due_at: ''
```

The emptied key does not survive a pull, and does not need to. Canvas answers
with no date, so nothing is written back, and what is left is a file with no
`due_at` and an assignment with no due date. The two sides agree, which is what
the emptied key was asking for.

## Quiz

```yaml
---
title: "Test 1: Loops and Conditions"
canvas_type: quiz
quiz_ref: evaluations/2526/test-1/test-1.zip
published: true
---
```

A quiz file is a reference. It says which quiz belongs at this position in the
module; it holds no questions and never will. Push places the module item and
leaves the quiz object alone: no create, no update, no delete. The quiz holds
questions and submissions that nothing here could rebuild.

| Field      | Type   | Description                                                                                                                                                                                                                  |
| ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `quiz_ref` | string | Path to the QTI `.zip` the quiz was built from, **resolved from the repository root** (the package lives outside `course/`). Write `/` between folders, on Windows too: `validate` reads a backslash as one, with a warning. |

Two things about this file are load-bearing:

- **The title is the matching key, and only until the sync state holds an id.**
  A quiz item with no row is matched to a quiz by exact title and the id it
  finds is recorded in `.canvas-sync.json`; every later push goes straight to
  the id, so a rename in Canvas breaks nothing once the row exists, and breaks
  the match before it. No match and an ambiguous match are refusals, not
  guesses. [Limitations](limitations.md#quiz-questions-never-sync) has the full
  resolution order and both failure cases.
- **`quiz_ref` is the rollover insurance, not a push requirement.** An item the
  sync state already ties to a quiz is placed whatever `quiz_ref` says. The path
  matters when the quiz is not in the course yet: it names the package to import
  by hand, and the refusal quotes the import procedure with that filename in it.
  `npx coursewright validate` warns about a quiz with no `quiz_ref` (a quiz
  pulled from Canvas has none, which is valid but not rebuildable) and errors on
  a `quiz_ref` pointing at a file that is not there.

The [`/quiz-build`](ai-assistants.md) skill produces the `.zip` under
`evaluations/`. Canvas has no API for a QTI import, so that step stays manual:
**Settings > Import Course Content > QTI .zip file**.

## External URL

```yaml
---
title: Canvas Documentation
canvas_type: external_url
external_url: https://canvas.instructure.com/doc/api/
new_tab: true
---
```

| Field          | Type    | Default | Description                                                                                                                                                                                                                                                                                               |
| -------------- | ------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `external_url` | string  | –       | **Required.** The web address to link to: it starts with `http://` or `https://` and holds no space (write one as `%20`) or backslash. Any other scheme (`javascript:`, `file:`, `mailto:`) is an error in `validate`, is never sent by push and shows as text, not a link, on the site and in an export. |
| `new_tab`      | boolean | `true`  | Open the link in a new browser tab. Set `false` to open it inside the Canvas frame.                                                                                                                                                                                                                       |

External URL items appear in the Canvas module as clickable links. They have no
markdown body.

## External Tool (LTI)

```yaml
---
title: Coding Exercises
canvas_type: external_tool
external_url: https://tool.example.com/lti/launch?course=pf
new_tab: false
---
```

An LTI item launches a tool installed in Canvas: a coding platform, a video
service, a plagiarism checker. Like an external URL it is nothing but a module
item, with no markdown body.

| Field          | Type    | Default        | Description                                                                                                                                                 |
| -------------- | ------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `external_url` | string  | –              | **Required.** The tool's launch URL, an `http://` or `https://` address like an external URL's. This, not a tool id, is what Canvas resolves the tool from. |
| `new_tab`      | boolean | Canvas decides | Launch in a new browser tab. Left out, the field is not sent and Canvas's own default applies (the tool opens inside the Canvas frame).                     |

Before it creates the item, push asks Canvas whether any installed tool claims
that launch URL, because the failure is otherwise invisible: Canvas accepts the
item, returns no error, and the student gets "Couldn't find valid settings for
this link" on the first click. When nothing matches, push warns, names the tools
that _are_ installed, and creates the item anyway.

> [!IMPORTANT]
>
> A **course-level** LTI 1.1 install cannot be recreated from this repository:
> Canvas never returns a tool's `shared_secret` from the API. An
> **account-level** install is inherited by every course you will be given, so
> the launch URL keeps working after a rollover. See
> [Limitations](limitations.md#an-lti-install-cannot-be-rebuilt-from-this-repository).

## File Item

A file item puts a downloadable file (PDF, DOCX, ZIP, ...) in a Canvas module.
The recommended form is a small markdown wrapper, with the binary itself in the
module's `_files/` folder:

```yaml
---
title: Course Syllabus
canvas_type: file
file_ref: _files/syllabus.pdf
---
```

| Field      | Type   | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `file_ref` | string | **Required.** Path to the binary, relative to the wrapper file, usually inside the module's `_files/` folder. A path into the shared folder (`../_files/…` from a module folder) renders and pushes too. A pull keeps any path into a `_files/` folder under `course/` and downloads the binary onto it, but repoints one outside every `_files/` folder, or one that names the binary of another Canvas file, at a copy in the `_files/` beside the wrapper. See [Limitations](limitations.md#push-and-pull-are-not-a-merge). Write `/` between folders, on Windows too: `validate`, the website and a sync read `_files\syllabus.pdf` as the same path on every system, with a warning from `validate`, and a pull that rewrites the wrapper writes `/`. |

On Canvas the item links straight to the uploaded file; in the local preview the
wrapper renders as a download card, with the media itself embedded above the
card when the file is an image, video or audio file. A PDF or DOCX export embeds
an image file item the same way, above its attachment line. Because the wrapper
is a normal markdown file, it supports `title`, ordering via the filename
prefix, and the `export` flag like any other item. A markdown file works as the
binary too, a study pack written by `npx coursewright export -f md` for
instance: it is served as a download rather than as a page of the site. See
[Exporting](exporting.md#markdown).

Non-markdown files dropped directly into a module folder also work: the scanner
detects them as file items automatically, with the filename as title. They carry
no frontmatter, so they cannot use the `export` flag; to include one in an
export, list it by path or add it to a TOC file. See [Exporting](exporting.md).
The one exception is an `.mdx` file, which is
[a page of the website](customisation.md#markdown-or-mdx) and no item: its
`title` and `published: false` count there, and the Canvas fields do nothing.

## Adopting an Item You Made by Hand in Canvas

Push adopts a Canvas object whose type and title match a local file in the same
module, so an item you made by hand is usually claimed without you doing
anything. Two cases defeat that match: the titles differ, or the module holds
more than one candidate of that type and title and nothing says which claims
which. Push names the ambiguous ones and adopts neither.

Adopt it yourself by writing the link the match would have written. Identity
lives in `.canvas-sync.json`, keyed by the file's path under `course/`, so one
row in that file is the whole of what adoption does. Give the local file the
`canvas_type` that matches what Canvas calls the object, then:

1. **Take the id out of the Canvas URL of the item.**
   `/courses/123/assignments/456` gives `456`, and
   `/courses/123/discussion_topics/789` gives `789`. An external URL and an LTI
   link are nothing but a module item, so what those two need is the module
   item's own id, from `/courses/123/modules/items/456`.
2. **Find the module in `.canvas-sync.json`.** Modules are keyed by their local
   folder name.
3. **Add a row under that module's `items`,** keyed by the file's path from
   `course/`, with forward slashes on every platform. Two fields are enough:

   ```json
   "03-functions": {
     "canvas_module_id": 67890,
     "items": {
       "03-functions/04-lab-brief.md": {
         "canvas_type": "assignment",
         "canvas_id": 456
       }
     }
   }
   ```

4. **Push.** The row names the object without claiming anything about its state,
   so push reads the file as changed and Canvas as unchanged, writes the file up
   over the Canvas object, and fills in the rest of the row itself: the module
   item id, the fingerprints, the slot in `item_order`.

| What Canvas shows | `canvas_type`   | `canvas_id` holds                                |
| ----------------- | --------------- | ------------------------------------------------ |
| Page              | `page`          | the numeric page id; add `page_url` for the slug |
| Assignment        | `assignment`    | the assignment id                                |
| Discussion        | `discussion`    | the topic id                                     |
| Quiz              | `quiz`          | the quiz id                                      |
| File              | `file`          | the Canvas file id                               |
| External URL      | `external_url`  | the module item id, not a content id             |
| External tool     | `external_tool` | the module item id, not a content id             |

> [!IMPORTANT]
>
> Push reads a course through its modules, and a row with no module item id,
> like the one above, says nothing about where the object is placed. For a page,
> an assignment, a discussion or a file, push looks for it across every module:
> one placement is taken as the row's, and moved into this module if it sits in
> another; two or more are listed under "Needs a decision" and nothing is done
> until you add the right `module_item_id` to the row. An object no module holds
> (a discussion a Course Copy left behind, say) is placed: push writes the file
> over it and adds it to this module, and creates it afresh if Canvas no longer
> has it. That is also how push finishes an item it created once and could not
> place. A quiz needs no row at all: push searches the whole course's quiz list
> by title and places the one it finds.

Adopting a page, an assignment or a discussion means the local file becomes the
source of truth for its body: the next push overwrites what Canvas holds with
what the file says. Either copy the Canvas text into the file first, or run
`npx coursewright pull` and let it write the file for you. For a quiz, an
external URL or an external tool nothing is overwritten, because the file is
only a reference.
