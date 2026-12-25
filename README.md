# ig-follow-mcp

A local MCP server with exactly one tool: **`follow_user`**. It follows one Instagram
account as the logged-in profile using a real headed browser (Playwright), with a hard
rate cap, an append-only audit log, and a human approval prompt before every call.

There is no official Instagram API for following accounts — this automates the website
instead, carefully.

## Safety model

- **Rate cap:** 5 follows per hour (`IG_MAX_FOLLOWS_PER_HOUR`), checked from the audit
  log **before** any browser action. Over the cap → `rate_limited`, no browser opens.
- **Approval:** every tool call goes through your MCP client's permission prompt —
  each follow is individually approved by a human.
- **Audit log:** every attempt is appended to `logs/follows.jsonl` (gitignored):
  timestamp, username, result, whether a click happened.
- **Idempotent:** `already_following` / `already_requested` / `not_found` never click.
- **One click, never retried:** if the Follow button doesn't change state, the tool
  returns an error instead of clicking again.
- **No password, ever:** the credential is the browser session stored in
  `.secrets/profile/` (gitignored). Login is always manual, in a real browser.
- **No stealth/anti-detection:** if Instagram shows a captcha or checkpoint, the tool
  stops and tells you to handle it manually.

## Quickstart

```bash
npm install
npm run build
npx playwright install chromium   # only needed if IG_BROWSER_CHANNEL=""
npm run login                     # headed browser opens; log in once, session persists
npm run doctor                    # verify: session present, quota left, config OK
```

If Instagram traps the automated login in a captcha loop, use the manual flow instead:

```bash
npm run login:manual
```

This opens **plain Chrome with no automation attached** (no CDP, no `--no-sandbox`
flag), so the captcha behaves normally. Log in, close that window, then run
`npm run login` — it just confirms the saved session.

| Command | What it does |
|---|---|
| `npm run login` | Waits up to 10 minutes (`IG_MANUAL_LOGIN_WAIT_MS`) for you to log in |
| `npm run login:manual` | Opens non-automated Chrome on the profile — use this for captcha loops |
| `npm run doctor` | Diagnostics: build, Chrome, session cookie, rate limit, effective config. Exits 1 if the session is missing |
| `npm test` | Build + unit tests (no browser needed) |

## MCP configuration

The server speaks MCP over stdio. Point your client at the **built** output
(`dist/src/server.js`) and pin `IG_FOLLOW_ROOT` so the audit log and browser profile
resolve to this repo no matter what directory the client starts in.

**OpenCode** (`opencode.jsonc`, project or global):

```jsonc
"ig-follow": {
  "type": "local",
  "command": ["node", "C:/path/to/ig-follow-mcp/dist/src/server.js"],
  "environment": {
    "IG_FOLLOW_ROOT": "C:/path/to/ig-follow-mcp"
  }
}
```

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "ig-follow": {
      "command": "node",
      "args": ["C:\\path\\to\\ig-follow-mcp\\dist\\src\\server.js"],
      "env": { "IG_FOLLOW_ROOT": "C:\\path\\to\\ig-follow-mcp" }
    }
  }
}
```

**Any other stdio client:** run `node /path/to/ig-follow-mcp/dist/src/server.js`.

## Usage

Ask your agent to follow a username. The tool then:

1. Validates the username and checks the hourly cap (before touching the browser)
2. Opens the persistent browser profile, verifies the `sessionid` cookie
3. If not logged in: shows the login page and waits up to 120 s
   (`login_required` if you don't complete it)
4. Navigates to the profile, **polls until the page has rendered** (Instagram is an
   SPA), reads the relationship state, clicks Follow exactly once, verifies
5. Appends the result to the audit log

```mermaid
flowchart TD
    A["follow_user(username)"] --> B{"Rate limit OK?<br/>from audit log, before any browser action"}
    B -->|"cap reached"| R1["rate_limited<br/>no browser opened"]
    B -->|"quota left"| C["Open persistent browser profile"]
    C --> D{"sessionid cookie present?"}
    D -->|"no"| E["Show login page, wait up to 120 s"]
    E -->|"not completed"| R2["login_required"]
    D -->|"yes"| F["Navigate to profile<br/>poll until rendered"]
    F --> G{"Relationship state"}
    G -->|"not found"| R3["not_found"]
    G -->|"already following / requested"| R4["idempotent no-op<br/>no click, no quota"]
    G -->|"unreadable"| R5["error: no_follow_button<br/>browser left open + diagnostics"]
    G -->|"can follow"| H["Click Follow exactly once"]
    H --> I{"Button changed?"}
    I -->|"Following"| J["followed"]
    I -->|"Requested"| K["requested"]
    I -->|"no change"| L["error: verification_failed<br/>never retried"]
    J --> M["Append audit JSONL"]
    K --> M
    L --> M
    R2 --> M
    R3 --> M
    R4 --> M
    R5 --> M
