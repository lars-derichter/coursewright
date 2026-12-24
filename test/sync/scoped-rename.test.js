const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Offline before anything can fetch: the fake replaces this per world.
global.fetch = async (url) => {
  throw new Error(`network blocked in the scoped-rename tests: ${url}`);
};
process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const { plan } = require('../../lib/sync/plan');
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
 * A file moved by hand to another module, under `-m`.
 *
 * The two ends of such a move are in two modules, so a run scoped to one of
 * them sees half of it: a file gone, or a file new. Renames are therefore
 * detected over the whole course, and one is applied when either end is in
 * scope. Real gather, plan and apply against the stateful Canvas fake.
 */

const TREE = {
  '01-a/01-x.md': linkFile('X', 'x'),
  '01-a/02-y.md': linkFile('Y', 'y'),
  '02-b/01-z.md': linkFile('Z', 'z'),
  '03-c/01-w.md': linkFile('W', 'w'),
};

async function syncedWorld(t, tree = TREE) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'scoped-rename-'));
  const world = createWorld(root, 'course', tree);
  t.after(() => {
    destroyWorld(world);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const { outcome } = await runCommand(world, POLICIES.sync());
  assert.deepEqual(outcome.errors, []);
  assert.deepEqual(lines(await planOf(world, POLICIES.sync())), []);
  return world;
}

const planOf = async (world, policy) =>
  planAnswered(await gather(world), policy).report;

const lines = (report) =>
  report.actions.map((a) =>
    a.type === 'rekey-base'
      ? `${a.type} ${a.from} -> ${a.to}`
      : `${a.type} ${a.itemPath ?? a.folder}`,
  );

function move(world, from, to) {
  const target = path.join(world.courseDir, to);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.renameSync(path.join(world.courseDir, from), target);
}

/** The Canvas course as `{ module name: [item titles] }`. */
async function canvasOutline() {
  return Object.fromEntries(
    (await snapshotCanvas()).map((m) => [m.name, m.items.map((i) => i.title)]),
  );
}

async function apply(world, policy) {
  const { outcome } = await runCommand(world, policy);
  assert.deepEqual(outcome.errors, []);
}

describe('a file moved by hand to another module, under -m', () => {
  it('follows the file when only the module it left is in scope', async (t) => {
    const world = await syncedWorld(t);
    move(world, '01-a/01-x.md', '02-b/02-x.md');

    const policy = POLICIES.push({ modules: ['01-a'] });
    assert.deepEqual(lines(await planOf(world, policy)), [
      'rekey-base 01-a/01-x.md -> 02-b/02-x.md',
    ]);

    await apply(world, policy);
    assert.deepEqual(await canvasOutline(), {
      A: ['X', 'Y'],
      B: ['Z'],
      C: ['W'],
    });
    assert.deepEqual(lines(await planOf(world, POLICIES.push())), [
      'move-canvas-item 02-b/02-x.md',
    ]);
  });

  it('prunes nothing of it when only the module it left is in scope', async (t) => {
    const world = await syncedWorld(t);
    move(world, '01-a/01-x.md', '02-b/02-x.md');

    const report = await planOf(
      world,
      POLICIES.push({ modules: ['01-a'], pruneCanvas: true }),
    );
    assert.deepEqual(lines(report), [
      'rekey-base 01-a/01-x.md -> 02-b/02-x.md',
    ]);
    assert.deepEqual(report.orphans, { canvas: [], local: [] });
  });

  it('moves the item on Canvas when only the module it reached is in scope', async (t) => {
    const world = await syncedWorld(t);
    move(world, '01-a/01-x.md', '02-b/02-x.md');

    const policy = POLICIES.push({ modules: ['02-b'] });
    assert.deepEqual(lines(await planOf(world, policy)), [
      'rekey-base 01-a/01-x.md -> 02-b/02-x.md',
      'move-canvas-item 02-b/02-x.md',
    ]);

    await apply(world, policy);
    assert.deepEqual(await canvasOutline(), {
      A: ['Y'],
      B: ['Z', 'X'],
      C: ['W'],
    });
    assert.deepEqual(lines(await planOf(world, POLICIES.sync())), []);
  });

  it('leaves the move alone when neither module is in scope', async (t) => {
    const world = await syncedWorld(t);
    move(world, '01-a/01-x.md', '02-b/02-x.md');

    const report = await planOf(
      world,
      POLICIES.push({ modules: ['03-c'], pruneCanvas: true }),
    );
    assert.deepEqual(lines(report), []);
    assert.deepEqual(report.pending.renames, []);
    assert.deepEqual(report.decisions, []);
  });

  it('asks nothing about a renamed and edited file outside the scope', async (t) => {
    const world = await syncedWorld(t);
    move(world, '01-a/01-x.md', '01-a/03-x.md');
    fs.writeFileSync(
      path.join(world.courseDir, '01-a/03-x.md'),
      linkFile('X', 'x-edited'),
    );

    const inputs = await gather(world);
    const asked = (modules) =>
      plan({
        ...inputs,
        policy: POLICIES.push({ modules }),
      }).pending.renames.map((r) => r.from);
    assert.deepEqual(asked(['03-c']), []);
    assert.deepEqual(asked(['01-a']), ['01-a/01-x.md']);
  });

  it('follows a whole subfolder from either end', async (t) => {
    const tree = {
      '01-a/01-x.md': linkFile('X', 'x'),
      '01-a/02-part/01-p.md': linkFile('P', 'p'),
      '01-a/02-part/02-q.md': linkFile('Q', 'q'),
      '02-b/01-z.md': linkFile('Z', 'z'),
    };
    const world = await syncedWorld(t, tree);
    move(world, '01-a/02-part', '02-b/02-part');

    const rekeys = [
      'rekey-base 01-a/02-part -> 02-b/02-part',
      'rekey-base 01-a/02-part/01-p.md -> 02-b/02-part/01-p.md',
      'rekey-base 01-a/02-part/02-q.md -> 02-b/02-part/02-q.md',
    ];
    const source = await planOf(
      world,
      POLICIES.push({ modules: ['01-a'], pruneCanvas: true }),
    );
    assert.deepEqual(lines(source).sort(), rekeys);

    const policy = POLICIES.push({ modules: ['02-b'], pruneCanvas: true });
    await apply(world, policy);
    assert.deepEqual(await canvasOutline(), {
      A: ['X'],
      B: ['Z', 'Part', 'P', 'Q'],
    });
    assert.deepEqual(lines(await planOf(world, POLICIES.sync())), []);
  });

  it('keeps the Canvas module a moved item still sits in', async (t) => {
    const world = await syncedWorld(t);
    move(world, '01-a/01-x.md', '02-b/02-x.md');
    fs.rmSync(path.join(world.courseDir, '01-a'), { recursive: true });

    const policy = POLICIES.push({ modules: ['01-a'], pruneCanvas: true });
    const report = await planOf(world, policy);
    assert.deepEqual(lines(report), [
      'rekey-base 01-a/01-x.md -> 02-b/02-x.md',
    ]);
    const orphan = report.orphans.canvas.find((o) => o.kind === 'module');
    assert.equal(orphan.pruned, false);
    assert.match(orphan.reason, /02-b\/02-x\.md/);

    // The whole course moves the item first, and then the module can go.
    await apply(world, POLICIES.push({ pruneCanvas: true }));
    assert.deepEqual(await canvasOutline(), { B: ['Z', 'X'], C: ['W'] });
  });

  it('leaves a move into a module Canvas does not have to a run that covers it', async (t) => {
    const world = await syncedWorld(t);
    move(world, '01-a/01-x.md', '04-new/01-x.md');

    const policy = POLICIES.push({ modules: ['01-a'], pruneCanvas: true });
    const report = await planOf(world, policy);
    assert.deepEqual(lines(report), []);
    assert.deepEqual(report.orphans, { canvas: [], local: [] });
    assert.equal(report.decisions.length, 1);
    assert.equal(report.decisions[0].kind, 'move-outside-scope');
    assert.match(report.decisions[0].summary, /04-new/);

    // Nothing was recorded that would keep the next run from creating it.
    await apply(world, policy);
    await apply(world, POLICIES.push());
    assert.deepEqual(await canvasOutline(), {
      A: ['Y'],
      B: ['Z'],
      C: ['W'],
      New: ['X'],
    });
    assert.deepEqual(lines(await planOf(world, POLICIES.sync())), []);
  });

  // The module the file left has no row any more and holds a new file, while
  // its Canvas module still holds the moved item. That item is tracked, by the
  // row that went with the file, so the two sides are not strangers there.
  describe('when it was the only tracked item and a new file took its place', () => {
    const LONE = {
      '01-a/01-x.md': linkFile('X', 'x'),
      '02-b/01-z.md': linkFile('Z', 'z'),
    };

    async function movedAndReplaced(t) {
      const world = await syncedWorld(t, LONE);
      move(world, '01-a/01-x.md', '02-b/02-x.md');
      fs.writeFileSync(
        path.join(world.courseDir, '01-a/01-n.md'),
        linkFile('N', 'n'),
      );
      return world;
    }

    it('is no collision for a sync of the module it left', async (t) => {
      const world = await movedAndReplaced(t);
      const policy = POLICIES.sync({ modules: ['01-a'] });
      const report = await planOf(world, policy);
      assert.equal(report.collision, null);
      assert.deepEqual(lines(report), [
        'rekey-base 01-a/01-x.md -> 02-b/02-x.md',
        'create-canvas-item 01-a/01-n.md',
      ]);

      await apply(world, policy);
      assert.deepEqual(await canvasOutline(), { A: ['N', 'X'], B: ['Z'] });
    });

    it('is no collision for a sync of the whole course', async (t) => {
      const world = await movedAndReplaced(t);
      assert.equal((await planOf(world, POLICIES.sync())).collision, null);

      await apply(world, POLICIES.sync());
      assert.deepEqual(await canvasOutline(), { A: ['N'], B: ['Z', 'X'] });
      assert.deepEqual(lines(await planOf(world, POLICIES.sync())), []);
    });

    it('still is one when Canvas holds an item nothing tracks there', async (t) => {
      const world = await movedAndReplaced(t);
      const [a] = await canvasModules.listModules(COURSE_ID);
      await canvasModules.createModuleItem(COURSE_ID, a.id, {
        type: 'ExternalUrl',
        title: 'Stranger',
        externalUrl: 'https://example.com/stranger',
      });
      const report = await planOf(world, POLICIES.sync());
      assert.equal(report.collision.modules.length, 1);
      assert.match(report.collision.message, /01-a \(1 local, 1 on Canvas\)/);
    });
  });
});
