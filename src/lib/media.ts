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
  const given = ([
    ["attempt", "attemptId"],
    ["review", "reviewAttemptId"],
    ["retry", "retrySessionId"],
    ["vocabulary", "deckId"],
  ] as const).flatMap(([kind, name]) => {
    const value = params.get(name)?.trim();
    return value ? [{ kind, value }] : [];
  });
  if (given.length !== 1) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { context: "MEDIA_CONTEXT_REQUIRED" } });
  }
  const [{ kind, value }] = given;
  if (!uidPattern.test(value)) throw new ApiProblem(404, "NOT_FOUND");
  return { kind, id: value.toLowerCase() };
}

function matchesEtag(header: string | null, etag: string): boolean {
  if (!header) return false;
  return header
    .split(",")
    .map((part) => part.trim().replace(/^W\//, ""))
    .some((candidate) => candidate === "*" || candidate === etag);
}

async function fetchStoredObject(storageKey: string): Promise<Response> {
  const storage = storageConfig();
  if (!storage) throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
  try {
    return await fetch(new URL(`/storage/v1/object/authenticated/${bucketName}/${storageKey}`, storage.origin), {
      method: "GET",
      headers: storage.authHeaders,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
  }
}

/** A published question image as a data URL, so the AI provider never receives a storage link. */
export async function downloadMediaDataUrl(asset: { storageKey: string; contentType: string }): Promise<string> {
  const upstream = await fetchStoredObject(asset.storageKey);
  if (!upstream.ok) {
    await upstream.body?.cancel();
    throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
  }
  return `data:${asset.contentType};base64,${Buffer.from(await upstream.arrayBuffer()).toString("base64")}`;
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
    if (context.kind === "vocabulary") {
      // Deck recordings are shared content for any signed-in family member.
      const card = await tx.vocabularyCard.findFirst({
        where: { deckId: context.id, audioAssetId: assetId, retiredAt: null },
        select: { audio: { select: { sha256: true, storageKey: true, contentType: true, byteSize: true } } },
      });
      if (!card?.audio) throw new ApiProblem(404, "NOT_FOUND");
      return card.audio;
    }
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

    // Solution media is served only to parent review of a submitted attempt and to eligible
    // retry (FR-16, FR-22), never through the attempt context.
    const allowedPurposes: string[] = ["QUESTION_SNAPSHOT", "FIGURE", "OPTION"];
    if (context.kind === "review") {
      if (attempt.status === "IN_PROGRESS") throw new ApiProblem(404, "NOT_FOUND");
      allowedPurposes.push("SOLUTION_SNAPSHOT", "SOLUTION_FIGURE");
    } else if (attempt.status === "IN_PROGRESS" && attempt.mode === "PRACTICE" && attempt.practiceHintsEnabled) {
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

  const upstream = await fetchStoredObject(asset.storageKey);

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
