import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { resendInvitation } from "@/lib/family-invitations";

export function POST(request: NextRequest, route: RouteContext<"/api/family/invitations/[id]/resend">) {
  return apiResponse(async () => {
    await jsonInput(request);
    return resendInvitation(await requireAccount(), (await route.params).id, idempotencyKey(request));
  });
}
