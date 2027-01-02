# Advanced Commands

Two commands that destroy state on purpose: one forgets which Canvas objects
your files are, the other empties the Canvas course.

> [!WARNING]
>
> Canvas has no undo. Back the course up before running anything on this page:
> see [Backing up a Canvas course](backups.md).

## reset-sync-state

```bash
npx coursewright reset-sync-state
```

Deletes `.canvas-sync.json`, the one record of which Canvas module, item,
uploaded icon and embedded file each folder and file is. That deletion is the
whole reset: no markdown file and no `_category_.json` carries a Canvas id, so
there is nothing left in `course/` to clear. Your own frontmatter is untouched,
`canvas_type` included: that is your declaration of what a file should become,
not a record of what Canvas did.

After running this command the project is back to a "never pushed" state: the
next `push` will create everything fresh on Canvas.

**When to use:**

- Switching to a different Canvas instance or course. This is not optional: the
  sync state records which course it describes, and every command that acts on
  the ids in it refuses to run against a different one, before it acts, so a run
  that stopped changed nothing.
  [Troubleshooting](troubleshooting.md#canvas-syncjson-describes-course-n) lists
  which commands stop, which read the mismatched file and carry on, and which
  never open it. Either this command or `npx coursewright init` clears the
  mismatch.
- Preparing the repo for sharing (strip instance-specific IDs).
- Testing the full sync flow from scratch.

**Note:** The command asks for confirmation, and touches nothing on Canvas. The
Canvas course keeps all its content, which is what makes the next push the part
to watch: every module reads as unlinked, `sync` and `status` refuse a module
that holds items on both sides, and `push` answers that refusal by pinning a
direction, adopting what it can pair by type and title and creating a second
copy of what it cannot. Read the report rather than assuming either outcome. See
[Push reconciles a module's item list](limitations.md#push-reconciles-a-modules-item-list).

The sync state also holds the files a run could not lock again after an upload,
until the next `push` or `sync` locks them ("Locked on Canvas after all" in the
report). The command names those files before it asks: once the state is gone,
nothing knows they were to be locked, and they stay open to students. Run a
`sync` first, or lock them in **Files** in the Canvas course. That includes a
new file whose upload got no answer, which the command names by its path here,
since no run learnt its id. The command also names a file that a run was still
to open, after it took an unpublished file item off it and was cut off: that
file stays closed, and once the state is gone no run opens it. Run a `sync`
first, or publish it in **Files**.

And it names the old file of a file item that went to another one, when the run
that was to delete it did not. Such a file stands under "Orphaned on Canvas"
until a prune, and no run lists it once the state is gone. Run
`npx coursewright sync --prune-canvas` first, or delete it in **Files**.

What a single item had recorded goes as well. The command names what the next
push could not find out from Canvas:

- An item that a run was cut off with while it replaced it, because its file
  item went to another file or its page was gone and made again. The old and the
  new one can both be in the module then, and the next push cannot tell which is
  the item.
- A new file item whose file went up and that the run did not get into the
  module. Only the sync state says which file that is, and the next push cannot
  tell whether the item is there.
- A page, an assignment or a discussion that a run made and could not put in its
  module. No module shows it, so the next push makes a second one.
- A page, an assignment or a discussion whose create got no answer. It may be on
  Canvas, in no module, and only the sync state says so, so the next push makes
  a second one.
- An unpublished file item on a file that was locked in Canvas before the item
  came to it. Without the state the lock counts as the item's own, and the run
  that later takes the item away opens the file.
- A file that Canvas has under another name, such as `plan-1.docx`, because
  somebody else's file has its own. The next push sends it under its own name,
  over that other file.
- A file that is still to go to the place of one somebody had locked in Canvas,
  after a run that moved the locked file away and was cut off. The next push
  sends it, and without the state nothing says that it is to be locked.

It does not name the following, because forgetting them costs nothing beyond the
reset itself:

- That a page has links to write again on Canvas: the push after a reset writes
  every page it matches.
- The ids a file had before it was replaced: that same push gives every page the
  address the file has now.
- That a file in a renamed folder may be an old item under another title. The
  push matches by title and in one module, so it would not have paired the two.
  It leaves the old item on Canvas and lists it at the end of the run.
- That the create of a module, or of the place of an item in one, got no answer
  (`unanswered_creates`). The push after a reset matches every module and item
  by its name anyway, and takes the publish state that Canvas has for each.

## reset-canvas

```bash
npx coursewright reset-canvas
npx coursewright reset-canvas --dry-run   # show what would go, delete nothing
npx coursewright reset-canvas --confirm-course "API sandbox"   # for a script
```

Deletes **all** content from the Canvas course configured in `.env`, not only
content this tool created:

- All modules
- All pages
- All assignments, except the ones that are really a quiz
- All files

Deleting an assignment deletes its gradebook column and the student submissions
on it. Canvas's `/undelete` sometimes brings an assignment back, but the
submissions frequently do not come with it, so grades are lost for good. Export
the gradebook first. See [Backing up a Canvas course](backups.md).

Classic quizzes, discussions, announcements and rubrics survive, but the modules
that linked them do not.

Quizzes survive because the command skips them, not because it cannot reach
them. A graded Classic Quiz is two objects in Canvas, the quiz and an assignment
holding its gradebook column, and deleting that assignment would delete the
quiz, its questions and every submission. `reset-canvas` leaves those
assignments where they are, names them, and keeps them out of its count. A New
Quiz gets no such shield: it is genuinely an assignment, with no separate quiz
object for the guard to protect, so the command deletes it like one and names
every one it is about to take, questions and submissions included.
[Destructive operations and student work](limitations.md#destructive-operations-and-student-work)
says which deletions cost grades and which cost only content.

The command lists what the course holds, names the assignments that students
have already submitted to, the ones it is skipping and the New Quizzes it is
not, then says which course it is and asks for its name:

```
[reset-canvas] Canvas course 123 contains 4 modules, 18 pages, 2 assignments.
[reset-canvas] All of it will be deleted, including content this project never created.
[reset-canvas] Every assignment counted above is deleted, and its gradebook column and its student submissions go with it.
[reset-canvas] Classic quizzes, discussions, announcements and rubrics are left alone, but the modules that linked them are not.
[reset-canvas] 1 of the assignments on this course is the gradebook half of a graded quiz. It is skipped: deleting it deletes the quiz, its questions and every submission on it, and nothing here could rebuild the quiz afterwards.
  - Test 1 (kept, with its quiz)
[reset-canvas] 1 of the assignments counted above is a New Quiz, which the line above does not cover: only Classic quizzes are left alone. A New Quiz is an assignment, so it is deleted with the rest, and that deletes the quiz, its questions and every submission on it. Nothing here could rebuild the questions afterwards.
  - Quiz 2 (New Quiz: deleted, with its questions)
[reset-canvas] WARNING: 1 assignment being deleted has student submissions. Deleting an assignment deletes its gradebook column and every submission and grade in it.
  - Exercise 2 (has student submissions)
[reset-canvas] This is "Web Development 1" (WD1, 2026-2027), course 123 on https://school.instructure.com. It is published and has 43 students.
[reset-canvas] Canvas has no undo. Back the course up first: see node_modules/coursewright/docs/backups.md.
[reset-canvas] To delete all content of course 123, including the student submissions and grades, type the name of the course, "Web Development 1":
```

Canvas lists three assignments on that course; two of them are counted above,
because the third is the quiz.

The submission check costs no extra request: Canvas puts
`has_submitted_submissions` on the assignments the command already listed. When
Canvas does not answer it (an older instance, a trimmed response), the
assignment is reported as `submission status unknown` and the warning says the
status could not be determined. It is never reported as safe.

Only the name of the course starts the deletion. Capitals and extra spaces do
not matter, and when you gave the course a nickname in Canvas its real name is
as good. Anything else cancels, `y` and the course ID included, and so does an
input stream that ends without answering: `< /dev/null`, a CI step or an editor
task with nothing to say.

A script that empties a sandbox course passes `--confirm-course` with the name
or the ID of that course, and is asked nothing. The command compares it with the
course `.env` names and deletes nothing when they differ. Write the name or the
ID out in the script: taking it from `.env` would compare `.env` with itself. A
`y` piped into the command, which used to start the deletion, no longer does.

If individual deletions fail the command continues with the remaining items,
reports a summary of errors at the end, and exits non-zero. So does a run that
found no `CANVAS_COURSE_ID` to work from, and a cancelled one: like a declined
`push` or `pull`, a run that did not do what it was asked does not report
success, however the "no" arrived.

Use `--verbose` to see each deletion as it happens:

```bash
npx coursewright --verbose reset-canvas
```

**Typical workflow:** Run `reset-canvas` followed by `reset-sync-state` to get
both Canvas and local state back to a clean slate, then `push` to re-create
everything.

## Resilience and Conflict Detection

The commands above run on the same engine as every sync, so its guards apply: a
failing request is retried with backoff, an item that fails mid-run does not
stop the rest, a stale id is recovered by recreating the object, what changed is
decided by content rather than timestamps, and a file git reports as modified,
untracked or ignored is never written over unless `pull --force` asked first.
The mechanics are in [architecture](architecture.md#error-recovery); the
user-visible side in
[Push and pull are not a merge](limitations.md#push-and-pull-are-not-a-merge),
[Skipped with "(git-dirty)"](troubleshooting.md#git-dirty-under-skipped) and
[A stale id on the sync row](troubleshooting.md#a-stale-id-on-the-sync-row-404-on-update).
