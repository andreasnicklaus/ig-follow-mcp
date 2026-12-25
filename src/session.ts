import { chromium } from "playwright";
import { config } from "./config.js";

export type Session = Awaited<ReturnType<typeof openSession>>;

/** Open (or reuse) the persistent headed browser profile. The session cookie on disk IS the credential. */
export async function openSession() {
  const base = { headless: false } as const;
  try {
    // Real installed Chrome: a normal, trusted fingerprint without any patches.
    return await chromium.launchPersistentContext(config.profileDir, {
      ...base,
      channel: config.browserChannel || undefined,
    });
  } catch (err) {
    if (!config.browserChannel) throw err;
    // Chrome not installed (or failed to launch): fall back to bundled Chromium.
    return chromium.launchPersistentContext(config.profileDir, base);
  }
}

export async function hasSession(context: Awaited<ReturnType<typeof openSession>>): Promise<boolean> {
  try {
    const cookies = await context.cookies("https://www.instagram.com");
    return cookies.some((c) => c.name === "sessionid" && c.value.length > 0);
  } catch {
    // Browser/context was closed while we were polling.
    return false;
  }
}

/**
 * Option C login flow: if no session, show the login page and wait up to loginWaitMs
 * for the user to authenticate in the headed browser. The session persists to
 * config.profileDir the moment the cookies are set.
 */
export async function ensureSession(
  context: Awaited<ReturnType<typeof openSession>>,
  opts: { waitMs?: number; bailOnCheckpoint?: boolean } = {},
): Promise<{ ok: true } | { ok: false; reason: "timeout" | "checkpoint" | "closed" }> {
  const waitMs = opts.waitMs ?? config.loginWaitMs;
  if (await hasSession(context)) return { ok: true };

  let page;
  try {
    page = context.pages()[0] ?? (await context.newPage());
    await page.goto("https://www.instagram.com/accounts/login/");
  } catch {
    return { ok: false, reason: "closed" };
  }

  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await hasSession(context)) return { ok: true };
    let url: string;
    try {
      url = page.url();
    } catch {
      // Browser window was closed before a session existed.
      return { ok: false, reason: "closed" };
    }
    if (
      opts.bailOnCheckpoint &&
      (url.includes("/challenge/") || url.includes("/checkpoint/"))
    ) {
      return { ok: false, reason: "checkpoint" };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { ok: false, reason: "timeout" };
}
