import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, requireAccount, requireOrigin } from "@/lib/app-api";
import { removeAcceptedAnswer } from "@/lib/review";

export function DELETE(
  request: NextRequest,
  context: RouteContext<"/api/attempts/[id]/questions/[questionId]/accepted-answers/[answerId]">,
) {
  return apiResponse(async () => {
    requireOrigin(request);
    const { id, questionId, answerId } = await context.params;
    const key = idempotencyKey(request);
    return removeAcceptedAnswer(await requireAccount(), id, questionId, answerId, key);
  });
}
