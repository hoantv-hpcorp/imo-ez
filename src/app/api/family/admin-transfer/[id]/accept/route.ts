import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { acceptTransfer } from "@/lib/family-membership";

export function POST(request: NextRequest, route: RouteContext<"/api/family/admin-transfer/[id]/accept">) {
  return apiResponse(async () => {
    await jsonInput(request);
    return acceptTransfer(await requireAccount(), (await route.params).id, idempotencyKey(request));
  });
}
