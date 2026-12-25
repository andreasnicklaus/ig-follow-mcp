#!/usr/bin/env node
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { readAudit } from "./audit.js";
import { findChromePath } from "./chrome.js";
import { config } from "./config.js";
import { checkRateLimit } from "./ratelimit.js";

/**
 * Static + lightweight live checks: effective config, build state, Chrome,
 * browser session, audit/rate-limit status. Exits 1 when the session is
 * missing (the one thing that blocks follow_user).
 */
function row(label: string, value: string): void {
  console.log(`  ${label.padEnd(15)} ${value}`);
}

async function sessionStatus(): Promise<string> {
  if (!fs.existsSync(config.profileDir)) {
    return "MISSING (no profile dir) — run `npm run login`";
  }
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | null = null;
  try {
    context = await chromium.launchPersistentContext(config.profileDir, {
      headless: true,
      channel: config.browserChannel || undefined,
    });
    const cookies = await context.cookies("https://www.instagram.com");
    return cookies.some((c) => c.name === "sessionid" && c.value.length > 0)
      ? "present (sessionid cookie found)"
      : "MISSING — run `npm run login`";
  } catch (err) {
    const msg = err instanceof Error ? err.message.split("\n")[0] : String(err);
    return `could not check: ${msg}`;
  } finally {
    await context?.close().catch(() => {});
  }
}

console.log("ig-follow-mcp doctor\n");

const serverJs = fileURLToPath(new URL("./server.js", import.meta.url));
row("node", process.version);
row("build", fs.existsSync(serverJs) ? "OK (dist/src/server.js present)" : "MISSING — run `npm run build`");

const chrome = findChromePath();
row("chrome", chrome ?? "not found (set CHROME_PATH or install Chrome)");

row("profile dir", fs.existsSync(config.profileDir) ? config.profileDir : `${config.profileDir} (does not exist yet)`);
const session = await sessionStatus();
row("session", session);

const auditExists = fs.existsSync(config.auditFile);
const entries = readAudit(config.auditFile);
const rate = checkRateLimit(entries, {
  max: config.maxFollowsPerHour,
  windowMs: config.windowMs,
});
row(
  "rate limit",
  auditExists
    ? `${rate.used}/${config.maxFollowsPerHour} used this hour, ${rate.remaining} left` +
        (rate.retryAt ? `, next slot ${rate.retryAt}` : "")
    : "no audit log yet (0 used)",
);
row("audit log", auditExists ? `${config.auditFile} (${entries.length} entries)` : `${config.auditFile} (will be created)`);

console.log("\n  config:");
row("  maxFollows", String(config.maxFollowsPerHour));
row("  maxChecks", config.maxChecksPerHour === null ? "unlimited (IG_MAX_CHECKS_PER_HOUR unset)" : String(config.maxChecksPerHour));
row("  loginWait", `${config.loginWaitMs} ms (MCP) / ${config.manualLoginWaitMs} ms (npm run login)`);
row("  browser", config.browserChannel || "(bundled Chromium)");
row("  attempts", `read=${config.readAttempts}, verify=${config.verifyAttempts}`);
row(
  "  labels",
  Object.keys(config.labelOverrides).length
    ? `overrides: ${Object.entries(config.labelOverrides).map(([k, v]) => `${k}=[${v.join(", ")}]`).join("; ")}`
    : "defaults (bilingual EN/DE)",
);

// Exit 1 when the session is missing: that is the one thing blocking follow_user.
process.exitCode = session.startsWith("MISSING") ? 1 : 0;
