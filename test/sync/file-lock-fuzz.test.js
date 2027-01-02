const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { filesCourse } = require('../helpers/files-course');
const {
  foreseen,
  lockLines,
  placesApart,
  previewOf,
  wentOver,
  wouldGoOver,
} = require('../helpers/lock-lines');
const { rng } = require('../helpers/sync-fuzz');
const { hashText } = require('../../lib/project/hash');

/**
 * Invariants of the lock of a file, on random courses.
 *
 * Three binaries, which pages embed and file items wrap in every combination,
 * go through a push or a sync, and then through four rounds of edits here and
 * in Canvas with a command after each. A seed is the whole scenario, so a
 * failure names the seed and the steps that reproduce it.
 *
 * - No run opens a file on Canvas unless a file item on it says
 *   `published: true` here, or an unpublished file item was on it before the
 *   run and none is after it. A pull opens none.
 * - Such a file item said so before the run, and is new in it or was on that file
 *   and not published before it: one that comes to a file somebody locked leaves
 *   it locked, published in the same run or before it, and so does one that was
 *   opened in Canvas. A file that unpublished
 *   items had closed is open for it once all of them are gone from Canvas.
 * - A file an upload opened and the run leaves closed was locked in the request
 *   after the upload, whoever sent it: also for an item whose old file somebody
 *   opened and renamed in Canvas, so that the plan cannot tell the two apart.
 * - The file recorded for a binary that a page embeds holds its bytes, once a
 *   run says they are there.
 * - No file that a file item here is on is listed as orphaned, announced for a
 *   prune, or gone after the run.
 * - A run closes a file only for a file item here that does not say
 *   `published: true`: a lock set in Canvas closes the file it was set on and no
 *   other. Unless the run sent what that file held to another one, because two
 *   file items traded their binaries or the run deleted the locked file: the
 *   contents that somebody had closed are closed after it, and the report names
 *   the file they are in.
 * - A dry run writes nothing, asks Canvas nothing that the run after it does not,
 *   and has every line about a lock that the run prints and no other. A line that
 *   hangs on what is in a locked file is one of the run when the file has those
 *   contents, and none when it has not.
 *   Nor does it give up on an item halfway, which it says in a line of its own.
 *   One case is left out by name: a run in which Canvas refuses a write or gives
 *   no answer to one. Only that answer says so, and a preview sends no write.
 *   So it is for what the two say of the folder and the name a file gets on
 *   Canvas, apart from a line that hangs on what a preview does not ask.
 * - A `status` writes nothing either, and has the lines about a lock of the dry
 *   run of a sync that prunes nothing.
 * - The file that a file item here goes away from, in a run that works and with
 *   nothing else of the course on that file, is gone from Canvas after it, or
 *   still in the state, or named in the report.
 * - After a sync of the whole course, the file items on one file have one
 *   publish state, which is that of the file.
 * - What the report calls locked is locked after the run, and what it calls open
 *   is open.
 * - A file that a run opened with an upload and could not lock is in the sync
 *   state as that, and the next push or sync locks it.
 * - So is a new file whose upload got no answer: when the run after it closes
 *   the file, the state said where it had gone.
 * - All of this holds for a run and the one before it together, when that one
 *   died just after one of its writes, before a write reached Canvas or at a read
 *   between two writes, and for a run that got no answer to a POST and went on.
 *
 * What the report says is held to Canvas after a run that failed as well. Where a
 * check leaves something out for such a run, a comment beside it says why.
 *
 * Every seed runs in each variant: as it is, with a lock Canvas refuses, with a
 * colleague who locks a file of their own under a name from here or throws a page
 * away, with one who leaves such a file open, with a run that dies, and with a write or an answer that is lost. Three
 * more draw edits that bring one line of a preview each (`openOrShow`): as they
 * are, with a run cut between an upload and its answer, and with a read that
 * Canvas refuses. So the range here is small, and `npm test` takes about as long
 * as it did with fewer variants. The long runs are for a change to the locks:
 * copy the file, raise `RANGE`.
 */
const RANGE = 6;

/**
 * Seeds outside the range under which the engine once opened a file, called one
 * unused that a new file item is on (139), closed one for a lock that was set on
 * another (1416), called one locked that it had published (954), published one
 * for an item that says `published: false` (1923), gave a page an open copy of a
 * locked one (2019), opened one that an unpublished item on Canvas still had
 * closed (908), or left a new one open, unknown to the state, when the answer to
 * its upload was lost (76). One did not name a file that it opened, since the
 * upload had given it another id (1203). In one (2272) a pull renamed the file
 * items here, because the run before it had put one above the page a cut-off run
 * had made.
 *
 * And two for what a preview says that no seed of the range brings up: a file
 * that opens for its published item once the unpublished one that had it closed
 * is gone, with the contents it had or with new ones (138), and a file that
 * would go up beside one somebody renamed and locked (34). The first was a line
 * that hung on what is in the file, until it opened in both cases. What fails a
 * preview that never plays its plan through a second time is the line about
 * contents that go over a locked file "if it has others" now (8 and 632, and
 * `test/sync/lock-lines.test.js`).
 *
 * And one for the dry run of a pull (30): it names the file that the pull
 * leaves locked once the unpublished file item on it is gone in Canvas.
 */
const WITNESSES = [
  30, 34, 76, 138, 139, 343, 431, 575, 632, 776, 908, 954, 1198, 1203, 1416,
  1735, 1923, 2019, 2272, 2425,
];

const SEEDS = [...Array.from({ length: RANGE }, (_, i) => i + 1), ...WITNESSES];

/**
 * The seeds of the variants that draw `openOrShow`. Outside the range: a preview
 * without the section for a file left open passed the others (8, 10), and so did
 * one that took a lock off at an upload (16, 19). One with a condition turned
 * round passed them too (13), until the file of that seed opened for its
 * published item under either contents: no seed up to 620 has a line since that
 * is said for one of the two alone, and nothing fails that preview now. And a page that comes to a locked file in the run that takes
 * an item to its binary opened it (1800), and a preview did not know that a file
 * gets another name where its own is taken (2254), or took it for the file of a
 * page that has that name (2026), and asked what is in one that the run deletes
 * first (892). An item outside a run with `-m` whose old file that run replaced
 * was in a conflict, and closed (225), and one that came back with the contents
 * it had was not sent (677). An item got a second copy of a file whose new id a
 * lost answer had held back (1308). Two are for what a run says that Canvas
 * refused a read (1128, 1148).
 */
