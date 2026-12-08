import type { NextRequest } from "next/server";
import { apiResponse, jsonInput, requireAccount } from "@/lib/app-api";
import { submitAttempt } from "@/lib/grading";

export function POST(request: NextRequest, context: RouteContext<"/api/attempts/[id]/submit">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const input = await jsonInput(request);
    return submitAttempt(await requireAccount(), id, input);
  });
}
