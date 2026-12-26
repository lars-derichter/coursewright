/**
 * `node --require` it in front of the CLI and the command takes its piped input
 * for a terminal, which is where `setup` asks its questions.
 */
process.stdin.isTTY = true;
