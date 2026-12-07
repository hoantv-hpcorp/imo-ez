import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { ImportValidationError, inspectTimoPaper, loadTimoExport, paperSelector } from "./timo-extract.mjs";
import { connectPublisher, ImportPublishError } from "./timo-publish.mjs";

const usage = [
  "node scripts/import-timo.mjs validate --grade 1|2 --dataset <dataset.json> [--paper ROUND:NUMBER] [--review <review.json>]",
  "node scripts/import-timo.mjs publish --grade 1|2 --dataset <dataset.json> --review <review.json> [--paper ROUND:NUMBER]",
].join("\n");
const selectorPattern = /^[A-Z0-9_-]{1,80}:[1-9]\d*$/;

async function loadApprovals(filename, grade) {
  let review;
  try {
    review = JSON.parse(await readFile(filename, "utf8"));
  } catch {
    throw new ImportValidationError("review — could not read the review JSON file.");
  }
  if (!Array.isArray(review?.papers) || !review.papers.length) {
    throw new ImportValidationError("review.papers — expected a list of approved papers.");
  }
  const approvals = new Map();
  const sourceIds = new Set();
  for (const entry of review.papers) {
    if (!entry || ![1, 2].includes(entry.grade) || typeof entry.paper !== "string"
      || !selectorPattern.test(entry.paper) || typeof entry.sourceId !== "string" || !entry.sourceId) {
      throw new ImportValidationError("review.papers — each entry needs grade, paper (ROUND:NUMBER) and sourceId.");
    }
    if (sourceIds.has(entry.sourceId)) {
      throw new ImportValidationError("review.papers — duplicate stable source ID.");
    }
    sourceIds.add(entry.sourceId);
    if (entry.grade === grade) {
      if (approvals.has(entry.paper)) throw new ImportValidationError("review.papers — duplicate paper selector for this grade.");
      approvals.set(entry.paper, entry);
    }
  }
  return approvals;
}

function describe(error) {
  if (error instanceof ImportValidationError || error instanceof ImportPublishError) return error.message;
  if (typeof error.code === "string" && /^[0-9A-Z_]+$/.test(error.code)) {
    return "Operation failed (" + error.code + "). Check the importer connection and migration status.";
  }
  if (error instanceof SyntaxError) return "Dataset is not valid JSON.";
  return "Operation failed. Check the input files or service logs and retry.";
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      dataset: { type: "string" },
      grade: { type: "string" },
      paper: { type: "string" },
      review: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  const [mode] = positionals;
  if (positionals.length !== 1 || !["validate", "publish"].includes(mode) || !["1", "2"].includes(values.grade)
    || !values.dataset || (values.paper && !selectorPattern.test(values.paper)) || (mode === "publish" && !values.review)) {
    throw new ImportValidationError(usage);
  }
  const grade = Number(values.grade);
  const { dataset, mediaRoot } = await loadTimoExport(values.dataset);
  const approvals = values.review ? await loadApprovals(values.review, grade) : null;
  const requested = values.paper ? new Set([values.paper]) : approvals && new Set(approvals.keys());
  const exams = new Map();
  for (const exam of dataset.exams) {
    const selector = paperSelector(exam);
    if (requested && !requested.has(selector)) continue;
    const entries = exams.get(selector) ?? [];
    entries.push(exam);
    exams.set(selector, entries);
  }
  if (requested) {
    for (const selector of requested) if (!exams.has(selector)) exams.set(selector, []);
  }
  if (!exams.size) throw new ImportValidationError("review.papers — no approvals for the selected grade.");

  const publisher = mode === "publish" ? await connectPublisher() : null;
  const results = [];
  try {
    for (const [selector, entries] of exams) {
      const approval = approvals?.get(selector);
      const result = { paper: selector };
      results.push(result);
      const rejected = entries.length !== 1 || approvals && !approval;
      try {
        if (!entries.length) throw new ImportValidationError("paper — selector missing from the dataset.");
        if (entries.length > 1) throw new ImportValidationError("paper — duplicate selector in the dataset.");
        if (approvals && !approval) throw new ImportValidationError("paper — no review approval for this selector.");

        const inspected = await inspectTimoPaper(entries[0], dataset, grade, mediaRoot, approval);
        result.sourceDigest = inspected.sourceDigest;
        if (inspected.errors.length) {
          result.outcome = "rejected";
          result.errors = inspected.errors;
        } else if (publisher) {
          const { paper } = inspected;
          Object.assign(result, await publisher.publish(paper));
        } else {
          result.outcome = "validated";
          result.reviewed = Boolean(approval);
        }
      } catch (error) {
        result.outcome = rejected ? "rejected" : "failed";
        result.errors = [describe(error)];
      }
      if (publisher && ["rejected", "failed"].includes(result.outcome)) {
        try {
          await publisher.record("TIMO:" + grade + ":" + selector, result.outcome);
        } catch (error) {
          result.errors.push("Could not record the import audit event. " + describe(error));
        }
      }
    }
  } finally {
    if (publisher) await publisher.close();
  }
  console.log(JSON.stringify({ mode, grade, results }, null, 2));
  if (results.some(({ outcome }) => outcome === "rejected" || outcome === "failed")) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(describe(error));
  process.exitCode = 1;
}
