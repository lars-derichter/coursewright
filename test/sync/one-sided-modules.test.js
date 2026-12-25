const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Offline before anything can fetch: the fake replaces this per world.
global.fetch = async (url) => {
  throw new Error(`network blocked in the one-sided module tests: ${url}`);
};
process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const { plan } = require('../../lib/sync/plan');
const { renamePaths } = require('../../lib/sync/state');
const canvasModules = require('../../lib/canvas/modules');
const {
  COURSE_ID,
  POLICIES,
  createWorld,
  destroyWorld,
  gather,
  linkFile,
  planAnswered,
  runCommand,
  snapshotCanvas,
} = require('../helpers/sync-fuzz');

/**
 * A module one side has and the other does not, while something in it is news to
 * the other side. Real gather, plan and apply against the stateful Canvas fake.
 */

const TREE = {
  '01-a/01-x.md': linkFile('X', 'x'),
  '02-b/01-y.md': linkFile('Y', 'y'),
};

async function syncedWorld(t, tree = TREE) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'one-sided-'));
  const world = createWorld(root, 'course', tree);
  t.after(() => {
    destroyWorld(world);
    fs.rmSync(root, { recursive: true, force: true });
  });
  await apply(world, POLICIES.sync());
  assert.deepEqual(await planned(world, POLICIES.sync()), []);
  return world;
}

async function apply(world, policy) {
  const { outcome, report } = await runCommand(world, policy);
  assert.deepEqual(outcome.errors, []);
  return report;
}

const planOf = async (world, policy) =>
  planAnswered(await gather(world), policy).report;

const lines = (actions) =>
  actions.map((a) => `${a.type} ${a.itemPath ?? a.folder}`);

const planned = async (world, policy) =>
  lines((await planOf(world, policy)).actions);

/** The files under `course/`, sorted. */
function files(world, dir = '') {
  return fs
    .readdirSync(path.join(world.courseDir, dir), { withFileTypes: true })
    .flatMap((entry) => {
      const rel = path.posix.join(dir, entry.name);
      return entry.isDirectory() ? files(world, rel) : [rel];
    })
    .filter((rel) => rel.endsWith('.md'))
    .sort();
}

const write = (world, rel, text) => {
  const full = path.join(world.courseDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, text);
};

/** The Canvas course as `{ module name: [item titles] }`. */
async function canvasOutline() {
  return Object.fromEntries(
    (await snapshotCanvas()).map((m) => [m.name, m.items.map((i) => i.title)]),
  );
}

async function moduleNamed(name) {
  const mod = (await snapshotCanvas()).find((m) => m.name === name);
  assert.ok(mod, `no Canvas module named ${name}`);
  return mod;
}

const addLink = (moduleId, title) =>
  canvasModules.createModuleItem(COURSE_ID, moduleId, {
    title,
    type: 'ExternalUrl',
    externalUrl: `https://example.com/${title.toLowerCase()}`,
  });

const removeModule = async (name) =>
  canvasModules.deleteModule(COURSE_ID, (await moduleNamed(name)).id);

