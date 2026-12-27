/**
 * How many times the processor time a reader takes for each character of a
 * long page than for each of a short one: about 1 where its time grows with
 * the length of the page, and `long / short` where it grows with the square
 * of it.
 *
 * Processor time and not the clock: on a busy machine the clock stretches one
 * run and not the next, and the best of many runs was 36 times as long for
 * eight times the page, on a tree where the true answer is eight. A quarter of
 * a second of it on each side, because Windows counts it in steps of a
 * sixtieth of a second.
 *
 * @param {(text: string) => unknown} read - The reader; it has to read to the
 *   end, so hand a generator on in a loop.
 * @param {(length: number) => string} page - A page of that many characters.
 * @param {[number, number]} [lengths] - The short and the long length.
 * @returns {number}
 */
function growth(read, page, [short, long] = [1000, 16000]) {
  const perCharacter = (text) => {
    // As many characters between two looks at the clock for either page.
    const batch = Math.ceil(long / text.length);
    const start = process.cpuUsage();
    let characters = 0;
    let spent;
    do {
      for (let i = 0; i < batch; i += 1) read(text);
      characters += batch * text.length;
      const { user, system } = process.cpuUsage(start);
      spent = user + system;
    } while (spent < 250_000);
    return spent / characters;
  };
  const [few, many] = [page(short), page(long)];
  // The short one before either is measured, for the compiler. Not the long
  // one: where the time grows with the square, each reading of it is long.
  for (let i = 0; i < 50; i += 1) read(few);
  return perCharacter(many) / perCharacter(few);
}

module.exports = { growth };
