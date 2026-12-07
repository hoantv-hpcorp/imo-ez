import type { NextRequest } from "next/server";
import { apiResponse, jsonInput, requireAccount } from "@/lib/app-api";
import { editLearner } from "@/lib/family";

export function PATCH(request: NextRequest, context: RouteContext<"/api/learners/[id]">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return editLearner(await requireAccount(), id, input);
  });
}
