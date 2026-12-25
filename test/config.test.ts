import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { parseConfig } from "../src/config.js";

const ROOT = path.join("C:", "fake-root"); // path.join keeps platform separators

test("defaults with an empty env", () => {
  const c = parseConfig({ IG_FOLLOW_ROOT: ROOT });
  assert.equal(c.profileDir, path.join(ROOT, ".secrets", "profile"));
  assert.equal(c.auditFile, path.join(ROOT, "logs", "follows.jsonl"));
  assert.equal(c.maxFollowsPerHour, 5);
  assert.equal(c.windowMs, 60 * 60 * 1000);
  assert.equal(c.loginWaitMs, 120_000);
  assert.equal(c.manualLoginWaitMs, 600_000);
  assert.equal(c.browserChannel, "chrome");
  assert.equal(c.readAttempts, 25);
  assert.equal(c.verifyAttempts, 5);
  assert.deepEqual(c.labelOverrides, {});
});

test("env overrides win over defaults", () => {
  const c = parseConfig({
    IG_FOLLOW_ROOT: ROOT,
    IG_PROFILE_DIR: "D:\\custom\\profile",
    IG_AUDIT_FILE: "D:\\custom\\audit.jsonl",
    IG_MAX_FOLLOWS_PER_HOUR: "2",
    IG_LOGIN_WAIT_MS: "30000",
    IG_MANUAL_LOGIN_WAIT_MS: "900000",
    IG_BROWSER_CHANNEL: "",
    IG_READ_ATTEMPTS: "10",
    IG_VERIFY_ATTEMPTS: "3",
  });
  assert.equal(c.profileDir, "D:\\custom\\profile");
  assert.equal(c.auditFile, "D:\\custom\\audit.jsonl");
  assert.equal(c.maxFollowsPerHour, 2);
  assert.equal(c.loginWaitMs, 30_000);
  assert.equal(c.manualLoginWaitMs, 900_000);
  assert.equal(c.browserChannel, ""); // empty = bundled Chromium
  assert.equal(c.readAttempts, 10);
  assert.equal(c.verifyAttempts, 3);
});

test("rejects non-positive or non-integer rate cap", () => {
  assert.throws(() => parseConfig({ IG_MAX_FOLLOWS_PER_HOUR: "0" }), /IG_MAX_FOLLOWS_PER_HOUR/);
  assert.throws(() => parseConfig({ IG_MAX_FOLLOWS_PER_HOUR: "-3" }), /IG_MAX_FOLLOWS_PER_HOUR/);
  assert.throws(() => parseConfig({ IG_MAX_FOLLOWS_PER_HOUR: "many" }), /IG_MAX_FOLLOWS_PER_HOUR/);
  assert.throws(() => parseConfig({ IG_MAX_FOLLOWS_PER_HOUR: "2.5" }), /IG_MAX_FOLLOWS_PER_HOUR/);
});

test("IG_MAX_CHECKS_PER_HOUR: unset or empty means unlimited, a value is validated", () => {
  assert.equal(parseConfig({ IG_FOLLOW_ROOT: ROOT }).maxChecksPerHour, null);
  assert.equal(parseConfig({ IG_FOLLOW_ROOT: ROOT, IG_MAX_CHECKS_PER_HOUR: "" }).maxChecksPerHour, null);
  assert.equal(parseConfig({ IG_FOLLOW_ROOT: ROOT, IG_MAX_CHECKS_PER_HOUR: "10" }).maxChecksPerHour, 10);
});

test("rejects invalid check caps", () => {
  assert.throws(() => parseConfig({ IG_MAX_CHECKS_PER_HOUR: "0" }), /IG_MAX_CHECKS_PER_HOUR/);
  assert.throws(() => parseConfig({ IG_MAX_CHECKS_PER_HOUR: "-3" }), /IG_MAX_CHECKS_PER_HOUR/);
  assert.throws(() => parseConfig({ IG_MAX_CHECKS_PER_HOUR: "many" }), /IG_MAX_CHECKS_PER_HOUR/);
  assert.throws(() => parseConfig({ IG_MAX_CHECKS_PER_HOUR: "2.5" }), /IG_MAX_CHECKS_PER_HOUR/);
});

test("rejects invalid attempt counts", () => {
  assert.throws(() => parseConfig({ IG_READ_ATTEMPTS: "0" }), /IG_READ_ATTEMPTS/);
  assert.throws(() => parseConfig({ IG_VERIFY_ATTEMPTS: "abc" }), /IG_VERIFY_ATTEMPTS/);
  assert.throws(() => parseConfig({ IG_LOGIN_WAIT_MS: "-1" }), /IG_LOGIN_WAIT_MS/);
  assert.throws(() => parseConfig({ IG_MANUAL_LOGIN_WAIT_MS: "0" }), /IG_MANUAL_LOGIN_WAIT_MS/);
});

test("empty strings fall back to defaults (treated as unset)", () => {
  const c = parseConfig({ IG_MAX_FOLLOWS_PER_HOUR: "", IG_READ_ATTEMPTS: "" });
  assert.equal(c.maxFollowsPerHour, 5);
  assert.equal(c.readAttempts, 25);
});

test("IG_LABELS_JSON: valid overrides are parsed", () => {
  const c = parseConfig({ IG_LABELS_JSON: '{"following":["Gefolgt"],"follow":["Folgen"]}' });
  assert.deepEqual(c.labelOverrides, {
    following: ["Gefolgt"],
    follow: ["Folgen"],
  });
});

test("IG_LABELS_JSON: invalid JSON gets a friendly error with an example", () => {
  assert.throws(
    () => parseConfig({ IG_LABELS_JSON: "{not json" }),
    /IG_LABELS_JSON is not valid JSON.*Example/s,
  );
});

test("IG_LABELS_JSON: non-object values are rejected with the valid keys listed", () => {
  assert.throws(() => parseConfig({ IG_LABELS_JSON: '["Folgen"]' }), /must be a JSON object/);
  assert.throws(() => parseConfig({ IG_LABELS_JSON: "null" }), /must be a JSON object/);
});

test("IG_LABELS_JSON: unknown keys are rejected and list valid keys", () => {
  assert.throws(
    () => parseConfig({ IG_LABELS_JSON: '{"folgback":["x"]}' }),
    /unknown label key "folgback".*notFound, following, requested, followBack, follow/s,
  );
});

test("IG_LABELS_JSON: values must be non-empty string arrays", () => {
  assert.throws(() => parseConfig({ IG_LABELS_JSON: '{"following":[]}' }), /non-empty array of strings/);
  assert.throws(() => parseConfig({ IG_LABELS_JSON: '{"following":"Gefolgt"}' }), /non-empty array of strings/);
  assert.throws(() => parseConfig({ IG_LABELS_JSON: '{"following":[42]}' }), /non-empty array of strings/);
});

test("empty path overrides are rejected", () => {
  assert.throws(() => parseConfig({ IG_PROFILE_DIR: "" }), /IG_PROFILE_DIR/);
  assert.throws(() => parseConfig({ IG_AUDIT_FILE: "" }), /IG_AUDIT_FILE/);
});
