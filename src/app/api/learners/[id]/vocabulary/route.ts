import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getLearnerVocabulary } from "@/lib/vocabulary";

export function GET(request: NextRequest, context: RouteContext<"/api/learners/[id]/vocabulary">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getLearnerVocabulary(await requireAccount(), id, request.nextUrl.searchParams.get("deckId"));
  });
}
