import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getLearnerHome } from "@/lib/home";

export function GET(_request: NextRequest, context: RouteContext<"/api/learners/[id]/home">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getLearnerHome(await requireAccount(), id);
  });
}
