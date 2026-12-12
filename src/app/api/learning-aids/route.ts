import { after, type NextRequest } from "next/server";
import { apiResponse, idempotencyKey, jsonInput, requireAccount } from "@/lib/app-api";
import { openLearningAid } from "@/lib/learning-aids";

// A generation can outlive the response that started it.
export const maxDuration = 60;

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    const key = idempotencyKey(request);
    const input = await jsonInput(request);
    const { result, job } = await openLearningAid(await requireAccount(), input, key);
    if (job) after(() => job);
    return result;
  });
}
