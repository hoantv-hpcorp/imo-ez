import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { answerRetryQuestion } from "@/lib/retry";

export function POST(request: NextRequest, context: RouteContext<"/api/retry-sessions/[id]/answers">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const key = idempotencyKey(request);
    const input = await jsonInput(request);
    return answerRetryQuestion(await requireAccount(), id, input, key);
  });
}
