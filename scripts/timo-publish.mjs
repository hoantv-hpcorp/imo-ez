import pg from "pg";
import { knownRounds, sha256 } from "./timo-extract.mjs";

const bucketName = "exam-media";
const loopback = ["localhost", "127.0.0.1", "[::1]"];

export class ImportPublishError extends Error {}

function requireSetting(condition, message) {
  if (!condition) throw new ImportPublishError(message);
}

function getTarget(env) {
  const connectionString = env.IMPORTER_DATABASE_URL;
  const mediaKey = env.MEDIA_SUPABASE_ADMIN_KEY;
  requireSetting(connectionString && env.MEDIA_SUPABASE_URL && mediaKey,
    "Set IMPORTER_DATABASE_URL, MEDIA_SUPABASE_URL and MEDIA_SUPABASE_ADMIN_KEY in the offline shell.");
  let dbUrl;
  let origin;
  try {
    dbUrl = new URL(connectionString);
    origin = new URL(env.MEDIA_SUPABASE_URL);
  } catch {
    throw new ImportPublishError("Use valid database and media URLs.");
  }
  const databaseUser = decodeURIComponent(dbUrl.username).split(".");
  requireSetting(["postgres:", "postgresql:"].includes(dbUrl.protocol) && databaseUser[0] === "imo_importer"
    && !["host", "port", "user", "dbname", "database", "options"].some((key) => dbUrl.searchParams.has(key)),
  "Use the dedicated imo_importer database login without connection overrides.");
  requireSetting(!origin.username && !origin.password && origin.pathname === "/" && !origin.search && !origin.hash,
    "Set MEDIA_SUPABASE_URL to the project origin.");
  if (loopback.includes(origin.hostname)) {
    requireSetting(loopback.includes(dbUrl.hostname) && ["http:", "https:"].includes(origin.protocol),
      "Use a loopback database together with loopback Storage.");
  } else {
    const dbRef = /^db\.([a-z0-9]+)\.supabase\.co$/.exec(dbUrl.hostname)?.[1]
      || (/^[a-z0-9.-]+\.pooler\.supabase\.com$/.test(dbUrl.hostname) && databaseUser[1]);
    requireSetting(origin.protocol === "https:" && dbRef && origin.hostname === dbRef + ".supabase.co",
      "Use matching Supabase project references for the importer connection and HTTPS Storage.");
    requireSetting(dbUrl.searchParams.get("sslmode") === "verify-full",
      "Use verified TLS by setting sslmode=verify-full in IMPORTER_DATABASE_URL.");
  }
  const authHeaders = mediaKey.startsWith("eyJ")
    ? { apikey: mediaKey, authorization: "Bearer " + mediaKey }
    : { apikey: mediaKey };
  const actor = env.CONTENT_IMPORT_ACTOR_ID;
  requireSetting(typeof actor === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,159}$/.test(actor),
    "Set CONTENT_IMPORT_ACTOR_ID to your opaque administrator identifier.");
  return { connectionString, origin, authHeaders, actor };
}

