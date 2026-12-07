import { apiResponse, requireAccount } from "@/lib/app-api";
import { getFamilyContext } from "@/lib/family";

export function GET() {
  return apiResponse(async () => getFamilyContext(await requireAccount()));
}
