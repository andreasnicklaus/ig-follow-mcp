import type { AuditEntry } from "./audit.js";

export interface RateCheck {
  allowed: boolean;
  used: number;
  remaining: number;
  retryAt: string | null;
}

/**
 * Counts audit entries within the trailing window that match `match`.
 * Default: entries where a Follow click happened — what consumes follow quota.
 * check_follow_state passes `e => e.action === "check"` for its own cap.
 */
export function checkRateLimit(
  entries: AuditEntry[],
  opts: {
    max: number;
    windowMs: number;
    now?: number;
    match?: (entry: AuditEntry) => boolean;
  },
): RateCheck {
  const now = opts.now ?? Date.now();
  const windowStart = now - opts.windowMs;
  const match = opts.match ?? ((e: AuditEntry) => e.clicked === true);
  const counted = entries.filter(
    (e) => match(e) && Date.parse(e.ts) >= windowStart,
  );
  const used = counted.length;
  if (used >= opts.max) {
    const oldest = counted.reduce(
      (min, e) => Math.min(min, Date.parse(e.ts)),
      Infinity,
    );
    return {
      allowed: false,
      used,
      remaining: 0,
      retryAt: new Date(oldest + opts.windowMs).toISOString(),
    };
  }
  return {
    allowed: true,
    used,
    remaining: opts.max - used,
    retryAt: null,
  };
}
