/**
 * Remark plugin that writes an image behind a reference, `![plan][p]` with
 * `[p]: _files/plan.png`, as the image written inline that it stands for.
 *
 * Docusaurus takes the file of an inline image along and knows no other image
 * in markdown, so this one came out as an `<img>` with the path as it was
 * typed and no such file on the website, where the exports show it. Inline, it
 * is an image like any other: bundled, and when its file is not
 * there the build stops on it.
 *
 * A definition stays where it is, also one that only images used. A link behind
 * a reference is left alone.
 */
function remarkReferenceImages() {
  return (tree) => {
    /** The definitions by their label, which mdast gives in one case. */
    const definitions = new Map();
    const images = [];
    const walk = (node) => {
      if (node.type === 'definition' && !definitions.has(node.identifier)) {
        // Of two with one label the first counts.
        definitions.set(node.identifier, node);
      }
      if (node.type === 'imageReference') images.push(node);
      for (const child of node.children || []) walk(child);
    };
    walk(tree);

    for (const image of images) {
      const definition = definitions.get(image.identifier);
      if (!definition) continue;
      const { url, title } = definition;
      Object.assign(image, { type: 'image', url, title });
      delete image.identifier;
      delete image.label;
      delete image.referenceType;
    }
  };
}

module.exports = remarkReferenceImages;
