/** The titles about a lock, each under a letter for the run and its preview. */
const TITLES = [
  ['unlocked', /^(Would unlock|Unlocked) on Canvas/],
  ['late', /^(Would lock|Locked) on Canvas after all/],
  ['found', /^Locked on Canvas, and (would be left|left) locked/],
  ['closed', /^(Would be locked|Locked) on Canvas for an unpublished file/],
  ['opened', /^(Would be opened|Opened) on Canvas for a published file/],
  ['open', /^Open on Canvas.* with an unpublished file item here/],
  ['beside', /^(Would be open|Open) on Canvas beside a file somebody renamed/],
  // Not about a lock alone, but held to the run in the same way.
  ['namesake', /^A file of that name (is|was) on Canvas already/],
];

/**
 * Each line of those sections: its section, every path it names, the file on
 * Canvas it gives, and for a line of a preview that hangs on the contents of a
 * locked file on Canvas, with which it holds: `same` as here, or `others`.
 */
function linesOf(output) {
  const found = [];
  let section = null;
  for (const line of output.split('\n')) {
    if (line && !line.startsWith(' ')) {
      section = TITLES.find(([, title]) => title.test(line))?.[0] ?? null;
    } else if (section && line.startsWith('  - ')) {
      const paths = line.match(/[\w-]+\/[\w/.-]*\w/g) ?? [];
      const [, said] =
        /, if that file has (the contents of here already|other contents than here)/.exec(
          line,
        ) ?? [];
      found.push({
        said: [section, ...paths].join(' '),
        ref: paths[0],
        id: /\(Canvas file (\d+)\)/.exec(line)?.[1] ?? null,
        hangsOn: said && (said.startsWith('other') ? 'others' : 'same'),
        // The other line with a condition: it stands, and half of it hangs.
        goesOver:
          /contents here would go over it( if it has others)?|would take the place of/.exec(
            line,
          ),
        wentOver: /the contents here went over it|took the place of/.test(line),
      });
    }
  }
  return found;
}

/**
 * What a report says of the lock of a file, the same for a run and for the dry
 * run of it.
 */
function lockLines(output) {
  return linesOf(output)
    .map(({ said, hangsOn }) => (hangsOn ? `maybe ${said}` : said))
    .sort();
}

/**
 * The lines of a preview, held to those of the run after it. One that hangs on
 * the contents of a file is a line of the run when they are as it says, and none
 * otherwise. Every other line has to be there, and there is no other.
 *
 * @param {string} preview
 * @param {(line: {ref: string, id: string|null}) => boolean} hasSame - Whether
 *   the file on Canvas of such a line had the contents of here before the run.
 * @returns {string[]} In the form of `lockLines`.
 */
function foreseen(preview, hasSame) {
  return linesOf(preview)
    .filter(
      (line) => !line.hangsOn || (line.hangsOn === 'same') === hasSame(line),
    )
    .map(({ said }) => said)
    .sort();
}

/**
 * The lines of a run that say its contents went over a locked file, and those a
 * preview announces, each as the binary. The preview may say "if it has others".
 */
const wentOver = (output) =>
  linesOf(output)
    .filter((line) => line.wentOver)
    .map(({ ref }) => ref)
    .sort();
const wouldGoOver = (preview, hasSame) =>
  linesOf(preview)
    .filter(
      ({ goesOver, ...line }) =>
        goesOver && !((goesOver[1] || line.hangsOn) && hasSame(line)),
    )
    .map(({ ref }) => ref)
    .sort();

/**
 * A dry run or a `status`, and the items it says the run would refuse: what
 * such an item does to a lock is missing from the preview.
 */
async function previewOf(run) {
  const output = await run();
  const [, refused = ''] = output.split(/^\[\w+\] \d+ errors? that a .*:$/m);
  const inPart = refused.split('\n').filter((line) => line.startsWith('  - '));
  return { output, inPart };
}

module.exports = { foreseen, lockLines, previewOf, wentOver, wouldGoOver };
