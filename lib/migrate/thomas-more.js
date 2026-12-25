const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const { loadYaml } = require('../load-yaml');

/**
 * Upgrade code: delete this file and its registration line in
 * `cli/migrate.js` from version 3.0.0 on, or with `migrate` itself if that
 * goes first. Nothing else may require it (`test/migrate/thomas-more.test.js`
 * holds that).
 *
 * Up to 2.0.0-beta.1 Coursewright shipped a Thomas More theme and export
 * style, `theme: thomas-more` and `export.style: thomas-more`; from 2.0.0 they
 * are the package coursewright-thomas-more, and a course holds them as a theme
 * file and a style folder of its own. A 1.x course has them among the tooling
 * the migration removes, so for one that names them this step keeps its copy
 * (edits and all) in `sources/thomas-more/`, as that package's README lays the
 * folder out, and points the two keys of `course.config.yml` at it.
 *
 * @param {object} context
 * @param {string} context.root       - The course.
 * @param {object} context.plan       - The migration plan, which this extends.
 */

const NAME = 'thomas-more';
const CONFIG = 'course.config.yml';
const THEME_FROM = `src/css/themes/${NAME}.css`;
const STYLE_FROM = `export-styles/${NAME}`;
const THEME_TO = `sources/${NAME}/theme.css`;
const STYLE_TO = `sources/${NAME}/export-style`;

module.exports = function keepThomasMore({ root, plan }) {
  const configText = readText(root, CONFIG);
  if (configText === null) return;
  let config;
  try {
    config = loadYaml(configText);
  } catch {
    return;
  }
  if (!config || typeof config !== 'object') return;
  const style = config.export && config.export.style;
  // The run that goes on from an interrupted one finds the keys rewritten
  // already, and may find the tooling gone from the tree; git holds it as it
  // was.
  const resume = Boolean(plan.resume);
  const theme = isName(config.theme) || (resume && config.theme === THEME_TO);
  const exportStyle = isName(style) || (resume && style === STYLE_TO);
  if (!theme && !exportStyle) return;

  const fromHead = resume && plan.git.repository;
  const carried = [];
  if (theme) carried.push(...carry(root, [THEME_FROM], THEME_TO, fromHead));
  if (exportStyle) {
    const keys = listUnder(root, STYLE_FROM, fromHead);
    carried.push(...carry(root, keys, STYLE_TO, fromHead));
  }
  const taken = carried.filter((entry) => entry.differs);
  if (taken.length && !resume) {
    plan.notes.push(
      `course.config.yml names the Thomas More theme or export style, which ` +
        'Coursewright 2 no longer ships, and the files that would keep them ' +
        `are yours already: ${taken.map((entry) => entry.to).join(', ')}. ` +
        'Nothing of them was kept: copy src/css/themes/thomas-more.css and ' +
        'export-styles/thomas-more/ out of git before you commit, and name ' +
        'them by their path in course.config.yml.',
    );
    return;
  }
  const from = new Set(carried.map((entry) => entry.from));
  for (const entry of carried) plan.carried.push(entry.to);
  plan.write.push(
    ...carried
      .filter((entry) => !entry.current)
      .map((entry) => ({
        key: entry.to,
        content: entry.content,
        label: 'add',
      })),
  );
  // Kept whole, so nothing of them is left to port by hand.
  plan.port = plan.port.filter((entry) => !from.has(entry.key));

  const keptTheme = carried.some((entry) => entry.from === THEME_FROM);
  const keptStyle = carried.some((entry) => entry.from !== THEME_FROM);
  let text = configText;
  if (keptTheme && isName(config.theme)) text = rewriteTheme(text);
  if (keptStyle && isName(style)) text = rewriteStyle(text);
  plan.carried.push(CONFIG);
  if (text !== configText) {
    plan.write.push({
      key: CONFIG,
      content: text,
      label: 'update',
      detail: 'the theme and export style named by their path',
    });
  }

  const kept = [
    keptTheme && `theme as ${THEME_TO}`,
    keptStyle && `export style as ${STYLE_TO}/`,
  ].filter(Boolean);
  if (!kept.length) return;
  const after = text === configText ? null : safeLoad(text);
  const named =
    after &&
    (!keptTheme || after.theme === THEME_TO) &&
    (!keptStyle || (after.export && after.export.style === STYLE_TO));
  plan.notes.push(
    `Kept the Thomas More ${kept.join(' and ')}, which Coursewright 2 no ` +
      'longer ships, ' +
      (named || text === configText
        ? 'and course.config.yml names them by their path.'
        : `but could not rewrite course.config.yml: set theme: ${THEME_TO} ` +
          `and export.style: ${STYLE_TO} in it.`) +
      ' The package coursewright-thomas-more holds the current version.',
  );
};

