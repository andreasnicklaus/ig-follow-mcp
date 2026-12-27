import assert from "node:assert/strict";
import { test } from "node:test";
import { checkRateLimit } from "../src/ratelimit.js";
import type { AuditEntry } from "../src/audit.js";

const HOUR = 60 * 60 * 1000;

function clicked(ts: string): AuditEntry {
  return { ts, username: "someuser", result: "followed", clicked: true };
}

test("allows action when no entries exist", () => {
  const r = checkRateLimit([], { max: 5, windowMs: HOUR, now: Date.parse("2026-12-24T12:00:00Z") });
  assert.equal(r.allowed, true);
  assert.equal(r.remaining, 5);
  assert.equal(r.retryAt, null);
});

test("counts only clicks inside the window", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const entries = [
    clicked(new Date(now - 10 * 60 * 1000).toISOString()), // in window
    clicked(new Date(now - 2 * HOUR).toISOString()), // outside window
    { ts: new Date(now - 5 * 60 * 1000).toISOString(), username: "x", result: "not_found" }, // not a click
  ];
  const r = checkRateLimit(entries, { max: 5, windowMs: HOUR, now });
  assert.equal(r.allowed, true);
  assert.equal(r.remaining, 4);
});

test("blocks at the cap and reports when the oldest click expires", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const oldest = new Date(now - 30 * 60 * 1000).toISOString(); // 30 min old
  const entries = [oldest, ...Array(4)].map((_, i) =>
    i === 0 ? clicked(oldest) : clicked(new Date(now - (10 + i) * 60 * 1000).toISOString()),
  );
  const r = checkRateLimit(entries, { max: 5, windowMs: HOUR, now });
  assert.equal(r.allowed, false);
  assert.equal(r.remaining, 0);
  assert.equal(r.retryAt, new Date(Date.parse(oldest) + HOUR).toISOString());
});

test("exactly max-1 still allowed", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const entries = Array.from({ length: 4 }, (_, i) =>
    clicked(new Date(now - (i + 1) * 60 * 1000).toISOString()),
  );
  const r = checkRateLimit(entries, { max: 5, windowMs: HOUR, now });
  assert.equal(r.allowed, true);
  assert.equal(r.remaining, 1);
});

test("custom match replaces the default clicked-true filter", () => {
  const now = Date.parse("2026-12-24T12:00:00Z");
  const entries: AuditEntry[] = [
    // Two check entries in window — counted by the custom match…
    { ts: new Date(now - 10 * 60 * 1000).toISOString(), username: "a", action: "check", result: "following", clicked: false },
    { ts: new Date(now - 20 * 60 * 1000).toISOString(), username: "b", action: "check", result: "not_following", clicked: false },
    // …while a real follow click is ignored, because the match says so.
    { ts: new Date(now - 5 * 60 * 1000).toISOString(), username: "c", action: "follow", result: "followed", clicked: true },
  ];
  const r = checkRateLimit(entries, {
    max: 2,
    windowMs: HOUR,
    now,
    match: (e) => e.action === "check",
  });
  assert.equal(r.allowed, false);
  assert.equal(r.used, 2);
  assert.equal(r.remaining, 0);
  assert.equal(r.retryAt, new Date(Date.parse(entries[1].ts) + HOUR).toISOString());
});
