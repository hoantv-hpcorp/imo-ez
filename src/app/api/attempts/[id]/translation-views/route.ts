import type { NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { recordTranslationView } from "@/lib/translation-views";

export function POST(request: NextRequest, context: RouteContext<"/api/attempts/[id]/translation-views">) {
  return apiResponse(async () => {
    const input = await jsonInput(request);
    const { id } = await context.params;
    return recordTranslationView(await requireAccount(), id, input, idempotencyKey(request));
  });
}