/** The bare name of the built-in 1.x shipped. */
function isName(value) {
  return value === NAME;
}

function readText(root, key) {
  try {
    return fs.readFileSync(path.join(root, ...key.split('/')), 'utf8');
  } catch {
    return null;
  }
}

function safeLoad(text) {
  try {
    return loadYaml(text);
  } catch {
    return null;
  }
}

function gitOut(root, args, encoding) {
  const result = spawnSync('git', ['--no-optional-locks', ...args], {
    cwd: root,
    encoding,
    maxBuffer: 64 * 1024 * 1024,
  });
  return !result.error && result.status === 0 ? result.stdout : null;
}

/** The files under `folder`, in the tree and, when asked, in HEAD. */
function listUnder(root, folder, fromHead) {
  const keys = new Set();
  const walk = (dir, prefix) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const dirent of entries) {
      const key = `${prefix}/${dirent.name}`;
      if (dirent.isDirectory()) walk(path.join(dir, dirent.name), key);
      else if (dirent.isFile()) keys.add(key);
    }
  };
  walk(path.join(root, ...folder.split('/')), folder);
  if (fromHead) {
    const out = gitOut(
      root,
      ['ls-tree', '-r', '--name-only', 'HEAD', '--', folder],
      'utf8',
    );
    for (const line of (out || '').split('\n')) if (line) keys.add(line);
  }
  return [...keys].sort();
}

/**
 * Each of `keys` as the file it becomes below `to`: its content from the
 * tree, or from HEAD when asked and the tree no longer has it, and whether
 * the file there already holds it.
 */
function carry(root, keys, to, fromHead) {
  const out = [];
  for (const key of keys) {
    const file = path.join(root, ...key.split('/'));
    let content = null;
    try {
      if (fs.lstatSync(file).isFile()) content = fs.readFileSync(file);
    } catch {
      if (fromHead) {
        content = gitOut(root, ['show', `HEAD:./${key}`], 'buffer');
      }
    }
    if (content === null) continue;
    const target =
      keys.length === 1 && key === THEME_FROM
        ? to
        : `${to}${key.slice(STYLE_FROM.length)}`;
    let current = false;
    let differs = false;
    try {
      current = fs
        .readFileSync(path.join(root, ...target.split('/')))
        .equals(content);
      differs = !current;
    } catch {
      // Not there yet.
    }
    out.push({ from: key, to: target, content, current, differs });
  }
  return out;
}

/** `theme: thomas-more` at the top level, comment and quotes allowed. */
function rewriteTheme(text) {
  return text.replace(
    /^theme:([ \t]*)(['"]?)thomas-more\2([ \t]*(?:#[^\r\n]*)?\r?)$/m,
    `theme:$1${THEME_TO}$3`,
  );
}

/** `style: thomas-more` in the block below `export:`. */
function rewriteStyle(text) {
  const lines = text.split('\n');
  let inExport = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^export:[ \t]*(#.*)?\r?$/.test(line)) {
      inExport = true;
      continue;
    }
    if (inExport && /^\S/.test(line) && !/^#/.test(line)) inExport = false;
    if (!inExport) continue;
    const match = line.match(
      /^([ \t]+style:[ \t]*)(['"]?)thomas-more\2([ \t]*(?:#[^\r\n]*)?\r?)$/,
    );
    if (match) {
      lines[i] = `${match[1]}${STYLE_TO}${match[3]}`;
      break;
    }
  }
  return lines.join('\n');
}
