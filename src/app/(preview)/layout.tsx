import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";
import { PreviewProvider } from "@/components/preview-context";
import { ApiProblem } from "@/lib/app-api";
import { getLocale } from "@/lib/locale";
import { isUiPreviewEnabled } from "@/lib/ui-preview";
import { authConfig, getVerifiedAccount } from "@/lib/supabase";
import { getFamilyContext, listLearners } from "@/lib/family";
import "./workspace.css";
import "./insights.css";

export default async function PreviewLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  if (isUiPreviewEnabled()) return <PreviewProvider locale={locale}>{children}</PreviewProvider>;
  if (!authConfig()) notFound();
  const account = await getVerifiedAccount();
  if (!account) redirect("/login");
  const family = await getFamilyContext(account);
  if (!family.membership) redirect("/family/setup");
  let profiles;
  try {
    profiles = await listLearners(account);
  } catch (error) {
    if (error instanceof ApiProblem && error.code === "FAMILY_REQUIRED") redirect("/family/setup");
    throw error;
  }
  const notices = {
    promoted: family.notifications.some(({ kind }) => kind === "AUTO_PROMOTED"),
    transferOffered: family.pendingAdminTransfer?.toMembershipId === family.membership.membershipId,
  };
  const parentAccount = {
    email: account.email,
    displayName: account.displayName,
    role: family.membership.role,
  };
  return <PreviewProvider locale={locale} profiles={profiles} account={parentAccount} notices={notices}>{children}</PreviewProvider>;
}