const DRAWN = [
  ...SEEDS.slice(0, RANGE),
  ...[8, 10, 13, 16, 19, 225, 677, 892, 1128, 1148, 1308, 1800, 2026, 2254],
];

/**
 * The seeds of the variant in which somebody opens and renames a file in Canvas
 * whose item then goes to another binary. Outside the range: a page left a file
 * open that an item was to close (9), or two (304), or one beside a published
 * one (447), an item kept `published: true` on a closed file (115),
 * a dry run announced a file that the run left closed (772), a file was
 * deleted that another module item was on (2005), a file closed for an item
 * was not named (1978), a published item was closed here for another item of
 * its binary, which had a file of its own on Canvas (2298), a pull wrote the
 * file of one item over the binary of another (1525), and a preview named a file
 * as left locked that the run locked for an item (1468).
 */
const RENAMED = [
  ...SEEDS.slice(0, RANGE),
  9,
  115,
  304,
  447,
  772,
  1468,
  1525,
  1978,
  2005,
  2298,
];

const BINARIES = [
  '01-start/_files/a.docx',
  '01-start/_files/b.docx',
  '02-next/_files/c.docx',
];
/**
 * One that no page shows, in the variants that draw `openOrShow` alone: the
 * courses of the others stay what they were.
 */
const OWN = '01-start/_files/own.docx';
const PAGES = [
  '01-start/01-basics.md',
  '01-start/04-late.md',
  '02-next/01-more.md',
];
const WRAPPERS = [
  '01-start/00-first.md',
  '01-start/02-word.md',
  '02-next/02-word.md',
];
const COMMANDS = ['push', 'push', 'sync', 'sync', 'pull'];

afterEach(() => {
  mock.reset();
  process.exitCode = 0;
});

/** What a file item here says, or null when its file is gone. */
function publishedIn(course, itemPath) {
  try {
    return /^published: true$/m.test(course.read(itemPath));
  } catch {
    return null;
  }
}

/** The binary a file item here is for, or null where it is not here. */
function wrappedBy(course, itemPath) {
  try {
    const [, ref] = /^file_ref: (.*)$/m.exec(course.read(itemPath));
    return path.posix.join(path.posix.dirname(itemPath), ref);
  } catch {
    return null;
  }
}

/** The files of a course, from what the scenario says is in it. */
function treeOf({ hasNext, bytes, pages, wrappers }) {
  const holds = (itemPath) => hasNext || !itemPath.startsWith('02-next');
  const link = (from, to) => path.posix.relative(path.posix.dirname(from), to);
  const tree = {};
  for (const [folder, position] of [
    ['01-start', 1],
    ['02-next', 2],
  ]) {
    if (!holds(folder)) continue;
    const category = {
      label: folder,
      position,
      customProps: { published: true },
    };
    tree[`${folder}/_category_.json`] = JSON.stringify(category);
  }
  for (const ref of Object.keys(bytes).filter(holds)) tree[ref] = bytes[ref];
  for (const [page, { published, refs }] of Object.entries(pages)) {
    if (!holds(page)) continue;
    const links = refs.filter(holds).map((ref) => `[x](${link(page, ref)})`);
    tree[page] =
      `---\ntitle: ${page}\npublished: ${published}\n---\n\n` +
      `Text ${links.join(' ')}\n`;
  }
  for (const [wrapper, { published, ref }] of Object.entries(wrappers)) {
    if (!holds(wrapper) || !holds(ref)) continue;
    tree[wrapper] =
      `---\ntitle: ${wrapper}\ncanvas_type: file\n` +
      `file_ref: ${link(wrapper, ref)}\npublished: ${published}\n---\n`;
  }
  return tree;
}

function firstWorld(r) {
  const world = { hasNext: true, bytes: {}, pages: {}, wrappers: {} };
  // Some of the binaries hold the same bytes.
  for (const ref of BINARIES) world.bytes[ref] = r.chance(0.5) ? 'v1' : ref;
  for (const page of PAGES) {
    world.pages[page] = {
      published: r.chance(0.75),
      refs: BINARIES.filter(() => r.chance(0.5)),
    };
  }
  for (const wrapper of WRAPPERS) {
    if (!r.chance(0.6)) continue;
    world.wrappers[wrapper] = {
      published: r.chance(0.4),
      ref: r.pick(BINARIES),
    };
  }
  return world;
}

/** The rows of the file items, as `[path, row]`. */
const fileRows = (course) =>
  Object.values(course.state().modules)
    .flatMap(({ items }) => Object.entries(items || {}))
    .filter(([, row]) => row.canvas_type === 'file');

/** The ids of the files on Canvas that the sync state knows, in any part of it. */
function idsInState(course) {
  const ids = new Set();
  const collect = (value, key) => {
    if (value && typeof value === 'object') {
      for (const [each, inner] of Object.entries(value)) {
        if (/^7\d{3}$/.test(each)) ids.add(Number(each));
        collect(inner, each);
      }
    } else if (/file|canvas_id|^\d+$/.test(key) && /^7\d{3}$/.test(value)) {
      ids.add(Number(value));
    }
  };
  const { modules, files, left_files: left } = course.state();
  collect({ modules, files, left_files: left }, '');
  return ids;
}

/** The files of the course on Canvas, by their place there. */
function filesOnCanvas(course) {
  const files = new Map();
  // The fake hands out its ids from 7000 on.
  for (let id = 7000; id < 7100; id += 1) {
    const file = course.canvas.file(id);
    if (file) files.set(`${file.folder}/${file.name}`, file);
  }
  return files;
}

/**
 * Whether the file on Canvas that a line is about has the contents it has here,
 * as things are now: the one the line gives, or else the one in its place.
 */
