import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { addAcceptedAnswer, listAcceptedAnswers } from "@/lib/review";

export function GET(
  _request: NextRequest,
  context: RouteContext<"/api/attempts/[id]/questions/[questionId]/accepted-answers">,
) {
  return apiResponse(async () => {
    const { id, questionId } = await context.params;
    return listAcceptedAnswers(await requireAccount(), id, questionId);
  });
}

export function POST(
  request: NextRequest,
  context: RouteContext<"/api/attempts/[id]/questions/[questionId]/accepted-answers">,
) {
  return apiResponse(async () => {
    const { id, questionId } = await context.params;
    const key = idempotencyKey(request);
    const input = await jsonInput(request);
    return addAcceptedAnswer(await requireAccount(), id, questionId, input, key);
  });
}
