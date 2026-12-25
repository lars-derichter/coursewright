/**
 * The `package.json` of a course made from the 1.x template, turned into a
 * thin project's: what the author added stays, what the 1.x tooling put
 * there goes, and what the starter has comes in. A pure function of the
 * three files, so a second run over its own output changes nothing, which
 * is what lets an interrupted migration run again.
 *
 * The rules, per member:
 *
 * - `name` stays, unless it is `coursewright`, the tooling's, which npm
 *   refuses for a project that depends on a package of that name. It becomes
 *   the folder's name, made a valid package name, or `my-course`.
 * - `version` becomes `0.0.0`, the starter's, when it was the tooling's own
 *   version (the name was `coursewright`); `private` is always `true`.
 * - `description`, `license`, `author`, `repository`, `homepage`, `bugs` and
 *   `bin` go when they are the tooling's, and stay when the author changed
 *   them. An unchanged `description` becomes the starter's.
 * - `scripts`: every script the starter has, with the starter's command; a
 *   script 1.x had and the starter has not goes; a script of the author's own
 *   stays. A script whose command the author had changed is reported, and so
 *   is one of the author's own that the starter's replaces.
 * - `dependencies` and `devDependencies`: the tooling's go, `clsx` excepted
 *   when the author's own code imports it; the author's stay; the starter's
 *   come in, `coursewright` at `^<version>` of the engine that migrates. A
 *   starter dependency the author had moved off 1.x's range keeps the
 *   author's range.
 * - `engines.node` becomes the starter's; any other engine stays.
 * - Every other member stays as it is, in its place.
 */

const { plainLetters } = require('../convert/slug');

const TOOLING_META = [
  'license',
  'author',
  'repository',
  'homepage',
  'bugs',
  'bin',
];
const DEPENDENCY_KINDS = ['dependencies', 'devDependencies'];

const isPlainObject = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A folder name as an npm package name: lowercase, `-` for anything npm does
 * not allow, no leading dot or underscore. `my-course` when nothing is left.
 */
function packageNameFor(folder) {
  const name = plainLetters(folder || '')
    .replace(/[^a-z0-9._~-]+/g, '-')
    .replace(/^[._-]+/, '')
    .replace(/-+$/, '')
    .slice(0, 214);
  return name && name !== 'coursewright' ? name : 'my-course';
}

/**
 * @param {object} input
 * @param {object} input.course   - The course's `package.json`, parsed.
 * @param {object} input.legacy   - 1.10.0's `package.json`, parsed.
 * @param {object} input.starter  - The shipped starter's `package.json`.
 * @param {string} input.version  - The engine version the course will depend on.
 * @param {string} input.folder   - The course folder's name.
 * @param {boolean} input.keepClsx - The author's own code imports `clsx`.
 * @returns {{ data: object, changes: string[], notes: string[] }} `changes`
 *   says what was done, `notes` what the author should look at.
 */