async function request(target, route, options = {}) {
  try {
    return await fetch(new URL("/storage/v1/" + route, target.origin), {
      method: options.method,
      body: options.body,
      headers: { ...target.authHeaders, ...options.headers },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ImportPublishError("Storage request failed or timed out. Retry when the project is reachable.");
  }
}

async function verifyPrivateBucket(target) {
  const response = await request(target, "bucket/" + bucketName);
  const result = await response.json().catch(() => null);
  requireSetting(response.ok && result?.public === false,
    "Verify the private " + bucketName + " bucket and offline Storage key (HTTP " + response.status + ").");
}

async function uploadAsset(target, asset) {
  const path = bucketName + "/" + asset.storageKey;
  const upload = await request(target, "object/" + path, {
    method: "POST",
    body: asset.bytes,
    headers: { "content-type": asset.contentType, "x-upsert": "false" },
  });
  if (upload.ok) {
    await upload.body?.cancel();
    return;
  }
  const result = await upload.json().catch(() => null);
  const conflict = upload.status === 409 || upload.status === 400
    && (["Duplicate", "ResourceAlreadyExists", "KeyAlreadyExists"].includes(result?.code ?? result?.error)
      || /already exists/i.test(result?.message ?? ""));
  requireSetting(conflict, "Storage rejected media " + asset.storageKey + " (HTTP " + upload.status + ").");
  const read = await request(target, "object/authenticated/" + path);
  if (!read.ok) {
    await read.body?.cancel();
    throw new ImportPublishError("Storage could not verify existing media " + asset.storageKey + " (HTTP " + read.status + ").");
  }
  const bytes = Buffer.from(await read.arrayBuffer().catch(() => {
    throw new ImportPublishError("Storage read failed for immutable path " + asset.storageKey + ".");
  }));
  requireSetting(sha256(bytes) === asset.digest, "Storage has different bytes at immutable path " + asset.storageKey + ".");
}

async function uploadPaperAssets(target, paper) {
  const assets = [...paper.assets.values()];
  const batchSize = 6;
  for (let offset = 0; offset < assets.length; offset += batchSize) {
    const batch = assets.slice(offset, offset + batchSize);
    const results = await Promise.allSettled(batch.map((asset) => uploadAsset(target, asset)));
    const failed = results.findIndex(({ status }) => status === "rejected");
    if (failed === -1) continue;
    const asset = batch[failed];
    const question = paper.questions.find((item) => item.media.some((link) => link.digest === asset.digest));
    const reason = results[failed].reason;
    const message = reason instanceof ImportPublishError ? reason.message : "Storage upload failed.";
    throw new ImportPublishError("question " + question.sourceId + " / media — " + message);
  }
}

async function audit(db, actor, targetId, outcome) {
  await db.query(
    "INSERT INTO imo_private.content_import_events (actor_id, target_id, outcome) VALUES ($1, $2, $3)",
    [actor, targetId, outcome],
  );
}

async function upsertAssets(db, assets) {
  if (assets.size === 0) return new Map();
  const values = JSON.stringify([...assets.values()].map((asset) => ({
    digest: asset.digest, storage_key: asset.storageKey, content_type: asset.contentType,
    byte_size: asset.bytes.length, width: asset.width, height: asset.height,
  })));
  await db.query(
    "INSERT INTO imo_private.media_assets (sha256, storage_key, content_type, byte_size, width, height) "
    + "SELECT digest, storage_key, content_type, byte_size, width, height "
    + "FROM jsonb_to_recordset($1) AS a(digest text, storage_key text, content_type text, byte_size int, width int, height int) "
    + "ORDER BY digest ON CONFLICT (sha256) DO NOTHING",
    [values],
  );
  const { rows } = await db.query(
    "SELECT id, sha256, storage_key, content_type FROM imo_private.media_assets WHERE sha256 = ANY($1::char(64)[])",
    [[...assets.keys()]],
  );
  for (const row of rows) {
    const asset = assets.get(row.sha256);
    requireSetting(row.storage_key === asset.storageKey && row.content_type === asset.contentType,
      "Database media metadata conflicts with immutable path " + asset.storageKey + ".");
  }
  requireSetting(rows.length === assets.size, "The database did not resolve every media asset.");
  return new Map(rows.map((row) => [row.sha256, row.id]));
}

async function insertQuestions(db, paper, paperId, versionId, mediaIds) {
  const { rows: created } = await db.query(
    "INSERT INTO imo_private.question_versions (paper_id, source_id, fingerprint, type, points, topic, content, answer, solution) "
    + "SELECT $1, q.\"sourceId\", q.fingerprint, q.type, q.points, q.topic, q.content, q.answer, q.solution "
    + "FROM jsonb_to_recordset($2) AS q(\"sourceId\" text, fingerprint char(64), type imo_private.question_type, "
    + "points numeric(12,2), topic text, content jsonb, answer text, solution jsonb) "
    + "ON CONFLICT (paper_id, source_id, fingerprint) DO NOTHING RETURNING id, source_id",
    [paperId, JSON.stringify(paper.questions)],
  );
  const createdIds = new Map(created.map((row) => [row.source_id, row.id]));
  const media = paper.questions.flatMap((q) => {
    const questionId = createdIds.get(q.sourceId);
    return questionId ? q.media.map((link) => ({
      question_id: questionId, purpose: link.purpose, position: link.position,
      asset_id: mediaIds.get(link.digest), alt_text: link.altText, essential: link.essential,
    })) : [];
  });
  if (media.length) {
    await db.query(
      "INSERT INTO imo_private.question_media (question_version_id, purpose, position, asset_id, alt_text, essential) "
      + "SELECT question_id, purpose, position, asset_id, alt_text, essential "
      + "FROM jsonb_to_recordset($1) AS m(question_id uuid, purpose text, position int, asset_id uuid, alt_text text, essential bool)",
      [JSON.stringify(media)],
    );
  }
  const placements = paper.questions.map((q, index) => ({
    source_id: q.sourceId, fingerprint: q.fingerprint, position: index + 1, section: q.topic,
  }));
  const result = await db.query(
    "INSERT INTO imo_private.paper_questions (paper_version_id, question_version_id, position, section) "
    + "SELECT $1, q.id, p.position, p.section "
    + "FROM jsonb_to_recordset($3) AS p(source_id text, fingerprint char(64), position int, section text) "
    + "JOIN imo_private.question_versions q ON q.paper_id = $2 AND q.source_id = p.source_id AND q.fingerprint = p.fingerprint",
    [versionId, paperId, JSON.stringify(placements)],
  );
  requireSetting(result.rowCount === placements.length, "The database did not place every question.");
}

async function storeVersion(db, actor, paper) {
  await db.query("BEGIN");
  try {
    await db.query(
      "INSERT INTO imo_private.papers (competition_code, source_id) VALUES ('TIMO', $1) "
      + "ON CONFLICT (competition_code, source_id) DO NOTHING",
      [paper.sourceId],
    );
    const { rows: [record] } = await db.query(
      "SELECT id FROM imo_private.papers WHERE competition_code = 'TIMO' AND source_id = $1 FOR UPDATE",
      [paper.sourceId],
    );
    const { rows: [existing] } = await db.query(
      "SELECT id FROM imo_private.paper_versions WHERE paper_id = $1 AND fingerprint = $2",
      [record.id, paper.fingerprint],
    );
    if (existing) {
      await audit(db, actor, paper.sourceId, "unchanged");
      await db.query("COMMIT");
      return { outcome: "unchanged", versionId: existing.id };
    }
    const mediaIds = await upsertAssets(db, paper.assets);
    const { rows: [version] } = await db.query(
      "INSERT INTO imo_private.paper_versions "
      + "(paper_id, fingerprint, grade, year, round, title, number, duration_minutes, source_file, source_digest, sections) "
      + "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id",
      [record.id, paper.fingerprint, paper.grade, paper.year, paper.round, paper.title, paper.number, paper.durationMinutes,
        paper.sourceFile, paper.sourceDigest, JSON.stringify(paper.sections)],
    );
    await insertQuestions(db, paper, record.id, version.id, mediaIds);
    await db.query("UPDATE imo_private.papers SET current_version_id = $2 WHERE id = $1", [record.id, version.id]);
    await audit(db, actor, paper.sourceId, "published");
    await db.query("COMMIT");
    return { outcome: "published", versionId: version.id };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

/** Cards are matched by their source ID, so corrections keep each learner's markings. */
async function storeDeck(db, actor, deck, review) {
  const target = "vocabulary:" + deck.slug;
  await db.query("BEGIN");
  try {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [target]);
    const { rows: [existing] } = await db.query(
      "SELECT id, source_digest, position FROM imo_private.vocabulary_decks WHERE slug = $1", [deck.slug]);
    if (existing?.source_digest === deck.digest && existing.position === deck.position) {
      await audit(db, actor, target, "unchanged");
      await db.query("COMMIT");
      return { outcome: "unchanged", deckId: existing.id };
    }
    const mediaIds = await upsertAssets(db, deck.assets);
    const { rows: [record] } = await db.query(
      "INSERT INTO imo_private.vocabulary_decks "
      + "(slug, position, emoji, title_vi, title_en, source_digest, reviewed_by, reviewed_at) "
      + "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (slug) DO UPDATE SET position = EXCLUDED.position, "
      + "emoji = EXCLUDED.emoji, title_vi = EXCLUDED.title_vi, title_en = EXCLUDED.title_en, "
      + "source_digest = EXCLUDED.source_digest, reviewed_by = EXCLUDED.reviewed_by, "
      + "reviewed_at = EXCLUDED.reviewed_at, published_at = now() RETURNING id",
      [deck.slug, deck.position, deck.emoji, deck.titleVi, deck.titleEn, deck.digest, review.reviewedBy, review.reviewedAt],
    );
    const cards = deck.cards.map((card) => ({
      source_id: card.sourceId, position: card.position, term: card.term, pronunciation: card.pronunciation,
      meaning_vi: card.meaningVi, example_en: card.exampleEn, example_vi: card.exampleVi,
      audio_asset_id: card.audioDigest ? mediaIds.get(card.audioDigest) : null,
    }));
    await db.query(
      "INSERT INTO imo_private.vocabulary_cards "
      + "(deck_id, source_id, position, term, pronunciation, meaning_vi, example_en, example_vi, audio_asset_id) "
      + "SELECT $1, c.* FROM jsonb_to_recordset($2) AS c(source_id text, position smallint, term text, "
      + "pronunciation text, meaning_vi text, example_en text, example_vi text, audio_asset_id uuid) "
      + "ON CONFLICT (deck_id, source_id) DO UPDATE SET position = EXCLUDED.position, term = EXCLUDED.term, "
      + "pronunciation = EXCLUDED.pronunciation, meaning_vi = EXCLUDED.meaning_vi, example_en = EXCLUDED.example_en, "
      + "example_vi = EXCLUDED.example_vi, audio_asset_id = EXCLUDED.audio_asset_id, retired_at = NULL",
      [record.id, JSON.stringify(cards)],
    );
    await db.query(
      "UPDATE imo_private.vocabulary_cards SET retired_at = now() "
      + "WHERE deck_id = $1 AND retired_at IS NULL AND source_id <> ALL($2::text[])",
      [record.id, deck.cards.map((card) => card.sourceId)],
    );
    await audit(db, actor, target, "published");
    await db.query("COMMIT");
    return { outcome: "published", deckId: record.id };
  } catch (error) {
    await db.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

export async function connectPublisher(env = process.env) {
  const target = getTarget(env);
  const db = new pg.Client({
    connectionString: target.connectionString,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
    application_name: "imo-timo-import",
  });
  let databaseError;
  db.on("error", (error) => { databaseError = error; });
  try {
    await db.connect();
    const { rows: [identity] } = await db.query("SELECT current_user, session_user");
    requireSetting(identity.current_user === "imo_importer" && identity.session_user === "imo_importer",
      "The database rejected the required importer identity.");
    const { rows: [competition] } = await db.query("SELECT rounds FROM imo_private.competitions WHERE code = 'TIMO'");
    requireSetting(competition && knownRounds.every((round) => competition.rounds?.includes(round)),
      "Apply the TIMO catalog migration before publishing.");
    await verifyPrivateBucket(target);
  } catch (error) {
    await db.end().catch(() => {});
    throw error;
  }
  return {
    async publish(paper) {
      if (databaseError) throw databaseError;
      await uploadPaperAssets(target, paper);
      if (databaseError) throw databaseError;
      return storeVersion(db, target.actor, paper);
    },
    async publishDeck(deck, review) {
      if (databaseError) throw databaseError;
      await Promise.all([...deck.assets.values()].map((asset) => uploadAsset(target, asset)));
      if (databaseError) throw databaseError;
      return storeDeck(db, target.actor, deck, review);
    },
    record: (targetId, outcome) => audit(db, target.actor, targetId, outcome),
    close: () => db.end(),
  };
}
