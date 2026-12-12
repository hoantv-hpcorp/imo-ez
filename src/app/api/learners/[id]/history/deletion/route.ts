import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getHistoryDeletion } from "@/lib/data-deletion";

export function GET(_request: NextRequest, context: RouteContext<"/api/learners/[id]/history/deletion">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getHistoryDeletion(await requireAccount(), id);
  });
}
