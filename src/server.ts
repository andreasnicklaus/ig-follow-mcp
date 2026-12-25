#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Page } from "playwright";
import { z } from "zod";
import { appendAudit, readAudit } from "./audit.js";
import { config } from "./config.js";
import { performCheck, performFollow } from "./follow.js";
import { checkRateLimit } from "./ratelimit.js";
import { ensureSession, openSession } from "./session.js";

const server = new McpServer({ name: "ig-follow", version: "0.1.0" });

function text(payload: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    isError,
  };
}

/**
 * Dumps the page's real controls (element counts, labels, follow-related
 * text) so an unreadable-page error says what Instagram actually rendered.
 */
async function describePage(page: Page): Promise<string> {
  const parts: string[] = [`url=${page.url()}`];
  for (const sel of ["button", '[role="button"]', "a"]) {
    const loc = page.locator(sel);
    const total = await loc.count();
    parts.push(`${sel}: ${total}`);
    const n = Math.min(total, 25);
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      const text = (await el.textContent())?.replace(/\s+/g, " ").trim();
      const aria = await el.getAttribute("aria-label");
      if (text || aria) {
        parts.push(`${sel}[${i}]="${text ?? ""}"${aria ? ` aria="${aria}"` : ""}`);
      }
    }
  }
  // Any element mentioning follow/folgen — reveals controls that are
  // neither <button> nor <a> (e.g. a plain div with a click handler).
  const followish = page.locator("text=/folgen|follow/i");
  const m = Math.min(await followish.count(), 10);
  for (let i = 0; i < m; i++) {
    const el = followish.nth(i);
    const tag = await el.evaluate((e) => e.tagName.toLowerCase());
    const text = (await el.textContent())?.replace(/\s+/g, " ").trim();
    parts.push(`${tag}~"${text}"`);
  }
  return parts.join(" | ") || "no elements found";
}

/** Per-tool wording for login_required messages (shared by both tools). */
const LOGIN_VERBS = {
  follow_user: { without: "without following", nothing: "nothing was followed" },
  check_follow_state: { without: "without checking", nothing: "nothing was checked" },
} as const;

/** The three ensureSession failure reasons, phrased for the calling tool. */
function loginRequiredMessage(
  tool: keyof typeof LOGIN_VERBS,
  reason: "timeout" | "closed" | "checkpoint",
): string {
  const verb = LOGIN_VERBS[tool];
  return reason === "timeout"
    ? `Instagram login not completed within ${Math.round(config.loginWaitMs / 1000)}s, so the browser was closed ${verb.without}. Run \`npm run login\` (waits up to 10 minutes, time to solve any captcha), then call ${tool} again.`
    : reason === "closed"
      ? `The login browser window was closed before a session existed, so ${verb.nothing}. Run \`npm run login\`, then call ${tool} again.`
      : "Instagram is showing a security checkpoint (challenge/checkpoint page). Complete it manually via `npm run login`; this tool will not attempt to solve it.";
}

server.registerTool(
  "follow_user",
  {
    title: "Follow an Instagram user",
    description:
      "Follow one Instagram account as the logged-in profile. Rate-limited to " +
      `${config.maxFollowsPerHour} follows per hour. Every call is audited to logs/follows.jsonl. ` +
      "Idempotent: already-following and pending requests are reported, never repeated.",
    inputSchema: {
      username: z
        .string()
        .regex(
          /^[A-Za-z0-9._]{1,30}$/,
          "Invalid Instagram username: letters, numbers, dots and underscores only, max 30 chars",
        )
        .describe("Instagram username without the @ prefix"),
    },
  },
  async ({ username }) => {
    try {
      // Rate limit BEFORE any browser action.
      const rate = checkRateLimit(readAudit(config.auditFile), {
        max: config.maxFollowsPerHour,
        windowMs: config.windowMs,
      });
      if (!rate.allowed) {
        return text(
          {
            status: "rate_limited",
            message: `Hourly follow cap (${config.maxFollowsPerHour}) reached. No browser was opened. Retry after ${rate.retryAt}.`,
            retryAt: rate.retryAt,
          },
          true,
        );
      }

      const context = await openSession();
      // When the page can't be understood (no Follow button), leave the browser
      // open so the user can inspect what Instagram actually shows.
      let keepOpenForInspection = false;
      try {
        const session = await ensureSession(context, { bailOnCheckpoint: true });
        if (!session.ok) {
          const message = loginRequiredMessage("follow_user", session.reason);
          appendAudit(config.auditFile, {
            ts: new Date().toISOString(),
            username,
            action: "follow",
            result: "login_required",
            detail: message,
          });
          return text({ status: "login_required", message }, true);
        }

        const page = context.pages()[0] ?? (await context.newPage());
        const result = await performFollow(page, username, {
          describePage: () => describePage(page),
          readAttempts: config.readAttempts,
          attempts: config.verifyAttempts,
        });
        keepOpenForInspection = result.status === "error" && result.code === "no_follow_button";

        appendAudit(config.auditFile, {
          ts: new Date().toISOString(),
          username,
          action: "follow",
          result: result.status,
          clicked: result.status === "followed" || result.status === "requested",
          ...(result.status === "error" ? { detail: result.message } : {}),
        });

        return text(
          { username, ...result },
          result.status === "error",
        );
      } finally {
        if (!keepOpenForInspection) await context.close();
      }
    } catch (err) {
      // Unexpected failure (browser crash, disk error): report, never swallow.
      const message = err instanceof Error ? err.message : String(err);
      return text(
        {
          status: "error",
          message: `follow_user failed before completing: ${message}. Nothing was clicked; check that Playwright's Chromium is installed (npx playwright install chromium) and retry.`,
        },
        true,
      );
    }
  },
);

