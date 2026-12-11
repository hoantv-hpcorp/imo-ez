import "server-only";

import { NextResponse, type NextRequest } from "next/server";
import { ApiProblem } from "./app-api";
import { withAccountTransaction } from "./database";
import { requireMembership, uidPattern } from "./family";
import { resourceId } from "./family-commands";
import type { VerifiedAccount } from "./supabase";

const bucketName = "exam-media";
const allowedContentTypes = new Set([
  "image/png",
  "audio/mpeg",
  "audio/wav",
  "audio/ogg",
  "audio/mp4",
]);

function storageConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secretKey = process.env.SUPABASE_STORAGE_SECRET_KEY;
  if (!url || !secretKey) return null;
  const origin = new URL(url);
  const authHeaders: Record<string, string> = secretKey.startsWith("eyJ")
    ? { apikey: secretKey, authorization: `Bearer ${secretKey}` }
    : { apikey: secretKey };
  return { origin, authHeaders };
}

function parseMediaContext(params: URLSearchParams) {
  const rawAttemptId = params.get("attemptId")?.trim() ?? "";
  const rawRetryId = params.get("retrySessionId")?.trim() ?? "";
  if ((rawAttemptId && rawRetryId) || (!rawAttemptId && !rawRetryId)) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { context: "MEDIA_CONTEXT_REQUIRED" } });
  }
  if (rawAttemptId) {
    if (!uidPattern.test(rawAttemptId)) throw new ApiProblem(404, "NOT_FOUND");
    return { kind: "attempt" as const, id: rawAttemptId.toLowerCase() };
  }
  if (!uidPattern.test(rawRetryId)) throw new ApiProblem(404, "NOT_FOUND");
  return { kind: "retry" as const, id: rawRetryId.toLowerCase() };
}

function matchesEtag(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((part) => part.trim().replace(/^W\//, ""))
    .some((candidate) => candidate === "*" || candidate === etag);
}

export async function serveAuthorizedMedia(
  request: NextRequest,
  account: VerifiedAccount,
  mediaParam: string,
): Promise<NextResponse> {
  const assetId = resourceId(mediaParam);
  const context = parseMediaContext(request.nextUrl.searchParams);

  const asset = await withAccountTransaction(account, async (tx) => {
    const member = await requireMembership(tx, account.id);
    if (context.kind === "retry") {
      // A retry session serves its questions' prompts and options. Hint recordings follow an
      // incorrect response in the session, and solution figures follow a solution reveal.
      const items = await tx.retrySessionItem.findMany({
        where: { sessionId: context.id, familyId: member.familyId },
        select: { questionVersionId: true, lastIncorrectAt: true, revealedAt: true },
      });
      if (items.length === 0) throw new ApiProblem(404, "NOT_FOUND");
      const link = await tx.questionMedia.findFirst({
        where: {
          assetId,
          OR: items.map((item) => ({
            questionVersionId: item.questionVersionId,
            purpose: {
              in: [
                "QUESTION_SNAPSHOT", "FIGURE", "OPTION",
                ...(item.lastIncorrectAt ? ["HINT_AUDIO"] : []),
                ...(item.revealedAt ? ["SOLUTION_SNAPSHOT", "SOLUTION_FIGURE"] : []),
              ],
            },
          })),
        },
        select: {
          asset: { select: { sha256: true, storageKey: true, contentType: true, byteSize: true } },
        },
      });
      if (!link) throw new ApiProblem(404, "NOT_FOUND");
      return link.asset;
    }

    const attempt = await tx.attempt.findFirst({
      where: { id: context.id, familyId: member.familyId },
      select: {
        paperVersionId: true,
        mode: true,
        status: true,
        practiceHintsEnabled: true,
      },
    });
    if (!attempt) throw new ApiProblem(404, "NOT_FOUND");

    // Solution media and post-submission aids are authorized by parent review and eligible
    // retry (FR-16, P4/L2), not by an attempt context, so they stay unavailable here.
    const allowedPurposes: string[] = ["QUESTION_SNAPSHOT", "FIGURE", "OPTION"];
    if (attempt.status === "IN_PROGRESS" && attempt.mode === "PRACTICE" && attempt.practiceHintsEnabled) {
      allowedPurposes.push("HINT_AUDIO");
    }

    const link = await tx.questionMedia.findFirst({
      where: {
        assetId,
        purpose: { in: allowedPurposes },
        questionVersion: {
          placements: {
            some: { paperVersionId: attempt.paperVersionId },
          },
        },
      },
      select: {
        asset: {
          select: {
            sha256: true,
            storageKey: true,
            contentType: true,
            byteSize: true,
          },
        },
      },
    });
    if (!link) throw new ApiProblem(404, "NOT_FOUND");
    return link.asset;
  });

  if (!allowedContentTypes.has(asset.contentType)) {
    throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
  }

  const etag = `"${asset.sha256}"`;
  const baseHeaders: Record<string, string> = {
    "Cache-Control": "private, no-cache",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
  };
  if (matchesEtag(request.headers.get("if-none-match"), etag)) {
    return new NextResponse(null, { status: 304, headers: baseHeaders });
  }

  const storage = storageConfig();
  if (!storage) throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");

  let upstream: Response;
  try {
    upstream = await fetch(
      new URL(`/storage/v1/object/authenticated/${bucketName}/${asset.storageKey}`, storage.origin),
      {
        method: "GET",
        headers: storage.authHeaders,
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
      },
    );
  } catch {
    throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
  }

  if (upstream.status === 404 || upstream.status === 400) {
    await upstream.body?.cancel();
    throw new ApiProblem(404, "NOT_FOUND");
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
  }

  const bytes = await upstream.arrayBuffer();
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Type": asset.contentType,
      "Content-Length": String(bytes.byteLength),
    },
  });
}
