const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Offline before anything can fetch: the fake replaces this per world.
global.fetch = async (url) => {
  throw new Error(`network blocked in the known-violation tests: ${url}`);
};
process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const canvasModules = require('../../lib/canvas/modules');
const {
  COURSE_ID,
  POLICIES,
  createWorld,
  destroyWorld,
  emptyState,
  gather,
  linkFile,
  planAnswered,
  runCommand,
  snapshotCanvas,
} = require('../helpers/sync-fuzz');
const { knownDefects, precondition } = require('../helpers/known-defect');

/**
 * The planner's known defects, one directed test each, in the smallest course
 * that shows it: a temporary `course/` tree, the stateful Canvas fake and the
 * real gather, plan and apply, run the way the commands run them.
 *
 * Every test asserts what the defect's finding asks for and is marked `todo`
 * (`knownDefect`, from `test/helpers/known-defect.js`): it runs, and fails today
 * without failing the suite. The name starts with the finding id from the
 * engine's review, or `NEW` for a defect the planner's invariant test found
 * that the review does not name. A test whose comment names a predicate has one
 * in `test/sync/plan-invariants.test.js` that sets the defect aside in the
 * random courses there.
 *
 * The last test of the suite fails as soon as one of them passes, so the fix
 * of a finding cannot leave the marker behind: it turns `knownDefect` into
 * `it` and removes the predicate in the same commit. It fails as well when one
 * stops before the assertion that states its finding, which is why the setup
 * holds its facts with `precondition` and not with `assert`.
 */

const { knownDefect, noneFixedOrBroken } = knownDefects();

/** A course tree synced once to a fresh fake, cleaned up after the test. */
async function syncedWorld(t, tree) {
  const world = emptyWorld(t, tree);
  const first = await runCommand(world, POLICIES.sync());
  precondition(
    first.outcome.errors.length === 0,
    'the first sync applies cleanly',
  );
  const settled = actionsOf(await planOf(world, POLICIES.sync()));
  precondition(
    settled.length === 0,
    `the first sync settles the course, and a second plans ${settled}`,
  );
  return world;
}

function emptyWorld(t, tree = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'known-violations-'));
  const world = createWorld(root, 'course', tree);
  t.after(() => {
    destroyWorld(world);
    fs.rmSync(root, { recursive: true, force: true });
  });
  return world;
}

/** What a command would do now, without doing it. */
async function planOf(world, policy) {
  return planAnswered(await gather(world), policy).report;
}

/** Every action as one line, for a readable failure. */
function actionsOf(report) {
  return report.actions.map((a) =>
    `${a.type} ${a.itemPath ?? a.folder ?? a.from ?? ''}`.trim(),
  );
}

const ofType = (report, type) => report.actions.filter((a) => a.type === type);

async function canvasItemTitled(title) {
  for (const mod of await snapshotCanvas()) {
    const item = mod.items.find((i) => i.title === title);
    if (item) return { mod, item };
  }
  throw new Error(`no Canvas item titled ${title}`);
}

async function canvasModuleNamed(name) {
  const mod = (await snapshotCanvas()).find((m) => m.name === name);
  if (!mod) throw new Error(`no Canvas module named ${name}`);
  return mod;
}

function addLink(moduleId, title, fields = {}) {
  return canvasModules.createModuleItem(COURSE_ID, moduleId, {
    title,
    type: 'ExternalUrl',
    externalUrl: `https://example.com/${title.toLowerCase()}`,
    ...fields,
  });
}

const category = (label) => `${JSON.stringify({ label })}\n`;

function dropRow(world, itemPath) {
  const mod = world.state.modules[itemPath.split('/')[0]];
  delete mod.items[itemPath];
  mod.item_order = mod.item_order.filter((p) => p !== itemPath);
}

