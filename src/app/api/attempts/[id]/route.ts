import type { NextRequest } from "next/server";
import { apiResponse, jsonInput, requireAccount } from "@/lib/app-api";
import { getAttempt, saveAttempt } from "@/lib/attempts";

export function GET(_request: NextRequest, context: RouteContext<"/api/attempts/[id]">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getAttempt(await requireAccount(), id);
  });
}

export function PATCH(request: NextRequest, context: RouteContext<"/api/attempts/[id]">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return saveAttempt(await requireAccount(), id, input);
  });
}
