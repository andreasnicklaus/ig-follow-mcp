import assert from "node:assert/strict";
import { test } from "node:test";
import { performFollow, readFollowState } from "../src/follow.js";
import type { LocatorLike, PageLike } from "../src/follow.js";

/**
 * Scripted fake: `buttons` are rendered as native ARIA buttons, `textOnly`
 * as text without a button role (Instagram does both). `afterClick` swaps the
 * control set once Follow is clicked, so the verification loop in
 * performFollow can observe the state change.
 */
function fakePage(opts: {
  buttons?: string[];
  textOnly?: string[];
  notFound?: boolean;
  afterClick?: string[];
  clickThrows?: string;
  /** Simulates the SPA render race: the first N state reads see a completely blank page. */
  blankReads?: number;
}): { page: PageLike; clicked: string[] } {
  let buttons = [...(opts.buttons ?? [])];
  let textOnly = [...(opts.textOnly ?? [])];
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
      if (opts.clickThrows) throw new Error(opts.clickThrows);
      clicked.push(label);
      if (opts.afterClick) {
        buttons = [...opts.afterClick];
        textOnly = [];
      }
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

test("reads can_follow when a Follow button is present", async () => {
  const { page } = fakePage({ buttons: ["Follow"] });
  assert.equal(await readFollowState(page), "can_follow");
});

test("reads already_following for Following button (no click possible)", async () => {
  const { page, clicked } = fakePage({ buttons: ["Following"] });
  assert.equal(await readFollowState(page), "already_following");
  assert.equal(clicked.length, 0);
});

test("reads not_found when the Instagram 404 text is on the page", async () => {
  const { page } = fakePage({ buttons: [], notFound: true });
  assert.equal(await readFollowState(page), "not_found");
});

test("follows a public account: clicks Follow, verifies Following", async () => {
  const { page, clicked } = fakePage({
    buttons: ["Follow"],
    afterClick: ["Following"],
  });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "followed" });
  assert.deepEqual(clicked, ["button:Follow"]);
});

test("prefers Follow back over Follow when both exist", async () => {
  const { page, clicked } = fakePage({
    buttons: ["Follow", "Follow back"],
    afterClick: ["Following"],
  });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "followed" });
  assert.deepEqual(clicked, ["button:Follow back"]);
});

test("private account returns requested", async () => {
  const { page } = fakePage({ buttons: ["Follow"], afterClick: ["Requested"] });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "requested" });
});

test("idempotent: already following never clicks", async () => {
  const { page, clicked } = fakePage({ buttons: ["Following"] });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "already_following" });
  assert.equal(clicked.length, 0);
});

test("pending request never clicks again", async () => {
  const { page, clicked } = fakePage({ buttons: ["Requested"] });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "already_requested" });
  assert.equal(clicked.length, 0);
});

test("missing profile returns not_found without clicking", async () => {
  const { page, clicked } = fakePage({ buttons: [], notFound: true });
  const r = await performFollow(page, "ghostuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "not_found" });
  assert.equal(clicked.length, 0);
});

test("click that does not change state returns error, no retry", async () => {
  const { page, clicked } = fakePage({ buttons: ["Follow"] }); // stays Follow after click
  const r = await performFollow(page, "someuser", { sleep: noSleep, attempts: 3 });
  assert.equal(r.status, "error");
  assert.equal(clicked.length, 1); // exactly one click, never retried
});

test("no Follow button at all returns a descriptive error", async () => {
  const { page, clicked } = fakePage({ buttons: ["Message"] });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.equal(r.status, "error");
  if (r.status === "error") assert.match(r.message, /Follow button/);
  assert.equal(clicked.length, 0);
});

// --- German UI (account language is German) ---

test("German UI: reads can_follow for 'Folgen'", async () => {
  const { page } = fakePage({ buttons: ["Folgen"] });
  assert.equal(await readFollowState(page), "can_follow");
});

test("German UI: reads can_follow for 'Auch folgen' (Follow back)", async () => {
  const { page } = fakePage({ buttons: ["Auch folgen"] });
  assert.equal(await readFollowState(page), "can_follow");
});

test("German UI: 'Folge ich' means already following, never clicks", async () => {
  const { page, clicked } = fakePage({ buttons: ["Folge ich"] });
  assert.equal(await readFollowState(page), "already_following");
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "already_following" });
  assert.equal(clicked.length, 0);
});

test("German UI: 'Anfrage gesendet' means pending request, never clicks", async () => {
  const { page, clicked } = fakePage({ buttons: ["Anfrage gesendet"] });
  assert.equal(await readFollowState(page), "already_requested");
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "already_requested" });
  assert.equal(clicked.length, 0);
});

