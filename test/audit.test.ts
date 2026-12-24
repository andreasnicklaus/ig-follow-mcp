import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { appendAudit, readAudit } from "../src/audit.js";

test("appends and reads back entries as JSONL", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ig-follow-audit-"));
  const file = path.join(dir, "nested", "follows.jsonl");
  try {
    assert.deepEqual(readAudit(file), []); // missing file -> empty
    appendAudit(file, { ts: "2026-12-24T12:00:00Z", username: "a", result: "followed", clicked: true });
    appendAudit(file, { ts: "2026-12-24T12:01:00Z", username: "b", result: "not_found" });
    const entries = readAudit(file);
    assert.equal(entries.length, 2);
    assert.equal(entries[0].username, "a");
    assert.equal(entries[0].clicked, true);
    assert.equal(entries[1].result, "not_found");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("skips corrupt lines instead of failing the rate-limit check", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ig-follow-audit-"));
  const file = path.join(dir, "follows.jsonl");
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      file,
      '{"ts":"2026-12-24T12:00:00Z","username":"a","result":"followed"}\n' +
        "not json at all\n" +
        '{"ts":"2026-12-24T12:02:00Z","username":"b","result":"followed"}\n',
    );
    const entries = readAudit(file);
    assert.equal(entries.length, 2);
    assert.deepEqual(entries.map((e) => e.username), ["a", "b"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