function sameAsHere(course) {
  const byPlace = filesOnCanvas(course);
  const contents = new Map();
  for (const [place, file] of byPlace) {
    contents.set(place, file.bytes.toString());
    contents.set(String(file.id), file.bytes.toString());
  }
  const here = new Map(
    [...BINARIES, OWN]
      .filter((ref) => course.has(ref))
      .map((ref) => [ref, course.read(ref)]),
  );
  return ({ ref, id }) => contents.get(id ?? ref) === here.get(ref);
}

/** One edit, here or in Canvas. Says what it did when it was in Canvas. */
function edit(r, world, course) {
  const page = r.pick(PAGES);
  const wrapper = r.pick(WRAPPERS);
  const ref = r.pick(BINARIES);
  const said = world.wrappers[wrapper];
  const kinds = {
    bytes: () => void (world.bytes[ref] = `v${1 + r.int(3)}`),
    unlink: () =>
      void (world.pages[page].refs = BINARIES.filter(() => r.chance(0.5))),
    hidePage: () => void (world.pages[page].published = r.chance(0.5)),
    wrap: () =>
      void (world.wrappers[wrapper] = { published: r.chance(0.4), ref }),
    publish: () => void (said && (said.published = !said.published)),
    retarget: () => void (said && (said.ref = ref)),
    remove: () => void delete world.wrappers[wrapper],
    module: () => void (world.hasNext = !world.hasNext),
    lockInCanvas: () => {
      const files = [...filesOnCanvas(course).values()];
      const file = files.length > 0 ? r.pick(files) : null;
      if (!file) return undefined;
      file.published = r.chance(0.3);
      return `${file.name} ${file.published ? 'opened' : 'locked'} in Canvas`;
    },
    dropInCanvas: () => {
      const rows = fileRows(course);
      const listed = rows.filter(([, row]) => isListed(course, row));
      if (listed.length === 0) return undefined;
      const [itemPath, row] = r.pick(listed);
      course.canvas.dropItem(row.module_item_id);
      return `${itemPath} deleted in Canvas`;
    },
  };
  return kinds[r.pick(Object.keys(kinds))]();
}

/**
 * Open and rename the file of an unpublished file item in Canvas, and have the
 * item name another binary here, with new bytes, that a page may send first.
 * Only a file that no other item is on. Says what it did.
 */
function renameAndRetarget(r, world, course) {
  const rows = fileRows(course);
  const alone = rows.filter(
    ([wrapper, row]) =>
      world.wrappers[wrapper]?.published === false &&
      isListed(course, row) &&
      rows.filter(([, { canvas_id: id }]) => id === row.canvas_id).length === 1,
  );
  if (alone.length === 0) return undefined;
  const [wrapper, row] = r.pick(alone);
  const file = course.canvas.file(row.canvas_id);
  if (!file) return undefined;
  const said = `${file.name} of ${wrapper} opened and renamed in Canvas`;
  file.published = true;
  // Of its own, since Canvas keeps no two files of one name in a folder.
  file.name = `renamed-${file.id}-${file.name}`;
  const others = BINARIES.filter(
    (each) => each !== world.wrappers[wrapper].ref,
  );
  const ref = r.pick(others);
  world.wrappers[wrapper].ref = ref;
  world.bytes[ref] = `v${4 + r.int(3)}`;
  return said;
}

/**
 * What brings a line of a preview that the edits above come to in no seed, or in
 * one of hundreds. Says what it did.
 *
 * - The file of an unpublished file item opened in Canvas, and new contents for
 *   it here.
 * - An unpublished file item that goes, and a published one that comes to its
 *   file, which no page shows (`OWN`): nothing here says what is in that file.
 * - A page that comes to show a binary in whose place a colleague's locked file
 *   is, with the contents of here or others.
 */
function openOrShow(r, world, course) {
  const holds = (itemPath) => world.hasNext || !itemPath.startsWith('02-next');
  const kind = r.pick(['open', 'leave', 'show']);
  const closed = fileRows(course).filter(
    ([wrapper, row]) =>
      world.wrappers[wrapper]?.published === false &&
      isListed(course, row) &&
      course.canvas.file(row.canvas_id),
  );
  if (kind === 'open') {
    if (closed.length === 0) return undefined;
    const [wrapper, row] = r.pick(closed);
    course.canvas.file(row.canvas_id).published = true;
    world.bytes[world.wrappers[wrapper].ref] = `v${7 + r.int(3)}`;
    return `the file of ${wrapper} opened in Canvas`;
  }
  if (kind === 'leave') {
    const on = closed.find(([wrapper]) => wrappedBy(course, wrapper) === OWN);
    const others = WRAPPERS.filter((each) => each !== on?.[0]);
    // Best one that has been published for a while: the file stays closed for
    // it, and whether it does can hang on what is in the file.
    const published = fileRows(course)
      .filter(([wrapper, row]) => row.published && others.includes(wrapper))
      .map(([wrapper]) => wrapper);
    const other = r.pick(on && published.length > 0 ? published : others);
    world.wrappers[other] = { published: on !== undefined, ref: OWN };
    // One that is on it has to be there before it can leave.
    if (!on) return `${other} comes to ${OWN}`;
    delete world.wrappers[on[0]];
    if (r.chance(0.8)) world.bytes[OWN] = `v${r.int(10)}`;
    return `${on[0]} leaves ${OWN}, and ${other} comes to it`;
  }
  const there = filesOnCanvas(course);
  const free = BINARIES.filter((ref) => !there.has(ref) && holds(ref));
  if (free.length === 0) return undefined;
  const ref = r.pick(free);
  const bytes = r.pick([world.bytes[ref], 'zz', 'theirs']);
  course.canvas.addFile({
    folder: path.posix.dirname(ref),
    name: path.posix.basename(ref),
    bytes,
    published: false,
  });
  const page = r.pick(PAGES.filter(holds));
  world.pages[page].refs = [...new Set([...world.pages[page].refs, ref])];
  return `${ref} with "${bytes}" locked in Canvas, for ${page}`;
}

/** What a preview says of a read it was refused, by itself or in the gather. */
const COULD_NOT_ASK =
  /could not be asked|Could not read Canvas file|Canvas file \d+ for .* could not be read/;

