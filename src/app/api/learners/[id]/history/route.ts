import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { deleteLearnerHistory } from "@/lib/data-deletion";
import { getLearnerHistory } from "@/lib/insights";

export function GET(request: NextRequest, context: RouteContext<"/api/learners/[id]/history">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getLearnerHistory(await requireAccount(), id, request.nextUrl.searchParams);
  });
}

export function DELETE(request: NextRequest, context: RouteContext<"/api/learners/[id]/history">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return deleteLearnerHistory(await requireAccount(), id, input, idempotencyKey(request));
  });
}
