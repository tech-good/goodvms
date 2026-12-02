// Rate limits (ACC-4): an in-memory sliding window per key, such as an IP
// address or an account. One app process serves an installation, so
// memory is enough; a restart resetting the counts is acceptable.

export type Rule = { limit: number; windowMs: number };

export const RULES = {
  /** Every request a person makes through a form. */
  general: { limit: 120, windowMs: 60_000 },
  signInByIp: { limit: 20, windowMs: 15 * 60_000 },
  signInByAccount: { limit: 10, windowMs: 15 * 60_000 },
  codeByIp: { limit: 20, windowMs: 15 * 60_000 },
  signUpByIp: { limit: 10, windowMs: 60 * 60_000 },
  emailByAddress: { limit: 5, windowMs: 60 * 60_000 },
} satisfies Record<string, Rule>;

const hits = new Map<string, number[]>();
let lastSweep = Date.now();

export function allow(key: string, rule: Rule, now = Date.now()): boolean {
  sweep(now);
  const recent = (hits.get(key) ?? []).filter((t) => now - t < rule.windowMs);
  if (recent.length >= rule.limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

function sweep(now: number) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [key, times] of hits) {
    if (!times.length || now - times[times.length - 1]! > 3_600_000) hits.delete(key);
  }
}

export function resetRateLimits() {
  hits.clear();
}
