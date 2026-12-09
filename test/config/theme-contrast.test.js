const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { ALERT_KINDS, parseTokens } = require('../../lib/config/theme');

const THEMES_DIR = path.join(__dirname, '..', '..', 'src', 'css', 'themes');

/** WCAG 2.2 relative luminance of a #rgb or #rrggbb colour. */
function luminance(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const [r, g, b] = [0, 2, 4].map((i) => {
    const v = parseInt(h.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The text/background pairs the site, Canvas and the PDF actually draw. All at
 * 4.5:1, the WCAG AA threshold for body-size text. Alert titles too: on the
 * site they are bold and large enough for 3:1, but Canvas renders them at body
 * weight and 1.2em, which is not large text.
 */
function pairs(tokens) {
  const list = [
    ['fg on surface', tokens.fg, tokens.surface],
    ['link on surface', tokens.link, tokens.surface],
    [
      'link on surface-subtle (active sidebar)',
      tokens.link,
      tokens['surface-subtle'],
    ],
  ];
  for (const kind of ALERT_KINDS) {
    const title = tokens[`alert-${kind}-title`] || tokens[`alert-${kind}-fg`];
    list.push([`${kind} alert title`, title, tokens[`alert-${kind}-bg`]]);
  }
  return list;
}

describe('shipped theme contrast', () => {
  const themes = fs.readdirSync(THEMES_DIR).filter((f) => f.endsWith('.css'));

  it('finds the shipped themes', () => {
    assert.ok(themes.includes('github.css'));
    assert.ok(themes.includes('thomas-more.css'));
  });

  for (const file of themes) {
    it(`${file} keeps every text colour at 4.5:1`, () => {
      const tokens = parseTokens(
        fs.readFileSync(path.join(THEMES_DIR, file), 'utf8'),
      );
      const failures = [];
      for (const [what, fg, bg] of pairs(tokens)) {
        assert.ok(fg && bg, `${file}: ${what} has no colour`);
        const ratio = contrast(fg, bg);
        if (ratio < 4.5) {
          failures.push(`${what}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1`);
        }
      }
      assert.deepEqual(failures, [], `${file}\n${failures.join('\n')}`);
    });
  }

  it('measures the WCAG reference pair', () => {
    assert.equal(contrast('#000000', '#ffffff').toFixed(0), '21');
    assert.equal(contrast('#fa6432', '#ffffff').toFixed(2), '3.03');
  });
});
