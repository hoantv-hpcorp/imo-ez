import "server-only";

import { ApiProblem } from "./app-api";
import { databaseNow } from "./attempts";
import { withAccountTransaction } from "./database";
import { requireMembership } from "./family";
import { auditFamilyEvent } from "./family-commands";
import type { Locale } from "./messages";
import { formatPaperTitle } from "./paper-types";
import { studyDateOf } from "./study-day";
import type { VerifiedAccount } from "./supabase";

const columns = [
  "learner_nickname", "paper_id", "paper_title", "source", "grade", "round", "year", "attempt_number", "mode",
  "status", "started_at", "submitted_at", "active_seconds", "answered_count", "total_count",
  "system_points", "effective_points", "max_points",
];

/** Quote one CSV cell. Text that a spreadsheet would run as a formula is kept as text. */
function cell(value: string | number | null) {
  if (value === null) return "";
  let text = String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** One row for every attempt the family still retains, including unfinished ones (OQ-11). */
export function exportFamilyAttempts(account: VerifiedAccount, locale: Locale) {
  return withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    if (member.role !== "ADMIN") throw new ApiProblem(403, "ADMIN_REQUIRED");

    const attempts = await tx.attempt.findMany({
      where: { familyId: member.familyId },
      orderBy: [{ startedAt: "asc" }, { id: "asc" }],
      select: {
        paperId: true, attemptNumber: true, mode: true, status: true, startedAt: true, submittedAt: true,
        activeDurationSeconds: true, systemPoints: true, effectivePoints: true, maxPoints: true,
        learner: { select: { nickname: true } },
        paper: { select: { competitionCode: true } },
        paperVersion: {
          select: { grade: true, year: true, round: true, title: true, number: true,
            _count: { select: { questions: true } } },
        },
        answers: { select: { optionId: true, textAnswer: true } },
      },
    });

    const rows = attempts.map((attempt) => {
      const version = attempt.paperVersion;
      const source = attempt.paper.competitionCode;
      return [
        attempt.learner.nickname,
        attempt.paperId,
        formatPaperTitle({ competitionCode: source, grade: version.grade, round: version.round,
          title: version.title, number: version.number }, locale),
        source,
        version.grade,
        version.round,
        version.year,
        attempt.attemptNumber,
        attempt.mode,
        attempt.status,
        attempt.startedAt.toISOString(),
        attempt.submittedAt?.toISOString() ?? null,
        attempt.activeDurationSeconds,
        attempt.answers.filter((answer) => (answer.optionId ?? answer.textAnswer)?.trim()).length,
        version._count.questions,
        attempt.systemPoints?.toFixed(2) ?? null,
        attempt.effectivePoints?.toFixed(2) ?? null,
        attempt.maxPoints?.toFixed(2) ?? null,
      ];
    });

    await auditFamilyEvent(tx, account.id, member.familyId, "EXPORT_FAMILY");
    const lines = [columns, ...rows].map((row) => row.map(cell).join(","));
    return {
      filename: `imo-family-${studyDateOf(await databaseNow(tx))}.csv`,
      // The byte order mark lets spreadsheet apps read Vietnamese names as UTF-8.
      csv: "﻿" + lines.join("\r\n") + "\r\n",
    };
  });
}
