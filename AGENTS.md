# AGENTS.md — working on ig-follow-mcp

Guidance for AI agents (and humans) making changes in this repository.

## What this is

A local MCP server with two tools: `follow_user` (follows one Instagram
account via a real browser) and `check_follow_state` (read-only: reports the
relationship, never clicks). The value of the project is its **safety model**,
not its feature count. Read the README's safety section before changing
behavior.

## Architecture

```text
src/
  server.ts       MCP stdio server: registerTool("follow_user", "check_follow_state"),
                  rate-limit gate (follows always, checks only if capped), session
                  ensure, performFollow / performCheck, audit writes, always closes
  follow.ts       Pure state machine (NO Playwright imports — uses PageLike).
                  LABELS table (EN+DE), findButton (role → exact-text fallback),
                  readFollowState, performFollow (poll → click once → verify),
                  performCheck (poll → report, no click path)
  session.ts      Persistent Playwright context, sessionid detection, ensureSession
                  (interactive login wait, checkpoint/closed/timeout reasons)
  ratelimit.ts    checkRateLimit(entries, {max, windowMs, match?}) — pure function
  audit.ts        appendAudit / readAudit (JSONL, skips corrupt lines; action: follow|check)
  config.ts       parseConfig(env) — pure, validated; LABEL_KEYS registry
  login.ts        npm run login        (waits IG_MANUAL_LOGIN_WAIT_MS)
  login-manual.ts npm run login:manual (plain Chrome, no automation)
  doctor.ts       npm run doctor        (diagnostics; exit 1 = no session)
  chrome.ts       findChromePath()
test/
  follow.test.ts  state machine vs scripted fake pages
  check.test.ts   read-only check mapping + check quota vs fake pages
  ratelimit.test.ts, audit.test.ts, config.test.ts
dist/             build output (gitignored) — MCP server runs dist/src/server.js
```

Dependency direction: `follow → config`, everything else imports as needed.
`config.ts` imports only the `LabelKey` *type* from `follow.ts` (type-only, no
runtime cycle).

## Safety invariants — do not break these

1. **Rate limit is checked before any browser action**, from the audit log.
2. **Exactly one click per call, never retried.** Verification failure returns
   an error; it does not click again.
3. **Idempotent states never click:** `already_following`, `already_requested`,
   `not_found`.
4. **Audit-first:** every outcome (including `login_required` and errors) is
   appended to the JSONL log; `"clicked":true` is what consumes quota.
5. **No password, ever** — the browser profile at `.secrets/profile` is the
   only credential. No credential files, no cookie decryption, no stealth.
6. **Every run closes the browser** — including `no_follow_button` errors,
   which carry DOM diagnostics in the error message; that dump is the
   primary debugging channel for UI changes.
7. Reject contributions that add stealth, bulk mode, unfollow, or password
   handling (see CONTRIBUTING.md "Scope guardrails").

## Label rules (Instagram UI, EN + DE)

- Every state needs **both languages** in `LABELS` (`src/follow.ts`): accounts
  can flip language at any time. 404 texts too.
- **State order matters:** follow controls are checked *before*
  `following`/`requested`, because the stats row ("298 Gefolgt" / "298
  Following") renders on **every** profile and must not fake `already_following`.
  Never reorder these checks without re-reading that comment.
- `LABELS` keys and `LABEL_KEYS` (config.ts) must match — enforced at boot and
  by TypeScript.
- Unknown rendered labels → `IG_LABELS_JSON` env override first (no rebuild),
  then a `LABELS` + test update.

## Workflow rules

- **Ask the user before every commit and push.** Show a diff/file summary and
  wait for explicit approval ("commit").
- Conventional commits: `feat:`, `fix:`, `docs:`, `test:`, `chore:`.
- Run `npm test` before any commit (build + all tests must be green).
- Renovate opens dependency PRs; CI ("Tests" workflow) must be green before
  merging anything.

## Environment gotchas (Windows / this machine)

- PowerShell execution policy blocks `npm.ps1`/`npx.ps1` — use **`npm.cmd` /
  `npx.cmd`** (or `npm` via cmd).
- **The MCP server process stays resident.** After rebuilding `dist/`, the
  `ig-follow` tool keeps running old code until you kill
  `node .../dist/src/server.js` processes (find via
  `Get-CimInstance Win32_Process -Filter "Name='node.exe'"`) or restart the
  MCP client. Symptom: error messages you just edited still appear.
- A crashed run (kill -9, not a normal error) can still leave the profile dir
  locked — close any leftover browser window before retrying.
- `git` warns "LF will be replaced by CRLF" — harmless, repo default.
- Tests must not require a real browser: extend the fake-page pattern in
  `test/follow.test.ts` instead.

## Debugging a follow failure

1. `npm run doctor` — session? quota? config?
2. Re-run `follow_user` — the `no_follow_button` error includes
   `Page diagnostics:` (element counts, labels, tags of follow-related text).
   That output tells you what Instagram rendered; the browser is closed
   after every run.
3. Adjust `LABELS` (both languages) or try `IG_LABELS_JSON` first.
4. Never "fix" an unknown page by clicking more — the one-click rule stands.

## Reference

- Full env var table: README "Environment variables"
- Contribution flow: CONTRIBUTING.md
- MCP config examples (OpenCode / Claude Desktop): README "MCP configuration"
