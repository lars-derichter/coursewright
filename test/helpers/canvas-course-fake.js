const { createHash } = require('node:crypto');

const { fakeList, fakeResponse } = require('./canvas-mock');
const { fakeCanvasModules } = require('./canvas-modules-fake');

/**
 * A stateful Canvas course: `fakeCanvasModules` for the modules and their
 * items, with pages, assignments and files behind them. For the tests that run
 * a command twice, or a command after an edit made in Canvas, where a table of
 * routes would have to be written out for every run.
 *
 * What it does on its own is what the review recorded on a live Canvas:
 *
 * - A write to a page or an assignment stores what it is sent and moves
 *   `updated_at`; the page list carries no body.
 * - A list comes a page at a time (`fakeList`).
 * - A file is one per folder and name, and an upload names its folder by path
 *   or by id. The same bytes uploaded again keep its id, move `modified_at`
 *   and `updated_at`, and unlock it, whatever locked it. Other bytes give it a
 *   new id, the old id answers with the replacement from then on, and the
 *   module items on it name the new one.
 * - A file moves to another folder, or takes another name, under its own id and
 *   with its lock. To a name the folder holds it does so only when the request
 *   says how (409 otherwise), and `rename` gives it a name that is free. Such a
 *   name is its `display_name` alone: `filename` stays what it was uploaded as.
 *   A move leaves `modified_at` and moves `updated_at`. A folder is found by
 *   its path once something was put in it or it was made. All measured on the
 *   sandbox on 25 December 2026.
 * - The list of the course's files gives each with its folder, its name and
 *   `locked` (recorded on the sandbox on 11 December 2026, `a2-cleanup`).
 *   So does the list of one folder (25 December 2026, `a2-p10-folders`). A
 *   folder says how many files are in it, by its path (27 December,
 *   `p8-g1c-push`) and by its id (25 December).
 * - A body comes back with the host of Canvas in front of the address of a
 *   link, an image and a frame that starts from the root, in the answer to the
 *   write itself, and of nothing else: the address of a player stays as it was
 *   sent (recorded on 26 December 2026, `p6b-g2-push`, for a link and an image,
 *   and on 27 December, `p8-g2-readback-api`, for the rest).
 * - Canvas drops `ping`, the `srcset` of an `<img>`, and that of a `<source>`
 *   whose address is relative; a full one it keeps (27 December 2026,
 *   `p8-g2-readback-api` and `p8-g2-probe-api`).
 * - A body that is read names a file by the id it has by now, whatever id was
 *   written, and with the `verifier` of that file behind it (recorded on the
 *   sandbox on 1 October 2026, `b2-08c-readback`: a page written with an image
 *   under 14261544 came back with 14261546, which had replaced it). A link is
 *   served like an image (27 December 2026, `p8-g1a-readback-api`), and the
 *   address in the `srcset` of a `<source>` gets a `verifier` too
 *   (`p8-g2-probe-api`); that its id follows as well is not recorded.
 * - A page and an assignment are created unpublished unless the request says
 *   `published: true`, and a file is published by its first upload. Other
 *   bytes uploaded under its name keep the lock it had. An item and the
 *   object behind it have one publish state, which either can change; a file
 *   shows it as `locked`, and a `PUT` of the file with `locked` sets it. So one
 *   `PUT` that publishes a file item publishes every item on that file, in
 *   other modules too, and opens the file (27 December 2026,
 *   `p8-g5e-readback-api`).
 * - The course itself comes with its name, its code, its term and the number of
 *   its students (recorded on 25 December 2026, `p6-21-reset-y`), and the
 *   `DELETE` of a page or an assignment answers with what is gone (recorded on
 *   11 December 2026, `a2-cleanup`) and takes its items out of every module.
 * - The address of a page is handed out once. A second page of one title gets
 *   `…-2`, and so does one made after the first was deleted (recorded on the
 *   sandbox on 11 December 2026, `a3-8c-readback` and `a3-P9-readback`, and
 *   two minutes after the delete on 27 December, `p8-g6a-sync-tty`).
 * - A title keeps its Unicode form, on the page and on its module item, and the
 *   address is made of its letters without their accents, so two titles that
 *   differ in that form alone get `cafe` and `cafe-2` (27 December 2026,
 *   `p8-g6g-readback-api` and `p8-g6g-items-api`).
 * - A folder made with a space at the end of its name has none, and `Shared` is
 *   another folder than `shared` (27 December 2026, `p8-g1e-folders-api`). That
 *   an upload which names its folder by path is trimmed as well is not recorded.
 *
 * @param {object} options
 * @param {object} [options.course] - Fields of the course, over the usual ones.
 * @param {Array<object>} [options.modules] - As `fakeCanvasModules` takes them.
 * @param {Array<object>} [options.pages] - `{page_id, url, title, body, updated_at}`.
 * @param {Array<object>} [options.assignments] - As the list returns them.
 * @param {Array<object>} [options.discussions] - As the list returns them.
 * @param {Array<object>} [options.quizzes] - `{id, title, published}`. A tool's
 *   launch URL always resolves here.
 * @param {Array<object>} [options.files] - `{id, folder, name, bytes}`.
 */
