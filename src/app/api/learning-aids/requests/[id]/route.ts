import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { readAidRequest } from "@/lib/learning-aids";

export function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  return apiResponse(async () => readAidRequest(await requireAccount(), (await context.params).id));
}