/** The reads that Canvas can refuse a run and its previews. */
const READS = {
  'the files of the course': /\/courses\/\d+\/files\?/,
  'the files of a folder': /\/folders\/\d+\/files/,
  'a folder by its path': /\/folders\/by_path/,
  'a file': /\/api\/v1\/files\/\d+$/,
  'the contents of a file': /\/download\/\d+$/,
};

/**
 * What a colleague does in Canvas: lock a file of their own in the place of a
 * binary that is not there yet, with the same bytes or others, just before a
 * file item for it is new here or an unpublished one goes to it, which the author
 * may publish in the same run; or throw a page
 * away, which the next run makes again. Says what they did.
 */
function meddle(r, world, course) {
  const said = [];
  const there = filesOnCanvas(course);
  const free = BINARIES.filter(
    (ref) => !there.has(ref) && (world.hasNext || !ref.startsWith('02-next')),
  );
  const rows = new Map(fileRows(course));
  const unmade = WRAPPERS.filter(
    (each) => !world.wrappers[each] && !rows.has(each),
  );
  const unpublished = WRAPPERS.filter(
    (each) => world.wrappers[each]?.published === false,
  );
  const coming = r.chance(0.5) ? unmade : unpublished;
  if (free.length > 0 && coming.length > 0 && r.chance(0.7)) {
    const ref = r.pick(free);
    const name = path.posix.basename(ref);
    const bytes = r.pick([world.bytes[ref], 'zz', 'theirs']);
    course.canvas.addFile({
      folder: path.posix.dirname(ref),
      name,
      bytes,
      published: false,
    });
    const wrapper = r.pick(coming);
    const published = r.chance(0.2);
    world.wrappers[wrapper] = { published, ref };
    said.push(`${name} with "${bytes}" locked in Canvas, for ${wrapper}`);
  }
  const pages = Object.values(course.state().modules)
    .flatMap(({ items }) => Object.entries(items || {}))
    .filter(([itemPath]) => PAGES.includes(itemPath));
  if (pages.length > 0 && r.chance(0.4)) {
    const [itemPath, row] = r.pick(pages);
    if (course.canvas.page(row.page_url)) {
      course.canvas.dropPage(row.page_url);
      said.push(`${itemPath} thrown away in Canvas`);
    }
  }
  return said;
}

/**
 * A colleague's open file in the place of a binary that is not there yet, with
 * the contents of here or others, and a page or a file item that comes to send
 * the binary over it. Or two file items that trade their binaries, each of which
 * has the file that the other comes to. Says what it did.
 */
function leaveOpen(r, world, course) {
  const holds = (itemPath) => world.hasNext || !itemPath.startsWith('02-next');
  if (r.chance(0.3)) {
    const [one, two] = r.shuffle(WRAPPERS.filter((w) => world.wrappers[w]));
    if (two && world.wrappers[one].ref !== world.wrappers[two].ref) {
      const [first, second] = [one, two].map((each) => world.wrappers[each]);
      [first.ref, second.ref] = [second.ref, first.ref];
      return `${one} and ${two} trade their binaries`;
    }
  }
  const there = filesOnCanvas(course);
  const free = BINARIES.filter((ref) => !there.has(ref) && holds(ref));
  if (free.length === 0) return undefined;
  const ref = r.pick(free);
  const bytes = r.pick([world.bytes[ref], 'zz', 'theirs']);
  course.canvas.addFile({
    folder: path.posix.dirname(ref),
    name: path.posix.basename(ref),
    bytes,
    published: true,
  });
  const from = r.pick([...PAGES, ...WRAPPERS].filter(holds));
  if (PAGES.includes(from)) {
    const { refs } = world.pages[from];
    world.pages[from].refs = [...new Set([...refs, ref])];
  } else {
    world.wrappers[from] = { published: r.chance(0.5), ref };
  }
  return `${ref} with "${bytes}" open in Canvas, for ${from}`;
}

function isListed(course, row) {
  return Object.values(course.state().modules).some(
    ({ canvas_module_id: moduleId }) => {
      try {
        return course.canvas
          .items(moduleId)
          .some((item) => String(item.id) === String(row.module_item_id));
      } catch {
        // A module that is gone from Canvas has no items.
        return false;
      }
    },
  );
}

/** The paths under one title of a report. */
function listedUnder(title, output) {
  const lines = output.split('\n');
  const start = lines.findIndex((line) => line.startsWith(title));
  const rest = start < 0 ? [] : lines.slice(start + 1);
  const end = rest.findIndex((line) => !line.startsWith('  '));
  return rest
    .slice(0, end < 0 ? undefined : end)
    .filter((line) => line.startsWith('  - '))
    .map((line) => line.slice(4));
}

/**
 * The files an upload opened that the run closed later than it could. Not the
 * upload whose answer was lost: only that says which file it went to, so what
 * locks the file is the next upload of it, in this run or the one after it. Nor,
 * in a run that `failed`, the file of an item that did not get away from it and
 * was unpublished where it is: another upload had sent that file, for a page.
 */
function closedLate(course, { unanswered, failed }) {
  const calls = course.canvas.requests();
  const sent = calls.flatMap(({ url }, i) =>
    new URL(url).pathname.endsWith('/upload') ? [i] : [],
  );
  return course.canvas.uploads
    .filter(({ id, open }, i) => {
      if (i === unanswered) return false;
      if (!open || course.canvas.file(id)?.published !== false) return false;
      const locks = ({ method, url, body } = {}) =>
        method === 'PUT' && url.endsWith(`/files/${id}`) && body.locked;
      if (failed && !calls.some(locks)) return false;
      return !locks(calls[sent[i] + 1]);
    })
    .map(({ name }) => name);
}

/** What a run asked Canvas, each request once. */
const reads = (course) => [
  ...new Set(
    course.canvas
      .requests()
      .filter(({ method }) => method === 'GET')
      .map(({ url }) => url),
  ),
];

/** The binaries that a file item here is for. */
const wrappedHere = (course) =>
  WRAPPERS.flatMap((wrapper) => {
    try {
      const [, ref] = /^file_ref: (.*)$/m.exec(course.read(wrapper));
      return [path.posix.join(path.posix.dirname(wrapper), ref)];
    } catch {
      return [];
    }
  });

