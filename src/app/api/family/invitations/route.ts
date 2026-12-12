import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { createInvitation, listInvitations } from "@/lib/family-invitations";
import { getLocale } from "@/lib/locale";

export function GET() {
  return apiResponse(async () => listInvitations(await requireAccount()));
}

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const body = await jsonInput(request);
    return createInvitation(await requireAccount(), body.email, idempotencyKey(request), await getLocale());
  });
}