describe('a new file in a module that was deleted on Canvas', () => {
  async function world(t) {
    const w = await syncedWorld(t);
    write(w, '02-b/02-new.md', linkFile('New', 'new'));
    return w;
  }

  it('is pushed into a module made again for it', async (t) => {
    const w = await world(t);
    await removeModule('B');

    const report = await apply(w, POLICIES.push());
    assert.deepEqual(lines(report.actions), [
      'create-canvas-module 02-b',
      'create-canvas-item 02-b/02-new.md',
    ]);
    // What Canvas deleted stays deleted there, and is named.
    assert.deepEqual(
      report.orphans.local.map((o) => o.itemPath),
      ['02-b/01-y.md'],
    );
    assert.deepEqual(await canvasOutline(), { A: ['X'], B: ['New'] });
    assert.deepEqual(await planned(w, POLICIES.push()), []);
  });

  it('is what status says a sync would do', async (t) => {
    const w = await world(t);
    await removeModule('B');
    const { withheld } = await planOf(w, POLICIES.status());
    assert.deepEqual(lines(withheld), [
      'create-canvas-module 02-b',
      'create-canvas-item 02-b/02-new.md',
    ]);
  });

  it('keeps its folder from pull --prune-local, which names it', async (t) => {
    const w = await world(t);
    await removeModule('B');

    const report = await apply(w, POLICIES.pull({ pruneLocal: true }));
    assert.deepEqual(lines(report.actions), []);
    const orphan = report.orphans.local.find((o) => o.kind === 'module');
    assert.match(orphan.reason, /^left alone: .*02-b\/02-new\.md/);
    assert.deepEqual(files(w), [
      '01-a/01-x.md',
      '02-b/01-y.md',
      '02-b/02-new.md',
    ]);
  });

  it('outlives sync --prune-local, which takes only what Canvas deleted', async (t) => {
    const w = await world(t);
    await removeModule('B');

    const policy = POLICIES.sync({ pruneLocal: true });
    await apply(w, policy);
    assert.deepEqual(files(w), ['01-a/01-x.md', '02-b/02-new.md']);
    assert.deepEqual(await canvasOutline(), { A: ['X'], B: ['New'] });
    assert.deepEqual(await planned(w, policy), []);
  });

  it('waits when an item of the module lives on in another one', async (t) => {
    const w = await world(t);
    const [a, b] = [await moduleNamed('A'), await moduleNamed('B')];
    await canvasModules.updateModuleItem(COURSE_ID, b.id, b.items[0].id, {
      moduleId: a.id,
    });
    await removeModule('B');

    const report = await planOf(w, POLICIES.push());
    assert.deepEqual(lines(report.actions), []);
    const [decision] = report.decisions;
    assert.equal(decision.kind, 'module-gone-items-live');
    assert.match(decision.summary, /02-b\/02-new\.md/);

    // The advice: the file whose item moved goes to the folder it moved to.
    fs.renameSync(
      path.join(w.courseDir, '02-b/01-y.md'),
      path.join(w.courseDir, '01-a/02-y.md'),
    );
    await apply(w, POLICIES.push());
    assert.deepEqual(await canvasOutline(), { A: ['X', 'Y'], B: ['New'] });
    assert.deepEqual(await planned(w, POLICIES.push()), []);
  });

  it('is a decision when Canvas has a module of that name again', async (t) => {
    const w = await world(t);
    await removeModule('B');
    await canvasModules.createModule(COURSE_ID, { name: 'B', position: 2 });

    const report = await planOf(w, POLICIES.push());
    assert.deepEqual(lines(report.actions), []);
    const [decision] = report.decisions;
    assert.equal(decision.kind, 'module-gone-new-files');
    assert.match(decision.summary, /02-b\/02-new\.md/);
  });
});

