import { redirect } from "next/navigation";
import { FamilySetup } from "@/components/family-setup";
import { getFamilyContext } from "@/lib/family";
import { getLocale } from "@/lib/locale";
import { getVerifiedAccount } from "@/lib/supabase";

export default async function FamilySetupPage() {
  const account = await getVerifiedAccount();
  if (!account) redirect("/login");
  const [locale, context] = await Promise.all([getLocale(), getFamilyContext(account)]);
  if (context.screen === "FAMILY") redirect("/family");
  return <FamilySetup locale={locale} email={account.email} context={context} />;
}
