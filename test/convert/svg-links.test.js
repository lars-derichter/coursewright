const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  linkedPicture,
  machineNote,
  machinePath,
} = require('../../lib/convert/svg-links');
const { CASES, svg } = require('../helpers/svg-links');

const FILE = '01-mod/_files/drawing.svg';

describe('what an SVG links to', () => {
  for (const { name, svg: drawing, machine, linked } of CASES) {
    it(name.replace(/\s+/g, ' '), () => {
      assert.equal(machinePath(drawing, FILE)?.address ?? null, machine);
      assert.equal(linkedPicture(drawing), linked);
    });
  }

  it('leaves what an animation goes through to the check of a link', () => {
    const drawing = svg(
      '<use href="#a"><animate attributeName="href" values="/Users/a/b.svg;#a"/></use>',
    );
    assert.deepEqual(machinePath(drawing, FILE), {
      address: '/Users/a/b.svg',
      fromRoot: true,
      element: 'animate',
    });
    assert.equal(machineNote(drawing, FILE), null);
    // But for a `url()` in it, of a `fill` say.
    assert.equal(
      machineNote(svg('<set to="url(/Users/a/b.svg#c)"/>'), FILE)?.address,
      '/Users/a/b.svg#c',
    );
  });

  it('says whether the path starts at the root of a disk', () => {
    const fromRoot = (address, file = FILE) =>
      machinePath(svg(`<image href="${address}"/>`), file)?.fromRoot;
    assert.equal(fromRoot('/Users/photo.png'), true);
    assert.equal(fromRoot('../../../photo.png'), false);
    // The folder of the drawing decides how far up `course/` is.
    assert.equal(fromRoot('../photo.png', 'drawing.svg'), false);
    assert.equal(fromRoot('../photo.png', '_files/drawing.svg'), undefined);
  });

  it('says which element the address stands on, for the advice that fits it', () => {
    const on = (drawing) => machinePath(drawing, FILE)?.element;
    assert.equal(on(svg('<image href="/Users/photo.png"/>')), 'image');
    assert.equal(on(svg('<svg:use xlink:href="/Users/a.svg#b"/>')), 'use');
    assert.equal(on(svg('<a href="file:///Users/notes.pdf"/>')), 'a');
    assert.equal(
      on(`<?xml-stylesheet href="/Users/someone/a.css"?>\n${svg('')}`),
      '?xml-stylesheet',
    );
  });
});

