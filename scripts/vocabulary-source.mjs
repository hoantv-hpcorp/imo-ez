import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImportValidationError, readAsset, sha256 } from "./timo-extract.mjs";

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function requireField(condition, field, message) {
  if (!condition) throw new ImportValidationError(field + " — " + message);
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value, field, max) {
  requireField(typeof value === "string" && value.trim() && value.trim().length <= max, field, "expected 1 to " + max + " characters");
  return value.trim().normalize("NFC");
}

function slug(value, field) {
  requireField(typeof value === "string" && value.length <= 80 && slugPattern.test(value), field, "use lowercase words joined by hyphens");
  return value;
}

async function readJson(filename, label) {
  try {
    return JSON.parse(await readFile(filename, "utf8"));
  } catch {
    throw new ImportValidationError(label + " — could not read the JSON file.");
  }
}

async function inspectCard(card, field, audioRoot, assets) {
  requireField(object(card), field, "expected an object");
  const content = {
    sourceId: slug(card.id, field + ".id"),
    term: text(card.term, field + ".term", 80),
    pronunciation: text(card.pronunciation, field + ".pronunciation", 120),
    meaningVi: text(card.meaning, field + ".meaning", 160),
    exampleEn: text(card.example?.en, field + ".example.en", 240),
    exampleVi: text(card.example?.vi, field + ".example.vi", 240),
  };
  // A recording is optional. Without one, the app reads the term with an English device voice.
  content.audioDigest = card.audio == null ? null
    : await readAsset(card.audio, field + ".audio", audioRoot, assets, false);
  return content;
}

async function inspectDeck(deck, position, audioRoot) {
  const field = "decks[" + position + "]";
  requireField(object(deck), field, "expected an object");
  const deckSlug = slug(deck.slug, field + ".slug");
  const assets = new Map();
  requireField(Array.isArray(deck.cards) && deck.cards.length >= 1 && deck.cards.length <= 200,
    field + ".cards", "expected 1 to 200 cards");
  const cards = [];
  const seen = new Set();
  for (const [index, card] of deck.cards.entries()) {
    const content = await inspectCard(card, deckSlug + ".cards[" + index + "]", audioRoot, assets);
    requireField(!seen.has(content.sourceId), deckSlug + ".cards[" + index + "].id", "duplicate card ID in this deck");
    seen.add(content.sourceId);
    cards.push({ ...content, position: index + 1 });
  }
  const content = {
    slug: deckSlug,
    position: position + 1,
    emoji: text(deck.emoji, deckSlug + ".emoji", 16),
    titleVi: text(deck.title?.vi, deckSlug + ".title.vi", 80),
    titleEn: text(deck.title?.en, deckSlug + ".title.en", 80),
    cards,
  };
  return { ...content, digest: sha256(Buffer.from(JSON.stringify(content))), assets };
}

/** Parse the source file. Recordings are resolved under `audio/` beside it. */
export async function loadVocabulary(filename) {
  const source = await readJson(filename, "source");
  requireField(Array.isArray(source?.decks) && source.decks.length, "source.decks", "expected a list of decks");
  const audioRoot = path.join(path.dirname(path.resolve(filename)), "audio");
  const decks = [];
  const errors = [];
  const slugs = new Set();
  for (const [position, entry] of source.decks.entries()) {
    try {
      const deck = await inspectDeck(entry, position, audioRoot);
      requireField(!slugs.has(deck.slug), deck.slug, "duplicate deck slug");
      slugs.add(deck.slug);
      decks.push(deck);
    } catch (error) {
      if (!(error instanceof ImportValidationError)) throw error;
      errors.push({ deck: typeof entry?.slug === "string" ? entry.slug : "decks[" + position + "]", error: error.message });
    }
  }
  return { decks, errors };
}

/** The editor's approval: who reviewed, when, and the exact content digest of each approved deck. */
export async function loadVocabularyReview(filename) {
  const review = await readJson(filename, "review");
  const reviewedBy = text(review?.reviewer, "review.reviewer", 160);
  const reviewedAt = review?.reviewedAt;
  requireField(typeof reviewedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(reviewedAt)
    && !Number.isNaN(Date.parse(reviewedAt)), "review.reviewedAt", "expected a date as YYYY-MM-DD");
  requireField(Array.isArray(review.decks) && review.decks.length, "review.decks", "expected a list of approved decks");
  const approvals = new Map();
  for (const entry of review.decks) {
    requireField(typeof entry?.slug === "string" && /^[0-9a-f]{64}$/.test(entry.digest ?? ""),
      "review.decks", "each entry needs slug and digest");
    requireField(!approvals.has(entry.slug), "review.decks", "duplicate deck slug");
    approvals.set(entry.slug, entry.digest);
  }
  return { reviewedBy, reviewedAt, approvals };
}
