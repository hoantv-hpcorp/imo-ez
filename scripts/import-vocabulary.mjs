import { parseArgs } from "node:util";
import { ImportValidationError } from "./timo-extract.mjs";
import { connectPublisher, ImportPublishError } from "./timo-publish.mjs";
import { loadVocabulary, loadVocabularyReview } from "./vocabulary-source.mjs";

const usage = [
  "node scripts/import-vocabulary.mjs validate --source <decks.json> [--review <review.json>]",
  "node scripts/import-vocabulary.mjs publish --source <decks.json> --review <review.json>",
].join("\n");

function describe(error) {
  if (error instanceof ImportValidationError || error instanceof ImportPublishError) return error.message;
  if (typeof error.code === "string" && /^[0-9A-Z_]+$/.test(error.code)) {
    return "Operation failed (" + error.code + "). Check the importer connection and migration status.";
  }
  return "Operation failed. Check the input files or service logs and retry.";
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { source: { type: "string" }, review: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const [mode] = positionals;
  if (positionals.length !== 1 || !["validate", "publish"].includes(mode) || !values.source
    || (mode === "publish" && !values.review)) {
    throw new ImportValidationError(usage);
  }
  const { decks, errors } = await loadVocabulary(values.source);
  const review = values.review ? await loadVocabularyReview(values.review) : null;
  const results = errors.map(({ deck, error }) => ({ deck, outcome: "rejected", errors: [error] }));

  const publisher = mode === "publish" ? await connectPublisher() : null;
  try {
    for (const deck of decks) {
      const result = { deck: deck.slug, cards: deck.cards.length, digest: deck.digest };
      results.push(result);
      const approved = review?.approvals.get(deck.slug) === deck.digest;
      try {
        if (review && !approved) {
          result.outcome = "rejected";
          result.errors = ["review — no approval for this exact content."];
        } else if (publisher) {
          Object.assign(result, await publisher.publishDeck(deck, review));
        } else {
          result.outcome = "validated";
          result.reviewed = approved;
        }
      } catch (error) {
        result.outcome = "failed";
        result.errors = [describe(error)];
      }
    }
    if (publisher) {
      for (const result of results.filter(({ outcome }) => outcome === "rejected" || outcome === "failed")) {
        await publisher.record("vocabulary:" + result.deck, result.outcome);
      }
    }
  } finally {
    if (publisher) await publisher.close();
  }
  console.log(JSON.stringify({ mode, results }, null, 2));
  if (results.some(({ outcome }) => outcome === "rejected" || outcome === "failed")) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(describe(error));
  process.exitCode = 1;
}
