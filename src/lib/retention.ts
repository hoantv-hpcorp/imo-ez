import "server-only";

import { createClient } from "@supabase/supabase-js";
import { withWorkerTransaction } from "./database";

const purgeBatch = 20;
const exportBatch = 200;
const ledgerBucket = "deletion-ledger";

type LedgerRow = {
  id: string;
  kind: string;
  family_id: string;
  learner_id: string | null;
  history_revision: number | null;
  deleted_at: Date;
};

/**
 * The ledger lives outside this database, in a separate Supabase project, so that later deletions
 * can be reapplied to a restored backup.
 */
function ledger() {
  const url = process.env.DELETION_LEDGER_SUPABASE_URL;
  const key = process.env.DELETION_LEDGER_SUPABASE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).storage.from(ledgerBucket);
}

async function exportDeletionRecords() {
  const bucket = ledger();
  if (!bucket) return { status: "NOT_CONFIGURED" as const, exported: 0 };

  const rows = await withWorkerTransaction((tx) => tx.$queryRaw<LedgerRow[]>`
    select id, kind, family_id, learner_id, history_revision, deleted_at
    from imo_private.unexported_deletion_records(${exportBatch}::integer)
  `);
  const exported: string[] = [];
  for (const row of rows) {
    const { error } = await bucket.upload(`${row.id}.json`, JSON.stringify(row),
      { contentType: "application/json", upsert: true });
    if (error) break;
    exported.push(row.id);
  }
  if (exported.length) {
    await withWorkerTransaction(async (tx) => {
      await tx.$queryRaw`select imo_private.mark_deletion_records_exported(${exported}::uuid[])::text`;
    });
  }
  return { status: exported.length < rows.length ? "FAILED" as const : "OK" as const, exported: exported.length };
}

/** Purge families closed for 30 days, then copy new deletion references to the ledger. */
export async function runRetentionJob() {
  const [{ purged }] = await withWorkerTransaction((tx) => tx.$queryRaw<{ purged: number }[]>`
    select imo_private.purge_due_families(${purgeBatch}::integer) as purged
  `);
  return { purged, remaining: purged === purgeBatch ? 1 : 0, ledger: await exportDeletionRecords() };
}
