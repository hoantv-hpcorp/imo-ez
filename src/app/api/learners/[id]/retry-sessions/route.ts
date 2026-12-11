import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, requireAccount, requireOrigin } from "@/lib/app-api";
import { startRetrySession } from "@/lib/retry";

export function POST(request: NextRequest, context: RouteContext<"/api/learners/[id]/retry-sessions">) {
  return apiResponse(async () => {
    requireOrigin(request);
    const { id } = await context.params;
    const key = idempotencyKey(request);
    return startRetrySession(await requireAccount(), id, key);
  });
}
