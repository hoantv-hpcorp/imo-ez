import type { NextRequest } from "next/server";
import { apiResponse, jsonInput, requireAccount } from "@/lib/app-api";
import { getLocale } from "@/lib/locale";
import { getNotificationSettings, updateNotificationSettings } from "@/lib/notification-settings";

export function GET() {
  return apiResponse(async () => getNotificationSettings(await requireAccount()));
}

export function PATCH(request: NextRequest) {
  return apiResponse(async () => {
    const body = await jsonInput(request);
    return updateNotificationSettings(await requireAccount(), body, await getLocale());
  });
}
