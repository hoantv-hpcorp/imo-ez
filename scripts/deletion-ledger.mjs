// Deletion references for restores. Run from app/.
//   node scripts/deletion-ledger.mjs export --out <ledger.json>   from the database
//   node scripts/deletion-ledger.mjs pull --out <ledger.json>     from the external ledger bucket
//   node scripts/deletion-ledger.mjs replay --in <ledger.json>    onto a restored database
import { readFile, writeFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";

const usage = "Usage: node scripts/deletion-ledger.mjs export|pull --out <file> | replay --in <file>";
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { in: { type: "string" }, out: { type: "string" } },
});
const [command] = positionals;

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name} in this shell.`);
  return value;
}

async function withDatabase(work) {
  const client = new pg.Client({ connectionString: required("DIRECT_DATABASE_URL"), connectionTimeoutMillis: 5_000 });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

function ordered(records) {
  return records.sort((a, b) => Date.parse(a.deleted_at) - Date.parse(b.deleted_at) || a.id.localeCompare(b.id));
}

async function exportFromDatabase() {
  return withDatabase(async (client) => {
    const { rows } = await client.query(
      "select id, kind, family_id, learner_id, history_revision, deleted_at from imo_private.deletion_records");
    return rows.map((row) => ({ ...row, deleted_at: row.deleted_at.toISOString() }));
  });
}

async function pullFromLedger() {
  const bucket = createClient(required("DELETION_LEDGER_SUPABASE_URL"), required("DELETION_LEDGER_SUPABASE_KEY"),
    { auth: { persistSession: false, autoRefreshToken: false } }).storage.from("deletion-ledger");
  const records = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await bucket.list("", { limit: pageSize, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`Could not list the ledger: ${error.message}`);
    for (const { name } of data.filter((item) => item.name.endsWith(".json"))) {
      const file = await bucket.download(name);
      if (file.error) throw new Error(`Could not read ledger entry ${name}: ${file.error.message}`);
      records.push(JSON.parse(await file.data.text()));
    }
    if (data.length < pageSize) return records;
  }
}

async function replay(records) {
  await withDatabase(async (client) => {
    await client.query("begin");
    try {
      for (const record of records) {
        await client.query("select imo_private.replay_deletion_record($1, $2, $3, $4, $5, $6)",
          [record.id, record.kind, record.family_id, record.learner_id, record.history_revision, record.deleted_at]);
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });
}

if ((command === "export" || command === "pull") && values.out) {
  const records = ordered(await (command === "export" ? exportFromDatabase() : pullFromLedger()));
  await writeFile(values.out, JSON.stringify(records, null, 2) + "\n");
  console.log(`Wrote ${records.length} deletion records.`);
} else if (command === "replay" && values.in) {
  const records = ordered(JSON.parse(await readFile(values.in, "utf8")));
  await replay(records);
  console.log(`Replayed ${records.length} deletion records.`);
} else {
  console.error(usage);
  process.exitCode = 1;
}
