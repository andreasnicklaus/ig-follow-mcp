import { chromium } from "playwright";
import { config } from "./config.js";

export type Session = Awaited<ReturnType<typeof openSession>>;

/** Open (or reuse) the persistent headed browser profile. The session cookie on disk IS the credential. */
export async function openSession() {
  const context = await chromium.launchPersistentContext(config.profileDir, {
    headless: false,
  });
  return context;
}

export async function hasSession(context: Awaited<ReturnType<typeof openSession>>): Promise<boolean> {
  const cookies = await context.cookies("https://www.instagram.com");
  return cookies.some((c) => c.name === "sessionid" && c.value.length > 0);
}

/**
 * Option C login flow: if no session, show the login page and wait up to loginWaitMs
 * for the user to authenticate in the headed browser. The session persists to
 * config.profileDir the moment the cookies are set.
 */
export async function ensureSession(
  context: Awaited<ReturnType<typeof openSession>>,
): Promise<{ ok: true } | { ok: false; reason: "timeout" | "checkpoint" }> {
  if (await hasSession(context)) return { ok: true };

  const page = context.pages()[0] ?? (await context.newPage());
  await page.goto("https://www.instagram.com/accounts/login/");

  const deadline = Date.now() + config.loginWaitMs;
  while (Date.now() < deadline) {
    if (await hasSession(context)) return { ok: true };
    const url = page.url();
    if (url.includes("/challenge/") || url.includes("/checkpoint/")) {
      return { ok: false, reason: "checkpoint" };
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { ok: false, reason: "timeout" };
}
