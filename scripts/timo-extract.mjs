import { createHash } from "node:crypto";
import { readFile, realpath } from "node:fs/promises";
import { dirname, extname, isAbsolute, relative, resolve, sep } from "node:path";

export const knownRounds = ["PRELIMINARY", "HEAT"];
const topics = ["LOGIC", "ARITHMETIC", "NUMBER_THEORY", "GEOMETRY", "COMBINATORICS"];
const imageRoles = ["SNAPSHOT", "FIGURE", "OPTION", "SOLUTION_SNAPSHOT", "SOLUTION_FIGURE"];
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const assetExtensions = {
  ".png": "image/png",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
};
const maxAssetSize = 6_000_000;

export class ImportValidationError extends Error {}

function requireField(condition, field, reason) {
  if (!condition) throw new ImportValidationError(field + " — " + reason);
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function positiveInt(value, max = 2_147_483_647) {
  return Number.isInteger(value) && value > 0 && value <= max;
}

function string(value, field, max = 20_000) {
  requireField(typeof value === "string" && value.trim() && !value.includes("\0")
    && [...value.trim()].length <= max, field, "expected nonblank text up to " + max + " characters");
  return value.trim();
}

function optionalString(value, field, max) {
  return value == null || value === "" ? null : string(value, field, max);
}

export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function stableJson(value) {
  if (Array.isArray(value)) return value.map(stableJson);
  if (!object(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableJson(value[key])]));
}

function fingerprint(value) {
  return sha256(JSON.stringify(stableJson(value)));
}

function inside(parent, child) {
  const location = relative(parent, child);
  return location !== "" && !isAbsolute(location) && location !== ".." && !location.startsWith(".." + sep);
}

function validAudio(bytes, extension) {
  switch (extension) {
    case ".mp3":
      return bytes.length >= 4 && (bytes.toString("ascii", 0, 3) === "ID3"
        || (bytes[0] === 255 && (bytes[1] & 224) === 224));
    case ".wav":
      return bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF"
        && bytes.toString("ascii", 8, 12) === "WAVE";
    case ".ogg":
      return bytes.length >= 27 && bytes.toString("ascii", 0, 4) === "OggS";
    case ".m4a":
      return bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp";
  }
  return false;
}

export async function readAsset(ref, field, mediaRoot, assets, image) {
  requireField(object(ref), field, "expected a media reference");
  const key = ref.storageKey;
  requireField(typeof key === "string" && key.split("/").every((part) => /^[a-z0-9_-][a-z0-9_.-]*$/i.test(part)),
    field + ".storageKey", "use a relative path inside the images directory");
  const extension = extname(key).toLowerCase();
  const contentType = assetExtensions[extension];
  requireField(contentType && (image ? extension === ".png" : contentType.startsWith("audio/")),
    field + ".storageKey", image ? "expected a PNG image" : "expected MP3, WAV, Ogg or M4A audio");
  requireField(typeof ref.sha256 === "string" && /^[a-f0-9]{64}$/.test(ref.sha256),
    field + ".sha256", "expected a lowercase SHA-256 digest");

  let localPath;
  try {
    localPath = await realpath(resolve(mediaRoot, key));
  } catch {
    throw new ImportValidationError(field + ".storageKey — missing media file " + key);
  }
  requireField(inside(mediaRoot, localPath), field + ".storageKey", "resolved file is outside the images directory");
  let bytes;
  try {
    bytes = await readFile(localPath);
  } catch {
    throw new ImportValidationError(field + ".storageKey — cannot read media file " + key);
  }
  requireField(bytes.length > 0 && bytes.length <= maxAssetSize, field, "media must be between 1 and 6,000,000 bytes");
  requireField(sha256(bytes) === ref.sha256, field + ".sha256", "file differs from the extractor digest");
  const width = image ? ref.width : null;
  const height = image ? ref.height : null;
  if (image) {
    requireField(bytes.length >= 33 && bytes.subarray(0, 8).equals(pngSignature)
      && bytes.readUInt32BE(8) === 13 && bytes.toString("ascii", 12, 16) === "IHDR", field, "invalid PNG header");
    requireField(positiveInt(width) && positiveInt(height) && bytes.readUInt32BE(16) === width
      && bytes.readUInt32BE(20) === height, field, "PNG dimensions differ from the extractor");
  } else {
    requireField(validAudio(bytes, extension), field, "recording does not match its file format");
  }

  const digest = ref.sha256;
  if (assets) {
    requireField(!assets.has(digest) || assets.get(digest).contentType === contentType, field, "conflicting media type for the same bytes");
    assets.set(digest, { digest, storageKey: "sha256/" + digest.slice(0, 2) + "/" + digest + extension,
      contentType, bytes, width, height });
  }
  return digest;
}

