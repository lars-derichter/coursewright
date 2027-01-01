const fs = require('fs');
const path = require('path');
const { mock } = require('node:test');

const { fakeCanvasModules } = require('./canvas-modules-fake');

const { applyPlan } = require('../../lib/sync/apply');
const { plan } = require('../../lib/sync/plan');
const {
  gatherCanvas,
  gatherLocal,
  localFileHash,
} = require('../../lib/sync/gather');
const { setFrontmatterKey } = require('../../lib/convert/frontmatter');
const { setFolderPublished } = require('../../lib/project/category-file');
const { finalPathsOf } = require('../../lib/sync/paths');
const canvasModules = require('../../lib/canvas/modules');

/**
 * Random courses for the planner's invariant test
 * (`test/sync/plan-invariants.test.js`), built on the two fuzzers of the
 * review: the flat-module plan fuzz and the subfolder fuzz that applies its
 * plans to the stateful Canvas fake.
 *
 * A scenario is a function of its seed and nothing else. It builds a course on
 * one side (a local tree, or modules in the fake Canvas), copies it to the
 * other with a real run, damages the sync state or not, makes up to three edits
 * on either side, publishes some of it, and then hands the gathered inputs to
 * the checks. Items are
 * links and text headers, the two module items the fake answers every request
 * for, so the real executor can apply a plan; `widenInputs` retypes them as
 * pages, assignments, discussions and quizzes with content changes and
 * uncommitted files for the checks that only plan.
 *
 * Link items are known by the last segment of their URL (`k12`), subfolders by
 * an `id` file in its `_files/`, which the scanner skips, Canvas text headers by title.
 *
 * Nothing here leaves the process: the fake replaces `fetch`, and the test file
 * replaces it with a function that throws before the first world exists.
 */

const COURSE_ID = 4242;
const CLEAN = { available: true, paths: new Set(), files: new Set() };
const NOW = '2026-12-11T12:00:00.000Z';

const pad = (n) => String(n).padStart(2, '0');

// ---------------------------------------------------------------------------
// Seeded randomness
// ---------------------------------------------------------------------------

