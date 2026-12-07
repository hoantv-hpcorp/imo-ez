import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { acceptInvitation } from "@/lib/family-invitations";

export function POST(request: NextRequest, route: RouteContext<"/api/family/invitations/[id]/accept">) {
  return apiResponse(async () => {
    await jsonInput(request);
    return acceptInvitation(await requireAccount(), (await route.params).id, idempotencyKey(request));
  });
}
