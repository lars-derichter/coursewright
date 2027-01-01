/**
 * `node --require` it in front of the CLI, with `CW_TEST_NODE_VERSION` set, and
 * the command takes this Node.js for the one named there: no older one is
 * installed where the tests run.
 */
const node = process.env.CW_TEST_NODE_VERSION;
Object.defineProperty(process, 'versions', {
  value: Object.freeze({ ...process.versions, node }),
});
Object.defineProperty(process, 'version', { value: `v${node}` });
