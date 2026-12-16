# mcp-toolscore

[![npm version](https://img.shields.io/npm/v/mcp-toolscore.svg)](https://www.npmjs.com/package/mcp-toolscore)
[![npm downloads](https://img.shields.io/npm/dm/mcp-toolscore.svg)](https://www.npmjs.com/package/mcp-toolscore)
[![CI](https://github.com/vjymisal0/mcp-toolscore/actions/workflows/ci.yml/badge.svg)](https://github.com/vjymisal0/mcp-toolscore/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**Lighthouse for MCP servers.** Measure how many context tokens your tool definitions cost, lint them for the mistakes that make models pick the wrong tool, get a 0–100 score, and fail CI when a PR makes things worse.

```
npx mcp-toolscore -- node dist/index.js
```

```
my-server 1.4.0  82/100 (B)
23 tools · ~9,840 tokens (estimated) · 4.9% of a 200k context, paid on every turn

  create_issue        1,212  ████████████████████
  search_code           904  ███████████████
  …

  error  update_issue: Tool has no description. [missing-description]
         ↳ Say what the tool does and when to use it. Models choose tools from this text.
  warn   list_repos: Param "org" has no description. [param-missing-description]
         ↳ Describe the format and an example value; models guess badly without one.

1 errors, 6 warnings, 0 info
```

## Why

Every MCP client loads **every tool definition into the model's context on every turn**. A bloated server costs each of your users money, eats their context window, and makes the model call the wrong tool. Nobody notices, because no one measures it. `mcp-toolscore` measures it, and gates it in CI.

## Usage

```bash
# stdio server (anything after -- is the command that starts it)
npx mcp-toolscore -- node dist/index.js
npx mcp-toolscore -- uvx my-python-server
npx mcp-toolscore -- npx -y @modelcontextprotocol/server-everything

# Streamable HTTP server
npx mcp-toolscore --url http://localhost:3000/mcp -H "Authorization: Bearer $TOKEN"

# a saved tools/list result (array, {"tools": [...]}, or a JSON-RPC response)
npx mcp-toolscore --file tools.json
```

`mcp-toolscore` only sends `initialize`, `tools/list`, `prompts/list` and `resources/list`. It **never calls your tools**.

**Zero dependencies.** One bundled file, so `npx mcp-toolscore` starts fast in CI.

### Gates

| Flag | Fails (exit 1) when |
|---|---|
| `--max-tokens <n>` | all tool definitions together exceed `n` tokens |
| `--min-score <n>` | score is below `n` |
| `--fail-on <level>` | any finding at `error` (default), `warn` or `info` level; `never` turns this off |

Exit codes: `0` pass · `1` gate failed · `2` usage or connection error.

### Output

| Flag | |
|---|---|
| *(default)* | colored terminal report |
| `--json` | full report as JSON |
| `--markdown` | Markdown for PR comments and job summaries |
| `--badge <path>` | also writes an SVG badge: ![badge](https://img.shields.io/badge/mcp%20score-94%20·%201.2k%20tok-4c1) |

Other flags: `--timeout <ms>` (default 30000), `--cwd <dir>`, `-H/--header "Name: value"`, `--no-color`.

## GitHub Action

```yaml
- uses: actions/setup-node@v4
  with: { node-version: 20 }
- run: npm ci && npm run build
- uses: vjymisal0/mcp-toolscore@v0.1.0
  with:
    command: node dist/index.js
    min-score: 80
    max-tokens: 8000
```

The report lands in the job summary. Outputs: `score`, `tokens`.

## Rules

| Rule | Severity | Checks |
|---|---|---|
| `missing-description` | error | tool has no description |
| `invalid-schema` | error | `inputSchema` missing, root not `"type": "object"`, or `required` names an unknown property |
| `duplicate-name` | error | two tools share a name |
| `short-description` | warn | description under 20 chars |
| `long-description` | warn | description over 1024 chars |
| `param-missing-description` | warn | a parameter (including nested ones) has no description |
| `bad-name` | warn | name not `^[a-zA-Z0-9_-]{1,64}$` |
| `large-enum` | warn | enum with more than 50 values |
| `heavy-tool` | warn | one tool costs more than 1,500 tokens |
| `too-many-tools` | warn | more than 40 tools |
| `similar-tools` | info | two descriptions overlap 80%+ (models confuse them) |

## Score

Start at 100. Each error −10, warning −3, info −1. Above 5,000 total tokens, −1 per 500 tokens (max −30). Grades: **A** ≥ 90, **B** ≥ 75, **C** ≥ 50, **F** below.

Token counts use the `o200k_base` tokenizer (bundled from `gpt-tokenizer`). Claude's tokenizer is not public, so treat numbers as close estimates, good for comparing PRs.

## Library

```ts
import { loadTools, buildReport, formatMarkdown } from 'mcp-toolscore';

const loaded = await loadTools({ kind: 'stdio', command: 'node', args: ['dist/index.js'] }, { timeoutMs: 30000 });
const report = buildReport(loaded);
console.log(report.score, report.totalTokens);
```

## License

MIT

## Support

[Sponsor this project on GitHub](https://github.com/sponsors/vjymisal0) or [buy me a coffee](https://buymeacoffee.com/vjymisal0).
