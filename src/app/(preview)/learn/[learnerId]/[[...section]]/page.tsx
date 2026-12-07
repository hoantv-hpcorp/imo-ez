import { notFound, redirect } from "next/navigation";
import { ChildPage, type ChildSection } from "@/components/learning-shell";
import { ApiProblem } from "@/lib/app-api";
import { getLearnerCatalog } from "@/lib/catalog";
import type { LearnerCatalog } from "@/lib/paper-types";
import { getVerifiedAccount } from "@/lib/supabase";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

const sections: readonly ChildSection[] = ["papers", "retry", "vocabulary", "garden"];

export default async function LearnerPage({ params }: {
  params: Promise<{ learnerId: string; section?: string[] }>;
}) {
  const { learnerId, section } = await params;
  const active = section ? sections.find((name) => name === section[0]) : "home";
  if (!active || (section && section.length !== 1)) notFound();

  let initialCatalog: LearnerCatalog | undefined;
  if (!isUiPreviewEnabled() && (active === "papers" || active === "home")) {
    const account = await getVerifiedAccount();
    if (account) {
      try {
        initialCatalog = await getLearnerCatalog(
          account,
          learnerId,
          new URLSearchParams({ completion: active === "papers" ? "UNSUBMITTED" : "ALL" }),
        );
      } catch (error) {
        if (error instanceof ApiProblem) {
          if (error.code === "FAMILY_REQUIRED") redirect("/family/setup");
          if (error.code === "AUTH_REQUIRED") redirect("/login");
        } else {
          throw error;
        }
      }
    }
  }

  return <ChildPage learnerId={learnerId} section={active} initialCatalog={initialCatalog} />;
}
