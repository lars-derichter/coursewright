# Ideas List

Possible future skills and features. These are ideas, not plans: nothing here is
scheduled, and none of it is a commitment from the maintainer. If one of them
would help you, there are two good routes:

- Build it and open a pull request; see [Contributing](contributing.md).
- Ask your AI assistant to build the skill for your own course. See
  [Writing your own skills](writing-skills.md). Most of the skill ideas below
  are within reach of a single AI-assisted session.

## Skill Ideas

All would follow the established pattern: read `context/course-context.md` and
`context/writing-style.md` first, design-then-write phases, no auto-commits, and
an `<object>-<verb>` name so the skill sorts with its relatives (see
[Writing your own skills](writing-skills.md)). The names below are provisional;
they firm up when someone builds one.

### Course Quality

- **`/accessibility-pass`**: alt-texts present and meaningful, heading
  hierarchy, contrast in embedded images, link texts that work for
  screenreaders. Canvas's own checker is weak; doing it at the markdown source
  is more durable.

### Teaching Cycle

- **`/semester-plan`**: map lessons onto the academic calendar (holidays, exam
  weeks), propose which lesson lands on which date, generate a schedule page.
  Re-run when a lesson is cancelled.
- **`/announcement-draft`**: draft the weekly "what changed / what's coming"
  student announcement from the git log and the calendar; push as a Canvas
  announcement (needs a small `lib/canvas/announcements.js`, the API is simple).

### Content Intake

- **`/slides-import`**: convert an existing slide deck or PDF (most courses
  start from a pile of these) into a draft module: one page per topic, images
  extracted, speaker notes as prose. Big adoption lever; hard to do well.
- **`/module-import`**: restructure a legacy course-page dump, for example
  content scraped from another LMS, into Coursewright conventions: numbering,
  frontmatter, link rewriting.

### Meta

- **`/academic-year-rollover`**: interactive wrapper around the
  [new academic year](new-academic-year.md) guide: archive the previous year's
  `evaluations/` folder, reset sync state, update dates in homework frontmatter,
  re-run `/course-context-init`.

## Feature Ideas

### Content Templates

Extend `npx coursewright new-item` with template options: lab assignment,
reading assignment, lecture notes, quiz instructions, and so on. Templates would
provide pre-filled frontmatter and boilerplate markdown tailored to common
course item patterns.

### Handouts Published on the Website

The website and the export are built from the same tree and never meet: a
student gets the handout only when you send it. The deploy workflow could run
`npx coursewright export` per module and place the PDFs in the built site, so
every module page links its own printable version and both stay current on every
push. The costs are real: pandoc and Typst installed in the workflow (the
`export` job in `test.yml` already does that, as pinned release binaries), a
slower deploy, and fonts. A CI runner has none of the machine-licensed typefaces
the exporter finds locally, so a style leaning on Office fonts falls back to
what it bundles (`thomas-more` to Nunito), and the published handout may not
match the one exported at home.

### EPUB Export

pandoc already writes EPUB, and the export pipeline is pandoc with a per-format
mapping in `filter.lua`: Typst calls for PDF, custom styles for DOCX. EPUB would
be a third branch: a stylesheet in place of a template, the theme's colours
injected as CSS custom properties the way Typst gets them as variables, and a
decision per div kind, where alerts and link cards map well and a page break
means nothing in reflowable text. The use case is course texts on phones and
e-readers, which neither PDF nor DOCX serves.

### One Export per Module in One Run

`npx coursewright export` produces one document per run: an item, a module, the
whole course, or a curated selection, always combined. A `--split` flag would
loop the modules and write one file each, named the way a module export already
is. Mostly plumbing: the per-module path exists, and what is new is the loop,
the output naming, and one report over all of it. Pairs naturally with
publishing handouts on the website.

### A Frozen Site per Academic Year

The website shows the current state of the default branch, which is right during
the year and wrong the day you start rewriting for the next one: returning
students' links suddenly point at material they never had. A rollover step could
deploy the year's final build to a subpath (`/2526/`) and keep the root for the
current year. Docusaurus's own versioning is the heavy answer, a full copy of
the docs per version inside the repo; the light one is archiving built sites,
which costs the deploy workflow fetching each archived build and laying it under
the fresh one on every publish, plus the `baseUrl` juggling per subpath.

