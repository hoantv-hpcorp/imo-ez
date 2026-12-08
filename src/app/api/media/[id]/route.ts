import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { ApiProblem, requireAccount } from "@/lib/app-api";
import { serveAuthorizedMedia } from "@/lib/media";

export async function GET(request: NextRequest, context: RouteContext<"/api/media/[id]">) {
  try {
    const { id } = await context.params;
    return await serveAuthorizedMedia(request, await requireAccount(), id);
  } catch (error: unknown) {
    const problem = error instanceof ApiProblem ? error : new ApiProblem(503, "TEMPORARY_UNAVAILABLE");
    const requestId = randomUUID();
    if (!(error instanceof ApiProblem)) {
      console.error("Media request failed", requestId, error instanceof Error ? error.name : "");
    }
    return NextResponse.json(
      { error: { code: problem.code, requestId, ...problem.details } },
      { status: problem.status, headers: { "Cache-Control": "private, no-store" } },
    );
  }
}
