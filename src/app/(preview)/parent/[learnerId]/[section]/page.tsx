import { notFound, redirect } from "next/navigation";
import { ParentPage } from "@/components/learning-shell";
import { ApiProblem } from "@/lib/app-api";
import type { HistoryStatusFilter, LearnerDashboard, LearnerHistory } from "@/lib/insight-types";
import { getLearnerDashboard, getLearnerHistory } from "@/lib/insights";
import { getVerifiedAccount } from "@/lib/supabase";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

const statusByQuery: Record<string, HistoryStatusFilter> = { pending: "PENDING_REVIEW", unfinished: "UNFINISHED" };

export default async function ParentLearnerPage({ params, searchParams }: {
  params: Promise<{ learnerId: string; section: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { learnerId, section } = await params;
  if (section !== "history" && section !== "overview") notFound();
  const { status } = await searchParams;
  const historyStatus = section === "history" ? (statusByQuery[status ?? ""] ?? "ALL") : "ALL";
  const active = section === "history" && historyStatus === "PENDING_REVIEW" ? "pending" : section;

  let initialDashboard: LearnerDashboard | null = null;
  let initialHistory: LearnerHistory | null = null;
  if (!isUiPreviewEnabled()) {
    const account = await getVerifiedAccount();
    if (!account) redirect("/login");
    try {
      if (section === "overview") initialDashboard = await getLearnerDashboard(account, learnerId);
      else initialHistory = await getLearnerHistory(account, learnerId, new URLSearchParams({ status: historyStatus }));
    } catch (error) {
      if (!(error instanceof ApiProblem)) throw error;
      if (error.code === "FAMILY_REQUIRED") redirect("/family/setup");
      if (error.code === "AUTH_REQUIRED") redirect("/login");
      // NOT_FOUND renders the unavailable-learner state; anything else offers a retry on the page.
    }
  }

  return <ParentPage learnerId={learnerId} section={active} historyStatus={historyStatus}
    initialDashboard={initialDashboard} initialHistory={initialHistory} />;
}