function fakeCanvasCourse({
  course = {},
  modules = [],
  pages = [],
  assignments = [],
  discussions = [],
  quizzes = [],
  files = [],
} = {}) {
  let clock = Date.parse('2026-09-01T10:00:00.000Z');
  let nextId = 7000;
  /** A body without the attributes Canvas drops. */
  const sanitised = (html) =>
    html
      .replace(/(<a\b[^>]*?)\sping="[^"]*"/g, '$1')
      .replace(/(<img\b[^>]*?)\ssrcset="[^"]*"/g, '$1')
      .replace(/(<source\b[^>]*?)\ssrcset="(?!https?:)[^"]*"/g, '$1');
  /** The fields of a write, with the body as Canvas keeps it. */
  const stored = (fields) =>
    Object.fromEntries(
      Object.entries(fields).map(([name, value]) => [
        name,
        /^(?:body|description|message)$/.test(name) && value
          ? sanitised(value).replace(
              /(<(?:a|img|iframe)\b[^>]*?\s(?:href|src)=")(?=\/(?!\/))/g,
              '$1https://canvas.example.com',
            )
          : value,
      ]),
    );
  const now = () => new Date((clock += 60000)).toISOString();
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

  const pageStore = new Map(pages.map((page) => [page.url, { ...page }]));
  const pageUrls = new Set(pageStore.keys());
  /** The address a new page of this title gets, which no page had before. */
  const freeUrl = (title) => {
    const slug = String(title)
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/\W+/g, '-');
    let url = slug;
    for (let n = 2; pageUrls.has(url); n += 1) url = `${slug}-${n}`;
    pageUrls.add(url);
    return url;
  };
  const assignmentStore = new Map(
    assignments.map((row) => [String(row.id), { ...row }]),
  );
  /** A page answers to its url and to its id. */
  const pageOf = (key) =>
    pageStore.get(key) ??
    [...pageStore.values()].find((page) => String(page.page_id) === key);
  const discussionStore = new Map(
    discussions.map((row) => [String(row.id), { ...row }]),
  );
  const fileStore = new Map();
  const replacedBy = new Map();
  const folderIds = [];
  const folderNamed = (folder) =>
    folder.replace(/^\/+/, '').replace(/ +(?=\/|$)/g, '');
  const folderId = (folder) => {
    const name = folderNamed(folder);
    if (!folderIds.includes(name)) folderIds.push(name);
    return 300 + folderIds.indexOf(name);
  };
  const uploads = [];
  let failingPage = null;
  let beforeUpload = () => {};
  let droppedAssignment = null;
  let givesFiles = true;
  const failingLists = new Map();
  const failingFiles = new Map();

  const addFile = ({ id = nextId++, folder, name, bytes, published }) => {
    folderId(folder);
    const file = {
      id,
      folder: folderNamed(folder),
      name,
      // What it was uploaded as, which no later name changes, spelt as in an
      // address (`caf%C3%A9.png`, `my+plan.pdf`, `c%2B%2B+a%2Bb.docx`,
      // `100%25.docx`, `plan%281%29.png` and `a%26b.pdf` in the recordings of
      // the uploads `p7b-g9b-push`, `p6b-g2-push`, `p8-g1e-upload-plus`,
      // `p8-g1e-upload-percent` and `p8-g2-push`).
      filename: encodeURIComponent(name)
        .replace(/%20/g, '+')
        .replace(/\(/g, '%28')
        .replace(/\)/g, '%29'),
      bytes: Buffer.from(bytes),
      modified_at: now(),
      published,
    };
    file.updated_at = file.modified_at;
    fileStore.set(String(id), file);
    return file;
  };
  for (const file of files) addFile(file);

  const fileOf = (id) => {
    let key = String(id);
    while (replacedBy.has(key)) key = replacedBy.get(key);
    return fileStore.get(key);
  };
  /** The module items on an object go with it (`dropFile` below says when). */
  const dropItemsOf = (type, id) =>
    fake.dropItemsOn(
      (item) =>
        item.type === type &&
        String(type === 'Page' ? item.page_url : item.content_id) ===
          String(id),
    );
  /** An object as Canvas serves it, its body with the files as they are now. */
  const served = (object) =>
    Object.fromEntries(
      Object.entries(object).map(([name, value]) => [
        name,
        /^(?:body|description|message)$/.test(name) && value
          ? value.replace(
              /(\s(?:href|src|srcset)="[^"]*\/courses\/4242\/files\/)(\d+)(\/\w+)?(?=")/g,
              (address, before, id, form = '') => {
                const file = fileOf(id);
                return file
                  ? `${before}${file.id}${form}?verifier=v${file.id}`
                  : address;
              },
            )
          : value,
      ]),
    );
  const folderJson = (name) => ({
    id: folderId(name),
    name: name.split('/').pop(),
    full_name: `course files/${name}`,
    files_count: [...fileStore.values()].filter(({ folder }) => folder === name)
      .length,
  });
  const fileJson = (file) => ({
    id: file.id,
    folder_id: folderId(file.folder),
    display_name: file.name,
    filename: file.filename,
    size: file.bytes.length,
    modified_at: file.modified_at,
    updated_at: file.updated_at,
    locked: file.published === false,
    hidden: false,
    url: `https://canvas.example.com/download/${file.id}`,
  });
  const store = ({ folder, name }, bytes) => {
    const held = [...fileStore.values()].find(
      (file) => file.folder === folder && file.name === name,
    );
    if (held && digest(held.bytes) === digest(bytes)) {
      // The same bytes again: the id stays, both dates move and the file
      // comes back unlocked (measured on 25 December 2026).
      held.modified_at = now();
      held.updated_at = held.modified_at;
      held.published = true;
      return held;
    }
    // A first upload is unlocked, and a replacement takes over the lock of
    // the file it replaces (measured on 25 December 2026).
    const file = addFile({
      folder,
      name,
      bytes,
      published: held ? held.published : true,
    });
    if (held) {
      fileStore.delete(String(held.id));
      replacedBy.set(String(held.id), String(file.id));
      fake.repointFile(held.id, file.id);
    }
    return file;
  };

  const gone = () =>
    fakeResponse(
      { message: 'The specified resource does not exist.' },
      {
        status: 404,
      },
    );

  async function answerOther(method, url, body) {
    const { pathname, searchParams } = new URL(url);
    const parts = pathname.split('/').filter(Boolean);

    if (parts[0] === 'upload' && method === 'POST') {
      const grant = {
        folder: folderNamed(searchParams.get('folder')),
        name: searchParams.get('name'),
      };
      const bytes = Buffer.from(await body.get('file').arrayBuffer());
      beforeUpload();
      const file = store(grant, bytes);
      uploads.push({ ...grant, id: file.id, open: file.published !== false });
      return fakeResponse(fileJson(file));
    }
    if (parts[0] === 'download') {
      const file = fileOf(parts[1]);
      if (!givesFiles) {
        return fakeResponse({ message: 'not allowed' }, { status: 403 });
      }
      return file ? fakeResponse(file.bytes) : gone();
    }
    // api, v1, files, :id
    // A folder by its id, and the files in it, each as the list of the course
    // gives it.
    if (parts[2] === 'folders' && parts.length === 4 && method === 'GET') {
      const folder = folderIds[parts[3] - 300];
      return folder == null ? gone() : fakeResponse(folderJson(folder));
    }
    if (parts[2] === 'folders' && parts[4] === 'files' && method === 'GET') {
      if (failingLists.has('folder')) {
        return fakeResponse({ message: 'not allowed' }, { status: 403 });
      }
      const folder = folderIds[parts[3] - 300];
      return fakeList(
        [...fileStore.values()]
          .filter((file) => file.folder === folder)
          .map(fileJson),
        url,
      );
    }
    if (parts[2] === 'files') {
      const file = fileOf(parts[3]);
      if (!file) return gone();
      const failing = `${method} ${file.id}`;
      if (failingFiles.get(failing) === 0) {
        return fakeResponse({ message: 'not allowed' }, { status: 403 });
      }
      if (failingFiles.has(failing)) {
        failingFiles.set(failing, failingFiles.get(failing) - 1);
      }
      if (method === 'DELETE') {
        fileStore.delete(String(file.id));
        dropItemsOf('File', file.id);
      }
      if (method === 'PUT') {
        const folder =
          body.parent_folder_id != null
            ? folderIds[body.parent_folder_id - 300]
            : file.folder;
        if (folder === undefined) return gone();
        let name = body.name ?? file.name;
        const taken = () =>
          [...fileStore.values()].some(
            (other) =>
              other !== file && other.folder === folder && other.name === name,
          );
        if (taken() && body.on_duplicate !== 'rename') {
          return fakeResponse(
            {
              message:
                "file already exists; use on_duplicate='overwrite' or 'rename'",
            },
            { status: 409 },
          );
        }
        for (let n = 1; taken(); n += 1) {
          name = (body.name ?? file.name).replace(/(\.[^.]*)?$/, `-${n}$1`);
        }
        // The name shown changes and `filename` does not; `updated_at` moves
        // and `modified_at` stays (measured on 25 December 2026).
        Object.assign(file, { folder, name, updated_at: now() });
        if (typeof body.locked === 'boolean') file.published = !body.locked;
      }
      return fakeResponse(fileJson(file));
    }

    // api, v1, courses, :course, <kind>, [:id]
    const [, , , courseId, kind, id] = parts;
    if (kind === undefined && method === 'GET') {
      return fakeResponse({
        id: Number(courseId),
        name: 'API-tester',
        course_code: 'API-tester',
        workflow_state: 'unpublished',
        term: { id: 2, name: 'BASE-TERM' },
        total_students: 0,
        ...course,
      });
    }
    if (id === undefined && method === 'GET' && failingLists.has(kind)) {
      const left = failingLists.get(kind);
      if (left === 0) {
        return fakeResponse({ message: 'not allowed' }, { status: 403 });
      }
      failingLists.set(kind, left - 1);
    }
    if (kind === 'folders' && method === 'GET' && id === 'by_path') {
      const wanted = parts.slice(6).map(decodeURIComponent);
      const chain = wanted.map((_, i) => wanted.slice(0, i + 1).join('/'));
      const held = (name) =>
        folderIds.some((at) => at === name || at.startsWith(`${name}/`));
      if (!chain.every(held)) return gone();
      return fakeResponse([
        { id: 299, full_name: 'course files', files_count: 0 },
        ...chain.map((name) => folderJson(name)),
      ]);
    }
    if (kind === 'folders' && method === 'POST') {
      const parent = (body.parent_folder_path ?? 'unfiled').replace(
        /^\/+|\/+$/g,
        '',
      );
      const name = folderNamed([parent, body.name].filter(Boolean).join('/'));
      return fakeResponse(folderJson(name));
    }
    if (kind === 'files' && method === 'GET' && id === undefined) {
      return fakeList([...fileStore.values()].map(fileJson), url);
    }
    if (kind === 'files' && method === 'POST') {
      const query = new URLSearchParams({
        folder:
          body.parent_folder_id != null
            ? folderIds[body.parent_folder_id - 300]
            : (body.parent_folder_path || '').replace(/^\/+/, ''),
        name: body.name,
      });
      return fakeResponse({
        upload_url: `https://canvas.example.com/upload?${query}`,
        upload_params: {},
      });
    }
    if (kind === 'pages') {
      if (id === undefined && method === 'GET') {
        return fakeList(
          [...pageStore.values()].map(({ body: _body, ...rest }) => rest),
          url,
        );
      }
      if (id === undefined && method === 'POST') {
        const page = {
          page_id: nextId++,
          url: freeUrl(body.wiki_page.title),
          published: false,
          ...stored(body.wiki_page),
          updated_at: now(),
        };
        pageStore.set(page.url, page);
        return fakeResponse(served(page));
      }
      if (method === 'GET' && id === failingPage) {
        return fakeResponse({ message: 'not allowed' }, { status: 403 });
      }
      const page = pageOf(id);
      if (!page) return gone();
      if (method === 'PUT') {
        Object.assign(page, stored(body.wiki_page), { updated_at: now() });
      }
      if (method === 'DELETE') {
        pageStore.delete(page.url);
        dropItemsOf('Page', page.url);
      }
      return fakeResponse(served(page));
    }
    if (kind === 'assignments') {
      if (id === undefined && method === 'GET') {
        const list = fakeList([...assignmentStore.values()].map(served), url);
        assignmentStore.delete(droppedAssignment);
        return list;
      }
      if (id === undefined && method === 'POST') {
        const created = {
          id: nextId++,
          published: false,
          ...stored(body.assignment),
          updated_at: now(),
        };
        assignmentStore.set(String(created.id), created);
        return fakeResponse(served(created));
      }
      const row = assignmentStore.get(id);
      if (!row) return gone();
      if (method === 'PUT') {
        Object.assign(row, stored(body.assignment), { updated_at: now() });
      }
      if (method === 'DELETE') {
        assignmentStore.delete(id);
        dropItemsOf('Assignment', id);
      }
      return fakeResponse(served(row));
    }
    if (kind === 'quizzes' && method === 'GET') return fakeList(quizzes, url);
    if (kind === 'external_tools' && method === 'GET') {
      return id === 'sessionless_launch'
        ? fakeResponse({ url: searchParams.get('url') })
        : fakeList([], url);
    }
    if (kind === 'discussion_topics') {
      if (id === undefined && method === 'GET') {
        return fakeList([...discussionStore.values()].map(served), url);
      }
      if (id === undefined && method === 'POST') {
        const created = {
          id: nextId++,
          published: false,
          ...stored(body),
          updated_at: now(),
        };
        discussionStore.set(String(created.id), created);
        return fakeResponse(served(created));
      }
      const row = discussionStore.get(id);
      if (!row) return gone();
      if (method === 'PUT')
        Object.assign(row, stored(body), { updated_at: now() });
      if (method === 'DELETE') {
        discussionStore.delete(id);
        dropItemsOf('Discussion', id);
      }
      return fakeResponse(served(row));
    }
    return null;
  }

  /** The object behind a module item, for the state the two share. */
  const objects = {
    get(item) {
      if (item.type === 'Page') return pageStore.get(item.page_url) ?? null;
      if (item.type === 'Assignment') {
        return assignmentStore.get(String(item.content_id)) ?? null;
      }
      if (item.type === 'Discussion') {
        return discussionStore.get(String(item.content_id)) ?? null;
      }
      if (item.type === 'File') return fileOf(item.content_id) ?? null;
      if (item.type === 'Quiz') {
        return quizzes.find((quiz) => quiz.id === item.content_id) ?? null;
      }
      return null;
    },
    now,
  };
  const fake = fakeCanvasModules({ modules, answerOther, objects });

  return {
    ...fake,
    /**
     * Every upload that arrived: the folder and name asked for, the id given,
     * and whether students could open the file from then on.
     */
    uploads,
    /** Have something looked at when the bytes of a file arrive. */
    onUpload(look) {
      beforeUpload = look;
    },
    /** Every file in the course, as `folder/name`, sorted. */
    fileList: () =>
      [...fileStore.values()].map((f) => `${f.folder}/${f.name}`).sort(),
    /** The file an id answers with now, or undefined once it is deleted. */
    file: fileOf,
    /** The id of the folder a file is in now. */
    folderOf: (id) => folderId(fileOf(id).folder),
    /** Put a file in the course, as an upload in the Files area does. */
    addFile,
    /** Move a file to another folder, as the Files area can. */
    moveFile(id, folder) {
      fileOf(id).folder = folder;
    },
    /**
     * Delete a file, a page, an assignment or a discussion in Canvas: its id
     * answers 404 from then on, and the module items on it go with it. That is
     * measured for a page and an assignment (27 December 2026,
     * `p8-g6a-items-at-once-api` and `p8-g6a-items-after-60s-api`) and assumed
     * for a discussion and a file, of which no recording lists the module after.
     *
     * `leavesItem` leaves the module item, which no recording shows and the sync
     * is ready for all the same. An assignment is then on the next list still.
     */
    dropFile(id, { leavesItem = false } = {}) {
      const file = fileStore.get(String(id));
      fileStore.delete(String(id));
      if (file && !leavesItem) dropItemsOf('File', id);
    },
    /** Have one id answer with another file, as after a replacing upload. */
    replaceFile(id, by) {
      fileStore.delete(String(id));
      replacedBy.set(String(id), String(by));
    },
    page: (url) => pageStore.get(url),
    assignment: (id) => assignmentStore.get(String(id)),
    dropPage(url, { leavesItem = false } = {}) {
      pageStore.delete(url);
      if (!leavesItem) dropItemsOf('Page', url);
    },
    dropAssignment(id, { leavesItem = false } = {}) {
      if (leavesItem) {
        droppedAssignment = String(id);
        return;
      }
      assignmentStore.delete(String(id));
      dropItemsOf('Assignment', id);
    },
    dropDiscussion(id, { leavesItem = false } = {}) {
      discussionStore.delete(String(id));
      if (!leavesItem) dropItemsOf('Discussion', id);
    },
    discussion: (id) => discussionStore.get(String(id)),
    /** Make a quiz in Canvas, which is where every quiz is made. */
    addQuiz: (quiz) => quizzes.push(quiz),
    /** Have the read of one page answer 403 from now on; null for none. */
    failPage(url) {
      failingPage = url;
    },
    /**
     * Have one list answer 403, once it has answered `after` more times. The
     * list of the files in a folder is `folder`, which does not count.
     */
    failList: (kind, { after = 0 } = {}) => failingLists.set(kind, after),
    /**
     * Have Canvas give no file from here on, or do so again, so that a run cannot
     * compare the bytes of a locked one with its own and sends them.
     */
    refuseDownloads: (refused = true) => {
      givesFiles = !refused;
    },
    /** The same for one kind of request for one file. */
    failFile: (method, id, { after = 0 } = {}) =>
      failingFiles.set(`${method} ${id}`, after),
    /** A save made in Canvas: the fields change and `updated_at` moves. */
    editPage(url, fields = {}) {
      Object.assign(pageStore.get(url), fields, { updated_at: now() });
    },
    editAssignment(id, fields = {}) {
      Object.assign(assignmentStore.get(String(id)), fields, {
        updated_at: now(),
      });
    },
    editDiscussion(id, fields = {}) {
      Object.assign(discussionStore.get(String(id)), fields, {
        updated_at: now(),
      });
    },
    /** How many requests match, over every run so far or since `reset`. */
    count: (method, pattern) =>
      fake.calls.filter(
        (call) => call.method === method && pattern.test(call.url),
      ).length,
    /** Every request, in order, over every run so far or since `reset`. */
    requests: () => [...fake.calls],
    writes: () => fake.calls.filter((call) => call.method !== 'GET'),
    reset: () => fake.calls.splice(0),
  };
}

module.exports = { fakeCanvasCourse };
