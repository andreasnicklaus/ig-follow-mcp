import path from "node:path";
import type { LabelKey } from "./follow.js";

/**
 * Canonical label keys, validated for IG_LABELS_JSON. Typed as LabelKey so a
 * stale key fails compilation; follow.ts asserts the reverse direction.
 */
export const LABEL_KEYS: readonly LabelKey[] = [
  "notFound",
  "following",
  "requested",
  "followBack",
  "follow",
];

export interface Config {
  profileDir: string;
  auditFile: string;
  maxFollowsPerHour: number;
  /**
   * Hourly cap on check_follow_state calls. null = unlimited (the default):
   * checks are read-only, so they are only capped when explicitly configured.
   */
  maxChecksPerHour: number | null;
  /** Fixed one-hour rate-limit window. */
  windowMs: number;
  /** How long follow_user waits for interactive login (MCP tool path). */
  loginWaitMs: number;
  /** How long `npm run login` waits — longer, because a human solves captchas. */
  manualLoginWaitMs: number;
  /** "" = Playwright's bundled Chromium instead of installed Chrome. */
  browserChannel: string;
  /** SPA render-poll attempts before declaring the page unreadable. */
  readAttempts: number;
  /** Post-click verification attempts before declaring verification_failed. */
  verifyAttempts: number;
  labelOverrides: Record<string, string[]>;
}

type Env = Record<string, string | undefined>;

/** Unset/empty = null (no limit at all); otherwise validated like a required positive int. */
function optionalPositiveInt(env: Env, name: string): number | null {
  const raw = env[name];
  if (raw === undefined || raw === "") return null;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

function positiveInt(env: Env, name: string, fallback: number): number {
  return optionalPositiveInt(env, name) ?? fallback;
}

function parseLabelOverrides(raw: string | undefined): Record<string, string[]> {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `IG_LABELS_JSON is not valid JSON: ${err instanceof Error ? err.message : String(err)}. ` +
        `Example: IG_LABELS_JSON='{"following":["Gefolgt"]}'`,
    );
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      `IG_LABELS_JSON must be a JSON object mapping a label key to a string array. ` +
        `Valid keys: ${LABEL_KEYS.join(", ")}`,
    );
  }
  const out: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!LABEL_KEYS.includes(key as LabelKey)) {
      throw new Error(
        `IG_LABELS_JSON: unknown label key "${key}". Valid keys: ${LABEL_KEYS.join(", ")}`,
      );
    }
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      value.some((v) => typeof v !== "string")
    ) {
      throw new Error(
        `IG_LABELS_JSON: "${key}" must be a non-empty array of strings, e.g. ["Gefolgt"]`,
      );
    }
    out[key] = value as string[];
  }
  return out;
}

/** Pure so it can be unit-tested with a fake env. */
export function parseConfig(env: Env): Config {
  const root = env.IG_FOLLOW_ROOT ?? process.cwd();
  const config: Config = {
    profileDir: env.IG_PROFILE_DIR ?? path.join(root, ".secrets", "profile"),
    auditFile: env.IG_AUDIT_FILE ?? path.join(root, "logs", "follows.jsonl"),
    maxFollowsPerHour: positiveInt(env, "IG_MAX_FOLLOWS_PER_HOUR", 5),
    maxChecksPerHour: optionalPositiveInt(env, "IG_MAX_CHECKS_PER_HOUR"),
    windowMs: 60 * 60 * 1000,
    loginWaitMs: positiveInt(env, "IG_LOGIN_WAIT_MS", 120_000),
    manualLoginWaitMs: positiveInt(env, "IG_MANUAL_LOGIN_WAIT_MS", 600_000),
    browserChannel: env.IG_BROWSER_CHANNEL ?? "chrome",
    readAttempts: positiveInt(env, "IG_READ_ATTEMPTS", 25),
    verifyAttempts: positiveInt(env, "IG_VERIFY_ATTEMPTS", 5),
    labelOverrides: parseLabelOverrides(env.IG_LABELS_JSON),
  };
  if (!config.profileDir) throw new Error("IG_PROFILE_DIR must not be empty");
  if (!config.auditFile) throw new Error("IG_AUDIT_FILE must not be empty");
  return config;
}

/** All configuration is read once at boot. No secrets: the credential is the browser session on disk. */
export const config = parseConfig(process.env);
