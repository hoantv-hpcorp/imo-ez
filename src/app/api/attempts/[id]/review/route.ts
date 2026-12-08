import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { getAttemptReview, saveAttemptReview } from "@/lib/review";

export function GET(_request: NextRequest, context: RouteContext<"/api/attempts/[id]/review">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getAttemptReview(await requireAccount(), id);
  });
}

export function PUT(request: NextRequest, context: RouteContext<"/api/attempts/[id]/review">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const key = idempotencyKey(request);
    const input = await jsonInput(request, 32_768);
    return saveAttemptReview(await requireAccount(), id, input, key);
  });
}
