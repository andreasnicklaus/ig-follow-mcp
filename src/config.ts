import path from "node:path";

/** All configuration is read once at boot. No secrets: the credential is the browser session on disk. */
const ROOT = process.env.IG_FOLLOW_ROOT ?? process.cwd();

export const config = {
  profileDir: process.env.IG_PROFILE_DIR ?? path.join(ROOT, ".secrets", "profile"),
  auditFile: process.env.IG_AUDIT_FILE ?? path.join(ROOT, "logs", "follows.jsonl"),
  maxFollowsPerHour: Number(process.env.IG_MAX_FOLLOWS_PER_HOUR ?? 5),
  windowMs: 60 * 60 * 1000,
  loginWaitMs: Number(process.env.IG_LOGIN_WAIT_MS ?? 120_000),
  /**
   * Browser "channel": "chrome" uses the real Google Chrome installed on this
   * machine (normal fingerprint, no patches). Set IG_BROWSER_CHANNEL="" to use
   * Playwright's bundled Chromium instead.
   */
  browserChannel: process.env.IG_BROWSER_CHANNEL ?? "chrome",
  /**
   * Optional per-label overrides so a wrong/changed Instagram label can be
   * fixed without a rebuild, e.g. IG_LABELS_JSON='{"following":["Folge ich"]}'.
   */
  labelOverrides: JSON.parse(process.env.IG_LABELS_JSON ?? "{}") as Record<string, string[]>,
};

if (!Number.isFinite(config.maxFollowsPerHour) || config.maxFollowsPerHour < 1) {
  throw new Error("IG_MAX_FOLLOWS_PER_HOUR must be a positive number");
}