function supportContent(value) {
  if (value == null) return null;
  requireField(object(value), "content.support", "expected an object");
  if (value.type === "translation") {
    return { type: value.type, text: string(value.text, "content.support.text") };
  }
  requireField(value.type === "vocabulary" && Array.isArray(value.items), "content.support", "expected translation or vocabulary");
  return { type: value.type, items: value.items.map((item, index) => ({
    en: string(item?.en, "content.support.items[" + index + "].en"),
    vi: string(item?.vi, "content.support.items[" + index + "].vi"),
  })) };
}

function videoData(question) {
  const url = optionalString(question.solutionVideoUrl, "solutionVideoUrl", 2_000);
  const title = optionalString(question.solutionVideoTitle, "solutionVideoTitle", 250);
  const channel = optionalString(question.solutionVideoChannel, "solutionVideoChannel", 250);
  const duration = question.solutionVideoDurationSeconds ?? null;
  const timestamps = question.solutionVideoTimestamps ?? [];
  requireField(Array.isArray(timestamps), "solutionVideoTimestamps", "expected an array");
  if (!url) {
    requireField(!title && !channel && duration === null && timestamps.length === 0,
      "solutionVideoUrl", "video metadata requires an approved URL");
    return null;
  }
  const match = /^https:\/\/(?:(?:www\.)?youtube\.com\/watch\?v=|(?:www\.)?youtube-nocookie\.com\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})$/.exec(url);
  requireField(match, "solutionVideoUrl", "use an HTTPS YouTube watch, short or privacy-enhanced embed URL for one video");
  requireField(duration === null || positiveInt(duration), "solutionVideoDurationSeconds", "expected positive whole seconds");
  let previous = -1;
  const jumps = timestamps.map((item, index) => {
    const field = "solutionVideoTimestamps[" + index + "]";
    const seconds = item?.seconds;
    requireField(Number.isInteger(seconds) && seconds >= 0 && seconds > previous
      && (duration === null || seconds < duration), field + ".seconds", "expected increasing nonnegative seconds within the video");
    previous = seconds;
    return { seconds, label: string(item?.label, field + ".label", 250) };
  });
  return { url: "https://www.youtube.com/watch?v=" + match[1], title, channel, durationSeconds: duration, timestamps: jumps };
}

function pointsText(value) {
  const text = String(value);
  requireField((typeof value === "number" || typeof value === "string")
    && /^\d{1,10}(?:\.\d{1,2})?$/.test(text) && Number(text) > 0,
  "points", "expected positive points with at most two decimal places");
  const [integer, fraction = ""] = text.split(".");
  return String(Number(integer)) + "." + fraction.padEnd(2, "0");
}

