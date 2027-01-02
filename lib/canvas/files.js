const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');
const {
  get,
  list,
  post,
  put,
  del,
  canvasRequest,
  isInstanceUrl,
  loggableUrl,
  failureCode,
  CanvasApiError,
  CanvasConnectionError,
} = require('./client');
const { RefusalError } = require('../errors');
const { visible } = require('../visible-text');
const { MIME_TYPES, detectContentType } = require('../convert/media-types');

// `filePreviewPath` is defined beside the link builders that use it too, and
// re-exported here for the callers that think of it as a file address.
const { filePreviewPath } = require('../convert/link-resolver');

/**
 * List files in a course, optionally scoped to a folder.
 *
 * @param {string|number} courseId
 * A locked file is in both lists, with `locked` (`a2-p13-move-file` has one in
 * the list of its folder).
 *
 * @param {string|number|null} [folderId] - If provided, list files within this folder
 * @param {{goOn?: (pages: number|null) => boolean}} [options] - As for
 *   `canvasRequest`: whether to read a list on past its first page. The answer
 *   is null for one that is not.
 */
function listFiles(courseId, folderId, options) {
  if (folderId) {
    return list(`/api/v1/folders/${folderId}/files`, options);
  }
  return list(`/api/v1/courses/${courseId}/files`, options);
}

/**
 * How long a transfer may wait for its first answer, and then between two
 * chunks of a download: the client's own request timeout, for the same reason
 * (`REQUEST_TIMEOUT_MS` in `client.js`).
 *
 * **A download is timed on silence, not on length.** Any fixed budget for the
 * whole transfer is wrong for one file or another: short enough to catch a
 * dead socket on a small image, it aborts a large video on a slow line that
 * was making progress all along; long enough for that video, it leaves a
 * stalled image hanging for as long. What the budget is for is the dead
 * socket, and that is a stream that stops delivering, so the clock restarts
 * with every chunk and the transfer is aborted only after this long with
 * nothing.
 */
const TRANSFER_IDLE_MS = 60000;

/**
 * **An upload is timed on its size**, because its progress is not observable:
 * `fetch` streams a `FormData` body without saying how much of it has gone.
 * The budget is the idle allowance plus the time the file takes at this rate,
 * a floor well under any connection a course would be built on, so a transfer
 * that is merely slow finishes and one that has stopped is still given up on.
 */
const UPLOAD_FLOOR_BYTES_PER_SECOND = 32 * 1024;

/**
 * When the bytes of an upload last stopped halfway, in milliseconds since the
 * epoch, or null: from then on its file can be open for a while
 * (`renameWhenFree` in `lib/sync/held-rename.js`).
 */
let brokeOffAt = null;
const brokenUploadAt = () => brokeOffAt;

/** The whole-transfer budget for an upload of `size` bytes, in milliseconds. */
function uploadBudgetMs(size) {
  return (
    TRANSFER_IDLE_MS +
    Math.ceil((Number(size) || 0) / UPLOAD_FLOOR_BYTES_PER_SECOND) * 1000
  );
}

/**
 * Upload a file to a Canvas course using the three-step upload process.
 *
 * Step 1: Notify Canvas of the upload and get a target URL.
 * Step 2: POST the file data to the target URL.
 * Step 3: Confirm the upload (Canvas may redirect; we follow it).
 *
 * @param {string|number} courseId
 * @param {string} filePath - Local path to the file
 * @param {object} [options]
 * @param {string} [options.name]         - Override the filename
 * @param {string} [options.contentType]  - MIME type (defaults to application/octet-stream)
 * @param {string} [options.parentFolderPath] - Folder path in Canvas (e.g. "/images")
 * @param {string|number} [options.parentFolderId] - Folder id in Canvas
 * @param {string} [options.onDuplicate]  - "overwrite" or "rename" (default: "overwrite")
 * @param {Blob} [options.blob] - The file as `fs.openAsBlob` opened it. A
 *   caller that records a fingerprint of the upload hashes this same Blob, and
 *   a Blob backed by a file refuses to be read once the file has changed, so
 *   the hash and the upload describe the same bytes or the upload fails.
 */
