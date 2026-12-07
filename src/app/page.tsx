import { redirect } from "next/navigation";
import { authConfig, getVerifiedAccount } from "@/lib/supabase";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  if (authConfig()) {
    let account;
    try {
      account = await getVerifiedAccount();
    } catch {
      redirect("/login?notice=temporary");
    }
    redirect(account ? "/family" : "/login");
  }
  redirect(isUiPreviewEnabled() ? "/family" : "/login");
}