/** mulberry32: small, fast, and the same sequence on every platform. */
function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n) => Math.floor(next() * n),
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    shuffle: (list) => {
      const out = [...list];
      for (let i = out.length - 1; i > 0; i -= 1) {
        const j = Math.floor(next() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

// ---------------------------------------------------------------------------
// Worlds: a course folder, a fake Canvas and a sync state
// ---------------------------------------------------------------------------

function linkFile(title, key) {
  return (
    `---\ntitle: ${title}\ncanvas_type: external_url\n` +
    `external_url: https://example.com/${key}\n---\n`
  );
}

function emptyState() {
  return {
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: COURSE_ID,
    modules: {},
    icons: {},
    files: {},
  };
}

function writeTree(courseDir, tree) {
  for (const [relative, contents] of Object.entries(tree)) {
    const full = path.join(courseDir, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents, 'utf8');
  }
}

/**
 * A fresh world in its own folder under `root`. The previous world's fake is
 * taken down first, and the console is silenced again after it, because the
 * scanner warns about what the edits do to the tree.
 */
function createWorld(root, name, tree = {}) {
  mock.restoreAll();
  for (const level of ['log', 'warn', 'error']) {
    mock.method(console, level, () => {});
  }
  const dir = path.join(root, name);
  const courseDir = path.join(dir, 'course');
  fs.mkdirSync(courseDir, { recursive: true });
  writeTree(courseDir, tree);
  return {
    dir,
    courseDir,
    state: emptyState(),
    fake: fakeCanvasModules(),
    log: [],
  };
}

function destroyWorld(world) {
  mock.restoreAll();
  fs.rmSync(world.dir, { recursive: true, force: true });
}

/**
 * A folder's entries sorted by name. `readdir` order is the file system's, and
 * it differs between platforms, which would make one seed two scenarios.
 */
function listDir(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/** Every file and folder under `course/`, path to contents (null for a folder). */
function snapshotLocal(world) {
  const out = {};
  const walk = (dir, rel) => {
    for (const entry of listDir(dir)) {
      const full = path.join(dir, entry.name);
      const relative = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        out[`${relative}/`] = null;
        walk(full, relative);
      } else {
        out[relative] = fs.readFileSync(full, 'utf8');
      }
    }
  };
  walk(world.courseDir, '');
  return out;
}

/** Every Canvas module with its items in position order. */
async function snapshotCanvas() {
  const modules = (await canvasModules.listModules(COURSE_ID)) || [];
  const out = [];
  for (const mod of modules) {
    const items = await canvasModules.listModuleItems(COURSE_ID, mod.id);
    const { id, name, published } = mod;
    out.push({ id, name, published, items });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Running the engine as the commands do
// ---------------------------------------------------------------------------

/** The policies the four commands build (`cli/canvas/*.js`). */
const POLICIES = {
  sync: (extra = {}) => ({
    write: { canvas: true, local: true },
    conflict: 'newest',
    order: 'ask',
    ...extra,
  }),
  push: (extra = {}) => ({
    write: { canvas: true, local: false },
    conflict: 'local',
    adopt: 'local',
    ...extra,
  }),
  pull: (extra = {}) => ({
    write: { canvas: false, local: true },
    conflict: 'canvas',
    adopt: 'canvas',
    ...extra,
  }),
  status: (extra = {}) => ({
    write: { canvas: false, local: false },
    conflict: 'newest',
    adopt: null,
    ...extra,
  }),
};

async function gather(world) {
  const local = gatherLocal({ courseDir: world.courseDir, gitDirty: CLEAN });
  const canvas = await gatherCanvas({ courseId: COURSE_ID, base: world.state });
  return { base: world.state, local, canvas };
}

/**
 * Plan, and plan again with every parked question answered, the way a command
 * re-plans after asking. `answers` picks the answer to an order or conflict
 * question; a parked rename is always confirmed, as a `y` would.
 */
function planAnswered(inputs, policy, answers = {}) {
  let report = plan({ ...inputs, policy });
  let planned = policy;
  const { pending } = report;
  if (
    pending.order.length + pending.conflicts.length + pending.renames.length >
    0
  ) {
    const resolved = { conflicts: {}, order: {}, renames: {} };
    for (const entry of pending.order) {
      resolved.order[entry.folder] = answers.order || 'skip';
    }
    for (const entry of pending.conflicts) {
      resolved.conflicts[entry.itemPath ?? entry.moduleFolder] =
        answers.conflict || 'skip';
    }
    for (const entry of pending.renames) {
      resolved.renames[entry.from] = entry.to;
    }
    planned = { ...policy, resolved };
    report = plan({ ...inputs, policy: planned });
  }
  return { report, planned };
}

/** Whether a command with this policy would carry the plan out at all. */
function applies(policy, report) {
  const writes = policy.write || {};
  return (
    (writes.canvas !== false || writes.local !== false) &&
    !report.collision &&
    report.actions.length > 0
  );
}

/** Apply a plan to the world with the real executor; the outcome and its log. */
async function applyTo(world, inputs, report) {
  const logs = [];
  const outcome = await applyPlan(report, {
    courseId: COURSE_ID,
    courseDir: world.courseDir,
    repoDir: world.dir,
    state: world.state,
    gitDirty: CLEAN,
    canvasContent: inputs.canvas.content,
    save: () => {},
    now: () => NOW,
    log: {
      info: () => {},
      verbose: () => {},
      warn: (message) => logs.push(`warn: ${message}`),
      error: (message) => logs.push(`error: ${message}`),
    },
  });
  return { outcome, logs };
}

/** One whole command: gather, plan with answers, apply. */
async function runCommand(world, policy, answers) {
  const inputs = await gather(world);
  const { report, planned } = planAnswered(inputs, policy, answers);
  let result = { outcome: { applied: [], errors: [] }, logs: [] };
  if (applies(policy, report)) result = await applyTo(world, inputs, report);
  return { inputs, report, planned, ...result };
}

// ---------------------------------------------------------------------------
// Generating a scenario
// ---------------------------------------------------------------------------

function numberEntries(r, count, style) {
  const numbers = [];
  for (let i = 0; i < count; i += 1) {
    numbers.push(style === 'sparse' ? (i + 1) * 10 : i + 1);
  }
  if (style === 'dup' && count > 1) {
    const at = 1 + r.int(count - 1);
    numbers[at] = numbers[at - 1];
  }
  if (style === 'missing' && count > 0) numbers[r.int(count)] = null;
  return numbers;
}

/** One or two modules; the first with up to three subfolders, or none. */
function genLocalTree(r, counters) {
  const tree = {};
  const moduleCount = r.chance(0.4) ? 2 : 1;
  for (let m = 0; m < moduleCount; m += 1) {
    const folder = `${pad(m + 1)}-mod${m + 1}`;
    const style =
      m === 0
        ? r.pick(['dense', 'dense', 'sparse', 'dup', 'missing'])
        : 'dense';
    const subCount = m === 0 ? r.int(4) : r.int(2);
    const rootFiles = 1 + r.int(4);
    const kinds = r.shuffle([
      ...Array(subCount).fill('dir'),
      ...Array(rootFiles).fill('file'),
    ]);
    const numbers = numberEntries(r, kinds.length, style);
    kinds.forEach((kind, index) => {
      const prefix = numbers[index] == null ? '' : `${pad(numbers[index])}-`;
      if (kind === 'file') {
        const key = `k${(counters.key += 1)}`;
        tree[`${folder}/${prefix}${key}.md`] = linkFile(key.toUpperCase(), key);
        return;
      }
      const id = `s${(counters.dir += 1)}`;
      const dir = `${folder}/${prefix}${id}`;
      tree[`${dir}/_files/id`] = id;
      if (r.chance(0.5)) {
        tree[`${dir}/_category_.json`] =
          `${JSON.stringify({ label: id.toUpperCase() })}\n`;
      }
      const childCount = r.chance(0.12) ? 0 : 1 + r.int(3);
      const childStyle = r.pick(['dense', 'dense', 'sparse', style]);
      const childNumbers = numberEntries(r, childCount, childStyle);
      for (let c = 0; c < childCount; c += 1) {
        const key = `k${(counters.key += 1)}`;
        const p = childNumbers[c] == null ? '' : `${pad(childNumbers[c])}-`;
        tree[`${dir}/${p}${key}.md`] = linkFile(key.toUpperCase(), key);
      }
    });
  }
  return tree;
}

/** One or two Canvas modules: headers at random, items indented under them. */
function genCanvasInit(r, counters) {
  const modules = [];
  const moduleCount = r.chance(0.4) ? 2 : 1;
  for (let m = 0; m < moduleCount; m += 1) {
    const items = [];
    const count = 1 + r.int(7);
    let open = false;
    for (let i = 0; i < count; i += 1) {
      if (r.chance(0.3)) {
        const id = `s${(counters.dir += 1)}`;
        items.push({
          type: 'SubHeader',
          title: id.toUpperCase(),
          indent: r.chance(0.1) ? 1 : 0,
        });
        open = true;
        continue;
      }
      const key = `k${(counters.key += 1)}`;
      // Mostly under an open header; now and then a loose indent, which the
      // Canvas UI allows anywhere.
      const indent = open ? (r.chance(0.7) ? 1 : 0) : r.chance(0.1) ? 1 : 0;
      if (indent === 0) open = false;
      items.push({
        type: 'ExternalUrl',
        title: key.toUpperCase(),
        indent,
        external_url: `https://example.com/${key}`,
      });
    }
    modules.push({ name: `Mod${m + 1}`, items });
  }
  return modules;
}

const CANVAS_OPS = [
  'c_add_under',
  'c_add_above',
  'c_add_between',
  'c_add_after_block',
  'c_add_end',
  'c_move',
  'c_move',
  'c_move_header',
  'c_move_block',
  'c_indent',
  'c_retitle_header',
  'c_dup_header_title',
  'c_delete_header',
  'c_delete',
  'c_add_header',
  'c_add_header_dup',
  'c_retitle',
  'c_move_to_module',
  'c_empty_and_delete_module',
  'c_delete_module',
];
const LOCAL_OPS = [
  'l_add',
  'l_add_dir',
  'l_move',
  'l_move',
  'l_swap',
  'l_rename_dir',
  'l_relabel_dir',
  'l_delete',
  'l_delete_dir',
  'l_retitle',
  'l_move_module',
  'l_move_module',
  'l_delete_module',
];

/**
 * The scenario for one seed, as plain data. Every edit carries raw random
 * numbers that are resolved against the world as it stands when the edit
 * runs, so a scenario stays valid when edits are taken out of it by hand.
 */
function genScenario(seed) {
  const r = rng(seed);
  const counters = { key: 0, dir: 0 };
  const scenario = { seed };
  if (r.chance(0.25)) {
    scenario.origin = 'canvas';
    scenario.canvasInit = genCanvasInit(r, counters);
  } else {
    scenario.origin = 'local';
    scenario.tree = genLocalTree(r, counters);
  }
  const roll = r.next();
  scenario.baseMod =
    roll < 0.68
      ? { kind: 'keep' }
      : roll < 0.86
        ? { kind: 'drop', picks: [r.next(), r.next()] }
        : { kind: 'empty' };
  const editCount = r.chance(0.1) ? 0 : 1 + r.int(3);
  scenario.edits = [];
  for (let i = 0; i < editCount; i += 1) {
    const op = r.chance(0.6) ? r.pick(CANVAS_OPS) : r.pick(LOCAL_OPS);
    scenario.edits.push({
      op,
      rolls: [r.next(), r.next(), r.next(), r.next()],
      n: (counters.key += 1),
      d: (counters.dir += 1),
    });
  }
  scenario.policySeed = r.int(1e9);
  return scenario;
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

const at = (list, roll) =>
  list.length === 0 ? null : list[Math.floor(roll * list.length)];

function localIndex(world) {
  const files = [];
  const dirs = [];
  const modules = [];
  for (const mod of listDir(world.courseDir)) {
    if (!mod.isDirectory() || mod.name.startsWith('_')) continue;
    modules.push(mod.name);
    const modDir = path.join(world.courseDir, mod.name);
    for (const entry of listDir(modDir)) {
      if (entry.name.startsWith('_') || entry.name.startsWith('.')) continue;
      const rel = `${mod.name}/${entry.name}`;
      if (entry.isDirectory()) {
        dirs.push({ module: mod.name, name: entry.name, rel });
        const sub = path.join(modDir, entry.name);
        for (const child of listDir(sub)) {
          if (child.name.startsWith('_') || !child.isFile()) continue;
          files.push({
            module: mod.name,
            dir: rel,
            name: child.name,
            rel: `${rel}/${child.name}`,
          });
        }
      } else if (entry.isFile()) {
        files.push({ module: mod.name, dir: mod.name, name: entry.name, rel });
      }
    }
  }
  return { files, dirs, modules: modules.sort() };
}

const prefixNumber = (name) => {
  const m = name.match(/^(\d+)-/);
  return m ? Number(m[1]) : null;
};
const stripPrefix = (name) => name.replace(/^\d+-/, '');

async function applyCanvasEdit(world, edit, note) {
  const [a, b, c, d] = edit.rolls;
  const mods = (await canvasModules.listModules(COURSE_ID)) || [];
  if (mods.length === 0) return note('no canvas module');
  const mod = mods[0];
  const last = mods.length > 1 ? mods[mods.length - 1] : null;
  const items = await canvasModules.listModuleItems(COURSE_ID, mod.id);
  const headers = items.filter((i) => i.type === 'SubHeader');
  const links = items.filter((i) => i.type !== 'SubHeader');
  const key = `k${edit.n}`;
  const newLink = (position, indent) =>
    canvasModules.createModuleItem(COURSE_ID, mod.id, {
      title: key.toUpperCase(),
      type: 'ExternalUrl',
      externalUrl: `https://example.com/${key}`,
      position,
      indent,
    });
  const blockEnd = (header) => {
    let index = items.indexOf(header);
    while (
      index + 1 < items.length &&
      items[index + 1].type !== 'SubHeader' &&
      (items[index + 1].indent || 0) > 0
    ) {
      index += 1;
    }
    return items[index];
  };
  const put = (item, fields) =>
    canvasModules.updateModuleItem(COURSE_ID, mod.id, item.id, fields);

  switch (edit.op) {
    case 'c_add_under': {
      const header = at(headers, a);
      if (!header) return note('no header');
      const after = b < 0.5 ? header : blockEnd(header);
      await newLink(after.position + 1, 1);
      return note(`link ${key} under "${header.title}"`);
    }
    case 'c_add_above': {
      const header = at(headers, a);
      if (!header) return note('no header');
      await newLink(header.position, 0);
      return note(`link ${key} above header "${header.title}"`);
    }
    case 'c_add_between': {
      if (headers.length < 2) return note('fewer than two headers');
      const second = headers[1 + Math.floor(a * (headers.length - 1))];
      await newLink(second.position, b < 0.5 ? 0 : 1);
      return note(`link ${key} right before header "${second.title}"`);
    }
    case 'c_add_after_block': {
      const header = at(headers, a);
      if (!header) return note('no header');
      await newLink(blockEnd(header).position + 1, 0);
      return note(`link ${key} after the block of "${header.title}"`);
    }
    case 'c_add_end': {
      await newLink(undefined, a < 0.8 ? 0 : 1);
      return note(`link ${key} appended`);
    }
    case 'c_move': {
      const item = at(links, a);
      const target = at(
        items.filter((i) => i !== item),
        b,
      );
      if (!item || !target) return note('nothing to move');
      const fields = { position: target.position + (c < 0.5 ? 1 : 0) };
      if (d < 0.3) fields.indent = d < 0.15 ? 0 : 1;
      await put(item, fields);
      return note(`"${item.title}" dragged next to "${target.title}"`);
    }
    case 'c_move_header': {
      const header = at(headers, a);
      const target = at(
        items.filter((i) => i !== header),
        b,
      );
      if (!header || !target) return note('nothing to move');
      await put(header, { position: target.position + (c < 0.5 ? 1 : 0) });
      return note(`header "${header.title}" dragged alone`);
    }
    case 'c_move_block': {
      const header = at(headers, a);
      if (!header) return note('no header');
      const endItem = blockEnd(header);
      const block = items.slice(
        items.indexOf(header),
        items.indexOf(endItem) + 1,
      );
      const target = at(
        items.filter((i) => !block.includes(i)),
        b,
      );
      if (!target) return note('nowhere to move the block');
      // Listed again after every PUT: the fake, like Canvas, shifts positions.
      let anchorId = target.id;
      for (const member of block) {
        const now = await canvasModules.listModuleItems(COURSE_ID, mod.id);
        const anchor = now.find((i) => i.id === anchorId);
        await canvasModules.updateModuleItem(COURSE_ID, mod.id, member.id, {
          position: anchor.position + 1,
        });
        anchorId = member.id;
      }
      return note(`header "${header.title}" moved with its block`);
    }
    case 'c_indent': {
      const item = at(items, a);
      if (!item) return note('no item');
      const indent = (item.indent || 0) > 0 ? 0 : 1;
      await put(item, { indent });
      return note(`"${item.title}" indent set to ${indent}`);
    }
    case 'c_retitle_header': {
      const header = at(headers, a);
      if (!header) return note('no header');
      await put(header, { title: `Renamed ${edit.d}` });
      return note(`header "${header.title}" renamed`);
    }
    case 'c_dup_header_title': {
      if (headers.length < 2) return note('fewer than two headers');
      await put(headers[1], { title: headers[0].title });
      return note(`header "${headers[1].title}" given the first one's title`);
    }
    case 'c_delete_header': {
      const header = at(headers, a);
      if (!header) return note('no header');
      await canvasModules.deleteModuleItem(COURSE_ID, mod.id, header.id);
      return note(`header "${header.title}" deleted, its items left`);
    }
    case 'c_delete': {
      const item = at(links, a);
      if (!item) return note('no link');
      await canvasModules.deleteModuleItem(COURSE_ID, mod.id, item.id);
      return note(`"${item.title}" deleted`);
    }
    case 'c_add_header':
    case 'c_add_header_dup': {
      const title =
        edit.op === 'c_add_header_dup' && headers.length > 0
          ? headers[0].title
          : `S${edit.d}`;
      const after = at(items, a);
      const header = await canvasModules.createModuleItem(COURSE_ID, mod.id, {
        title,
        type: 'SubHeader',
        position: after ? after.position + 1 : 1,
        indent: 0,
      });
      if (b < 0.6) await newLink(header.position + 1, 1);
      return note(`header "${title}" added`);
    }
    case 'c_retitle': {
      const item = at(links, a);
      if (!item) return note('no link');
      await put(item, { title: `${item.title} (c${edit.n})` });
      return note(`"${item.title}" retitled`);
    }
    case 'c_move_to_module': {
      if (!last) return note('one module only');
      const lastItems = await canvasModules.listModuleItems(COURSE_ID, last.id);
      const item = at(
        lastItems.filter((i) => i.type !== 'SubHeader'),
        a,
      );
      if (!item) return note('no link in the last module');
      await canvasModules.updateModuleItem(COURSE_ID, last.id, item.id, {
        moduleId: mod.id,
        indent: 0,
      });
      return note(`"${item.title}" moved to the first module`);
    }
    case 'c_empty_and_delete_module': {
      if (!last) return note('one module only');
      const lastItems = await canvasModules.listModuleItems(COURSE_ID, last.id);
      for (const item of lastItems) {
        await canvasModules.updateModuleItem(COURSE_ID, last.id, item.id, {
          moduleId: mod.id,
        });
      }
      await canvasModules.deleteModule(COURSE_ID, last.id);
      return note(`every item of "${last.name}" moved out, then it deleted`);
    }
    case 'c_delete_module': {
      if (!last) return note('one module only');
      await canvasModules.deleteModule(COURSE_ID, last.id);
      return note(`module "${last.name}" deleted with its items`);
    }
    default:
      return note('unknown op');
  }
}

function applyLocalEdit(world, edit, note) {
  const [a, b, c, d] = edit.rolls;
  const abs = (rel) => path.join(world.courseDir, rel);
  const index = localIndex(world);
  const firstModule = index.modules[0];
  if (!firstModule) return note('no local module');
  const inFirst = (entry) => entry.module === firstModule;
  const files = index.files.filter(inFirst);
  const dirs = index.dirs.filter(inFirst);
  const key = `k${edit.n}`;
  const siblingsOf = (dir) => [
    ...index.files.filter((f) => f.dir === dir).map((f) => f.name),
    ...index.dirs.filter((x) => x.module === dir).map((x) => x.name),
  ];
  const nextNumber = (dir) =>
    Math.max(
      0,
      ...siblingsOf(dir)
        .map(prefixNumber)
        .filter((n) => n != null),
    ) + 1;

  switch (edit.op) {
    case 'l_add': {
      const dir = a < 0.5 || dirs.length === 0 ? firstModule : at(dirs, b).rel;
      const number =
        c < 0.6 ? nextNumber(dir) : 1 + Math.floor(d * nextNumber(dir));
      const rel = `${dir}/${pad(number)}-${key}.md`;
      if (fs.existsSync(abs(rel))) return note('name taken');
      fs.writeFileSync(abs(rel), linkFile(key.toUpperCase(), key));
      return note(`new file ${rel}`);
    }
    case 'l_add_dir': {
      const id = `s${edit.d}`;
      const number =
        b < 0.6
          ? nextNumber(firstModule)
          : 1 + Math.floor(c * nextNumber(firstModule));
      const rel = `${firstModule}/${pad(number)}-${id}`;
      if (fs.existsSync(abs(rel))) return note('name taken');
      fs.mkdirSync(abs(rel));
      writeTree(world.courseDir, { [`${rel}/_files/id`]: id });
      if (a < 0.7) {
        fs.writeFileSync(
          abs(`${rel}/01-${key}.md`),
          linkFile(key.toUpperCase(), key),
        );
      }
      return note(`new subfolder ${rel}`);
    }
    case 'l_move': {
      const file = at(files, a);
      if (!file) return note('no file');
      const target = at(
        [firstModule, ...dirs.map((x) => x.rel)].filter((t) => t !== file.dir),
        b,
      );
      if (!target) return note('nowhere to move');
      const name =
        c < 0.5
          ? file.name
          : `${pad(nextNumber(target))}-${stripPrefix(file.name)}`;
      const rel = `${target}/${name}`;
      if (fs.existsSync(abs(rel))) return note('name taken');
      fs.renameSync(abs(file.rel), abs(rel));
      return note(`${file.rel} moved to ${rel}`);
    }
    case 'l_swap': {
      const file = at(files, a);
      if (!file) return note('no file');
      const other = at(
        files.filter(
          (f) =>
            f.dir === file.dir && f !== file && prefixNumber(f.name) != null,
        ),
        b,
      );
      if (!other || prefixNumber(file.name) == null) return note('no sibling');
      const n1 = `${pad(prefixNumber(other.name))}-${stripPrefix(file.name)}`;
      const n2 = `${pad(prefixNumber(file.name))}-${stripPrefix(other.name)}`;
      if (n1 === file.name) return note('same number');
      fs.renameSync(abs(file.rel), abs(`${file.dir}/__swap`));
      fs.renameSync(abs(other.rel), abs(`${file.dir}/${n2}`));
      fs.renameSync(abs(`${file.dir}/__swap`), abs(`${file.dir}/${n1}`));
      return note(`${file.rel} and ${other.rel} swapped numbers`);
    }
    case 'l_rename_dir': {
      const dir = at(dirs, a);
      if (!dir) return note('no subfolder');
      const number = b < 0.5 ? nextNumber(firstModule) : prefixNumber(dir.name);
      const slug =
        c < 0.5 ? stripPrefix(dir.name) : `${stripPrefix(dir.name)}x`;
      const name = number == null ? slug : `${pad(number)}-${slug}`;
      if (name === dir.name || fs.existsSync(abs(`${firstModule}/${name}`))) {
        return note('name taken');
      }
      fs.renameSync(abs(dir.rel), abs(`${firstModule}/${name}`));
      return note(`subfolder ${dir.rel} renamed to ${name}`);
    }
    case 'l_relabel_dir': {
      const dir = at(dirs, a);
      if (!dir) return note('no subfolder');
      fs.writeFileSync(
        abs(`${dir.rel}/_category_.json`),
        `${JSON.stringify({ label: `Relabelled ${edit.d}` })}\n`,
      );
      return note(`subfolder ${dir.rel} relabelled`);
    }
    case 'l_delete': {
      const file = at(files, a);
      if (!file) return note('no file');
      fs.unlinkSync(abs(file.rel));
      return note(`${file.rel} deleted`);
    }
    case 'l_delete_dir': {
      const dir = at(dirs, a);
      if (!dir) return note('no subfolder');
      fs.rmSync(abs(dir.rel), { recursive: true });
      return note(`subfolder ${dir.rel} deleted`);
    }
    case 'l_retitle': {
      const file = at(files, a);
      if (!file) return note('no file');
      const text = fs.readFileSync(abs(file.rel), 'utf8');
      fs.writeFileSync(
        abs(file.rel),
        text.replace(/^title: (.*)$/m, `title: $1 (l${edit.n})`),
      );
      return note(`${file.rel} retitled`);
    }
    case 'l_move_module': {
      if (index.modules.length < 2) return note('one module only');
      const file = at(files, a);
      if (!file) return note('no file');
      const other = index.modules[1];
      const rel = `${other}/${pad(nextNumber(other))}-${stripPrefix(file.name)}`;
      if (fs.existsSync(abs(rel))) return note('name taken');
      fs.renameSync(abs(file.rel), abs(rel));
      return note(`${file.rel} moved to ${rel}`);
    }
    case 'l_delete_module': {
      if (index.modules.length < 2) return note('one module only');
      const lastModule = index.modules[index.modules.length - 1];
      fs.rmSync(abs(lastModule), { recursive: true });
      return note(`module folder ${lastModule} deleted`);
    }
    default:
      return note('unknown op');
  }
}

async function applyEdit(world, edit) {
  const note = (text) => world.log.push(`${edit.op}: ${text}`);
  if (edit.op.startsWith('c_')) return applyCanvasEdit(world, edit, note);
  return applyLocalEdit(world, edit, note);
}

const rowsOf = (state) => {
  const rows = new Map();
  for (const [folder, mod] of Object.entries(state.modules || {})) {
    for (const [itemPath, row] of Object.entries(mod.items || {})) {
      rows.set(itemPath, { folder, row });
    }
  }
  return rows;
};

function applyBaseMod(world, baseMod) {
  if (baseMod.kind === 'keep') return;
  if (baseMod.kind === 'empty') {
    world.state = emptyState();
    world.log.push('base: emptied, as reset-sync-state does');
    return;
  }
  const rows = [...rowsOf(world.state).keys()];
  const dropped = new Set(
    baseMod.picks.map((roll) => at(rows, roll)).filter(Boolean),
  );
  for (const itemPath of dropped) {
    const { folder } = rowsOf(world.state).get(itemPath);
    const mod = world.state.modules[folder];
    delete mod.items[itemPath];
    mod.item_order = mod.item_order.filter((p) => p !== itemPath);
    world.log.push(`base: row ${itemPath} dropped`);
  }
}

/** Write a publish state into the file of a scanned item. */
function writePublished(world, item, published) {
  const full = path.join(world.courseDir, item.itemPath);
  if (item.canvasType === 'sub_header') {
    setFolderPublished(full, published);
    return;
  }
  const text = fs.readFileSync(full, 'utf8');
  fs.writeFileSync(full, setFrontmatterKey(text, 'published', published));
}

/**
 * Give the course a publish state: publish some modules and items in Canvas,
 * write the key into some of the files, and have the sync state forget what it
 * recorded for every pair, for some of them or for none, as a course synced
 * before it recorded any.
 *
 * The key counts as part of the file it was synced with: the `local_hash` of
 * the row that describes the file follows, by whatever path the row knows it.
 *
 * Its rolls are a stream of their own, so a seed is the same course with and
 * without this.
 */
async function scatterPublishState(world, seed) {
  const r = rng(seed ^ 0x5bd1e995);
  for (const mod of (await canvasModules.listModules(COURSE_ID)) || []) {
    if (r.chance(0.5)) world.fake.publishModule(mod.id, r.chance(0.7));
    for (const item of await canvasModules.listModuleItems(COURSE_ID, mod.id)) {
      if (r.chance(0.5)) world.fake.publishItem(item.id, r.chance(0.7));
    }
  }
  const { modules } = gatherLocal({
    courseDir: world.courseDir,
    gitDirty: CLEAN,
  });
  for (const item of modules.flatMap((mod) => mod.items)) {
    const published = r.pick([null, true, false]);
    if (published === null) continue;
    writePublished(world, item, published);
    if (item.canvasType === 'sub_header') continue;
    const full = path.join(world.courseDir, item.itemPath);
    const now = localFileHash(full, item.itemPath);
    for (const { row } of rowsOf(world.state).values()) {
      if (row.local_hash === item.localHash) row.local_hash = now;
    }
  }
  const forget = r.pick([0, 0, 0.4, 1]);
  for (const mod of Object.values(world.state.modules)) {
    for (const entry of [mod, ...Object.values(mod.items || {})]) {
      if (r.next() < forget) delete entry.published;
    }
  }
  for (const { folder } of modules) {
    const published = r.pick([null, true, false]);
    if (published === null) continue;
    setFolderPublished(path.join(world.courseDir, folder), published);
  }
}

/** The file no sync reads that `leaveDeepFile` puts in some courses. */
const DEEP_FILE = '01-deep/left.txt';

/**
 * In one course in four, a file in a folder nested too deep to sync, in one of
 * its subfolders. Its own seed again, so that no scenario changes by it.
 */
function leaveDeepFile(world, seed) {
  const r = rng(seed ^ 0x51f15e);
  const folders = listDir(world.courseDir)
    .filter((entry) => entry.isDirectory())
    .flatMap(({ name }) =>
      listDir(path.join(world.courseDir, name))
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
        .map((entry) => `${name}/${entry.name}`),
    );
  if (folders.length === 0 || !r.chance(0.25)) return;
  writeTree(world.courseDir, { [`${r.pick(folders)}/${DEEP_FILE}`]: 'mine' });
}

/**
 * Build the world a scenario describes and bring it to the moment before the
 * command under test: the starting course, the run that copies it to the
 * other side, the damage to the state, the edits, the publish state.
 */
async function prepareWorld(root, scenario) {
  const world = createWorld(
    root,
    `s${scenario.seed}`,
    scenario.origin === 'local' ? scenario.tree : {},
  );
  if (scenario.origin === 'canvas') {
    for (const mod of scenario.canvasInit) {
      const created = await canvasModules.createModule(COURSE_ID, {
        name: mod.name,
      });
      for (const item of mod.items) {
        await canvasModules.createModuleItem(COURSE_ID, created.id, {
          title: item.title,
          type: item.type,
          indent: item.indent,
          externalUrl: item.external_url,
        });
      }
    }
    await runCommand(world, POLICIES.pull());
    // Both sides in step before the edits, as an author would have them.
    await runCommand(world, POLICIES.sync({ order: 'canvas' }));
  } else {
    await runCommand(world, POLICIES.sync());
  }
  applyBaseMod(world, scenario.baseMod);
  for (const edit of scenario.edits) await applyEdit(world, edit);
  await scatterPublishState(world, scenario.seed);
  leaveDeepFile(world, scenario.seed);
  return world;
}

// ---------------------------------------------------------------------------
// Widening: the same world as pages, assignments and discussions
// ---------------------------------------------------------------------------

const TYPES = [
  'external_url',
  'page',
  'assignment',
  'discussion',
  'quiz',
  'page',
  'page',
];
const RAW = {
  page: 'Page',
  assignment: 'Assignment',
  discussion: 'Discussion',
  quiz: 'Quiz',
  external_url: 'ExternalUrl',
};
const keyNumber = (text) => {
  const m = String(text || '').match(/k(\d+)/i);
  return m ? Number(m[1]) : null;
};

/**
 * The gathered inputs with every link retyped consistently on all three sides
 * (by its key, so one item has one type everywhere), content changes injected
 * on either side or both with timestamps either way round, and files marked
 * as holding uncommitted changes. Only for planning: the fake answers nothing
 * for these types.
 */
function widenInputs(r, inputs) {
  const base = structuredClone(inputs.base);
  const local = structuredClone({ ...inputs.local, warnings: undefined });
  const canvas = structuredClone({
    ...inputs.canvas,
    content: undefined,
    listObjects: undefined,
    warnings: undefined,
  });
  const salt = r.int(TYPES.length);
  const typeOf = (n) => TYPES[(n + salt) % TYPES.length];
  const retype = (n) => {
    const canvasType = typeOf(n);
    return {
      canvasType,
      canvasId: 70000 + n,
      pageUrl: canvasType === 'page' ? `page-k${n}` : null,
    };
  };
  const changed = new Map();
  const change = (n) => {
    if (!changed.has(n)) {
      changed.set(
        n,
        r.chance(0.2) ? r.pick(['local', 'canvas', 'both']) : 'none',
      );
    }
    return changed.get(n);
  };
  const localNewer = r.chance(0.5);

  for (const mod of Object.values(base.modules)) {
    for (const [itemPath, row] of Object.entries(mod.items)) {
      const n = keyNumber(itemPath);
      if (row.canvas_type === 'sub_header' || n == null) continue;
      const t = retype(n);
      row.canvas_type = t.canvasType;
      row.canvas_id = t.canvasId;
      if (t.pageUrl) row.page_url = t.pageUrl;
      else delete row.page_url;
      if (t.canvasType !== 'external_url') delete row.external_url;
    }
  }
  for (const mod of local.modules) {
    for (const item of mod.items) {
      const n = keyNumber(item.itemPath);
      if (item.canvasType === 'sub_header') {
        if (r.chance(0.05)) item.dirty = true;
        continue;
      }
      if (n == null) continue;
      item.canvasType = typeOf(n);
      const c = change(n);
      if (c === 'local' || c === 'both') {
        item.localHash = `${item.localHash}:edited`;
        item.localMtimeMs = Date.parse(
          localNewer ? '2026-12-10T10:00:00Z' : '2026-12-01T10:00:00Z',
        );
      }
      if (r.chance(0.08)) item.dirty = true;
    }
  }
  for (const mod of canvas.modules) {
    for (const item of mod.items || []) {
      if (item.canvasType === 'sub_header') continue;
      const n = keyNumber(item.title) ?? keyNumber(item.suggestedPath);
      if (n == null) continue;
      const t = retype(n);
      item.canvasType = t.canvasType;
      item.rawType = RAW[t.canvasType];
      item.canvasId = t.canvasId;
      item.pageUrl = t.pageUrl;
      const c = change(n);
      if (c === 'canvas' || c === 'both') {
        item.canvasHash = `${item.canvasHash}:edited`;
        item.canvasUpdatedAt = localNewer
          ? '2026-12-05T10:00:00Z'
          : '2026-12-08T10:00:00Z';
      } else if (t.canvasType !== 'external_url' && t.canvasType !== 'quiz') {
        item.canvasUpdatedAt = '2026-11-01T10:00:00Z';
      }
      if (r.chance(0.03)) {
        item.recognised = false;
        item.canvasType = null;
        item.rawType = 'Mystery';
      }
    }
  }
  return { base, local, canvas };
}

// ---------------------------------------------------------------------------
// Policies
// ---------------------------------------------------------------------------

/**
 * Every command crossed with its prune flags and with three scopes: the whole
 * course, `-m` on the first module and `-m` on the last. `sync` takes a
 * conflict rule and an order rule drawn from `r`, and so do the answers to
 * whatever a run parks.
 */
function policyGrid(r, folders) {
  const scopes = [null];
  if (folders.length > 0) scopes.push([folders[0]]);
  if (folders.length > 1) scopes.push([folders[folders.length - 1]]);
  const out = [];
  for (const scope of scopes) {
    const modules = scope ? { modules: scope } : {};
    const suffix = scope ? ` -m ${scope[0]}` : '';
    for (const prune of [
      {},
      { pruneCanvas: true },
      { pruneLocal: true },
      { pruneCanvas: true, pruneLocal: true },
    ]) {
      const conflict = r.pick(['newest', 'local', 'canvas', 'ask']);
      const order = r.pick(['ask', 'local', 'canvas']);
      out.push({
        label: `sync --conflict ${conflict} --order ${order}${pruneLabel(prune)}${suffix}`,
        policy: POLICIES.sync({ conflict, order, ...prune, ...modules }),
        answers: {
          order: r.pick(['local', 'canvas', 'skip']),
          conflict: r.pick(['local', 'canvas', 'skip']),
        },
      });
    }
    for (const imposeLocalOrder of [false, true]) {
      for (const pruneCanvas of [false, true]) {
        out.push({
          label: `push${imposeLocalOrder ? ' --reorder' : ''}${pruneCanvas ? ' --prune-canvas' : ''}${suffix}`,
          policy: POLICIES.push({ imposeLocalOrder, pruneCanvas, ...modules }),
          answers: {},
        });
      }
    }
    for (const pruneLocal of [false, true]) {
      out.push({
        label: `pull${pruneLocal ? ' --prune-local' : ''}${suffix}`,
        policy: POLICIES.pull({ pruneLocal, ...modules }),
        answers: {},
      });
    }
    out.push({
      label: `status${suffix}`,
      policy: POLICIES.status(modules),
      answers: {},
    });
  }
  return out;
}

function pruneLabel(prune) {
  if (prune.pruneCanvas && prune.pruneLocal) return ' --prune';
  if (prune.pruneCanvas) return ' --prune-canvas';
  if (prune.pruneLocal) return ' --prune-local';
  return '';
}

/** The same policy over the whole course. */
function unscoped(entry) {
  const policy = { ...entry.policy };
  delete policy.modules;
  return { ...entry, policy, label: entry.label.replace(/ -m \S+$/, '') };
}

// ---------------------------------------------------------------------------
// The invariants
// ---------------------------------------------------------------------------

const DELETE_CANVAS = new Set([
  'delete-canvas-item',
  'unlink-canvas-item',
  'delete-canvas-module',
  'delete-canvas-file',
]);
const DELETE_LOCAL = new Set(['delete-local-item', 'delete-local-module']);
const CREATES = new Set(['create-canvas-item', 'create-local-item']);

const INVARIANTS = {
  prune: 'no delete on either side without the matching prune flag',
  subfolderDelete: 'a local delete takes no item the plan keeps',
  localOnly: 'no local prune deletes a folder with a file no sync reads',
  pair: 'no create for a pair already unlinked on both sides',
  deletedModule: 'no action into a module the same plan deletes',
  samePath: 'no two actions write the same path',
  depth: 'no action writes more than one subfolder deep',
  deterministic: 'the same input gives the same plan',
  inputOrder: 'the plan does not depend on the order of an input array',
  scope: 'a -m run creates and deletes nothing the whole-course run does not',
  vanished: 'nothing disappears from either side that no delete named',
  deleted:
    'a delete took the item and its row, or the run says of that item why not',
  executor: 'the executor carries out the plan without an error',
  converges: 'apply, then plan again, plans nothing',
  sameOrder: 'a push that leaves no order open ends with one on both sides',
  publishUnrecorded:
    'a pair without a recorded publish state is never published or unpublished on Canvas',
  publishContent: 'the publish state changes nothing else a plan holds',
};

const comparable = (value) =>
  value == null ? '' : String(value).trim().toLowerCase();
const folderOf = (itemPath) => String(itemPath).split('/')[0];
const under = (itemPath, dir) =>
  itemPath === dir || itemPath.startsWith(`${dir}/`);
const stable = (value) =>
  JSON.stringify(value, (k, v) =>
    v instanceof Map ? [...v] : v instanceof Set ? [...v] : v,
  );

/**
 * The unlinked items of one side: the local ones no base row holds, the Canvas
 * ones no base row names by module item id.
 */
function unlinked(inputs, report) {
  const rows = [];
  for (const mod of Object.values(inputs.base.modules || {})) {
    for (const [itemPath, row] of Object.entries(mod.items || {})) {
      rows.push({ itemPath, row });
    }
  }
  // A path the plan re-keys a row to is linked from this run on.
  const rowPaths = new Set([
    ...rows.map((entry) => entry.itemPath),
    ...report.actions.filter((a) => a.type === 'rekey-base').map((a) => a.to),
  ]);
  const linkedIds = new Set(
    rows
      .filter((entry) => entry.row.module_item_id != null)
      .map((entry) => String(entry.row.module_item_id)),
  );
  const local = inputs.local.modules.flatMap((mod) =>
    mod.items
      .filter((item) => !rowPaths.has(item.itemPath))
      .map((item) => ({ ...item, folder: mod.folder })),
  );
  const canvas = inputs.canvas.modules.flatMap((mod) =>
    (mod.items || [])
      .filter((item) => item.recognised !== false)
      .filter((item) => !linkedIds.has(String(item.moduleItemId)))
      .map((item) => ({ ...item, canvasModuleId: mod.canvasModuleId })),
  );
  return { local, canvas };
}

/**
 * Check one plan. `fail(invariant, detail, extra)` is called once per
 * violation; `extra` carries what a known-finding predicate needs to recognise
 * it (the actions involved).
 */
function checkPlan(fail, { report, planned, inputs, localPaths }) {
  const { actions } = report;
  const policy = planned;
  const local = inputs.local.modules.flatMap((m) =>
    m.items.map((i) => i.itemPath),
  );

  for (const action of actions) {
    if (DELETE_CANVAS.has(action.type) && !policy.pruneCanvas) {
      fail('prune', `${action.type} without --prune-canvas`, { action });
    }
    if (DELETE_LOCAL.has(action.type) && !policy.pruneLocal) {
      fail('prune', `${action.type} without --prune-local`, { action });
    }
  }

  const deletedPaths = actions
    .filter((a) => a.type === 'delete-local-item')
    .map((a) => a.itemPath);
  for (const deleted of deletedPaths) {
    const spared = local.filter(
      (p) => p.startsWith(`${deleted}/`) && !deletedPaths.includes(p),
    );
    if (spared.length > 0) {
      fail('subfolderDelete', `${deleted} holds ${spared.length} kept items`, {
        action: actions.find(
          (a) => a.type === 'delete-local-item' && a.itemPath === deleted,
        ),
        spared,
      });
    }
  }

  const deep = [...localPaths].find((p) => p.endsWith(`/${DEEP_FILE}`));
  for (const action of actions) {
    if (action.type === 'delete-local-module' && deep) {
      if (under(deep, action.folder)) {
        fail('localOnly', `${action.folder} holds ${deep}`, { action });
      }
    }
  }

  // A create for a pair that sits unlinked on both sides, of one type and one
  // title, and only one such item on each side of the module.
  const loose = unlinked(inputs, report);
  for (const action of actions.filter((a) => CREATES.has(a.type))) {
    if (action.placing) continue;
    const sameKind = (item) =>
      item.canvasType === action.canvasType &&
      comparable(item.title) === comparable(action.title);
    const localMatches = loose.local.filter(
      (item) => item.folder === action.folder && sameKind(item),
    );
    const canvasMatches = loose.canvas.filter(
      (item) =>
        action.canvasModuleId != null &&
        String(item.canvasModuleId) === String(action.canvasModuleId) &&
        sameKind(item),
    );
    if (localMatches.length === 1 && canvasMatches.length === 1) {
      fail('pair', `${action.type} ${action.canvasType} "${action.title}"`, {
        action,
      });
    }
  }

  const deletedModules = new Set(
    actions
      .filter(
        (a) =>
          a.type === 'delete-local-module' || a.type === 'delete-canvas-module',
      )
      .map((a) => a.folder),
  );
  for (const action of actions) {
    if (DELETE_CANVAS.has(action.type) || DELETE_LOCAL.has(action.type)) {
      continue;
    }
    if (action.type.startsWith('drop-base')) continue;
    const into = action.toFolder ?? action.folder ?? folderOf(action.itemPath);
    if (deletedModules.has(into)) {
      fail('deletedModule', `${action.type} into ${into}`, { action });
    }
  }

  // Paths: what each action writes locally, and where a reorder puts things.
  const writes = new Map();
  const wrote = (p, action) => {
    if (!writes.has(p)) writes.set(p, []);
    writes.get(p).push(action);
  };
  for (const action of actions) {
    if (action.type === 'create-local-item') {
      wrote(action.itemPath, action);
      if (localPaths.has(action.itemPath)) {
        fail('samePath', `create-local-item over ${action.itemPath}`, {
          action,
        });
      }
      const depth = action.itemPath.split('/').length;
      if (depth > 3 || (action.targetPath || '').split('/').length > 3) {
        fail('depth', `create-local-item ${action.itemPath}`, { action });
      }
      if (action.canvasType === 'sub_header' && depth !== 2) {
        fail('depth', `header created at ${action.itemPath}`, { action });
      }
    }
    if (
      action.type === 'update-local-item' ||
      action.type === 'delete-local-item'
    ) {
      wrote(action.itemPath, action);
    }
  }
  for (const [p, list] of writes) {
    if (list.length > 1) {
      fail('samePath', `${list.map((a) => a.type).join(' + ')} on ${p}`, {
        actions: list,
      });
    }
  }
  // A create and a delete of one path, on whichever sides, or a create and a
  // dropped row: both write the row that path keys.
  for (const create of actions.filter((a) => CREATES.has(a.type))) {
    const deletes = actions.filter(
      (a) =>
        (DELETE_CANVAS.has(a.type) ||
          DELETE_LOCAL.has(a.type) ||
          a.type === 'drop-base-row') &&
        a.itemPath === create.itemPath,
    );
    for (const action of deletes) {
      fail(
        'samePath',
        `${create.type} + ${action.type} on ${create.itemPath}`,
        {
          action,
          create,
        },
      );
    }
  }
  const createPaths = actions
    .filter((a) => a.type === 'create-local-item')
    .map((a) => a.itemPath);
  const rekeyed = new Map(
    actions.filter((a) => a.type === 'rekey-base').map((a) => [a.from, a.to]),
  );
  const rowPaths = Object.values(inputs.base.modules || {})
    .flatMap((mod) => Object.keys(mod.items || {}))
    .map((p) => rekeyed.get(p) ?? p);
  for (const reorder of actions.filter(
    (a) => a.type === 'reorder-local-module',
  )) {
    const finalOf = finalPathsOf(reorder.order);
    const survivors = [
      ...local.filter(
        (p) =>
          folderOf(p) === reorder.folder &&
          !deletedPaths.some((dp) => under(p, dp)),
      ),
      ...createPaths.filter((p) => folderOf(p) === reorder.folder),
    ];
    const finals = survivors.map(finalOf);
    if (new Set(finals).size !== finals.length) {
      fail('samePath', `reorder of ${reorder.folder} puts two on one path`, {
        action: reorder,
      });
    }
    // Nor on a path the row of another item holds, one without a file here.
    const stays = new Set(survivors);
    for (const row of rowPaths) {
      if (folderOf(row) !== reorder.folder || stays.has(row)) continue;
      const on = survivors.find((p) => finalOf(p) === finalOf(row));
      if (on) {
        fail('samePath', `reorder puts ${on} on the row of ${row}`, {
          action: reorder,
          row,
        });
      }
    }
    for (const final of finals) {
      if (final.split('/').length > 3) {
        fail('depth', `reorder of ${reorder.folder} to ${final}`, {
          action: reorder,
        });
      }
    }
    for (const entry of reorder.order) {
      if (deletedPaths.some((dp) => under(entry.itemPath, dp))) {
        fail('samePath', `reorder renames ${entry.itemPath}, also deleted`, {
          action: reorder,
          deleted: deletedPaths.find((dp) => under(entry.itemPath, dp)),
        });
      }
    }
  }
  for (const action of actions.filter((a) => a.type === 'create-canvas-item')) {
    const dp = deletedPaths.find((p) => under(action.itemPath, p));
    if (dp) {
      fail('samePath', `create-canvas-item for ${action.itemPath}, deleted`, {
        action,
        deleted: dp,
      });
    }
  }
}

/**
 * The plan again on the same input, and on the same input with every array
 * and the base's keys shuffled.
 */
function checkDeterminism(fail, { report, planned, inputs, r }) {
  if (stable(plan({ ...inputs, policy: planned })) !== stable(report)) {
    fail('deterministic', '', {});
  }
  const shuffleKeys = (object) =>
    Object.fromEntries(r.shuffle(Object.entries(object)));
  const base = structuredClone(inputs.base);
  for (const mod of Object.values(base.modules || {})) {
    mod.items = shuffleKeys(mod.items || {});
  }
  const shuffled = {
    base,
    local: {
      ...inputs.local,
      modules: inputs.local.modules.map((m) => ({
        ...m,
        items: r.shuffle(m.items),
      })),
    },
    canvas: {
      ...inputs.canvas,
      modules: inputs.canvas.modules.map((m) => ({
        ...m,
        items: m.items ? r.shuffle(m.items) : m.items,
      })),
    },
  };
  const other = plan({ ...shuffled, policy: planned });
  if (stable(other.actions) !== stable(report.actions)) {
    fail('inputOrder', '', {});
  }
}

/**
 * A scoped run against the whole-course run of the same policy: every create
 * and delete it plans, the whole-course run plans too.
 */
function checkScope(fail, { report, whole }) {
  if (whole.collision) return;
  const keyOf = (a) => `${a.type} ${a.itemPath ?? a.folder}`;
  const wholeKeys = new Set(whole.actions.map(keyOf));
  for (const action of report.actions) {
    const kind = CREATES.has(action.type)
      ? 'create'
      : DELETE_CANVAS.has(action.type) || DELETE_LOCAL.has(action.type)
        ? 'delete'
        : null;
    if (!kind || wholeKeys.has(keyOf(action))) continue;
    fail('scope', `${keyOf(action)} only under -m`, { action, whole });
  }
}

const linkKey = (text) => {
  const m = text && text.match(/external_url: https:\/\/example\.com\/(\S+)/);
  return m ? m[1] : null;
};

/** The keys of an action that carry the publish state. */
const PUBLISH_KEYS = [
  'published',
  'publishedOnCanvas',
  'recordPublished',
  'leavePublished',
  'takePublished',
  'keyMissing',
];
const isPublishAction = (action) =>
  /^publish-|^record-publish-state$/.test(action.type);

/** The gathered inputs with nothing known about publishing on any side. */
function withoutPublishState(inputs) {
  const { base, local, canvas } = structuredClone({
    base: inputs.base,
    local: { modules: inputs.local.modules },
    canvas: { modules: inputs.canvas.modules },
  });
  const forget = (entry) => delete entry.published;
  for (const mod of [
    ...Object.values(base.modules || {}),
    ...local.modules,
    ...canvas.modules,
  ]) {
    forget(mod);
    Object.values(mod.items || {}).forEach(forget);
  }
  return {
    base,
    local: { ...inputs.local, ...local },
    canvas: { ...inputs.canvas, ...canvas },
  };
}

/** What a plan holds besides the publish state. */
function contentOf(report) {
  const strip = (actions) =>
    actions
      .filter((action) => !isPublishAction(action))
      .map((action) =>
        Object.fromEntries(
          Object.entries(action).filter(([key]) => !PUBLISH_KEYS.includes(key)),
        ),
      );
  const {
    unsettled: _unsettled,
    unpublished: _unpublished,
    sharedFiles: _sharedFiles,
    ...rest
  } = report;
  return stable({
    ...rest,
    actions: strip(report.actions),
    withheld: strip(report.withheld),
  });
}

/**
 * The publish state of a plan: nothing on Canvas for a pair without a recorded
 * one, and nothing of the content planned because of it.
 */
function checkPublishState(fail, { report, inputs, entry }) {
  const rows = rowsOf(inputs.base);
  for (const action of report.actions) {
    const row = rows.get(action.itemPath)?.row;
    const known = action.itemPath ? row : inputs.base.modules?.[action.folder];
    if (!known || known.published != null) continue;
    if (/^publish-canvas-/.test(action.type)) {
      const of = action.itemPath ?? action.folder;
      fail('publishUnrecorded', `${action.type} ${of}`, { action });
    }
  }
  const plain = planAnswered(
    withoutPublishState(inputs),
    entry.policy,
    entry.answers,
  ).report;
  if (contentOf(plain) !== contentOf(report)) {
    fail('publishContent', 'the plan differs without a publish state');
  }
}

/** The publish state of every module and every item on Canvas, by its id. */
const publishedOn = (snapshot) =>
  new Map(
    snapshot.flatMap((mod) => [
      [`module ${mod.id}`, mod.published],
      ...mod.items.map((item) => [`item ${item.id}`, item.published]),
    ]),
  );

/** What the executor did, against what the plan named. */
function checkApplied(
  fail,
  { report, policy, before, after, result, base, state },
) {
  const rowOf = (itemPath) =>
    base.modules[folderOf(itemPath)]?.items?.[itemPath] ?? null;
  for (const error of result.outcome.errors || []) {
    fail(
      'executor',
      `${error.action.type}: ${String(error.error).slice(0, 80)}`,
      {
        action: error.action,
      },
    );
  }
  const keysOf = (snapshot) => {
    const keys = new Map();
    for (const [rel, text] of Object.entries(snapshot)) {
      if (text == null || !rel.endsWith('.md')) continue;
      const key = linkKey(text);
      if (key) keys.set(key, rel);
    }
    return keys;
  };
  const keysAfter = keysOf(after.local);
  const deepIn = (snapshot) =>
    Object.keys(snapshot).filter((p) => p.endsWith(`/${DEEP_FILE}`)).length;
  if (deepIn(after.local) !== deepIn(before.local)) {
    fail('localOnly', 'the file in a folder nested too deep is gone', {});
  }
  const deletePaths = report.actions
    .filter((a) => a.type === 'delete-local-item')
    .map((a) => a.itemPath);
  const deleteModules = report.actions
    .filter((a) => a.type === 'delete-local-module')
    .map((a) => a.folder);
  for (const [key, was] of keysOf(before.local)) {
    if (keysAfter.has(key)) continue;
    if (
      !policy.pruneLocal ||
      (!deletePaths.includes(was) &&
        !deleteModules.some((folder) => under(was, folder)))
    ) {
      fail('vanished', `local ${was}`, {
        path: was,
        deleted: deletePaths.find((dp) => under(was, dp)),
      });
    }
  }
  // Every delete of the plan was carried out on what it named, wherever the run
  // had put that by then, or the run said of that very item why not.
  const applied = new Set(result.outcome.applied);
  const said = new Set([
    ...result.outcome.skipped.map((entry) => entry.itemPath),
    ...result.outcome.errors.map((failure) => failure.action.itemPath),
    ...result.outcome.kept.map((entry) => entry.itemPath),
  ]);
  const keysBefore = new Map(
    [...keysOf(before.local)].map(([key, was]) => [was, key]),
  );
  const rowsAfter = new Set(
    Object.values(state.modules)
      .flatMap((mod) => Object.values(mod.items || {}))
      .map((row) => String(row.module_item_id)),
  );
  for (const action of report.actions) {
    const isLocal = action.type === 'delete-local-item';
    if (!isLocal && !/^(delete|unlink)-canvas-item$/.test(action.type)) {
      continue;
    }
    if (!applied.has(action)) {
      if (!said.has(action.itemPath)) {
        fail('deleted', `${action.type} ${action.itemPath} not done`, {
          action,
        });
      }
      continue;
    }
    const row = rowOf(action.itemPath);
    if (row && rowsAfter.has(String(row.module_item_id))) {
      fail('deleted', `the row of ${action.itemPath} is still there`, {
        action,
      });
    }
    if (isLocal && keysAfter.has(keysBefore.get(action.itemPath))) {
      fail('deleted', `${action.itemPath} is still there`, { action });
    }
  }
  const ids = (snapshot) =>
    new Set(snapshot.flatMap((m) => m.items.map((i) => String(i.id))));
  const idsAfter = ids(after.canvas);
  const published = publishedOn(after.canvas);
  const publishes = new Set(
    report.actions
      .filter((a) => /^publish-canvas-/.test(a.type))
      .map((a) =>
        a.itemPath ? `item ${a.moduleItemId}` : `module ${a.canvasModuleId}`,
      ),
  );
  for (const [id, was] of publishedOn(before.canvas)) {
    if (published.has(id) && published.get(id) !== was && !publishes.has(id)) {
      fail('publishUnrecorded', `${id} went from ${was} on Canvas`, { id });
    }
  }
  const named = new Set(
    report.actions
      .filter((a) => DELETE_CANVAS.has(a.type))
      .map((a) => String(a.moduleItemId)),
  );
  const deletedModuleIds = new Set(
    report.actions
      .filter((a) => a.type === 'delete-canvas-module')
      .map((a) => String(a.canvasModuleId)),
  );
  for (const mod of before.canvas) {
    for (const item of mod.items) {
      const id = String(item.id);
      if (idsAfter.has(id)) continue;
      if (
        !policy.pruneCanvas ||
        (!named.has(id) && !deletedModuleIds.has(String(mod.id)))
      ) {
        fail('vanished', `Canvas item "${item.title}"`, { id });
      }
    }
  }
}

/**
 * The order of each module after a push, on both sides, for the items both
 * hold.
 *
 * `converges` cannot see this: a push leaves a module that Canvas alone
 * reordered as it is, so one whose items the run itself put in the wrong place
 * plans nothing either. A module the run says it left out of step does not
 * count, nor does one it did not cover.
 */
function checkOrder(fail, { report, policy, nextInputs }) {
  if (policy.write.local !== false) return;
  const open = new Set(
    report.ordering
      .filter((entry) => !entry.applied)
      .map((entry) => entry.folder),
  );
  for (const mod of nextInputs.local.modules) {
    if (policy.modules && !policy.modules.includes(mod.folder)) continue;
    if (open.has(mod.folder)) continue;
    const base = nextInputs.base.modules[mod.folder];
    const remote = nextInputs.canvas.modules.find(
      (m) => base && String(m.canvasModuleId) === String(base.canvas_module_id),
    );
    if (!remote) continue;
    const onCanvas = remote.items.map((item) => String(item.moduleItemId));
    const here = [...mod.items]
      .sort((a, b) => a.position - b.position)
      .map((item) => String(base.items[item.itemPath]?.module_item_id))
      .filter((id) => onCanvas.includes(id));
    const there = [...remote.items]
      .sort((a, b) => a.position - b.position)
      .map((item) => String(item.moduleItemId))
      .filter((id) => here.includes(id));
    if (here.join() !== there.join()) {
      fail('sameOrder', mod.folder, { folder: mod.folder, nextInputs });
    }
  }
}

// ---------------------------------------------------------------------------
// One seed, every check
// ---------------------------------------------------------------------------

/**
 * Build the scenario for `seed` under `root`, plan it under every policy of
 * the grid twice (as links and widened), check each plan, then apply one
 * writing policy to the world and plan it again. Returns every violation, each
 * with what a predicate needs to recognise it: the invariant, the policy, the
 * inputs and the report it came from.
 */
async function runSeed(root, seed) {
  const scenario = genScenario(seed);
  const world = await prepareWorld(root, scenario);
  const violations = [];
  try {
    const gathered = await gather(world);
    // A copy of the state for everything a violation keeps: the apply below
    // writes into `world.state`.
    const inputs = { ...gathered, base: structuredClone(gathered.base) };
    const before = {
      local: snapshotLocal(world),
      canvas: await snapshotCanvas(),
    };
    const localPaths = new Set(
      Object.keys(before.local).map((p) =>
        p.endsWith('/') ? p.slice(0, -1) : p,
      ),
    );
    const folders = [
      ...new Set([
        ...inputs.local.modules.map((m) => m.folder),
        ...Object.keys(inputs.base.modules || {}),
      ]),
    ].sort();
    const r = rng(scenario.policySeed);
    const grid = policyGrid(r, folders);
    const widened = widenInputs(r, inputs);

    for (const [variant, planInputs] of [
      ['links', inputs],
      ['widened', widened],
    ]) {
      for (const entry of grid) {
        const { report, planned } = planAnswered(
          planInputs,
          entry.policy,
          entry.answers,
        );
        const record = (invariant, detail, extra = {}) =>
          violations.push({
            seed,
            invariant,
            detail,
            extra,
            label: entry.label,
            variant,
            policy: planned,
            report,
            inputs: planInputs,
            scenario,
            log: world.log,
          });
        checkPlan(record, { report, planned, inputs: planInputs, localPaths });
        checkDeterminism(record, { report, planned, inputs: planInputs, r });
        checkPublishState(record, { report, inputs: planInputs, entry });
        if (entry.policy.modules) {
          const whole = unscoped(entry);
          const wholePlan = planAnswered(
            planInputs,
            whole.policy,
            entry.answers,
          ).report;
          checkScope(record, { report, whole: wholePlan });
        }
      }
    }

    // The one policy this seed applies, and the plan after it.
    const writing = grid.filter((entry) => !entry.label.startsWith('status'));
    const chosen = writing[r.int(writing.length)];
    const { report, planned } = planAnswered(
      inputs,
      chosen.policy,
      chosen.answers,
    );
    if (!applies(chosen.policy, report)) return violations;
    const record = (invariant, detail, extra = {}) =>
      violations.push({
        seed,
        invariant,
        detail,
        extra,
        label: chosen.label,
        variant: 'applied',
        policy: planned,
        report,
        inputs,
        scenario,
        log: world.log,
      });
    const result = await applyTo(world, gathered, report);
    const after = {
      local: snapshotLocal(world),
      canvas: await snapshotCanvas(),
    };
    checkApplied(record, {
      report,
      policy: planned,
      before,
      after,
      result,
      base: inputs.base,
      state: world.state,
    });
    const nextInputs = await gather(world);
    const next = planAnswered(nextInputs, chosen.policy, chosen.answers);
    if (!next.report.collision) {
      checkOrder(record, { report, policy: planned, nextInputs });
      // A subfolder that still holds the file of `leaveDeepFile` stays, says so
      // and is asked about again until its author has cleared it.
      const heldBack = new Set(
        result.outcome.skipped
          .filter((entry) => entry.reason === 'folder-not-empty')
          .map((entry) => entry.itemPath)
          .filter((dir) =>
            Object.keys(after.local).some((p) => p === `${dir}/${DEEP_FILE}`),
          ),
      );
      for (const nextAction of next.report.actions) {
        if (
          nextAction.type === 'delete-local-item' &&
          heldBack.has(nextAction.itemPath)
        ) {
          continue;
        }
        record(
          'converges',
          `${nextAction.type} ${nextAction.itemPath ?? nextAction.folder}`,
          { nextAction, next: next.report, nextInputs },
        );
      }
    }
    return violations;
  } finally {
    destroyWorld(world);
  }
}

module.exports = {
  COURSE_ID,
  INVARIANTS,
  POLICIES,
  createWorld,
  destroyWorld,
  emptyState,
  gather,
  genScenario,
  linkFile,
  planAnswered,
  prepareWorld,
  rng,
  runCommand,
  runSeed,
  snapshotCanvas,
};
