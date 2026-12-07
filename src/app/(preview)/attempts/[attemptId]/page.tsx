import { AttemptShell, type PreviewIssue } from "@/components/attempt-shell";
import { SectionUnavailable } from "@/components/learning-shell";
import { notFound } from "next/navigation";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

const issues: readonly PreviewIssue[] = ["offline", "failed", "stale", "missing-figure"];

export default async function AttemptPage({ params, searchParams }: {
  params: Promise<{ attemptId: string }>;
  searchParams: Promise<{ mode?: string; state?: string }>;
}) {
  if (!isUiPreviewEnabled()) notFound();
  if ((await params).attemptId !== "sample-qualifier") return <SectionUnavailable attempt />;

  const { mode, state } = await searchParams;
  const mock = mode === "mock";
  const issue = issues.find((name) => state === name);
  return <AttemptShell key={`${mock}-${issue}`} mock={mock} initialIssue={issue} />;
}