describe('known planner defects (todo until fixed)', () => {
  it('S-01: a rename is applied when either end is in the scope of -m', async (t) => {
    const world = await syncedWorld(t, {
      '01-a/01-x.md': linkFile('X', 'x'),
      '01-a/02-y.md': linkFile('Y', 'y'),
      '02-b/01-z.md': linkFile('Z', 'z'),
    });
    // X is dragged from 01-a/ to 02-b/ in the Explorer.
    fs.renameSync(
      path.join(world.courseDir, '01-a/01-x.md'),
      path.join(world.courseDir, '02-b/02-x.md'),
    );

    const target = await planOf(world, POLICIES.push({ modules: ['02-b'] }));
    assert.deepEqual(
      ofType(target, 'create-canvas-item').map((a) => a.itemPath),
      [],
      'push -m 02-b creates no second copy of X',
    );
    const source = await planOf(
      world,
      POLICIES.push({ modules: ['01-a'], pruneCanvas: true }),
    );
    assert.deepEqual(
      ofType(source, 'delete-canvas-item').map((a) => a.itemPath),
      [],
      'push -m 01-a --prune-canvas deletes nothing that only moved',
    );
  });

  // Predicate: 'S-03' in plan-invariants.test.js.
  knownDefect(
    'S-03: sync creates neither side of a pair unlinked on both sides',
    async (t) => {
      const world = await syncedWorld(t, {
        '01-a/01-x.md': linkFile('X', 'x'),
        '01-a/02-y.md': linkFile('Y', 'y'),
      });
      // The row of Y is lost, as a `git checkout -- .canvas-sync.json` loses it.
      dropRow(world, '01-a/02-y.md');

      const report = await planOf(world, POLICIES.sync());
      assert.deepEqual(
        [
          ...ofType(report, 'create-canvas-item'),
          ...ofType(report, 'create-local-item'),
        ].map((a) => `${a.type} ${a.title}`),
        [],
        'sync makes no second Y on either side',
      );
    },
  );

  it('S-06: a local prune keeps a module folder whose items live on in another Canvas module', async (t) => {
    const world = await syncedWorld(t, {
      '01-a/01-x.md': linkFile('X', 'x'),
      '02-b/01-y.md': linkFile('Y', 'y'),
    });
    // In Canvas, Y is moved into module A and the empty module B deleted.
    const y = await canvasItemTitled('Y');
    const a = await canvasModuleNamed('A');
    await canvasModules.updateModuleItem(COURSE_ID, y.mod.id, y.item.id, {
      moduleId: a.id,
    });
    await canvasModules.deleteModule(COURSE_ID, y.mod.id);

    const pull = await planOf(world, POLICIES.pull({ pruneLocal: true }));
    assert.deepEqual(
      ofType(pull, 'delete-local-module').map((a) => a.folder),
      [],
      'pull --prune-local keeps 02-b/, whose item is alive in module A',
    );
    const sync = await planOf(world, POLICIES.sync());
    assert.deepEqual(
      ofType(sync, 'move-canvas-item')
        .filter((a) => a.toCanvasModuleId == null)
        .map((a) => a.itemPath),
      [],
      'sync holds no move into a module that does not exist',
    );
  });

  it('S-39: --prune-local keeps a subfolder whose text header alone was deleted in Canvas', async (t) => {
    const world = await syncedWorld(t, {
      '01-week/01-intro.md': linkFile('Intro', 'intro'),
      '01-week/02-theory/_category_.json': category('Theory'),
      '01-week/02-theory/01-a.md': linkFile('A', 'a'),
      '01-week/02-theory/02-b.md': linkFile('B', 'b'),
    });
    // In Canvas, the header "Theory" is deleted; A and B stay where they are.
    const theory = await canvasItemTitled('Theory');
    await canvasModules.deleteModuleItem(
      COURSE_ID,
      theory.mod.id,
      theory.item.id,
    );

    const report = await planOf(world, POLICIES.pull({ pruneLocal: true }));
    assert.deepEqual(
      ofType(report, 'delete-local-item').map((a) => a.itemPath),
      [],
      'no delete of 01-week/02-theory, which holds two files Canvas still has',
    );
  });

  // Predicate: 'S-40' in plan-invariants.test.js.
  knownDefect(
    'S-40: after an item moved to another text header in Canvas, a second sync plans nothing',
    async (t) => {
      const world = await syncedWorld(t, {
        '01-week/10-intro.md': linkFile('Intro', 'intro'),
        '01-week/20-theory/_category_.json': category('Theory'),
        '01-week/20-theory/10-a.md': linkFile('A', 'a'),
        '01-week/20-theory/20-b.md': linkFile('B', 'b'),
        '01-week/30-labs/_category_.json': category('Labs'),
        '01-week/30-labs/10-c.md': linkFile('C', 'c'),
        '01-week/40-wrap.md': linkFile('Wrap', 'wrap'),
      });
      // In Canvas, B is dragged from under "Theory" to under "Labs".
      const b = await canvasItemTitled('B');
      const c = await canvasItemTitled('C');
      await canvasModules.updateModuleItem(COURSE_ID, b.mod.id, b.item.id, {
        position: c.item.position,
      });

      await runCommand(world, POLICIES.sync());
      assert.deepEqual(
        actionsOf(await planOf(world, POLICIES.sync())),
        [],
        'the second sync repeats no reorder',
      );
    },
  );

  // Predicate: 'S-41' in plan-invariants.test.js.
  knownDefect(
    'S-41: an indent changed in Canvas is not set back by the next sync',
    async (t) => {
      const world = await syncedWorld(t, {
        '01-week/01-intro.md': linkFile('Intro', 'intro'),
        '01-week/02-theory/_category_.json': category('Theory'),
        '01-week/02-theory/01-a.md': linkFile('A', 'a'),
      });
      // In Canvas, the header "Theory" is indented.
      const theory = await canvasItemTitled('Theory');
      await canvasModules.updateModuleItem(
        COURSE_ID,
        theory.mod.id,
        theory.item.id,
        { indent: 1 },
      );

      await runCommand(world, POLICIES.sync());
      assert.deepEqual(
        actionsOf(await planOf(world, POLICIES.sync())),
        [],
        'the second sync writes no indent back to Canvas',
      );
    },
  );

  it('S-43: a prune does not delete on Canvas a file in a folder nested too deep', async (t) => {
    const world = await syncedWorld(t, {
      '01-week/01-intro.md': linkFile('Intro', 'intro'),
      '01-week/02-theory/_category_.json': category('Theory'),
      '01-week/02-theory/01-a.md': linkFile('A', 'a'),
    });
    const deep = path.join(world.courseDir, '01-week/02-theory/09-deep');
    fs.mkdirSync(deep);
    fs.renameSync(
      path.join(world.courseDir, '01-week/02-theory/01-a.md'),
      path.join(deep, '01-a.md'),
    );

    const report = await planOf(world, POLICIES.push({ pruneCanvas: true }));
    assert.deepEqual(
      ofType(report, 'delete-canvas-item').map((a) => a.itemPath),
      [],
      'push --prune-canvas keeps the item of a file that still exists',
    );
  });

  it('S-44: after reset-sync-state, a new subfolder lands in its slot in one push', async (t) => {
    const world = await syncedWorld(t, {
      '01-week/01-intro.md': linkFile('Intro', 'intro'),
      '01-week/02-read.md': linkFile('Read', 'read'),
      '01-week/03-wrap.md': linkFile('Wrap', 'wrap'),
    });
    world.state = emptyState();
    fs.mkdirSync(path.join(world.courseDir, '01-week/04-labs'));
    fs.writeFileSync(
      path.join(world.courseDir, '01-week/04-labs/01-lab.md'),
      linkFile('Lab', 'lab'),
    );

    await runCommand(world, POLICIES.push());
    // Asked of Canvas as well: a module in another order there than the one
    // recorded reads as reordered by somebody, which a push leaves alone.
    assert.deepEqual(
      (await canvasModuleNamed('Week')).items.map((item) => item.title),
      ['Intro', 'Read', 'Wrap', 'Labs', 'Lab'],
      'the subfolder is at the end of the module',
    );
    assert.deepEqual(
      actionsOf(await planOf(world, POLICIES.push())),
      [],
      'the second push has nothing left to move',
    );
  });

  // Predicate: 'S-44 (an unprefixed name in the folder)' in
  // plan-invariants.test.js.
  knownDefect(
    'S-44: an item inserted in Canvas beside an unprefixed file settles in one sync',
    async (t) => {
      const world = await syncedWorld(t, {
        '01-week/intro.md': linkFile('Intro', 'intro'),
        '01-week/02-read.md': linkFile('Read', 'read'),
        '01-week/03-wrap.md': linkFile('Wrap', 'wrap'),
      });
      const wrap = await canvasItemTitled('Wrap');
      await addLink(wrap.mod.id, 'New', {
        position: wrap.item.position,
        indent: 0,
      });

      await runCommand(world, POLICIES.sync());
      assert.deepEqual(
        actionsOf(await planOf(world, POLICIES.sync())),
        [],
        'the second sync reads no Canvas reorder that did not happen',
      );
    },
  );

  // Predicate: 'S-44 (a subfolder renamed while a file moves out)' in
  // plan-invariants.test.js.
  knownDefect(
    'S-44: a subfolder renamed by hand while a file moves out of it settles in one push',
    async (t) => {
      const world = await syncedWorld(t, {
        '01-week/01-labs/_category_.json': category('Labs'),
        '01-week/01-labs/01-a.md': linkFile('A', 'a'),
        '01-week/01-labs/02-b.md': linkFile('B', 'b'),
        '01-week/01-labs/03-c.md': linkFile('C', 'c'),
        '01-week/02-wrap.md': linkFile('Wrap', 'wrap'),
      });
      // The subfolder is renamed and renumbered, and B moved out of it, in one
      // edit.
      const abs = (rel) => path.join(world.courseDir, rel);
      fs.renameSync(abs('01-week/01-labs'), abs('01-week/03-practice'));
      fs.renameSync(abs('01-week/03-practice/02-b.md'), abs('01-week/04-b.md'));

      const policy = POLICIES.push({ imposeLocalOrder: true });
      await runCommand(world, policy);
      assert.deepEqual(
        actionsOf(await planOf(world, policy)),
        [],
        'the second push finds no row the first one left behind',
      );
    },
  );

  // Predicate: 'S-44 (a header deleted while Canvas adds under it)' in
  // plan-invariants.test.js.
  knownDefect(
    'S-44: a subfolder deleted here while Canvas adds an item under its header settles in one sync',
    async (t) => {
      const world = await syncedWorld(t, {
        '01-week/01-intro.md': linkFile('Intro', 'intro'),
        '01-week/02-theory/_category_.json': category('Theory'),
        '01-week/02-theory/01-a.md': linkFile('A', 'a'),
        '01-week/03-wrap.md': linkFile('Wrap', 'wrap'),
      });
      fs.rmSync(path.join(world.courseDir, '01-week/02-theory'), {
        recursive: true,
      });
      const a = await canvasItemTitled('A');
      await addLink(a.mod.id, 'New', {
        position: a.item.position + 1,
        indent: 1,
      });

      const policy = POLICIES.sync({ pruneCanvas: true });
      await runCommand(world, policy);
      assert.deepEqual(
        actionsOf(await planOf(world, policy)),
        [],
        'the second sync --prune-canvas has nothing left to do',
      );
    },
  );

  it('S-48: a file Canvas never had, in a module deleted on Canvas, is neither pruned nor pushed into the deleted module', async (t) => {
    const world = await syncedWorld(t, {
      '01-a/01-x.md': linkFile('X', 'x'),
      '02-b/01-y.md': linkFile('Y', 'y'),
    });
    // A new file is added to 02-b/ here; module B is deleted in Canvas.
    fs.writeFileSync(
      path.join(world.courseDir, '02-b/02-new.md'),
      linkFile('New', 'new'),
    );
    const b = await canvasModuleNamed('B');
    await canvasModules.deleteModule(COURSE_ID, b.id);

    const pull = await planOf(world, POLICIES.pull({ pruneLocal: true }));
    assert.deepEqual(
      ofType(pull, 'delete-local-module').map((a) => a.folder),
      [],
      'pull --prune-local keeps 02-b/, which holds a file only this side has',
    );
    const push = await planOf(world, POLICIES.push());
    const createsModule = ofType(push, 'create-canvas-module').some(
      (a) => a.folder === '02-b',
    );
    assert.ok(
      createsModule || ofType(push, 'create-canvas-item').length === 0,
      `push creates no item in a module Canvas no longer has: ${actionsOf(push)}`,
    );
  });

  for (const command of ['push', 'pull']) {
    it(`S-49: a ${command} that adopts an item records the module order`, async (t) => {
      const world = await syncedWorld(t, {
        '01-week/01-a.md': linkFile('A', 'a'),
        '01-week/02-b.md': linkFile('B', 'b'),
        '01-week/03-c.md': linkFile('C', 'c'),
      });
      // The row of B is lost; the run adopts the pair by type and title.
      dropRow(world, '01-week/02-b.md');

      await runCommand(world, POLICIES[command]());
      assert.deepEqual(
        world.state.modules['01-week'].item_order,
        ['01-week/01-a.md', '01-week/02-b.md', '01-week/03-c.md'],
        'B is recorded in its slot',
      );
      assert.deepEqual(
        actionsOf(await planOf(world, POLICIES[command]())),
        [],
        `the ${command} after the adoption plans nothing`,
      );
    });
  }

  it('S-49: a pull that adopts items records them around the one it creates', async (t) => {
    const world = await syncedWorld(t, {
      '01-week/10-a.md': linkFile('A', 'a'),
      '01-week/20-b.md': linkFile('B', 'b'),
    });
    world.state = emptyState();
    const b = await canvasItemTitled('B');
    await addLink(b.mod.id, 'New', { position: b.item.position, indent: 0 });

    await runCommand(world, POLICIES.pull());
    assert.deepEqual(world.state.modules['01-week'].item_order, [
      '01-week/10-a.md',
      '01-week/11-new.md',
      '01-week/20-b.md',
    ]);
    assert.deepEqual(actionsOf(await planOf(world, POLICIES.pull())), []);
  });

  it('S-49: a push that puts the local order on Canvas records it past an item gone from Canvas', async (t) => {
    const world = await syncedWorld(t, {
      '01-week/01-a.md': linkFile('A', 'a'),
      '01-week/02-b.md': linkFile('B', 'b'),
      '01-week/03-c.md': linkFile('C', 'c'),
      '01-week/04-d.md': linkFile('D', 'd'),
    });
    // In Canvas, B is deleted; here, C and D change places.
    const b = await canvasItemTitled('B');
    await canvasModules.deleteModuleItem(COURSE_ID, b.mod.id, b.item.id);
    const abs = (rel) => path.join(world.courseDir, rel);
    fs.renameSync(abs('01-week/04-d.md'), abs('01-week/05-d.md'));
    fs.renameSync(abs('01-week/03-c.md'), abs('01-week/06-c.md'));

    await runCommand(world, POLICIES.push());
    assert.deepEqual(
      (await canvasModuleNamed('Week')).items.map((item) => item.title),
      ['A', 'D', 'C'],
      'Canvas has the local order',
    );
    assert.deepEqual(
      actionsOf(await planOf(world, POLICIES.push())),
      [],
      'the next push plans nothing',
    );
  });

  it('S-50: sync --prune-canvas never deletes a Canvas module in the plan that pulls a new item out of it', async (t) => {
    const world = await syncedWorld(t, {
      '01-a/01-x.md': linkFile('X', 'x'),
      '02-b/01-y.md': linkFile('Y', 'y'),
    });
    fs.rmSync(path.join(world.courseDir, '02-b'), { recursive: true });
    const b = await canvasModuleNamed('B');
    await addLink(b.id, 'New');

    const report = await planOf(world, POLICIES.sync({ pruneCanvas: true }));
    const deletesModule = ofType(report, 'delete-canvas-module').some(
      (a) => a.folder === '02-b',
    );
    const fillsFolder = ofType(report, 'create-local-item').some(
      (a) => a.folder === '02-b',
    );
    assert.ok(
      !(deletesModule && fillsFolder),
      `sync --prune-canvas does not delete module B and fill 02-b/ in one plan: ${actionsOf(report)}`,
    );
  });

  describe('S-51: a prune in the run that renumbers its subfolder', () => {
    /** "Theory" at 02, and an item added above it on Canvas: it becomes 03. */
    async function renumberedWorld(t) {
      const world = await syncedWorld(t, {
        '01-week/01-intro.md': linkFile('Intro', 'intro'),
        '01-week/02-theory/_category_.json': category('Theory'),
        '01-week/02-theory/01-a.md': linkFile('A', 'a'),
        '01-week/02-theory/02-b.md': linkFile('B', 'b'),
      });
      const theory = await canvasItemTitled('Theory');
      await addLink(theory.mod.id, 'New', {
        position: theory.item.position,
        indent: 0,
      });
      return world;
    }
    const namesHere = (world) =>
      fs
        .readdirSync(world.courseDir, { recursive: true })
        .map((p) => p.split(path.sep).join('/'))
        .filter((p) => p.endsWith('.md'))
        .sort();

    it('deletes the file under its new path', async (t) => {
      const world = await renumberedWorld(t);
      const a = await canvasItemTitled('A');
      await canvasModules.deleteModuleItem(COURSE_ID, a.mod.id, a.item.id);

      const policy = POLICIES.sync({ order: 'canvas', pruneLocal: true });
      const { outcome } = await runCommand(world, policy);
      assert.deepEqual(namesHere(world), [
        '01-week/01-intro.md',
        '01-week/02-new.md',
        '01-week/03-theory/02-b.md',
      ]);
      assert.deepEqual(
        outcome.applied
          .filter((action) => action.type === 'delete-local-item')
          .map((action) => action.itemPath),
        ['01-week/02-theory/01-a.md'],
        'the report names it as the plan did',
      );
      assert.deepEqual(actionsOf(await planOf(world, policy)), []);
    });

    it('takes the row of an item deleted here off its new path', async (t) => {
      const world = await renumberedWorld(t);
      fs.rmSync(path.join(world.courseDir, '01-week/02-theory/01-a.md'));

      const policy = POLICIES.sync({ order: 'canvas', pruneCanvas: true });
      await runCommand(world, policy);
      assert.deepEqual(
        (await canvasModuleNamed('Week')).items.map((item) => item.title),
        ['Intro', 'New', 'Theory', 'B'],
      );
      assert.deepEqual(
        Object.keys(world.state.modules['01-week'].items).sort(),
        [
          '01-week/01-intro.md',
          '01-week/02-new.md',
          '01-week/03-theory',
          '01-week/03-theory/02-b.md',
        ],
      );
      assert.deepEqual(actionsOf(await planOf(world, policy)), []);
    });
  });

  /** Every path this plan creates that it also deletes, or whose row it drops. */
  const madeAndTaken = (report) => {
    const created = new Set(
      report.actions
        .filter((a) => a.type.startsWith('create-') && a.itemPath)
        .map((a) => a.itemPath),
    );
    return report.actions
      .filter(
        (a) =>
          /^(delete-|unlink-|drop-base-row)/.test(a.type) &&
          created.has(a.itemPath),
      )
      .map((a) => `${a.type} ${a.itemPath}`);
  };

  /**
   * The subfolder of S1 is deleted here; in Canvas a new header with the same
   * title is added at the top, with an item under it.
   */
  async function worldWithSecondHeader(t) {
    const world = await syncedWorld(t, {
      '01-week/01-s1/_category_.json': category('S1'),
      '01-week/01-s1/01-a.md': linkFile('A', 'a'),
      '01-week/02-b.md': linkFile('B', 'b'),
    });
    fs.rmSync(path.join(world.courseDir, '01-week/01-s1'), { recursive: true });
    const mod = await canvasModuleNamed('Week');
    const header = await canvasModules.createModuleItem(COURSE_ID, mod.id, {
      title: 'S1',
      type: 'SubHeader',
      position: 1,
      indent: 0,
    });
    await addLink(mod.id, 'New', { position: header.position + 1, indent: 1 });
    return world;
  }

  it('S-52: a new header takes no path of one the same run deletes', async (t) => {
    const world = await worldWithSecondHeader(t);
    const policy = POLICIES.sync({ pruneCanvas: true });

    assert.deepEqual(madeAndTaken(await planOf(world, policy)), []);
    await runCommand(world, policy);
    assert.deepEqual(
      (await canvasModuleNamed('Week')).items.map((item) => item.title),
      ['S1', 'New', 'B'],
    );
    assert.deepEqual(Object.keys(world.state.modules['01-week'].items).sort(), [
      '01-week/02-s1',
      '01-week/02-s1/01-new.md',
      '01-week/03-b.md',
    ]);
    assert.deepEqual(actionsOf(await planOf(world, policy)), []);
  });

  it('S-52: a new header takes no row of an old one Canvas still has', async (t) => {
    const world = await worldWithSecondHeader(t);
    const old = world.state.modules['01-week'].items['01-week/01-s1'];
    const { module_item_id: id } = old;

    await runCommand(world, POLICIES.pull());
    const { items } = world.state.modules['01-week'];
    assert.equal(items['01-week/01-s1'].module_item_id, id);
    assert.ok(items['01-week/02-s1'], 'the new one has a row of its own');
    assert.deepEqual(actionsOf(await planOf(world, POLICIES.pull())), []);
  });

  for (const [where, policy] of [
    ['with its module still here', POLICIES.sync()],
    ['in a pull', POLICIES.pull()],
  ]) {
    it(`S-52: an item takes over the row of one deleted on both sides, ${where}`, async (t) => {
      const world = await syncedWorld(t, {
        '01-week/01-a.md': linkFile('A', 'a'),
        '01-week/02-b.md': linkFile('B', 'b'),
        '01-week/03-c.md': linkFile('C', 'c'),
      });
      // B is deleted on both sides by hand, and a new B is then added in
      // Canvas in the same slot. No prune flag is involved.
      fs.rmSync(path.join(world.courseDir, '01-week/02-b.md'));
      const b = await canvasItemTitled('B');
      await canvasModules.deleteModuleItem(COURSE_ID, b.mod.id, b.item.id);
      const added = await addLink(b.mod.id, 'B', {
        position: b.item.position,
        indent: 0,
      });

      assert.deepEqual(madeAndTaken(await planOf(world, policy)), []);
      await runCommand(world, policy);
      const { items, item_order: order } = world.state.modules['01-week'];
      assert.equal(items['01-week/02-b.md']?.module_item_id, added.id);
      assert.deepEqual(
        order,
        ['01-week/01-a.md', '01-week/02-b.md', '01-week/03-c.md'],
        'no other file is renumbered',
      );
      assert.deepEqual(actionsOf(await planOf(world, policy)), []);
      await runCommand(world, POLICIES.sync());
      assert.deepEqual(
        (await canvasModuleNamed('Week')).items.map((item) => item.title),
        ['A', 'B', 'C'],
        'there is one B on Canvas',
      );
    });
  }

  it('S-52: a renumbered file takes no path of a row without its file', async (t) => {
    const world = await syncedWorld(t, {
      '01-week/01-a.md': linkFile('A', 'a'),
      '01-week/02-b.md': linkFile('Old', 'old'),
      '01-week/03-c.md': linkFile('C', 'c'),
      '01-week/04-b.md': linkFile('B', 'b'),
    });
    // The first of the two files named b is deleted here, and in Canvas the
    // other one is dragged up, to the second place.
    fs.rmSync(path.join(world.courseDir, '01-week/02-b.md'));
    const b = await canvasItemTitled('B');
    const c = await canvasItemTitled('C');
    await canvasModules.updateModuleItem(COURSE_ID, b.mod.id, b.item.id, {
      position: c.item.position,
    });

    const policy = POLICIES.pull();
    await runCommand(world, policy);
    const { items } = world.state.modules['01-week'];
    assert.equal(items['01-week/03-b.md']?.module_item_id, b.item.id);
    assert.ok(items['01-week/02-b.md'], 'the row of the deleted file stays');
    assert.deepEqual(actionsOf(await planOf(world, policy)), []);
  });

  it('S-52: a new item in a module that comes back takes no path of a deleted one', async (t) => {
    const world = await syncedWorld(t, {
      '01-week/01-a.md': linkFile('A', 'a'),
      '02-other/01-x.md': linkFile('X', 'x'),
    });
    // The folder is deleted here, and in Canvas a second A and a Z are added.
    fs.rmSync(path.join(world.courseDir, '01-week'), { recursive: true });
    const a = await canvasItemTitled('A');
    const second = await addLink(a.mod.id, 'A', { position: 1, indent: 0 });
    const z = await addLink(a.mod.id, 'Z', { position: 2, indent: 0 });

    await runCommand(world, POLICIES.sync());
    const { items } = world.state.modules['01-week'];
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(items).map(([p, row]) => [p, row.module_item_id]),
      ),
      {
        '01-week/01-a.md': a.item.id,
        '01-week/02-a.md': second.id,
        '01-week/03-z.md': z.id,
      },
    );
    assert.deepEqual(actionsOf(await planOf(world, POLICIES.sync())), []);
  });

  noneFixedOrBroken(
    'make each an ordinary test (it) and remove its predicate from ' +
      'test/sync/plan-invariants.test.js',
  );
});
