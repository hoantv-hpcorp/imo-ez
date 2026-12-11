import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, requireAccount, requireOrigin } from "@/lib/app-api";
import { assignRetryQuestion } from "@/lib/review";

export function POST(
  request: NextRequest,
  context: RouteContext<"/api/attempts/[id]/questions/[questionId]/retry-assignment">,
) {
  return apiResponse(async () => {
    requireOrigin(request);
    const { id, questionId } = await context.params;
    const key = idempotencyKey(request);
    return assignRetryQuestion(await requireAccount(), id, questionId, key);
  });
}
