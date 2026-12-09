const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { mockCanvas, silence } = require('../helpers/canvas-mock');
const { fakeCanvasModules } = require('../helpers/canvas-modules-fake');

process.env.CANVAS_API_URL = 'https://canvas.example.com';
process.env.CANVAS_API_TOKEN = 'test-token-123';

const { applyPlan } = require('../../lib/sync/apply');
const { plan } = require('../../lib/sync/plan');
const { gatherCanvas, gatherLocal } = require('../../lib/sync/gather');
const {
  createModuleItem,
  updateModuleItem,
} = require('../../lib/canvas/modules');
const { ICON_FILES } = require('../../lib/convert/alert-icons');
const { loadTheme, themeFingerprint } = require('../../lib/config/theme');

/**
 * Where a created or moved module item lands on a Canvas whose positions have
 * gaps in them.
 *
 * Canvas never closes a gap: a deleted module item leaves its position empty,
 * and the file-replacement path in `updateCanvasItem` leaves one every time it
 * swaps a renamed binary's item. Sending an item to its local index then put it
 * one slot early for every gap above it. These tests run against the stateful
 * fake in `test/helpers/canvas-modules-fake.js`, because the route mock answers
 * every create the same whatever position it carries.
 */

const COURSE_ID = 4242;
const CLEAN = { available: true, paths: new Set(), reason: null };

afterEach(() => mock.restoreAll());

function tempCourse(tree = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-positions-test-'));
  writeTree(dir, tree);
  return dir;
}

function writeTree(dir, tree) {
  for (const [relative, contents] of Object.entries(tree)) {
    const full = path.join(dir, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents, 'utf8');
  }
}

/** A link item: a module item and nothing behind it, so no other request. */
function link(title) {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return (
    `---\ntitle: ${title}\ncanvas_type: external_url\n` +
    `external_url: https://example.com/${slug}\n---\n`
  );
}

function emptyState() {
  return {
    schema_version: 4,
    canvas_base_url: 'https://canvas.example.com',
    course_id: COURSE_ID,
    last_sync: null,
    modules: {},
    icons: {},
    files: {},
  };
}

/** Icons recorded under this repo's theme, so a page write uploads none. */
function recordedIcons() {
  const fingerprint = themeFingerprint(loadTheme());
  const icons = {};
  for (const type of Object.keys(ICON_FILES)) {
    icons[type] = {
      canvas_file_id: 900,
      preview_url: `https://canvas.example.com/recorded/${type}`,
      theme: fingerprint,
    };
  }
  return icons;
}

function run(planned, options) {
  return applyPlan(planned, {
    courseId: COURSE_ID,
    save: () => {},
    now: () => '2026-12-09T12:00:00.000Z',
    ...options,
  });
}

/** Gather both sides as they stand and plan a sync. */
async function planSync(courseDir, state) {
  return plan({
    base: state,
    local: gatherLocal({ courseDir, gitDirty: CLEAN }),
    canvas: await gatherCanvas({ courseId: COURSE_ID, base: state }),
  });
}

/** A module-item row as a previous sync left it, for the hand-built cases. */
function linkRow(moduleItemId, title) {
  return {
    canvas_type: 'external_url',
    module_item_id: moduleItemId,
    title,
  };
}

function linkItem(id, title, position) {
  return {
    id,
    type: 'ExternalUrl',
    title,
    position,
    indent: 0,
    external_url: `https://example.com/${title.toLowerCase()}`,
  };
}

function createAction(itemPath, title, predecessors, position) {
  return {
    type: 'create-canvas-item',
    folder: '01-week',
    canvasModuleId: 10,
    itemPath,
    title,
    canvasType: 'external_url',
    indent: 0,
    position,
    predecessors,
  };
}

