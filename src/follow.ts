/** Minimal page abstraction so the follow state machine is unit-testable without a browser. */
import { config, LABEL_KEYS } from "./config.js";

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
  /** Exact-text fallback: Instagram does not always render the follow control as a native button. */
  getByText(text: string, opts?: { exact?: boolean }): LocatorLike;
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
  | {
      status: "error";
      message: string;
      /** "no_follow_button": the page was read but no usable Follow button exists — the browser is closed, the message carries DOM diagnostics. */
      code?: "no_follow_button" | "verification_failed";
    };

/**
 * Result of a read-only check (check_follow_state). `following` is null only
 * when the page could not be read at all ("unknown") or does not exist.
 */
export type CheckResult =
  | { state: "following"; following: true }
  | { state: "not_following"; following: false }
  | { state: "requested"; following: false }
  | { state: "not_found"; following: null }
  | {
      state: "unknown";
      following: null;
      /** Why the relationship could not be read (never a click failure — checks do not click). */
      reason: string;
      /** Human-readable dump of the page's actual controls, when one was provided. */
      diagnostics?: string;
    };

const PROFILE_URL = (username: string) =>
  `https://www.instagram.com/${username}/`;

/**
 * Button/page labels in both languages Instagram may render (account language
 * is typically German here, but can flip to English at any time).
 */
export const LABELS = {
  notFound: [
    "Sorry, this page isn't available.",
    "Diese Seite ist leider nicht verfügbar.",
  ],
  // The German already-following button reads "Gefolgt" (user-verified);
  // "Folge ich" is kept for older/other renders.
  following: ["Following", "Gefolgt", "Folge ich"],
  requested: ["Requested", "Anfrage gesendet"],
  followBack: ["Follow back", "Auch folgen"],
  follow: ["Follow", "Folgen"],
} as const;

export type LabelKey = keyof typeof LABELS;

// Boot-time sync check: LABELS (here) and LABEL_KEYS (config.ts) must agree,
// otherwise an IG_LABELS_JSON override could target a key labels() never reads.
for (const key of Object.keys(LABELS) as LabelKey[]) {
  if (!LABEL_KEYS.includes(key)) {
    throw new Error(`LABELS key "${key}" is missing from LABEL_KEYS in config.ts`);
  }
}
for (const key of LABEL_KEYS) {
  if (!(key in LABELS)) {
    throw new Error(`LABEL_KEYS lists "${key}" which does not exist in LABELS`);
  }
}

/** Runtime overrides (IG_LABELS_JSON='{"following":["..."]}') so a wrong label can be fixed without a rebuild. */
function labels(key: LabelKey): readonly string[] {
  const override = (
    config.labelOverrides as Partial<Record<LabelKey, string[]>>
  )[key];
  return override?.length ? override : LABELS[key];
}

/** First matching locator among the candidate labels, or null. Tries ARIA button role, then exact text. */
async function findButton(
  page: PageLike,
  names: readonly string[],
): Promise<LocatorLike | null> {
  for (const name of names) {
    const byRole = page.getByRole("button", { name, exact: true });
    if ((await byRole.count()) > 0) return byRole;
    const byText = page.getByText(name, { exact: true });
    if ((await byText.count()) > 0) return byText;
  }
  return null;
}

async function anyButton(
  page: PageLike,
  names: readonly string[],
): Promise<boolean> {
  return (await findButton(page, names)) !== null;
}

/** Read the current relationship state from an open profile page. */
export async function readFollowState(page: PageLike): Promise<FollowState> {
  for (const phrase of labels("notFound")) {
    // Substring, case-insensitive by default: matches the localized 404 text.
    if ((await page.getByText(phrase).count()) > 0) return "not_found";
  }
  // Order matters: check actionable follow controls first. The stats row on
  // EVERY profile shows "298 Gefolgt"/"298 Following" — if that ever matches
  // the following-labels, we must already have returned can_follow/requested.
  if (
    (await anyButton(page, labels("followBack"))) ||
    (await anyButton(page, labels("follow")))
  ) {
    return "can_follow";
  }
  if (await anyButton(page, labels("requested"))) return "already_requested";
  if (await anyButton(page, labels("following"))) return "already_following";
  return "unknown";
}

/**
 * Re-read until the SPA has rendered a definite state (or attempts run out).
 * Instagram renders the profile header/actions after the load event, so a
 * single read can race the render and see an empty page.
 */