async function uploadFile(courseId, filePath, options = {}) {
  const fileName = options.name || path.basename(filePath);
  const contentType = options.contentType || detectContentType(filePath);
  // Opened, not read: the bytes stream from disk as step 2 sends them, so an
  // upload costs no more memory than its buffers, whatever the file's size.
  // Opened before step 1 so the size it announces is the size of these bytes.
  const blob =
    options.blob || (await fs.openAsBlob(filePath, { type: contentType }));

  // --- Step 1: Request an upload URL from Canvas ---
  const step1Body = {
    name: fileName,
    size: blob.size,
    content_type: contentType,
    on_duplicate: options.onDuplicate || 'overwrite',
  };
  if (options.parentFolderPath)
    step1Body.parent_folder_path = options.parentFolderPath;
  if (options.parentFolderId)
    step1Body.parent_folder_id = options.parentFolderId;

  const uploadGrant = await post(
    `/api/v1/courses/${courseId}/files`,
    step1Body,
  );

  const { upload_url, upload_params } = uploadGrant;
  if (!upload_url) {
    throw new Error('Canvas did not return an upload_url in step 1');
  }

  // --- Step 2: POST the file to the upload URL ---
  const formData = new FormData();

  // Canvas requires the params returned in step 1 to be sent as form fields.
  if (upload_params) {
    for (const [key, value] of Object.entries(upload_params)) {
      formData.append(key, String(value));
    }
  }

  formData.append(
    'file',
    blob.type === contentType ? blob : new Blob([blob], { type: contentType }),
    fileName,
  );

  const budget = uploadBudgetMs(blob.size);
  let step2Response;
  try {
    step2Response = await fetch(upload_url, {
      method: 'POST',
      body: formData,
      // Do not follow redirects automatically so we can handle step 3 explicitly.
      redirect: 'manual',
      signal: AbortSignal.timeout(budget),
    });
  } catch (err) {
    brokeOffAt = Date.now();
    if (err && err.name === 'TimeoutError') {
      throw new Error(
        `Uploading ${visible(fileName)} (${blob.size} bytes) did not finish within ` +
          `${Math.round(budget / 1000)}s, so it was abandoned.`,
        { cause: err },
      );
    }
    // The bytes go past the client, and so would its words for this.
    const { host } = new URL(upload_url);
    throw new CanvasConnectionError(
      `The upload of ${visible(fileName)} to ${host} failed: ${err.message}`,
      { code: failureCode(err), host, cause: err },
    );
  }

  // Canvas may respond with a 3xx redirect to the confirmation URL.
  if (step2Response.status >= 300 && step2Response.status < 400) {
    const location = step2Response.headers.get('location');
    if (!location) {
      throw new Error(
        'Canvas step 2 returned a redirect but no Location header',
      );
    }

    // --- Step 3: Confirm the upload ---
    // The confirmation is authenticated, and the address it goes to is the
    // upload server's say-so, so it is checked before the token goes with it.
    // Canvas sends it back to its own `create_success` endpoint; anywhere
    // else is refused here, with a message about the upload rather than the
    // client's generic one. A relative Location resolves against the URL that
    // answered, as HTTP says.
    const confirmUrl = new URL(location, upload_url).href;
    if (!isInstanceUrl(confirmUrl)) {
      throw new RefusalError(
        `Canvas accepted the bytes of ${visible(fileName)} but sent its confirmation ` +
          `to ${loggableUrl(confirmUrl)}, which is not the configured Canvas ` +
          'instance, so the token was not sent there and the upload is ' +
          'unconfirmed. If that address is your Canvas instance, set ' +
          'CANVAS_API_URL in .env to it with `npx coursewright init`, then run ' +
          'again.',
      );
    }
    return canvasRequest('GET', confirmUrl);
  }

  // Some Canvas configurations return 201 directly with the file JSON.
  if (step2Response.ok) {
    return step2Response.json();
  }

  // A server can refuse a file before it has read it whole.
  brokeOffAt = Date.now();
  let errorBody;
  try {
    errorBody = await step2Response.text();
  } catch {
    errorBody = '(unable to read response body)';
  }
  throw new Error(
    `Canvas did not take the file (status ${step2Response.status}): ${errorBody}`,
  );
}