/** The binaries that a run calls unused, or is to delete, under a file item. */
const calledUnused = (course, output) =>
  wrappedHere(course).filter(
    (ref) =>
      output.includes(`- ${ref}: embedded file`) ||
      output.includes(`- ${ref} ("`),
  );

/** The files a report calls locked and that are open, or the other way round. */
const wronglyNamed = (course, output) =>
  [
    ['Locked on Canvas for', false],
    ['Locked on Canvas before', false],
    ['Locked on Canvas after', false],
    ['Open on Canvas', true],
  ].flatMap(([title, open]) =>
    listedUnder(title, output).filter((line) => {
      const [, id] = /\(Canvas file (\d+)\)/.exec(line);
      const file = course.canvas.file(id);
      return file && (file.published !== false) !== open;
    }),
  );

/** The binaries whose row says that Canvas has them, and it has others. */
function otherBytes(course) {
  const { files } = course.state();
  return BINARIES.filter((ref) => {
    if (!files[ref]) return false;
    let here;
    try {
      here = course.read(ref);
    } catch {
      return false;
    }
    const { canvas_file_id: id, sha256 } = files[ref];
    const there = course.canvas.file(id)?.bytes.toString();
    return sha256 === hashText(here) && there !== undefined && there !== here;
  });
}

/**
 * Run a command, after its dry run, and check what it did to the files. With
 * `dieAt`, the same command died at that write before it, and the two together
 * are held to what one is.
 */
