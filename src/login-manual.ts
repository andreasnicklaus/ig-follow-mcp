#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

/**
 * Opens plain, non-automated Google Chrome pointed at our profile directory.
 * Because no Playwright/CDP is attached, Instagram's captcha behaves normally.
 * Log in there, close the window, then run `npm run login` to verify the session.
 */
const candidates = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  path.join(process.env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
].filter((p): p is string => Boolean(p));

const chrome = candidates.find((p) => fs.existsSync(p));
if (!chrome) {
  console.error(
    "Google Chrome not found. Set CHROME_PATH to chrome.exe and run again.",
  );
  process.exit(1);
}

fs.mkdirSync(config.profileDir, { recursive: true });

console.log("Opening plain Chrome (no automation attached).");
console.log(`Profile directory: ${config.profileDir}`);
console.log("1. Log in as the target account — the captcha should respond normally.");
console.log("2. When logged in, close that Chrome window.");
console.log("3. Run `npm run login` to verify the saved session, then tell the agent.");

spawn(chrome, [`--user-data-dir=${config.profileDir}`, "https://www.instagram.com/"], {
  stdio: "ignore",
  detached: true,
}).unref();
