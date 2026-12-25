# Security Policy

## What this project handles

- **Browser session** — `.secrets/profile/` (gitignored) holds the logged-in
  Instagram session. This is the only credential the project ever has; no
  passwords are stored, entered, or transmitted anywhere.
- **Audit log** — `logs/follows.jsonl` (gitignored) records which usernames
  were followed and when. Treat it as sensitive history.
- **Nothing else leaves this machine** except the local browser talking to
  instagram.com.

The git history has been checked: neither directory was ever committed.

## Reporting a vulnerability

Please report security issues **privately** via GitHub Security Advisories
(*Security → Report a vulnerability* on this repository) instead of a public
issue. Expect an acknowledgment within a few days.

There is no bug bounty — this is a personal tool.

## Scope notes

- **Dependency vulnerabilities** are in scope; report them the same way.
  `npm audit` reports 0 vulnerabilities as of the latest release.
- **Instagram Terms of Service:** this tool automates Instagram by design and
  says so plainly in the README. That is a known, accepted property of the
  project, not something to report.
- **Credential features are out of scope by design** — requests to add password
  login, cookie decryption, or session export will be declined; see
  CONTRIBUTING.md, "Scope guardrails".
