# mcp-toolscore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** CLI + library that scores an MCP server's tool definitions (tokens, lint, 0–100) and gates CI.

**Architecture:** Pure core (`tokens`, `rules`, `score`, `report`) operates on a plain `ToolDef[]`. A thin `client` gets `ToolDef[]` from a live server (stdio / HTTP) or a JSON file. `cli` wires args → client → core → output → exit code.

**Tech Stack:** TypeScript (ESM, `tsc` to `dist/`), `@modelcontextprotocol/sdk` 1.x, `gpt-tokenizer` (o200k), `node:test` via `tsx`.

**Spec:** `docs/design.md`

## Global Constraints
- Node >= 18; Windows/macOS/Linux.
- Runtime deps: only `@modelcontextprotocol/sdk` and `gpt-tokenizer`.
- Never send `tools/call`.
- Token numbers are labelled "estimated".
- Exit codes: 0 pass, 1 gate failed, 2 usage/connection error.

## Review Focus
1. Command not found / server crashes on start → one-line error + last stderr lines, exit 2, no stack trace. (Task 5 test `connect-fails`)
2. Server never answers → `--timeout` (default 30000 ms) aborts, exit 2. (Task 5 test `timeout`)
3. Tool with no `inputSchema`, nested objects, `$ref`, non-object schema → rules do not throw. (Task 2 test `weird-schemas`)
4. Paginated `tools/list` (`nextCursor`) → all pages collected. (Task 4 uses SDK `listTools` loop)
5. `--file` given an array, a `{tools:[...]}` object, or a JSON-RPC `{result:{tools}}` → all accepted. (Task 4 test `file-shapes`)

---

### Task 1: Scaffold + tokens
**Files:** `package.json`, `tsconfig.json`, `src/types.ts`, `src/tokens.ts`, `test/tokens.test.ts`
**Produces:**
- `type ToolDef = { name: string; description?: string; inputSchema?: unknown; [k: string]: unknown }`
- `countTokens(text: string): number`
- `toolTokens(tool: ToolDef): number` — tokens of `JSON.stringify({name, description, input_schema})`
- [ ] Test: `countTokens('')===0`; `toolTokens` of a bigger tool > smaller tool; result is integer > 0.
- [ ] Implement, run `npm test`, PASS.

### Task 2: Lint rules
**Files:** `src/rules.ts`, `test/rules.test.ts`
**Consumes:** `ToolDef`, `toolTokens`
**Produces:** `type Severity='error'|'warn'|'info'`; `type Finding={rule:string;severity:Severity;tool?:string;message:string;hint:string}`; `lint(tools: ToolDef[]): Finding[]`
- [ ] Tests: one per rule id in design table with thresholds verbatim (20 / 1024 chars, 50 enum, 1500 tokens, Jaccard 0.8, 40 tools); a clean tool yields `[]`; `weird-schemas` (missing schema, `type:'string'` schema, `$ref`, nested props) does not throw.
- [ ] Implement; nested param descriptions checked recursively one level into `properties` of object props; PASS.

### Task 3: Score + report formats
**Files:** `src/score.ts`, `src/report.ts`, `test/score.test.ts`, `test/report.test.ts`
**Produces:**
- `score(findings: Finding[], totalTokens: number): {score:number; grade:'A'|'B'|'C'|'F'}` (−10/−3/−1; −1 per 500 tokens over 5000, cap −30; clamp)
- `type Report={server:{name?:string;version?:string};tools:{name:string;tokens:number}[];totalTokens:number;findings:Finding[];score:number;grade:string;counts:{prompts?:number;resources?:number}}`
- `buildReport(input:{server?, tools:ToolDef[], counts?}): Report`
- `formatText(r, {color:boolean}): string`, `formatMarkdown(r): string`, `badgeSvg(r): string`
- [ ] Tests: no findings + 1000 tokens → 100/A; 2 errors + 7000 tokens → 76/B; floor at 0; markdown contains a table row per tool; svg contains score text.
- [ ] Implement; PASS.

### Task 4: Tool source (file / stdio / http)
**Files:** `src/client.ts`, `test/client.test.ts`, `test/fixtures/server.mjs`, `test/fixtures/*.json`
**Produces:** `type Target={kind:'file';path:string}|{kind:'stdio';command:string;args:string[]}|{kind:'http';url:string}`; `loadTools(t: Target, opts:{timeoutMs:number}): Promise<{server:{name?,version?};tools:ToolDef[];counts:{prompts?;resources?}}>`; `class SourceError extends Error`
- [ ] Tests: `file-shapes` (3 shapes); stdio against fixture server returns its 3 tools and server name.
- [ ] Implement with SDK `Client`, `StdioClientTransport` (stderr `'pipe'`, keep last 20 lines), `StreamableHTTPClientTransport`; loop `listTools({cursor})`; prompts/resources counted only if capabilities advertise them, errors ignored; always `close()`; PASS.

### Task 5: CLI + gates
**Files:** `src/cli.ts`, `src/index.ts`, `bin/mcp-toolscore.js`, `test/cli.test.ts`
**Consumes:** all above. **Produces:** `run(argv: string[], io:{stdout,stderr}): Promise<number>`
- Flags: `--url`, `--file`, `-- <cmd...>`, `--json`, `--markdown`, `--badge <path>`, `--max-tokens N`, `--min-score N`, `--fail-on error|warn|never` (default `error`), `--timeout ms`, `--no-color`, `-h`, `-v`.
- [ ] Tests: `--file` clean → 0; `--min-score 101` → 1; `--fail-on error` with error finding → 1; `--json` parses; `connect-fails` (nonexistent command) → 2 and stderr has no `at ` stack lines; `timeout` (fixture `hang.mjs`, `--timeout 1000`) → 2.
- [ ] Implement; PASS.

### Task 6: Action + README + real-world check
**Files:** `action.yml`, `README.md`, `LICENSE`
- [ ] Composite action: inputs `command`, `url`, `file`, `max-tokens`, `min-score`, `fail-on`; runs `npx -y mcp-toolscore@<ver> --markdown ...`, appends to `$GITHUB_STEP_SUMMARY`.
- [ ] `npm run build && npm pack --dry-run` lists only `dist`, `bin`, `action.yml`, README, LICENSE.
- [ ] Run against a real published server: `node bin/mcp-toolscore.js -- npx -y @modelcontextprotocol/server-everything` → report prints, exit 0/1.