describe('what else can stand in the way of a module made again', () => {
  // The module of 02-b/ is gone from Canvas, and the folder has a new file.
  const inputs = ({ row = {}, extraModules = [] } = {}) => ({
    base: {
      modules: {
        '02-b': {
          canvas_module_id: 200,
          name: 'B',
          position: 2,
          item_order: ['02-b/01-y.md'],
          items: {
            '02-b/01-y.md': {
              canvas_type: 'page',
              canvas_id: 21,
              page_url: 'y',
              module_item_id: 51,
              local_hash: 'y',
              canvas_hash: 'y',
              title: 'Y',
              ...row,
            },
          },
        },
      },
    },
    local: {
      modules: [
        {
          folder: '02-b',
          name: 'B',
          position: 2,
          items: ['01-y', '02-new'].map((name, index) => ({
            itemPath: `02-b/${name}.md`,
            title: name,
            canvasType: 'page',
            position: index + 1,
            localHash: name === '01-y' ? 'y' : 'new',
          })),
        },
      ],
    },
    canvas: { modules: extraModules },
  });
  const push = (options) =>
    plan({ ...inputs(options), policy: POLICIES.push() });

  it('makes the module first for an object that still waits for its place', () => {
    const report = push({ row: { module_item_id: null } });
    assert.deepEqual(lines(report.actions), [
      'create-canvas-module 02-b',
      'create-canvas-item 02-b/01-y.md',
      'create-canvas-item 02-b/02-new.md',
    ]);
  });

  it('creates nothing while a module that may hold the rest cannot be read', () => {
    const report = push({
      extraModules: [
        { canvasModuleId: 300, name: 'C', position: 3, unreadable: '500' },
      ],
    });
    assert.deepEqual(lines(report.actions), []);
    const entry = report.skipped.find((e) => e.moduleFolder === '02-b');
    assert.equal(entry.reason, 'canvas-unreadable');
    assert.match(entry.remedy, /02-b\/02-new\.md.*"C"/);
  });

  it('counts an item of a type this tool does not know as unseen here', () => {
    const { base } = inputs();
    const report = plan({
      base,
      local: { modules: [] },
      canvas: {
        modules: [
          {
            canvasModuleId: 200,
            name: 'B',
            position: 2,
            items: [
              {
                moduleItemId: 77,
                rawType: 'Rubric',
                canvasType: 'Rubric',
                title: 'Marks',
                recognised: false,
              },
            ],
          },
        ],
      },
      policy: POLICIES.sync({ pruneCanvas: true }),
    });
    assert.equal(
      report.actions.some((a) => a.type === 'delete-canvas-module'),
      false,
    );
    const orphan = report.orphans.canvas.find((o) => o.kind === 'module');
    assert.match(orphan.reason, /^left alone: .*"Marks"/);
  });
});

describe('a new Canvas item in a module whose folder was deleted here', () => {
  async function world(t, tree) {
    const w = await syncedWorld(t, tree);
    fs.rmSync(path.join(w.courseDir, '02-b'), { recursive: true });
    return w;
  }

  it('keeps its module from push --prune-canvas, which names it', async (t) => {
    const w = await world(t);
    await addLink((await moduleNamed('B')).id, 'New');

    const report = await apply(w, POLICIES.push({ pruneCanvas: true }));
    assert.deepEqual(lines(report.actions), []);
    const orphan = report.orphans.canvas.find((o) => o.kind === 'module');
    assert.match(orphan.reason, /^left alone: .*"New"/);
    assert.deepEqual(await canvasOutline(), { A: ['X'], B: ['Y', 'New'] });
  });

  it('comes here with sync --prune-canvas, which takes only what was deleted here', async (t) => {
    const w = await world(t);
    await addLink((await moduleNamed('B')).id, 'New');

    const policy = POLICIES.sync({ pruneCanvas: true });
    await apply(w, policy);
    assert.deepEqual(files(w), ['01-a/01-x.md', '02-b/02-new.md']);
    assert.deepEqual(await canvasOutline(), { A: ['X'], B: ['New'] });
    assert.deepEqual(await planned(w, policy), []);
  });

  it('comes into a folder that has the name of its module', async (t) => {
    const w = await world(t, {
      ...TREE,
      '02-b/_category_.json': `${JSON.stringify({ label: 'Week 2: B & C' })}\n`,
    });
    await addLink((await moduleNamed('Week 2: B & C')).id, 'New');

    await apply(w, POLICIES.sync());
    assert.equal(
      JSON.parse(
        fs.readFileSync(path.join(w.courseDir, '02-b/_category_.json'), 'utf8'),
      ).label,
      'Week 2: B & C',
    );
    assert.deepEqual(await planned(w, POLICIES.sync()), []);
  });
});

