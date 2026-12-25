# Contributing to ig-follow-mcp

Thanks for helping improve a tool whose entire value is being *careful*.

## Ways to contribute

- **Bug reports** — include the output of `npm run doctor` and, for follow
  failures, the full `Page diagnostics:` line from the error message. That line
  contains everything needed to see what Instagram actually rendered.
- **Label fixes** — Instagram renames buttons; see "Fixing label drift" below.
- **Code** — open a pull request against `main`.

## Development setup

```bash
npm install
npm run build
npm test          # build + unit tests, no browser needed
```

To exercise the real browser flows you also need a login session:

```bash
npx playwright install chromium   # only if IG_BROWSER_CHANNEL=""
npm run login                     # or: npm run login:manual (captcha loops)
npm run doctor                    # verify session + config before manual testing
```

Requirements: Node.js ≥ 20 (CI runs on 26), npm.

## Pull request flow

1. Branch from `main`, keep the change focused.
2. **Tests must pass locally** (`npm test`) and in CI — the `Tests` workflow runs
   on every push to `main` and every PR.
3. Conventional commit style: `feat:`, `fix:`, `docs:`, `test:`, `chore:`.
4. Behavior changes need tests. The browser is never available in CI: extend the
   fake-page pattern in `test/follow.test.ts` (scripted buttons, blank reads for
   render races, `textOnly` for non-button controls).

## Scope guardrails

This project has a deliberate safety model (see README). **PRs that add any of
the following will be rejected:**

- **Stealth / anti-detection** — no user-agent spoofing, no webdriver patches,
  no captcha solving. When Instagram blocks us, we stop and say so.
- **Bulk mode** — one username per call, forever. The hourly cap stays.
- **Unfollow** — the tool only follows.
- **Password handling** — no password files, no credential entry, no cookie
  decryption. The browser session on disk is the only credential.
- **Raising or bypassing the rate cap by default** — new defaults need
  justification in the PR description.

Configuration knobs (env vars) are fine; making unsafe behavior the default is not.

## Fixing label drift

Symptom: `follow_user` returns `no_follow_button` with diagnostics that show the
control is present but unrecognized.

1. Read the exact rendered text from the `Page diagnostics:` output.
2. Add it to the right array in `LABELS` (`src/follow.ts`) — **in both
   languages**, keep the existing entries (accounts can flip language at any
   time).
3. `LABEL_KEYS` in `src/config.ts` must list every `LABELS` key — a boot-time
   check enforces this, and TypeScript catches stale keys.
4. Add a test in `test/follow.test.ts` (the German/English test blocks show the
   pattern).
5. `npm test` must stay green.

For a quick hotfix without rebuilding, `IG_LABELS_JSON` overrides labels at
startup (valid keys: `notFound`, `following`, `requested`, `followBack`,
`follow`).

## Code style

- TypeScript, `strict`, ESM (`module: NodeNext`). No unused locals/imports.
- Keep `src/follow.ts` free of Playwright imports — it runs against the
  `PageLike` abstraction so it stays unit-testable.
- Fail loudly: error messages name the variable, the state, or the next command
  to run. Never swallow an exception silently.

## License

By contributing you agree that your contributions are licensed under the MIT
License (see [LICENSE](LICENSE)).
