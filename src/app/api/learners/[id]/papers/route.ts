import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getLearnerCatalog } from "@/lib/catalog";

export function GET(request: NextRequest, context: RouteContext<"/api/learners/[id]/papers">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getLearnerCatalog(await requireAccount(), id, request.nextUrl.searchParams);
  });
}
