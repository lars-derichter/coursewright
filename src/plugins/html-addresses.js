const fs = require('fs');
const path = require('path');

const {
  MEDIA,
  PICTURED,
  htmlAddresses,
  isRelativeAddress,
  mapSrcset,
} = require('../../lib/convert/html-addresses');
const { maskCodeRegions } = require('../../lib/convert/link-resolver');
const { pathOf } = require('../../lib/paths/address');

/**
 * A link or an image written as HTML, `<a href="02-two.md">` in a table a pull
 * kept say, made to work on the site as one in markdown does.
 *
 * Docusaurus resolves the links and images of markdown and nothing else: the
 * same address in HTML reached the browser as written, a link to a `.md` file
 * stopped the build as broken, and an image was never taken along. The answers
 * are Docusaurus's to give (the route of a page, the address of a bundled
 * file), and the plugins here have their say about a link too: one out of
 * `course/` stops the build, one to an unpublished page loses its link, an image
 * that is an unpublished file is left out. So the
 * first half of this puts each address in the page a second time, as a markdown
 * link or image of its own in a carrier at the end, before any of them runs.
 * The second half, once the HTML of the page is parsed, takes the carriers out
 * and writes what became of each into the tag it stands for. So for each address
 * in the `srcset` of an image, which a browser prefers to its `src`, for the
 * pictures of a `<source srcset>` and a `<video poster>` (`PICTURED`), and for
 * what a `<video>`, an `<audio>`, a `<source>` and a `<track>` play (`MEDIA`).
 */

const CARRIER = 'cwHtmlAddress';
const ADDRESS_OF = { a: 'href', img: 'src' };
const JSX = new Set(['mdxJsxTextElement', 'mdxJsxFlowElement']);
/**
 * What stands for the element of a file that plays. Its carrier is a link, for
 * the build copies a linked file as it is, where it reads an image for its size.
 */
const PLAYS = 'media';

const keyOf = (element, address) => `${element} ${address}`;

/** The attribute of a JSX element, when its value is plain text. */
function textAttribute(node, name) {
  const found = (node.attributes || []).find(
    (attribute) => attribute.name === name,
  );
  return typeof found?.value === 'string' ? found.value : null;
}

/** The links and images a node of the page holds as HTML, or as JSX in MDX. */
function addressesOf(node) {
  if (node.type === 'html') {
    const as = (element) => (found) => ({ ...found, element });
    return [
      ...htmlAddresses(node.value),
      ...htmlAddresses(node.value, PICTURED).map(as('img')),
      ...htmlAddresses(node.value, MEDIA).map(as(PLAYS)),
    ];
  }
  if (!JSX.has(node.type)) return [];
  const found = [];
  const note = (element, address) => {
    if (address) found.push({ element, address });
    return null;
  };
  const own = ADDRESS_OF[node.name];
  if (own) note(node.name, textAttribute(node, own));
  mapSrcset(srcsetOf(node) ?? '', (each) => note('img', each));
  if (node.name === 'video') note('img', textAttribute(node, 'poster'));
  if (MEDIA[node.name]) note(PLAYS, textAttribute(node, 'src'));
  return found;
}

/** The name of an element, as a tag or as JSX. */
const elementOf = (node) => (JSX.has(node.type) ? node.name : node.tagName);

/** The other versions of an image, as its tag or its JSX names them. */
function srcsetOf(node) {
  if (!['img', 'source'].includes(elementOf(node))) return null;
  if (JSX.has(node.type)) {
    return textAttribute(node, 'srcSet') ?? textAttribute(node, 'srcset');
  }
  const { srcSet } = node.properties ?? {};
  return typeof srcSet === 'string' ? srcSet : null;
}

/**
 * Whether an address goes the way of a markdown one: a path from the page to a
 * markdown file, or to a file that is there. So does an image, or what plays,
 * that is not there, for the build to stop on as it does on an image in
 * markdown, but only where `validate` reports it: its path has an extension, and
 * it is not between backticks in a block of HTML. Any other address may be a
 * route of the site (`../other-page`), which a browser resolves by itself.
 */