describe('an item moved into a module that was never pushed', () => {
  const MOVED = { A: ['X'], New: ['Y'] };

  /** `01-a/02-y.md` goes to the new folder `02-new/`, by hand. */
  async function world(t, extra = {}) {
    const w = await syncedWorld(t, {
      '01-a/01-x.md': linkFile('X', 'x'),
      '01-a/02-y.md': linkFile('Y', 'y'),
    });
    fs.mkdirSync(path.join(w.courseDir, '02-new'));
    fs.renameSync(
      path.join(w.courseDir, '01-a/02-y.md'),
      path.join(w.courseDir, '02-new/01-y.md'),
    );
    for (const [rel, text] of Object.entries(extra)) write(w, rel, text);
    return w;
  }

  /** What `movetomodule-item` leaves in the state, and a pull too. */
  const recordMove = (w) =>
    renamePaths(w.state, [{ from: '01-a/02-y.md', to: '02-new/01-y.md' }]);

  it('takes the module along in the push after movetomodule-item', async (t) => {
    const w = await world(t);
    recordMove(w);
    const report = await apply(w, POLICIES.push());
    assert.deepEqual(lines(report.actions), [
      'create-canvas-module 02-new',
      'move-canvas-item 02-new/01-y.md',
    ]);
    assert.deepEqual(await canvasOutline(), MOVED);
    assert.deepEqual(await planned(w, POLICIES.sync()), []);
  });

  it('takes the module along in the push after a pull', async (t) => {
    const w = await world(t);
    await apply(w, POLICIES.pull());
    await apply(w, POLICIES.push());
    assert.deepEqual(await canvasOutline(), MOVED);
    assert.deepEqual(await planned(w, POLICIES.sync()), []);
  });

  it('follows the advice of a scoped run, when the run after it is a pull', async (t) => {
    for (const modules of [null, ['02-new']]) {
      const w = await world(t);
      const scoped = await apply(w, POLICIES.push({ modules: ['01-a'] }));
      assert.equal(scoped.decisions[0].kind, 'move-outside-scope');
      await apply(w, POLICIES.pull(modules ? { modules } : {}));
      await apply(w, POLICIES.push());
      assert.deepEqual(await canvasOutline(), MOVED);
      assert.deepEqual(await planned(w, POLICIES.sync()), []);
    }
  });

  it('is no orphan, and no prune takes its folder', async (t) => {
    const w = await world(t);
    recordMove(w);
    const report = await apply(w, POLICIES.pull({ pruneLocal: true }));
    assert.deepEqual(report.orphans, { canvas: [], local: [] });
    assert.deepEqual(files(w), ['01-a/01-x.md', '02-new/01-y.md']);
  });

  it('goes into the module of that name when Canvas has one', async (t) => {
    const w = await world(t);
    recordMove(w);
    await canvasModules.createModule(COURSE_ID, { name: 'New', position: 2 });
    await apply(w, POLICIES.push());
    assert.deepEqual(await canvasOutline(), MOVED);
    // Whether that module is published is Canvas's to say, and a push writes no
    // file.
    assert.deepEqual(await planned(w, POLICIES.sync()), [
      'publish-local-module 02-new',
    ]);
    await apply(w, POLICIES.sync());
    assert.deepEqual(await planned(w, POLICIES.sync()), []);
  });

  it('is refused by sync when both modules of that name hold items of their own', async (t) => {
    const w = await world(t, { '02-new/02-z.md': linkFile('Z', 'z') });
    recordMove(w);
    const mod = await canvasModules.createModule(COURSE_ID, {
      name: 'New',
      position: 2,
    });
    await addLink(mod.id, 'Z');
    const report = await planOf(w, POLICIES.sync());
    assert.deepEqual(
      report.collision?.modules.map((m) => [
        m.folder,
        m.localItems,
        m.canvasItems,
      ]),
      [['02-new', 1, 1]],
    );
  });
});

