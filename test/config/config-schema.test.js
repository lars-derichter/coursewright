const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const { createRequire } = require('module');
const path = require('path');
const yaml = require('js-yaml');

const ROOT = path.resolve(__dirname, '..', '..');
const SCHEMA_FILE = path.join(ROOT, 'schemas', 'course.config.schema.json');
const schema = JSON.parse(fs.readFileSync(SCHEMA_FILE, 'utf8'));
const { KEYWORDS, readSettings } = require('../../lib/config/config-schema');
const { LABEL_SETS } = require('../../lib/config/labels');
const { LICENSES } = require('../../lib/config/footer');
const {
  DEFAULT_CHECK_LINK_ROOTS,
  DEFAULT_EXPORT_STYLE,
  DEFAULT_FOOTER_TEXT,
  DEFAULT_THEME_NAME,
} = require('../../lib/config/course-config');

/** What an author reads for a config: one line per problem. */
function problems(source) {
  return readSettings(yaml.load(source)).problems.map((p) => p.message);
}

/**
 * The validator an editor stands for here: the JSON Schema implementation
 * ESLint brings along, which reads the draft the schema is written in.
 */
function standardValidator() {
  const Ajv = createRequire(require.resolve('eslint/package.json'))('ajv');
  return new Ajv({ allErrors: true }).compile(schema);
}

/** One config per rule, and whether it is right. */
const CONFIGS = [
  ['title: Loops', true],
  ['title: 2026', true],
  ['title:', true],
  ['title: ""', false],
  ['title: [a]', false],
  ['title: true', false],
  ['titel: Loops', false],
  ['tagline: ""', true],
  ['language: NL', true],
  ['language: fr', false],
  ['language: [en]', false],
  ['theme: sources/theme.css', true],
  ['theme: {}', false],
  ['export:', true],
  ['export: { style: generic, number_headings: true }', true],
  ['export: { number_headings: "true" }', false],
  ['export: { stile: generic }', false],
  ['export: generic', false],
  ['footer: { text: "", license: cc-by-4.0, credit: false }', true],
  ['footer: { license: none }', true],
  ['footer: { license: CC-BY }', false],
  ['footer: { credit: no thanks }', false],
  ['markdown: { mdx: 1 }', false],
  ['markdown: { mdx: false }', true],
  ['checks: { links: { roots: [course, games] }, extra: [a, b --c] }', true],
  ['checks: { links: { roots: [] } }', false],
  ['checks: { links: { roots: course } }', false],
  ['checks: { links: { root: [course] } }', false],
  ['checks: { extra: [check] }', false],
  ['checks: { extra: [npm run check] }', false],
  ['checks: { extra: [check-links] }', true],
  ['checks: { extra: [a, ""] }', false],
  ['commands: [scripts/a.js]', true],
  ['commands: scripts/a.js', false],
  ['commands: [{ a: 1 }]', false],
  ['labels: { alerts: { note: Info } }', true],
  ['labels: { alerts: }', true],
  ['labels: { alerts: { nota: Info } }', false],
  ['labels: { alert: { note: Info } }', false],
  ['labels: { alerts: { note: 3 } }', false],
  ['labels: [a]', false],
];