/**
 * Read a file's metadata, which is where its `display_name` lives.
 *
 * A Canvas file id is global rather than scoped to a course, so this takes no
 * course id — the same shape as `deleteFile` below.
 *
 * @param {string|number} fileId
 */
function getFile(fileId) {
  return get(`/api/v1/files/${fileId}`);
}

/**
 * Move a file to another folder, or give it another name. The file keeps its
 * id, its bytes and its lock.
 *
 * @param {string|number} fileId
 * @param {object} options
 * @param {string|number} [options.parentFolderId] - The folder it goes to.
 * @param {string} [options.name] - The name it gets.
 * @param {string} [options.onDuplicate] - What to do when that folder holds a
 *   file of that name: "rename" (the default here) gives this one a name that
 *   is free, "overwrite" replaces the other. Canvas refuses the move when it is
 *   not told.
 * @returns {Promise<object>} The file as it is now.
 */
function moveFile(fileId, { parentFolderId, name, onDuplicate = 'rename' }) {
  const body = { on_duplicate: onDuplicate };
  if (parentFolderId != null) body.parent_folder_id = parentFolderId;
  if (name != null) body.name = name;
  return put(`/api/v1/files/${fileId}`, body);
}

/**
 * Unlock a file, which is what publishing it is. Canvas answers 200 with the
 * file, also for one that was not locked; its bytes, its id and `modified_at`
 * stay, and `updated_at` moves (measured on 25 December 2026).
 *
 * @param {string|number} fileId
 * @returns {Promise<object>} The file as it is now.
 */
function unlockFile(fileId) {
  return put(`/api/v1/files/${fileId}`, { locked: false });
}

/**
 * Lock a file, which is what unpublishing it is: the module items on it read
 * as unpublished from then on. The same request with the other value, and the
 * same answer (measured on 25 December 2026).
 *
 * @param {string|number} fileId
 * @returns {Promise<object>} The file as it is now.
 */
function lockFile(fileId) {
  return put(`/api/v1/files/${fileId}`, { locked: true });
}

/** A folder path as its segments, without empty ones. */
const segmentsOf = (folderPath) => folderPath.split('/').filter(Boolean);

/**
 * A folder of the course's Files area, by its path there, or null when the
 * course has no such folder. `files_count` says how many files are in it.
 *
 * @param {string|number} courseId
 * @param {string} folderPath - `01-intro/_files`, without "course files".
 */
async function findFolder(courseId, folderPath) {
  const wanted = segmentsOf(folderPath).map(encodeURIComponent).join('/');
  let chain;
  try {
    chain = await get(`/api/v1/courses/${courseId}/folders/by_path/${wanted}`);
  } catch (err) {
    if (err instanceof CanvasApiError && err.status === 404) return null;
    throw err;
  }
  // Canvas answers with every folder on the way, the wanted one last.
  return (Array.isArray(chain) && chain[chain.length - 1]) || null;
}

/** A folder of the Files area by its id, as `findFolder` gives it. */
function getFolder(folderId) {
  return get(`/api/v1/folders/${folderId}`);
}

/**
 * Make a folder in the course's Files area, with the folders above it.
 *
 * @param {string|number} courseId
 * @param {string} folderPath - As `findFolder` takes it.
 * @returns {Promise<string|number>} Its id.
 */
async function createFolder(courseId, folderPath) {
  const segments = segmentsOf(folderPath);
  const folder = await post(`/api/v1/courses/${courseId}/folders`, {
    name: segments[segments.length - 1],
    // Without a parent Canvas files the folder under "unfiled".
    parent_folder_path: `/${segments.slice(0, -1).join('/')}`,
  });
  return folder.id;
}

/**
 * Delete a file.
 *
 * @param {string|number} fileId
 */
function deleteFile(fileId) {
  return del(`/api/v1/files/${fileId}`);
}

