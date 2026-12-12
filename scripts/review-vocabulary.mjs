import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { ImportValidationError } from "./timo-extract.mjs";
import { loadVocabulary, loadVocabularyReview } from "./vocabulary-source.mjs";

const usage = "node scripts/review-vocabulary.mjs --source <decks.json> [--review <review.json>] [--reviewer \"Name\"]";

/** Approvals already on file. A missing file means nothing is approved yet. */
async function existingReview(filename) {
  try {
    await readFile(filename);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  return loadVocabularyReview(filename);
}

function showDeck(deck) {
  console.log("\n" + "=".repeat(72));
  console.log(deck.emoji + "  " + deck.titleVi + " / " + deck.titleEn + "  (" + deck.slug + ", " + deck.cards.length + " cards)");
  console.log("=".repeat(72));
  for (const card of deck.cards) {
    console.log("\n" + String(card.position).padStart(3) + ". " + card.term + "   " + card.pronunciation + "   →  " + card.meaningVi);
    console.log("     EN  " + card.exampleEn);
    console.log("     VI  " + card.exampleVi);
    if (card.audioDigest) console.log("     has a recording: listen to it before approving");
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      source: { type: "string" }, review: { type: "string" }, reviewer: { type: "string" }, help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.source) throw new ImportValidationError(usage);
  const output = values.review ?? path.join(path.dirname(values.source), "review.json");

  const { decks, errors } = await loadVocabulary(values.source);
  if (errors.length) {
    throw new ImportValidationError("Fix the source first:\n" + errors.map(({ error }) => "  " + error).join("\n"));
  }
  const previous = await existingReview(output);

  const terminal = createInterface({ input: process.stdin });
  const lines = terminal[Symbol.asyncIterator]();
  async function ask(question) {
    process.stdout.write(question);
    const { value, done } = await lines.next();
    return done ? "" : value.trim();
  }

  try {
    const reviewer = values.reviewer?.trim() || await ask("Your name, as the reviewer: ");
    if (!reviewer) throw new ImportValidationError("review.reviewer — a name is required.");

    // The file names one reviewer, so another person's approvals are not carried into it.
    const kept = previous?.reviewedBy === reviewer ? previous.approvals : new Map();
    if (previous && previous.reviewedBy !== reviewer) {
      console.log(output + " was approved by " + previous.reviewedBy + ". Saving replaces those approvals.");
    }

    const approved = [];
    let added = 0;
    for (const deck of decks) {
      if (kept.get(deck.slug) === deck.digest) {
        console.log(deck.slug + ": unchanged since your last approval.");
        approved.push({ slug: deck.slug, digest: deck.digest });
        continue;
      }
      showDeck(deck);
      const answer = await ask("\nHave you checked every card, and do you approve \"" + deck.slug + "\"? (y/N) ");
      if (answer.toLowerCase() === "y") {
        approved.push({ slug: deck.slug, digest: deck.digest });
        added += 1;
      }
    }

    if (!added) {
      console.log("\nNo new approvals. " + output + " was not changed.");
      return;
    }
    const reviewedAt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Ho_Chi_Minh" }).format(new Date());
    await writeFile(output, JSON.stringify({ reviewer, reviewedAt, decks: approved }, null, 2) + "\n");
    console.log("\nSaved " + approved.length + " of " + decks.length + " decks to " + output);
  } finally {
    terminal.close();
  }
}

try {
  await main();
} catch (error) {
  console.error(error instanceof ImportValidationError ? error.message : "Review failed: " + error.message);
  process.exitCode = 1;
}
