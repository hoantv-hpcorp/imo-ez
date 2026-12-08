import "server-only";

import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getVerifiedAccount } from "./supabase";

type ProblemDetails = {
  fields?: Record<string, string>;
  current?: unknown;
  retryAt?: string;
};

export class ApiProblem extends Error {
  constructor(public status: number, public code: string, public details: ProblemDetails = {}) {
    super(code);
  }
}

export function appOrigin(request: NextRequest) {
  return process.env.APP_ORIGIN ? new URL(process.env.APP_ORIGIN).origin : request.nextUrl.origin;
}

export function requireOrigin(request: NextRequest) {
  if (request.headers.get("origin") !== appOrigin(request)) throw new ApiProblem(403, "INVALID_ORIGIN");
}

export async function jsonInput(request: NextRequest, maxBytes = 8_192) {
  requireOrigin(request);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new ApiProblem(422, "INVALID_INPUT");
  }
  const body = await request.text();
  if (body.length > maxBytes) throw new ApiProblem(422, "INVALID_INPUT");
  try {
    const data: unknown = JSON.parse(body);
    if (data && typeof data === "object" && !Array.isArray(data)) return data as Record<string, unknown>;
  } catch {}
  throw new ApiProblem(422, "INVALID_INPUT");
}

export function idempotencyKey(request: NextRequest) {
  const key = request.headers.get("idempotency-key");
  if (!key || !/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
    throw new ApiProblem(422, "INVALID_INPUT", { fields: { "Idempotency-Key": "INVALID_IDEMPOTENCY_KEY" } });
  }
  return key;
}

export async function requireAccount() {
  const account = await getVerifiedAccount();
  if (!account) throw new ApiProblem(401, "AUTH_REQUIRED");
  return account;
}

export function apiResponse(work: () => Promise<unknown>) {
  const headers = { "Cache-Control": "private, no-store" };
  return work().then(
    (data) => NextResponse.json(data, { headers }),
    (error: unknown) => {
      const problem = error instanceof ApiProblem ? error : new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
      const requestId = randomUUID();
      if (!(error instanceof ApiProblem)) console.error("App request failed", requestId, error instanceof Error ? error.name : "");
      return NextResponse.json({ error: { code: problem.code, requestId, ...problem.details } },
        { status: problem.status, headers });
    },
  );
}
