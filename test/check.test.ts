import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuditEntry } from "../src/audit.js";
import { parseConfig } from "../src/config.js";
import { performCheck } from "../src/follow.js";
import type { LocatorLike, PageLike } from "../src/follow.js";
import { checkRateLimit } from "../src/ratelimit.js";

/**
 * Scripted fake page for check_follow_state: `buttons` render as native ARIA
 * buttons, `textOnly` as plain text (Instagram does both). Every click is
 * recorded so tests can assert a check never presses anything.
 */
function fakePage(opts: {
  buttons?: string[];
  textOnly?: string[];
  notFound?: boolean;
  /** Simulates the SPA render race: the first N state reads see a blank page. */
  blankReads?: number;
}): { page: PageLike; clicked: string[] } {
  const buttons = [...(opts.buttons ?? [])];
  const textOnly = [...(opts.textOnly ?? [])];
  const clicked: string[] = [];
  let readIndex = 0;

  const strip = (label: string): string => {
    for (const prefix of ["button:", "text:", "text="]) {
      if (label.startsWith(prefix)) return label.slice(prefix.length);
    }
    return label;
  };

  const blank = (): boolean =>
    opts.blankReads !== undefined && readIndex <= opts.blankReads;

  const matchText = (name: string): boolean => {
    if (blank()) return false;
    if (buttons.includes(name) || textOnly.includes(name)) return true;
    // Localized 404 phrases (English "available" / German "verfügbar")
    if (opts.notFound && (name.includes("available") || name.includes("verfügbar"))) return true;
    return false;
  };

  const locator = (label: string): LocatorLike => ({
    count: async () => {
      const name = strip(label);
      // Every readFollowState starts with the English 404 phrase — count reads
      // so blankReads can expire between reads. Must run BEFORE the blank check.
      if (name.includes("Sorry, this page")) readIndex += 1;
      if (blank()) return 0;
      if (label.startsWith("button:")) return buttons.includes(name) ? 1 : 0;
      return matchText(name) ? 1 : 0;
    },
    click: async () => {
      // performCheck has no click path — reaching this line is a bug.
      clicked.push(label);
    },
  });

  const page: PageLike = {
    goto: async () => {},
    getByRole: (_role, { name }) => locator(`button:${name}`),
    getByText: (name) => locator(`text:${name}`),
  };
  return { page, clicked };
}

const noSleep = async () => {};

// --- state → result mapping (each case: zero clicks) ---

test("following: already-following profile maps to state following", async () => {
  const { page, clicked } = fakePage({ buttons: ["Following"] });
  const r = await performCheck(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { state: "following", following: true });
  assert.equal(clicked.length, 0);
});

test("not_following: a Follow button maps to state not_following", async () => {
  const { page, clicked } = fakePage({ buttons: ["Follow"] });
  const r = await performCheck(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { state: "not_following", following: false });
  assert.equal(clicked.length, 0);
});

test("requested: a pending request maps to state requested", async () => {
  const { page, clicked } = fakePage({ buttons: ["Requested"] });
  const r = await performCheck(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { state: "requested", following: false });
  assert.equal(clicked.length, 0);
});

test("not_found: the 404 page maps to not_found", async () => {
  const { page, clicked } = fakePage({ buttons: [], notFound: true });
  const r = await performCheck(page, "ghostuser", { sleep: noSleep });
  assert.deepEqual(r, { state: "not_found", following: null });
  assert.equal(clicked.length, 0);
});

test("German UI: 'Gefolgt' maps to following, never clicks", async () => {
  const { page, clicked } = fakePage({ buttons: ["Gefolgt"] });
  const r = await performCheck(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { state: "following", following: true });
  assert.equal(clicked.length, 0);
});

test("German UI: 'Auch folgen' maps to not_following", async () => {
  const { page, clicked } = fakePage({ buttons: ["Auch folgen"] });
  const r = await performCheck(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { state: "not_following", following: false });
  assert.equal(clicked.length, 0);
});

// --- unreadable page: unknown, not an error ---

