const path = require('path');

const {
  NOT_LOCAL,
  isMalformed,
  malformedMessage,
} = require('../../lib/paths/address');

/** Whether Docusaurus looks for a file behind the address, and so decodes it. */
function isLookedUp({ type, url }) {
  if (NOT_LOCAL.test(url)) return false;
  if (type === 'image') return true;
  if (type !== 'link') return false;
  const extension = path.posix.extname(url.split(/[?#]/)[0]);
  return url.startsWith('@site/') || !/^(?:\.mdx?)?$/i.test(extension);
}

/**
 * Remark plugin that fails the build on an address with a `%` escape that does
 * not decode, `![Results](_files/100%.png)`, with the page, the line and the
 * address, in the words of `validate`.
 *
 * Docusaurus stops at such an address as well, when it looks for the file, and
 * then says "URI malformed" and nothing of where. One it looks up no file for
 * passes here as it does there: on the web, or in a link to a page, which the
 * build checks by itself.
 *
 * @param {{ projectDir?: string }} [options] - What the page is named from.
 */
function remarkMalformedAddress({ projectDir } = {}) {
  return (tree, vfile) => {
    // One line for two images behind one definition, where the address is.
    const problems = new Set();
    const walk = (node) => {
      if (isLookedUp(node) && isMalformed(node.url)) {
        const line = node.position ? `:${node.position.start.line}` : '';
        problems.add(`${line}: ${malformedMessage(node.url)}`);
      }
      for (const child of node.children || []) walk(child);
    };
    walk(tree);
    if (problems.size === 0) return;

    const page = path
      .relative(projectDir ?? '', vfile.path ?? '')
      .split(path.sep)
      .join('/');
    throw new Error(
      `A page has an address that cannot be read:\n${[...problems]
        .map((problem) => `  ${page}${problem}`)
        .join('\n')}`,
    );
  };
}

module.exports = remarkMalformedAddress;
