import type { AuditEntry } from "./audit.js";

export interface RateCheck {
  allowed: boolean;
  used: number;
  remaining: number;
  retryAt: string | null;
}

/** Counts audit entries where a Follow click happened within the trailing window. */
export function checkRateLimit(
  entries: AuditEntry[],
  opts: { max: number; windowMs: number; now?: number },
): RateCheck {
  const now = opts.now ?? Date.now();
  const windowStart = now - opts.windowMs;
  const clicked = entries.filter(
    (e) => e.clicked === true && Date.parse(e.ts) >= windowStart,
  );
  const used = clicked.length;
  if (used >= opts.max) {
    const oldest = clicked.reduce(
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