async function pollFollowState(
  page: PageLike,
  opts: { sleep: (ms: number) => Promise<void>; readAttempts: number },
): Promise<FollowState> {
  let state: FollowState = "unknown";
  for (let i = 0; i < opts.readAttempts && state === "unknown"; i++) {
    state = await readFollowState(page);
    if (state === "unknown") await opts.sleep(400);
  }
  return state;
}

/**
 * Navigate to the profile, click Follow exactly once, and verify the state changed.
 * `sleep` and `attempts` are injectable so tests run without timers.
 */
export async function performFollow(
  page: PageLike,
  username: string,
  opts: {
    sleep?: (ms: number) => Promise<void>;
    attempts?: number;
    /**
     * How many times to re-read the profile state before giving up. Instagram
     * is an SPA: the header/actions render after the load event, so a single
     * read can race the render and see an empty page.
     */
    readAttempts?: number;
    /** Returns a human-readable dump of the page's actual controls; appended to no_follow_button errors. */
    describePage?: () => Promise<string>;
  } = {},
): Promise<FollowResult> {
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const attempts = opts.attempts ?? 5;
  const readAttempts = opts.readAttempts ?? 25;

  await page.goto(PROFILE_URL(username));

  // Poll until the SPA has rendered a definite state (or we run out of tries).
  const before = await pollFollowState(page, { sleep, readAttempts });

  if (before === "not_found") return { status: "not_found" };
  if (before === "already_following") return { status: "already_following" };
  if (before === "already_requested") return { status: "already_requested" };
  if (before !== "can_follow") {
    let diagnostics = "";
    if (opts.describePage) {
      try {
        diagnostics = ` Page diagnostics: ${await opts.describePage()}`;
      } catch (err) {
        diagnostics = ` Page diagnostics failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    return {
      status: "error",
      code: "no_follow_button",
      message:
        `Could not find a Follow button on @${username} (state: ${before}). The page layout may have changed, or Instagram is showing an interstitial. ` +
        "The browser was closed without following; the dump below shows what Instagram actually rendered — share it when reporting the issue." +
        diagnostics,
    };
  }

  const target =
    (await findButton(page, labels("followBack"))) ??
    (await findButton(page, labels("follow")));
  if (!target) {
    // Unreachable in practice: readFollowState just returned can_follow.
    return {
      status: "error",
      code: "no_follow_button",
      message: `Follow button disappeared on @${username} before it could be clicked.`,
    };
  }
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
    code: "verification_failed",
    message:
      `Clicked Follow on @${username} but the button did not change to Following/Requested. ` +
      "Do not retry automatically; check the account state in the browser window first.",
  };
}

/**
 * Read-only counterpart of performFollow (check_follow_state): navigate to
 * the profile, poll until it has rendered, and report the relationship.
 *
 * This function has no click path whatsoever — it never touches a locator's
 * `click()`, so a check can never change state or consume follow quota.
 * `sleep` and `readAttempts` are injectable so tests run without timers.
 */
export async function performCheck(
  page: PageLike,
  username: string,
  opts: {
    sleep?: (ms: number) => Promise<void>;
    /** How often to re-read the profile while it renders (same default as performFollow). */
    readAttempts?: number;
    /** Returns a human-readable dump of the page's actual controls; used as diagnostics when the state is unknown. */
    describePage?: () => Promise<string>;
  } = {},
): Promise<CheckResult> {
  const sleep =
    opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const readAttempts = opts.readAttempts ?? 25;

  await page.goto(PROFILE_URL(username));
  const state = await pollFollowState(page, { sleep, readAttempts });

  if (state === "already_following") return { state: "following", following: true };
  if (state === "can_follow") return { state: "not_following", following: false };
  if (state === "already_requested") return { state: "requested", following: false };
  if (state === "not_found") return { state: "not_found", following: null };

  // state === "unknown": the page never rendered a recognizable control.
  let diagnostics: string | undefined;
  if (opts.describePage) {
    try {
      diagnostics = await opts.describePage();
    } catch (err) {
      diagnostics = `Page diagnostics failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
  return {
    state: "unknown",
    following: null,
    reason:
      `Could not read the follow state of @${username}: the page never rendered a recognizable follow control. ` +
      "Instagram's layout may have changed, or an interstitial (checkpoint/captcha) is being shown.",
    ...(diagnostics !== undefined ? { diagnostics } : {}),
  };
}
