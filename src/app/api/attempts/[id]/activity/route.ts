import type { NextRequest } from "next/server";
import { recordAttemptActivity } from "@/lib/activity";
import { apiResponse, jsonInput, requireAccount } from "@/lib/app-api";

export function POST(request: NextRequest, context: RouteContext<"/api/attempts/[id]/activity">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return recordAttemptActivity(await requireAccount(), id, input);
  });
}
