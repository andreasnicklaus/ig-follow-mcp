# ig-follow-mcp

A local MCP server with exactly one tool: `follow_user`. It follows one Instagram
account as the logged-in profile, using a real headed browser (Playwright), with a
hard rate cap and an append-only audit log.

## Safety model

- **Rate cap:** 5 follows per hour, checked from the audit log *before* any browser
  action. Configurable via `IG_MAX_FOLLOWS_PER_HOUR`.
- **Approval:** every tool call goes through the MCP client's permission prompt —
  each follow is individually approved by a human.
- **Audit log:** every attempt is appended to `logs/follows.jsonl` (JSONL,
  gitignored): timestamp, username, result, whether a click happened.
- **Idempotent:** `already_following` / `already_requested` / `not_found` never click.
- **One click, never retried:** if the Follow button doesn't change state, the tool
  returns an error instead of clicking again.
- **No password, ever:** the credential is the browser session stored in
  `.secrets/profile/` (gitignored). Login is always manual, in a real browser.
- **No stealth/anti-detection:** if Instagram shows a checkpoint, the tool stops and
  tells you to complete it manually.

## Setup

```bash
npm install
npm run build
npx playwright install chromium
npm run login        # headed browser opens; log in once, session persists
```

## Usage

Register in your MCP client (OpenCode `opencode.jsonc`):

```jsonc
"ig-follow": {
  "type": "local",
  "command": ["node", "C:/Users/andreas/Projects/ig-follow-mcp/dist/src/server.js"]
}
```

Then ask the agent to follow a username. The tool:

1. Validates the username and checks the hourly cap
2. Opens the persistent browser profile, verifies the `sessionid` cookie
3. If not logged in: shows the login page and waits up to 120s for you to
   authenticate (`login_required` if you don't)
4. Navigates to the profile, reads the state, clicks Follow once, verifies
5. Appends the result to the audit log

## Configuration

| Env var | Default | Meaning |
|---|---|---|
| `IG_MAX_FOLLOWS_PER_HOUR` | `5` | Rate cap (must be ≥ 1) |
| `IG_LOGIN_WAIT_MS` | `120000` | How long to wait for interactive login |
| `IG_PROFILE_DIR` | `.secrets/profile` | Browser profile (the session) |
| `IG_AUDIT_FILE` | `logs/follows.jsonl` | Audit log path |

## Development

```bash
npm test   # tsc build + node --test (no browser needed; follow logic is tested against a fake page)
```

CI (`.github/workflows/tests.yml`) runs the same on every push to `main` and every PR.

## Honest caveat

Automating follows violates Instagram's Terms of Service even with all of the above
safeguards; they reduce detection risk, they don't make it sanctioned. Use it for
small numbers of genuine, hand-picked accounts — not for follow churn.
