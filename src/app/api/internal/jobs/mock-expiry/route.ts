import type { NextRequest } from "next/server";
import { ApiProblem, apiResponse } from "@/lib/app-api";
import { requireInternalJobSecret } from "@/lib/job-auth";
import { sweepOverdueMockExams } from "@/lib/mock-expiry";

async function parseOptionalBatchSize(request: NextRequest): Promise<number | undefined> {
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  const body = await request.text();
  if (!body.trim()) return undefined;
  if (contentType !== "application/json") throw new ApiProblem(422, "INVALID_INPUT");
  if (body.length > 2_048) throw new ApiProblem(422, "INVALID_INPUT");

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new ApiProblem(422, "INVALID_INPUT");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiProblem(422, "INVALID_INPUT");
  }
  const raw = (parsed as Record<string, unknown>).batchSize;
  if (raw === undefined) return undefined;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 100) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { batchSize: "INVALID_BATCH_SIZE" } });
  }
  return raw;
}

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    requireInternalJobSecret(request);
    const batchSize = await parseOptionalBatchSize(request);
    return sweepOverdueMockExams({ batchSize });
  });
}
