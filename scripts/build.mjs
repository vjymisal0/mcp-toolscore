// Bundle the library + CLI into one dependency-free ESM file.
// gpt-tokenizer's o200k encoder and cross-spawn are inlined (both permissive licenses;
// see THIRD_PARTY_NOTICES.md), so `npx mcp-toolscore` installs a single small package.
import { build } from 'esbuild';
import { rmSync } from 'node:fs';

rmSync('dist', { recursive: true, force: true });
await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node18',
  minifyWhitespace: true,
  minifySyntax: true,
  legalComments: 'none',
  // cross-spawn is CommonJS and calls require() for Node built-ins.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'warning',
});
