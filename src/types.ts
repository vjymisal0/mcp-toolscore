/** A tool definition as returned by MCP `tools/list`. */
export interface ToolDef {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: unknown;
  outputSchema?: unknown;
  annotations?: unknown;
  [key: string]: unknown;
}

export type Severity = 'error' | 'warn' | 'info';

export interface Finding {
  rule: string;
  severity: Severity;
  /** Tool the finding is about; absent for server-wide findings. */
  tool?: string;
  message: string;
  hint: string;
}

export type Grade = 'A' | 'B' | 'C' | 'F';

export interface ServerInfo {
  name?: string;
  version?: string;
}

export interface Counts {
  prompts?: number;
  resources?: number;
}

export interface Report {
  server: ServerInfo;
  tools: { name: string; tokens: number }[];
  totalTokens: number;
  findings: Finding[];
  score: number;
  grade: Grade;
  counts: Counts;
}