describe('the schema of course.config.yml', () => {
  it('knows every label, language, licence and default the code has', () => {
    const { properties } = schema;
    const labels = properties.labels.properties;
    assert.deepEqual(
      Object.fromEntries(
        Object.entries(labels).map(([group, entry]) => [
          group,
          Object.fromEntries(
            Object.entries(entry.properties).map(([k, v]) => [k, v.default]),
          ),
        ]),
      ),
      LABEL_SETS.en,
    );
    const footer = properties.footer.properties;
    assert.deepEqual(
      properties.language.anyOf[0].enum,
      Object.keys(LABEL_SETS),
    );
    assert.deepEqual(footer.license.anyOf[0].enum, [
      ...Object.keys(LICENSES),
      'none',
    ]);
    // The spelling of a closed value is free, as it is for the code.
    for (const { anyOf } of [properties.language, footer.license]) {
      const pattern = new RegExp(anyOf[2].pattern);
      for (const id of anyOf[0].enum) {
        assert.match(` ${id.toLowerCase()} `, pattern);
        assert.match(id.toUpperCase(), pattern);
      }
      assert.doesNotMatch('xx', pattern);
    }
    assert.deepEqual(
      {
        theme: properties.theme.default,
        style: properties.export.properties.style.default,
        roots: properties.checks.properties.links.properties.roots.default,
        text: footer.text.default,
      },
      {
        theme: DEFAULT_THEME_NAME,
        style: DEFAULT_EXPORT_STYLE,
        roots: [...DEFAULT_CHECK_LINK_ROOTS],
        text: DEFAULT_FOOTER_TEXT,
      },
    );
  });

  it('says the same to an editor as to `validate`, for every rule', () => {
    const validate = standardValidator();
    for (const [source, right] of CONFIGS) {
      const data = yaml.load(source);
      assert.equal(validate(data), right, `the editor on: ${source}`);
      assert.equal(
        problems(source).length === 0,
        right,
        `validate on: ${source}`,
      );
    }
  });

  it('uses no keyword the check does not read', () => {
    const known = new Set([...KEYWORDS.read, ...KEYWORDS.shown]);
    const unread = [];
    const walk = (node) => {
      unread.push(...Object.keys(node).filter((key) => !known.has(key)));
      const children = Object.values(node.properties || {});
      children.push(...(node.anyOf || []));
      if (node.items) children.push(node.items);
      children.forEach(walk);
    };
    walk(schema);
    assert.deepEqual(unread, []);
  });

  it('is what the starter points an editor at, and ships in the package', () => {
    const config = fs.readFileSync(
      path.join(ROOT, 'starter', 'course.config.yml'),
      'utf8',
    );
    const match = config.match(/^# yaml-language-server: \$schema=(\S+)$/m);
    assert.ok(match, 'no $schema line in starter/course.config.yml');
    const inPackage = match[1].replace(/^node_modules\/coursewright\//, '');
    assert.notEqual(inPackage, match[1]);
    assert.equal(path.join(ROOT, inPackage), SCHEMA_FILE);
    const { files } = require('../../package.json');
    assert.ok(files.includes('schemas/'));
    assert.deepEqual(problems(config), []);
  });

  it('accepts the commented examples of the starter when they are taken up', () => {
    const config = fs
      .readFileSync(path.join(ROOT, 'starter', 'course.config.yml'), 'utf8')
      .split('\n');
    // From `# labels:` to the end is one commented block.
    const labels = config
      .slice(config.indexOf('# labels:'))
      .map((line) => line.replace(/^# ?/, ''))
      .join('\n');
    assert.deepEqual(problems(labels), []);
    assert.ok(yaml.load(labels).labels.site.credit);
  });
});

describe('what an author is told about a setting', () => {
  it('names the key, and the one it was probably meant to be', () => {
    assert.deepEqual(problems('titel: Loops'), [
      'unknown key "titel". Did you mean "title"?',
    ]);
    assert.deepEqual(problems('Title: Loops'), [
      'unknown key "Title". Did you mean "title"?',
    ]);
    assert.deepEqual(problems('export: { stile: generic }'), [
      'unknown key "export.stile". Did you mean "export.style"?',
    ]);
    assert.deepEqual(problems('checks: { links: { root: [course] } }'), [
      'unknown key "checks.links.root". Did you mean "checks.links.roots"?',
    ]);
    assert.deepEqual(problems('labels: { alerts: { warnings: X } }'), [
      'unknown key "labels.alerts.warnings". Did you mean "labels.alerts.warning"?',
    ]);
  });

  it('finds a key that sits at the wrong level', () => {
    assert.deepEqual(problems('number_headings: true'), [
      'unknown key "number_headings". Did you mean "export.number_headings"?',
    ]);
    assert.deepEqual(problems('export: { theme: github }'), [
      'unknown key "export.theme". Did you mean "theme"?',
    ]);
    assert.deepEqual(problems('license: none'), [
      'unknown key "license". Did you mean "footer.license"?',
    ]);
  });

  it('lists what there is when nothing is close', () => {
    assert.deepEqual(problems('export: { paper: a4 }'), [
      'unknown key "export.paper". The keys here are: style, number_headings.',
    ]);
    assert.deepEqual(problems('constructor: 1\n__proto__x: 1').length, 2);
  });

  it('says what a value has to be', () => {
    assert.deepEqual(problems('language: fr'), [
      '"language": "fr" is not one of: en, nl.',
    ]);
    assert.deepEqual(problems('language: { a: 1 }'), [
      '"language": expected one of: en, nl.',
    ]);
    assert.deepEqual(problems('footer: { license: CC-BY-SA }'), [
      '"footer.license": "CC-BY-SA" is not one of: CC-BY-4.0, CC-BY-SA-4.0, CC-BY-NC-4.0, CC-BY-NC-SA-4.0, CC-BY-ND-4.0, CC-BY-NC-ND-4.0, CC0-1.0, none. Did you mean "CC-BY-SA-4.0"?',
    ]);
    assert.deepEqual(problems('export: generic'), [
      '"export": expected a mapping of keys.',
    ]);
    assert.deepEqual(problems('export: { number_headings: "true" }'), [
      '"export.number_headings": expected true or false, without quotes.',
    ]);
    assert.deepEqual(problems('commands: scripts/a.js'), [
      '"commands": expected a list.',
    ]);
    assert.deepEqual(problems('title: ""'), ['"title": it is empty.']);
    assert.deepEqual(problems('title: true'), [
      '"title": expected text. Put the value in quotes.',
    ]);
    assert.deepEqual(problems('title: [a]'), ['"title": expected text.']);
    assert.deepEqual(problems('checks: { links: { roots: [] } }'), [
      '"checks.links.roots": the list is empty.',
    ]);
    assert.deepEqual(problems('commands: [a.js, { x: 1 }, ""]'), [
      '"commands", entry 2: expected text.',
      '"commands", entry 3: it is empty.',
    ]);
  });

  it('says why check is no extra check', () => {
    assert.deepEqual(problems('checks: { extra: [a, npm run check] }'), [
      '"checks.extra", entry 2: "npm run check" is the command that runs this list, so it would start itself again without end. Remove the line.',
    ]);
  });
});
