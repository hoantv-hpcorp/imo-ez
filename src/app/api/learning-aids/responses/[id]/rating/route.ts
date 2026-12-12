import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { rateAidResponse } from "@/lib/learning-aids";

export function PUT(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => {
    const key = idempotencyKey(request);
    const input = await jsonInput(request);
    return rateAidResponse(await requireAccount(), (await context.params).id, input, key);
  });
}
