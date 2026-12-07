import { notFound, redirect } from "next/navigation";
import { AttemptShell, type PreviewIssue } from "@/components/attempt-shell";
import { AttemptWorkspace } from "@/components/attempt-workspace";
import { SectionUnavailable } from "@/components/learning-shell";
import { RecoveryNotice } from "@/components/ui-states";
import { ApiProblem } from "@/lib/app-api";
import { getAttempt } from "@/lib/attempts";
import { getLocale } from "@/lib/locale";
import { paperMessages } from "@/lib/paper-messages";
import { authConfig, getVerifiedAccount } from "@/lib/supabase";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

const issues: readonly PreviewIssue[] = ["offline", "failed", "stale", "missing-figure"];

export default async function AttemptPage({ params, searchParams }: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<{ mode?: string; state?: string }>;
}) {
  const { attemptId } = await params;

  if (isUiPreviewEnabled()) {
    if (attemptId !== "sample-qualifier") return <SectionUnavailable attempt />;
    const { mode, state } = await searchParams;
    const mock = mode === "mock";
    const issue = issues.find((name) => state === name);
    return <AttemptShell key={`${mock}-${issue}`} mock={mock} initialIssue={issue} />;
  }

  if (!authConfig()) notFound();
  const account = await getVerifiedAccount();
  if (!account) redirect("/login");

  let result;
  try {
    result = await getAttempt(account, attemptId);
  } catch (error) {
    if (error instanceof ApiProblem) {
      if (error.code === "NOT_FOUND") return <SectionUnavailable attempt />;
      if (error.code === "FAMILY_REQUIRED") redirect("/family/setup");
      if (error.code === "AUTH_REQUIRED") redirect("/login");
    }
    throw error;
  }

  if (result.status !== "IN_PROGRESS") {
    const locale = await getLocale();
    const pm = paperMessages[locale];
    return (
      <main className="status-page">
        <RecoveryNotice
          title={pm.attemptSubmittedTitle}
          description={pm.attemptSubmittedBody}
          link={{ label: pm.backToHome, href: "/family" }}
        />
      </main>
    );
  }

  return <AttemptWorkspace key={result.attemptId} initialSnapshot={result} />;
}