```

Possible results:

| Result | Meaning |
|---|---|
| `followed` | Public account followed; quota consumed |
| `requested` | Private account: follow request sent; quota consumed |
| `already_following` / `already_requested` | Idempotent no-op, no click, no quota |
| `not_found` | Profile doesn't exist (both EN and DE 404 texts recognized) |
| `rate_limited` | Hourly cap reached; no browser opened; includes `retryAt` |
| `login_required` | No session; run `npm run login` |
| `error` (`no_follow_button`) | Page couldn't be read — **browser stays open** and the error includes DOM diagnostics (element counts, labels, follow-related text). Close the window before retrying |
| `error` (`verification_failed`) | Follow was clicked but the button didn't change — do not retry blindly |

## Architecture

```mermaid
flowchart TB
    subgraph Client["MCP client"]
        OC["OpenCode / Claude Desktop"]
    end
    subgraph Server["ig-follow-mcp - Node.js (stdio)"]
        SV["server.ts<br/>follow_user"]
        RL["ratelimit.ts<br/>5 follows / hour"]
        FU["follow.ts<br/>state machine (pure)"]
        SE["session.ts<br/>persistent context"]
        AU["audit.ts<br/>JSONL append"]
        CFG["config.ts<br/>validated env config"]
    end
    subgraph Disk["On disk"]
        PROF[".secrets/profile<br/>browser session = the credential"]
        LOG["logs/follows.jsonl<br/>append-only audit"]
    end
    CH["Playwright + Chrome"]
    IG["instagram.com"]

    OC -->|"MCP over stdio"| SV
    SV --> RL
    SV --> FU
    SV --> SE
    SV --> AU
    CFG -.->|"env"| SV
    SE --> CH
    CH --> PROF
    FU -.->|"PageLike"| CH
    CH --> IG
    AU --> LOG
    RL -.->|"reads"| LOG
```

`follow.ts` is pure logic with no Playwright imports — it runs against the
`PageLike` interface, which is why the state machine is unit-testable without a
browser. Everything reads configuration from `config.ts`; nothing in the repo
holds a secret except the browser profile on disk.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `IG_FOLLOW_ROOT` | `process.cwd()` | Base directory for relative paths below |
| `IG_PROFILE_DIR` | `<root>/.secrets/profile` | Browser profile — this *is* the credential |
| `IG_AUDIT_FILE` | `<root>/logs/follows.jsonl` | Append-only audit log |
| `IG_MAX_FOLLOWS_PER_HOUR` | `5` | Rate cap (positive integer) |
| `IG_LOGIN_WAIT_MS` | `120000` | Login wait when invoked through the MCP tool |
| `IG_MANUAL_LOGIN_WAIT_MS` | `600000` | Login wait for `npm run login` |
| `IG_BROWSER_CHANNEL` | `chrome` | `chrome` = installed Google Chrome; `""` = Playwright's bundled Chromium |
| `IG_READ_ATTEMPTS` | `25` | How often to re-read the profile while it renders (~10 s) |
| `IG_VERIFY_ATTEMPTS` | `5` | Post-click verification attempts |
| `IG_LABELS_JSON` | *(unset)* | Override button labels without rebuilding (see below) |
| `CHROME_PATH` | *(auto-detect)* | Full path to `chrome.exe` if not found automatically |

Invalid values fail fast at boot with a message naming the variable and showing an
example — no silent misconfiguration.

## Labels: English and Instagram can be either

Instagram renders the UI in the account language. The state machine recognizes both
languages for every state (Follow/Folgen, Follow back/Auch folgen, Following/Gefolgt,
Requested/Anfrage gesendet, and both 404 texts). If Instagram renames a button, patch
it at runtime without a rebuild:

```bash
IG_LABELS_JSON='{"following":["Gefolgt","Folge ich"]}' node dist/src/server.js
```

Valid keys: `notFound`, `following`, `requested`, `followBack`, `follow`. Unknown keys
or malformed JSON are rejected with an error listing the valid keys.

## Troubleshooting

Run **`npm run doctor`** first — it answers the common questions in one screen.

- **Captcha loop in the login window** → `npm run login:manual` (plain Chrome, no
  automation flags). The automated window can't win a captcha: Instagram detects
  CDP-driven browsers and sabotages the tile grid.
- **"Die eingegebenen Login-Informationen sind nicht korrekt" with a correct password**
  → Instagram is blocking that profile after earlier failed attempts. Verify the
  credentials in your everyday browser first, wait 15–30 minutes, then wipe
  `.secrets/profile` and use `npm run login:manual`.
- **`no_follow_button` error** → the browser is deliberately left open. Read the
  `Page diagnostics:` part of the error (element counts, labels, tags) — it tells us
  exactly what Instagram rendered. Close the window before retrying.
- **Tool behaves like an old build** → local MCP servers stay resident. Kill stale
  processes (`node dist/src/server.js`) or restart your MCP client after rebuilding.
- **`login_required` after a while** → sessions die; run `npm run login` again (it is
  instant when the session is still valid).

## Audit log

`logs/follows.jsonl`, one JSON object per line:

```json
{"ts":"2026-12-25T09:00:00.000Z","username":"andreasnicklaus","result":"followed","clicked":true}
```

The rate limit counts entries with `"clicked":true` in the trailing hour. The file is
gitignored; treat it as sensitive history (it records who was followed and when).

## Development

```bash
npm test   # tsc build + node --test — unit tests, no browser required
```

CI (`.github/workflows/tests.yml`, "Tests") runs the same on every push to `main` and
every PR. The follow logic is tested against a fake page, so browser quirks are
simulated as scripted tests (bilingual labels, render races, stats-counter traps).

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow and scope
guardrails, and [AGENTS.md](AGENTS.md) for guidance when working on this repo with an
AI agent.

## License

MIT — see [LICENSE](LICENSE).

## Honest caveat

Automating follows violates Instagram's Terms of Service even with all of the above
safeguards; they reduce detection risk, they don't make it sanctioned. Use it for
small numbers of genuine, hand-picked accounts — not for follow churn.
