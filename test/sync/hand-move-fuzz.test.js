const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { rng } = require('../helpers/sync-fuzz');

/**
 * Pages and their images, moved between modules without a command.
 *
 * A seed is a small course of three modules, pushed, and then three rounds. A
 * round moves a page with its image to another module as an editor or `git mv`
 * does, adds a page, or changes the bytes of an image, up to three times; locks
 * some of the files in Canvas; runs another command, or none; and pushes. The
 * images have two names and four contents between them, so a page often lands
 * beside an image of the same name, with the same contents or with others.
 *
 * - After the push every page shows, on Canvas, the bytes of the image its link
 *   leads to here.
 * - A file somebody locked in Canvas is still locked.
 * - No command changes a file here: nothing was changed in Canvas but locks.
 * - A second push sends nothing.
 *
 * The command in between is what the other two random runs have no word for
 * (`plan-invariants` moves items that embed nothing, `file-lock-fuzz` moves
 * nothing): the first run after a move records it, whatever that run is, and
 * the push that follows has to know still that the page shows another file.
 *
 * A push that dies once Canvas has carried out one of its writes is not among
 * the commands in between, so that a seed stays the course it was. `DIED` has
 * the seeds that are run with one instead: the page it had sent read as changed
 * on Canvas, a push left it for a pull, and so it left a later change to its
 * image (`noteAlreadySent` in `lib/sync/apply.js`).
 */

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const RANGE = 12;

/**
 * Seeds outside the range under which a page went on showing the image of the
 * folder it had left, because another run than a push of the whole course had
 * recorded the move first: a pull, a push for one module, a push that died as
 * it sent the page.
 */
const WITNESSES = [49, 150, 276, 379, 448, 531, 731];

const SEEDS = [...Array.from({ length: RANGE }, (_, i) => i + 1), ...WITNESSES];

/** Seeds whose page was left with the image of before by a push that died. */
const DIED = [193, 351];

const MODULES = ['01-a', '02-b', '03-c'];
const NAMES = ['x.png', 'y.png'];
const BYTES = ['p', 'q', 'r', 's'];
const BETWEEN = ['none', 'pull', 'sync', 'module', 'status', 'lost'];

const page = (title, ref) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n![d](_files/${ref})\n`;
const isPage = (file) => /t\d+\.md$/.test(file);
const imageOf = (text) => /_files\/(.*)\)/.exec(text)[1];
const titleOf = (text) => /title: (.*)/.exec(text)[1];

async function runSeed(t, seed, { died = false } = {}) {
  const r = rng(seed);
  /** The tree here, by path. */
  const tree = {};
  let pages = 0;
  const add = () => {
    const folder = r.pick(MODULES);
    const image = r.pick(NAMES);
    pages += 1;
    tree[`${folder}/0${(pages % 9) + 1}-t${pages}.md`] = page(
      `T${pages}`,
      image,
    );
    tree[`${folder}/_files/${image}`] ??= r.pick(BYTES);
  };
  for (const folder of MODULES) {
    tree[`${folder}/99-z.md`] =
      `---\ntitle: Z${folder[1]}\npublished: true\n---\n\nx\n`;
  }
  add();
  add();
  add();
  const course = filesCourse(t, tree);
  await course.run('push');

  const steps = [JSON.stringify(tree)];
  try {
    for (let round = 0; round < 3; round += 1) {
      const before = { ...tree };
      for (let edits = 1 + r.int(3); edits > 0; edits -= 1) {
        const kind = r.next();
        const there = Object.keys(tree).filter(isPage);
        if (kind < 0.5 && there.length > 0) {
          const file = r.pick(there);
          const from = file.slice(0, 4);
          const image = imageOf(tree[file]);
          const to = r.pick(MODULES.filter((folder) => folder !== from));
          const source = `${from}/_files/${image}`;
          const target = `${to}/_files/${image}`;
          // Not over other contents: that is an edit of the image there.
          if (tree[target] !== undefined && tree[target] !== tree[source]) {
            continue;
          }
          tree[to + file.slice(4)] = tree[file];
          delete tree[file];
          tree[target] = tree[source];
          const used = Object.keys(tree).some(
            (other) =>
              other.startsWith(from) &&
              isPage(other) &&
              imageOf(tree[other]) === image,
          );
          if (!used) delete tree[source];
          steps.push(`${file} and ${image} moved to ${to}`);
        } else if (kind < 0.75) {
          add();
          steps.push('a page added');
        } else {
          const image = r.pick(
            Object.keys(tree).filter((file) => file.endsWith('.png')),
          );
          tree[image] = r.pick(BYTES);
          steps.push(`${image} is ${tree[image]}`);
        }
      }

      const locked = new Set();
      for (const row of Object.values(course.state().files)) {
        const file = course.canvas.file(row.canvas_file_id);
        if (file && r.chance(0.25)) {
          file.published = false;
          steps.push(`${file.id} locked in Canvas`);
        }
        if (file?.published === false) locked.add(file.id);
      }
      for (const file of Object.keys(before)) {
        if (!(file in tree)) course.remove(file);
      }
      for (const [file, contents] of Object.entries(tree)) {
        if (before[file] !== contents) course.write(file, contents);
      }

      const picked = r.pick(BETWEEN);
      const between = died ? 'died' : picked;
      steps.push(`between: ${between}`);
      if (['pull', 'sync', 'status'].includes(between)) {
        await course.run(between);
      }
      if (between === 'module') {
        await course.run('push', { module: [r.pick(MODULES)] });
      }
      if (between === 'lost' || between === 'died') {
        await course.die('push', 1 + r.int(4), undefined, {
          lost: between === 'lost',
        });
      }
      await course.run('push');
      steps.push('pushed');

      for (const file of Object.keys(tree).filter(isPage)) {
        const title = titleOf(tree[file]);
        assert.deepEqual(
          course.shown(title.toLowerCase()),
          [tree[`${file.slice(0, 4)}/_files/${imageOf(tree[file])}`]],
          `${title} shows another image than its link leads to here`,
        );
      }
      for (const id of locked) {
        const file = course.canvas.file(id);
        // Under another id it is the file that replaced this one.
        if (file && file.id === id) {
          assert.equal(file.published, false, `file ${id} was opened`);
        }
      }
      await course.run('push');
      assert.deepEqual(
        course.canvas.writes().map(({ method, url }) => `${method} ${url}`),
        [],
        'a second push sent something',
      );
      for (const [file, contents] of Object.entries(tree)) {
        assert.equal(course.read(file), contents, `${file} was changed here`);
      }
      assert.equal(process.exitCode ?? 0, 0, 'a run failed');
    }
  } catch (err) {
    throw new Error(`seed ${seed}: ${err.message}\n${steps.join('\n')}`, {
      cause: err,
    });
  }
}

describe('pages and images of a random course, moved by hand', () => {
  it(`show their own image on ${SEEDS.length} seeds`, async (t) => {
    for (const seed of SEEDS) {
      await runSeed(t, seed);
      mock.restoreAll();
    }
  });

  it(`show it after a push that died, on ${DIED.length} seeds`, async (t) => {
    for (const seed of DIED) {
      await runSeed(t, seed, { died: true });
      mock.restoreAll();
    }
  });
});
