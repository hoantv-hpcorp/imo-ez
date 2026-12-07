import { apiResponse, requireAccount } from "@/lib/app-api";
import { getFamilyPeople } from "@/lib/family-membership";

export function GET() {
  return apiResponse(async () => getFamilyPeople(await requireAccount()));
}
