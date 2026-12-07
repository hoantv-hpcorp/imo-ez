import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { startAttempt } from "@/lib/attempts";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const key = idempotencyKey(request);
    const input = await jsonInput(request);
    return startAttempt(await requireAccount(), input, key);
  });
}