describe('a module whose Canvas positions have a gap', () => {
  it('takes six new items after the last one, in local order, and the next run is clean', async () => {
    silence();
    // The live run of 2026-12-09, item for item: a module at 1, 2, 4, 5, 6,
    // the gap at 3 left by a renamed binary's replacement, and six new local
    // items after the last one. Sent to their local index, each landed one
    // slot early, before "After Handout", which ended up last.
    const existing = [
      'Links',
      'Handout',
      'Partial Page',
      'Partial Assignment',
      'After Handout',
    ];
    const tree = {
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
    };
    existing.forEach((title, index) => {
      tree[`01-week/0${index + 1}-item.md`] = link(title);
    });
    const courseDir = tempCourse(tree);
    const state = emptyState();
    const canvas = fakeCanvasModules();

    // --- A first sync puts the five on Canvas --------------------------------
    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    const moduleId = state.modules['01-week'].canvas_module_id;
    assert.deepEqual(canvas.titles(moduleId), existing);
    assert.deepEqual(canvas.positions(moduleId), [1, 2, 3, 4, 5]);

    // --- The replacement path's gap: a create at 3, then the old item goes ---
    mock.restoreAll();
    const items = canvas.items(moduleId);
    const gapped = fakeCanvasModules({
      modules: [
        {
          id: moduleId,
          name: 'Week',
          position: 1,
          items: items.map((item) => ({
            ...item,
            position: item.position >= 3 ? item.position + 1 : item.position,
          })),
        },
      ],
    });
    assert.deepEqual(gapped.positions(moduleId), [1, 2, 4, 5, 6]);

    // --- Six new local items after the last one ------------------------------
    const added = ['New 1', 'New 2', 'New 3', 'New 4', 'New 5', 'New 6'];
    const more = {};
    added.forEach((title, index) => {
      more[`01-week/${String(index + 6).padStart(2, '0')}-new.md`] =
        link(title);
    });
    writeTree(courseDir, more);

    outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(gapped.titles(moduleId), [...existing, ...added]);

    // --- Status straight after: nothing to do --------------------------------
    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');
    assert.deepEqual(again.conflicts, []);
  });

  it('puts an item with no predecessor first', async () => {
    silence();
    const courseDir = tempCourse({
      '01-week/01-top.md': link('Top'),
      '01-week/02-a.md': link('A'),
      '01-week/03-b.md': link('B'),
    });
    const state = emptyState();
    state.modules['01-week'] = {
      canvas_module_id: 10,
      item_order: ['01-week/02-a.md', '01-week/03-b.md'],
      items: {
        '01-week/02-a.md': linkRow(101, 'A'),
        '01-week/03-b.md': linkRow(102, 'B'),
      },
    };
    // The first item was deleted, which leaves A at 2.
    const canvas = fakeCanvasModules({
      modules: [
        {
          id: 10,
          name: 'Week',
          items: [linkItem(101, 'A', 2), linkItem(102, 'B', 3)],
        },
      ],
    });

    const outcome = await run(
      { actions: [createAction('01-week/01-top.md', 'Top', [], 1)] },
      { courseDir, state },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(canvas.titles(10), ['Top', 'A', 'B']);
    const post = canvas.calls.find((call) => call.method === 'POST');
    assert.equal(post.body.module_item.position, 1);
  });

  it('skips a predecessor that failed earlier in the run for the one before it', async () => {
    silence();
    const courseDir = tempCourse({
      '01-week/01-a.md': link('A'),
      '01-week/02-b.md': link('B'),
      // No external_url, so its create throws before anything is sent.
      '01-week/03-broken.md':
        '---\ntitle: Broken\ncanvas_type: external_url\n---\n',
      '01-week/04-c.md': link('C'),
      '01-week/05-d.md': link('D'),
    });
    const state = emptyState();
    state.modules['01-week'] = {
      canvas_module_id: 10,
      item_order: ['01-week/01-a.md', '01-week/02-b.md', '01-week/05-d.md'],
      items: {
        '01-week/01-a.md': linkRow(101, 'A'),
        '01-week/02-b.md': linkRow(102, 'B'),
        '01-week/05-d.md': linkRow(103, 'D'),
      },
    };
    const canvas = fakeCanvasModules({
      modules: [
        {
          id: 10,
          name: 'Week',
          // Two gaps above C, which its local index would land it before B.
          items: [
            linkItem(101, 'A', 1),
            linkItem(102, 'B', 4),
            linkItem(103, 'D', 5),
          ],
        },
      ],
    });
    const before = ['01-week/01-a.md', '01-week/02-b.md'];

    const outcome = await run(
      {
        actions: [
          createAction('01-week/03-broken.md', 'Broken', before, 3),
          createAction(
            '01-week/04-c.md',
            'C',
            [...before, '01-week/03-broken.md'],
            4,
          ),
        ],
      },
      { courseDir, state },
    );

    assert.equal(outcome.errors.length, 1);
    assert.match(outcome.errors[0].error, /names no external_url/);
    assert.deepEqual(canvas.titles(10), ['A', 'B', 'C', 'D']);
    const post = canvas.calls.find((call) => call.method === 'POST');
    assert.equal(post.body.module_item.position, 5, 'one past B, at 4');
  });

  it('fills a gap without moving the items after it, and places the next create by that', async () => {
    silence();
    // Canvas shifts the items after a create only when the slot it is sent to
    // is taken (probed 2026-12-09). A create into the gap moves nothing, so a
    // cache that shifted everything at or after it put C one slot too far on,
    // and the next create, sent one past that, landed after D.
    const courseDir = tempCourse({
      '01-week/01-a.md': link('A'),
      '01-week/02-b.md': link('B'),
      '01-week/03-n1.md': link('N1'),
      '01-week/04-c.md': link('C'),
      '01-week/05-n2.md': link('N2'),
      '01-week/06-d.md': link('D'),
    });
    const state = emptyState();
    state.modules['01-week'] = {
      canvas_module_id: 10,
      item_order: [
        '01-week/01-a.md',
        '01-week/02-b.md',
        '01-week/04-c.md',
        '01-week/06-d.md',
      ],
      items: {
        '01-week/01-a.md': linkRow(101, 'A'),
        '01-week/02-b.md': linkRow(102, 'B'),
        '01-week/04-c.md': linkRow(103, 'C'),
        '01-week/06-d.md': linkRow(104, 'D'),
      },
    };
    const canvas = fakeCanvasModules({
      modules: [
        {
          id: 10,
          name: 'Week',
          items: [
            linkItem(101, 'A', 1),
            linkItem(102, 'B', 2),
            linkItem(103, 'C', 4),
            linkItem(104, 'D', 5),
          ],
        },
      ],
    });
    const ab = ['01-week/01-a.md', '01-week/02-b.md'];

    const outcome = await run(
      {
        actions: [
          createAction('01-week/03-n1.md', 'N1', ab, 3),
          createAction(
            '01-week/05-n2.md',
            'N2',
            [...ab, '01-week/03-n1.md', '01-week/04-c.md'],
            5,
          ),
        ],
      },
      { courseDir, state },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(canvas.titles(10), ['A', 'B', 'N1', 'C', 'N2', 'D']);
    assert.deepEqual(canvas.positions(10), [1, 2, 3, 4, 5, 6]);
  });

  it('moves an item into a module with a gap after its local predecessor', async () => {
    silence();
    const courseDir = tempCourse({
      '01-week/01-p.md': link('P'),
      '01-week/02-q.md': link('Q'),
      '01-week/03-moved.md': link('Moved'),
      '01-week/04-r.md': link('R'),
      '02-next/01-s.md': link('S'),
    });
    const state = emptyState();
    state.modules['01-week'] = {
      canvas_module_id: 10,
      item_order: ['01-week/01-p.md', '01-week/02-q.md', '01-week/04-r.md'],
      items: {
        '01-week/01-p.md': linkRow(101, 'P'),
        '01-week/02-q.md': linkRow(102, 'Q'),
        '01-week/04-r.md': linkRow(103, 'R'),
        '01-week/03-moved.md': linkRow(201, 'Moved'),
      },
    };
    state.modules['02-next'] = {
      canvas_module_id: 20,
      item_order: ['02-next/01-s.md'],
      items: { '02-next/01-s.md': linkRow(202, 'S') },
    };
    const canvas = fakeCanvasModules({
      modules: [
        {
          id: 10,
          name: 'Week',
          items: [
            linkItem(101, 'P', 1),
            linkItem(102, 'Q', 3),
            linkItem(103, 'R', 4),
          ],
        },
        {
          id: 20,
          name: 'Next',
          items: [linkItem(201, 'Moved', 1), linkItem(202, 'S', 2)],
        },
      ],
    });

    const outcome = await run(
      {
        actions: [
          {
            type: 'move-canvas-item',
            itemPath: '01-week/03-moved.md',
            fromFolder: '02-next',
            toFolder: '01-week',
            fromCanvasModuleId: 20,
            toCanvasModuleId: 10,
            moduleItemId: 201,
            canvasType: 'external_url',
            canvasId: null,
            title: 'Moved',
            indent: 0,
            position: 3,
            predecessors: ['01-week/01-p.md', '01-week/02-q.md'],
          },
        ],
      },
      { courseDir, state },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(canvas.titles(10), ['P', 'Q', 'Moved', 'R']);
    assert.deepEqual(canvas.titles(20), ['S']);
  });

  it('re-reads a module after a move, so the next move lands right', async () => {
    silence();
    const courseDir = tempCourse({});
    const state = emptyState();
    state.modules['01-week'] = {
      canvas_module_id: 10,
      item_order: ['01-week/01-p.md'],
      items: {
        '01-week/01-p.md': linkRow(101, 'P'),
        '01-week/02-m.md': linkRow(201, 'M'),
        '01-week/03-n.md': linkRow(202, 'N'),
      },
    };
    const canvas = fakeCanvasModules({
      modules: [
        {
          id: 10,
          name: 'Week',
          items: [linkItem(101, 'P', 2), linkItem(102, 'Z', 3)],
        },
        {
          id: 20,
          name: 'Next',
          items: [linkItem(201, 'M', 1), linkItem(202, 'N', 2)],
        },
      ],
    });
    const move = (itemPath, moduleItemId, title, predecessors, position) => ({
      type: 'move-canvas-item',
      itemPath,
      fromFolder: '02-next',
      toFolder: '01-week',
      fromCanvasModuleId: 20,
      toCanvasModuleId: 10,
      moduleItemId,
      canvasType: 'external_url',
      canvasId: null,
      title,
      indent: 0,
      position,
      predecessors,
    });

    const outcome = await run(
      {
        actions: [
          move('01-week/02-m.md', 201, 'M', ['01-week/01-p.md'], 2),
          move(
            '01-week/03-n.md',
            202,
            'N',
            ['01-week/01-p.md', '01-week/02-m.md'],
            3,
          ),
        ],
      },
      { courseDir, state },
    );

    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(canvas.titles(10), ['P', 'M', 'N', 'Z']);
  });

  it('falls back to the planned position when the module cannot be listed', async () => {
    silence();
    const courseDir = tempCourse({ '01-week/02-b.md': link('B') });
    const state = emptyState();
    state.modules['01-week'] = {
      canvas_module_id: 10,
      item_order: ['01-week/01-a.md'],
      items: { '01-week/01-a.md': linkRow(101, 'A') },
    };
    const warnings = [];
    const calls = mockCanvas([
      {
        method: 'GET',
        path: '/modules/10/items',
        status: 403,
        body: { message: 'forbidden' },
      },
      {
        method: 'POST',
        path: '/modules/10/items',
        body: linkItem(102, 'B', 2),
      },
    ]);

    const outcome = await run(
      {
        actions: [createAction('01-week/02-b.md', 'B', ['01-week/01-a.md'], 2)],
      },
      {
        courseDir,
        state,
        log: {
          info: () => {},
          verbose: () => {},
          error: () => {},
          warn: (line) => warnings.push(line),
        },
      },
    );

    assert.deepEqual(outcome.errors, []);
    const post = calls.find((call) => call.method === 'POST');
    assert.equal(post.body.module_item.position, 2);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /could not list/i);
  });
});

/**
 * Where a new or moved item is recorded in the module's `item_order`, the base
 * leg of the next run's ordering comparison.
 *
 * Recorded at the end, an item added between two others left a base that
 * differs from both sides once Canvas drifts, which the planner reads as both
 * sides having reordered (live, 2026-12-09).
 */
describe('the base order a create or a move records', () => {
  it('records a file added between two existing items between them', async () => {
    silence();
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/01-a.md': link('A'),
      '01-week/03-c.md': link('C'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(state.modules['01-week'].item_order, [
      '01-week/01-a.md',
      '01-week/03-c.md',
    ]);

    writeTree(courseDir, { '01-week/02-b.md': link('B') });
    outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(state.modules['01-week'].item_order, [
      '01-week/01-a.md',
      '01-week/02-b.md',
      '01-week/03-c.md',
    ]);

    // --- Canvas drifts: only Canvas reordered, not both sides ----------------
    // Recorded last, B made a base of A, C, B, which differs from local and
    // from this Canvas alike.
    const moduleId = state.modules['01-week'].canvas_module_id;
    await updateModuleItem(
      COURSE_ID,
      moduleId,
      state.modules['01-week'].items['01-week/02-b.md'].module_item_id,
      { position: 1 },
    );
    assert.deepEqual(canvas.titles(moduleId), ['B', 'A', 'C']);
    const drifted = await planSync(courseDir, state);
    assert.deepEqual(
      drifted.ordering.map(({ folder, winner, reason }) => ({
        folder,
        winner,
        reason,
      })),
      [
        {
          folder: '01-week',
          winner: 'canvas',
          reason: 'only this side reordered',
        },
      ],
    );
  });

  it('records a file moved into another module after its local predecessor', async () => {
    silence();
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/01-p.md': link('P'),
      '01-week/03-r.md': link('R'),
      '02-next/_category_.json': '{ "label": "Next", "position": 2 }\n',
      '02-next/01-moved.md': link('Moved'),
      '02-next/02-s.md': link('S'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);

    fs.renameSync(
      path.join(courseDir, '02-next/01-moved.md'),
      path.join(courseDir, '01-week/02-moved.md'),
    );
    outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    const weekId = state.modules['01-week'].canvas_module_id;
    assert.deepEqual(canvas.titles(weekId), ['P', 'Moved', 'R']);
    assert.deepEqual(state.modules['01-week'].item_order, [
      '01-week/01-p.md',
      '01-week/02-moved.md',
      '01-week/03-r.md',
    ]);
    assert.deepEqual(state.modules['02-next'].item_order, ['02-next/02-s.md']);

    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');
  });

  it('repairs an order an earlier version recorded, before a create lands in it', async () => {
    silence();
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/01-a.md': link('A'),
      '01-week/02-b.md': link('B'),
      '01-week/04-c.md': link('C'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    // What 1.9.0 left when B was created between A and C: B recorded last.
    state.modules['01-week'].item_order = [
      '01-week/01-a.md',
      '01-week/04-c.md',
      '01-week/02-b.md',
    ];

    writeTree(courseDir, { '01-week/03-x.md': link('X') });
    const planned = await planSync(courseDir, state);
    assert.deepEqual(
      planned.actions.map((action) => action.type),
      ['record-base-order', 'create-canvas-item'],
    );
    outcome = await run(planned, { courseDir, state });
    assert.deepEqual(outcome.errors, []);
    assert.deepEqual(state.modules['01-week'].item_order, [
      '01-week/01-a.md',
      '01-week/02-b.md',
      '01-week/03-x.md',
      '01-week/04-c.md',
    ]);

    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');

    // --- Canvas drifts: only Canvas reordered, not both sides ----------------
    const moduleId = state.modules['01-week'].canvas_module_id;
    await updateModuleItem(
      COURSE_ID,
      moduleId,
      state.modules['01-week'].items['01-week/04-c.md'].module_item_id,
      { position: 1 },
    );
    assert.deepEqual(canvas.titles(moduleId), ['C', 'A', 'B', 'X']);
    const drifted = await planSync(courseDir, state);
    assert.deepEqual(
      drifted.ordering.map(({ winner, reason }) => ({ winner, reason })),
      [{ winner: 'canvas', reason: 'only this side reordered' }],
    );
  });

  it('records an item a pull fits between two files between them', async () => {
    silence();
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/10-a.md': link('A'),
      '01-week/20-b.md': link('B'),
      '01-week/30-c.md': link('C'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);

    // --- Canvas gains N between A and B --------------------------------------
    const moduleId = state.modules['01-week'].canvas_module_id;
    await createModuleItem(COURSE_ID, moduleId, {
      title: 'N',
      type: 'ExternalUrl',
      externalUrl: 'https://example.com/n',
      position: 2,
    });
    assert.deepEqual(canvas.titles(moduleId), ['A', 'N', 'B', 'C']);

    // --- The pull takes the free number 11 and renumbers nothing -------------
    const gathered = await gatherCanvas({ courseId: COURSE_ID, base: state });
    const pulled = plan({
      base: state,
      local: gatherLocal({ courseDir, gitDirty: CLEAN }),
      canvas: gathered,
      policy: { write: { canvas: false, local: true }, conflict: 'canvas' },
    });
    assert.deepEqual(
      pulled.actions.map((action) => [action.type, action.itemPath]),
      [['create-local-item', '01-week/11-n.md']],
    );
    outcome = await run(pulled, {
      courseDir,
      state,
      canvasContent: gathered.content,
    });
    assert.deepEqual(outcome.errors, []);
    assert.equal(fs.existsSync(path.join(courseDir, '01-week/11-n.md')), true);
    assert.deepEqual(state.modules['01-week'].item_order, [
      '01-week/10-a.md',
      '01-week/11-n.md',
      '01-week/20-b.md',
      '01-week/30-c.md',
    ]);

    // Recorded last, N left a base order that matched neither side, and the
    // next run had a `record-base-order` to make.
    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a pull must do nothing');
  });
});

/**
 * Where an item added locally goes when the same run takes Canvas's order.
 *
 * The local renumber used to put every item Canvas does not hold at the end
 * of the module, while the Canvas create placed it after its local neighbour,
 * so the two sides disagreed and the next run renumbered the file back. Both
 * now keep it after its local neighbour (`canvasWinsSequence` in
 * `lib/sync/plan.js`).
 */
describe('a local-only item in a module whose Canvas order wins', () => {
  it('keeps a local-only item after its neighbour on both sides when Canvas wins the order', async () => {
    silence();
    // Canvas swaps P and Q; locally N is added between P and Q. Canvas's order
    // wins, and N stays after P, its local neighbour, on both sides: Canvas
    // creates it after P, and the renumber puts its file after P too. The
    // renumber used to put N last instead, so Canvas and the files disagreed
    // and the next run renumbered N back after P.
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/10-a.md': link('A'),
      '01-week/20-p.md': link('P'),
      '01-week/30-q.md': link('Q'),
      '01-week/40-b.md': link('B'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    const moduleId = state.modules['01-week'].canvas_module_id;
    assert.deepEqual(canvas.titles(moduleId), ['A', 'P', 'Q', 'B']);

    // --- Canvas swaps P and Q; N appears locally between P and Q -------------
    await updateModuleItem(
      COURSE_ID,
      moduleId,
      state.modules['01-week'].items['01-week/30-q.md'].module_item_id,
      { position: 2 },
    );
    assert.deepEqual(canvas.titles(moduleId), ['A', 'Q', 'P', 'B']);
    writeTree(courseDir, { '01-week/25-n.md': link('N') });

    const planned = await planSync(courseDir, state);
    assert.deepEqual(
      planned.ordering.map(({ winner, reason }) => ({ winner, reason })),
      [{ winner: 'canvas', reason: 'only this side reordered' }],
    );
    outcome = await run(planned, { courseDir, state });
    assert.deepEqual(outcome.errors, []);

    const expected = [
      '01-week/01-a.md',
      '01-week/02-q.md',
      '01-week/03-p.md',
      '01-week/04-n.md',
      '01-week/05-b.md',
    ];
    assert.deepEqual(canvas.titles(moduleId), ['A', 'Q', 'P', 'N', 'B']);
    assert.deepEqual(
      fs.readdirSync(path.join(courseDir, '01-week')).filter((name) => {
        return name.endsWith('.md');
      }),
      expected.map((itemPath) => path.basename(itemPath)),
    );
    assert.deepEqual(state.modules['01-week'].item_order, expected);

    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');
    assert.deepEqual(again.ordering, []);
  });

  it('keeps a local-only item at the top of its subfolder, and a local-only subfolder after its neighbour', async () => {
    silence();
    // Canvas moves C up to second place. Locally T0 is added at the top of
    // Theory, and a new subfolder Extra, holding E, after Theory. T0 stays
    // right after its header, and Extra goes after Theory and everything in
    // it, header and item together, on both sides.
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/10-a.md': link('A'),
      '01-week/20-theory/_category_.json': '{ "label": "Theory" }\n',
      '01-week/20-theory/01-t1.md': link('T1'),
      '01-week/20-theory/02-t2.md': link('T2'),
      '01-week/30-b.md': link('B'),
      '01-week/40-c.md': link('C'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    const moduleId = state.modules['01-week'].canvas_module_id;
    assert.deepEqual(canvas.titles(moduleId), [
      'A',
      'Theory',
      'T1',
      'T2',
      'B',
      'C',
    ]);

    await updateModuleItem(
      COURSE_ID,
      moduleId,
      state.modules['01-week'].items['01-week/40-c.md'].module_item_id,
      { position: 2 },
    );
    assert.deepEqual(canvas.titles(moduleId), [
      'A',
      'C',
      'Theory',
      'T1',
      'T2',
      'B',
    ]);
    writeTree(courseDir, {
      '01-week/20-theory/00-t0.md': link('T0'),
      '01-week/25-extra/_category_.json': '{ "label": "Extra" }\n',
      '01-week/25-extra/01-e.md': link('E'),
    });

    const planned = await planSync(courseDir, state);
    assert.deepEqual(
      planned.ordering.map(({ winner }) => winner),
      ['canvas'],
    );
    outcome = await run(planned, { courseDir, state });
    assert.deepEqual(outcome.errors, []);

    assert.deepEqual(canvas.titles(moduleId), [
      'A',
      'C',
      'Theory',
      'T0',
      'T1',
      'T2',
      'Extra',
      'E',
      'B',
    ]);
    assert.deepEqual(state.modules['01-week'].item_order, [
      '01-week/01-a.md',
      '01-week/02-c.md',
      '01-week/03-theory',
      '01-week/03-theory/04-t0.md',
      '01-week/03-theory/05-t1.md',
      '01-week/03-theory/06-t2.md',
      '01-week/07-extra',
      '01-week/07-extra/08-e.md',
      '01-week/09-b.md',
    ]);
    for (const itemPath of state.modules['01-week'].item_order) {
      assert.equal(
        fs.existsSync(path.join(courseDir, itemPath)),
        true,
        itemPath,
      );
    }

    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');
    assert.deepEqual(again.ordering, []);
  });
  it('puts an item new on Canvas past the local-only item beside it, and both sides agree', async () => {
    silence();
    // Canvas swaps P and Q and gains M after P; locally N is added after P.
    // Both are after P, so they tie: the item new on Canvas goes past the
    // local-only one, A, Q, P, N, M, B, and N's create lands after P on
    // Canvas, before M, which makes Canvas the same.
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/10-a.md': link('A'),
      '01-week/20-p.md': link('P'),
      '01-week/30-q.md': link('Q'),
      '01-week/40-b.md': link('B'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    const moduleId = state.modules['01-week'].canvas_module_id;

    await updateModuleItem(
      COURSE_ID,
      moduleId,
      state.modules['01-week'].items['01-week/30-q.md'].module_item_id,
      { position: 2 },
    );
    await createModuleItem(COURSE_ID, moduleId, {
      title: 'M',
      type: 'ExternalUrl',
      externalUrl: 'https://example.com/m',
      position: 4,
    });
    assert.deepEqual(canvas.titles(moduleId), ['A', 'Q', 'P', 'M', 'B']);
    writeTree(courseDir, { '01-week/25-n.md': link('N') });

    const gathered = await gatherCanvas({ courseId: COURSE_ID, base: state });
    const planned = plan({
      base: state,
      local: gatherLocal({ courseDir, gitDirty: CLEAN }),
      canvas: gathered,
    });
    assert.deepEqual(
      planned.ordering.map(({ winner }) => winner),
      ['canvas'],
    );
    outcome = await run(planned, {
      courseDir,
      state,
      canvasContent: gathered.content,
    });
    assert.deepEqual(outcome.errors, []);

    assert.deepEqual(canvas.titles(moduleId), ['A', 'Q', 'P', 'N', 'M', 'B']);
    assert.deepEqual(state.modules['01-week'].item_order, [
      '01-week/01-a.md',
      '01-week/02-q.md',
      '01-week/03-p.md',
      '01-week/04-n.md',
      '01-week/05-m.md',
      '01-week/06-b.md',
    ]);

    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');
    assert.deepEqual(again.ordering, []);
  });

  it('moves an item in from another module after the whole subfolder before it, when Canvas reordered that subfolder', async () => {
    silence();
    // Canvas swaps C1 and C2 inside Theory; locally X moves in from Next,
    // right after Theory. Canvas's order wins, and X goes after Theory and
    // everything in it, after C1, on both sides. The move used to follow the
    // local order, which put X after C2 on Canvas, between C2 and C1, while
    // the renumber put its file after C1, and the next run renumbered again.
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/10-a.md': link('A'),
      '01-week/20-theory/_category_.json': '{ "label": "Theory" }\n',
      '01-week/20-theory/01-c1.md': link('C1'),
      '01-week/20-theory/02-c2.md': link('C2'),
      '01-week/40-b.md': link('B'),
      '02-next/_category_.json': '{ "label": "Next", "position": 2 }\n',
      '02-next/01-x.md': link('X'),
      '02-next/02-y.md': link('Y'),
    });
    const state = emptyState();
    const canvas = fakeCanvasModules();

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    const weekId = state.modules['01-week'].canvas_module_id;
    const nextId = state.modules['02-next'].canvas_module_id;
    assert.deepEqual(canvas.titles(weekId), ['A', 'Theory', 'C1', 'C2', 'B']);

    await updateModuleItem(
      COURSE_ID,
      weekId,
      state.modules['01-week'].items['01-week/20-theory/02-c2.md']
        .module_item_id,
      { position: 3 },
    );
    assert.deepEqual(canvas.titles(weekId), ['A', 'Theory', 'C2', 'C1', 'B']);
    fs.renameSync(
      path.join(courseDir, '02-next/01-x.md'),
      path.join(courseDir, '01-week/30-x.md'),
    );

    const planned = await planSync(courseDir, state);
    assert.deepEqual(
      planned.actions.filter((a) => a.type === 'move-canvas-item').length,
      1,
    );
    assert.deepEqual(
      planned.ordering.map(({ folder, winner }) => ({ folder, winner })),
      [{ folder: '01-week', winner: 'canvas' }],
    );
    // `status` previews the same move, slot and all.
    const previewed = plan({
      base: state,
      local: gatherLocal({ courseDir, gitDirty: CLEAN }),
      canvas: await gatherCanvas({ courseId: COURSE_ID, base: state }),
      policy: { write: { canvas: false, local: false } },
    });
    const moveOf = (list) => {
      const {
        side: _side,
        reason: _reason,
        ...move
      } = list.find((a) => a.type === 'move-canvas-item');
      return move;
    };
    assert.deepEqual(moveOf(previewed.withheld), moveOf(planned.actions));
    outcome = await run(planned, { courseDir, state });
    assert.deepEqual(outcome.errors, []);

    const expected = [
      '01-week/01-a.md',
      '01-week/02-theory',
      '01-week/02-theory/03-c2.md',
      '01-week/02-theory/04-c1.md',
      '01-week/05-x.md',
      '01-week/06-b.md',
    ];
    assert.deepEqual(canvas.titles(weekId), [
      'A',
      'Theory',
      'C2',
      'C1',
      'X',
      'B',
    ]);
    assert.deepEqual(canvas.titles(nextId), ['Y']);
    assert.deepEqual(state.modules['01-week'].item_order, expected);
    for (const itemPath of expected) {
      assert.equal(
        fs.existsSync(path.join(courseDir, itemPath)),
        true,
        itemPath,
      );
    }

    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');
    assert.deepEqual(again.ordering, []);
  });

  for (const [what, change] of [
    [
      'a file added',
      (courseDir) => writeTree(courseDir, { '01-week/30-x.md': link('X') }),
    ],
    [
      'a file moved in from another module',
      (courseDir) =>
        fs.renameSync(
          path.join(courseDir, '02-next/01-x.md'),
          path.join(courseDir, '01-week/30-x.md'),
        ),
    ],
  ]) {
    it(`records ${what} by the order of the files under push, so the next run reads Canvas's order alone`, async () => {
      silence();
      // The subfolder shape under push, which leaves the files as they are.
      // Canvas takes X after C1, the sequence's slot, while `item_order`
      // takes it after C2, where its file stays. Recorded after C1 as well,
      // the base split Theory in two and differed from both sides, and the
      // next run read both as reordered.
      const courseDir = tempCourse({
        '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
        '01-week/10-a.md': link('A'),
        '01-week/20-theory/_category_.json': '{ "label": "Theory" }\n',
        '01-week/20-theory/01-c1.md': link('C1'),
        '01-week/20-theory/02-c2.md': link('C2'),
        '01-week/40-b.md': link('B'),
        '02-next/_category_.json': '{ "label": "Next", "position": 2 }\n',
        '02-next/01-x.md': link('X'),
        '02-next/02-y.md': link('Y'),
      });
      if (what === 'a file added') {
        fs.unlinkSync(path.join(courseDir, '02-next/01-x.md'));
      }
      const state = emptyState();
      const canvas = fakeCanvasModules();

      let outcome = await run(await planSync(courseDir, state), {
        courseDir,
        state,
      });
      assert.deepEqual(outcome.errors, []);
      const weekId = state.modules['01-week'].canvas_module_id;

      await updateModuleItem(
        COURSE_ID,
        weekId,
        state.modules['01-week'].items['01-week/20-theory/02-c2.md']
          .module_item_id,
        { position: 3 },
      );
      change(courseDir);

      const pushed = plan({
        base: state,
        local: gatherLocal({ courseDir, gitDirty: CLEAN }),
        canvas: await gatherCanvas({ courseId: COURSE_ID, base: state }),
        policy: { write: { local: false } },
      });
      assert.deepEqual(
        pushed.ordering.map(({ winner }) => winner),
        ['canvas'],
      );
      outcome = await run(pushed, { courseDir, state });
      assert.deepEqual(outcome.errors, []);

      assert.deepEqual(canvas.titles(weekId), [
        'A',
        'Theory',
        'C2',
        'C1',
        'X',
        'B',
      ]);
      assert.deepEqual(state.modules['01-week'].item_order, [
        '01-week/10-a.md',
        '01-week/20-theory',
        '01-week/20-theory/01-c1.md',
        '01-week/20-theory/02-c2.md',
        '01-week/30-x.md',
        '01-week/40-b.md',
      ]);

      const next = await planSync(courseDir, state);
      assert.deepEqual(
        next.ordering.map(({ winner, reason }) => ({ winner, reason })),
        [{ winner: 'canvas', reason: 'only this side reordered' }],
      );
    });
  }

  it('places an object a row already names after the whole subfolder before it, when Canvas reordered that subfolder', async () => {
    silence();
    // The same shape for a placement: P's row names a Canvas page that no
    // module holds yet (a create whose module item failed), and its file sits
    // right after Theory. Canvas swaps C1 and C2, and the placement goes after
    // C1, where the renumber puts the file.
    const courseDir = tempCourse({
      '01-week/_category_.json': '{ "label": "Week", "position": 1 }\n',
      '01-week/10-a.md': link('A'),
      '01-week/20-theory/_category_.json': '{ "label": "Theory" }\n',
      '01-week/20-theory/01-c1.md': link('C1'),
      '01-week/20-theory/02-c2.md': link('C2'),
      '01-week/40-b.md': link('B'),
    });
    const state = emptyState();
    const updatedAt = '2026-12-09T11:00:00.000Z';
    const page = {
      page_id: 501,
      url: 'p',
      title: 'P',
      body: '<p>Placed.</p>',
      updated_at: updatedAt,
    };
    const canvas = fakeCanvasModules({
      routes: [
        ...Object.keys(ICON_FILES).map(() => ({
          method: 'GET',
          path: '/api/v1/files/900',
          body: { id: 900 },
        })),
        { method: 'PUT', path: '/pages/p', body: page },
        { method: 'GET', path: '/pages', body: [page] },
      ],
    });

    let outcome = await run(await planSync(courseDir, state), {
      courseDir,
      state,
    });
    assert.deepEqual(outcome.errors, []);
    const weekId = state.modules['01-week'].canvas_module_id;

    await updateModuleItem(
      COURSE_ID,
      weekId,
      state.modules['01-week'].items['01-week/20-theory/02-c2.md']
        .module_item_id,
      { position: 3 },
    );
    assert.deepEqual(canvas.titles(weekId), ['A', 'Theory', 'C2', 'C1', 'B']);
    writeTree(courseDir, {
      '01-week/30-p.md': '---\ntitle: P\n---\n\nPlaced.\n',
    });
    state.icons = recordedIcons();
    const week = state.modules['01-week'];
    week.items['01-week/30-p.md'] = {
      canvas_type: 'page',
      canvas_id: 501,
      page_url: 'p',
      title: 'P',
    };
    week.item_order.splice(4, 0, '01-week/30-p.md');

    const planned = await planSync(courseDir, state);
    assert.deepEqual(
      planned.actions
        .filter((a) => a.type === 'create-canvas-item')
        .map((a) => [a.itemPath, a.placing]),
      [['01-week/30-p.md', true]],
    );
    assert.deepEqual(
      planned.ordering.map(({ winner }) => winner),
      ['canvas'],
    );
    outcome = await run(planned, { courseDir, state });
    assert.deepEqual(outcome.errors, []);

    const expected = [
      '01-week/01-a.md',
      '01-week/02-theory',
      '01-week/02-theory/03-c2.md',
      '01-week/02-theory/04-c1.md',
      '01-week/05-p.md',
      '01-week/06-b.md',
    ];
    assert.deepEqual(canvas.titles(weekId), [
      'A',
      'Theory',
      'C2',
      'C1',
      'P',
      'B',
    ]);
    assert.deepEqual(state.modules['01-week'].item_order, expected);
    for (const itemPath of expected) {
      assert.equal(
        fs.existsSync(path.join(courseDir, itemPath)),
        true,
        itemPath,
      );
    }

    const again = await planSync(courseDir, state);
    assert.deepEqual(again.actions, [], 'a sync after a sync must do nothing');
    assert.deepEqual(again.ordering, []);
  });
});
