# mcp-toolscore — design

## Name
Published as `mcp-toolscore`: npm rejected `mcp-score` as too similar to `mcps-core`.

## Intent
"Lighthouse for MCP servers." A CLI that MCP server **authors** run locally and in CI.
It connects to their server, measures how many context tokens its tool definitions cost,
lints tool quality, prints a 0–100 score, and fails the build past a budget.
Why: every agent loads all tool definitions into context every turn; bloated or vague
tools cost users money and make models pick the wrong tool. Nobody gates this in CI.
Downloads come from `npx mcp-toolscore` running on every PR.

## Goals
- `npx mcp-toolscore -- <command> [args]` (stdio) and `npx mcp-toolscore --url <http-url>` (Streamable HTTP).
- `--file tools.json` to score a static `tools/list` result (no server needed; also used by tests).
- Per-tool and total token estimate (o200k tokenizer, labelled "estimated").
- Lint rules with severity (error/warn/info) and a fix hint each.
- Score 0–100; text, `--json` and `--markdown` output; `--badge <path>` writes an SVG badge.
- Gates: `--max-tokens N`, `--min-score N`, `--fail-on error|warn` → exit 1.
- Composite GitHub Action (`action.yml`) that wraps the CLI and writes the markdown to the job summary.
- Works on Windows/macOS/Linux, Node >= 18.

## Non-goals
- Weighing a user's whole installed fleet (mcp-weigh / mcp-weight do that).
- Calling tools or testing behaviour. Only `initialize` + `tools/list` (+ prompts/resources counts).
- Exact Claude token counts (tokenizer not public).

## Anti-goals
- Side effects on the server under test: never call `tools/call`.
- Heavy install: zero runtime dependencies. Own JSON-RPC client; the o200k encoder and cross-spawn are bundled into one file by esbuild.

## Approaches
1. **Spawn the server and speak MCP to it (picked).** Real `tools/list` output, any language server. Started on the SDK client; replaced in 0.1.0 by a ~300-line built-in JSON-RPC client (stdio + Streamable HTTP) to cut install from 55 MB to 2.9 MB. The SDK stays a dev dependency for interop tests.
2. Static analysis of server source. Language-specific, misses runtime-built tools. Rejected.
3. Only parse a JSON dump. Too much friction for users; kept as `--file` mode.

## Lint rules (v0.1)
| id | sev | check |
|---|---|---|
| missing-description | error | tool has no/empty description |
| short-description | warn | description < 20 chars |
| long-description | warn | description > 1024 chars |
| param-missing-description | warn | an inputSchema property lacks description |
| invalid-schema | error | inputSchema not an object schema / required lists unknown prop |
| duplicate-name | error | two tools share a name |
| bad-name | warn | name not `^[a-zA-Z0-9_-]{1,64}$` |
| large-enum | warn | enum with > 50 values |
| heavy-tool | warn | single tool > 1500 tokens |
| similar-tools | info | two descriptions near-duplicates (Jaccard >= 0.8) |
| too-many-tools | warn | > 40 tools |

## Score
Start 100. error −10, warn −3, info −1 (each, per finding). Token penalty: −1 per 500 tokens
above 5,000 total, capped at −30. Clamp 0–100. Grade: A>=90, B>=75, C>=50, else F.

## Left to the builder
Output formatting details, badge colours, file layout.
