const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { slugify } = require('../../lib/convert/slug');
const { toSlug } = require('../../cli/module-utils');
const { toFileName, toFileSlug, toFolderName } = require('../../cli/naming');

/** A title, and the name every command makes of it. */
const NAMES = [
  ['Évaluation finale', 'evaluation-finale'],
  ['Oefening één', 'oefening-een'],
  ['Één inleiding', 'een-inleiding'],
  ['Coördinatie en reünie', 'coordinatie-en-reunie'],
  ['Çà et là: naïveté', 'ca-et-la-naivete'],
  ['Straße', 'strasse'],
  ['GROẞ', 'gross'],
  ['Curriculum vitæ', 'curriculum-vitae'],
  ['Œuvre', 'oeuvre'],
  ['Smørrebrød', 'smorrebrod'],
  ['Łódź', 'lodz'],
  ['Đorđe', 'dorde'],
  ['Þórður', 'thordur'],
  ['Işık', 'isik'],
  ['m² per ½ uur', 'm2-per-1-2-uur'],
  ['Java™ basics', 'java-basics'],
  ['What’s new…', 'what-s-new'],
  ['My New Module', 'my-new-module'],
];

describe('the name made of a title', () => {
  for (const [title, slug] of NAMES) {
    it(`"${title}" is ${slug}`, () => {
      assert.equal(slugify(title), slug);
    });
  }

  it('is the same however the accent is encoded', () => {
    // macOS hands over a decomposed name, a keyboard a composed one.
    assert.equal('Één'.normalize('NFC').length, 3);
    assert.equal(slugify('Één'.normalize('NFC')), 'een');
    assert.equal(slugify('Één'.normalize('NFD')), 'een');
  });

  it('is empty when nothing of the title can be written in a name', () => {
    assert.equal(slugify('🎓'), '');
    assert.equal(slugify('数据结构'), '');
    assert.equal(slugify('--- ... ---'), '');
  });

  it('is what every command, the pull and the export go by', () => {
    for (const [title, slug] of NAMES) {
      assert.equal(toSlug(title), slug);
      assert.equal(toFolderName(title, 2), `02-${slug}`);
      assert.equal(toFileName(title, 2), `02-${slug}.md`);
    }
  });

  it('keeps the extension of a file, and one stem for one name', () => {
    assert.equal(toFileSlug('Één schema.PDF'), 'een-schema.pdf');
    assert.equal(toFileSlug('Straße.tar.gz'), 'strasse.tar.gz');
    // An ellipsis is no dot: it must not lengthen the extension.
    assert.equal(toFileSlug('Wait….pdf'), 'wait-.pdf');
  });

  it('falls back when a pull has nothing to make a name of', () => {
    assert.equal(toFolderName('数据结构', 3, 'module'), '03-module');
    assert.equal(toFileName('🎓', 3, 'page'), '03-page.md');
    assert.equal(toFileSlug('数据.pdf', 'file-12'), 'file-12.pdf');
    assert.equal(toFileSlug('数据', 'file-12'), 'file-12');
    assert.equal(toFileSlug('数据.tar.gz', 'file-12'), 'file-12.tar.gz');
    assert.equal(toFileSlug('..', 'file-12'), 'file-12');
    assert.equal(toFileSlug('.htaccess', 'file-12'), '.htaccess');
    assert.equal(toFileName('Één', 3, 'page'), '03-een.md');
  });
});

/**
 * There were three copies of the rule, and only the export's kept an accented
 * letter. A new one is a line that turns everything but plain letters and
 * digits into hyphens.
 */
it('is made by no other file', () => {
  const root = path.join(__dirname, '..', '..');
  const other = [
    // An anchor inside one export, made of a path and never of a title.
    path.join('lib', 'export', 'assemble.js'),
    // A name for npm, which allows more; its letters come from plainLetters.
    path.join('lib', 'migrate', 'package-json.js'),
  ];
  const copies = [];
  for (const folder of ['cli', 'lib', 'src', 'scripts', 'vscode']) {
    for (const name of fs.readdirSync(path.join(root, folder), {
      recursive: true,
    })) {
      const relative = path.join(folder, name);
      if (!name.endsWith('.js') || relative.includes('node_modules')) continue;
      const text = fs.readFileSync(path.join(root, relative), 'utf8');
      if (/a-z0-9[^\]\n]*\]\+\/[giu]*,\s*'-'/.test(text)) copies.push(relative);
    }
  }
  assert.deepEqual(copies.sort(), other);
});
