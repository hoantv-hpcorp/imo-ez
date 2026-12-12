import type { NextRequest } from "next/server";
import { apiResponse, jsonInput, requireAccount } from "@/lib/app-api";
import { getLearnerSettings, updateLearnerSettings } from "@/lib/learner-settings";

export function GET(_request: NextRequest, context: RouteContext<"/api/learners/[id]/settings">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getLearnerSettings(await requireAccount(), id);
  });
}

export function PATCH(request: NextRequest, context: RouteContext<"/api/learners/[id]/settings">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return updateLearnerSettings(await requireAccount(), id, input);
  });
}
