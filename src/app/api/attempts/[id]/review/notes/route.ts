import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { publishReviewNote } from "@/lib/review";

export function POST(request: NextRequest, context: RouteContext<"/api/attempts/[id]/review/notes">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    const key = idempotencyKey(request);
    const input = await jsonInput(request);
    return publishReviewNote(await requireAccount(), id, input, key);
  });
}
