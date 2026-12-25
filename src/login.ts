#!/usr/bin/env node
import { config } from "./config.js";
import { ensureSession, openSession } from "./session.js";

/** Interactive login: opens the headed browser and waits for you to authenticate. */
const waitMs = config.manualLoginWaitMs;
const context = await openSession();
try {
  console.log(
    `Browser open. Log in as the target account${waitMs >= 60_000 ? ` (waiting up to ${Math.round(waitMs / 60_000)} minutes` : ""}).` +
      " If Instagram shows a captcha/checkpoint, solve it manually in that window.",
  );
  const result = await ensureSession(context, { waitMs });
  if (result.ok) {
    console.log("Login successful. Session saved to the profile directory.");
  } else if (result.reason === "closed") {
    console.error(
      "The browser window was closed before login completed. Run npm run login again when ready.",
    );
    process.exitCode = 1;
  } else if (result.reason === "checkpoint") {
    console.error(
      "Instagram is showing a security checkpoint. Complete it in the browser window, then run npm run login again.",
    );
    process.exitCode = 1;
  } else {
    console.error(
      "Login timed out; the browser window is closing. Run npm run login again when ready — any progress (captcha solved, partially entered login) may be remembered in the profile.",
    );
    process.exitCode = 1;
  }
} finally {
  await context.close();
}
