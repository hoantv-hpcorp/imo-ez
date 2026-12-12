import { redirect } from "next/navigation";
import { FamilySettings } from "@/components/family-settings";
import { ParentPage } from "@/components/learning-shell";
import { ApiProblem } from "@/lib/app-api";
import { getFamilyContext, listLearnerJoinDates } from "@/lib/family";
import { listInvitations } from "@/lib/family-invitations";
import { getFamilyPeople } from "@/lib/family-membership";
import { getVerifiedAccount, type VerifiedAccount } from "@/lib/supabase";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

async function settingsData(account: VerifiedAccount) {
  const initial = await getFamilyContext(account);
  if (!initial.membership) redirect("/family/setup");
  try {
    const { people, member } = await getFamilyPeople(account);
    const invitations = member.role === "ADMIN" ? await listInvitations(account) : [];
    const joined = await listLearnerJoinDates(account);
    return { initial, people, member, invitations, joined, now: Date.now() };
  } catch (error) {
    if (error instanceof ApiProblem && error.code === "FAMILY_REQUIRED") redirect("/family/setup");
    if (error instanceof ApiProblem && error.code === "ADMIN_REQUIRED") redirect("/settings");
    throw error;
  }
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ learner?: string }> }) {
  const { learner } = await searchParams;
  const learnerId = typeof learner === "string" ? learner : undefined;
  if (isUiPreviewEnabled()) return <ParentPage learnerId={learnerId} section="settings" />;
  const account = await getVerifiedAccount();
  if (!account) redirect("/login");
  const { initial, people, member, invitations, joined, now } = await settingsData(account);
  return <ParentPage learnerId={learnerId} section="settings" learnerJoined={joined}
    settingsPanel={<FamilySettings key={member.membershipId} initial={initial} initialPeople={people}
      initialInvitations={invitations} initialNow={now} />} />;
}
