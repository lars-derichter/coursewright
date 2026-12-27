/**
 * What an SVG links to, and what the exporter and `validate` make of it. The
 * question is asked twice, in lib/convert/svg-links.js and in page-content.lua,
 * and this one list of answers holds the two together.
 *
 * Each case is an SVG at `01-mod/_files/<something>.svg` under `course/`.
 * `machine` is the address that is a path of the author's own, `linked` the
 * address of the picture the drawing links to.
 */

/** @param {string} body - What the drawing holds. */
const svg = (body) =>
  '<svg xmlns="http://www.w3.org/2000/svg" ' +
  `xmlns:xlink="http://www.w3.org/1999/xlink" width="9" height="9">${body}</svg>`;

const image = (attribute) =>
  svg(`<image width="9" height="9" ${attribute}/><path d="M0 0h9"/>`);

/** One attribute of an `<image>`, whose address is a path of the author's own. */
const machine = (attribute, address) => ({
  name: attribute,
  svg: image(attribute),
  machine: address,
  linked: address,
});

const CASES = [
  machine('href="/Users/someone/photo.png"', '/Users/someone/photo.png'),
  machine(
    "xlink:href='file:///Users/someone/photo.png'",
    'file:///Users/someone/photo.png',
  ),
  machine('href = "FILE:photo.png"', 'FILE:photo.png'),
  machine('href="C:\\Users\\photo.png"', 'C:\\Users\\photo.png'),
  machine('href="c:/Users/photo.png"', 'c:/Users/photo.png'),
  machine('href="\\\\server\\photo.png"', '\\\\server\\photo.png'),
  machine('href="&#47;Users/a&amp;b.png"', '/Users/a&b.png'),
  machine('href="../../../sources/photo.png"', '../../../sources/photo.png'),
  machine('href="a/../../..%2F../photo.png"', 'a/../../..%2F../photo.png'),
  machine('href="..\\..\\..\\photo.png"', '..\\..\\..\\photo.png'),
  machine('\n  data-a="1 > 0"\n  href="/photo.png"', '/photo.png'),
  {
    name: 'a second picture',
    svg: svg('<image href="photo.png"/><image href="/Users/photo.png"/>'),
    machine: '/Users/photo.png',
    linked: 'photo.png',
  },
  {
    name: 'a namespace on the element',
    svg: svg('<svg:image xlink:href="/Users/photo.png"/>'),
    machine: '/Users/photo.png',
    linked: '/Users/photo.png',
  },
  {
    name: 'a filter',
    svg: svg('<filter id="f"><feImage href="/Users/photo.png"/></filter>'),
    machine: '/Users/photo.png',
    linked: '/Users/photo.png',
  },
  {
    name: 'a shape of another drawing',
    svg: svg('<use href="/Users/shapes.svg#arrow"/>'),
    machine: '/Users/shapes.svg#arrow',
    linked: null,
  },
  {
    name: 'a link to a file to click',
    svg: svg('<a href="file:///Users/notes.pdf"><path d="M0 0h9"/></a>'),
    machine: 'file:///Users/notes.pdf',
    linked: null,
  },
  ...[
    ['/Users/someone/notes.pdf', true],
    ['/home/someone/notes.pdf', true],
    ['/Volumes/Backup/notes.pdf', true],
    // Pages of a website, for all anyone can tell.
    ['/01-intro/notes', false],
    ['/home/news', false],
    ['/users/someone/notes', false],
  ].map(([address, isMachine]) => ({
    name: `a link to click to ${address}`,
    svg: svg(`<a href="${address}"><path d="M0 0h9"/></a>`),
    machine: isMachine ? address : null,
    linked: null,
  })),
  // A style sheet, in a line before the drawing. A browser loads none for an
  // SVG shown as an image, and the path is published all the same.
  ...[
    ['/Users/someone/style.css', true],
    ['file:///Users/someone/style.css', true],
    ['C:\\Users\\someone\\style.css', true],
    ['../../../sources/style.css', true],
    ['style.css', false],
    ['../../style.css', false],
    ['https://example.org/style.css', false],
  ].map(([address, isMachine]) => ({
    name: `the style sheet ${address}`,
    svg:
      '<?xml version="1.0" encoding="UTF-8"?>\n' +
      `<?xml-stylesheet type="text/css" href="${address}"?>\n${svg('')}`,
    machine: isMachine ? address : null,
    linked: null,
  })),
  // Each address by itself, of an attribute that holds several or that an
  // animation makes an `href` of.
  ...[
    [
      '<image href="a.png"><set attributeName="href" to="../../../sources/b.png"/></image>',
      '../../../sources/b.png',
      'a.png',
    ],
    [
      '<image href="a.png"><animate attributeName="href" values="a.png; /Users/someone/b.png ;c.png"/></image>',
      '/Users/someone/b.png',
      'a.png',
    ],
    [
      '<use href="#a"><animate attributeName="href" from="#a" values="#a;../../../b.svg#c;/Users/someone/d.svg"/></use>',
      '../../../b.svg#c',
      null,
    ],
    [
      '<use href="#a"><animate attributeName="href" from="C:\\a.svg#b" to="#a"/></use>',
      'C:\\a.svg#b',
      null,
    ],
    [
      '<foreignObject><img srcset="a.png, ../../../b.png 2x, /Users/someone/c.png 3x"/></foreignObject>',
      '../../../b.png',
      null,
    ],
    [
      "<foreignObject><img srcset='a.png 1x,b.png, file:///Users/someone/c.png 3x'/></foreignObject>",
      'file:///Users/someone/c.png',
      null,
    ],
    // What an animation goes through is an address by its look alone.
    [
      '<path><animate attributeName="d" values="M0 0h9;M0 0h8" from="/a" to="1/2"/></path>',
      null,
      null,
    ],
    [
      '<foreignObject><img srcset="../../a.png, https://example.org/../../../b.png 2x"/></foreignObject>',
      null,
      null,
    ],
    ['<text>to="/Users/someone/a.png" in words</text>', null, null],
  ].map(([body, machine, linked]) => ({
    name: body,
    svg: svg(body),
    machine,
    linked,
  })),
  // None of these names a folder of the author.
  ...[
    ['photo.png', 'photo.png'],
    ['../../photo.png', '../../photo.png'],
    ['../../02-mod/photo.png?a=../../..', '../../02-mod/photo.png?a=../../..'],
    ['https://example.org/photo.png', 'https://example.org/photo.png'],
    ['//example.org/photo.png', '//example.org/photo.png'],
  ].map(([address, linked]) => ({
    name: address,
    svg: image(`href="${address}"`),
    machine: null,
    linked,
  })),
  ...[
    ['a picture it holds', '<image href="data:image/png;base64,/Users/a=="/>'],
    ['a part of itself', '<use href="#arrow"/><image href="#a"/>'],
    ['no address', '<image href=""/>'],
    ['a page of the website', '<a href="/about"><path d="M0 0h9"/></a>'],
    ['a comment', '<!-- <image href="/Users/photo.png"/> -->'],
    ['text', '<text>an href="/Users/photo.png" in words</text>'],
    ['another attribute', '<image data-href="/Users/photo.png"/>'],
  ].map(([name, body]) => ({
    name,
    svg: svg(body),
    machine: null,
    linked: null,
  })),
];

module.exports = { CASES, svg };
