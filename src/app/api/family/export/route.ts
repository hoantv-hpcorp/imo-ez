import { NextResponse } from "next/server";
import { apiResponse, requireAccount } from "@/lib/app-api";
import { exportFamilyAttempts } from "@/lib/family-export";
import { getLocale } from "@/lib/locale";

export async function GET() {
  let file: { filename: string; csv: string } | undefined;
  const failure = await apiResponse(async () => {
    file = await exportFamilyAttempts(await requireAccount(), await getLocale());
    return null;
  });
  if (!file) return failure;
  return new NextResponse(file.csv, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${file.filename}"`,
    },
  });
}