describe('a path a drawing program notes in an SVG', () => {
  const inkscape = (attributes) =>
    '<svg xmlns="http://www.w3.org/2000/svg" ' +
    'xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" ' +
    'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ' +
    `width="9" height="9"><path d="M0 0h9" ${attributes}/></svg>`;

  it('is found in an attribute that is no href', () => {
    for (const [attribute, address, where] of [
      // As Inkscape writes them: where the picture was, where the document
      // was, and where the last export went.
      [
        'sodipodi:absref="/Users/someone/photo.png"',
        '/Users/someone/photo.png',
        'sodipodi:absref',
      ],
      [
        'sodipodi:docbase="/home/someone/drawings"',
        '/home/someone/drawings',
        'sodipodi:docbase',
      ],
      [
        "inkscape:export-filename='C:\\Users\\someone\\out.png'",
        'C:\\Users\\someone\\out.png',
        'inkscape:export-filename',
      ],
      [
        'inkscape:export-filename = "c:/Users/someone/out.png"',
        'c:/Users/someone/out.png',
        'inkscape:export-filename',
      ],
      [
        'data-source="\\\\server\\share\\a.ai"',
        '\\\\server\\share\\a.ai',
        'data-source',
      ],
      [
        'xml:base=" file:///Users/someone/ "',
        'file:///Users/someone/',
        'xml:base',
      ],
      [
        'data-a="1 > 0" data-b="&#47;Users/a&amp;b/c.png"',
        '/Users/a&b/c.png',
        'data-b',
      ],
    ]) {
      assert.deepEqual(
        machineNote(inkscape(attribute), FILE),
        { address, fromRoot: true, where: `\`${where}\`` },
        attribute,
      );
    }
  });

  it('is found in a url() of a style', () => {
    const FONT = 'file:///C:/Users/someone/Fonts/a.woff';
    for (const [body, address] of [
      [
        `<path style="fill:red;filter:url('/Users/someone/filters.svg#blur')"/>`,
        '/Users/someone/filters.svg#blur',
      ],
      [`<style>@font-face { font-family: A; src: url(${FONT}) }</style>`, FONT],
      [`<style><![CDATA[ @import url( "${FONT}" ); ]]></style>`, FONT],
      [
        `<svg:style xmlns:svg="http://www.w3.org/2000/svg">a { fill: URL(${FONT}) }</svg:style>`,
        FONT,
      ],
    ]) {
      assert.deepEqual(
        machineNote(
          `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`,
          FILE,
        ),
        { address, fromRoot: true, where: 'a `url()` of its styles' },
        body,
      );
    }
  });

  it('is found in an `@import` of a style that has no url()', () => {
    for (const [css, address] of [
      ['@import "/Users/someone/a.css";', '/Users/someone/a.css'],
      [
        "a { fill: red }\n@IMPORT 'C:\\Users\\someone\\a.css' screen;",
        'C:\\Users\\someone\\a.css',
      ],
      // As a program that writes XML may put the quotes.
      [
        '@import &quot;file:///Users/someone/a&amp;b.css&quot;;',
        'file:///Users/someone/a&b.css',
      ],
      ['<![CDATA[@import"/Users/someone/a.css";]]>', '/Users/someone/a.css'],
    ]) {
      assert.deepEqual(
        machineNote(
          `<svg xmlns="http://www.w3.org/2000/svg"><style>${css}</style></svg>`,
          FILE,
        ),
        { address, fromRoot: true, where: 'an `@import` of its styles' },
        css,
      );
    }
  });

  it('is found in a url() of an attribute that is a style of its own', () => {
    const GRADIENT = '/Users/someone/shapes.svg#a';
    for (const [name, value] of [
      ['fill', `url(${GRADIENT})`],
      ['filter', `url('${GRADIENT}') blur(2px)`],
      ['cursor', `url(&quot;${GRADIENT}&quot;), auto`],
      ['marker-end', `url( ${GRADIENT} )`],
    ]) {
      assert.deepEqual(
        machineNote(inkscape(`${name}="${value}"`), FILE),
        {
          address: GRADIENT,
          fromRoot: true,
          where: `a \`url()\` in \`${name}\``,
        },
        name,
      );
    }
  });

  it('is found in the document type, where an entity names a file', () => {
    const drawing = (type) =>
      `<?xml version="1.0"?>\n${type}\n<svg xmlns="http://www.w3.org/2000/svg">&x;</svg>`;
    for (const [type, address] of [
      [
        '<!DOCTYPE svg [<!ENTITY x SYSTEM "/Users/someone/logo.svg">]>',
        '/Users/someone/logo.svg',
      ],
      [
        `<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd" [
  <!ENTITY ns_svg "http://www.w3.org/2000/svg">
  <!ENTITY y "a > b ]">
  <!ENTITY x PUBLIC "-//A//B//EN" 'C:\\Users\\someone\\logo.svg'>
]>`,
        'C:\\Users\\someone\\logo.svg',
      ],
      // The folder in one entity, and the name behind it in the drawing.
      [
        '<!doctype svg [ <!ENTITY x "file:///Users/someone/"> ]>',
        'file:///Users/someone/',
      ],
      [
        '<!DOCTYPE svg SYSTEM "&#47;Users/someone/svg.dtd">',
        '/Users/someone/svg.dtd',
      ],
    ]) {
      assert.deepEqual(
        machineNote(drawing(type), FILE),
        {
          address,
          fromRoot: true,
          where: 'its document type (`<!DOCTYPE …>`)',
        },
        type,
      );
    }
  });

  it('is found where a relative path leads out of course/', () => {
    const OUT = '../../../sources/a';
    const type = (doctype) => `${doctype}${svg('')}`;
    for (const [drawing, address] of [
      [svg(`<style>a { fill: url(${OUT}.svg#g) }</style>`), `${OUT}.svg#g`],
      [svg(`<style>@import "${OUT}.css";</style>`), `${OUT}.css`],
      [svg(`<path style="fill:url('${OUT}.svg#g')"/>`), `${OUT}.svg#g`],
      [svg(`<path fill="url(${OUT}.svg#g)"/>`), `${OUT}.svg#g`],
      [svg(`<g xml:base="${OUT}/"/>`), `${OUT}/`],
      [svg(`<script src="..\\..\\..\\a.js"/>`), '..\\..\\..\\a.js'],
      [
        svg(`<foreignObject><object data="${OUT}.pdf"/></foreignObject>`),
        `${OUT}.pdf`,
      ],
      [type(`<!DOCTYPE svg [<!ENTITY x SYSTEM "${OUT}.svg">]>`), `${OUT}.svg`],
    ]) {
      const note = machineNote(drawing, FILE);
      assert.equal(note?.address, address, drawing);
      assert.equal(note.fromRoot, false);
      // From two folders up, the same address stays in `course/`.
      assert.equal(machineNote(drawing, `a/b/${FILE}`), null, drawing);
    }
  });

  it('is none where nothing names a folder of a disk', () => {
    for (const body of [
      '<path d="M0 0h9" sodipodi:docname="drawing.svg" inkscape:export-filename="../out.png"/>',
      // An address the drawing links to is `machinePath`'s to report.
      '<image href="/Users/someone/photo.png" xlink:href="/Users/someone/photo.png"/>',
      '<path style="fill:url(#gradient);filter:url(filters.svg#blur)"/>',
      '<path fill="url(#gradient)" filter="url(filters.svg#blur)"/>',
      '<style>a { fill: url(https://example.org/a.svg#g) } b { fill: url(//example.org/a) }</style>',
      '<style>@import "a.css"; @import "https://example.org/a.css";</style>',
      // No address in these, whatever they look like.
      '<path d="M0 0h9" data-a="../../../../a" inkscape:label="../../../../a"/>',
      '<text>../../../../a</text>',
      '<path id="/" class="/a" data-ratio="1/2" data-date="12/26/2026"/>',
      '<text>an absref="/Users/someone/photo.png" in words</text>',
      '<text>url(/Users/someone/photo.png) in words</text>',
      '<text>"/Users/someone/photo.png" in words</text>',
      '<text><![CDATA[<!DOCTYPE svg SYSTEM "/Users/someone/svg.dtd">]]></text>',
      `<image href="data:image/png;base64,${'/Users/a/'.repeat(2000)}"/>`,
      // Words that name no folder of a disk, in a comment and in the notes.
      '<!-- see https://example.org/home/someone/a, ../home/a/b and 1/2 -->',
      '<!-- <image href="/Users/photo.png"/> made 12/26/2026, ratio 16:/9 -->',
      '<metadata><dc:source>https://example.org/Users/someone/a</dc:source></metadata>',
      '<metadata><dc:format>image/svg+xml</dc:format></metadata>',
      // What a reader of the drawing is shown is the author's to write.
      '<title>/Users/someone/a title</title><desc>C:\\Users\\someone</desc>',
    ]) {
      assert.equal(
        machineNote(
          `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`,
          FILE,
        ),
        null,
        body.slice(0, 80),
      );
    }
  });

  it('is found in the words of a comment and of `<metadata>`', () => {
    // Nothing shows either, and both go along with the file as it is.
    for (const [body, address, where] of [
      [
        '<!-- Exported from /Users/someone/Documents/drawing.ai. -->',
        '/Users/someone/Documents/drawing.ai',
        'a comment',
      ],
      [
        '<!--\n  Generator: C:\\Users\\someone\\draw.exe\n-->',
        'C:\\Users\\someone\\draw.exe',
        'a comment',
      ],
      [
        '<!-- <path sodipodi:absref="/home/someone/photo.png"/> -->',
        '/home/someone/photo.png',
        'a comment',
      ],
      [
        '<metadata><rdf:RDF><cc:Work rdf:about=""><dc:source>file:///Users/someone/a&amp;b.sketch</dc:source></cc:Work></rdf:RDF></metadata>',
        'file:///Users/someone/a&b.sketch',
        'its `<metadata>`',
      ],
      [
        '<svg:metadata id="m">saved to \\\\server\\share\\a.ai, twice</svg:metadata>',
        '\\\\server\\share\\a.ai',
        'its `<metadata>`',
      ],
      [
        '<metadata>from /Volumes/Backup/drawings/a.svg</metadata>',
        '/Volumes/Backup/drawings/a.svg',
        'its `<metadata>`',
      ],
    ]) {
      assert.deepEqual(
        machineNote(
          `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`,
          FILE,
        ),
        { address, fromRoot: true, where },
        body,
      );
    }
    // An address in a tag comes first, and a comment last.
    assert.equal(
      machineNote(
        '<!-- /Users/someone/a/b --><svg><path sodipodi:absref="/Users/other/c.png"/></svg>',
        FILE,
      ).address,
      '/Users/other/c.png',
    );
  });

  it('is none in a document type that names no such folder', () => {
    for (const type of [
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">',
      '<!DOCTYPE svg [<!ENTITY x SYSTEM "logo.svg"><!ENTITY y "http://ns.adobe.com/a/">]>',
      '<!-- <!DOCTYPE svg SYSTEM "svg.dtd"> -->',
      '<!DOCTYPE svg [<!-- "/Users/svg.dtd" --> <!ENTITY y "1/2">]>',
      '<!DOCTYPE svg>',
    ]) {
      assert.equal(
        machineNote(`${type}<svg><text>"/Users/a/b.png"</text></svg>`, FILE),
        null,
        type,
      );
    }
  });
});
