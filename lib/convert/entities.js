/**
 * Escape a string for use in HTML: inside a double-quoted attribute value, or
 * as element content.
 *
 * Every outside value `markdown-to-html.js` interpolates into the HTML goes
 * through here,
 * the ones that cannot contain a special character included. The rule is worth
 * more than the bytes it saves: "did I escape this one?" is a judgement call
 * that has to be made again at every edit and was already answered wrong three
 * times — a link href and an image src went out raw for as long as the
 * resolvers have existed, so a file named `say"cheese.png` closed the attribute
 * early and the pull read the truncated URL back as the author's new intent,
 * and the alert title went out raw for as long as titles have been
 * configurable, so a `labels:` override holding a `<` opened a tag in the
 * Canvas page that the next pull silently dropped.
 *
 * `&`, `"`, `<` and `>` only. Single quotes are left alone because no attribute
 * written there is delimited with one — a `'` inside a double-quoted value is an
 * ordinary character, and escaping it would only make the URLs harder to read
 * in a Canvas page's source.
 *
 * One escaper covers both positions rather than two. Element content only needs
 * `&`, `<` and `>`, so the attribute set is a superset of it, and the extra
 * `&quot;` renders as the `"` the author wrote. Splitting the two would buy a
 * literal quote in the page source and cost the thing that makes this work: a
 * rule with no per-site choice in it.
 *
 * A value that came out of a markdown token has to be decoded before it gets
 * here — see decodeSourceEntities below for marked's half of that contract.
 * Escaping alone would encode the `&` of an entity the author had already
 * written, which is how `&amp;` becomes `&amp;amp;`.
 *
 * The pull-side regexes over raw HTML are unaffected by any of this:
 * `downloadReferencedFiles` in lib/sync/local-write.js matches
 * `/courses/<id>/files/<id>`, all digits and slashes, which is upstream of the
 * `?` where an escapable character can first appear.
 */
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** The five characters an HTML escaper encodes, by entity name. */
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** One of those five, or a numeric reference. Nothing else is an entity here. */
const SOURCE_ENTITY =
  /&(?:(amp|lt|gt|quot|apos)|#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6}));/g;

/**
 * Decode the HTML entities in a value marked hands over as raw source text — a
 * link or image destination, an image's alt text, either one's title — as
 * CommonMark reads them, so the escape that follows re-encodes rather than
 * doubles up.
 *
 * This exists because of marked's contract: the renderer is handed those as
 * **raw source text**, entities undecoded, so the token for
 * `[x](https://e.com/?a=1&amp;b=2)` is the literal string `…?a=1&amp;b=2`.
 * Marked's own renderers interpolate that verbatim and rely on the HTML parser
 * to do the decoding — which is why they can get away without escaping, and
 * why escaping without decoding first is wrong: `&amp;` would go out as
 * `&amp;amp;` and Canvas would serve a query parameter literally named `amp;b`.
 * Decode then escape leaves both spellings of the author's URL — `?a=1&b=2` and
 * `?a=1&amp;b=2` — as the one attribute value Canvas resolves to `?a=1&b=2`.
 * The same holds one field over: `![a &amp; b]` is an ampersand between two
 * words, and undecoded it reached the reader as the six characters `&amp;`.
 *
 * Scope: the five characters an escaper encodes, plus numeric references. Those
 * are the forms a URL copied out of HTML source carries, and they are exactly
 * what escapeHtml can produce, so escape ∘ decode is stable over its own
 * output. The other ~2200 HTML5 named entities are left alone deliberately:
 * decoding them needs a table this project would have to take a dependency for,
 * and leaving one as literal text is the harmless direction — the characters
 * the author typed are the characters Canvas serves.
 *
 * For a destination the decode happens at the point of emission, on the
 * pass-through path only. A resolver is still handed, and still looks up, the
 * raw source text: that is the same string `extractFileReferences`
 * (lib/convert/link-resolver.js) keys the upload on, and the two have to agree
 * on what a file is called. What a resolver hands back is not source text at
 * all — `canvasItemUrl` and the `canvas_url` of a sync row assemble it out of
 * ids from `.canvas-sync.json` — so there is no encoding there to undo, and
 * running a decode over it would be a category error: it would rewrite a URL
 * whose path genuinely contains the characters `&amp;`, and a literal `&` in a
 * future verifier URL needs escaping rather than decoding anyway. No resolver
 * is ever handed an alt text or a title, so those are decoded unconditionally.
 *
 * @param {string} str - A destination, alt text or title, as marked hands it
 *   over.
 * @returns {string} The same value with those entities resolved.
 */
function decodeSourceEntities(str) {
  return String(str).replace(SOURCE_ENTITY, (match, name, decimal, hex) => {
    if (name) return NAMED_ENTITIES[name];
    const code = Number.parseInt(decimal || hex, decimal ? 10 : 16);
    // A code point that is not one — a lone surrogate, past the last plane,
    // or NUL — stays literal rather than throwing or being written out.
    if (code <= 0 || code > 0x10ffff) return match;
    if (code >= 0xd800 && code <= 0xdfff) return match;
    return String.fromCodePoint(code);
  });
}

module.exports = { decodeSourceEntities, escapeHtml };