server.registerTool(
  "check_follow_state",
  {
    title: "Check follow state (read-only)",
    description:
      "Read-only: reports whether the logged-in profile already follows this account " +
      "(following / not_following / requested). Never clicks anything. " +
      (config.maxChecksPerHour === null
        ? "Not rate-limited (IG_MAX_CHECKS_PER_HOUR unset). "
        : `Rate-limited to ${config.maxChecksPerHour} checks per hour. `) +
      "Every call is audited to logs/follows.jsonl.",
    inputSchema: {
      username: z
        .string()
        .regex(
          /^[A-Za-z0-9._]{1,30}$/,
          "Invalid Instagram username: letters, numbers, dots and underscores only, max 30 chars",
        )
        .describe("Instagram username without the @ prefix"),
    },
  },
  async ({ username }) => {
    try {
      // Optional cap, checked BEFORE any browser action. Unset = no limit at all.
      if (config.maxChecksPerHour !== null) {
        const rate = checkRateLimit(readAudit(config.auditFile), {
          max: config.maxChecksPerHour,
          windowMs: config.windowMs,
          match: (entry) => entry.action === "check",
        });
        if (!rate.allowed) {
          return text(
            {
              status: "rate_limited",
              message: `Hourly check cap (${config.maxChecksPerHour}) reached. No browser was opened. Retry after ${rate.retryAt}.`,
              retryAt: rate.retryAt,
            },
            true,
          );
        }
      }

      const context = await openSession();
      try {
        const session = await ensureSession(context, { bailOnCheckpoint: true });
        if (!session.ok) {
          const message = loginRequiredMessage("check_follow_state", session.reason);
          appendAudit(config.auditFile, {
            ts: new Date().toISOString(),
            username,
            action: "check",
            clicked: false,
            result: "login_required",
            detail: message,
          });
          return text({ status: "login_required", message }, true);
        }

        const page = context.pages()[0] ?? (await context.newPage());
        const result = await performCheck(page, username, {
          describePage: () => describePage(page),
          readAttempts: config.readAttempts,
        });

        // Every check outcome is audited (rate-limited calls never get here).
        appendAudit(config.auditFile, {
          ts: new Date().toISOString(),
          username,
          action: "check",
          clicked: false,
          result: result.state,
          ...(result.state === "unknown" ? { detail: result.reason } : {}),
        });

        // not_found is a hard failure for a check (the username is wrong or gone).
        if (result.state === "not_found") {
          return text(
            {
              username,
              status: "error",
              message: `Profile @${username} does not exist — Instagram returned its 404 page (recognized in English and German).`,
            },
            true,
          );
        }
        return text({ username, ...result });
      } finally {
        // Checks are read-only: the browser is always closed, no exceptions.
        await context.close();
      }
    } catch (err) {
      // Unexpected failure (browser crash, disk error): report, never swallow.
      const message = err instanceof Error ? err.message : String(err);
      return text(
        {
          status: "error",
          message: `check_follow_state failed before completing: ${message}. Nothing was clicked; check that Playwright's Chromium is installed (npx playwright install chromium) and retry.`,
        },
        true,
      );
    }
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
