import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getAttemptResult } from "@/lib/grading";

export function GET(_request: NextRequest, context: RouteContext<"/api/attempts/[id]/result">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getAttemptResult(await requireAccount(), id);
  });
}
