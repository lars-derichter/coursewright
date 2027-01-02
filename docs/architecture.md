# Architecture

Technical overview of how the sync system works.

## Three Layers

```
course/  (markdown)
   |
   +--> Docusaurus (local preview)
   |
   +--> Canvas API (push/pull)
```

1. **Markdown source**: `course/` contains numbered folders (modules) with
   numbered markdown files (items). Frontmatter defines the Canvas type and
   metadata.

2. **Docusaurus**: serves the same `course/` directory as a static site. No
   transformation needed: relative links and images work natively.

3. **Canvas sync**: the CLI converts markdown to HTML (push) or HTML to markdown
   (pull) and communicates with the Canvas REST API.

## Course Configuration

All three layers read `course.config.yml` at the project root through
`lib/config/course-config.js`, which resolves the course title and tagline, and
the course language plus optional per-label overrides against the built-in label
sets in `lib/config/labels.js`. A missing file means English, and an unset title
falls back to that language's `export.course_title` label. What the file may
hold is `schemas/course.config.schema.json`, for an editor and for the CLI
alike: `lib/config/config-schema.js` reads a config against it and hands back
the settings that fit and a sentence about each that does not, so a key or a
closed value is added there and nowhere else. The CLI loads it for push (alert
titles), pull (the untitled fallback), export (metadata labels, document
language, default titles) and the glossary builder; the site configuration
(`lib/site/create-config.js`, which `lib/site/docusaurus.config.js` calls for a
project without a configuration of its own, and which a project's own reaches as
`coursewright/docusaurus`) loads it for the site title and navbar, the tagline,
the site locale and the remark plugin labels.

## Sync State

`.canvas-sync.json` is where a local file's Canvas identity lives. It is
committed rather than gitignored, and no markdown file carries a `canvas_id`, so
a push or a pull leaves a change here to commit alongside the content that
caused it. Being committed is also how it stops being readable: a merge left
half-finished puts conflict markers in it. A file that is there and cannot be
parsed refuses the run rather than passing for a course that was never synced,
and the refusal says when it found those markers.

That strictness is the sync's, in `loadState` (`lib/sync/state.js`), which is
also the only code that writes the file. The export, which footnotes a
cross-link with its target's Canvas id, and the preview, which links a quiz card
to its Canvas page, read it through `readSyncFile` in `lib/project/sync-file.js`
instead: the course's address, its id and the item rows by path, or null for a
file that is missing, unreadable or of another schema. Neither writes to Canvas,
so a file it cannot use costs a link and nothing more.

```json
{
  "schema_version": 4,
  "canvas_base_url": "https://school.instructure.com",
  "course_id": 12345,
  "modules": {
    "01-introduction": {
      "canvas_module_id": 67890,
      "name": "Introduction",
      "position": 1,
      "published": true,
      "item_order": [
        "01-introduction/01-welcome.md",
        "01-introduction/02-link.md"
      ],
      "items": {
        "01-introduction/01-welcome.md": {
          "canvas_type": "page",
          "canvas_id": 1234,
          "page_url": "welcome",
          "module_item_id": 5678,
          "title": "Welcome",
          "indent": 0,
          "published": true,
          "local_hash": "sha256...",
          "canvas_hash": "sha256...",
          "canvas_markdown_hash": "sha256...",
          "canvas_updated_at": "2026-08-19T09:59:00.000Z",
          "synced_at": "2026-08-19T10:00:00.000Z"
        },
        "01-introduction/02-link.md": {
          "canvas_type": "external_url",
          "canvas_id": 555,
          "module_item_id": 555,
          "external_url": "https://example.com",
          "title": "Example",
          "indent": 0,
          "published": false,
          "local_hash": "sha256...",
          "canvas_hash": "sha256...",
          "canvas_updated_at": null,
          "synced_at": "2026-08-19T10:00:00.000Z"
        }
      }
    }
  },
  "icons": {
    "note": {
      "canvas_file_id": 111,
      "preview_url": "https://school.instructure.com/courses/12345/files/111/preview",
      "theme": "sha256..."
    }
  },
  "files": {
    "01-introduction/_files/diagram.png": {
      "canvas_file_id": 222,
      "canvas_url": "/courses/12345/files/222/preview",
      "canvas_folder_id": 333,
      "sha256": "9f2c..."
    }
  }
}
```

Key properties:

- **canvas_base_url**: the Canvas host, with no `/api/v1` suffix and no trailing
  slash. `normaliseBaseUrl` in `lib/project/sync-file.js` puts both this value
  and the one in `.env` into that shape, so the two can differ by punctuation
  and still agree.
- **modules**: keyed by the local folder name; the Canvas module id is a value
  under it. `item_order` is the order the module's items were in at the last
  sync, and it is the base leg of the three-way ordering comparison, so a
  renamed item keeps its slot instead of moving to the end, where it would read
  as a reorder nobody made. An item a pinned run adopts gets the slot its file
  has in the module, so the run that adopts leaves nothing to record. When local
  and Canvas agree on the order of the items all three hold and only
  `item_order` differs, a run that writes records the shared order there
  (`record-base-order`), so a base order recorded wrong repairs itself instead
  of turning the next one-sided reorder into a question about both sides. A run
  that puts the local order on Canvas records it whole, an item that is gone
  from Canvas included, since that one has no place there to disagree about.
- **items**: keyed by the item's path under `course/`, with forward slashes on
  every platform and always beginning with its module's folder name. Path as
  key, Canvas ids as values. Keying on the path is what makes a committed file
  legible to the person who owns it: you can open it, recognise your own course
  in it, and repair a row by hand. A key written with the `course/` prefix
  matches nothing and fails silently. Renames do not orphan a row: every command
  that renames re-keys as it goes, and one made by hand is picked up by
  `lib/sync/rename-detect.js`.
- **The Unicode form of a path.** An accented letter is one character (`é`) or a
  letter with a loose accent behind it, and a folder does not list a name in the
  same form everywhere: the Finder writes the second, git on a Mac commits the
  first, and a clone has the first on every system. The file holds every path in
  the form in one character, whatever computer saves it (`saveState`). In memory
  a path has the form the folder lists, which is what the scan and every write
  of the run have: `loadState` and `readSyncFile` take it from `course/`, for a
  file with keys in either form, and an item command, which renames before the
  state hears of it, from its own batches. `lib/project/sync-paths.js` holds all
  three. It is how the file is read and written, and no migration: a path that
  is in no folder stays as the file has it, and so does a file in which two rows
  would come to share a key.
- **local_hash / canvas_hash**: what each side looked like at the last sync.
  They are never compared to each other, only each against its own stored value,
  which is how the engine tells "changed here" from "changed there".