test("German UI: follows via 'Auch folgen', verifies 'Folge ich'", async () => {
  const { page, clicked } = fakePage({
    buttons: ["Auch folgen"],
    afterClick: ["Folge ich"],
  });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "followed" });
  assert.deepEqual(clicked, ["button:Auch folgen"]);
});

test("German UI: missing profile German 404 text returns not_found", async () => {
  const { page, clicked } = fakePage({ buttons: [], notFound: true });
  assert.equal(await readFollowState(page), "not_found");
  const r = await performFollow(page, "ghostuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "not_found" });
  assert.equal(clicked.length, 0);
});

test("label overrides replace defaults (IG_LABELS_JSON escape hatch)", async () => {
  // Simulates a changed Instagram label without a rebuild.
  const original = process.env.IG_LABELS_JSON;
  process.env.IG_LABELS_JSON = JSON.stringify({ following: ["CustomFollowingLabel"] });
  try {
    const { config } = await import("../src/config.js");
    config.labelOverrides = JSON.parse(process.env.IG_LABELS_JSON);
    const { page } = fakePage({ buttons: ["CustomFollowingLabel"] });
    assert.equal(await readFollowState(page), "already_following");
    const { page: english } = fakePage({ buttons: ["Following"] });
    assert.notEqual(await readFollowState(english), "already_following"); // override replaces, not extends
  } finally {
    if (original === undefined) delete process.env.IG_LABELS_JSON;
    else process.env.IG_LABELS_JSON = original;
    const { config } = await import("../src/config.js");
    config.labelOverrides = {};
  }
});

test("text fallback: works when the control is not a native button", async () => {
  const { page, clicked } = fakePage({
    textOnly: ["Auch folgen"],
    afterClick: ["Folge ich"],
  });
  assert.equal(await readFollowState(page), "can_follow");
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "followed" });
  assert.deepEqual(clicked, ["text:Auch folgen"]);
});

test("no_follow_button error includes page diagnostics when provided", async () => {
  const { page } = fakePage({ buttons: ["Message"] });
  const r = await performFollow(page, "someuser", {
    sleep: noSleep,
    describePage: async () => `url=https://www.instagram.com/someuser/ | button[0]="Message"`,
  });
  assert.equal(r.status, "error");
  if (r.status === "error") {
    assert.equal(r.code, "no_follow_button");
    assert.match(r.message, /state: unknown/);
    assert.match(r.message, /Page diagnostics: url=https:\/\/www\.instagram\.com\/someuser\//);
  }
});

test("describePage failure does not break the error path", async () => {
  const { page } = fakePage({ buttons: ["Message"] });
  const r = await performFollow(page, "someuser", {
    sleep: noSleep,
    describePage: async () => {
      throw new Error("browser gone");
    },
  });
  assert.equal(r.status, "error");
  if (r.status === "error") {
    assert.match(r.message, /Page diagnostics failed: browser gone/);
  }
});

test("German UI: 'Gefolgt' means already following, never clicks", async () => {
  const { page, clicked } = fakePage({ buttons: ["Gefolgt"] });
  assert.equal(await readFollowState(page), "already_following");
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "already_following" });
  assert.equal(clicked.length, 0);
});

test("stats counter 'Gefolgt' on an unfollowed profile does not mask the follow button", async () => {
  // The stats row renders "298 Gefolgt" on EVERY profile; a split-span render
  // can expose a bare "Gefolgt" text node. Follow controls are checked first.
  const { page } = fakePage({ buttons: ["Auch folgen"], textOnly: ["Gefolgt"] });
  assert.equal(await readFollowState(page), "can_follow");
});

test("stats counter 'Gefolgt' does not mask a pending request", async () => {
  const { page } = fakePage({ buttons: ["Anfrage gesendet"], textOnly: ["Gefolgt"] });
  assert.equal(await readFollowState(page), "already_requested");
});

test("render race: polls until the SPA has rendered the controls", async () => {
  const { page, clicked } = fakePage({
    blankReads: 2, // first two reads see an empty page
    buttons: ["Auch folgen"],
    afterClick: ["Gefolgt"],
  });
  const r = await performFollow(page, "someuser", { sleep: noSleep });
  assert.deepEqual(r, { status: "followed" });
  assert.deepEqual(clicked, ["button:Auch folgen"]);
});

test("render race: gives up after readAttempts with diagnostics", async () => {
  const { page } = fakePage({
    blankReads: 999, // page never renders
    buttons: ["Auch folgen"],
  });
  const r = await performFollow(page, "someuser", {
    sleep: noSleep,
    readAttempts: 3,
    describePage: async () => "still blank",
  });
  assert.equal(r.status, "error");
  if (r.status === "error") {
    assert.equal(r.code, "no_follow_button");
    assert.match(r.message, /Page diagnostics: still blank/);
  }
});
