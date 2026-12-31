/** The titles about a lock, each under a letter for the run and its preview. */
const TITLES = [
  ['unlocked', /^(Would unlock|Unlocked) on Canvas/],
  ['late', /^(Would lock|Locked) on Canvas after all/],
  [
    'found',
    /^Locked on Canvas(, and would be left locked| before this run, and left)/,
  ],
  ['closed', /^(Would be locked|Locked) on Canvas for an unpublished file/],
  ['open', /^Open on Canvas.* with an unpublished file item here/],
  ['beside', /^(Would be open|Open) on Canvas beside a file somebody renamed/],
];

/**
 * What a report says of the lock of a file, the same for a run and for the dry
 * run of it: each line of those sections, as its section and then every path it
 * names.
 */
function lockLines(output) {
  const found = [];
  let section = null;
  for (const line of output.split('\n')) {
    if (line && !line.startsWith(' ')) {
      section = TITLES.find(([, title]) => title.test(line))?.[0] ?? null;
    } else if (section && line.startsWith('  - ')) {
      const paths = line.match(/[\w-]+\/[\w/.-]*\w/g) ?? [];
      const maybe = line.includes(', if that file has') ? ['maybe'] : [];
      found.push([...maybe, section, ...paths].join(' '));
    }
  }
  return found.sort();
}

/**
 * The lines of a preview, held to those of the run after it: one that hangs on
 * the contents of a file is a line of the run or it is none, and the run says
 * which. Every other line has to be there, and there is no other.
 */
function foreseen(preview, output) {
  const said = lockLines(output);
  return lockLines(preview)
    .flatMap((line) => {
      const definite = line.replace(/^maybe /, '');
      return definite === line || said.includes(definite) ? [definite] : [];
    })
    .sort();
}

/**
 * A dry run or a `status`, and the items whose locks it could not foresee to
 * the end, as it says: what comes after that in such an item is missing from
 * the preview.
 */
async function previewOf(run) {
  const output = await run();
  const inPart = output
    .split('\n')
    .filter((line) => line.includes('could not be foreseen to the end'));
  return { output, inPart };
}

module.exports = { foreseen, lockLines, previewOf };