async function mapQuestion(question, metadata, mediaRoot, assets) {
  requireField(object(question), "question", "expected an object");
  requireField(question.needsReview === false, "needsReview", "review and correct the source question before import");
  requireField(topics.includes(question.topic), "topic", "unknown TIMO topic");
  requireField(question.type === "MCQ" || question.type === "FILL", "type", "expected MCQ or FILL");
  const type = question.type === "MCQ" ? "CHOICE" : "TEXT";
  requireField(metadata.round === null || (metadata.round === "PRELIMINARY") === (type === "CHOICE"),
    "type", "question type does not match the TIMO round");
  const points = pointsText(question.points);
  const answer = string(question.correctAnswer, "correctAnswer", 200);
  const content = {
    originalText: string(question.content?.en, "content.en"),
    support: supportContent(question.content?.support),
    options: [],
    hints: [],
  };
  const media = [];
  const sourceImages = new Map();
  requireField(Array.isArray(question.images), "images", "expected an array");
  const selectedSnapshot = metadata.snapshotQuestions.has(question.number);
  for (const [index, ref] of question.images.entries()) {
    const field = "images[" + index + "]";
    requireField(object(ref) && imageRoles.includes(ref.role) && positiveInt(ref.seq), field, "expected a known image role and positive sequence");
    const identity = ref.role + ":" + ref.seq;
    requireField(!sourceImages.has(identity), field, "duplicate image role and sequence");
    const display = ref.role === "FIGURE" || ref.role === "SOLUTION_FIGURE"
      || (selectedSnapshot && ref.role === "SNAPSHOT");
    const digest = await readAsset(ref, field, mediaRoot, display ? assets : null, true);
    sourceImages.set(identity, digest);
    if (display) {
      const altKey = question.number + ":" + ref.seq;
      const altText = ref.role === "FIGURE" ? metadata.figureAlternatives.get(altKey) ?? null : null;
      if (altText) metadata.usedAlternatives.add(altKey);
      media.push({ purpose: ref.role === "SNAPSHOT" ? "QUESTION_SNAPSHOT" : ref.role,
        position: ref.seq, digest, altText, essential: ref.role !== "SOLUTION_FIGURE" && !altText });
    }
  }
  requireField(!selectedSnapshot || media.some(({ purpose }) => purpose === "QUESTION_SNAPSHOT"),
    "images", "approved question snapshot is missing");

  if (type === "CHOICE") {
    requireField(Array.isArray(question.options) && question.options.length === 4, "options", "expected four TIMO options");
    for (const [index, option] of question.options.entries()) {
      const field = "options[" + index + "]";
      const id = "ABCD"[index];
      const position = index + 1;
      requireField(object(option), field, "expected a text or image option");
      if (option.type === "text") {
        const correctionKey = question.number + ":" + id;
        const correction = metadata.optionTextCorrections.get(correctionKey);
        if (correction) metadata.usedCorrections.add(correctionKey);
        content.options.push({ id, text: string(correction ?? option.text, field + ".text") });
      } else {
        requireField(option.type === "image", field + ".type", "expected text or image");
        const digest = await readAsset(option, field, mediaRoot, assets, true);
        const listed = sourceImages.get("OPTION:" + position);
        requireField(!listed || listed === digest, field, "option image does not match the corresponding source image");
        sourceImages.delete("OPTION:" + position);
        content.options.push({ id, mediaPosition: position });
        media.push({ purpose: "OPTION", position, digest, altText: null, essential: true });
      }
    }
    requireField(content.options.some(({ id }) => id === answer), "correctAnswer", "must match a choice ID from A through D");
  } else {
    requireField(question.options == null || Array.isArray(question.options) && !question.options.length,
      "options", "free text cannot have answer choices");
  }
  requireField([...sourceImages.keys()].every((key) => !key.startsWith("OPTION:")), "images", "option image has no corresponding image choice");

  const hints = question.hints ?? [];
  requireField(Array.isArray(hints), "hints", "expected an array of hint steps");
  for (const [index, hint] of hints.entries()) {
    const field = "hints[" + index + "]";
    const position = index + 1;
    const text = string(hint?.text, field + ".text");
    const language = hint?.language;
    requireField(language === "vi" || language === "en", field + ".language", "expected vi or en");
    if (hint.recording != null) {
      const digest = await readAsset(hint.recording, field + ".recording", mediaRoot, assets, false);
      media.push({ purpose: "HINT_AUDIO", position, digest, altText: null, essential: false });
    }
    content.hints.push({ text, language, mediaPosition: hint.recording != null ? position : null });
  }
  const text = optionalString(question.solutionText, "solutionText");
  const video = videoData(question);
  const solution = text || video ? { text, video } : null;
  media.sort((a, b) => a.purpose.localeCompare(b.purpose, "en") || a.position - b.position);
  const version = { sourceId: String(question.number), type, points, topic: question.topic, content, answer, solution, media };
  return { ...version, fingerprint: fingerprint(version) };
}