async function runAndCheck(
  course,
  command,
  options,
  {
    die = null,
    unansweredAt = null,
    renaming = false,
    leaving = false,
    forbidden = false,
    afterRefusal = false,
  } = {},
) {
  const isOpen = (file) => file.published !== false;
  const placesBefore = new Set(filesOnCanvas(course).keys());
  const closed = new Map(
    [...filesOnCanvas(course)].filter(([, file]) => !isOpen(file)),
  );
  // What a file held that somebody had locked: no unpublished item was on it.
  const heldBefore = new Map(
    [...closed].map(([place, file]) => [place, String(file.bytes)]),
  );
  // By id as well, since a file can be moved and replaced.
  const closedFiles = [...filesOnCanvas(course).values()].filter(
    (file) => !isOpen(file),
  );
  // The unpublished file items on each file.
  const closing = new Map();
  for (const [, row] of fileRows(course)) {
    const file = course.canvas.file(row.canvas_id);
    if (row.published !== false || !file) continue;
    const place = `${file.folder}/${file.name}`;
    closing.set(place, [...(closing.get(place) ?? []), row]);
  }

  const publishedBefore = new Set(
    fileRows(course)
      .filter(([, row]) => row.published === true)
      .map(([itemPath]) => itemPath),
  );
  const fileBefore = new Map(
    fileRows(course).map(([itemPath, row]) => [itemPath, row.canvas_id]),
  );
  const saidBefore = new Set(
    WRAPPERS.filter((wrapper) => publishedIn(course, wrapper)),
  );

  if (die) await course.die(command, die.at, options, die);
  // The files that one file item alone is on, with no page's row on it either.
  const { files: ofPages } = course.state();
  const holders = [
    ...Object.values(ofPages).map((row) => row.canvas_file_id),
    ...fileRows(course).map(([, row]) => row.canvas_id),
  ].map(String);
  const knownBefore = new Map(
    fileRows(course)
      .map(([itemPath, row]) => [itemPath, row.canvas_id])
      .filter(
        ([, id]) => holders.filter((each) => each === String(id)).length === 1,
      ),
  );
  const hasSame = sameAsHere(course);
  // A `status` says what a sync would do, which a pull is not. Its dry run is
  // held to it like any other: it names the file that the pull leaves locked.
  if (command !== 'pull') await checkStatus(course, options);
  const { output: dry, inPart } = await previewOf(() =>
    course.run(command, { ...options, dryRun: true }),
  );
  assert.deepEqual(inPart, [], 'a dry run gave up on an item');
  assert.deepEqual(course.canvas.writes(), [], 'a dry run wrote to Canvas');
  assert.deepEqual(calledUnused(course, dry), [], 'called unused');
  const asked = reads(course);
  const announced = listedUnder('Would unlock on Canvas', dry).map((line) =>
    line.replace(/ (has|have) it locked/, ' had it locked'),
  );
  const {
    pending_locks: pending = {},
    // Files an earlier run took such an item from and did not get to open.
    pending_unlocks: owed = {},
  } = course.state();

  process.exitCode = 0;
  const { output, upload = null } =
    unansweredAt === null
      ? { output: await course.run(command, options) }
      : await course.unanswered(command, unansweredAt, options);
  const failed = process.exitCode !== 0;
  // Nothing but the read was refused, and the preview was refused it too. Not
  // where it had the file from a list: it asks for no file that a list gave it,
  // and the run asks once more before it takes the lock off.
  const isListedOnly =
    /would not say whether it is still locked \(Canvas API GET/.test(output) &&
    asked.some((url) => /\/files\?/.test(url));
  if (dry && failed && forbidden && !isListedOnly) {
    assert.match(dry, COULD_NOT_ASK, `a refused read\n${output}`);
  }
  // A run that failed got an answer to a write that a preview cannot foresee.
  if (dry && !failed) {
    assert.deepEqual(
      foreseen(dry, hasSame),
      lockLines(output),
      `lines about a lock\n${dry}\n${output}`,
    );
    assert.deepEqual(
      wouldGoOver(dry, hasSame),
      wentOver(output),
      `contents over a locked file\n${dry}\n${output}`,
    );
    assert.deepEqual(
      placesApart(dry, output),
      [],
      `where a file is\n${dry}\n${output}`,
    );
    const answered = new Set(reads(course));
    assert.deepEqual(
      asked.filter((each) => !answered.has(each)),
      [],
      'a dry run asked what the run does not',
    );
  }
  assert.deepEqual(calledUnused(course, output), [], 'called unused');
  for (const [itemPath, row] of fileRows(course)) {
    if (failed || publishedIn(course, itemPath) === null) continue;
    if (!isListed(course, row)) continue;
    assert.ok(course.canvas.file(row.canvas_id), `the file of ${itemPath}`);
  }
  assert.deepEqual(wronglyNamed(course, output), [], 'named');
  const known = idsInState(course);
  const lostSight = fileRows(course)
    .filter(([itemPath, row]) => {
      const id = knownBefore.get(itemPath);
      if (id === undefined || id === row.canvas_id || known.has(id))
        return false;
      // The old id of one that was replaced answers with the new file.
      return (
        String(course.canvas.file(id)?.id) === String(id) &&
        !new RegExp(`(Canvas file |/files/)${id}\\b`).test(output)
      );
    })
    .map(([itemPath]) => itemPath);
  if (!failed) assert.deepEqual(lostSight, [], 'left a file');
  assert.deepEqual(
    closedLate(course, { unanswered: upload, failed }),
    [],
    'locked late',
  );
  assert.deepEqual(otherBytes(course), [], 'other bytes');
  const files = filesOnCanvas(course);
  const stillClosed = new Set(
    closedFiles.map(({ id }) => course.canvas.file(id)).filter(Boolean),
  );
  for (const [place, file] of files) {
    if (isOpen(file) || stillClosed.has(file) || closed.has(place)) {
      continue;
    }
    // Locked until an upload of an earlier run opened it.
    if (file.id in pending) continue;
    const rows = new Map(fileRows(course));
    const closers = [...new Set([...rows.keys(), ...WRAPPERS])].filter(
      (itemPath) =>
        (String(rows.get(itemPath)?.canvas_id) === String(file.id) ||
          // An item that failed on the way to this file has the row it had, or
          // none when the run was to make it. And after a rename in Canvas the
          // binary has two files there, with the item on the other one.
          ((failed || renaming) && wrappedBy(course, itemPath) === place)) &&
        publishedIn(course, itemPath) !== true,
    );
    // Beside a locked file that somebody renamed, the binary goes up again under
    // its own name and is locked as that one is. The report says so. A run that
    // Canvas refused the read of a file cannot tell that a page of its own sent
    // new contents over it, so the row of an item outside the run keeps the old
    // id until Canvas answers; the report names the item. And after a
    // run that was refused the read of a file, a new item on it sent the same
    // bytes again, and an item that leaves that file reads as closed by somebody
    // in Canvas: in doubt its next file is closed, and the report names it.
    const told = [
      ', and left locked',
      ', and left locked with a file item on it',
      ' for',
    ].flatMap((title) => listedUnder(`Locked on Canvas${title}`, output));
    const isTold = told.some((line) =>
      line.includes(`(Canvas file ${file.id})`),
    );
    // So it does after a run that died: an item that had not left its file by then
    // takes along the lock that somebody set on it since.
    if ((renaming || leaving || forbidden || afterRefusal || die) && isTold) {
      continue;
    }
    // An unpublished item that is gone on Canvas closes the file of the binary it
    // wraps here, a colleague's open one of that name included, while its row has
    // the file it was on. The report names that file.
    const hasGoneCloser = [...rows].some(
      ([itemPath, row]) =>
        wrappedBy(course, itemPath) === place &&
        publishedIn(course, itemPath) === false &&
        !isListed(course, row),
    );
    if (hasGoneCloser && isTold) continue;
    // What goes up for a binary whose file somebody had locked is locked in its
    // stead when the run deleted that file, or sent the contents of another
    // binary over it, in whichever folder it goes up: two file items that trade
    // their binaries, or one that takes the binary of an item that is gone here.
    // The run says so, which can be the one that died before this one, whose
    // report nothing here read.
    const isHeir = [...rows].some(([itemPath, row]) => {
      const ref = wrappedBy(course, itemPath);
      const before = closed.get(ref);
      if (String(row.canvas_id) !== String(file.id) || !before) return false;
      const there = course.canvas.file(before.id);
      return !there || String(there.bytes) !== heldBefore.get(ref);
    });
    if (isHeir && (die || isTold)) continue;
    assert.notDeepEqual(
      closers,
      [],
      `${place} was closed, and nothing here said so`,
    );
  }
  for (const [place, { id: closedId }] of closed) {
    const file = files.get(place);
    if (!file || !isOpen(file)) continue;
    // Moved out of the way, still locked, for the one that is there now.
    const moved = course.canvas.file(closedId);
    if (moved && moved !== file && !isOpen(moved)) {
      // Not with the contents it had: where it took those of another binary,
      // they went up in its place again, and somebody had closed them.
      const isTheirs =
        !closing.has(place) &&
        fileRows(course).some(
          ([itemPath, row]) =>
            String(row.canvas_id) === String(file.id) &&
            wrappedBy(course, itemPath) === place &&
            (publishedBefore.has(itemPath) || !saidBefore.has(itemPath)),
        );
      const held = heldBefore.get(place);
      assert.ok(
        !isTheirs ||
          String(file.bytes) !== held ||
          String(moved.bytes) === held,
        `what somebody had closed at ${place} went up open`,
      );
      continue;
    }
    // Canvas refused the lock, which the next run sets.
    if (failed && course.state().pending_locks?.[file.id]) continue;
    const says = fileRows(course).some(
      ([itemPath, row]) =>
        String(row.canvas_id) === String(file.id) &&
        publishedIn(course, itemPath),
    );
    assert.ok(
      command !== 'pull' && (says || closing.has(place) || closedId in owed),
      `${place} was opened, and nothing here said so`,
    );
    if (says) {
      const publishing = fileRows(course).some(
        ([itemPath, row]) =>
          String(row.canvas_id) === String(file.id) &&
          saidBefore.has(itemPath) &&
          !publishedBefore.has(itemPath) &&
          String(fileBefore.get(itemPath) ?? closedId) === String(closedId),
      );
      const leftIt = closing.get(place)?.every((row) => !isListed(course, row));
      assert.ok(
        publishing || leftIt,
        `${place} was opened for a file item nobody published here`,
      );
      continue;
    }
    // Opened for the item the run took off it, so no such item is still there.
    const stays = fileRows(course)
      .filter(
        ([itemPath, row]) =>
          String(row.canvas_id) === String(file.id) &&
          isListed(course, row) &&
          publishedIn(course, itemPath) === false,
      )
      .map(([itemPath]) => itemPath);
    assert.deepEqual(
      stays,
      [],
      `${place} was opened under an unpublished file item`,
    );
  }
  const unlocked = listedUnder('Unlocked on Canvas', output);
  for (const line of failed ? [] : announced) {
    // A line with a condition is an unlock in that case alone.
    if (line.includes(', if that file has')) continue;
    assert.ok(unlocked.includes(line), `${line} was announced, not unlocked`);
  }
  for (const line of command === 'pull' ? [] : unlocked) {
    assert.ok(
      announced.some((each) => each.split(',')[0] === line),
      `${line} was unlocked, unannounced`,
    );
  }

  if (command !== 'pull' && !failed) {
    const { pending_unlocks: left } = course.state();
    assert.equal(left, undefined, 'an unlock is pending');
  }

  const lost = lostOpen(course, upload, placesBefore);
  if (command !== 'sync' || options.module || failed) return lost;
  for (const [itemPath, row] of fileRows(course)) {
    // A file item gone on one side has a row until a prune.
    if (!isListed(course, row)) continue;
    const said = publishedIn(course, itemPath);
    if (said === null) continue;
    const file = course.canvas.file(row.canvas_id);
    const open = isOpen(file);
    assert.equal(row.published, open, `the lock and the row of ${itemPath}`);
    assert.equal(said, open, `the lock and the file ${itemPath}`);
  }
  return lost;
}

/**
 * A `status`, held to the dry run of what it speaks of, a sync that prunes
 * nothing: it writes nothing and has the same lines about a lock.
 */
async function checkStatus(course, { module: only }) {
  const options = only ? { module: only } : {};
  const before = JSON.stringify(course.state());
  const { output: status, inPart } = await previewOf(() =>
    course.run('status', options),
  );
  assert.deepEqual(inPart, [], '`status` gave up on an item');
  assert.deepEqual(course.canvas.writes(), [], '`status` wrote to Canvas');
  assert.equal(
    JSON.stringify(course.state()),
    before,
    '`status` wrote a state',
  );
  assert.deepEqual(calledUnused(course, status), [], 'called unused');
  const dry = await course.run('sync', { ...options, dryRun: true });
  assert.deepEqual(
    lockLines(status),
    lockLines(dry),
    `lines about a lock\n${status}\n${dry}`,
  );
}

/**
 * The file that an upload without an answer made and left open, when nothing in
 * the sync state says where it went, or null. Only a file that is new: bytes
 * that went over one that was there left it as it was.
 */
function lostOpen(course, upload, placesBefore) {
  if (upload === null) return null;
  const { id, folder, name } = course.canvas.uploads[upload];
  const file = course.canvas.file(id);
  if (!file || file.published === false) return null;
  if (placesBefore.has(`${folder}/${name}`)) return null;
  const { unanswered_uploads: marks = {}, pending_locks: pending = {} } =
    course.state();
  const marked = Object.keys(marks).includes(`${folder}/${name}`);
  return marked || id in pending ? null : file;
}

/** Run a push or a sync that Canvas may refuse a lock, and then one it does not. */
async function runRefused(course, command, options) {
  course.canvas.failNext('PUT', /\/files\/\d+$/);
  await runAndCheck(course, command, options);
  course.canvas.failNext(null, /./);
  const { pending_locks: pending = {} } = course.state();
  await runAndCheck(course, command, options);
  assert.equal(course.state().pending_locks, undefined, 'a lock is pending');
  for (const id of Object.keys(pending)) {
    const file = course.canvas.file(id);
    if (!file || file.published === false) continue;
    const says = fileRows(course).some(
      ([itemPath, row]) =>
        String(row.canvas_id) === String(file.id) &&
        publishedIn(course, itemPath),
    );
    assert.ok(says, `${file.name} was left open`);
  }
}

/**
 * Run a push or a sync, and its previews, that Canvas refuses a kind of read,
 * and then one that it answers. The first may leave out what it could not ask
 * after and says so; it may open no file for that, and the second does the rest.
 */
async function runForbidden(course, command, options, pattern) {
  const allow = course.refuseReads(pattern);
  try {
    await runAndCheck(course, command, options, { forbidden: true });
  } finally {
    allow();
  }
  await runAndCheck(course, command, options, { afterRefusal: true });
}

async function runSeed(
  t,
  seed,
  {
    refusing = false,
    dying = false,
    losing = false,
    renaming = false,
    meddling = false,
    leaving = false,
    showing = false,
    cutting = false,
    forbidding = false,
  } = {},
) {
  const r = rng(seed);
  // Of their own, so that a seed is the same course with and without.
  const dies = rng(seed + 100000);
  const renames = rng(seed + 200000);
  const meddles = rng(seed + 300000);
  const shows = rng(seed + 400000);
  const opens = rng(seed + 500000);
  const world = firstWorld(r);
  if (showing || cutting || forbidding) world.bytes[OWN] = 'v1';
  let tree = treeOf(world);
  // One course in four has too many files for one page of their list, so a run
  // asks the folder what is in the place of an upload (`filesInPlace`).
  const crowd = seed % 4 === 1 ? 650 : 0;
  const course = filesCourse(t, tree, {
    files: Array.from({ length: crowd }, (_, n) => ({
      id: 100000 + n,
      folder: 'elsewhere',
      name: `f${n}.txt`,
      bytes: 'x',
    })),
  });
  course.seed = seed;
  const steps = [];
  try {
    steps.push(JSON.stringify(world), 'first run');
    await runAndCheck(course, r.pick(['push', 'sync']), {});
    for (let round = 0; round < 4; round += 1) {
      // What a run wrote into the files stays, unless an edit changes it.
      for (const [wrapper, said] of Object.entries(world.wrappers)) {
        if (!(wrapper in tree)) continue;
        said.published = publishedIn(course, wrapper) ?? said.published;
      }
      for (let edits = 1 + r.int(2); edits > 0; edits -= 1) {
        const inCanvas = edit(r, world, course);
        if (inCanvas) steps.push(inCanvas);
      }
      if (renaming) {
        const renamed = renameAndRetarget(renames, world, course);
        if (renamed) steps.push(renamed);
      }
      if (meddling) steps.push(...meddle(meddles, world, course));
      if (leaving) {
        const said = leaveOpen(opens, world, course);
        if (said) steps.push(said);
      }
      let leaves = false;
      if (showing || cutting || forbidding) {
        const said = openOrShow(shows, world, course);
        if (said) steps.push(said);
        leaves = said?.includes(' leaves ') ?? false;
      }
      const next = treeOf(world);
      for (const file of Object.keys(tree)) {
        if (!(file in next)) course.remove(file);
      }
      for (const [file, text] of Object.entries(next)) course.write(file, text);
      tree = next;

      const command = r.pick(COMMANDS);
      const options = {};
      if (command !== 'pull' && r.chance(0.6)) options.pruneCanvas = true;
      if (r.chance(0.2)) options.module = '01-start';
      // Without a prune the item that leaves its file is on it still.
      if (leaves && command !== 'pull') options.pruneCanvas = true;
      steps.push(
        JSON.stringify(world),
        `${command} ${JSON.stringify(options)}`,
      );
      if (refusing && command !== 'pull') {
        await runRefused(course, command, options);
      } else if (forbidding && command !== 'pull') {
        const kind = shows.pick(Object.keys(READS));
        steps.push(`${kind} refused`);
        await runForbidden(course, command, options, READS[kind]);
      } else if (cutting && command !== 'pull') {
        const at = 1 + shows.int(2);
        steps.push(`upload ${at} cut from its answer`);
        const die = { at, upload: true };
        await runAndCheck(course, command, options, { die });
      } else {
        const breaks = (dying || losing) && command !== 'pull';
        const at = breaks ? 1 + dies.int(losing ? 3 : 8) : null;
        const how = losing ? dies.pick(['lost', 'read', 'unanswered']) : null;
        if (breaks) steps.push(`${how ?? 'landed'} ${at}`);
        const lost =
          breaks && how === 'unanswered'
            ? await runAndCheck(course, command, options, { unansweredAt: at })
            : null;
        const die = breaks && how !== 'unanswered' && { at, [how]: true };
        await runAndCheck(course, command, options, { die, renaming, leaving });
        // The run after it closed the file, so the first one was to: it had to
        // leave word, since no run may be the last for a while.
        assert.notEqual(
          lost && course.canvas.file(lost.id)?.published,
          false,
          `${lost?.name} was left open by a lost answer, unknown to the state`,
        );
      }
      // A run that died between the new module item of a file and the delete of
      // the old one leaves two on Canvas. The next run takes the new one for
      // the item's own (`next_file` on its row). A sync once took it for an item
      // somebody had added there, wrote a second file for it here and numbered
      // the files anew, and the seed ended at that point, unseen.
      if (dying || cutting || losing || renaming) {
        assert.deepEqual(
          Object.keys(tree).filter((file) => !course.has(file)),
          [],
          'a file here lost its name',
        );
      }
    }
  } catch (err) {
    throw new Error(`seed ${seed}: ${err.message}\n${steps.join('\n')}`, {
      cause: err,
    });
  }
}

// `mock.reset()` lets go of the fakes of a seed. `mock.restoreAll()` keeps them,
// and goes through all of them again after every seed that follows.
describe('the locks of the files of a random course', () => {
  it('hold for every seed', async (t) => {
    for (const seed of SEEDS) {
      await runSeed(t, seed);
      mock.reset();
    }
  });

  it('are set by the next run when Canvas refuses one', async (t) => {
    for (const seed of SEEDS) {
      await runSeed(t, seed, { refusing: true });
      mock.reset();
    }
  });

  it('hold when somebody opens and renames a file in Canvas', async (t) => {
    for (const seed of RENAMED) {
      await runSeed(t, seed, { renaming: true });
      mock.reset();
    }
  });

  it('hold when a colleague locks a file of that name or drops a page', async (t) => {
    for (const seed of SEEDS) {
      await runSeed(t, seed, { meddling: true });
      mock.reset();
    }
  });

  it('hold when a colleague has an open file of that name', async (t) => {
    for (const seed of SEEDS) {
      await runSeed(t, seed, { leaving: true });
      mock.reset();
    }
  });

  it('hold when a file is opened in Canvas or a page comes to a locked one', async (t) => {
    for (const seed of DRAWN) {
      await runSeed(t, seed, { showing: true });
      mock.reset();
    }
  });

  it('hold when the run before was cut between an upload and its answer', async (t) => {
    for (const seed of DRAWN) {
      await runSeed(t, seed, { cutting: true });
      mock.reset();
    }
  });

  it('hold when Canvas refuses a read', async (t) => {
    for (const seed of DRAWN) {
      await runSeed(t, seed, { forbidding: true });
      mock.reset();
    }
  });

  it('hold when the run before died at one of its writes', async (t) => {
    for (const seed of SEEDS) {
      await runSeed(t, seed, { dying: true });
      mock.reset();
    }
  });

  it('hold when a write or an answer of the run before was lost', async (t) => {
    for (const seed of SEEDS) {
      await runSeed(t, seed, { losing: true });
      mock.reset();
    }
  });
});

// Seeds from beyond the range, each with the variants that failed once.
describe('the locks of the files of one random course', () => {
  for (const [seed, variants, what] of [
    [
      3339,
      [{}, { renaming: true }, { meddling: true }],
      'the number a moved file gets beside one that a page sent',
    ],
    [
      3393,
      [{}, { dying: true }, { losing: true }],
      'the file closed for an item that is gone on Canvas',
    ],
    [3679, [{ showing: true }], 'no other name for a file the run deletes'],
    [3708, [{ cutting: true }], 'the lock on a file that a cut run sent'],
    [3991, [{ dying: true }], 'the lock an item takes along after a cut run'],
  ]) {
    for (const variant of variants) {
      const how = Object.keys(variant)[0] ?? 'plain';
      it(`seed ${seed}, ${how}: ${what}`, async (t) => {
        await runSeed(t, seed, variant);
        mock.reset();
      });
    }
  }
});
