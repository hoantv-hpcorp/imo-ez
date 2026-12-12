import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { markVocabularyCard } from "@/lib/vocabulary";

export function PUT(request: NextRequest, context: RouteContext<"/api/learners/[id]/vocabulary/[cardId]">) {
  return apiResponse(async () => {
    const input = await jsonInput(request);
    const { id, cardId } = await context.params;
    return markVocabularyCard(await requireAccount(), id, cardId, input, idempotencyKey(request));
  });
}
