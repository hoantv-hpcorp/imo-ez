import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { createFamily } from "@/lib/family";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    await jsonInput(request);
    return createFamily(await requireAccount(), idempotencyKey(request));
  });
}
