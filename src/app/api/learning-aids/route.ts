import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { openRetrySolution } from "@/lib/retry";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const key = idempotencyKey(request);
    const input = await jsonInput(request);
    return openRetrySolution(await requireAccount(), input, key);
  });
}
