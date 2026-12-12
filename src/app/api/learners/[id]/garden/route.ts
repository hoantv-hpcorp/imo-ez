import type { NextRequest } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { getLearnerGarden } from "@/lib/home";

export function GET(_request: NextRequest, context: RouteContext<"/api/learners/[id]/garden">) {
  return apiResponse(async () => {
    const { id } = await context.params;
    return getLearnerGarden(await requireAccount(), id);
  });
}
