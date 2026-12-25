const { mock } = require('node:test');

const { fakeResponse } = require('./canvas-mock');

/**
 * A stateful stand-in for Canvas modules and their items, for the tests where
 * the order a run leaves behind is the thing being proved.
 *
 * `mockCanvas` answers each request from a fixed route table and keeps no
 * state, so a create sent to the wrong position passes as long as the route
 * matches. This fake keeps the module items and moves them the way a live
 * Canvas was observed to (2026-12-09):
 *
 * - **A create or a move at position `p`** puts the item at `p`. When an item
 *   already holds `p`, it and every item after it move up by one; when `p` is
 *   an empty slot, a gap, nothing moves. Without a position it goes after the
 *   last item.
 * - **A delete leaves a gap.** Canvas soft-deletes a module item and never
 *   renumbers the rest, so items at 1, 2, 3 read 1, 3 once the second is gone.
 * - **A list returns the items in position order**, each carrying its
 *   `position`.
 * - **A deleted module takes its items with it.**
 * - **An update finds the item by its id**, whichever existing module the
 *   path names: a live Canvas answered 200 to a PUT addressed to a module the
 *   item was not in, and applied the change where the item was (2026-12-11).
 *   A path that names a module that does not exist answers 404 here, which
 *   was not tried on a live Canvas.
 *
 * Every other request goes to `routes`, matched and spliced out the way
 * `mockCanvas` does it, and an unrouted one gets a 400.
 *
 * @param {object} options
 * @param {Array<{id: number, name: string, position?: number, items?: object[]}>} [options.modules]
 *   Each item needs an `id` and a `position`; anything else on it is handed
 *   back as Canvas would.
 * @param {Array<object>} [options.routes] - `mockCanvas` routes for the rest.
 * @param {Function} [options.answerOther] - Asked before `routes` with
 *   `(method, url, body)`, for a fake of the rest of the course that keeps state
 *   as well (`canvas-course-fake.js`). It returns a response, or null.
 */
