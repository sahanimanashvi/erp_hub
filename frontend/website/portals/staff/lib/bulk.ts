"use client";

import { ApiClientError } from "@skolar/api";

/**
 * Bulk delete for records whose API deletes one at a time.
 *
 * Runs the record's own DELETE for each id, a few at a time, so every rule the
 * single delete enforces (in use elsewhere, not yours to delete) still applies.
 * Nothing is rolled back: what the server refused is reported with its reason,
 * and the rest stays deleted.
 */
export type BulkOutcome = { done: number; failed: { id: string; reason: string }[] };

export async function deleteEach(
  ids: string[],
  deleteOne: (id: string) => Promise<unknown>,
  concurrency = 4,
): Promise<BulkOutcome> {
  const failed: BulkOutcome["failed"] = [];
  let done = 0;
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const id = ids[next++]!;
      try {
        await deleteOne(id);
        done++;
      } catch (e) {
        failed.push({
          id,
          reason: e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Refused",
        });
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
  return { done, failed };
}

/** "12 visitors deleted · 2 not deleted: in use", for the toast. */
export function bulkMessage(noun: string, r: { done: number; failed: { reason: string }[] } | { affected: number; skipped: number }): string {
  const done = "done" in r ? r.done : r.affected;
  const notDone = "done" in r ? r.failed.length : r.skipped;
  const reasons = "done" in r ? Array.from(new Set(r.failed.map((f) => f.reason))).slice(0, 2).join("; ") : "";
  return `${done} ${noun} deleted${notDone ? ` · ${notDone} not deleted${reasons ? `: ${reasons}` : ""}` : ""}`;
}
