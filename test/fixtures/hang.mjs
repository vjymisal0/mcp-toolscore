// Reads stdin forever and never answers: used to test --timeout.
process.stdin.resume();
setInterval(() => {}, 1 << 30);
