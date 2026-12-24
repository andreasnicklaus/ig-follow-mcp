#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { appendAudit, readAudit } from "./audit.js";
import { config } from "./config.js";
import { performFollow } from "./follow.js";
import { checkRateLimit } from "./ratelimit.js";
import { ensureSession, openSession } from "./session.js";

const server = new McpServer({ name: "ig-follow", version: "0.1.0" });

function text(payload: unknown, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
    isError,
  };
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
      try {
        const session = await ensureSession(context);
        if (!session.ok) {
          const message =
            session.reason === "timeout"
              ? `Instagram login not completed within ${Math.round(config.loginWaitMs / 1000)}s, so the browser was closed without following. Run \`npm run login\` (waits up to 10 minutes, solves space for any captcha), then call follow_user again.`
              : "Instagram is showing a security checkpoint (challenge/checkpoint page). Complete it manually via `npm run login`; this tool will not attempt to solve it.";
          appendAudit(config.auditFile, {
            ts: new Date().toISOString(),
            username,
            result: "login_required",
            detail: message,
          });
          return text({ status: "login_required", message }, true);
        }

        const page = context.pages()[0] ?? (await context.newPage());
        const result = await performFollow(page, username);

        appendAudit(config.auditFile, {
          ts: new Date().toISOString(),
          username,
          result: result.status,
          clicked: result.status === "followed" || result.status === "requested",
          ...(result.status === "error" ? { detail: result.message } : {}),
        });

        return text(
          { username, ...result },
          result.status === "error",
        );
      } finally {
        await context.close();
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

const transport = new StdioServerTransport();
await server.connect(transport);
