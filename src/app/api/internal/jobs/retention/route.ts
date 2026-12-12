import type { NextRequest } from "next/server";
import { apiResponse } from "@/lib/app-api";
import { requireInternalJobSecret } from "@/lib/job-auth";
import { runRetentionJob } from "@/lib/retention";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    requireInternalJobSecret(request);
    return runRetentionJob();
  });
}
