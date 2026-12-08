import { notFound, redirect } from "next/navigation";
import { SectionUnavailable } from "@/components/learning-shell";
import { ParentReview } from "@/components/parent-review";
import { ApiProblem } from "@/lib/app-api";
import { getAttemptReview } from "@/lib/review";
import { authConfig, getVerifiedAccount } from "@/lib/supabase";

export default async function ParentReviewPage({ params }: {
  params: Promise<{ attemptId: string }>;
}) {
  const { attemptId } = await params;

  if (!authConfig()) notFound();
  const account = await getVerifiedAccount();
  if (!account) redirect("/login");

  let snapshot;
  try {
    snapshot = await getAttemptReview(account, attemptId);
  } catch (error) {
    if (error instanceof ApiProblem) {
      if (error.code === "ATTEMPT_NOT_SUBMITTED") redirect(`/attempts/${attemptId}`);
      if (error.code === "NOT_FOUND") return <SectionUnavailable attempt />;
      if (error.code === "FAMILY_REQUIRED") redirect("/family/setup");
      if (error.code === "AUTH_REQUIRED") redirect("/login");
    }
    throw error;
  }

  return <ParentReview initialSnapshot={snapshot} />;
}
