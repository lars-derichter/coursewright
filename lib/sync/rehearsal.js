const fs = require('fs');
const path = require('path');

const { CanvasApiError } = require('../canvas/client');
const { hashAssetFile } = require('../project/hash');

/**
 * A stand-in for the Canvas course of a run that is only looked ahead at: it
 * reads the real one, and keeps to itself what is written to it. So a dry run and
 * `status` go through the uploads and the file items of a plan with the code
 * that carries them out (`foreseeLocks` in `lib/sync/apply.js`), and what they
 * say of the lock of a file is what the run says.
 *
 * It has the requests about files and the module items on them, each under the
 * name and with the answer of the client in `lib/canvas/`, and nothing else. It
 * knows of a file what the gather read or what it was asked for since, and asks
 * Canvas for any other one, as the run does. A folder that it made itself has an
 * id of its own making, which no request to Canvas names: what is in such a
 * folder is what was put there here.
 *
 * What it takes an upload to do is what Canvas was measured to do on 25 December
 * 2026: a file of that name in that folder is replaced under another id and
 * keeps its lock, and a new one is open. The same bytes would keep the id and
 * open the file, and the run locks it again: it ends as it was either way. A
 * file that is there and that nobody asked about is not known here, and the run
 * does not know it either before Canvas has answered its upload. A move is the
 * exception: the name it gives is in the report, so it asks the sync state too
 * what is in the folder (`recordedIn`), which costs no request.
 *
 * @param {Map} canvasContent - The module items and the objects behind them, as
 *   `gatherCanvas` returned them.
 * @param {{findFolder: Function, getFile: Function, getFolder: Function,
 *   listFiles: Function}} real - The reads.
 * @param {(localPath: string) => any[]} filesOf - The ids the sync state has for
 *   the files of a binary, by its path on this disk.
 * @param {(folderId: any, name: string) => any[]} [recordedIn] - The ids the
 *   sync state has for files of this name in this folder.
 * @param {(folderPath: string) => any} [folderByRows] - The id of the Canvas
 *   folder at a path, as far as the sync state can tell, or null.
 */
