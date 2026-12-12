import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { deleteLearner } from "@/lib/data-deletion";
import { editLearner } from "@/lib/family";

export function PATCH(request: NextRequest, context: RouteContext<"/api/learners/[id]">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return editLearner(await requireAccount(), id, input);
  });
}

export function DELETE(request: NextRequest, context: RouteContext<"/api/learners/[id]">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return deleteLearner(await requireAccount(), id, input, idempotencyKey(request));
  });
}
