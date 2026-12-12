import "server-only";

import { timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { ApiProblem } from "./app-api";

/** Guard for the scheduled job endpoints under `/api/internal/jobs`. */
export function requireInternalJobSecret(request: NextRequest) {
  const configured = process.env.INTERNAL_JOB_SECRET?.trim();
  if (!configured) throw new ApiProblem(503, "TEMPORARY_UNAVAILABLE");

  const header = request.headers.get("authorization") ?? "";
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) throw new ApiProblem(401, "AUTH_REQUIRED");
  const provided = header.slice(prefix.length).trim();

  const expectedBuf = Buffer.from(configured, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.length !== providedBuf.length || !timingSafeEqual(expectedBuf, providedBuf)) {
    throw new ApiProblem(401, "AUTH_REQUIRED");
  }
}
