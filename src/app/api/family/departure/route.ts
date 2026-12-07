import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { depart, previewDeparture } from "@/lib/family-membership";

export function GET() {
  return apiResponse(async () => previewDeparture(await requireAccount()));
}

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const body = await jsonInput(request);
    return depart(await requireAccount(), body, idempotencyKey(request));
  });
}
