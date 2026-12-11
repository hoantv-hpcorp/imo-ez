import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getPaperComparison } from "@/lib/insights";

export function GET(request: NextRequest, context: RouteContext<"/api/learners/[id]/comparison">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getPaperComparison(await requireAccount(), id, request.nextUrl.searchParams);
  });
}
