const { mock } = require('node:test');

const { fakeList, fakeResponse } = require('./canvas-mock');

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
 *   `position`, a page at a time (`fakeList`).
 * - **A deleted module takes its items with it.**
 * - **An update finds the item by its id**, whichever existing module the
 *   path names: a live Canvas answered 200 to a PUT addressed to a module the
 *   item was not in, and applied the change where the item was (2026-12-11).
 *   A path that names a module that does not exist answers 404 here, which
 *   was not tried on a live Canvas.
 *
 * The publish state follows what was measured on 13 and 25 December 2026:
 *
 * - **A list carries `published` and `unpublishable` on every item**, whatever
 *   its type, and `published` on every module.
 * - **A module is made unpublished**, whatever the create asks for. So is an
 *   item, except a file's: Canvas publishes a file on upload.
 * - **A `PUT` of a module's `published` takes every item along**, unless
 *   `module[skip_content_tags]` is in the same request. Outside `module` that
 *   parameter does nothing.
 * - **Canvas does not unpublish what has submissions, nor the front page.**
 *   The list says `unpublishable: false` for the item of the front page
 *   (measured on 25 December 2026), which an object with `front_page: true`
 *   is here, and for an item whose fixture says `unpublishable: false`. A
 *   request to unpublish one is refused and it stays as it was. With which
 *   status was measured for neither, so `refuseUnpublishWith` sets it: 403
 *   unless a test says otherwise, and 200 for an answer that looks like
 *   success and changed nothing.
 *
 * A module or an item a fixture gives without `published` is handed back
 * without one, as the fixtures from before the publish state are: the engine
 * takes no decision about a state it was not told.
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
 * @param {object} [options.objects] - The objects behind the items, for a fake
 *   that keeps them: `get(item)` is the object of one item, or null. An item
 *   with an object has no state of its own, so its `published` is read from the
 *   object and written to it; `now()` is what its `updated_at` then becomes.
 */