### Built-In Site Search

Docusaurus ships search only as Algolia, an external service with an application
process. `npx coursewright search` covers the author; students on the website
have nothing. A local-search plugin (the `docusaurus-search-local` family)
indexes at build time and runs entirely in the browser, which is exactly what a
GitHub Pages site can host. The open questions are index size on a large course
and result quality per course language, which depends on the plugin's stemmer
support; the lunr family does carry a Dutch one.

### Relinking Existing Canvas Objects

An `npx coursewright relink` command would pair local files with the Canvas
objects that already exist and record the links, rewriting no file bodies at
all. `push` and `pull` already do most of that on their own: an item with no row
in `.canvas-sync.json` is paired with the Canvas object of the same type and
title in the same module, for every type, and the pair goes into the sync state
(`planAdoptions` in `lib/sync/plan.js`). A command would close three gaps.
Adoption matches within one module, so an object sitting in no module at all is
invisible to it. It matches on an exact title, so a page renamed on one side
only is created a second time rather than claimed. And it refuses an ambiguous
pair rather than asking, which leaves a hand-edited row in `.canvas-sync.json`
as the only way through (see
[Frontmatter](frontmatter.md#adopting-an-item-you-made-by-hand-in-canvas)).
Adoption also happens inside a run that is already writing; a command would let
you see the pairs and settle them before anything is sent.

The rollover in [New academic year](new-academic-year.md) wipes the new Canvas
course and rebuilds it from local markdown, which carries pages, assignments,
discussions and files but not a quiz's questions and not an LTI installation.
Canvas's own Course Copy carries both, and it is the only way to carry a
course-level LTI 1.1 installation across at all, because the Canvas API never
returns `shared_secret`. Adoption saves Course Copy followed by `push` from
duplicating everything, since it claims what it can pair, but the discussions
the copy leaves behind are exactly what adoption cannot reach: `reset-canvas`
spares them and no module item points at them. Course Copy followed by `pull`
still overwrites the local markdown. `relink` is the missing third option that
would make Course Copy a first-class rollover path.

### More Item Types for `new-item`

`VALID_TYPES` in `cli/new-item.js` lists the six things the command can
scaffold: `page`, `assignment`, `discussion`, `url`, `subsection` and `file`.
That list is the single place deciding what `new-item` creates, and it is two
types behind what push and pull handle: a `quiz` reference and an
`external_tool` have to be written by hand today. Both are references to a
Canvas object rather than content, so scaffolding one means asking for the thing
it points at, `quiz_ref` or a launch URL, and neither is much use until the
object exists in Canvas. One inconsistency belongs in the same change:
`new-item -t file` copies a raw binary into the module folder rather than
generating the markdown wrapper with `file_ref` that pull writes, so the wrapper
form is currently pull-only or hand-written.

### Automated QTI Import

Canvas accepts a QTI zip through `POST /api/v1/courses/:id/content_migrations`
with `migration_type=qti_converter`, and `settings[insert_into_module_id]` and
`settings[insert_into_module_position]` place the result directly in a module.
`settings[overwrite_quizzes]` addresses the duplicate-on-reimport problem that
the [`/quiz-build`](ai-assistants.md) skill warns about. The cost is real: it
needs a `progress_url` polling loop, and nothing in `lib/canvas/` polls anything
today (`sleep()` in `lib/canvas/client.js` is not even exported), plus the
`pre_attachment` upload handshake, and the migration does not hand back the new
quiz id.

### One Link Inventory for Every Check and Output

Four places read the links in a page, each with its own parser: `check-links`,
`validate`, the export preprocessor and the push's link resolver. They agree on
the common forms, and the bugs where they did not (a fragment `validate`
skipped, a `%20` never decoded, an angle-bracketed destination cut at its space,
a malformed escape that crashed `check-links`) are fixed, but each fix had to be
made in more than one place, and the next form one of them misreads will need
the same. One parse per page, shared by all four, would give every consumer the
same list of links with their source positions, normalised the same way, and
make the forms an output cannot carry an explicit decision rather than an
accident. The same inventory could then check a fragment against the heading ids
the site generates, which nothing in the CLI does today: `validate` checks that
`page.md#section` names a file, not that the file has that section.

The cost is a refactor across four consumers that work, with a test corpus of
link forms to keep them honest, and the payoff is mostly the next bug rather
than a current one. Anchors are partly covered already: the Docusaurus build
checks every link on the site and reports a broken anchor as a warning, so the
gap is the Canvas and export outputs, and an author who never builds the site.

### Bounded Parallel Page Reads from Canvas

Every sync, push, pull and status reads the Canvas side one request at a time.
The `updated_at` pre-filter in `lib/sync/gather.js` keeps that cheap on a normal
run, since a page whose timestamp has not moved is not fetched, but the first
run against a course, a run after a reset, and one after many edits on the
Canvas side fetch every page in turn, and the plan appears only once the last
one is in. A run scoped to one module still reads every module. Fetching pages a
few at a time would cut that wait roughly by the concurrency.

The costs are in the edges. Canvas rate-limits per token with a cost that rises
under concurrency, so the bound has to stay small and the existing back-off in
`lib/canvas/client.js` has to see the requests together rather than one by one.
A page that fails now walls off its module for the run; that has to keep
working, and the report has to stay in a stable order however the reads finish.
Reading only the selected modules in full is the bigger saving for a scoped run
and the larger change: move detection across modules still needs the course-wide
placement, so the rest would need a light inventory rather than nothing.

### Bundling dotenv into the Extension

The extension parses `.env` itself, in `helpers.js`, while every CLI command
reads that same file through `dotenv`. Shipping a copy of dotenv inside the
`.vsix` would delete the second reader: `readEnvConfig` collapses to a wrapper
around `dotenv.parse`, and the corpus that currently proves the two agree stops
being necessary, because there would only be one of them. The runtime is about
16KB with targeted `.vscodeignore` negations, against a 50KB package.

It was considered and declined, on two counts. A missing dependency at
activation is not a degraded feature, it is the whole sidebar failing to load.
And `node --test` cannot see that coming: it resolves `dotenv` against the
repository's own `node_modules`, so a packaging mistake passes the full suite,
both CI platforms and lint, then throws once installed. The
[extension-host smoke test](tests.md#the-extension-host-smoke-test) has since
closed that hole: `npm run test:vscode` installs the packaged `.vsix` outside
the repository, so a dependency missing from the package fails visibly. That
answers the second objection and leaves size as the remaining cost.

What would still tip the decision: a `.env` shape the hand-rolled reader
deliberately omits (its docstring lists them) turning up in a real course, since
extending the reader then costs more than the dependency does.

Copying dotenv's `parse` into `helpers.js` instead, with attribution, is a third
option and a worse one: exact parity with no packaging step, but a fork with no
update path, so the maintenance moves rather than goes away.

### An `npm create` Initialiser

A package called `create-coursewright` would let `npm create coursewright` start
a course in one command: copy the starter into a new folder, install it and run
`npx coursewright setup`. It is not in 2.0, because "Use this template" on the
starter repository already makes a course in one step, together with the GitHub
repository its workflows and Pages need, and a second route to the same files is
a second thing to keep in step with every release.

### Canvas as a Package of Its Own

Canvas could ship as a separate npm package, a plugin the engine loads, so a
course that never syncs would not install it. It was considered for 2.0 and
deferred. The package already has the seam a split would cut along:
`cli/canvas/` registers like a custom command, and a lint rule keeps the core
from requiring `lib/canvas/`, `lib/sync/` or `cli/canvas/`
([The Canvas Seam](architecture.md#the-canvas-seam)). What a split would add
today is a second version to keep in step with the engine's, for every course
and the extension, and no lighter install: the sync code has no dependencies of
its own, and the project format (`.canvas-sync.json`, `canvas_type`, the `sync`,
`push`, `pull` and `status` commands) is Canvas's content model.

What would tip it: a second sync target, another LMS that a course would use
instead of Canvas. Then the two targets are alternatives, each with code the
other's courses do not need, and the seam becomes the interface between the
engine and either of them.

## Course Manager Ideas

### A Welcome View That Knows Why the Tree Is Empty

Course Manager's welcome view tells two situations apart: no folder open, and no
modules found. The second covers three cases that want different next steps. The
folder may be unrelated, or a course opened one level too deep; it may be a
Coursewright checkout whose `npm install` has not run; or it may be a course
that is set up and simply has no modules yet. Each now leads with the setup
wizard, which is right for none of the three once the course exists. A welcome
view that checked a few markers locally (`cli/index.js` and `course/` in the
folder or its parent, `node_modules/` present, `course.config.yml` set up) could
offer Open Folder, the install step, or Add First Module, and leave Canvas setup
for when the author first reaches for Canvas.

The cost is detection logic and welcome text to keep current, for a view most
authors see once. It has to stay offline and fast, since it runs every time the
sidebar opens, and it should name the folder it looked at, so an unusual
checkout can be diagnosed from the message.

### Review Canvas Changes as the Module Row's First Action

The quickest action on a module row is Push. Status sits in the context menu,
and the palette's dry runs cover the whole course, so an author who wants to see
what one module would change before sending it has to assemble scope and
direction from different places. A Review Canvas Changes action as the row's
first button would preselect the module, show which Canvas course it targets,
and ask for a direction in plain terms (send to Canvas, bring from Canvas, or
both ways), then show that policy's preview, with the run one click further on.

It is buildable now. `status` and every `--dry-run` are read-only, which they
were not when the idea came up, and all four commands share one planner, so a
review is a preview of the policy the author picks rather than a second engine.
The costs: a preview takes as long as a Canvas read, and the plan can go stale
while the author reads it, so the run that follows has to plan again rather than
replay. Direct Push and Pull stay in the context menu and the palette for
authors who know what they want.

### A Last Result You Can Find Again

Canvas, validation and export commands run in a terminal; the local management
commands report through the output channel, a status-bar message and a
notification when something goes wrong. Neither leaves anything to come back to:
an author who missed where an export was written, or wants to know whether the
last sync finished or stopped part-way, has to find the scrollback. A last
result per workspace (what ran, on what scope, whether it succeeded, and one
next action such as Open Export or Show Problems) would answer that.

It needs results the extension can read rather than scrape. The `CW_RESULT` line
that `new-item`, `rename-item`, `move-item` and `movetomodule-item` print when
the extension sets `CW_RESULT=1` for them is the start of that protocol; export
and `validate` would be next, since neither prompts. Commands that ask questions
mid-run, the sync family above all, still need their terminal, so the result
there would come after the terminal rather than instead of it. A notification
after every success would be noise; the result should be quiet unless something
needs a decision.

### Search Results That Open at the Match

Course Manager's search asks for a phrase and prints file, line and context in a
terminal. That reads well as a report, but every match the author wants to edit
is another trip to the file. A Quick Pick with one entry per match (the page
title, its module, a short excerpt) that opens the file at the matching line on
Enter would close that gap, with the terminal report kept for a long result
list.

VS Code's own search covers much of this already, and does it well: it opens at
the match and edits in place. What it lacks is the course's scope and the page
titles, which is a smaller gap than it looks. The cost is a structured output
mode for `npx coursewright search`, a cap on the entries shown with a note when
it bites, and resisting the pull to rebuild search options VS Code already has.

### Pickers That Offer Only What the Command Accepts

The palette's item pick now lists items by title, with the file name beside it,
as the tree does. It still offers every item to every command. The context menu
is more careful: Merge appears only on pages and assignments, Export Item on no
subsection. A per-command eligibility filter in the pick would bring the palette
into line, so an author never chooses something the command then refuses.

The cost is a filter per command, and keeping each one in step with that
command's `when` clause in the manifest, which is the kind of pair that drifts.
Deriving both from one table would avoid that, at the price of generating part
of the manifest.

### Move Positions Named by Their Neighbours

**Coursewright: Move Module** and **Coursewright: Move Item** offer bare
numbers, 1 to the number of siblings, and leave the author to count rows to know
where 4 lands. Labels such as "after Loops" or "end of Foundations", with the
current position marked, would say where the item ends up. Since a partial batch
drop now reports what it moved, this is the remaining half of making a move
predictable from the keyboard.

Titles repeat, and a renumbering while the pick is open changes what a position
means, so the choice has to carry the neighbour's identity and be checked again
when the move runs. The tree's drag and drop stays as it is.