function rehearsedCanvas(
  canvasContent,
  { findFolder, getFile, getFolder, listFiles },
  filesOf,
  recordedIn = () => [],
  folderByRows = () => null,
) {
  const files = new Map();
  // The folders the run asked for, by path, and null for one that is not there.
  const folders = new Map();
  // The ids of the folders that were made here, which Canvas does not know.
  const madeFolders = new Set();
  const folderIdOf = (folderPath) => `folder ${folderPath}`;
  const madeFolder = (folderPath) => {
    const id = folderIdOf(folderPath);
    madeFolders.add(id);
    return id;
  };
  const filesIn = (folderId) =>
    [...files.values()].filter(
      (file) => file !== null && String(file.folder_id) === String(folderId),
    );
  const items = new Map();
  // What went over a file, by the id of that one, and the way back.
  const replacedBy = new Map();
  const wentOver = new Map();
  // Where the contents of a file are here that this sent.
  const sentFrom = new Map();
  // The name that was asked for each file this moved, by id, with the names that
  // others had there at that moment, and the folders whose files were read, with
  // null for those of the whole course.
  const moved = new Map();
  const listed = new Set();
  // Ids as Canvas gives them, digits and each higher than the one before, since
  // the ids a file had are kept in that order (`lib/project/earlier-ids.js`), and
  // higher than any it can give (64 bits).
  let made = 0;
  const madeIds = new Set();
  const madeId = () => {
    const id = String(10n ** 20n + BigInt((made += 1)));
    madeIds.add(id);
    return id;
  };
  const gone = (address) =>
    new CanvasApiError({
      method: 'GET',
      path: address,
      status: 404,
      body: 'not found',
    });

  const now = (id) => {
    let key = String(id);
    while (replacedBy.has(key)) key = replacedBy.get(key);
    return key;
  };
  /** Know a file by the id it was asked for, which can be of an earlier one. */
  const know = (id, file) => {
    const own = String(file.id);
    if (own !== String(id)) replacedBy.set(String(id), own);
    if (!files.has(own)) files.set(own, { ...file });
    return files.get(own);
  };
  for (const { item, content } of canvasContent.values()) {
    if (item?.type === 'File' && content?.id != null) {
      know(item.content_id, content);
    }
  }
  const find = async (id) => {
    const key = now(id);
    if (!files.has(key)) return know(key, await getFile(key));
    const file = files.get(key);
    if (file === null) throw gone(`files/${id}`);
    return file;
  };
  const change = async (id, fields) =>
    Object.assign(await find(id), fields) && { ...(await find(id)) };
  const inPlace = (folderId, name) =>
    [...files.values()].find(
      (file) =>
        file?.display_name === name &&
        String(file.folder_id) === String(folderId),
    );

  /**
   * The name that a file gets in a folder when it asks for one: with a number
   * behind it where another file has it. One that is known here is where it is
   * known to be, and the sync state knows of others (`recordedIn`). What had a
   * name when the file came (`taken`) can have left since, and the file keeps
   * the name it got.
   */
  const freeName = (file, folderId, { wanted, taken }) => {
    const { name: stem, ext } = path.parse(wanted);
    const isTaken = (name) =>
      taken.has(name) ||
      [...files.values()].some(
        (other) =>
          other !== null &&
          other !== file &&
          other.display_name === name &&
          String(other.folder_id) === String(folderId),
      ) ||
      recordedIn(folderId, name).some((other) => !files.has(now(other)));
    let given = wanted;
    for (let n = 1; isTaken(given); n += 1) {
      taken.add(given);
      given = `${stem}-${n}${ext}`;
    }
    return given;
  };

  /**
   * The folder a file goes to by path. One the run did not ask for is taken to be
   * that of the file the state has for the same binary under this name: a binary
   * goes by path as well when its file is another row's too, and goes over it. Or
   * that of the other files the state has from the same folder here, where a file
   * of this name is known to be in it: one that a run that was cut off sent, and
   * that the state does not know by this binary yet.
   */
  const folderAt = (folderPath, name, localPath) => {
    const known = folders.get(folderPath);
    if (known != null) return known;
    const own = filesOf(localPath)
      .map((id) => files.get(now(id)))
      .find((file) => file?.display_name === name);
    if (own?.folder_id != null) return own.folder_id;
    const beside = folderByRows(folderPath);
    return beside != null && inPlace(beside, name)
      ? beside
      : madeFolder(folderPath);
  };

  const itemOf = async (id) => {
    const item = items.get(String(id)) ?? canvasContent.get(String(id))?.item;
    if (!item) throw gone(`items/${id}`);
    if (item.type !== 'File') return { ...item };
    const file = await find(item.content_id).catch(() => null);
    return {
      ...item,
      content_id: file?.id ?? item.content_id,
      ...(typeof file?.locked === 'boolean' && { published: !file.locked }),
    };
  };

  return {
    getFile: async (id) => ({ ...(await find(id)) }),
    async listFiles(courseId, folderId, options) {
      const inFolder = madeFolders.has(folderId)
        ? []
        : await listFiles(courseId, folderId, options);
      // A list that the run did not read on past its first page.
      if (inFolder === null) return null;
      listed.add(folderId == null ? null : String(folderId));
      const learned = [];
      for (const file of inFolder) {
        if (files.has(now(file.id))) continue;
        learned.push(know(file.id, file));
      }
      // One of these can have been in the way of a file that moved before the
      // list was read. Canvas has given that one another name then.
      for (const [id, asked] of moved) {
        const file = files.get(now(id));
        const isInTheWay = (other) =>
          other.display_name === file.display_name &&
          String(other.folder_id) === String(file.folder_id);
        if (!file || !learned.some(isInTheWay)) continue;
        file.display_name = freeName(file, file.folder_id, asked);
      }
      const found =
        folderId == null
          ? [...files.values()].filter((file) => file !== null)
          : filesIn(folderId);
      return found.map((file) => ({ ...file }));
    },
    /** A folder with how many files it has, as far as that is asked for. */
    async getFolder(folderId) {
      if (!madeFolders.has(folderId)) return getFolder(folderId);
      return { id: folderId, files_count: filesIn(folderId).length };
    },
    lockFile: (id) => change(id, { locked: true }),
    unlockFile: (id) => change(id, { locked: false }),
    /** Under a name that is free there, as Canvas gives one that is taken. */
    async moveFile(id, { parentFolderId, name }) {
      const file = await find(id);
      const asked = { wanted: name ?? file.display_name, taken: new Set() };
      moved.set(String(file.id), asked);
      return change(id, {
        folder_id: parentFolderId,
        display_name: freeName(file, parentFolderId, asked),
      });
    },
    /**
     * The name a file has by what is known by now, and whether the files of the
     * folder it is in were read. Null for one that is gone or was never read.
     */
    nameNow(id) {
      const file = files.get(now(id));
      if (!file) return null;
      const isSeen = [null, String(file.folder_id)].some((each) =>
        listed.has(each),
      );
      return {
        name: file.display_name,
        isSeen: isSeen || madeFolders.has(file.folder_id),
      };
    },
    async findFolder(courseId, folderPath) {
      const folder = await findFolder(courseId, folderPath);
      folders.set(folderPath, folder?.id ?? null);
      // What went up by this path before it was asked for is in that folder, and
      // has its name there (`folderAt`).
      if (folder?.id != null) {
        for (const file of filesIn(folderIdOf(folderPath))) {
          file.folder_id = folder.id;
        }
      }
      return folder;
    },
    async createFolder(courseId, folderPath) {
      folders.set(folderPath, madeFolder(folderPath));
      return folders.get(folderPath);
    },
    async uploadFile(
      courseId,
      localPath,
      { parentFolderId, parentFolderPath, name = path.basename(localPath) },
    ) {
      const folderId =
        parentFolderId ?? folderAt(parentFolderPath, name, localPath);
      const over = inPlace(folderId, name);
      const id = madeId();
      if (over) {
        files.delete(String(over.id));
        replacedBy.set(String(over.id), id);
        wentOver.set(id, over.id);
      }
      const file = {
        locked: false,
        ...over,
        id,
        display_name: name,
        folder_id: folderId,
        size: fs.statSync(localPath).size,
        modified_at: new Date(made).toISOString(),
      };
      sentFrom.set(id, localPath);
      files.set(id, file);
      return { ...file };
    },
    deleteFile: async (id) => void files.set(now(id), null),
    isDeleted: (id) => files.get(now(id)) === null,
    async createModuleItem(courseId, moduleId, { title, type, contentId }) {
      const item = {
        id: madeId(),
        module_id: moduleId,
        title,
        type,
        content_id: contentId,
      };
      items.set(item.id, item);
      return itemOf(item.id);
    },
    getModuleItem: (courseId, moduleId, id) => itemOf(id),
    async updateModuleItem(courseId, moduleId, id, { published }) {
      const item = await itemOf(id);
      if (item.type === 'File' && published !== undefined) {
        await change(item.content_id, { locked: !published });
      }
      return itemOf(id);
    },
    deleteModuleItem: async () => {},
    /** The file here whose contents were sent to one, or undefined. */
    sentFrom: (id) => sentFrom.get(String(id)),
    /** The id a file has on Canvas now, or null for one still to be made. */
    idNow(id) {
      let at = id;
      while (wentOver.has(String(at))) at = wentOver.get(String(at));
      return madeIds.has(String(at)) ? null : at;
    },
  };
}

/**
 * The reads of a preview, each asked once: it plays its plan through twice. What
 * goes with a list (`goOn`) is no part of what is asked: both plays go through
 * the same plan, and answer it alike.
 */
function rememberedReads(real) {
  const answers = new Map();
  const once =
    (name) =>
    (...args) => {
      const key = JSON.stringify([name, ...args.map(String)]);
      if (!answers.has(key)) answers.set(key, real[name](...args));
      return answers.get(key);
    };
  return {
    findFolder: once('findFolder'),
    getFile: once('getFile'),
    getFolder: once('getFolder'),
    listFiles: once('listFiles'),
  };
}

/**
 * The hash of a binary for a preview: the one the gather made a moment ago, or
 * one made here once, for a file the gather did not hash. A preview speaks of
 * the course as the gather read it and sends nothing, so no file is read again.
 *
 * @param {Map<string, string>} [gathered] - By the path on this disk.
 */
function rememberedHashes(gathered = new Map()) {
  const hashes = new Map(gathered);
  return (file) => {
    const at = path.resolve(file);
    if (!hashes.has(at)) hashes.set(at, hashAssetFile(at));
    return hashes.get(at);
  };
}

module.exports = { rehearsedCanvas, rememberedHashes, rememberedReads };
