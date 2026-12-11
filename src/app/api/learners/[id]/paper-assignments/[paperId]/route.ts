import type { NextRequest } from "next/server";
import { apiResponse, requireAccount, requireOrigin } from "@/lib/app-api";
import { assignPaper } from "@/lib/paper-assignments";

export function PUT(
  request: NextRequest,
  context: RouteContext<"/api/learners/[id]/paper-assignments/[paperId]">,
) {
  return apiResponse(async () => {
    requireOrigin(request);
    const { id, paperId } = await context.params;
    return assignPaper(await requireAccount(), id, paperId);
  });
}
