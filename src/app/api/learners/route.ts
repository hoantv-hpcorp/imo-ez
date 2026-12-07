import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { addLearner, listLearners } from "@/lib/family";

export function GET() {
  return apiResponse(async () => listLearners(await requireAccount()));
}

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const input = await jsonInput(request);
    return addLearner(await requireAccount(), input, idempotencyKey(request));
  });
}