function metadataFor(exam, dataset, grade, approval, sourceDigest) {
  const roundLabel = string(exam.round, "round", 80);
  const round = knownRounds.includes(roundLabel) ? roundLabel : null;
  const number = exam.examNo;
  requireField(positiveInt(number), "examNo", "expected a positive paper number");
  const sourceFile = string(exam.sourceFile ?? dataset.sourceFile, "sourceFile", 255);
  requireField(!/[\\/:]/.test(sourceFile), "sourceFile", "expected a source filename");
  const sourceGrade = /^TIMOK([12])\.pdf$/i.exec(sourceFile)?.[1];
  requireField(!sourceGrade || Number(sourceGrade) === grade, "grade", "does not match the TIMO source filename");
  if (exam.grade != null || dataset.grade != null) {
    requireField((exam.grade ?? grade) === grade && (dataset.grade ?? grade) === grade, "grade", "does not match the selected grade");
  }
  const sourceId = approval ? string(approval.sourceId, "sourceId", 160) : null;
  const year = approval?.year ?? null;
  const title = optionalString(approval?.title, "title", 250);
  const durationMinutes = approval?.durationMinutes ?? null;
  if (approval) {
    requireField(/^[a-z0-9][a-z0-9._:-]*$/i.test(sourceId), "sourceId", "use a stable identifier with letters, digits, periods, colons, hyphens or underscores");
    requireField(approval.sourceDigest === sourceDigest, "sourceDigest", "export changed since review; recheck the paper before approving this digest");
    requireField(Number.isInteger(year) && year >= 1900 && year <= 9999, "year", "provide the reviewed four-digit source year");
    requireField(durationMinutes === null || positiveInt(durationMinutes), "durationMinutes", "expected official positive whole minutes");
  }
  const snapshots = approval?.snapshotQuestions ?? [];
  requireField(Array.isArray(snapshots) && snapshots.every((position) => positiveInt(position, 25))
    && new Set(snapshots).size === snapshots.length, "snapshotQuestions", "expected unique question numbers from 1 through 25");
  const alternatives = approval?.figureAlternatives ?? {};
  requireField(object(alternatives), "figureAlternatives", "expected an object keyed by question:figure sequence");
  const figureAlternatives = new Map(Object.entries(alternatives).map(([key, value]) => {
    requireField(/^(?:[1-9]|1[0-9]|2[0-5]):[1-9]\d*$/.test(key), "figureAlternatives", "expected a question:sequence key");
    return [key, string(value, "figureAlternatives." + key)];
  }));
  const corrections = approval?.optionTextCorrections ?? {};
  requireField(object(corrections), "optionTextCorrections", "expected an object keyed by question:choice ID");
  const optionTextCorrections = new Map(Object.entries(corrections).map(([key, value]) => {
    requireField(/^(?:[1-9]|1[0-9]|2[0-5]):[A-D]$/.test(key), "optionTextCorrections", "expected a question:choice ID key");
    return [key, string(value, "optionTextCorrections." + key)];
  }));
  return { sourceId, grade, year, round, title, number, durationMinutes, sourceFile,
    snapshotQuestions: new Set(snapshots), figureAlternatives, usedAlternatives: new Set(),
    optionTextCorrections, usedCorrections: new Set() };
}

export async function loadTimoExport(filename) {
  const dataset = JSON.parse(await readFile(filename, "utf8"));
  requireField(object(dataset) && Array.isArray(dataset.exams) && dataset.exams.length, "exams", "expected a TIMO Java extractor export");
  const mediaRoot = resolve(dirname(filename), "images");
  // A missing root is reported on each affected question instead of aborting every paper.
  return { dataset, mediaRoot: await realpath(mediaRoot).catch(() => mediaRoot) };
}

export function paperSelector(exam) {
  return (typeof exam?.round === "string" && /^[A-Z0-9_-]{1,80}$/.test(exam.round) ? exam.round : "UNKNOWN")
    + ":" + (positiveInt(exam?.examNo) ? exam.examNo : "?");
}

export async function inspectTimoPaper(exam, dataset, grade, mediaRoot, approval) {
  const sourceDigest = fingerprint({ sourceFile: dataset.sourceFile ?? null, exam });
  const assets = new Map();
  const errors = [];
  const questions = [];
  let metadata;
  try {
    requireField(object(exam), "paper", "expected an object");
    metadata = metadataFor(exam, dataset, grade, approval, sourceDigest);
    requireField(Array.isArray(exam.questions) && exam.questions.length === 25, "questions", "expected exactly 25 TIMO questions");
  } catch (error) {
    if (!(error instanceof ImportValidationError)) throw error;
    return { sourceDigest, errors: [error.message] };
  }
  for (const [index, raw] of exam.questions.entries()) {
    const position = index + 1;
    try {
      requireField(raw?.number === position, "number", "question numbers must be contiguous and in source order");
      questions.push(await mapQuestion(raw, metadata, mediaRoot, assets));
    } catch (error) {
      if (!(error instanceof ImportValidationError)) throw error;
      errors.push("question " + position + " / " + error.message);
    }
  }
  for (const key of metadata.figureAlternatives.keys()) {
    if (!metadata.usedAlternatives.has(key)) errors.push("figureAlternatives." + key + " — no matching question figure");
  }
  for (const key of metadata.optionTextCorrections.keys()) {
    if (!metadata.usedCorrections.has(key)) errors.push("optionTextCorrections." + key + " — no matching text choice");
  }
  if (errors.length) return { sourceDigest, errors };

  const { sourceId, grade: paperGrade, year, round, title, number, durationMinutes, sourceFile } = metadata;
  const paper = { sourceId, grade: paperGrade, year, round, title, number, durationMinutes, sourceFile,
    sections: [...new Set(questions.map(({ topic }) => topic))] };
  return { paper: { ...paper, sourceDigest, questions, assets,
    fingerprint: fingerprint({ ...paper, questions: questions.map((question) => question.fingerprint) }) }, sourceDigest, errors };
}
