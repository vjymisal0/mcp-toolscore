#!/usr/bin/env node
import { run } from '../dist/index.js';

run(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr }).then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    process.stderr.write(`mcp-toolscore: ${err?.stack ?? err}\n`);
    process.exitCode = 2;
  },
);
