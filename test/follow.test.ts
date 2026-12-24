import assert from "node:assert/strict";
import { test } from "node:test";
import { performFollow, readFollowState } from "../src/follow.js";
import type { LocatorLike, PageLike } from "../src/follow.js";

/**
 * Scripted fake: a map of role+name (or selector) -> present.
 * `afterClick` swaps the button set once Follow is clicked, so the
 * verification loop in performFollow can observe the state change.
 */
function fakePage(opts: {
  buttons: string[];
  notFound?: boolean;
  afterClick?: string[];
  clickThrows?: string;
}): { page: PageLike; clicked: string[] } {
  let buttons = [...opts.buttons];
  const clicked: string[] = [];
  const locator = (label: string): LocatorLike => ({
    count: async () => {
      if (label.startsWith("text=")) {
        return opts.notFound ? 1 : 0;
      }
      // getByRole builds "button:<name>"; the script uses bare button names
      const name = label.startsWith("button:") ? label.slice("button:".length) : label;
      return buttons.includes(name) ? 1 : 0;
    },
    click: async () => {
      if (opts.clickThrows) throw new Error(opts.clickThrows);
      clicked.push(label);
      if (opts.afterClick) buttons = [...opts.afterClick];
    },
  });
  const page: PageLike = {
    goto: async () => {},
    getByRole: (_role, { name }) => locator(`button:${name}`),
    locator,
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
