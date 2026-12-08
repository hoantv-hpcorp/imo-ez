import { notFound, redirect } from "next/navigation";
import { SectionUnavailable } from "@/components/learning-shell";
import { RecoveryNotice } from "@/components/ui-states";
import { ApiProblem } from "@/lib/app-api";
import { getAttemptResult } from "@/lib/grading";
import { getLocale } from "@/lib/locale";
import { paperMessages } from "@/lib/paper-messages";
import { authConfig, getVerifiedAccount } from "@/lib/supabase";

export default async function ParentReviewPlaceholderPage({ params }: {
  params: Promise<{ attemptId: string }>;
}) {
  const { attemptId } = await params;

  if (!authConfig()) notFound();
  const account = await getVerifiedAccount();
  if (!account) redirect("/login");

  try {
    await getAttemptResult(account, attemptId);
  } catch (error) {
    if (error instanceof ApiProblem) {
      if (error.code === "ATTEMPT_NOT_SUBMITTED") redirect(`/attempts/${attemptId}`);
      if (error.code === "NOT_FOUND") return <SectionUnavailable attempt />;
      if (error.code === "FAMILY_REQUIRED") redirect("/family/setup");
      if (error.code === "AUTH_REQUIRED") redirect("/login");
    }
    throw error;
  }

  const locale = await getLocale();
  const pm = paperMessages[locale];
  return (
    <main className="status-page">
      <RecoveryNotice
        title={pm.reviewComingTitle}
        description={pm.reviewComingBody}
        link={{ label: pm.backToResult, href: `/attempts/${attemptId}/result` }}
      />
    </main>
  );
}
