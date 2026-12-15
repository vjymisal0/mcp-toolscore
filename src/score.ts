import type { Finding, Grade } from './types.js';

export const PENALTY = { error: 10, warn: 3, info: 1 } as const;
export const TOKEN_FREE = 5000;
export const TOKEN_STEP = 500;
export const TOKEN_CAP = 30;

/** 0-100 score: start at 100, subtract per finding and per 500 tokens above 5,000 (max 30). */
export function score(findings: Finding[], totalTokens: number): { score: number; grade: Grade } {
  let s = 100;
  for (const f of findings) s -= PENALTY[f.severity] ?? 0;
  const over = Math.max(0, totalTokens - TOKEN_FREE);
  s -= Math.min(TOKEN_CAP, Math.floor(over / TOKEN_STEP));
  s = Math.max(0, Math.min(100, s));
  return { score: s, grade: gradeOf(s) };
}

export function gradeOf(s: number): Grade {
  if (s >= 90) return 'A';
  if (s >= 75) return 'B';
  if (s >= 50) return 'C';
  return 'F';
}
