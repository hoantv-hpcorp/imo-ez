import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { revokeInvitation } from "@/lib/family-invitations";

export function POST(request: NextRequest, route: RouteContext<"/api/family/invitations/[id]/revoke">) {
  return apiResponse(async () => {
    await jsonInput(request);
    return revokeInvitation(await requireAccount(), (await route.params).id, idempotencyKey(request));
  });
}