/**
 * Download a file from Canvas to a local path.
 *
 * The bytes stream to a temporary file beside `destPath` and are renamed onto
 * it only when they are all there, so a transfer that fails, stalls or is cut
 * short leaves nothing at `destPath` and no temporary file either. The whole
 * body used to be held in memory and written in one go, with no timeout: a
 * dead connection hung the run for good, and a large file cost its size in
 * memory. `TRANSFER_IDLE_MS` says how the time budget works. A response that
 * names its length is checked against what arrived, because a connection that
 * closes early ends the stream as quietly as one that finished; one sent
 * compressed is not, because its length counts the bytes before decoding.
 *
 * @param {string|number} fileId - The Canvas file ID.
 * @param {string} destPath - Local path to save the file.
 * @param {object} [options]
 * @param {string} [options.url] - The file's download URL, from metadata the
 *   caller has already read. Without it the metadata is fetched here.
 * @param {number} [options.idleMs] - Injection point for tests.
 */
async function downloadFile(fileId, destPath, options = {}) {
  const { idleMs = TRANSFER_IDLE_MS } = options;
  let downloadUrl = options.url;
  if (!downloadUrl) {
    const fileMeta = await get(`/api/v1/files/${fileId}`);
    downloadUrl = fileMeta.url;
  }
  if (!downloadUrl) {
    throw new Error(`Canvas file ${fileId} has no download URL`);
  }

  const dir = path.dirname(destPath);
  fs.mkdirSync(dir, { recursive: true });
  const temp = path.join(
    dir,
    `.${path.basename(destPath)}.${process.pid}-` +
      `${crypto.randomBytes(4).toString('hex')}.part`,
  );

  // One clock for the whole transfer, restarted by every chunk: the wait for
  // the response counts, and so does every gap between two chunks after it.
  const controller = new AbortController();
  let timer = null;
  const restart = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      controller.abort(
        new Error(
          `Downloading Canvas file ${fileId} stalled: nothing arrived for ` +
            `${Math.round(idleMs / 1000)}s, so it was abandoned.`,
        ),
      );
    }, idleMs);
  };

  try {
    restart();
    let response;
    try {
      response = await fetch(downloadUrl, { signal: controller.signal });
    } catch (err) {
      throw controller.signal.aborted ? controller.signal.reason : err;
    }
    if (!response.ok) {
      throw new Error(`Failed to download file ${fileId}: ${response.status}`);
    }
    if (!response.body) {
      throw new Error(`Canvas sent no body for file ${fileId}`);
    }

    // The length is that of the bytes on the wire. `fetch` asks for a
    // compressed body by default and hands the decoded one on, so for a
    // response with a `Content-Encoding` (a CDN compressing an SVG or a text
    // file) the two counts differ on a transfer that was whole, and comparing
    // them would fail that file on every run.
    const encoding = response.headers.get('content-encoding');
    const encoded = encoding != null && !/^\s*(identity)?\s*$/i.test(encoding);
    const header = response.headers.get('content-length');
    const expected =
      !encoded && header != null && /^\d+$/.test(header)
        ? Number(header)
        : null;
    let received = 0;
    const counter = new Transform({
      transform(chunk, _encoding, done) {
        received += chunk.length;
        restart();
        done(null, chunk);
      },
    });

    try {
      await pipeline(
        Readable.fromWeb(response.body),
        counter,
        fs.createWriteStream(temp, { flags: 'wx' }),
        { signal: controller.signal },
      );
    } catch (err) {
      throw controller.signal.aborted ? controller.signal.reason : err;
    }
    if (expected != null && received !== expected) {
      throw new Error(
        `Downloading Canvas file ${fileId} ended after ${received} of ` +
          `${expected} bytes.`,
      );
    }
    fs.renameSync(temp, destPath);
  } finally {
    clearTimeout(timer);
    fs.rmSync(temp, { force: true });
  }
}

module.exports = {
  brokenUploadAt,
  listFiles,
  uploadFile,
  getFile,
  moveFile,
  lockFile,
  unlockFile,
  findFolder,
  getFolder,
  createFolder,
  deleteFile,
  downloadFile,
  detectContentType,
  filePreviewPath,
  uploadBudgetMs,
  MIME_TYPES,
  TRANSFER_IDLE_MS,
};