describe('an item dragged to another module before its folder was deleted here', () => {
  async function world(t, tree) {
    const w = await syncedWorld(t, tree);
    const [a, b] = [await moduleNamed('A'), await moduleNamed('B')];
    const y = b.items.find((item) => item.title === 'Y');
    await canvasModules.updateModuleItem(COURSE_ID, b.id, y.id, {
      moduleId: a.id,
      position: 2,
    });
    fs.rmSync(path.join(w.courseDir, '02-b'), { recursive: true });
    return w;
  }
  const prune = POLICIES.push({ pruneCanvas: true });

  it('is a decision, and is not reported as pruned with its old module', async (t) => {
    const w = await world(t);
    const report = await apply(w, prune);
    assert.deepEqual(
      report.decisions.map((d) => [d.kind, d.itemPath]),
      [['local-deleted-canvas-moved', '02-b/01-y.md']],
    );
    assert.match(report.decisions[0].summary, /module "A"/);
    assert.deepEqual(
      report.orphans.canvas.filter((o) => o.itemPath),
      [],
    );
    assert.deepEqual(await canvasOutline(), { A: ['X', 'Y'], B: [] });
  });

  it('does not come back as a new file in the sync after that', async (t) => {
    const w = await world(t);
    await apply(w, prune);
    await apply(w, POLICIES.sync());
    assert.deepEqual(files(w), ['01-a/01-x.md']);
  });

  it('holds back its old module, which the report explains', async (t) => {
    const w = await world(t, { ...TREE, '02-b/02-z.md': linkFile('Z', 'z') });
    const report = await apply(w, prune);
    const orphan = report.orphans.canvas.find((o) => o.kind === 'module');
    assert.match(orphan.reason, /^left alone: .*02-b\/01-y\.md.*"A"/);
    assert.deepEqual(await canvasOutline(), { A: ['X', 'Y'], B: ['Z'] });
    assert.deepEqual(await planned(w, prune), []);
  });

  it('holds back its old module as well when it is in one of two others', () => {
    // The page is placed twice, and the row has no module item id to say which.
    const at = (canvasModuleId, moduleItemId, name) => ({
      canvasModuleId,
      name,
      position: 1,
      items: [
        {
          moduleItemId,
          canvasType: 'page',
          rawType: 'Page',
          canvasId: 21,
          pageUrl: 'y',
          title: 'Y',
          canvasHash: 'y',
          recognised: true,
        },
      ],
    });
    const report = plan({
      base: {
        modules: {
          '02-b': {
            canvas_module_id: 200,
            name: 'B',
            position: 2,
            item_order: ['02-b/01-y.md'],
            items: {
              '02-b/01-y.md': {
                canvas_type: 'page',
                canvas_id: 21,
                page_url: 'y',
                local_hash: 'y',
                canvas_hash: 'y',
              },
            },
          },
        },
      },
      local: { modules: [] },
      canvas: {
        modules: [
          at(100, 51, 'A'),
          { canvasModuleId: 200, name: 'B', position: 2, items: [] },
          at(300, 53, 'C'),
        ],
      },
      policy: prune,
    });
    assert.deepEqual(lines(report.actions), []);
    assert.equal(report.decisions[0].kind, 'ambiguous-placement');
    const orphan = report.orphans.canvas.find((o) => o.kind === 'module');
    assert.match(orphan.reason, /in module "A", "C", and/);
  });

  it('is settled by a delete on Canvas, and the module goes in the next prune', async (t) => {
    const w = await world(t);
    await apply(w, prune);
    const a = await moduleNamed('A');
    await canvasModules.deleteModuleItem(COURSE_ID, a.id, a.items[1].id);
    await apply(w, prune);
    assert.deepEqual(await canvasOutline(), { A: ['X'] });
    assert.deepEqual(await planned(w, POLICIES.sync()), []);
  });

  it('is settled by the file in the folder of the module it went to', async (t) => {
    const w = await world(t);
    await apply(w, prune);
    write(w, '01-a/02-y.md', linkFile('Y', 'y'));
    await apply(w, prune);
    assert.deepEqual(await canvasOutline(), { A: ['X', 'Y'] });
    assert.deepEqual(await planned(w, POLICIES.sync()), []);
  });
});
