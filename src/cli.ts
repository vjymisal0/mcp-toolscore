import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { loadTools, SourceError, type Target } from './client.js';
import { badgeSvg, buildReport, formatMarkdown, formatText } from './report.js';
import type { Report } from './types.js';
import { VERSION } from './version.js';

export interface Writable {
  write(s: string): unknown;
  isTTY?: boolean;
}

export interface IO {
  stdout: Writable;
  stderr: Writable;
}

const HELP = `mcp-toolscore ${VERSION} — Lighthouse for MCP servers

Usage:
  mcp-toolscore [options] -- <command> [args...]   score a stdio server
  mcp-toolscore [options] --url <url>              score a Streamable HTTP server
  mcp-toolscore [options] --file <tools.json>      score a saved tools/list result

Output:
  --json                 print the report as JSON
  --markdown             print the report as Markdown (for PR comments / job summaries)
  --badge <path>         also write an SVG badge to <path>
  --no-color             plain text output (also: NO_COLOR=1)

Gates (exit 1 when violated):
  --max-tokens <n>       fail if all tool definitions together exceed n tokens
  --min-score <n>        fail if score is below n (0-100)
  --fail-on <level>      fail on findings of this severity or worse:
                         error (default) | warn | info | never

Connection:
  --timeout <ms>         give up after ms (default 30000)
  -H, --header <k: v>    HTTP header for --url (repeatable)
  --cwd <dir>            working directory for the server command

  -h, --help             show this help
  -v, --version          show version

Exit codes: 0 pass, 1 gate failed, 2 usage or connection error.
Token counts are estimates (o200k tokenizer).

Examples:
  npx mcp-toolscore -- node dist/index.js
  npx mcp-toolscore --min-score 80 --max-tokens 8000 -- npx -y @modelcontextprotocol/server-everything
  npx mcp-toolscore --url http://localhost:3000/mcp -H "Authorization: Bearer $TOKEN"
`;

const FAIL_LEVELS = ['error', 'warn', 'info', 'never'] as const;
type FailOn = (typeof FAIL_LEVELS)[number];
const RANK = { error: 0, warn: 1, info: 2 } as const;

class UsageError extends Error {}

function intOpt(name: string, v: string | undefined, min: number): number | undefined {
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v) || Number(v) < min) throw new UsageError(`--${name} must be an integer >= ${min}, got "${v}".`);
  return Number(v);
}

function parse(argv: string[]) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        url: { type: 'string' },
        file: { type: 'string' },
        header: { type: 'string', short: 'H', multiple: true },
        cwd: { type: 'string' },
        json: { type: 'boolean' },
        markdown: { type: 'boolean' },
        badge: { type: 'string' },
        'no-color': { type: 'boolean' },
        'max-tokens': { type: 'string' },
        'min-score': { type: 'string' },
        'fail-on': { type: 'string' },
        timeout: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  const { values: v, positionals } = parsed;
  if (v.help) return { mode: 'help' } as const;
  if (v.version) return { mode: 'version' } as const;

  const sources = [v.url !== undefined, v.file !== undefined, positionals.length > 0].filter(Boolean).length;
  if (sources === 0) throw new UsageError('Give a server: -- <command>, --url <url> or --file <tools.json>.');
  if (sources > 1) throw new UsageError('Give only one of: -- <command>, --url, --file.');
  if (v.json && v.markdown) throw new UsageError('Use only one of --json and --markdown.');

  const failOn = (v['fail-on'] ?? 'error') as FailOn;
  if (!FAIL_LEVELS.includes(failOn)) throw new UsageError(`--fail-on must be one of ${FAIL_LEVELS.join(', ')}.`);

  const headers: Record<string, string> = {};
  for (const h of v.header ?? []) {
    const i = h.indexOf(':');
    if (i < 1) throw new UsageError(`--header must look like "Name: value", got "${h}".`);
    headers[h.slice(0, i).trim()] = h.slice(i + 1).trim();
  }

  let target: Target;
  if (v.file !== undefined) target = { kind: 'file', path: v.file };
  else if (v.url !== undefined) target = { kind: 'http', url: v.url, headers };
  else target = { kind: 'stdio', command: positionals[0], args: positionals.slice(1), cwd: v.cwd };

  return {
    mode: 'run',
    target,
    format: v.json ? 'json' : v.markdown ? 'markdown' : 'text',
    badge: v.badge,
    noColor: !!v['no-color'],
    maxTokens: intOpt('max-tokens', v['max-tokens'], 0),
    minScore: intOpt('min-score', v['min-score'], 0),
    timeoutMs: intOpt('timeout', v.timeout, 1) ?? 30_000,
    failOn,
  } as const;
}

/** Gate failures as human-readable lines; empty when the report passes. */
export function gateFailures(
  r: Report,
  g: { maxTokens?: number; minScore?: number; failOn: FailOn },
): string[] {
  const out: string[] = [];
  if (g.maxTokens !== undefined && r.totalTokens > g.maxTokens) {
    out.push(`~${r.totalTokens} tokens > --max-tokens ${g.maxTokens}`);
  }
  if (g.minScore !== undefined && r.score < g.minScore) {
    out.push(`score ${r.score} < --min-score ${g.minScore}`);
  }
  if (g.failOn !== 'never') {
    const limit = RANK[g.failOn];
    const n = r.findings.filter((f) => RANK[f.severity] <= limit).length;
    if (n) out.push(`${n} finding(s) at --fail-on ${g.failOn} or worse`);
  }
  return out;
}

export async function run(argv: string[], io: IO): Promise<number> {
  let opts;
  try {
    opts = parse(argv);
  } catch (e) {
    if (e instanceof UsageError) {
      io.stderr.write(`mcp-toolscore: ${e.message}\nRun "mcp-toolscore --help" for usage.\n`);
      return 2;
    }
    throw e;
  }
  if (opts.mode === 'help') {
    io.stdout.write(HELP);
    return 0;
  }
  if (opts.mode === 'version') {
    io.stdout.write(`${VERSION}\n`);
    return 0;
  }

  let loaded;
  try {
    loaded = await loadTools(opts.target, { timeoutMs: opts.timeoutMs });
  } catch (e) {
    if (e instanceof SourceError) {
      io.stderr.write(`mcp-toolscore: ${e.message}\n`);
      if (e.stderr) io.stderr.write(`\nServer stderr (last lines):\n${e.stderr.replace(/^/gm, '  ')}\n`);
      return 2;
    }
    io.stderr.write(`mcp-toolscore: unexpected error: ${(e as Error)?.message ?? String(e)}\n`);
    return 2;
  }

  const report = buildReport(loaded);
  if (opts.format === 'json') io.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  else if (opts.format === 'markdown') io.stdout.write(formatMarkdown(report));
  else {
    const color = !opts.noColor && !process.env.NO_COLOR && !!io.stdout.isTTY;
    io.stdout.write(formatText(report, { color }));
  }

  if (opts.badge) {
    try {
      await writeFile(opts.badge, badgeSvg(report));
    } catch (e) {
      io.stderr.write(`mcp-toolscore: cannot write badge to ${opts.badge}: ${(e as Error).message}\n`);
      return 2;
    }
  }

  const failures = gateFailures(report, opts);
  if (failures.length) {
    io.stderr.write(`✖ mcp-toolscore gate failed: ${failures.join('; ')}\n`);
    return 1;
  }
  return 0;
}