function migratePackageJson({
  course,
  legacy,
  starter,
  version,
  folder,
  keepClsx,
}) {
  const changes = [];
  const notes = [];
  const data = { ...course };
  const wasTooling = course.name === legacy.name;

  if (wasTooling) {
    data.name = packageNameFor(folder);
    changes.push(`name ${course.name} → ${data.name}`);
    if (course.version !== starter.version) {
      data.version = starter.version;
      changes.push(`version ${course.version} → ${starter.version}`);
    }
  }
  if (data.private !== true) {
    data.private = true;
    changes.push('private: true');
  }
  if (course.description === legacy.description) {
    data.description = starter.description;
    changes.push("description → the starter's");
  }
  const goneMeta = [];
  for (const key of TOOLING_META) {
    if (key in data && same(data[key], legacy[key])) {
      delete data[key];
      goneMeta.push(key);
    }
  }
  if (goneMeta.length)
    changes.push(`removed the tooling's ${goneMeta.join(', ')}`);

  // Scripts: the starter's, then the author's own, in the author's order.
  const courseScripts = isPlainObject(course.scripts) ? course.scripts : {};
  const legacyScripts = legacy.scripts || {};
  const starterScripts = starter.scripts || {};
  const scripts = { ...starterScripts };
  const dropped = [];
  for (const [name, command] of Object.entries(courseScripts)) {
    const legacyCommand = legacyScripts[name];
    const edited =
      legacyCommand !== undefined &&
      command !== legacyCommand &&
      command !== starterScripts[name];
    if (name in starterScripts) {
      // Also a script of the author's own under a name only the starter
      // has (`preview`), which 1.x never had a command for.
      if (command !== legacyCommand && command !== starterScripts[name]) {
        notes.push(
          `package.json scripts.${name}: your command "${command}" is ` +
            `replaced by the starter's "${starterScripts[name]}"`,
        );
      }
      continue;
    }
    if (legacyCommand !== undefined) {
      dropped.push(name);
      if (edited) {
        notes.push(
          `package.json scripts.${name}: you had changed this 1.x script to ` +
            `"${command}"; it is removed with the tooling`,
        );
      }
      continue;
    }
    scripts[name] = command;
    if (/cli\/index\.js|update-from-upstream/.test(String(command))) {
      notes.push(
        `package.json scripts.${name} is yours and runs "${command}", ` +
          'which no longer exists: npx coursewright <command> runs the CLI now',
      );
    }
  }
  if (!same(courseScripts, scripts)) {
    data.scripts = scripts;
    changes.push(
      `scripts: the starter's ${Object.keys(starterScripts).length}` +
        (dropped.length ? `; removed 1.x's ${dropped.join(', ')}` : ''),
    );
  }

  // Dependencies.
  const legacyRange = {};
  for (const kind of DEPENDENCY_KINDS) {
    Object.assign(legacyRange, legacy[kind] || {});
  }
  const courseRange = {};
  for (const kind of DEPENDENCY_KINDS) {
    if (isPlainObject(course[kind])) Object.assign(courseRange, course[kind]);
  }
  const removedDeps = [];
  const result = {};
  for (const kind of DEPENDENCY_KINDS) {
    result[kind] = {};
    if (!isPlainObject(course[kind])) continue;
    for (const [name, range] of Object.entries(course[kind])) {
      const tooling = name in legacyRange;
      if (tooling && !(name === 'clsx' && keepClsx)) {
        removedDeps.push(name);
        continue;
      }
      result[kind][name] = range;
    }
  }
  const fromStarter = [];
  for (const kind of DEPENDENCY_KINDS) {
    for (const [name, range] of Object.entries(starter[kind] || {})) {
      const authors =
        name in courseRange && courseRange[name] !== legacyRange[name]
          ? courseRange[name]
          : undefined;
      const wanted =
        name === 'coursewright' ? `^${version}` : (authors ?? range);
      for (const other of DEPENDENCY_KINDS) delete result[other][name];
      result[kind][name] = wanted;
      fromStarter.push(name);
      const index = removedDeps.indexOf(name);
      if (index !== -1) removedDeps.splice(index, 1);
    }
  }
  for (const kind of DEPENDENCY_KINDS) {
    const sortedDeps = Object.fromEntries(
      Object.keys(result[kind])
        .sort()
        .map((name) => [name, result[kind][name]]),
    );
    if (Object.keys(sortedDeps).length === 0) {
      delete data[kind];
    } else {
      data[kind] = sortedDeps;
    }
  }
  if (removedDeps.length) {
    changes.push(
      `removed the tooling's dependencies: ${removedDeps.sort().join(', ')}`,
    );
  }
  const depsChanged = DEPENDENCY_KINDS.some(
    (kind) => !same(course[kind], data[kind]),
  );
  if (depsChanged) {
    changes.push(`dependencies from the starter: ${fromStarter.join(', ')}`);
  }
  if (keepClsx && 'clsx' in courseRange) {
    notes.push('clsx stays a dependency: your own code imports it');
  }

  // Engines.
  const engines = {
    ...(isPlainObject(course.engines) ? course.engines : {}),
    ...(starter.engines || {}),
  };
  if (!same(course.engines, engines)) {
    data.engines = engines;
    changes.push(`engines.node ${starter.engines.node}`);
  }

  return { data, changes, notes };
}

module.exports = { migratePackageJson, packageNameFor };
