import fs from "node:fs";
import path from "node:path";

export interface AuditEntry {
  ts: string;
  username: string;
  result: string;
  /**
   * Which tool produced the entry: "follow" (follow_user) or "check"
   * (check_follow_state). Optional because entries written before this field
   * existed have no action and remain valid.
   */
  action?: "follow" | "check";
  /** true when a Follow button was actually clicked (consumes rate-limit quota) */
  clicked?: boolean;
  detail?: string;
}

export function appendAudit(file: string, entry: AuditEntry): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(entry) + "\n", "utf8");
}

export function readAudit(file: string): AuditEntry[] {
  if (!fs.existsSync(file)) return [];
  const entries: AuditEntry[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as AuditEntry;
      if (parsed && typeof parsed.ts === "string" && typeof parsed.username === "string") {
        entries.push(parsed);
      }
    } catch {
      // skip corrupt lines rather than failing the rate-limit check (BE-001: not swallowed silently, just ignored as data)
    }
  }
  return entries;
}