function fakeCanvasModules({
  modules = [],
  routes = [],
  answerOther = null,
  objects = { get: () => null, now: () => null },
} = {}) {
  const calls = [];
  const remaining = routes.map((route) => ({ ...route }));
  const store = new Map();
  let nextModuleId = 1000;
  let nextItemId = 5000;
  let listsUnpublishable = true;
  let refusalStatus = 403;
  let failing = null;

  for (const mod of modules) {
    store.set(String(mod.id), {
      module: {
        id: mod.id,
        name: mod.name,
        position: mod.position ?? 1,
        ...(mod.published === undefined ? {} : { published: mod.published }),
      },
      items: (mod.items || []).map((item) => ({ ...item, module_id: mod.id })),
    });
  }

  /** An item as Canvas answers it: its state is that of the object behind it. */
  /**
   * Whether Canvas refuses to unpublish an item: for its submissions, or
   * because it is the front page.
   */
  const isHeld = (item) => {
    const object = objects.get(item);
    return (
      object?.front_page === true ||
      (object?.unpublishable ?? item.unpublishable) === false
    );
  };
  const present = (item) => {
    const object = objects.get(item);
    const state = object ? object.published : item.published;
    if (state === undefined) return { ...item };
    return {
      ...item,
      published: state,
      ...(listsUnpublishable ? { unpublishable: !isHeld(item) } : {}),
    };
  };
  const setPublished = (item, published) => {
    const wanted = published === true || published === 'true';
    if (!wanted && isHeld(item)) {
      if (refusalStatus === 200) return;
      const err = new Error("Can't unpublish if there are student submissions");
      err.status = refusalStatus;
      throw err;
    }
    const object = objects.get(item);
    (object || item).published = wanted;
    if (object && object.updated_at) object.updated_at = objects.now();
  };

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
          published: false,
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
    if (items === undefined && method === 'PUT') {
      const entry = moduleOf(moduleId);
      const { published, skip_content_tags, ...fields } = body.module || {};
      Object.assign(entry.module, fields);
      if (published !== undefined) {
        entry.module.published = published === true || published === 'true';
        if (skip_content_tags !== true && skip_content_tags !== 'true') {
          for (const item of entry.items) {
            if (isHeld(item)) continue;
            setPublished(item, published);
          }
        }
      }
      return { ...entry.module };
    }
    if (items !== 'items') return null;

    const entry = moduleOf(moduleId);
    if (itemId === undefined) {
      if (method === 'GET') return sorted(entry).map(present);
      if (method === 'POST') {
        const fields = { ...(body.module_item || {}) };
        const position = fields.position;
        delete fields.position;
        // Asked for or not: the API takes no `published` on a create.
        fields.published = fields.type === 'File';
        return present(
          insert(entry, { id: nextItemId++, ...fields }, position),
        );
      }
      return null;
    }

    if (method === 'GET') {
      const item = entry.items.find((i) => String(i.id) === String(itemId));
      if (!item) throw notFound();
      return present(item);
    }
    if (method === 'DELETE') return { ...remove(entry, itemId) };
    if (method === 'PUT') {
      const fields = { ...(body.module_item || {}) };
      const position = fields.position;
      const home = holderOf(itemId);
      const target =
        fields.module_id != null ? moduleOf(fields.module_id) : home;
      const { published } = fields;
      delete fields.position;
      delete fields.module_id;
      delete fields.published;
      const held = home.items.find((i) => String(i.id) === String(itemId));
      if (published !== undefined) setPublished(held, published);
      const item = Object.assign(remove(home, itemId), fields);
      if (position == null && target === home) {
        // An update that moves nothing keeps the item where it was.
        home.items.push(item);
        return present(item);
      }
      return present(insert(target, item, position));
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

    if (failing?.method === method && failing.pattern.test(url)) {
      failing = null;
      return fakeResponse({ message: 'went wrong' }, { status: 401 });
    }
    try {
      const handled = answer(method, new URL(url).pathname, body || {});
      if (Array.isArray(handled)) return fakeList(handled, url);
      if (handled !== null) return fakeResponse(handled);
    } catch (err) {
      if (err.status === undefined) throw err;
      return fakeResponse({ message: err.message }, { status: err.status });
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
      return sorted(moduleOf(moduleId)).map(present);
    },
    /** Take the items on one object out, as Canvas does when it is deleted. */
    dropItemsOn(isOn) {
      for (const entry of store.values()) {
        for (const item of entry.items.filter(isOn)) remove(entry, item.id);
      }
    },
    /** One module as a list returns it, without its items. */
    module(moduleId) {
      return { ...moduleOf(moduleId).module };
    },
    /** Give one item another title in its module, as "Edit" there does. */
    retitleItem(itemId, title) {
      const { items } = holderOf(itemId);
      items.find((item) => String(item.id) === String(itemId)).title = title;
    },
    /** Publish or unpublish one item in Canvas, as its button there does. */
    publishItem(itemId, published = true) {
      const { items } = holderOf(itemId);
      setPublished(
        items.find((item) => String(item.id) === String(itemId)),
        published,
      );
    },
    /** Have the list say nothing of which items cannot be unpublished. */
    hideUnpublishable() {
      listsUnpublishable = false;
    },
    /**
     * The status Canvas refuses to unpublish with; 200 for an answer that
     * looks like success and left the item published.
     */
    refuseUnpublishWith(status) {
      refusalStatus = status;
    },
    /** Have the next request of a kind fail, once. */
    failNext(method, pattern) {
      failing = { method, pattern };
    },
    /** Delete an item in Canvas, which leaves a gap. */
    dropItem(itemId) {
      remove(holderOf(itemId), itemId);
    },
    /** Delete every module, as in a course nothing was put in yet. */
    dropModules() {
      store.clear();
    },
    /** Delete one module with its items. */
    dropModule(moduleId) {
      store.delete(String(moduleId));
    },
    /** Drag an item to another position in its module. */
    moveItem(itemId, position) {
      const home = holderOf(itemId);
      insert(home, remove(home, itemId), position);
    },
    /** Publish or unpublish one module and nothing in it. */
    publishModule(moduleId, published = true) {
      moduleOf(moduleId).module.published = published;
    },
    /** Point an item at another object, as Canvas does when a file is replaced. */
    repointItem(itemId, contentId) {
      const { items } = holderOf(itemId);
      items.find((item) => String(item.id) === String(itemId)).content_id =
        contentId;
    },
    /** Point every item on one file at the file that replaced it. */
    repointFile(fileId, contentId) {
      for (const { items } of store.values()) {
        for (const item of items) {
          if (item.type === 'File' && item.content_id === fileId) {
            item.content_id = contentId;
          }
        }
      }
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