test("unknown: blank page yields reason plus diagnostics, still no click", async () => {
  const { page, clicked } = fakePage({ blankReads: 999, buttons: ["Follow"] });
  const r = await performCheck(page, "someuser", {
    sleep: noSleep,
    readAttempts: 3,
    describePage: async () => "url=https://www.instagram.com/someuser/ | button: 0",
  });
  assert.equal(r.state, "unknown");
  if (r.state === "unknown") {
    assert.equal(r.following, null);
    assert.match(r.reason, /never rendered a recognizable follow control/);
    assert.equal(r.diagnostics, "url=https://www.instagram.com/someuser/ | button: 0");
  }
  assert.equal(clicked.length, 0);
});

test("unknown: a failing describePage still yields a diagnostics string", async () => {
  const { page } = fakePage({ blankReads: 999 });
  const r = await performCheck(page, "someuser", {
    sleep: noSleep,
    readAttempts: 2,
    describePage: async () => {
      throw new Error("browser gone");
    },
  });
  assert.equal(r.state, "unknown");
  if (r.state === "unknown") {
    assert.match(r.diagnostics ?? "", /Page diagnostics failed: browser gone/);
  }
});

test("unknown: no describePage provided simply omits diagnostics", async () => {
  const { page } = fakePage({ blankReads: 999 });
  const r = await performCheck(page, "someuser", { sleep: noSleep, readAttempts: 2 });
  assert.equal(r.state, "unknown");
  if (r.state === "unknown") {
    assert.equal(r.diagnostics, undefined);
  }
});

// --- SPA render race (same polling as follow_user) ---

test("render race: polls until the SPA has rendered the controls", async () => {
  const { page, clicked } = fakePage({ blankReads: 2, buttons: ["Auch folgen"] });
  const r = await performCheck(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { state: "not_following", following: false });
  assert.equal(clicked.length, 0);
});

// --- rate limit: unset by default = no limit at all ---

test("IG_MAX_CHECKS_PER_HOUR is unset by default, so checks are unlimited", () => {
  const c = parseConfig({});
  assert.equal(c.maxChecksPerHour, null); // the server skips the gate entirely
});

test("check cap counts only action:'check' entries inside the window", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const entries: AuditEntry[] = [
    // in window: counts
    { ts: new Date(now - 10 * 60 * 1000).toISOString(), username: "a", action: "check", result: "following", clicked: false },
    // older than one hour: expired
    { ts: new Date(now - 2 * 60 * 60 * 1000).toISOString(), username: "b", action: "check", result: "following", clicked: false },
    // a real follow click is not a check and must not consume check quota
    { ts: new Date(now - 5 * 60 * 1000).toISOString(), username: "c", action: "follow", result: "followed", clicked: true },
    // legacy entry without an action field: not a check either
    { ts: new Date(now - 5 * 60 * 1000).toISOString(), username: "d", result: "followed", clicked: true },
  ];
  const r = checkRateLimit(entries, {
    max: 2,
    windowMs: 60 * 60 * 1000,
    now,
    match: (e) => e.action === "check",
  });
  assert.equal(r.allowed, true);
  assert.equal(r.used, 1);
  assert.equal(r.remaining, 1);
});

test("check cap blocks with the standard rate_limited shape inputs", () => {
  const now = Date.parse("2026-12-25T12:00:00Z");
  const entries: AuditEntry[] = [30, 10].map((minAgo) => ({
    ts: new Date(now - minAgo * 60 * 1000).toISOString(),
    username: "x",
    action: "check" as const,
    result: "not_following",
    clicked: false,
  }));
  const r = checkRateLimit(entries, {
    max: 2,
    windowMs: 60 * 60 * 1000,
    now,
    match: (e) => e.action === "check",
  });
  assert.equal(r.allowed, false);
  assert.equal(r.remaining, 0);
  // retryAt = when the oldest counted entry leaves the window
  assert.equal(r.retryAt, new Date(Date.parse(entries[0].ts) + 60 * 60 * 1000).toISOString());
});
