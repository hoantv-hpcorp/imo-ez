import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { offerTransfer } from "@/lib/family-membership";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const body = await jsonInput(request);
    return offerTransfer(await requireAccount(), body.targetMembershipId, idempotencyKey(request));
  });
}
