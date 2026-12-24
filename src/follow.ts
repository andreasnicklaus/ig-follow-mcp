/** Minimal page abstraction so the follow state machine is unit-testable without a browser. */
export interface LocatorLike {
  count(): Promise<number>;
  click(): Promise<void>;
}

export interface PageLike {
  // Playwright returns Response | null; tests return void. Either is fine.
  goto(url: string): Promise<unknown>;
  getByRole(
    role: "button",
    opts: { name: string; exact?: boolean },
  ): LocatorLike;
  locator(selector: string): LocatorLike;
}

export type FollowState =
  | "not_found"
  | "already_following"
  | "already_requested"
  | "can_follow"
  | "unknown";

export type FollowResult =
  | { status: "followed" | "requested" }
  | { status: "not_found" | "already_following" | "already_requested" }
  | { status: "error"; message: string };

const PROFILE_URL = (username: string) => `https://www.instagram.com/${username}/`;
const NOT_FOUND_TEXT = "Sorry, this page isn't available.";

/** Read the current relationship state from an open profile page. */
export async function readFollowState(page: PageLike): Promise<FollowState> {
  if ((await page.locator(`text=${NOT_FOUND_TEXT}`).count()) > 0) {
    return "not_found";
  }
  if ((await page.getByRole("button", { name: "Following", exact: true }).count()) > 0) {
    return "already_following";
  }
  if ((await page.getByRole("button", { name: "Requested", exact: true }).count()) > 0) {
    return "already_requested";
  }
  if (
    (await page.getByRole("button", { name: "Follow", exact: true }).count()) > 0 ||
    (await page.getByRole("button", { name: "Follow back", exact: true }).count()) > 0
  ) {
    return "can_follow";
  }
  return "unknown";
}

/**
 * Navigate to the profile, click Follow exactly once, and verify the state changed.
 * `sleep` and `attempts` are injectable so tests run without timers.
 */
export async function performFollow(
  page: PageLike,
  username: string,
  opts: { sleep?: (ms: number) => Promise<void>; attempts?: number } = {},
): Promise<FollowResult> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const attempts = opts.attempts ?? 5;

  await page.goto(PROFILE_URL(username));
  const before = await readFollowState(page);

  if (before === "not_found") return { status: "not_found" };
  if (before === "already_following") return { status: "already_following" };
  if (before === "already_requested") return { status: "already_requested" };
  if (before !== "can_follow") {
    return {
      status: "error",
      message:
        `Could not find a Follow button on @${username}. The page layout may have changed, or Instagram is showing an interstitial. ` +
        "Check the open browser window, close any dialog, then retry.",
    };
  }

  const followBtn = page.getByRole("button", { name: "Follow back", exact: true });
  const target = (await followBtn.count()) > 0
    ? followBtn
    : page.getByRole("button", { name: "Follow", exact: true });
  await target.click();

  // Verify: the button must become Following (public) or Requested (private).
  for (let i = 0; i < attempts; i++) {
    await sleep(400);
    const after = await readFollowState(page);
    if (after === "already_following") return { status: "followed" };
    if (after === "already_requested") return { status: "requested" };
    if (after === "not_found") break;
  }

  return {
    status: "error",
    message:
      `Clicked Follow on @${username} but the button did not change to Following/Requested. ` +
      "Do not retry automatically; check the account state in the browser window first.",
  };
}