- **canvas_markdown_hash**: on a page, an assignment and a discussion, what
  Canvas held at the last sync with the body taken as markdown.
  [Two Fingerprints](#two-fingerprints-never-compared-to-each-other) says when
  it is asked.
- **published**, on a module and on every item: whether Canvas had it published
  at the last run that wrote anything. It is read from the lists a run reads
  anyway. The list of modules carries it for each module and a module's list of
  items for each item, whatever its type, so it costs no request. An item and
  the page, the assignment, the discussion or the file behind it have one
  publish state on Canvas, which is why the item's is enough.
  [The Publish State](#the-publish-state) says what a row without the field
  means.
- **icons**, one entry per alert type: the Canvas file id, the preview URL the
  HTML converter embeds, and a fingerprint of the theme the SVG was painted in,
  so a theme change re-uploads the icons and an unchanged theme does not. A run
  that renders alerts still asks Canvas for each recorded file, and re-uploads
  one Canvas no longer has, and one whose id Canvas answers with another file,
  which somebody or an earlier release put in its place.
- **files**: one row per embedded binary (an image, a PDF) with its Canvas file
  id and URL and a SHA-256 of its content, so a changed file is re-uploaded and
  an unchanged one is not. `canvas_updated_at` is the `modified_at` the file had
  with those bytes, and is not there once something else replaced the file. A
  key normally opens with its module folder; one for a shared binary under the
  root `course/_files/` carries no module segment.
  [Where a File Goes on Canvas](#where-a-file-goes-on-canvas) says which folder
  an upload names. A row vouches that the file lives in this course, so a pull
  that meets a file embedded from another course downloads the binary without
  writing one; the next push uploads the file into this course and records it
  then. A binary a page embeds with no row at all is read as a change to that
  page, so a push uploads it even when the text did not move: an image added
  after its page was pushed, an upload that failed, or that foreign file. A
  binary that is missing, or resolves outside `course/`, has no hash and asks
  for nothing. A pull whose download of an embedded file fails writes the page
  with the Canvas link standing in, reports it as skipped, and records the
  page's `canvas_hash` under an `incomplete:` prefix no gather ever produces, so
  the next pull reads Canvas as changed and tries again.
- **earlier_ids**, on a row under `files`, on the row of a file item and on a
  mark in `left_files`: the ids the Canvas file had before other bytes replaced
  it, the oldest first. Canvas goes on answering them, so a page can go on
  naming the file by one, and Canvas serves a page it was linked in with the new
  id. `lib/project/earlier-ids.js` reads them for whoever asks whether two ids
  are one file: the sweep and every file delete, the link maps of a pull, and
  the fingerprint of a body
  ([Two Fingerprints](#two-fingerprints-never-compared-to-each-other)). A row
  gets them when a run replaces the file, and when a pull finds the module item
  of a file item on another file, which only a replacement in Canvas does. A row
  without the field is a file that was never replaced, or one from before the
  field; then only the present id counts, and a pull asks Canvas about an old
  one where it has to know (`isReplacedBy` in `lib/sync/local-write.js`).
- **No run timestamp.** Up to 2.0.0-beta.1 every `sync`, `push` and `pull`
  stamped a top-level `last_sync`, even one with nothing to do, which nothing
  read: it made every run a change to commit, and two clones conflict on that
  line at every merge. Until 2.2 the loader drops it from a file that still has
  it, so it is gone after the next save (`lib/sync/legacy-last-sync.js`, upgrade
  code that one line in `lib/sync/state.js` registers); after that such a file
  loads and keeps the field, as it keeps any field the loader does not know. A
  run with nothing to do leaves the file as it was. The only timestamps a
  decision reads are the file's mtime and Canvas's `updated_at`, and only to
  break a tie when both sides of an item changed. For a file item, Canvas's side
  is the Canvas file's `modified_at` instead, because Canvas moves a file's
  `updated_at` whenever publishing or unpublishing its module locks or unlocks
  it.
- **schema_version**: 4, the version every release from 1.0.0 on has written. A
  field added to the schema needs no new version, because the loader passes a
  field it does not know and a reader that does not know one ignores it; a new
  version is for a change an older release would misread, such as a renamed or
  removed field or rows keyed another way. Such a change comes with a migration:
  `lib/project/sync-file.js` keeps a table of them, keyed by the version each
  reads, and a file of an older version is brought up to the current one when it
  is loaded, in memory, and written in the current one at the next save. The
  table is empty while 4 is current. A file of an older version no migration
  leads up from is refused rather than guessed at, because misreading the
  mapping would create duplicates on Canvas; rebuild it with
  [`reset-sync-state`](advanced-commands.md) and push again. A file of a newer
  version than the release knows, which a newer Coursewright wrote, is refused
  with a message that names the way to that version (`npm install` where
  `package.json` already names it, `npm install coursewright@<version>` where it
  does not), and never a reset, which would throw away the ids it holds; the
  export and the preview read it as no file at all. A version-4 file is also
  checked for shape on load (`stateFaults` in `lib/sync/state.js`): the
  container types, each row's field types, keys that are POSIX paths inside
  `course/` and start with their module's folder, and no `module_item_id` on two
  rows. A fault is refused naming the row and the field. Missing fields and
  unknown ones pass, so a hand-written adoption row and a row a create recorded
  before placing its object both load.
- **`pending_locks`** is only there when a run could not finish the lock of a
  file: the Canvas files the next run is to lock, by id, each with its name. See
  [The Lock of a File](#the-lock-of-a-file).
- **`pending_unlocks`** is only there when a run did not get to open a file that
  it took an unpublished file item from: the Canvas files the next run is to
  judge, by id, each with its name and the date it had then. See
  [The Lock of a File](#the-lock-of-a-file).
- **`lock_found`** on the row of a file item is only there beside
  `published: false`, when the file was locked on Canvas before the item took
  that state. The lock is somebody's in Canvas and not the item's, so it stays
  when the item goes. See [The Lock of a File](#the-lock-of-a-file).
- **`locked_place`** on the row of a file item is only there from before a run
  moves a file that somebody had locked in Canvas out of the place the item's
  binary goes up in, until the item is written: the name of that binary. A run
  that is cut off in between leaves it, and the next one locks what goes up
  there. See [The Lock of a File](#the-lock-of-a-file).
- **`next_file`** on the row of a file item is only there from the answer to the
  upload of its binary until the item is recorded: the id of the file the bytes
  are in, with their hash in `next_sha256`. See
  [Where a File Goes on Canvas](#where-a-file-goes-on-canvas).
- **`left_item`** on such a row is only there from then until the module item it
  had on the old file is deleted: the id of that module item. The row of a page,
  an assignment or a discussion has it from the save after the object was made
  again until the old module item is deleted. It goes as well in the run that no
  longer finds that module item on Canvas, and so does a `next_file` that no
  module item is on, once no update of the item is due.
- **`relink`** on the row of a page, an assignment or a discussion is only there
  from the run that re-keyed it after a move without a command until the item is
  pushed or pulled, and only when its links lead to other Canvas files in the
  folder it is in now. See
  [Where a File Goes on Canvas](#where-a-file-goes-on-canvas). And from the save
  after an upload of a file it names until its body names that file as well. And
  from its first write until the second one, when it links to an item the same
  run has yet to make. And from the run that gave an item it links to an address
  on Canvas, when the page itself was no part of that run.
- **`rename_asked`** on a row is only there while a question is open that the
  run could not ask: whether a file in a folder renamed by hand, under the row's
  file name and another title, is the row's file. It goes with the answer, and
  in the run that finds that file gone or with a row of its own. See
  [Prune Semantics](#prune-semantics).
- **`canvas_name`** on the row of a file item or of an embedded file is only
  there while the file has another name on Canvas than here: the one Canvas gave
  it when a run moved it and a file that no row knows had its name. With
  `aside: true` beside it the name is the number a file got while two file items
  traded their binaries in a run that did not get to the end, and the next
  upload of the file gives it its own name back first. See
  [Where a File Goes on Canvas](#where-a-file-goes-on-canvas).
- **`left_files`** is only there while a Canvas file that a file item went away
  from is still to be deleted: its id, with its name, its folder, and whether an
  unpublished file item had locked it. See
  [Where a File Goes on Canvas](#where-a-file-goes-on-canvas).
- **`unanswered_uploads`** is only there while a new file that the run is to
  lock is going up: the path of the binary, with the name and the folder it was
  sent to and the hash of its bytes. It stays when the answer to the upload
  never came. See [The Lock of a File](#the-lock-of-a-file).
- **`locked_places`** is only there while a run moves a file that somebody had
  locked in Canvas out of the place of a binary that a new file item is to send:
  the path of the binary, with its name. It stays when the run is cut off before
  the file that goes up there is locked, and the next `push` or `sync` locks
  that one. See [The Lock of a File](#the-lock-of-a-file).
- **`unanswered_creates`** is only there after the create of a module, or of the
  place of an item in one, got no answer: the folder of the module or the path
  of the item, with `true`. Canvas may have made it, and nothing here has its
  id. The next run, of any command, takes the module of that name, or the item
  of that type and title in the module, for the one here (`adoptablePairs` in
  `lib/sync/plan.js`, which a `sync` does for nothing else). Its publish state
  on Canvas is nobody's choice, since Canvas makes each unpublished: where the
  file says otherwise, the file stands and Canvas follows (`planPublishState`),
  and its place in the module is the one it has here (`planOwnCreateOrdering`),
  which a `pull` leaves to the next `push` or `sync`. The mark goes once the row
  has its id and a publish state, and when nothing is at its path any more. A
  rename carries it along.

  Of a page, an assignment or a discussion itself the mark is an object: the
  `type` and the `title` that were sent, and in `seen` the ids of what Canvas
  had of that type and title just before (`createObject` in
  `lib/sync/apply.js`). It is saved before the request and goes with the answer,
  because no module shows such an object and a run that is cut off has nothing
  else to know it by. The next `push` or `sync` takes the one of that type and
  title that is in no module, that no row names and that is not in `seen`
  (`lostObject` in `lib/sync/plan.js`), and makes it again when there is not
  exactly one. The list is the one the run reads anyway where it has read it,
  and one request for the type otherwise: once in a run that makes the first of
  its type, and once in the run after a lost answer.

### Where a File Goes on Canvas

Canvas keeps one file per folder and name. An upload under a name the folder
holds replaces that file: the new one has a new id, and the old id answers with
it from then on. So a file goes up into the folder it is in under `course/`
(`canvasFolderFor` in `lib/sync/apply.js`), `03-week/01-theory/_files` for
`course/03-week/01-theory/_files/diagram.png`, and a shared one into `shared/`
with the tree under `course/_files/` below it. An embedded file and the binary
of a file item follow the same rule, because a page and a file item can name one
local file and then share one Canvas file. The Files area shows those folders to
students where the course shows them its Files page.

A file Canvas already holds is replaced in the folder it is in, wherever that is
(`uploadTarget`). It is read before the upload, which costs one request per
changed file, and a link somebody made to it in Canvas keeps working. It gets a
folder of its own when it is not this file's alone, because another row holds
the same id. The row of a file item on its way to another binary does not count,
once a page has this one on the file (`recordedElsewhere`): it gets another file
in its own turn, and the new contents of the page replace the file it leaves,
lock and all. A page that comes to show the binary in that same run has no file
recorded for it yet, so the file is known by its place: the one in the folder
and under the name the binary mirrors, which only rows of such file items name,
stays there and is uploaded over (`leftByItems`), and the item's turn does not
delete it as left behind while any page of the course links the binary,
published or not (`linkedInPlace`). A prune of a file item leaves a file that
somebody locked in Canvas for the same reason. An unpublished page opens
nothing: a file that was locked stays locked until the page is published and
somebody opens it. A recorded id can answer with another file: one that somebody
uploaded over it in the Files area, or a run that this sync state does not know
of. Canvas has then moved the module item of the file item to that file, so
where the list of the module names it (`listedFileId`), it is the same file
under a new id. The upload goes over it, and every row on the old id takes the
new one. Without a module item to say so it is another file, and stays; and so
is one under another name than the binary has here, which a file item that went
to another binary leaves with what somebody put in it. A file item that goes to
a binary of the same name in another module goes over the file it has, in the
folder that one is in: no row says which binary a file was for, and an item that
moved with its binary looks the same. So its links and a lock somebody set there
stay, the run that needs that place moves the file to its own folder
(`clearPlace`), which that run and its preview report (`madePlace`), and the
report of the run that sent it names the folder it is in (`nameOtherFolders`),
for one request at its end. With a row of a page or of another item on the old
file, the binary goes to its own folder as above. A file item that comes to wrap
a binary Canvas has already, for a page or for another file item, goes over that
file (`heldFile`), so that one binary here is one file there, with one lock. Its
old file goes the way of a renamed one: deleted unless a row still names it.

New bytes for a file that a page embeds and a file item wraps go up once in a
run and end as one file. Whichever of the two is written first uploads them,
which replaces the file and moves both rows to the replacement
(`repointReplacedFile`), as Canvas moves the module item. The second asks its
row, not the plan, which file that is (`fileIdFor`), finds that this run already
sent these bytes there (`sentAlready`) and uploads nothing. The same goes where
the row of a page still names a file that somebody renamed in Canvas, beside
which the bytes went up, and where Canvas will not return the file: the answer
to the upload says what it is. A second upload would be no harmless repeat. The
same bytes sent again keep the id of the file, but Canvas moves its
`modified_at`, which reads as a change somebody made to the file item, and
unlocks the file, which publishes an unpublished file item. The same goes for a
page that comes to link the binary of a file item from an earlier run, for which
`state.files` has no row: the page takes the file the item is on
(`heldByAnItem`), without an upload. And it goes for a page on a file that
somebody replaced in Canvas: a `pull` of 2.0.0-beta.1 wrote the new bytes and
the new id into the row of the file item alone, and Canvas answers the id in the
row of the page with that same file (`readPrevious`). Now the row of the page
takes both with it (`settlePageHere`), and the page is not sent at all. The row
of the item proves the bytes on both sides. Its `local_hash` holds the hash of
the binary, so the bytes here are the ones it sent when the hash still comes out
the same, and the `modified_at` of the file on Canvas, which was read for where
an upload would go, is the one in the row unless something else went up there
since. Where one of the two differs the page uploads.

A file item that comes to a binary Canvas has already takes the file as it is in
the same way, so a file somebody locked is not open for a request
(`heldByARow`). The row of a page proves it when its `sha256` is that of the
bytes here and the file on Canvas has the id and the `modified_at` the row has:
other bytes get another id, the same ones move the date, and a publish, a lock
or a rename moves `updated_at` alone. The row of another file item proves it as
it does for a page. And after a run that ended between the upload and the record
of the item, because Canvas refused the lock or because it was cut off, the row
of the item itself does, for the item and for a page that embeds the binary
alike: it has the id of the file and the hash of what went there from the answer
to the upload on (`noteSent`). The next run then locks the file, if that is
still to be done, and sends nothing. None of the three takes a request, since
Canvas has answered for the file by then, but for a file that went up beside the
old one and has no module item yet. A run that never got the answer to an upload
proves nothing, since only the name and the folder of that file are known. The
next run then sends the bytes again, unless it finds the file locked and
compares them, as [The Lock of a File](#the-lock-of-a-file) says.

A module item is made again only when its file item goes to another file: the
binary has another name, the wrapper names another one, or the old file is
another row's as well. A module item's file cannot be changed. The new item is
made in the module the old one is in at that moment (`homeModuleOf`): an update
comes before a move, so a file item on its way to another module is still in the
one it came from. What follows in the same run, a move, a reorder or a change of
the publish state, then goes to the new item (`replacedItems`). The row says
which file the item is going to from the upload on (`next_file`), and it says so
until the row names the new item and that file: a run that is cut off in between
leaves two module items on Canvas, and the next one takes the new one for this
item's, rather than for one somebody added there, and deletes the old one
(`makeOnNewFile` and `madeBefore` in `lib/sync/apply.js`, `claimMadeItem` in
`lib/sync/plan.js`). The plan says which module item that is, and keeps it from
the row of any other file item on that file: a row whose module item was deleted
in Canvas finds its item again by the file, and would take this one (`madeFor`
in `matchBaseToCanvas`).

The old module item goes last, so a run can end, or Canvas can refuse, between
the record of the new one and that delete. The row says which module item is
still to go (`left_item`). The next plan keeps it from reading as an item
somebody added, and a `push` or a `sync`, for any module that Canvas listed it
in, removes it first (`remove-canvas-item`, `planLeftItems` in
`lib/sync/plan.js` and `removeLeftItem` in `lib/sync/apply.js`).

The old file goes after the old module item, unless somebody renamed it in
Canvas since: it is somebody's then, as it is to a prune, and the report names
it once ("Left on Canvas") and leaves it. Canvas keeps the name a file went up
under beside the one it shows, so the `GET` before the upload tells the two
apart (`nameBeforeRename` in `lib/sync/apply.js`). A dry run and `status` name
it beforehand. A conflict that this side won ends in what became of the old file
(`oldFiles` of `applyPlan`). A name that a pull or a sync took over, or that
Canvas gave the file on a move of this course, is no such rename. A file that
made place in the same run, as when two file items trade their binaries, is
asked after by the name and the folder it has by then (`asItIsNow`): by the ones
it was read with, the file of the other item would be taken for it, and it would
stay.

Until then its rows have the number under `canvas_name` with `aside: true`,
saved with the answer to the move. A run that stops before the item has its new
file leaves them, and the next upload for that item renames the file back before
the bytes go over it (`nameBack` in `lib/sync/apply.js`): one request where a
second file took three more. Canvas is asked for the name and not told to
replace what has it, so a file somebody put there since stays. The hash of the
new bytes goes on the row before their upload (`noteSending`), so that an upload
whose answer was lost is found by its name, its size and its contents, and is
not sent again (`hasNextFile`).

By the time the old file goes no row names it. The state therefore has it under
`left_files`, from the save that puts the new file on the row until the old one
is deleted (`markLeftFile` in `lib/sync/apply.js`). A run that is cut off in
between, or whose delete Canvas refuses, leaves the mark, and every later run of
`status`, `push`, `pull` or `sync` asks Canvas for that one file: a request for
each mark, and none without one. While the file is there and nothing uses it, it
stands under "Orphaned on Canvas" like an embedded file nothing embeds any more,
under the same guards, and only a prune deletes it (`planLeftFiles` in
`lib/sync/plan.js`). One that was renamed in Canvas, or that is locked and no
file item here had locked, is somebody's by now: the run says so once and leaves
it, with a prune as well, and no later run asks for it or deletes it. The mark
goes with that line. It also goes when the file is gone, when a row names it
again, or when an upload goes over it (`forgetDeadMarks` in the planner,
`forgetLeftUnder` in the executor).

A file that moves here therefore stays in its old folder on Canvas until
something else needs that place. Before an upload that is no replacement, the
sync state says whether a file of another path may have the same name there, and
Canvas is asked only when one may (`clearPlace`): about each file of that name
(`rivalsIn`), whatever folder its row has, because somebody can have moved it in
the Files area since, and not about one whose place this run already had from
Canvas. That is one request for each such file, or the list of the folder the
upload goes to when that takes fewer. The list costs one request for every
hundred files in the folder, which Canvas says with the folder itself
(`files_count`, `listRequests`), and it says nothing about the folder of the
next upload of that name. A course with a `diagram.png` in forty modules pays
one request for the next one, thirty where that one goes into a folder of 3,000
files, and forty at most. A file item counts under the name Canvas has for it
too, because a file without a wrapper keeps the name it went up under, number
and all, and a move or a reorder gives it another number here. If it does, that
file is moved to the folder its own path has here now, under its own id, so the
page that shows it needs no push. The upload then takes the free place. If
Canvas will not move it, nothing is uploaded and the item fails with the path of
the file in the way. A file that no row records is not known to the sync, so an
upload into its folder under its name still replaces it.

A binary that a page links to or shows can also move without a command, in the
editor or with `git mv`. Then `followMovedFiles` in `lib/sync/plan.js` re-keys
its row before anything else is planned, a `rekey-base` like that of an item, so
the file on Canvas keeps its id and its lock and no page is pushed for it. It
goes by the bytes and never guesses: one recorded binary has left its path, and
one path without a row holds its contents under the same name. Where other
contents stand at the old path, the binary has left it only when every item that
uses them is new; for a page that was there they are the new contents of its
file. Whatever is not settled that way, two files that trade places included,
goes up under its new path, and the old copy is an orphan. A page that itself
moved without a command, to a folder where a file of that name stood already, is
pushed (`fileShownBefore`): its text is the same there and names another file.
The run that records the move is not always one that pushes the page: a pull, a
run for another module, a push that fails. So the `rekey-base` of such a page
leaves `relink: true` on its row (`noteRelinks`), which reads as a change here
until a push or a pull of the page takes it off.

Such a file can also hold the name in the folder a moved file goes to. Canvas
then gives the moved one a name that is free, `diagram-1.png`, and an upload
under the name it has here would replace the other file and leave this one
behind. So the answer to the move is read for the name, every row on the file
keeps it as `canvas_name`, and new bytes go up under that name, over the file of
the row. What compares a file on Canvas with a binary by name takes it for the
same name (`isCalledAs` in `lib/sync/moved-name.js`). It counts only while the
binary has the name it was made of: one that is renamed here goes up under its
new name.

Up to 2.0.0-beta.1 the folder was the module's for every file in it, so two
`_files/diagram.png` in two subfolders became one file on Canvas, and one of the
two pages showed the other's image. A row of such a release has no
`canvas_folder_id`. Until 2.2 the loader marks two such rows of one module with
the same filename and different contents as changed
(`lib/sync/legacy-file-folders.js`, upgrade code that one line in
`lib/sync/state.js` registers), and the next push uploads those two and pushes
the pages that embed them. Every other file stays where it is until it changes.

### Prune Semantics

`push --prune-canvas` deletes a Canvas resource only when the sync state already
tracked it and the local file it was tracked under is gone. Prune candidates are
base rows the planner paired with a Canvas item that has no local counterpart,
which is why something push has never seen is never one: a page, a quiz or an
LTI link added by hand in Canvas is adopted or left where it is, never deleted.
Frontmatter has no say in it, because no markdown file carries an identity to
claim with.

An item that moved to another module is a move rather than a deletion. A file
that was edited in a folder that was renamed or moved is followed by its name
and its title, where the unedited files of that folder, or the title of a
subfolder that stayed in its module, say where it went (`movedFolders` in
`lib/sync/rename-detect.js`). Under another title it can be that file or a new
one with the name of a deleted one, and the state has one hash for the whole
file, so nothing tells the two apart: the pair is a probable rename, which
`sync` asks about and every other run leaves alone, the old item, a prune of its
module and the new file alike. The run that could not ask follows the rest of
the folder, after which nothing reads as moved, so it leaves `rename_asked` on
the row and the next run pairs the row again with the one new file of its name
and type. Rename detection runs over the whole course before the `--module`
filter narrows anything, and a rename is applied when either end is in scope.
With only the module the file left in scope, the row follows the file and Canvas
keeps the item where it is, until a run that covers the other module moves it; a
prune of the module the file left keeps the Canvas module while such an item is
still in it. With only the module the file reached in scope, the run moves the
item on Canvas too. One case is left to a later run whole: a file that went to a
module the state does not link to Canvas, outside the scope. The run that covers
the module creates or pairs it and records the move with it, so until then the
row stays where it was and the report names the move under "Needs a decision".

A file renamed and edited in one go is a question: same folder, same title, and
other contents. Only a `sync` in a terminal asks it, and until somebody answers
no run touches either path. It is not asked about a row whose item no module of
the course holds (`hasNothingToCarry` in `lib/sync/plan.js`): the new file is
made, and the row is dropped as that of any item gone on both sides, unless its
object is still on Canvas.

In no module is not gone, though. Somebody may have taken a page out of its
module in Canvas and kept it, and the new file would get a second page beside
it. The plan reads no more of Canvas than its module items, so for a page, an
assignment or a discussion it first names the object it would have to know about
(`outsideOf`, in `pending.outside`). The runner asks Canvas for it, one request
an object and once a run, whichever of the four commands it is (`findOutside` in
`lib/sync/gather.js`), and plans again with the answer. An object that answers
404 is gone, and the row is dropped as above. One that is there is a question of
its own, which `sync` and `push` put in a terminal (`askOutside` in
`cli/canvas/run.js`): the new file takes that page, which is then written over
and gets a module item where the old one was, or it gets a page of its own and
the other one stays as it is. Neither is made unasked. A run that cannot ask (no
terminal, a dry run, `status`, and `pull`, which makes nothing on Canvas) leaves
both files and both rows as they are and lists them under "Still on Canvas, in
no module", and so does a run that Canvas gave no answer. The answer is kept in
the row: one that follows the new file loses its `module_item_id` in the same
save, so a run cut off before the module item leaves a page to place and no
question (`awaitsPlacement`).

A row that waits for its module item already, because an earlier run made the
object and could not place it, is the same question once its file is renamed and
edited, and `push` puts it as well (`waitingOf`). The row itself says that the
object is there and in no module, so Canvas is not asked, and a file item is
asked about too. An object that was deleted since is made again by the write
that finds it gone, as for every row that waits. Under `--prune-local`, with the
module gone from Canvas, it stays a possible rename that `sync` asks about.

A module entry can lack a Canvas id. `movetomodule-item` and a pull leave one
when an item goes to a folder no push has made a module of, because the row has
to be filed somewhere. The planner reads such an entry as a module still to
create, or to pair by name (`isLinked` in `lib/sync/plan.js`), and never as one
that was deleted on Canvas. The create runs before the move that needs it.

A module deleted on Canvas after its items were dragged into another one is the
same thing seen from the other side. While any row of its folder is still
matched on Canvas, `--prune-local` leaves the folder, and the report names the
items and the module they are in under "Needs a decision". No move back is
planned, because the module it would move them into does not exist, and no edit
of those items is written on either side until their files are in a module both
sides have. When the local folder is gone as well, its rows are kept for as long
as the items are, so that a later run does not read them as new.

The mirror of that is a folder deleted here while an item of it was dragged into
another module in Canvas and the old module is still there. `--prune-canvas`
leaves the old module until the item is settled, because deleting it would drop
the item's row, and the item would come back as a new file. The report asks for
a decision on the item (`local-deleted-canvas-moved`) and never counts it as
pruned.

A module one side deleted may hold something that side has never seen: a file
without a row, or a Canvas item no row claims. No prune takes such a module, on
either side (`weighUnseen` in `lib/sync/plan.js`). A run that may write to the
side that deleted it makes the module there again for the new items, and judges
the tracked ones one by one, as in a module both sides have. The new files wait
instead, and the report says for what, in three cases: a tracked file of the
folder has its item in another Canvas module, a Canvas module that may hold one
could not be read, or Canvas has a module of the same name that no folder is
linked to.

A text header is a subfolder here, so deleting it takes files along that
deleting it in Canvas does not. A local prune deletes the folder only when every
file under it goes in the same run, and after them; otherwise the header stays
listed as an orphan with the files that kept it. The executor checks again
before the recursive delete and refuses, as a skipped entry, while the folder
holds any file the scanner would read or a deeper folder would hide from it.

A file moved into a folder nested too deep for the scanner is missing from the
course as it is read, and is not deleted. While a row has no file, the gather
lists what those skipped folders hold, and the planner holds back the delete of
a row whose content or filename it finds there, along with the delete of its
Canvas module and the sweep of embedded files its page may still show. Each held
item is an orphan that says where its file is now, and the prune prompt lists
them under the deletes. A file that was renamed and edited as well as moved is
not recognised. A row can lack its file for good, after a delete nobody pruned,
so the gather reads no more than such a row can be about (`mayBeMissing` in
`lib/sync/gather.js`): every file while a missing row recorded a hash, since a
page that got another extension on its way down still hashes to what its row
holds, only the files under the name of a missing row while none of them did,
and none for a text header. It does not go into a `node_modules/`, so a file
moved into one is the exception: it reads as deleted.

In the other direction the question is only whether there is such a file. The
gather names what each module folder holds that no sync reads (`localOnlyIn` in
`lib/sync/gather.js`): a folder nested too deep with a file in it, a name that
starts with `_` or `.`, an `.mdx` page, a symbolic link. A local prune does not
delete a module that holds one. It is an entry under "Skipped", because the run
was asked to delete the folder and did not. `_files/` and `_category_.json` do
not count, since they belong to the pages and go with them, and neither does an
empty folder or what an operating system leaves behind. A file under the folder
that an item of another module uses holds the delete back as well
(`usedFromOutside` in `lib/sync/plan.js`; `settleLocalDeletes` weighs the
deletes of the run together, so an item that goes itself holds nothing), since
the item that stays would lose it: a file a page embeds (`embeds` of every local
item) or the one a wrapper names in its `file_ref` (`binaryPath`). Those two are
also all a run uploads, so no folder goes that holds a file the same run sends,
or failed to send. What a page shows in another form counts too (`filesShownOn`
in `lib/convert/shown-files.js`: a link behind a reference definition, an
address through `@site/course/`, a player or its `poster`, a `<source srcset>`,
an `<object>`, an `<embed>`), and so does what a markdown file shows, or names
in `file_ref`, that is no item (`pagesBesideItems` in
`lib/convert/course-scanner.js`): an `.mdx` page, the home page, a page nested
too deep, and a file with an internal name. A subfolder that is deleted by
itself, after its text header went on Canvas, is held to the rule for a file no
sync reads by the planner, with the list the gather makes for a module
(`localOnly`), so a dry run names no such delete. The executor looks into the
folder once more before it deletes it (`firstFileIn`), for a file written since;
what it finds there is an entry under "Skipped" as well. An item outside the
subfolder, in the same module or in another, that uses one of its files holds
the folder back in the planner, as it does for a module. The items in the
subfolder still go, and an item of the same module that this run deletes too
does not count. A file without a wrapper is held to the same question when its
own item is gone from Canvas (`planFileDeletes`).

Content is looked up first, the filename second, and a match on the name alone
is marked `heldByName` on the orphan, which the report and the prompt word as a
guess. A skipped file whose content is some other row's is that row's moved
file, so it holds no row by its name; without that rule a file moved deep would
keep a deleted item of the same name in another module alive for ever. Among
several candidates the one under the row's own subfolder is taken, then one
under its module, then the first. What is left is a limit: a name-only match
holds back a delete the author meant for as long as the skipped file keeps that
name, and the way out is to rename or move the file or to remove the item in
Canvas.

A page, an assignment, a discussion or a file item whose object another module
item also points at is unlinked rather than deleted: the planner looks at every
placement the gather read, across the whole course, and emits an
`unlink-canvas-item` instead of a `delete-canvas-item`. Its executor removes the
module item and the row and leaves the object. The same happens while any module
in the course is unreadable, because that module could hold the other placement.
A link from inside a page body is not a placement, and nothing here can see one.

Pruning a `file` item has one more check in it. Canvas deduplicates uploads, so
the Canvas file behind a wrapper can be the same file a page embeds or a second
wrapper names. Prune deletes the file only when no other row in
`.canvas-sync.json` still holds its id and no page under `course/` names it by
its address on Canvas, with the id it has or one it had (the same
`fileStillReferenced` sweep every file delete in `lib/sync/apply.js` runs), and
otherwise removes only the module item, naming the row that kept the file in the
verbose log. The module item is removed by its own request either way. The
file's id is first resolved against Canvas, because new bytes uploaded under the
same name replace a Canvas file under a new id and the old id then answers with
the replacement: the sweep asks about both ids, and only the current one is ever
deleted. Not one that the state has never named, though. When other bytes went
over the file in the Files area, no run has brought them here, so a prune leaves
that file and the report names it once (`replacedBySomebody`, for an embedded
file and for a file item). A dry run of a prune asks for each embedded file it
would delete, as the prune does right before the delete, and says the same
(`foreseeUnusedFiles`). What Canvas no longer has is not counted as deleted: the
handler answers `goneThere`, and the report has it as a dropped row of the sync
state. A lock does not keep such a file from a prune the author confirmed, so
whatever names it before the delete says that it is locked in Canvas: `status`,
the dry run of the prune and the list above its question. No module item is on
these files, so the gather has read none of them, and each takes one request
there. A run that only lists them asks nothing and says nothing of the lock. The
upload that causes such a replacement also moves every other row in
`.canvas-sync.json` that named the old id onto the new one, the way Canvas moves
the module items, once a read of the old id confirms it now answers with the
replacement. A row whose item the run does not write, because its module is
outside a run with `-m`, takes the bytes along as well (`settleHolders`): both
sides have them, so the next run has nothing to do for it, as after a run of the
whole course. A pull does the same for the other file items on a file that
somebody replaced in Canvas (`settleHoldersHere`).

Where only the lock is asked, the list of the course's files says it for all
such files, at one request for every hundred files of the course: in a `status`,
which plans no delete, and before a prune that writes, which asks for each file
again right before its delete. Up to ten files are asked one by one all the
same, and so is one that the list does not have under its id, because a file
that was replaced answers to its old id. The dry run of a prune asks for each
file, as the prune does.

An embedded file whose row under `files` no page points at any more is an orphan
only when nothing else is on the same Canvas file (`filesInUse` in
`lib/sync/plan.js`): a file item that this run leaves, with a row or made in
Canvas by a colleague, or one here whose binary has that file, which the run
puts on it when the item is new or its wrapper named another binary before,
another row that a page still embeds, an alert icon, or an item on Canvas whose
body names the file and that the run neither writes over nor deletes
(`shownOnCanvas`). That last one is a page somebody linked the file from again
in Canvas, which the same `sync` then pulls, or a page that is on Canvas alone.
The gather knows it for every body it read, which is that of each item that
moved on Canvas since the last sync. While one of those is, the file is neither
listed nor deleted, and the row stays, because it still says which Canvas file
the local one is. A page that embeds the file again then uploads nothing. When
the last use goes in the same run, the file goes after it: the delete of a file
comes after those of items and modules (`ACTION_RANK`). A page of the website
that is no item counts as a page here. A draft with an internal name and a page
nested too deep do not: neither Canvas nor the website has them, and the local
file stays. The orphan and the prune question then name the draft
(`onlyShownIn`); only a run with a prune flag reads such files. Two unused rows
on one file are one orphan and one delete. While Canvas would not list some
module, no embedded file is deleted: a file item that a colleague made there has
no row, so nothing can see it, and the orphan is listed with that reason. The
executor asks the state once more before it deletes. What it then leaves is not
counted as deleted: the report keeps it under "Orphaned on Canvas" and says why.
Where the delete of a file item failed, the row stays as well, so the prune that
takes the file item or its module later finds the file again. A file that
somebody renamed or replaced in Canvas is no longer the course's, and no prune
would ever take it, so the report names it once and the row goes. The row of a
file item that is gone on both sides holds no file back: the same run drops it
(`exceptDropped`).

Before it asks for confirmation, prune checks whether the items on its list
already hold student submissions, because deleting an assignment or a graded
discussion takes its gradebook column and every grade in it. The plan's delete
actions carry Canvas ids and nothing about student work, so
`cli/canvas/prune-warning.js` reads `has_submitted_submissions` off a single
`listAssignments` call for the course rather than fetching each assignment. A
discussion needs one step more: its own id is a DiscussionTopic id, which that
list is not keyed by, so each doomed topic is fetched to find out whether it is
graded and, if it is, which assignment holds its grades. The fetch also yields
the reply count, which goes in the listing because deleting a topic deletes
every reply in it whether it is graded or not. No assignment and no graded
discussion on the list means no lookups at all. An item with submissions is
flagged in the listing and named in the confirmation question; a lookup that
fails is reported as "could not determine", never as "no submissions".

## Content Types

`canvas_type` in a file's frontmatter decides which of two contracts the file is
under. `VALID_CANVAS_TYPES` in `cli/validate.js` is the authoritative set.

**Authored content**: `page`, `assignment`, `discussion`, `file`. The local file
is the source of truth. Push creates or updates the Canvas object and overwrites
what it held; prune deletes the object. The three markdown types share one code
path, `writeContent` in `lib/sync/apply.js`, parameterised by a strategy object
(`pageStrategy`, `assignmentStrategy`, `discussionStrategy` in
`lib/sync/canvas-write.js`), which supplies the create and update calls, the
fields to send, and how to read the id and the slug back out of the response.

**References**: `quiz`, `external_tool`, and `external_url`. The file records
which Canvas object belongs at this position; the object itself is out of scope,
but for whether it is [published](#the-publish-state), which a quiz shares with
its module item. Push creates the module item and nothing else. Prune and
`reset-canvas` remove the module item and never the object behind it.

- `quiz` resolves through the id on its sync-state row while the course still
  lists that quiz, and by an exact title match against `listQuizzes` otherwise.
  The id it finds is recorded on the row, never written into the file. A quiz
  that matches nothing throws with the QTI import procedure in the message, and
  two quizzes under one title throw as ambiguous. Neither is skipped: a silent
  skip would report an item the run had not created and still exit zero.
  `lib/canvas/quizzes.js` deliberately exposes a read call only, so no code path
  can write to a quiz itself.
- `external_tool` is identified by its launch URL, not by `content_id`. Canvas
  resolves the tool through `Lti::ToolFinder.from_url` on every launch, and
  substitutes a dummy tool with `id = 0` when nothing matches, saving the item
  with a 200 and no error. `findToolForUrl` in `lib/canvas/external-tools.js`
  runs the same finder ahead of time through the sessionless-launch endpoint,
  and reports `resolves`, `no-match`, or `unknown`. A failed probe is never read
  as a match or as a miss.
- `external_url` is a plain link. It exists only as a module item, with no
  Canvas object behind it, so its module item id is its whole identity, and that
  id survives a push, because the item list is reconciled rather than rebuilt.

Pull writes both kinds. For authored content it converts the Canvas HTML body;
for a reference it writes frontmatter only, with no API fetch at all.
`CANVAS_OWNED_KEYS` in `lib/convert/html-to-markdown.js` lists, per type, the
keys Canvas is authoritative for: those are taken from the Canvas item every
time, including when Canvas has no value (so a cleared due date clears locally),
while every other key in the local file is preserved verbatim. `quiz_ref` is the
clearest case: Canvas has never heard of the QTI package, so the key belongs to
the author and has to survive every pull.

## The Reconcile Engine

`sync`, `push`, `pull` and `status` are one engine with a policy each. There is
no separate push algorithm and no separate pull algorithm. The engine lives in
`lib/sync/` and runs in three stages:

1. **Gather** (`gather.js`). `gatherLocal` scans `course/` through
   `lib/convert/course-scanner.js` and fingerprints what it finds.
   `gatherCanvas` reads the course's modules and items and fingerprints those,
   fetching a body only where a fingerprint genuinely needs one. `gitDirtyPaths`
   runs one `git status` for the whole run. Every file read and every Canvas
   request a sync makes happens here, which is what puts the request budget of a
   run in one place rather than letting it emerge from a call graph.
2. **Plan** (`plan.js`). One pure function of four arguments: base, local,
   canvas and policy. No `fs`, no `fetch`, no clock, no randomness. It hands
   back the actions in execution order, plus one section per row of the report:
   conflicts, adoptions, orphans, decisions, refusals, pending questions, and
   the writes the policy withheld.
3. **Apply** (`apply.js`). Executes the actions, recording a fresh fingerprint
   for both sides after every write. `canvas-write.js` and `local-write.js` hold
   the per-type writes for each side.

`cli/canvas/run.js` is the one runner that carries those stages out for all four
commands: it resolves the theme, reads both sides, plans, asks, applies and
prints the report `cli/canvas/report.js` renders. The names under a count come
from one place too, `cli/canvas/named-changes.js`, for a preview as for a run.
`cli/canvas/sync.js`, `cli/canvas/push.js`, `cli/canvas/pull.js` and
`cli/canvas/status.js` each describe one command to it: the policy its flags ask
for, its words, and the question that is its own (the first push's,
`pull --force`'s). They hold no sequence and no rule, which is why the four
commands agree with each other by construction instead of by four
implementations happening to match.

Three rules live in the runner because every command has to keep them:

- **The theme first.** A `theme:` that does not resolve, or that lacks a
  required token, is refused before a file or Canvas is read, because the engine
  paints the alerts it pushes in the theme's colours.
- **An empty side stops the run** (`emptySide`). A `push` stops on a `course/`
  without a module, a `pull` on a Canvas course without one. `sync` and `status`
  stop on either, when the sync state tracks modules and the other side still
  holds some: without a tracked module an empty side is a first sync, and with
  both sides empty there is nothing to lose.
- **Without a terminal nothing is asked**, and the answer taken is the one that
  changes nothing: a prune is listed and not made, a conflict and a contested
  order are skipped and reported. The two confirmations that also take a piped
  `y` cancel the run when nothing answers.

| Command  | Writes Canvas | Writes `course/` | Both sides changed    | Adopts |
| -------- | ------------- | ---------------- | --------------------- | ------ |
| `sync`   | yes           | yes              | newest (`--conflict`) | no     |
| `push`   | yes           | no               | local wins            | local  |
| `pull`   | no            | yes              | Canvas wins           | Canvas |
| `status` | no            | no               | newest wins           | no     |

A write the policy forbids is never emitted as an action, but it is always
recorded in `withheld`, so a push can say "Canvas changed here and I left it
alone" rather than losing the fact. `status` is not a separate code path: it is
the same plan with both write flags off, which leaves the action list empty and
every report section full.

### Three Inputs, Not Two

The third input is the one that does the work: the sync state as the last run
left it. Comparing the working tree against Canvas can only say that the two
differ. Comparing each of them against the state at the last sync says which one
moved, and "changed here", "changed there", "changed on both sides" and "deleted
here" are four different questions with four different answers.

An item with no base row at all is a fifth case: new on the side it is on. That
can be true of a whole module on both sides at once, after a
[`reset-sync-state`](advanced-commands.md) or on a first run against a course
that already holds a copy, and reconciling it would create a second copy of
everything and duplicate the module. `detectCollisions` refuses that module
instead, per module and never for the whole course, so a module that is
genuinely new on one side does not trip it. A Canvas item that a row claims is
not counted, whichever module the row is keyed under: a file moved to another
folder by hand leaves its item behind in the Canvas module until the move is
applied, and that item is tracked. A pinned direction is the answer the refusal
asks for, so `push` and `pull` never reach it.

### Two Fingerprints, Never Compared to Each Other

`fingerprint.js` gives every synced item a `local_hash` and a `canvas_hash`, and
each side is compared only against its own stored value. The two are computed
from different things (a file's bytes on one side, a canonical JSON of Canvas
fields on the other), so comparing them to each other is meaningless and always
will be. Canvas rewrites markup it is handed, which is why `canvas_hash` is
taken from the response to a write and never from what was sent: hash the
request and every later run reports a remote change nobody made.

Canvas's rich content editor rewrites more. A page somebody opens and saves
without typing a letter comes back with its line breaks, its attribute order and
the styles of its table cells spelt another way, so its `canvas_hash` moves. The
row therefore holds a second hash of the same fields, `canvas_markdown_hash`,
with the body converted to markdown the way a pull converts it. When
`canvas_hash` differs and this one does not, the item is unchanged on Canvas:
nothing is pulled, an edit made here is no conflict, and the run records the new
`canvas_hash` without reporting it. It is asked second and never instead,
because a new version of the converter moves it for every page while
`canvas_hash` stays put. What the conversion drops of the body goes into the
hash as well (`convertHtml` in `lib/convert/html-to-markdown.js` returns it): an
element with no form in markdown counts, so a table cell merged on Canvas is a
change. How something looks does not: a text colour moves the first hash and not
the second, and is read as no change.

A replaced file moves a body too. Canvas serves a page that shows it with the
new id in the address and with another `verifier`, though nobody touched the
page. So the second hash is taken of the body with each file under the first id
the state knows for it and without the `verifier` (`settleFileAddresses` in
`lib/convert/link-resolver.js`), and such a page is unchanged.

One change on Canvas is the engine's own. A run that dies once Canvas has
carried out the write of a page, and before the state is saved, leaves a page
that reads as changed there with a row that does not know of it. So an item
whose `canvas_hash` moved is compared with the file here as well: what a push
would send now goes over the fields the gather read, and when that changes
nothing (`noteAlreadySent` in `lib/sync/apply.js`), the item counts as sent and
the run records its row. Both bodies are compared as markdown, with the ids
settled as above, and by what no markdown holds: each element with its
attributes, the addresses left out (`markupFingerprint` in
`lib/sync/fingerprint.js`). A changed colour of a `<span>` is in no markdown,
and without that second comparison it would never reach a page that reads as
sent. For the same reason nothing is compared while the markdown of the page is
what the row has: the planner calls that unchanged on Canvas without help, and a
change made here goes up. Where Canvas takes something out of what it is sent, a
`style` property it does not allow for one, the two never compare as equal, and
the page reads as changed, as it did before. It costs no request, and the
planner gets only the answer: `holdsLocalHash` on the item, with the hash of the
file it holds for. A name or an indent somebody gave the module item in Canvas
is neither what the row has nor what is here, and such an item reads as changed
like any other.

The same comparison of the body alone says whether a change on Canvas touched
the text. Somebody gives a page another title there, or an assignment other
points: the item reads as changed and comes down, and its body is still what a
push of the file would send. It then has `holdsLocalText`, the action that
writes the file `keepsText`, and the executor writes the frontmatter around the
text that is here (`writeAroundText`), byte for byte. Canvas stores no comment,
so a text written from Canvas would have lost every `<!-- … -->` the author kept
in it, for a change that was not about the text. Where the two bodies differ,
the text of Canvas comes down as it always did, and the report names the
comments that went with the old one (`lib/sync/lost-comments.js`).

A row an older release wrote has no such hash. An assignment and a discussion
gain it at the next run that writes, from the course-wide lists; for a page that
has not moved, which is otherwise never fetched, the first `sync`, `push` or
`pull` without `-m` reads it once (`lib/sync/legacy-markdown-hash.js`, upgrade
code that one line in `lib/sync/gather.js` registers, until 2.2). What it has to
tell the author goes with it: `note` there writes the lines, and
`cli/canvas/run.js` prints them under "Once after an update of Coursewright".

`local_hash` goes the other way, and for the mirror-image reason: a push records
the bytes it read and sent, plus the `title:` line it may add afterwards,
applied to those same bytes, and never a re-read of the file once Canvas has
answered. A save landing during the push would otherwise be recorded as pushed
and never go up. A pull hashes the bytes it wrote, and before it writes over a
file it hashes that file again and compares it with the gather's read (the
action's `readHash`), leaving one that moved since alone.

A file that travels as bytes, a bare item, the target of a file item or an
embedded one, is hashed over its bytes with CRLF folded to LF when there is no
NUL byte in it, which is how git tells a text from a binary (`createAssetHash`
in `lib/project/hash.js`). An SVG or a `.csv` that a Windows checkout or an
editor rewrote therefore reads as unchanged. The upload sends the bytes as they
are.

What a file is saved as, CRLF or LF and with or without a byte order mark,
changes nothing the engine reads from it: every JSON file of a project is parsed
through `parseJson` in `lib/text-form.js`, which drops the mark. One rule holds
for a write. A command that changes a file the author writes as well (a page, a
`_category_.json`, `course.config.yml`) keeps the form the file has. A file the
engine writes whole (a pulled page, `.canvas-sync.json`, the records `upgrade`
and `skills install` keep) gets LF and no mark, and so does a new file, except
the second half of a split, which takes the line endings of the first.

Neither hash reads an mtime, so both survive a `git clone`, which stamps every
file it checks out with the checkout time. An mtime-based comparison would read
a fresh clone as an entirely modified course.

One decision still reads an mtime, and only one: the `newest` tiebreak. It has
two timestamps to compare only for an item of an authored type where both hashes
moved. A module name renamed on both sides, a reference, and a text header reach
the same policy with nothing to compare, because Canvas keeps no timestamp on
any of them; each falls to local with a reason naming what is untimed rather
than blaming Canvas for bad data. A Canvas `updated_at` (a file's `modified_at`)
that is missing or unparseable gives it to local, and so does a tie, because of
the two possible mistakes pushing over a remote edit is the one git can undo.

### Which Canvas Item a Row Means

A row is matched to Canvas across the whole course, not within its module, so an
item dragged into another module in Canvas is still recognised as itself. The
module item id decides first, for every type, and only when the item it finds
holds the object the row names: the same type, and for a page, an assignment or
a discussion the same content id. One page can sit in two modules as two module
items, and only one of them is the row's. The content id is the fallback, for a
row that names no module item or a stale one, and it is taken only when it finds
one placement, or one in the module the row is tracked under. Anything else is
ambiguous. The row is then matched to nothing and decided about not at all: it
goes under "Needs a decision" with the modules that hold the candidates, the
candidates are not read as new on Canvas, and the module's order is left as it
is.

### The Publish State

An item says here whether it is published with a key: `published` in the
frontmatter of a markdown item, `customProps.published` in the `_category_.json`
of a subfolder, which is a text header on Canvas. A module has the same key in
the `_category_.json` of its folder. A file dropped into a folder without a
wrapper has nowhere to say it, so the `_category_.json` of its folder lists the
ones that are not published, under `customProps.unpublished_files`. Docusaurus
refuses a key it does not know in that file, except under `customProps`.
`lib/project/category-file.js` reads and writes both, one key at a time, and
`setFrontmatterKey` in `lib/convert/frontmatter.js` sets one line of a
frontmatter block.

A row without a recorded `published` is a pair nothing is known of: which side
was published or unpublished on purpose, nobody can say. Every row of a course
synced before the state was recorded is one, and so is a pair a run adopts after
`reset-sync-state`. For such a pair Canvas is the truth (`planPublishState` in
`lib/sync/plan.js`). `sync` and `pull` write the state it has into the file,
whatever the file said, and record it with that write; the report names each
file whose own key lost. `push`, which writes no file, leaves both sides as they
are and lists where they differ, and records the state only where they agree. No
run ever sends a publish state to Canvas for a pair without a recorded one, not
even along with a change to the item's content (`leavePublished` on the action).

With a recorded state it is a three-way merge of a boolean, apart from the
content. Two sides that differ cannot both differ from what was recorded, so
there is never a conflict: the side that moved wins, and the other follows. A
file follows by that one key (`publish-local-item`), Canvas by one request
(`publish-canvas-item`): a `PUT` of `module_item[published]`, which takes the
page, the assignment, the discussion or the file behind the item along, and is
one endpoint for every type, a link and a text header included. A file that does
not have the key says unpublished (`publishedHere`), so taking the line out
unpublishes. One whose frontmatter does not parse never gets this far: the
runner refuses the run before its first request (`refuseUnreadable` in
`cli/canvas/run.js`), or, with `-m`, warns about it when it is in a module the
run leaves alone. `push`, `pull` and `status` hold back the half that is not
theirs, as they do for content.

A name with a backslash anywhere under `course/` stops a run in the same place,
with `-m` too (`refuseBackslashNames`). `toPosixPath` makes a `/` of it on every
system, so no path of such a name would lead to the file, and the state would
get a key its own loader refuses. The gather looks for one first and then reads
nothing.

`published` is in no fingerprint. `hashItemText` leaves the line out of a file's
`local_hash`, and `canvasFingerprint` does not read the field, so a publish on
either side is no content change, starts no conversion of a body and leaves
nothing for a later edit to conflict with. A body without frontmatter, with an
empty block, and with a block that holds that line alone have one hash
(`dropFrontmatterKey` in `lib/convert/frontmatter.js`), so `publish` on a file
without frontmatter changes the publish state and nothing else. Up to
2.0.0-beta.1 it was in both, and until 2.2 `lib/sync/legacy-published-hash.js`,
upgrade code that one line in `lib/sync/gather.js` registers, gives the hashes
such a release recorded, so that the first run after an update sees no change in
them and records the new ones (`refresh-base-hash`).

A create gives the new object the state its file has. A page, an assignment and
a discussion take it in the request that makes them. A file is unpublished by
its lock (see [The Lock of a File](#the-lock-of-a-file)). Whatever else came out
the other way is set through the module item afterwards. The row is recorded in
between with the state Canvas has at that moment, so a run that stops there is
finished by the next, and when Canvas refuses the lock the item fails and gets
no module item. A quiz is in Canvas before its reference is, with a state of its
own, so placing one never publishes or unpublishes it: a `sync` writes the state
the quiz has into the file.

Canvas does not unpublish the course's front page, nor what students have
submitted to. Where its list says so (`unpublishable: false`) the planner plans
no request, in a `status` as well, and otherwise the refusal is caught
(`skipUnpublish` in `lib/sync/apply.js`), whether it comes as a 400, 403, 409 or
422 or as an answer that left the item published. Either way the item goes under
"Skipped" as `cannot-unpublish`, the file and the row keep what they had, and
the run exits non-zero, each time until the file says `published: true` again.

A module goes by the same rules, in `planPublishState` as well, with two actions
of its own (`publish-local-module`, `publish-canvas-module`). Canvas publishes
or unpublishes everything in a module along with it, unless the same request
says `module[skip_content_tags]=true`, so `updateModule` in
`lib/canvas/modules.js` never sends the one without the other: what is in the
module keeps the state it has. Canvas makes every module unpublished, whatever
the request says, so one that is to be published takes a second request, once
its row is recorded. A folder renamed by hand is a new module on Canvas, and
`planModuleCreate` gives that one the state of the module it stands in for,
merged with what the folder says.

There is no guard on uncommitted work around the write of the key. It changes
one line, in the text as it is on disk at that moment, and leaves the rest of
the file byte for byte as it was, so there is no work it could lose. And a
course outside git would otherwise never have its publish state settled. A
`_category_.json` that cannot be read decides nothing, for the folder it is in
and for the files without a wrapper beside it.

The list of unpublished files names each by its filename, so whatever renames,
moves or deletes such a file has to change the list too. The item and module
commands do so in `applyRenames` (`cli/course-changes.js`) and a run that
renumbers a module does it after the renames, both through
`carryUnpublishedFiles` in `lib/project/unpublished-files.js`. A file renamed by
hand leaves a name behind that no file has. Next to such a name, a file the sync
state does not know has no state anyone can tell: the run warns, and creates it
unpublished.

### The Lock of a File

On Canvas a file is open to students or locked, and that is the publish state of
every file item on it: publish the item and the file opens, lock the file and
the item reads as unpublished. A page that shows the file has no say in it. Four
rules decide what a run does to a lock, and the rest of this section is how the
engine keeps them.

1. **A lock that somebody else set stays.** Only the word of the author opens
   such a file (the first reason of rule 2). A lock is somebody else's unless
   the sync state proves that an unpublished file item of the course had set it.
2. **A run opens a file for one of two reasons.** Either it publishes a file
   item on it that the author publishes in this run: one that was on the file
   and whose `published` changed here, or a new one, unless no row named the
   file and somebody had locked it. Or the unpublished file items that had
   closed the file are off it, because this run took them off or somebody
   deleted them in Canvas, and a page students can see shows the file or a
   published file item comes to it.
3. **An upload changes no lock.** Canvas opens a file for some uploads. The next
   request then locks it, so students can open the file between those two
   requests and no longer. Where the run knows that a locked file with the same
   bytes is there, it sends nothing.
4. **In doubt the file stays closed, and the report says so.**

A `pull` writes nothing to Canvas, so it changes no lock at all.

Two file items can be for one binary, which is one file on Canvas with one lock.
When the plan would end with one of them published and another not, unpublished
wins (`settleSharedFiles` in `lib/sync/plan.js`): the file is closed with one
request, and `published: false` goes into the files of the others in the same
run. Without that rule the item written last decided, and the next run read its
state as a change somebody had made to the others in Canvas, so an unpublished
file item could be opened and marked published here for its place in the module
alone. The pass runs once the modules are planned, over the actions of both
sides, and lists each such item in the report. A `pull` writes that key as well:
what the item says here would otherwise be read as a publish that a push still
has to send, and no push sends it. A `push` keeps the file closed and writes
nothing here. It lists the item again on every run only while it would itself
open the file for it, which is while the item says `published: true` here and
the sync state has it as unpublished: a pair that was pushed that way, or an
item published here after the file was closed. Where the state has both items as
published and one is then set to `published: false`, the first push lists the
pair, and each later one reads the other item as unpublished in Canvas and
prints only "1 item unpublished on Canvas and published here" under "Left alone
in course/", until a `sync` writes that key or the files agree. An item that
stays on a file somebody renamed in Canvas is not one of them: the binary goes
up beside that file under its own name for the other item, so there are two
files, each with the lock of its own item.

A run with `-m` that leaves out an item on the file does not weigh the others:
the one outside may say `published: true` by now. It opens the file for none of
them and writes no `published: false` into a wrapper, and the row of each stays
at unpublished, so the next run that has them all reads every wrapper as the
word of the author. An item outside the run that is still to be made counts as
well when it does not say `published: true`, since the run that makes it closes
the file (`closesOnceMade`). It keeps a file closed that is closed now and
closes none that students can open. The report has one line for the file. An
item in the run that is unpublished here still closes the file, since rule 4
asks for that. The row of an item that was open keeps saying so, so the next
`sync -m` reads the lock as a change on Canvas and writes it into the wrappers
of its own module, as a full `sync` does into all of them.

Published together, such items take one request. Canvas publishes the others
with the first, since it opens their file, so the row of each says published and
nothing more is sent (`publishCanvasItem`).

Canvas publishes a file on its first upload, so the request after the upload of
one that is to be unpublished locks it (`lockUnpublished` in
`lib/sync/apply.js`), before a module item is made on it. That item reads as
unpublished by itself and takes no request for it. The state keeps that the file
is to be locked, as it does for any upload that opens a locked file
(`pending_locks`, at the end of this section). A file that was open before the
upload is not locked where the run is to leave the state as Canvas has it. Other
bytes uploaded under the name of a file replace it and keep its lock, which the
answer to the upload says (`locked`), so an unpublished file that is uploaded
again takes no second request. The same bytes uploaded again unlock it, and the
next request locks it again. One uploaded under another name is a new file to
Canvas, and is locked before its new module item is made. So students can open a
file that is to be unpublished for one request. That goes for a file that a page
earlier in the same run sends as well: where the plan holds an unpublished file
item for the binary, or the row of one says so, whoever uploads it locks it in
the next request (`closedByAnItem`), and the turn of the file item finds the
bytes there and the file locked. Where another file item on the binary is
published in this run, the lock is left to the turns of the two. An item that a
`push` closes on its new file (`closesAnother`, below) closes it whatever
another item says, and the one that uploads the bytes sees which file they went
to. When Canvas refuses that lock the page fails, and the file item asks for it
again in its own turn.

A lock that somebody sets in Canvas on the file of a published file item reads
as that item being unpublished there, and the item can go to another binary
before the two sides meet again. A `sync` takes the state along: it closes the
new file, writes `published: false` here in the same run, and names the file and
the item under "Locked on Canvas" (`carriesLock` on the action). A `push` cannot
write it here, and would close a file nobody locked, with every other file item
on it, against the word of each of them. So under a `push` a lock set in Canvas
closes the file it was set on and no other: the item takes the state of the file
it goes to (`leavesChangedFile` in `lib/sync/plan.js`, `takesLock` on the
action). A new file is open. One that is locked stays locked, by another file
item that is unpublished or by somebody in Canvas. For the latter the run asks
what is in the folder the binary goes to, as for a page, when the state does not
know the file there (`lockedInPlace`), and names the file it leaves locked. The
price is that a file item somebody unpublished in Canvas on purpose is open to
students again once the wrapper names another file. Where nothing proves that it
is another file the item stays closed: a binary of the same name in another
folder, a file that was renamed or got new contents in Canvas since the last
sync, and a file without a wrapper, which only gets another number. When the
upload then goes to another file after all, a `push` names that file and its
item under "Locked on Canvas" too, and the next `sync` writes `published: false`
here.

The file a published item goes to can be one somebody locked, also when its old
file was open. That lock stays, under a `push` and a `sync` alike (`heedsLock`
on the action, `lockStays` in `lib/sync/apply.js`): what the wrapper says was
said of the file it was on. The lock stays as well where the author sets the
item to `published: true` in the same edit that points it at the other file: the
publish planned for it is not made (`publishCanvasItem`), and the item opens the
file once it is published there, or once the author sets `published: true` again
after a sync. The bytes go up, the lock follows in the next request when the
upload opened the file, and the module item made on it reads as unpublished. A
`push` leaves the wrapper and the row at `published: true`, so that the next run
reads the lock as set in Canvas; a `sync` writes `published: false` into both at
the end of the run (`settleFoundLocks`), unless another file item the author
published in that run has opened the file. The same goes for an unpublished item
that somebody opened in Canvas: a `sync` takes that state along to a file that
is open, and on a locked one the item stays unpublished, there and here. So the
state from Canvas is written only at the end of the run (`takePublishState`),
when it is known what the item ended as. Either way the file is named with the
item under "Locked on Canvas, and left locked with a file item on it".

The locked file need not be there any more when the item comes to its binary.
Two file items that trade their binaries are each on the file the other one
comes to, so the locked one is moved aside (`clearPlace`), or left where it is
when the bytes go up in another folder, and it is deleted once its own item is
on another file. The same goes for an item of another module that takes the
binary of an item the author deleted, in a run that prunes. What goes up for
that binary is then a file Canvas never had, which it opens. The lock somebody
set is kept for the binary all the same (`lockOfPlace`, asked before the
upload): the new file is locked in the request after the upload (`lockForPlace`)
and named under the same title, with the item that is on it.

The locked file can outlast the run as well: it got the name of the binary its
own item goes to, or had that name already in another module, and that item
sends its bytes over it. Then the lock stays on that file, which has other
contents, and the contents that somebody had closed go up in a file of their
own, which is locked in the same way. So both are closed, and the two items on
them unpublished. Where the locked file does not outlast the run, a `push`
closes one file, the one its contents went to, and the other stays open with
what was open before: the cell `ctl Ot.` of the lock table
(`test/sync/lock-table.test.js`), which holds every trade to it by the bytes as
well. A `sync` closes both there too, because Canvas shows the item on the
locked file as unpublished and a sync takes that state on to the file the item
goes to. Which binary a locked file held when the run began is asked before the
first upload (`lockedBySomebody`), because nothing says it once its item is
written. Not so for a binary that was renamed by hand: its contents stay in the
locked file, and what has its old name now is another one, told by the size
(`takesItsContents`).

A run that is cut off between the move of the locked file and the upload leaves
the next one nothing to tell this by. So the row of the item that is to come to
the place says it from before the move until the item is written
(`locked_place`). A file item that no run has made yet has no row, so for such a
place the state says it by the path of the binary (`locked_places`), until what
goes up there is locked.

A new published file item opens a file of the course and not one of somebody
else (`newItemLeavesLock` in `lib/sync/apply.js`). The two are told apart by the
sync state as the run found it. A file that a row of an embedded file or of a
file item names is the course's own, whoever locked it, and a file item made for
it is the word of the author about that file. A locked file that no row names is
somebody else's: it was uploaded by hand, or `reset-sync-state` forgot it, and
the author may not know that it is there. The run finds it in the folder the
binary goes to (`foundLocked`), sends the binary over it, locks it again where
the same contents opened it, and leaves the item unpublished on Canvas, with the
row and the wrapper as for an item that went to a locked file. Its line in the
report says that the contents here went over it. Once a sync has written
`published: false` into the item, with `lock_found` on the row, publishing it is
a change of `published` like any other and opens the file. An item whose module
item is made again on a file that was locked since the last sync leaves that
lock as well, unless the author published it in the same run.

A lock that an unpublished file item had set is no such lock: once that item is
off the file (`closersGone`), the published one opens it, at the end of the run
when the other leaves after it. New contents that go over the file in the same
run change nothing in that: they give the file another id on Canvas, and the
lock on it is the one that item had set (`closersBefore`). While the other is
still on Canvas, because its file here is gone and no prune deleted it or
because Canvas refused the delete, the file stays locked, and the report names
that other item with the file (`closersOnFile`), where a lock with no such item
reads as somebody's in Canvas. The run that takes it off later does not open the
file: the published item came to it as it was, and no mark in the state says so.
That run names the file once more, with the item that is on it (`stillClosed`),
and publishing the item again opens it. A lock on the file the item stays on is
named in the same way when new bytes go over it, new contents or a binary of the
same name in another folder: the gather read that file, so it takes no request.
For an item that goes to another file the run asks Canvas before its upload: the
file the item is on, the one it goes to, and what is in the folder it goes to
when the state does not know that one.

The other way round, a file that somebody opened in Canvas under an unpublished
file item, or that a published one on the same file opened, stays open when a
`push` moves that item, and the file the item goes to is closed: a `push` opens
a file for what the item says here only. A published file item that is on that
file is closed with it, so the two are one of the pairs above (`closesItsNext`
in `lib/sync/plan.js`) and the report names both. Where the plan cannot tell
that it is another file, because somebody renamed the old one in Canvas as well
or no sync recorded a state of the item, the upload can: bytes that replaced
nothing under the name of the old file went to another one, and the request
after the upload closes it (`closesAnother` on the action). A binary of the same
name in another folder is no other file to Canvas. It replaces the one the item
is on, which stays as somebody set it. A `sync` takes that state along as well,
and writes `published: true` here, unless the file the item goes to is locked.

The engine cannot heed a lock that Canvas does not show. A `PUT` of
`locked: true` on a file that is locked moves neither `updated_at` nor
`modified_at` (measured on two files on 1 January 2027), so a colleague who
locks a file that an unpublished file item here has closed leaves nothing to
read. The lock counts as that item's, and the run that takes the item off opens
the file by the second reason of rule 2 (decision 104). The author sees it in
the preview, under "Would unlock on Canvas".

An embedded file has no `published` of its own, yet it can be locked: by hand in
Canvas, or by an unpublished file item on the same Canvas file. The lock stays
when that item is deleted, goes with its module, is taken out of its module or
goes to another file, and new bytes uploaded over a locked file are locked too.
The run that takes such an item off opens the file, when a page students can see
shows it. The four writes that take a file item from its file note the file as
their own (`perhapsLocked`), when the state says that the item was unpublished
at the last sync and had closed the file (`lockWasOf`). A file that was open
then was locked by somebody since. One that was locked before the item was
unpublished is somebody's as well: a `sync` writes `published: false` into an
item whose file was locked in Canvas, or that came to such a file, and an
unpublished item can be made on one. The row says so with `lock_found`
(`noteFoundLock`), and only a run that publishes the item, or locks a file for
it, takes that away. So a file whose item somebody unpublished in Canvas stays
locked too when that item goes, since Canvas has one state for the two. So does
a run that drops the row of a file item Canvas no longer has, when the row says
`published: false` and nothing of a lock it found: somebody deleted the item, or
its module, in Canvas, which leaves the lock, and the row is the proof that the
lock was the item's (`noteItemGoneOnCanvas`). With another state in the row the
file is only named when it is locked.

A `pull` drops such rows too and changes nothing on Canvas, so it names the file
under "Locked on Canvas" and leaves it to be published by hand: once the row is
gone, no later run can tell whose lock it was. Its dry run names the file as
well, under "Locked on Canvas, and would be left locked", and says that a `push`
or a `sync` in its place would unlock it: the preview of a pull is played
through like the others, with nothing to write to Canvas. In a `push` or a
`sync`, at the end of the run, `unlockEmbeddedFiles` in `lib/sync/apply.js`
unlocks those, with a `PUT` of `locked: false`. Which pages students can see is
`shownToStudents` in `lib/sync/gather.js`, which asks `hidesItem` in
`lib/project/visibility.js` of each page, assignment and discussion: one that is
published, in a module that is. A file item keeps the lock wherever it is: in
the sync state, or in Canvas without a row, made by a colleague or not adopted
yet, and also in a module `-m` left out. So does an unpublished file item here
that stands for the same binary (`closedHere`) while its row names another file
on Canvas, or while it has no row because the run could not make it. A binary
has two files on Canvas once a recorded id answered with another file and the
file item went to a place of its own. A file whose last link is gone stays
locked as well, and so does one that only an unpublished page shows, so that
nobody finds it open in the Files area. That last one is named under "Locked on
Canvas, and left locked" by the run that took the item away (`nameHiddenLocks`,
from `shownHidden` in `lib/sync/gather.js`), because the run that publishes the
page reads no file and would say nothing.

Between the request that takes the item off and the one that opens the file, the
row that said whose lock it is goes to another file or goes altogether. So the
state has the file under `pending_unlocks` (`markUnlock`), from before the item
is taken off until the end of the run has judged the file (`settleUnlocks`),
with the `updated_at` the file had. An unlock moves that date, and so does the
lock of an open file, but the delete of a module item does not. The next `push`
or `sync` after a run that was cut off, whatever module it is for, reads the
file with the gather, one request for each mark (`planPendingUnlocks` in
`lib/sync/plan.js`), and judges it at its end by the same rules. A file with
another date, or a mark without one, may have been locked by somebody since: it
stays closed and is named under "Locked on Canvas, and left locked". One other
date is not somebody's: Canvas itself moves `updated_at` in the seconds after an
upload and leaves `modified_at`. Two such moves were measured on 1 January 2027,
the last one twelve seconds after the upload. So the date of the mark and the
one of the file may differ when both are within thirty seconds of the
`modified_at` the file has (`isUntouched`). What a person does to the lock in
those seconds is taken for Canvas's own. It is the only place where a moved
`updated_at` of a file is read as somebody's hand: whether its contents changed
goes by `modified_at`. A mark goes when the file was judged, is open or is gone.
It stays when Canvas refused the unlock and while a module item an earlier run
left (`left_item`) is still on the file. Only a file that a page here shows gets
one. A `pull` keeps it and says nothing.

A mark made for a file item that was deleted in Canvas has no date at first: the
gather reads no file that no module item names, and the run asks for this one
only at its end. When the unlock is refused then, the mark takes the date the
file had in that answer (`redate`), so the next run opens it. When the read
itself is refused there is no date to go by: the mark goes, and the line under
"Skipped" says that Canvas would not say whether the file is still locked and
that no later run opens it.

Where the author publishes one file item on a file in the run that prunes
another from it, the one that goes is taken off first and the publish follows
(`rankIn` in `lib/sync/plan.js`), although deletes come last otherwise. Canvas
publishes every item on a file that opens, so the other order showed students
the item that was on its way out until its delete. In between, the file is
closed and the row of the published item still says unpublished, so a run that
is cut off there leaves the publish to the next one. An item that goes with its
whole module goes with the module, at the end: its file opens before that.

The report lists what was unlocked under "Unlocked on Canvas". When Canvas
refuses, or would not list a module that may hold a file item, the file is under
"Skipped" as `file-locked`, the run exits non-zero and the next one tries again,
but for the one case above. A dry run and `status` announce it under "Would
unlock on Canvas". A file that the publishing of a file item opens is under
"Opened on Canvas for a published file item here" (`noteOpened`), from what the
gather read of the file: one that was open is not named. A line about a file
whose closing item is off it ends in that item (`nameClosers`, by its path when
the run began).

Every line about the lock of a file has a preview, so that a dry run, `status`
and the run name the same files for the same plan. `foreseeLocks` in
`lib/sync/apply.js` carries the plan out with the functions that carry it out in
a run, as far as it is about files: the uploads of the pages, the file items,
and what puts one on a file or takes one off. It does so on a copy of the sync
state and on a stand-in for Canvas (`lib/sync/rehearsal.js`), which reads the
real course and keeps every write to itself, and the end of the run then judges
what is left. It answers a write as Canvas was measured to, down to the name
with a number that a file gets when it moves to where its own is taken, also
when the list that says so is read after the move (`nameNow`). A file item that
is new from Canvas is played through as well (`rehearseFromCanvas`): where its
file would go beside another one of its name, the uploads after it find it in
their way, as in the run. Nothing is written here either, so what it would write
is kept in `ctx.rehearses.written`, where `textOf` looks first. One thing that
the run asks at its end a preview does not: which folder a file is in that an
item took from another module (`nameOtherFolders`). `foreseeOtherFolders` says
it by another file of the course in that folder. So a rule about a lock is
written once, and a function that a preview goes through makes its requests
about files by `ctx.canvas`, never by the functions of `lib/canvas/` themselves.
`test/sync/lock-lines.test.js` holds the three together for each line, and the
fuzz test of the locks a dry run and its run on every seed, in what they say of
a lock and in what they ask Canvas.

A preview asks Canvas what the run asks before its writes: the file behind each
binary that goes up, a file whose item is gone on Canvas, and what is in a
folder where the run asks that. What only the answer to a write shows it cannot
say: the id of a file that is still to be made, and that Canvas refuses a lock.
One read it leaves to the run: the download of a locked file of the same size,
which says whether the contents here are on it already (`hasBytes`).
`foreseeLocks` then plays the plan through twice, once for each answer. What is
said both times is said as it is, and what is said once ends in the condition,
"if that file has other contents than here". When Canvas will not show it a
file, it says that it could not ask, and nothing about the lock. An item that a
run would refuse, or that fails on a file here, stops there in a preview as it
does in a run (`refused`). The runner then takes it out of what the preview
counts, names it below the report as an error that the run would meet, with the
run's reason, and exits 1 as the run does. The sections about a lock are printed
under `--quiet` as well, since what students can open is no detail of a run.

One locked file does not keep its bytes: the file of a page that somebody gave
another name in Canvas. A file under another name is taken for somebody's own,
so the run leaves it as it is, lock and all, and the binary goes up beside it
under its own name, as a file that nothing closes. No lock changed, but the page
shows a file students can open where it showed one they could not, so the run
names both files under "Open on Canvas beside a file somebody renamed and locked
there" (`noteBesideRenamed`, decision 59). It does not lock the new file:
nothing here says it should be closed, and the old lock was set on a file that
is no longer the course's. No run after the one that sends the file says so; a
preview of that one does, under "Would be open on Canvas beside a file somebody
renamed and locked there".

Any other locked file is left locked, new bytes and all. Somebody may have
locked it in Canvas on purpose, as with solutions a page links to before the
deadline, and a lock that an earlier run left behind reads the same. A file left
locked by mistake is seen and set right in Canvas in a minute, and one opened by
mistake is not. Where a page students can see shows such a file and the answer
to an upload says it is locked, the report names it under "Locked on Canvas",
with the page. That is no failure and costs no request, so a locked file that no
run uploads is not found. An upload of a file that an unpublished file item here
closes is named too, with each item that says `published: false`
(`nameClosedUploads`), and not with one that is closed along with those: the
counts of the report read as contents that students have. It has a heading of
its own, "Locked on Canvas for an unpublished file item", because the run stands
behind that lock and only found the other. A file that is open under such a file
item is named under "Open on Canvas with an unpublished file item here"
(`leftOpen`), on a page or not. Somebody opened it in Canvas, and that state is
weighed as that of any item: a `push` leaves it and says so, a `sync` and a
`pull` write `published: true` here. A run that makes the module item of such a
file has no item to read the state from yet, so it leaves the file as it is and
the next `sync` takes the state.

The same bytes uploaded again do the opposite: Canvas keeps the id of the file
and unlocks it, whatever locked it. Within one run a file goes up once
(`sentAlready`). A page sends bytes Canvas already has whenever the state knows
less than Canvas holds: after an interrupted run, and with a row that is lost. A
new file item on a file that a page already embeds sends them too when the state
does not prove that Canvas has them.

Before it sends them over a file that it knows to be locked, the run compares
the two (`lockedWith`): a file of the same size is downloaded, and with the same
bytes in it nothing goes up. It knows of the lock from what it asks anyway: the
file a row names, and the files in the folder the upload goes to, which it asks
for once for a page or a new file item whose place on Canvas no row knows. The
download is one request, and only in a run that would otherwise send that file.
A new file item that says `published: false` asks the same as a published one
does (decision 60). It closes its file whatever that was, so the answer changes
nothing about where it ends, but a colleague's locked file with the same bytes
was open from the upload to the lock after it. An unpublished item that has a
row and goes to a binary no row knows asks for the same reason (decision 72).
When Canvas will not answer, the item is not sent and fails with that reason. So
does an item that the author publishes in the same run: the file somebody locked
in its new place stays locked (decision 74).

Where the bytes do go up and Canvas opens the file, for a page and for a file
item alike the next request locks the file again, with a `PUT` of `locked: true`
(`keepLocked`), whether a file item is on it or somebody locked it in Canvas. A
module item made on a locked file reads as unpublished, so one that is to be
unpublished takes no request of its own, and a new one whose file says
`published: true` is published afterwards, which opens the file. Until the lock
is back, the rows of the file items on it say published, so a run that stops
there leaves a state the next run reads as still to unpublish, and a request
Canvas refuses fails the page or the file item. An item on its way to another
file is not among them: the file its row names stays as it is, so the row does
too, until the save that puts it on the other one (`mayComeOpen`). A run that
goes on after such a failure asks Canvas for the file, and the rows say
unpublished again when it is locked (`settleHalfway`).

No row says anything of a lock that somebody set, so the state has the file
itself under `pending_locks` (`markLock`), from before the upload of a file that
was locked and until the lock is back. Neither does a row that recorded no
publish state, so the mark is made for every locked file, whatever its rows say,
and also when Canvas gave the file to the gather and not to the upload. As long
as it is there the planner reads the file items on that file as unpublished
(`closePending` in `lib/sync/plan.js`): Canvas says published because of the
upload, and a `sync` or a `pull` would otherwise write that here. The next
`push` or `sync`, whatever module it is for, asks Canvas for that file first
and, when it is open, locks it before it writes anything else
(`planPendingLocks` in `lib/sync/plan.js`, `lockAgain` in `lib/sync/apply.js`).
It names the file under "Locked on Canvas after all", unless it opens the file
again later on, for a file item or for a page (`takenOffAgain`). A dry run and
`status` announce it, and a `pull` leaves it. The mark goes when the file is
locked, by a run or by hand, when it is gone, and when a run publishes a file
item on it, which is the author's word. Somebody who opens the file in Canvas
before that next run cannot be told from the upload that opened it, so the run
closes it once more and says so. The date the upload moved goes into the rows of
those file items (`recordFileFacts`), which would otherwise read as changed on
Canvas.

A file that is new on Canvas has no id until the answer to its upload is in, and
Canvas opens it to students as it arrives. So when an unpublished file item here
closes the binary, the state has the place the upload goes to under
`unanswered_uploads` (`uploadToClose`), from before the upload until its answer:
the name and the folder, which is all that Canvas knows the file by until then,
and the hash of the bytes. When the answer is lost, or the run ends before it,
the run says that the file may be open, and the next `push` or `sync`, whatever
module it is for, asks what is in that folder (`filesInPlace`) and locks the
file it finds there under that name (`lockUnanswered`), before it writes
anything else. It names the file under "Locked on Canvas after all". Nothing
there means that the upload never arrived, and the mark goes without a word; so
it does when the file is locked, and when the run publishes a file item on that
binary. A file somebody put there under that name in between cannot be told from
the one the upload left, so the run locks it and says so. Bytes that go over a
file Canvas already has get no such mark: when their answer is lost, that file
is as open or as locked as it was. A command that renames the file, its item or
its module carries the mark to the new path (`moveUploadMarks` in
`lib/sync/state.js`) and leaves the place in it, which is where the upload went.
So a published item whose file goes up to its new place does not take the mark
away (`isSentTo`): the next run still locks the first file.

That run also has to say whose the first file is, as no row names it and the
binary goes to another place by now, or nowhere (`keepUnanswered`). It downloads
the file and compares it with the hash in the mark. With the bytes that were
sent it is the course's own. When the binary has kept its name and its bytes, as
after `rename-module`, the item takes that file and nothing goes up again
(`earlierUpload`). Otherwise the file is one an item went away from: it gets a
mark in `left_files`, so the next run and `status` list it and `--prune-canvas`
deletes it. With other bytes, or with a mark of an older release, which has no
hash, somebody may have put the file there: it stays, locked, and this run names
it for the last time.

An unpublished item that goes up to its new place has a mark of its own to make,
under the same path. When the first file could not be locked in that run, its
mark is kept under the path the file went to (`keepEarlierUpload`), so that the
next run still looks for it.

To lock a file again takes knowing that it was locked: from the file its row
named, read before the upload, or from a file item Canvas listed on it. A file
that neither names can be on Canvas all the same, uploaded and locked there by
hand or forgotten by `reset-sync-state`. So before a page sends a file whose
place the state does not know, the run asks what is in the folder it goes to
(`lockedInPlace`). When Canvas will not say, such a file is not sent and the
page that embeds it fails, as when Canvas will not say what is in the place a
file goes to: the upload could open a file somebody locked, and the next run
asks again. A file item that goes to another file asks the same, whatever it
says, and so does a new one, when no row names a file for its binary. A
published one leaves a locked file locked. An unpublished one locks its file
after the upload whether or not the file was locked before, and asks so as not
to send a locked file the bytes it has.

The same list says that an open file is in that place which no row names: a
colleague's own, that the upload is to replace (`openInPlace`, decision 105). No
lock is at stake, so the upload goes ahead. The report names the file with the
id it had (`nameNamesakes`), as it names a locked one: in the line about its
lock where it has one, and under "A file of that name was on Canvas already"
otherwise. A preview knows the size of an open file and not its bytes, so at the
same size its line hangs on that.

The question is about one folder, so the folder answers it and not the course
(decision 75, `filesInPlace`): one request to find the folder by its path, and
its list, one request for every hundred files in it. Each folder is asked once a
run, and one that is not on Canvas yet has no list to read. The first page of
the course's own list goes before that. In a course of up to a hundred files it
is the whole list, and answers for every folder in one request, with one more to
find the folder when a locked file of that name is in it, or an open one that no
row names. In a larger one it says how many pages there are, and the run reads
on where the rest takes no more requests than the folders still to ask, counted
at two each (`foldersToAsk`): a first push that brings forty modules with a file
each into a course with 3,000 files reads its thirty-one pages. Where Canvas
does not say how many pages there are, the run reads on for more than ten
folders.

So these are the runs that ask it, and no other does
(`test/sync/files-list.test.js`):

- a `push` or a `sync` in which a page sends a file whose place the state does
  not know: a new one, which no page has sent and no file item here is for, or
  one whose row names a file that is gone, was replaced in Canvas or has another
  name there. A new one for a file item that is still on another file, because
  the same run takes it to this one, is asked about as well;
- a `push` or a `sync` that takes a file item to such a file. The file of an
  item whose wrapper is gone here is one of those;
- a `push` or a `sync` that makes a file item for a binary the state does not
  know, which includes the first one of a course with such an item;
- the first `push` or `sync` after an upload without an answer
  (`lockUnanswered`);
- a dry run or a `status` before one of those four, since they name a file that
  would stay locked.

### Adoption, Not Duplication

Under a pinned direction, `planAdoptions` pairs the items neither side has a
base row for by type and title, so a Canvas object already sitting in the module
is claimed by the local file that matches it rather than copied beside it. Types
have to match exactly. A local page does not adopt a Canvas assignment of the
same name: that is a conversion, and this tool cannot do one. The title as it is
written is compared first, then without its case and with an accented letter as
one character, so two titles that differ only in that each find their own item
(`lib/sync/pair-names.js`, which pairs modules and renamed files as well). A
title carried by two items on either side is ambiguous, so nothing is adopted
for it and the report names them. Everything else in the module is left exactly
where it is: a quiz you placed by hand, a page that is not in your repository,
an LTI link. See
[Push reconciles a module's item list](limitations.md#push-reconciles-a-modules-item-list)
for what that means item by item.

Text headers are ordinary items here. They carry a `sub_header` fingerprint over
their title and indent (`subHeaderHash` in `gather.js`), so one added in Canvas
is adopted or left alone by the same rules as anything else; the set is never
regenerated wholesale from your subfolder names.

### Asking Without Blocking

The planner never prompts and never touches the network, and `--conflict ask` is
not an exception to that. A conflict it may not settle on its own lands in
`pending.conflicts` and produces no action; the command asks the author and then
calls `plan()` a second time with the answer in `policy.resolved`. The same goes
for a contested order, keyed by module folder, for a probable rename, keyed by
the path it came from, and for a file whose Canvas version holds an element no
pull writes (`guardLosses`), keyed by its path. The words of that question and
of the skip are `lossesSaid` in `lib/sync/losses.js`, which also says whether
the file here has the element (`markupIn`). That last one can follow from a
conflict given to Canvas, so the runner goes round twice. Each command names the
questions it puts (`asks` in `cli/canvas/run.js`): `sync` all four, `pull` the
last.

A fifth question is put by `sync` and by `push`, which puts none of those four:
whether a new file takes a page that is still on Canvas in no module
(`pending.outside`, under [Prune Semantics](#prune-semantics) above). It is also
the one place where a plan sends the runner back to Canvas, for the object that
no module lists: the planner still makes no request, it names the object, and
the runner plans again with what Canvas said (`planned` in `runCommand`).

Apart from that one request, re-planning is free, because nothing is fetched
again. It also means the answer is applied to the same course it was asked
about, rather than to a state that moved on while the terminal waited.

### What a Run Writes into Your Tree

Pull writes files, and it never renames them. A Canvas title lands in the file's
frontmatter as `title:`, a Canvas module name lands in the folder's
`_category_.json`, and the filename stays as you left it. An item new on Canvas
is written into the folder the module is bound to in `.canvas-sync.json`, and
under a text header the state already tracks into that header's own subfolder,
so a module or header renamed on either side never gains a second folder. Where
that subfolder was deleted here, it comes back as it was: under its old number,
with the header's title in a `_category_.json` and with the row it had
(`restoreFolders`). A prune then leaves the header alone, and what else was in
the folder stays deleted. The one thing that still moves is the numeric prefix,
which _is_ the local order: a Canvas-side reorder is a `reorder-local-module`,
and it renames through temporary names one depth at a time, because a reorder
routinely moves two files into each other's slots. An item new on Canvas takes
its Canvas slot in the same run: it is written under a free number and moved
into place by that reorder, with the files after it renumbered to make room, so
a module whose order nobody changed can still be renumbered by a pull. An item
appended at the end, or one that fits between gapped numbers, renames nothing.
No file is given the path of a row that has lost its file, because the path is
the key of the row: while the old item is still on Canvas, or its file goes in
the same run, the next number is used instead (`leftoverRows`). The row of an
item that is gone on both sides is free. An item new on Canvas that lands on its
path replaces it (`replacesRow`), and the run plans no `drop-base-row` for it.
`plan.js` has eight local action types in total: create, update and delete for
an item, the same three for a module, that reorder, and the one key that is an
item's [publish state](#the-publish-state). No local move and no local rename
among them.

Push writes to Canvas, and the only thing it ever puts into a file is a `title:`
line, spliced in as text on an item it created or adopted that declares none. No
file is given a `canvas_id`, ever: identity lives in `.canvas-sync.json`, and
because `canvas_id` counts as a Canvas-owned frontmatter key, a stale one is
dropped on the next pull.

Push still makes a second pass for links. An item whose markdown links to a page
this run had not created yet is pushed with that link unresolved, and
`resolvePendingLinks` rewrites it once everything exists, re-recording the
fingerprint, because a row describing the unresolved version would have every
later sync see a Canvas-side change nobody made. It comes after the reorders of
the run, so it asks where they left the item. A link to what only the website
has a page for (the home page, a page behind a symbolic link) is not waited for:
no run makes an item of it, so the page is written once. Until the second write
is in, the row has `relink` (`noteUnresolved`), and a run that ends in between
leaves it there, so the next `push` or `sync` sends the page again. It stays as
well when Canvas refused the second write, or refused the item the page links
to. A page whose link leads to nothing here, or into a module that a `-m` run
leaves out, is not waited for.

The run that makes that item later is no run of the page, which did not change.
So an item that gets its address on Canvas has `relink` put on the row of every
page, assignment and discussion here that links to it (`markLinkers`), in the
save that records the address. A definition that nothing uses is no link, and a
link to another file than a markdown one has the address of that file, which its
page sent itself (`linkedItems`). One the run is still to write loses the mark
with that write, and one it wrote before loses it in the second pass. What keeps
it was no part of the run: the run names it, and the next `push` or `sync` sends
it, as the planner decides. The same holds for an item that a push found gone on
Canvas and made again, which has another address there than the pages that link
to it were written with.

### Refusals

A refusal is not a failure of the tool; it is the tool declining to destroy
something. Three of them matter:

- **Uncommitted local work.** `guardDirty` refuses any write but that of the
  publish state into the working tree over a file `git status` reports as
  modified, untracked or ignored, because none of the three has a copy in git.
  The report tells the last apart (`git-ignored` beside `git-dirty`), since no
  commit settles it. An ignored file an operating system leaves behind
  (`.DS_Store`, `Thumbs.db`) does not count, or it would keep every folder it is
  in from being pruned. Where git cannot answer at all (outside a checkout, or
  wherever `git` will not run) every file already on disk reads as dirty and a
  pull writes nothing. `pull --force` is the one lever that switches the guard
  off, for overwrites and deletes alike, and it asks first whenever there is a
  guarded file for it to override.
- **A module that cannot be reconciled.** `detectCollisions`, above.
- **An item that cannot be placed.** A `quiz` whose title matches no quiz in the
  course throws, and so does one whose title matches two. Neither is skipped.

A refusal costs that item or that module and nothing else. The run carries on
with the rest, lists what it refused and why, and exits non-zero.

The other runs that exit non-zero are those that could not do what they were
asked: a side with no module in it (`reportEmptySide`), a prune with nobody to
ask, and a course-wide list Canvas would not give, which `gatherCanvas` hands
over as `failedLists`. `runCommand` in `cli/canvas/run.js` holds the rule. Under
`--quiet` the report is not printed, so the runner sends thirteen of its
sections to stderr (`quietSections` in `cli/canvas/report.js`): "Skipped" and
"Refused", so that a run that fails on an entry there still says why, and
"Unlocked on Canvas", "Open on Canvas with an unpublished file item here" and
the three that start with "Locked on Canvas", which fail nothing and say what
students can open since, or cannot. Another four, "Comments not brought back
(Canvas keeps none)", "Orphaned on Canvas (left there, as somebody renamed,
replaced or locked it)", "Left on Canvas (renamed there while a file item was on
it)" and "Open on Canvas beside a file somebody renamed and locked there", are
there because no later run says it. The last two hold a question that a run
without a terminal could not ask, "Possible renames awaiting an answer" and
"Still on Canvas, in no module": the run exits 0, and every later one would hold
the same question without a word.

## Link Resolution

Bidirectional link resolution happens in `lib/convert/link-resolver.js`:

**Push (relative -> Canvas URL):**

- Input: `../02-setup/01-install.md#requirements`
- Resolves via: sync state maps relative path to canvas_id
- Output: `/courses/12345/pages/install#requirements`

**Pull (Canvas URL -> relative):**

- Input: `/courses/12345/pages/install#requirements`
- Resolves via: reverse map from canvas_id to relative path
- Output: `../02-setup/01-install.md#requirements`

`NOT_LOCAL` in `lib/paths/address.js` is the one rule for what names no file of
the course: an address with a scheme or a host, and a bare anchor. The link
resolver, the scan for embedded files, `validate`, `check-links`, a rename and
the exports ask it before they look for a file.

Fragment identifiers (`#section`) are preserved in both directions, a file's
`#page=3` included. A query is dropped: on the site it means something to the
site, and Canvas writes its own behind an address. External URLs and
fragment-only links pass through unchanged.

`pathOf` in `lib/paths/address.js` says which path an address names, and
everything that resolves one asks it, the site's plugin, `validate` and the
exports included: the query and the fragment off, `%20` a space, as the site
build reads it. An escape that does not decode is left as it is, and `validate`
reports it, because the build stops on one. `addressOf` is the way back, for the
address a pull writes. A `file_ref` is a path and no address, so nothing in it
is decoded, and a backslash in it stands between folders on every system. Each
reader of one in the sync goes through `lib/paths/file-ref.js`, whether it wants
the path under `course/` or the file on this disk.

The address a link goes up as depends on the kind of item it names
(`canvasItemUrl`):

- A page, an assignment, a discussion or a quiz: the item's own page, as above.
- A file item: the file's preview, `/courses/12345/files/600/preview`.
- An external URL or an external tool: its module item,
  `/courses/12345/modules/items/93`, because the module item is all Canvas holds
  for one.
- Any other kind: no address. The link stays as written and the push warns,
  naming the link and the kind. Every unknown kind used to fall back to the page
  shape, which sent a link to a file item or an external tool to `/pages/<id>`,
  a dead link or another page entirely.

The reverse map holds each of those addresses, and every row's module item URL
as well, so a link written in Canvas to `/modules/items/<id>` pulls back as a
link to the file. A file URL in any of its forms (`/files/600`,
`/files/600/download`, `/files/600/preview`) pulls back as a link to the file
item's wrapper when it is one; a link (not an embed) to a file item's bytes is
therefore not downloaded into `_files/` a second time.

On pull, a link's host is checked before its path. A Canvas path names an item
only on its own instance: `/courses/12345/pages/install` on another Canvas host
is a different course's page that happens to share the numbers. An absolute or
protocol-relative link whose origin is not the configured instance's
(`CANVAS_API_URL`, or the state's `canvas_base_url`) is left exactly as Canvas
has it, and so is a file URL on another host: it is neither resolved to a local
file nor downloaded, because its id names a file on that other instance.

The relative links themselves are kept right by the relinker, which runs on the
local side only. Every command that renames or moves an item, renumbering
included, ends in `applyRenames` (`cli/course-changes.js`), which first hands
the batches to every course-change listener and then to `relinkCourse`
(`lib/convert/relink-files.js`). The one listener is Canvas's
(`syncStateListener` in `cli/canvas/sync-renames.js`): it loads the sync state
once, gives up the row of a deleted entry that the renumber slid a sibling onto,
re-keys the rest with `recordRenames`, and saves once, so a command writes the
state at most once and the commands themselves never touch it. The relinker
walks every `*.md` under `course/` and the TOC files, works out where each file
was from the batches, and respells any link whose target or starting folder
moved; the pure respelling lives in `lib/convert/relink.js`. In HTML it follows
what `FOLLOWED` in `lib/convert/html-addresses.js` lists, every address whose
file a push sends or the website takes along. It reads nothing from
`.canvas-sync.json`, so a course that has never been pushed is relinked the same
way. For a command that removes a file, `findLinksTo` uses the same link
matching to report what still points at it, before the relink runs.
`applyRenames` makes that report itself, after the listeners: both walks read
the whole course and can end a run, and by then the sync state has to match the
files that moved.

The sync engine renames files in one place, `reorder-local-module`, when Canvas
wins a module's order, and it relinks there too. `reorderLocalModule` in
`lib/sync/apply.js` records each depth level's renames in the state as one
batch, since a child's new path is spelt in its parent's new terms, and hands
the batches to `relinkCourse` in a single walk at the end of the action, with
the run's own logger. A page written by an earlier action in the same run had
its links resolved against the state before the renumber, so the relink respells
them, and its row's `local_hash` is re-recorded because the file holds nothing
the author wrote. Every other relinked page keeps its old hash and reads as a
local change, so the next sync pushes it. A relink that fails warns and leaves
the reorder standing. `status` and `--dry-run` never call `applyPlan`, so they
neither rename nor relink.

The deletes of a run come after its reorders, and the plan names what they
delete by the path it had before. So the executor asks, for each action, where
the reorders of the run have put that path (`whereItIsNow`): a file pruned out
of a subfolder that has just gone from `02-theory` to `03-theory` is deleted in
`03-theory`. What the executor hands back names a path as the plan does, with
the renames of the run beside it (`renames`), and the report writes each path as
the run left it, the old one in brackets where the two differ:
`01-intro/03-theory/02-page.md (was 01-intro/02-theory/01-page.md)`. That goes
for every entry on an item, applied, kept, skipped or failed (`pathsAfter` in
`cli/canvas/report.js`). A local file that turns out to be gone already loses
its row and is not counted as deleted. It stands under "Gone on both sides",
apart from "Orphaned locally", whose advice (the prune flag, or taking the entry
out of the sync state) is for a file that is there.

## Content Conversion

**Markdown to HTML** (`lib/convert/markdown-to-html.js`):

- Strips YAML frontmatter
- Uses `marked` with GFM extensions
- `marked-alert` handles `> [!NOTE]` etc., and knows a marker by its kind in
  capitals. A marker in another case, `[!note]`, and `[!ATTENTION]`, this
  project's spelling of GitHub's `[!CAUTION]`, are handed to it in that form, in
  the tokens of the quote and never in the text of the page: a lesson that
  documents the alert syntax keeps saying what its author wrote. `alertKindOf`
  (`lib/convert/alert-icons.js`) says which markers there are, to the website's
  plugin and to the exports as well
- Custom renderer produces inline-styled alert HTML with Canvas-hosted SVG
  icons. The icon is decorative and carries an empty `alt`: the alert's title
  says the same thing in words, right beside it
- An `<a href>` and an `<img src>` written as HTML are resolved like a link and
  an image in markdown. `lib/convert/html-addresses.js` finds the two in text,
  and everything that reads the links of a page asks it: the push, the uploads
  and the sweep of unused files (`extractFileReferences`), a rename,
  `npx coursewright validate` and `check-links`. Each address in the `srcset` of
  an `<img>` counts as one more image, and its descriptor (`2x`, `480w`) stays
  (`mapSrcset`). So does each in the `srcset` of a `<source>` for the push, the
  uploads, the sweep and a rename (`SENT`): Canvas keeps one that holds a full
  address and drops one that holds a relative one. A page that was sent before a
  push resolved those is not sent again for it: the gather leaves a file out of
  what the page embeds when a `<source>` alone names it and no row of the sync
  state has its name. The rest of the tag stays as it is written
- Custom table renderers style a pipe table inline, from the theme's
  `--cw-border` and `--cw-surface-subtle`: collapsed borders, a border and
  padding on every cell, a filled header row with a heavier rule under it, and a
  stripe on every second body row, which is what the preview site draws from the
  same two tokens. Column alignment stays the `align` attribute `marked` already
  emits and never becomes a `text-align` in the style, because a pull reads
  either one as the column's alignment and would write a `:---` under every
  column of a table nobody aligned
- Custom link/image renderers resolve internal references
- Every outside value the converter interpolates is HTML-escaped, in an
  attribute and in element content alike. A `"` or a `<` in a filename would
  otherwise end the attribute early; a `&` in a query string starts an entity.
  The alert title is the content case: it comes from a `labels:` override in
  `course.config.yml`, and raw it could open a tag. One escaper serves both
  positions, because the characters an attribute needs are a superset of what
  content needs
- A value that came out of a markdown token is entity-decoded before it is
  escaped, because `marked` hands the renderer a link destination, an image's
  alt text and either one's title as raw source text: `?a=1&b=2` and
  `?a=1&amp;b=2` are the same URL to CommonMark, and both reach Canvas as the
  one attribute value that resolves back to `?a=1&b=2`. Without the decode,
  Canvas would serve a query parameter named `amp;b`. The address of a link or
  an image is decoded as the website's parser reads one, with every name HTML
  has (`addressAsRead`): `caf&eacute;.png` is `café.png`. An alt text, a title
  and a bare address (`<https://…>`) are decoded for the five entities the
  escaper produces and for numeric references only; `&copy;` stays literal
  there. A resolver's output is not decoded: it is assembled from ids in
  `.canvas-sync.json`, so there is no encoding to undo
- A pull reads the value back off the attribute with a real HTML parser, so the
  markdown it writes holds the decoded spelling, which pushes to the HTML that
  was already there: push, pull, push sends the same HTML twice, in either
  spelling.
  [Push and pull are not a merge](limitations.md#push-and-pull-are-not-a-merge)
  has the worked example

**HTML to Markdown** (`lib/convert/html-to-markdown.js`):

- Uses `turndown` with atx headings and fenced code blocks
- Custom rules convert alert divs back to GFM alert syntax
- Custom rules resolve Canvas internal links and file URLs
- What Canvas keeps and markdown has no form for is written as HTML
  (`keptHtmlRules`): `iframe`, `video` and `audio` as they stand, a `<details>`
  block with its summary as HTML and the rest of it as markdown, and `sub`,
  `sup`, `kbd`, `mark` and `abbr` around the markdown in them. Each is written
  so that both readings of a `.md` page take it: no blank line inside a block,
  `controls` and `open` without a value, a slash in a void tag. The attributes
  of a tag are in one order and one that is there or not has one spelling
  (`openTag` in `lib/convert/raw-html.js`): Canvas's editor changes both at
  every save, and `canvas_markdown_hash` is taken of what is written here. A
  push sends such a tag as the page has it. MDX cannot hold a `style` written as
  text, so a course that reads `.md` as MDX keeps an embed's width and height
  from it and nothing else. The website serves that HTML as it stands and the
  page is not the author's own text, so the copy holds nothing that runs,
  whatever Canvas let through (`isCopiedAttribute` and `NEVER_COPIED` in
  `lib/convert/raw-html.js`): no event handler, no `srcdoc`, no `ping`, no
  `<script>`, `<style>`, `<object>` or `<svg>` inside a kept element, and an
  address only when it is a web address or names no scheme, `mailto:` or `tel:`
  in a link, or `data:` holding a recording, a still or captions in a player
  (`isCopiedAddress`), which Canvas keeps as well. The Canvas file an embed
  plays is not downloaded (`COPIED_HTML` in the same file): the page keeps the
  address, so a copy would be a file nothing references. An `<a href>` and an
  `<img src>` in the HTML it keeps, with its `srcset` and that of a `<source>`,
  are resolved as a link and an image in markdown are, by the same resolvers,
  and an image is downloaded. The filter comes first, so only an address it lets
  through is asked about, and the answer has to pass it too. One that names
  nothing here keeps its address on Canvas. An embed is asked about one kind of
  address alone, one from the root of the website (`rootAddressesOf` in
  `lib/convert/site-links.js`).
- A table no pipe table can hold, one with a list, a heading, a rule, a code
  block or a quotation in a cell, is written as HTML by the same rules
  (`tableHtml`), a row to a line. Every attribute those rules let through stays:
  `colspan`, `rowspan`, `scope`, `headers` and `id`, the alignment, and also
  `style`, `border` and `width`. The next push sends the table as it is written
  here, so what a pull left out would be gone from Canvas. A course that reads
  `.md` as MDX loses the `style`, except for the alignment of a cell, which
  becomes `align`. A line break in a `<pre>` is written as `&#10;`, since a
  blank line would end the table. MDX reads what is inside a kept element as
  markdown once more, which nothing here escapes for: an asterisk in a cell
  starts emphasis on the site, and the lines of a `<pre>` in a kept table lose
  their indentation there. Canvas and a page read as GFM show both as they are.
- A footnote is on Canvas as the text it was typed as, and is written as one:
  `lib/convert/pulled-footnotes.js` looks for the labels in the text of the page
  before turndown escapes its brackets. A label is a footnote's when a paragraph
  or a list item of the page has a note for it, `[^1]:` at its start or, for a
  label with a marker elsewhere, after a space, and the text of the page leads
  to that note. Any other keeps its backslashes, `\[^1\]`, a second note with
  the same label included: the website hides a note nothing refers to. Turndown
  reads a text that starts the page before it asks about any element, which is
  where the marks are put, so `convertHtml` puts an empty element before the
  page (`FIRST_ELEMENT`).
- Text is escaped where the site would read it as something else: an opening `<`
  always, and every `{` and `}` in a course that reads `.md` as MDX
  (`markdown.mdx: true`), where a brace starts a JavaScript expression. Code
  spans and blocks keep theirs. Turndown escapes text nodes only, so what
  reaches the markdown another way is escaped apart: text straight in an alert,
  an image's alt text and a table's caption. In an element kept as HTML a brace
  becomes `&#123;` or `&#125;`, because no backslash escape exists there. A web
  address in text with a brace in it also gets a backslash after its scheme
  (`https\://`), which keeps both parsers from linking it with the backslashes
  inside. Marked reads each escape back as the character it was, so the next
  push sends the HTML Canvas sent
- A pipe table's inline styling does not survive the trip, by design: the GFM
  plugin's `preserveTableStyles` is off, so a styled table comes back as a plain
  pipe table and the author's file keeps no `style` attribute. Turned on, the
  plugin would keep any table whose cells carry a border, padding or a
  background as raw HTML, which is every table this project pushes
- The alert's icon does not survive the trip, by design: the rule skips the
  title paragraph the icon sits in, so the markdown names no icon and the next
  push renders a fresh one from `state.icons`. `downloadReferencedFiles` in
  `lib/sync/local-write.js` cuts those paragraphs out of the HTML before it
  scans for embedded binaries, for the same reason: a downloaded icon would be
  an orphan the moment it landed, referenced by no markdown and recorded in no
  `state.files` row. It excludes them by that shape rather than by id, because
  the ids in `state.icons` are only this course's current generation: a first
  pull has none, a page not pushed since a theme change still carries the
  previous ones, and content copied from another Canvas course carries that
  course's, which this state can never hold

## Docusaurus Content Filtering

Not every Canvas type maps to a Docusaurus page, and one kind of link needs
help. Four remark plugins in `src/plugins/` handle it, wired in
`lib/site/create-config.js` with the course language's labels.

**External URL items**: a file with `canvas_type: external_url` has no body
worth rendering. `remark-external-url.js` replaces the document body with a
styled link card showing the URL, so the page keeps its place in the
autogenerated sidebar and visitors see the link rather than raw frontmatter.

**Reference items**: a quiz or an external tool is authored in Canvas, and the
markdown file only records where it belongs. `remark-reference-item.js` gives
the page a card naming the type and a notice saying where the item is edited. A
quiz card links to its Canvas page when `.canvas-sync.json` holds the course's
address and the file's id, an external tool to the launch URL in its
frontmatter; a fresh clone has neither, and the card renders unlinked rather
than guessing. The plugin reads the sync file each time it compiles such a page
and keeps nothing of it. Nothing compiles the page again when that file alone
changes: a running preview does so once the quiz's own file is saved, and the
next start does by the key in `lib/site/page-inputs.js`.

**File items**: a binary synced from Canvas is stored as a markdown wrapper with
`canvas_type: file` and a `file_ref` pointing at the binary in `_files/`.
`remark-file-item.js` replaces the body with a styled file card and a download
link. When the binary is an image, video or audio file (classified by
`lib/convert/media-types.js`, the same table the Canvas upload stamps its
content types from), the media renders above the card: an image inline, video
and audio with a `<video controls>` / `<audio controls>` player. PDF/DOCX
exports embed images the same way, above the item's attachment line
(`lib/export/assemble.js`); video and audio keep the attachment line alone.

**Inline `.html` links**: Docusaurus's built-in `transformLinks` plugin skips
relative links ending in `.md`, `.mdx` or `.html`, taking them for page
references. Right for `.md` and `.mdx`, wrong for
`[starter](_files/starter.html)` on a normal page. `remark-html-links.js` runs
before the default plugins and rewrites such a link (relative, to an existing
local `.html` or `.htm` file) into an `<a href={require(...)}>` anchor that
webpack bundles. The anchor gets `target="_blank"` by default; with
`download: true` in the page's frontmatter it gets a `download` attribute
instead, so the browser saves the file under its original name. External,
absolute, `@site/`, anchor-only (`.html#…`) and non-existent targets are left
alone, and so is the Canvas sync path: the source markdown keeps its plain
relative link.

**Links and images written as HTML**: Docusaurus resolves those of markdown
alone. A relative `<a href="02-two.md">`, as a pull writes it in a table it
keeps, would stop the build as a broken link, and an `<img src>` would name a
file that is not in it. `html-addresses.js` holds two plugins for that. The
first runs before all others and adds each such address to the page as a
markdown link or image, so that Docusaurus and the plugins here treat it as one;
the second runs once the HTML is parsed, takes those out again and writes the
result into the tag. It handles a relative path to a markdown file or to a file
that exists, and that of an image whose file is missing, on which the build
stops as it does on one in markdown; any other address may be a route of the
site and stays. `lib/convert/html-addresses.js` lists what counts beside
`<a href>` and `<img src>`, for the build and for `validate` alike: the pictures
of a `srcset` and a `poster`, and the `src` of a `<video>`, an `<audio>`, a
`<source>` and a `<track>`. One that plays goes as a link, so the build copies
the file without looking for the size of a picture in it. The path of an image
or a player has to have an extension and to be outside backticks, which is where
`validate` reports one. The PDF and DOCX exports are not affected: they drop the
tags, and of a block of HTML, such as a table kept as HTML or a `<summary>`,
`lib/export/page-content.lua` keeps the text.

**Images behind a reference**: Docusaurus bundles the file of an inline image
alone, and writes `![plan][p]` with `[p]: _files/plan.png` into the page with
the path as it was typed. `remark-reference-images.js` makes the inline image of
each that it stands for, so everything after it, Docusaurus included, knows one
kind of image. It runs right behind the course boundary, which reads the
definition and would otherwise name its address twice, and ahead of the other
two that guard a build. The image takes the place of its definition along with
the address, so that plugin and Docusaurus name the line the address is typed
on, as the boundary and `validate` do. A link behind a reference stays as it is,
and so does a definition. `validate` reads such an image as an inline one for
the same reason (`addressProblems` in `cli/validate.js`), and so does a push: it
uploads the file and sends its Canvas address (`references` of
`extractFileReferences`). Up to 2.0.0-beta.1 it sent the address as typed, and
so it did for an address with a named character reference, `caf&eacute;.png`,
which it read for another file than the website does, and for each address in
the `srcset` of an `<img>`, which it did not read and Canvas drops with the
attribute. A page that was sent so is not sent again for it: the gather leaves
the file out of what the page embeds while the page is as it was at the last
sync and no row is for the file (`unreadWhenSent` in `lib/sync/gather.js`, which
asks `extractFileReferences` for what was read then with `named: false` and
`imageSets: false`), and a prune keeps the file all the same, as one the page
shows (`filesShownOn`).

Three more plugins guard a build, and all run before the four above.

**The course boundary**: Docusaurus bundles the file behind any link or image it
finds on disk, whether the path is relative to the page, goes through its
`@site/` alias or starts at a static folder. `remark-course-boundary.js` fails
the build on a link, an image or a reference definition whose target resolves
outside `course/`, with the file and the line, and asks `assetStatus` in
`lib/paths/contain.js` as `validate` does. An `@site/` path may also name a file
in the project's `static/` folder, which is published whole; a path from the
site's root may not climb out of it. Both forms are read in
`lib/paths/site-address.js`, which `validate` asks too, so a check and a build
agree on them. `siteLinksAmong` in `lib/convert/site-links.js` finds those of a
page for `validate` and for a push, which warns about them; `validate` also
knows there what Docusaurus does with one in an HTML tag, or with a link behind
a reference, which it does not bundle. Only markdown nodes are read, which a
relative `<a href>`, `<img src>`, `srcset` or `poster` in HTML, or the `src` of
a player, is by then as well: any other attribute in HTML, whose file no build
takes along, and an `import` in an MDX page are not checked.

**Addresses that do not decode**: `![Results](_files/100%.png)` stops Docusaurus
with "URI malformed" and no name of a page. `remark-malformed-address.js` stops
the build before that, with the page, the line and the address, in the words of
`validate` (`malformedMessage` in `lib/paths/address.js`), but for the address
of an image, which `validate` calls one and the build a link: the plugins hand
it a player in HTML as an image too.

**Unpublished items**: the `markdown.parseFrontMatter` hook in
`create-config.js` makes an unpublished page a Docusaurus draft, which a
production build leaves out and the preview shows under a banner.
`remark-unpublished-links.js` turns a link to such a page into its words in a
production build, reference-style links included, so the build does not stop on
a link to a page that is not there. `createConfig` hands it the list of
unpublished pages; the list is then among the options Docusaurus keys every
compiled page on (in `.docusaurus/`, which is not published), so publishing or
unpublishing a page recompiles the pages that link to it. A second list names
the unpublished files that are items of their own, a binary dropped into a
module: Docusaurus builds such a file into the site for a link to it alone, so
that link becomes its words too, and an image that is such a file becomes its
alt text. The exports ask the same `hidesFile` in `lib/project/visibility.js`
about each image (`rewriteImagePaths`). A file under `_files/` has no publish
state and is on the site with any page that shows it. The same hook refuses a
frontmatter block that names a language (`---js`) before Docusaurus parses it.

**What a compiled page is kept by**: the build keeps every compiled page in
webpack's cache, under `node_modules/.cache/` of the project, and takes a page
from there while its file and the options of the docs plugin are what they were.
A plugin that reads anything else for a page has to say so among those options,
or the page stays as it was until `npx coursewright clear`.
`lib/site/page-inputs.js` holds a key of each such thing, handed over as the
options of a plugin that does nothing else: the engine's own code (webpack knows
an installed engine by its version alone, so one replaced at the same version
went unnoticed), the colours the theme gives the icons of the alerts, what the
card of a quiz takes its link from, the course's address and the ids of its
quizzes in `.canvas-sync.json`, and `markdown.mdx`, which Docusaurus has as a
setting of the site. A plugin that comes to read another file or setting for a
page gets a key there too. No other setting of `course.config.yml` needs one:
the labels, and with them the `language`, are options of the plugins that write
them, and the rest is in no compiled page. The last key is over what a link in a
page is made from, in Docusaurus's own reading as much as in the plugins here:
whether the file it leads to is there, and the address of a page (`linkInputs`).
It holds the names under `course/` and `static/` and the `slug` and `id` of each
page, so a link to a file that was missing, or to a page with another `slug`, is
compiled again in the build after. The price is that adding, renaming or
deleting a page or a file has the next build compile every page once, as
publishing a page does; editing one compiles that page alone. An open preview
reads the keys when it starts.

**What the site's JavaScript names**: Docusaurus writes the site's configuration
into the bundle every visitor loads, plugin options included, and with it the
ids of all drafts and the `customProps` of each `_category_.json`. Between them
these would name every page and file the site hides, and the folders of the
machine that built it. So the preset is `lib/site/preset.js`, the classic preset
with `presets`, `plugins`, `themes` and `staticDirectories` left out of what is
written and the draft ids left out of the docs plugin's data, and
`sidebarItemsGenerator` in `create-config.js` drops `unpublished_files` from the
sidebar. What does reach the bundle is the rest of the configuration (title,
tagline, addresses, locale, markdown settings, the theme's settings and an
author's `customFields`), the version numbers of Docusaurus and its plugins, and
the published pages. `test/site/bundle-secrets.test.js` builds a small project
and searches all of `build/`. A plugin option that must stay private is
therefore safe in a config built on `createConfig`; `themeConfig` and
`customFields` are public.

All of that goes by how Docusaurus 3.10 writes its files, and a project may have
a configuration that does not use it. So `buildCommand` in `cli/site.js`
searches the output of every build that succeeds (`searchOutput` in
`lib/site/output-search.js`) and exits 1 on a leak, or only says it under
`--allow-leaks`, what is there whole apart from what is named. It looks for the
path and the id of each hidden page, the path and the listed name of each hidden
file, the folder of each hidden module, and the project, package and home
folders, each in the forms a built file writes them in (escaped,
percent-encoded, with the slashes of Windows), for the bytes of each hidden page
and file, as a file of their own or in a base64 `data:` address, and for a built
page at the address a hidden page would have (`routeOf` in
`lib/convert/site-routes.js`), which needs no name in any file. A name does not
count when a published page or a module label says it in words, which takes in a
title, the title of a code block and an address that leads off the site, when
the built file is a copy of the author's own, when a published page has the same
id or address, or when it is the end of the longer path of a published file (a
hidden `01-a/02-c.md` beside a shown `03-b/01-a/02-c.md`, whose path an "edit
this page" link carries); a folder directly under the root (`/app`) does not
count either. The search does not look for the address of a hidden page inside
the files (a route, a sitemap entry), nor for the bare file name of a hidden
page, as a link in its own folder has it: a link that kept one stops the build
as a broken link first. An id that a navbar item names is a warning.

What is unpublished is one rule for the site and the exports, `createVisibility`
in `lib/project/visibility.js`. It reads the publish state from the files: the
item's key, the `_category_.json` of its module, and the list of unpublished
files of its folder. From `.canvas-sync.json` it takes two facts, through the
lenient reader in `lib/project/sync-file.js`. The file being there says that the
course uses Canvas, so that a missing key means unpublished. What the files mark
as unpublished is hidden without it too, a module with everything in it, so a
course whose sync file is gone, as after `reset-sync-state`, shows nothing a
sync had marked. A `published` recorded for a module or an item says that its
state was taken from Canvas. Until then a missing key says nothing and the rule
is that of a course without Canvas. That exception is upgrade code,
`lib/project/legacy-publish-fallback.js`, which one line in `visibility.js`
registers and which goes from 2.2.0 on. The Course Manager's tree goes by the
same rule, `unpublishedNotes` in `vscode/helpers.js`, with a copy of that file
beside it. An item the sync state does not know goes by its module, which is
what makes a run with `-m` settle one module and leave the others. A module it
does not know goes by the course: it is new, and so unpublished, once every
module on Canvas has its state recorded. A sync file that is there and cannot be
read counts as nothing taken yet, and what the files mark as unpublished stays
hidden.

## Error Recovery

- **Retry**: a call that comes back 429, 5xx, or a throttled 403 (Canvas reports
  rate limiting as 403 with "Rate Limit Exceeded" in the body) is retried up to
  3 times on top of the first attempt, so a failing request is made 4 times
  before it gives up. Each retry waits the server's `Retry-After` when the
  response names one (capped at 60 seconds), with exponential backoff otherwise.
  A request with no answer after 60 seconds times out, and network errors and
  timeouts are retried the same way. The exception is `POST`: it is retried only
  when Canvas refused the request before running it (429 or throttled 403),
  never on a 5xx, network error, or timeout, because those leave it unknown
  whether Canvas processed the request and a duplicate page or assignment is
  worse than a clean failure. The line about that failure says what may be there
  all the same, and what the next run does with it (`mayBeThere` in
  `lib/canvas/problems.js`): by the mark `unanswered_creates` in the sync state
  it finds a module or a module item, and a page, an assignment or a discussion
  where it can tell which one that is.
- **What the author reads**: a failure that ends a command, or one action of a
  run, is put into words in one place, `lib/canvas/problems.js`: what happened,
  and what to do next. `explained` in `cli/canvas/explain.js` wraps every Canvas
  command, so an error no command caught still ends in those words. The request,
  Canvas's answer and the stack show with `--verbose`. The client takes the
  token out of an answer before it goes into an error. What an action of a run
  could not do is in `lib/sync/failures.js`, which has words for every action
  there is and names the file whose upload failed.
- **Rate limiting**: pauses 1 second when `x-rate-limit-remaining` drops
  below 50.
- **File transfers**: the bytes of an upload or a download stream between disk
  and Canvas rather than sitting in memory whole, and each has a time budget of
  its own instead of the 60-second request timeout, which a large file on a slow
  line would outrun. A download is abandoned after 60 seconds with nothing
  arriving, however long it has been running, because a stall is the failure the
  budget is there to catch. An upload's progress cannot be observed, so its
  budget is 60 seconds plus its size at 32 KiB a second. A download lands in a
  temporary file beside its destination, is checked against the length Canvas
  announced, and is renamed into place only when whole; a failed one leaves
  neither a partial file nor the temporary one.
- **An upload that broke off on Windows** leaves its file open for some seconds,
  and Windows then renames no folder above it and puts nothing over it. Nothing
  in Node.js closes it sooner. So a reorder and a download, which come later in
  the same run, try a rename that is refused again, until 15 seconds after the
  upload broke off (`renameWhenFree` in `lib/sync/held-rename.js`). A run whose
  uploads arrive never waits.
- **Stale IDs**: a 404 on updating a page, assignment or discussion means the
  object was deleted in Canvas, so it is created again, with the publish state
  the file here says. It gets a module item of its own in the place of the old
  one (`placeMadeAgain`), because a module item stays on the object it was made
  for and goes with it: Canvas keeps none of a page or an assignment that was
  deleted through its API (measured on 27 December 2026; a delete in the browser
  and the other types were not). One that is listed all the same is deleted
  last. A module is not made again: a 404 there, for a module deleted while the
  run was going, fails the action, and the run reports it.
- **Unreadable modules**: when Canvas lists a module but refuses to list its
  items (retries exhausted, a permission error), the gather carries the module
  through flagged `unreadable` instead of dropping it, and the planner refuses
  to derive anything from or about it: no writes on either side, no orphan or
  prune candidates, local edits inside its folder parked for the run. The
  refusal lands as one skipped entry naming the module and the failure, which
  fails the run the way every skip does. A module that could not be read is
  never treated as one that was deleted. A page Canvas lists in a module and
  then will not return walls that module the same way, with the page named in
  the skipped entry: its fingerprint is missing, so a Canvas edit to it could be
  neither seen nor protected. So does a file Canvas will not return, and a
  course-wide list of assignments or discussions that fails walls every module
  holding an item of that type. An item that sat in another module and was
  dragged behind the wall in Canvas is not taken for deleted: its row is kept
  and its local file is not pruned. When Canvas would not list a module's items
  at all, that holds for every item missing from the modules it did list.
- **Objects gone behind their item**: a page or a file that answers 404, or an
  assignment or a discussion missing from a list Canvas did return, was deleted
  while its module item was left standing. It reads as unchanged on Canvas, so a
  push of the local file reaches the stale-id recovery above. A prune leaves it,
  and the Canvas module it is in, alone and says so: without a fingerprint
  nothing shows whether it changed since the last sync. One that no row and no
  file here names is left alone by every command, which lists it under "On
  Canvas with nothing behind it": there is nothing to write a file from. A push
  with a file of its type and title does not take it over either. What the push
  makes for the file is another object, with an id or an address of its own, and
  a module item stays on the object it was made for, so the file gets an item of
  its own.
- **Saving the state**: the sync state is written once the alert icons are
  uploaded, after every action that was applied or failed, and again at the end
  of the run. However a run stops, an error or an outright kill alike, it loses
  at most the action in flight: every Canvas id already handed out is on disk,
  so the next run recognises the objects behind it instead of creating them a
  second time. Within an action, a create is two requests, the object and then
  the module item that places it, and the object's id is recorded and saved as
  soon as Canvas hands it out. A row with a content id and no `module_item_id`
  is one the next push places, writing the file over the object it names, rather
  than one it creates again. The files a page embeds are saved once they are up,
  before the page is written, with `relink` on the row of each item the run is
  still to write that names one of them (`markUnshown`), so that a run that
  stops there leaves none without its image and sends no file twice. A run with
  nothing to apply saves nothing.
- **Interrupted reorders**: a reorder parks each file it moves under a temporary
  `__cw_order_<name>` before any lands. A process killed in between leaves files
  parked, and the next `sync`, `push` or `pull` that writes renames them back
  before it scans the tree, so the items never read as deleted. `status` and
  every `--dry-run` write nothing, a rename included: they name each parked file
  in a warning and leave it where it is, and a file still parked keeps the
  embedded-file sweep from concluding anything.
- **Atomic writes**: the sync state is saved write-to-temp-then-rename to
  prevent corruption, through a temp file named for that one write (pid and a
  random suffix), so two saves at once can never write into the same temp file.
- **One writing command at a time**: `sync`, `push` and `pull` (unless run with
  `--dry-run`), every item and module command, `setup`, `init`,
  `reset-sync-state` and `reset-canvas` take a project lock, a
  `.canvas-sync.lock` file beside the sync state created with an exclusive open.
  It records the pid, the host, the command and when it started, and a second
  writing command refuses with those named instead of running alongside and
  saving a state that drops the first one's ids. It is released when the command
  ends, on exit and on Ctrl-C, and a lock whose process is gone is taken over,
  so a crash never leaves the project shut. `status`, dry runs and the commands
  that write nothing a sync reads never take it. `cli/project-lock.js` holds the
  list, with the rows of the Canvas commands added by `cli/canvas/index.js` when
  it registers them, and `lib/project/lock.js` the mechanism.

## The Canvas Seam

Canvas is close to half of the engine's code, and it ships in the same package
as everything else. What keeps it from spreading into the rest is a boundary
inside the package, which an ESLint rule enforces.

**The Canvas zone** is `lib/canvas/` (the REST client), `lib/sync/` (the
reconcile engine and the sync state) and `cli/canvas/` (the seven commands that
talk to Canvas or hold its state: `init`, `sync`, `push`, `pull`, `status`,
`reset-sync-state`, `reset-canvas`, with their helpers). Everything else under
`cli/`, `lib/`, `src/` and `scripts/` is the core.

**The direction rule.** Canvas code may require the core; the core may not
require the zone. A `require`, `require.resolve` or `import()` in a core file
whose relative path runs through a folder called `sync` or `canvas` fails
`npm run lint` with a message pointing here (`no-restricted-syntax` in
`eslint.config.js`). A package is never the zone, whatever its name, so
`csv-parse/sync` would pass. The rule reads the path as written, which is why it
shows in the editor at the line; its blind spot is a path put together at run
time (`path.join`, a concatenation, a template that opens with a placeholder),
which no code uses across this boundary. `test/source-hygiene.test.js` runs the
rule over code that crosses and code that only looks as if it does.

**One composition root.** `cli/builtin-modules.js` lists the built-in modules,
`[require('./canvas')]`, and is the one core file the rule exempts.
`cli/index.js` calls each module's `register(program, api)` after the core
commands and before the custom ones, with the same `api` object a custom command
gets (see [Custom Commands](customisation.md#custom-commands)). Canvas adds its
commands under a `Canvas:` heading in `--help`, so a custom command that takes
one of their names is refused as a clash, as it was before.

**Internal registries.** The public `api` gains nothing for Canvas: every member
is a promise to every course, and Canvas, in the same package, needs no promise.
What it needs beyond `api` are four small registries in core files, which it
reaches by plain `require`, the allowed direction. None of them is documented
for custom commands, and any of them can change in a release.

| Registry                                            | Canvas adds                                                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `registerLockPolicies` (`cli/project-lock.js`)      | Whether each of its seven commands takes the lock                                                                    |
| `addBeforeCommandHook` (`cli/command-hooks.js`)     | The sync-state guard and, ahead of it in a course that does not use Canvas, the refusal of the commands hidden there |
| `addCourseChangeListener` (`cli/course-changes.js`) | `syncStateListener`, which carries renames into the state                                                            |
| `addSetupStep` (`cli/setup.js`)                     | The wizard's last question, which runs `init`                                                                        |

The before-command hooks run from one `preAction` hook in `cli/index.js`, in a
fixed place: after the logging, the custom-command warnings and the refusal
outside a project, and before the project lock, so a command one of them refuses
never takes the lock. The lock itself is core, because every item and module
command takes it, and its file keeps the name `.canvas-sync.lock`. The guard's
table stays whole in the zone, the core's command names included: it is Canvas's
statement of which commands touch its state. The item and module commands report
what they renamed through `applyRenames` and never write the sync state
themselves; [Link Resolution](#link-resolution) describes the listener that
does.

**Reading and writing the sync file.** `.canvas-sync.json` is part of the
project format, and reading it is core: `readSyncFile` in
`lib/project/sync-file.js` gives the export and the preview the course's Canvas
address and the item rows by path, or null. Writing it, and loading it strictly,
is Canvas's, in `lib/sync/state.js` alone (see [Sync State](#sync-state)). A
provider hook for the export instead would not have served the preview, which
runs inside Docusaurus, where no module registers.

**What the rule leaves out, on purpose.** The tests, because a test drives both
halves: the command tests run the Canvas commands, and a core command driven as
a function attaches the Canvas listener through `test/helpers/` to check what a
rename does to the sync state. And `vscode/`, which requires nothing from `lib/`
or `cli/` at all, and which `test/vscode/extension.test.js` holds to requiring
no file outside its own folder: the extension reaches the engine through the CLI
only, and reads the project files with its own parsers in `helpers.js`. The
rule's four folders hold all of the engine's code; a skill's helper script under
`.agents/skills/` is copied into each project and requires Node built-ins only.

## Distribution

Up to and including the 1.x releases the project shipped as one GitHub template.
"Use this template" copied the tooling and the course into a single repository,
and an update script in that copy carried each later release across by squash
merge.

Version 2.0 replaces the copy with a dependency. The tooling and the course no
longer share a repository, and what a course author installs is four products,
all built from this one repository and released from it:

| Product   | Ships as                                                                                                      | Version                                               |
| --------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Engine    | The npm package `coursewright`, with the `coursewright` binary                                                | Semver, and the reference line                        |
| Starter   | Inside the package, for `npx coursewright new`; also as the GitHub template repository `coursewright-starter` | The engine's                                          |
| Extension | A `.vsix` download from the site, and a GitHub release per version                                            | The engine's, with the range of engines it works with |
| Skills    | Inside the package, copied into each course; also as a Claude Code plugin and a git copy                      | The engine's                                          |

The engine is the sync, export and preview code in `cli/`, `lib/` and `src/`,
with the themes, export styles, templates, docs and skills it ships. The starter
is a thin course project: `course/`, `context/`, `course.config.yml`, two
workflow callers and a `package.json` that depends on the engine. A course is
made from it in one of two ways. `npx coursewright new` writes it into a folder
from the copy inside the package, and `scripts/publish-starter.js` builds it
from `starter/` at each release, for the `starter` job in `release.yml` to push
to the template repository. Both call `lib/project/starter.js`, which decides
which files a course gets, and both name the dependency at that release's major
line and have the skills and the upgrade records written by the engine's own
commands, so the two courses are the same file for file; `npm run test:pack`
compares them. Updating a course is a new version of the dependency followed by
`npx coursewright upgrade`, which brings the files Coursewright keeps in the
project (the workflow callers, the marked blocks of `.gitignore` and
`AGENTS.md`, and the skills) up to that version, and leaves alone any of them
the author edited. The starter's npm scripts are given once and are the author's
from then on.

Two contracts hold the four together, and each is guarded by a test instead of
by convention:

1. **The project format.** A Coursewright project is the nearest folder that
   holds `course.config.yml`, with `course/`, `context/`, `sources/` and
   `.canvas-sync.json` beside it. The engine, the extension and the skills all
   find a project by that marker, never by where their own files happen to sit.
2. **The CLI surface.** The commands, their flags and the paths the engine
   reports for its own shipped files. The extension and the skills reach the
   engine through it and through nothing else, so neither requires a file from
   `lib/`. `test/vscode/cli-contract.test.js` holds the extension to it: every
   command line the extension builds has to name a subcommand and flags the CLI
   registers.

The extension does nothing without the engine: it is installed and versioned
separately, and drives whichever engine the open project has installed. A skill
states whether it needs the CLI or only the project format, and one that needs
only the format works in a repository that never installed the engine.