function isCarried({ element, address, tag, at }, node, sourceDir) {
  if (!isRelativeAddress(address)) return false;
  const [pathname] = address.split(/[?#]/);
  if (element === 'a' && /\.mdx?$/i.test(pathname)) return true;
  const there = isFileAt(address, sourceDir);
  if (there !== null) return there;
  if (element === 'a' || !path.posix.extname(pathOf(address))) return false;
  return (
    node.type !== 'html' || maskCodeRegions(node.value).startsWith(tag, at)
  );
}

/** Whether there is a file at an address, or null where nothing is. */
function isFileAt(address, sourceDir) {
  const [pathname] = address.split(/[?#]/);
  try {
    const file = path.resolve(sourceDir, decodeURIComponent(pathname));
    return fs.statSync(file).isFile();
  } catch {
    return null;
  }
}

/**
 * Where a tag starts in the page, for the build to name when it stops on it.
 * A block of HTML is one node, so its own position is only where that begins.
 */
function positionOf(node, { tag, at }, lines) {
  const { position } = node;
  if (at === undefined || !position) return position;
  const before = node.value.slice(0, at).split('\n').length - 1;
  if (before === 0) {
    const { line, column } = position.start;
    return { ...position, start: { line, column: column + at } };
  }
  // In a list or a quote the node lacks the indent the page has.
  const line = position.start.line + before;
  const column = (lines[line - 1] ?? '').indexOf(tag.split(/\r?\n/)[0]) + 1;
  return { ...position, start: { line, column: Math.max(column, 1) } };
}

/** The first half: to run before every plugin that looks at a link. */
function remarkHtmlAddresses() {
  return (tree, vfile) => {
    if (!vfile.path) return;
    const sourceDir = path.dirname(vfile.path);
    const carriers = new Map();
    const lines = String(vfile).split(/\r?\n/);
    const walk = (node) => {
      for (const found of addressesOf(node)) {
        const key = keyOf(found.element, found.address);
        if (carriers.has(key) || !isCarried(found, node, sourceDir)) continue;
        const position = positionOf(node, found, lines);
        // One that is missing goes as an image, which the build stops on.
        const isLink =
          found.element === 'a' ||
          (found.element === PLAYS && isFileAt(found.address, sourceDir));
        carriers.set(key, {
          type: 'paragraph',
          data: { hName: 'div', hProperties: { [CARRIER]: key } },
          children: [
            isLink
              ? {
                  type: 'link',
                  url: found.address,
                  children: [{ type: 'text', value: 'x' }],
                  position,
                }
              : { type: 'image', url: found.address, alt: null, position },
          ],
        });
      }
      for (const child of node.children || []) walk(child);
    };
    walk(tree);
    tree.children.push(...carriers.values());
  };
}

/** A style as the object JSX wants, `{ borderWidth: '1px' }` as an estree. */
function styleObject(style) {
  const literal = (value) => ({
    type: 'Literal',
    value,
    raw: JSON.stringify(value),
  });
  const properties = style.split(/;(?![^(]*\))/).flatMap((declaration) => {
    const at = declaration.indexOf(':');
    const name = declaration.slice(0, at).trim();
    if (at < 1 || !name) return [];
    const key = name.startsWith('--')
      ? name
      : name.toLowerCase().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    return [
      {
        type: 'Property',
        kind: 'init',
        method: false,
        shorthand: false,
        computed: false,
        key: literal(key),
        value: literal(declaration.slice(at + 1).trim()),
      },
    ];
  });
  return {
    type: 'mdxJsxAttributeValueExpression',
    value: '',
    data: {
      estree: {
        type: 'Program',
        sourceType: 'module',
        comments: [],
        body: [
          {
            type: 'ExpressionStatement',
            expression: { type: 'ObjectExpression', properties },
          },
        ],
      },
    },
  };
}

/** The properties of an element of the page as the attributes of a JSX one. */
function attributesOf(node) {
  if (JSX.has(node.type)) return node.attributes;
  return Object.entries(node.properties || {}).flatMap(([property, value]) => {
    if (value == null || value === false) return [];
    const name = /^(?:data|aria)[A-Z]/.test(property)
      ? property.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
      : property;
    if (name === 'style') {
      return [{ type: 'mdxJsxAttribute', name, value: styleObject(value) }];
    }
    const text = Array.isArray(value) ? value.join(' ') : String(value);
    return [
      { type: 'mdxJsxAttribute', name, value: value === true ? null : text },
    ];
  });
}

/**
 * The element of a bundled file, with the attributes of the tag it stands for.
 * The tag's own come first, except for the address. An image it gives a size in
 * any way does not also get that of the file.
 */
function bundled(node, answer, element) {
  const own = attributesOf(node).filter(
    ({ name }) => name !== ADDRESS_OF[element],
  );
  const names = new Set(own.map(({ name }) => name));
  const sized = ['width', 'height', 'style'].some((name) => names.has(name));
  const given = answer.attributes.filter(
    ({ name }) =>
      !names.has(name) && !(sized && (name === 'width' || name === 'height')),
  );
  return {
    type: node.type === 'mdxJsxFlowElement' ? node.type : 'mdxJsxTextElement',
    name: element,
    attributes: [...own, ...given],
    children: node.children,
  };
}

/** The JavaScript a bundled file has for its address, `require(…).default`. */
function expressionOf(answer) {
  const src = answer.attributes?.find(({ name }) => name === 'src')?.value;
  return src?.data?.estree?.body[0]?.expression ?? null;
}

/**
 * An image with the addresses in its `srcset` answered as its `src` is. A file
 * the site bundles has its address in JavaScript, so then the whole of it is a
 * sum of that and the text in between. One with an image a plugin took away is
 * left out: the image itself is still there.
 */
function withSrcset(node, value, answers) {
  const MARK = /cwHtmlAddress:(\d+);/;
  const found = [];
  let isLeftOut = false;
  const marked = mapSrcset(value, (address) => {
    const key = keyOf('img', address);
    if (!answers.has(key)) return null;
    const answer = answers.get(key);
    if (!answer) isLeftOut = true;
    return `cwHtmlAddress:${found.push(answer) - 1};`;
  });
  if (marked === null) return node;
  const others = attributesOf(node).filter(
    ({ name }) => !/^srcset$/i.test(name),
  );
  const image = {
    type: node.type === 'mdxJsxFlowElement' ? node.type : 'mdxJsxTextElement',
    name: elementOf(node),
    attributes: others,
    children: [],
  };
  if (isLeftOut) return image;
  const literal = (text) => ({
    type: 'Literal',
    value: text,
    raw: JSON.stringify(text),
  });
  const expression = marked
    .split(MARK)
    .map((part, index) => {
      if (index % 2 === 0) return literal(part);
      const answer = found[Number(part)];
      return expressionOf(answer) ?? literal(answer.properties?.src ?? '');
    })
    .reduce((left, right) => ({
      type: 'BinaryExpression',
      operator: '+',
      left,
      right,
    }));
  image.attributes = [
    ...others,
    {
      type: 'mdxJsxAttribute',
      name: 'srcSet',
      value: {
        type: 'mdxJsxAttributeValueExpression',
        value: '',
        data: {
          estree: {
            type: 'Program',
            sourceType: 'module',
            comments: [],
            body: [{ type: 'ExpressionStatement', expression }],
          },
        },
      },
    },
  ];
  return image;
}

/**
 * A tag with one attribute answered as its carrier is, the still of a video or
 * what a player plays, and without it where a plugin took that away.
 */
function withAttribute(node, attribute, stands, answers) {
  const address = JSX.has(node.type)
    ? textAttribute(node, attribute)
    : node.properties?.[attribute];
  const key = keyOf(stands, address);
  if (!answers.has(key)) return node;
  const answer = answers.get(key);
  const value =
    answer?.attributes?.find(({ name }) => /^(?:src|href)$/.test(name))
      ?.value ?? answer?.properties?.src;
  const attributes = attributesOf(node).flatMap((own) => {
    if (own.name !== attribute) return [own];
    return value ? [{ ...own, value }] : [];
  });
  return {
    type: node.type === 'mdxJsxFlowElement' ? node.type : 'mdxJsxTextElement',
    name: elementOf(node),
    attributes,
    children: node.children,
  };
}

/** The second half: to run once the HTML of the page is parsed. */
function rehypeHtmlAddresses() {
  return (tree) => {
    const answers = new Map();
    tree.children = tree.children.filter((node) => {
      const key = node.properties?.[CARRIER];
      if (key === undefined) return true;
      answers.set(key, node.children[0]);
      return false;
    });
    if (answers.size === 0) return;

    /** What a node becomes: itself, another, or what was in it. */
    const answered = (node) => {
      const isJsx = JSX.has(node.type);
      const element = elementOf(node);
      const attribute = ADDRESS_OF[element];
      if (!attribute) return [node];
      const address = isJsx
        ? textAttribute(node, attribute)
        : node.properties[attribute];
      const key = keyOf(element, address);
      if (!answers.has(key)) return [node];
      const answer = answers.get(key);
      // An image a plugin took away leaves its alt text.
      if (!answer) {
        const alt = isJsx ? textAttribute(node, 'alt') : node.properties.alt;
        return alt ? [{ type: 'text', value: alt }] : [];
      }
      if (JSX.has(answer.type)) return [bundled(node, answer, element)];
      // A link a plugin took away leaves its words.
      if (answer.type !== 'element') return node.children;
      const resolved = answer.properties[attribute];
      if (isJsx) {
        node.attributes = node.attributes.map((own) =>
          own.name === attribute ? { ...own, value: resolved } : own,
        );
      } else {
        node.properties[attribute] = resolved;
      }
      return [node];
    };
    const withAnswers = (node) => {
      const srcset = srcsetOf(node);
      let own = srcset ? withSrcset(node, srcset, answers) : node;
      const element = elementOf(node);
      if (element === 'video') {
        own = withAttribute(own, 'poster', 'img', answers);
      }
      if (MEDIA[element]) own = withAttribute(own, 'src', PLAYS, answers);
      return answered(own);
    };
    const walk = (node) => {
      if (!node.children) return;
      for (const child of node.children) walk(child);
      node.children = node.children.flatMap(withAnswers);
    };
    walk(tree);
  };
}

module.exports = { rehypeHtmlAddresses, remarkHtmlAddresses };