function fakeCanvasModules({
  modules = [],
  routes = [],
  answerOther = null,
} = {}) {
  const calls = [];
  const remaining = routes.map((route) => ({ ...route }));
  const store = new Map();
  let nextModuleId = 1000;
  let nextItemId = 5000;

  for (const mod of modules) {
    store.set(String(mod.id), {
      module: { id: mod.id, name: mod.name, position: mod.position ?? 1 },
      items: (mod.items || []).map((item) => ({ ...item, module_id: mod.id })),
    });
  }

  const moduleOf = (moduleId) => {
    const entry = store.get(String(moduleId));
    if (!entry) throw notFound();
    return entry;
  };
  const sorted = (entry) =>
    [...entry.items].sort((a, b) => a.position - b.position);
  const insert = (entry, item, position) => {
    const last = Math.max(0, ...entry.items.map((other) => other.position));
    const at = position == null ? last + 1 : Number(position);
    if (entry.items.some((other) => other.position === at)) {
      for (const other of entry.items) {
        if (other.position >= at) other.position += 1;
      }
    }
    item.position = at;
    item.module_id = entry.module.id;
    entry.items.push(item);
    return item;
  };
  const remove = (entry, itemId) => {
    const index = entry.items.findIndex(
      (item) => String(item.id) === String(itemId),
    );
    if (index === -1) throw notFound();
    return entry.items.splice(index, 1)[0];
  };

  /** The module that holds an item, whatever module a request named. */
  const holderOf = (itemId) => {
    for (const entry of store.values()) {
      if (entry.items.some((item) => String(item.id) === String(itemId))) {
        return entry;
      }
    }
    throw notFound();
  };

  function notFound() {
    const err = new Error('not found');
    err.status = 404;
    return err;
  }

  function answer(method, pathname, body) {
    const parts = pathname.split('/').filter(Boolean);
    // api, v1, courses, :course, modules, [:module, [items, [:item]]]
    if (parts[4] !== 'modules') return null;
    const [, , , , , moduleId, items, itemId] = parts;

    if (moduleId === undefined) {
      if (method === 'GET') {
        return [...store.values()].map((entry) => ({ ...entry.module }));
      }
      if (method === 'POST') {
        const mod = body.module || {};
        const id = nextModuleId++;
        const created = {
          id,
          name: mod.name,
          position: mod.position ?? store.size + 1,
        };
        store.set(String(id), { module: created, items: [] });
        return { ...created };
      }
      return null;
    }
    if (items === undefined && method === 'DELETE') {
      // A module goes with its items, as it does on Canvas.
      const entry = moduleOf(moduleId);
      store.delete(String(moduleId));
      return { ...entry.module };
    }
    if (items !== 'items') return null;

    const entry = moduleOf(moduleId);
    if (itemId === undefined) {
      if (method === 'GET') return sorted(entry).map((item) => ({ ...item }));
      if (method === 'POST') {
        const fields = { ...(body.module_item || {}) };
        const position = fields.position;
        delete fields.position;
        return { ...insert(entry, { id: nextItemId++, ...fields }, position) };
      }
      return null;
    }

    if (method === 'GET') {
      const item = entry.items.find((i) => String(i.id) === String(itemId));
      if (!item) throw notFound();
      return { ...item };
    }
    if (method === 'DELETE') return { ...remove(entry, itemId) };
    if (method === 'PUT') {
      const fields = { ...(body.module_item || {}) };
      const position = fields.position;
      const home = holderOf(itemId);
      const target =
        fields.module_id != null ? moduleOf(fields.module_id) : home;
      delete fields.position;
      delete fields.module_id;
      const item = Object.assign(remove(home, itemId), fields);
      if (position == null && target === home) {
        // An update that moves nothing keeps the item where it was.
        home.items.push(item);
        return { ...item };
      }
      return { ...insert(target, item, position) };
    }
    return null;
  }

  mock.method(global, 'fetch', async (url, opts = {}) => {
    const method = opts.method || 'GET';
    let body = null;
    if (opts.body) {
      try {
        body = JSON.parse(opts.body);
      } catch {
        body = opts.body;
      }
    }
    calls.push({ url, method, body });

    try {
      const handled = answer(method, new URL(url).pathname, body || {});
      if (handled !== null) return fakeResponse(handled);
    } catch (err) {
      if (err.status !== 404) throw err;
      return fakeResponse({ message: 'not found' }, { status: 404 });
    }

    const other = answerOther && (await answerOther(method, url, body || {}));
    if (other) return other;

    const index = remaining.findIndex(
      (route) => route.method === method && url.includes(route.path),
    );
    if (index === -1) {
      return fakeResponse(
        { message: `unrouted ${method} ${url}` },
        { status: 400 },
      );
    }
    const [route] = remaining.splice(index, 1);
    return fakeResponse(route.body, {
      status: route.status || 200,
      headers: route.headers,
    });
  });

  return {
    calls,
    /** The items of one module, in the order a list returns them. */
    items(moduleId) {
      return sorted(moduleOf(moduleId)).map((item) => ({ ...item }));
    },
    /** Point an item at another object, as Canvas does when a file is replaced. */
    repointItem(itemId, contentId) {
      const { items } = holderOf(itemId);
      items.find((item) => String(item.id) === String(itemId)).content_id =
        contentId;
    },
    /** The titles of one module's items, in position order. */
    titles(moduleId) {
      return sorted(moduleOf(moduleId)).map((item) => item.title);
    },
    /** The positions of one module's items, ascending. */
    positions(moduleId) {
      return sorted(moduleOf(moduleId)).map((item) => item.position);
    },
    /** The id the next created module gets, to name it in an action. */
    get nextModuleId() {
      return nextModuleId;
    },
  };
}

module.exports = { fakeCanvasModules };
