import type { NextRequest } from "next/server";
import { apiResponse, requireAccount, requireOrigin } from "@/lib/app-api";
import { hideLearnerHomeNote } from "@/lib/review";

export function DELETE(
  request: NextRequest,
  context: RouteContext<"/api/learners/[id]/notes/[noteId]">,
) {
  return apiResponse(async () => {
    requireOrigin(request);
    const { id, noteId } = await context.params;
    return hideLearnerHomeNote(await requireAccount(), id, noteId);
  });
}
