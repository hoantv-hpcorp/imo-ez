import type { NextRequest } from "next/server";
import { apiResponse } from "@/lib/app-api";
import { runEmailJob } from "@/lib/email-delivery";
import { requireInternalJobSecret } from "@/lib/job-auth";

export function POST(request: NextRequest) {
  return apiResponse(async () => {
    requireInternalJobSecret(request);
    return runEmailJob();
  });
}
