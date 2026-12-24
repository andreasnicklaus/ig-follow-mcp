#!/usr/bin/env node
import { ensureSession, openSession } from "./session.js";

/** Interactive login: opens the headed browser and waits for you to authenticate. */
const context = await openSession();
try {
  const result = await ensureSession(context);
  if (result.ok) {
    console.log("Login successful. Session saved to the profile directory.");
  } else if (result.reason === "checkpoint") {
    console.error(
      "Instagram is showing a security checkpoint. Complete it in the browser window, then run npm run login again.",
    );
    process.exitCode = 1;
  } else {
    console.error("Login timed out. The browser window stays open; run npm run login again when ready.");
    process.exitCode = 1;
  }
} finally {
  await context.close();
}
