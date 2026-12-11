import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getLearnerDashboard } from "@/lib/insights";

export function GET(_request: NextRequest, context: RouteContext<"/api/learners/[id]/dashboard">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getLearnerDashboard(await requireAccount(), id);
  });
}
