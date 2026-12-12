import { notFound, redirect } from "next/navigation";
import { ChildPage, type ChildSection } from "@/components/learning-shell";
import { ApiProblem } from "@/lib/app-api";
import { uidPattern } from "@/lib/family";
import { getLearnerCatalog } from "@/lib/catalog";
import { getLearnerGarden, getLearnerHome } from "@/lib/home";
import type { LearnerGarden, LearnerHome } from "@/lib/home-types";
import type { LearnerCatalog } from "@/lib/paper-types";
import { countDueRetryItems } from "@/lib/retry";
import { getVerifiedAccount } from "@/lib/supabase";
import { isUiPreviewEnabled } from "@/lib/ui-preview";
import { getLearnerVocabulary } from "@/lib/vocabulary";
import type { LearnerVocabulary } from "@/lib/vocabulary-types";

const sections: readonly ChildSection[] = ["papers", "retry", "vocabulary", "garden"];

export default async function LearnerPage({ params, searchParams }: {
  params: Promise<{ learnerId: string; section?: string[] }>;
  searchParams: Promise<{ paper?: string | string[]; deck?: string | string[] }>;
}) {
  const { learnerId, section } = await params;
  const { paper, deck } = await searchParams;
  const active = section ? sections.find((name) => name === section[0]) : "home";
  if (!active || (section && section.length !== 1)) notFound();

  let initialCatalog: LearnerCatalog | undefined;
  let home: LearnerHome | undefined;
  let garden: LearnerGarden | undefined;
  let vocabulary: LearnerVocabulary | undefined;
  let retryDueCount = 0;
  if (!isUiPreviewEnabled()) {
    const account = await getVerifiedAccount();
    if (!account) redirect("/login");
    try {
      if (active === "papers") {
        initialCatalog = await getLearnerCatalog(
          account,
          learnerId,
          new URLSearchParams({ completion: "ALL" }),
        );
      }
      if (active === "home") home = await getLearnerHome(account, learnerId);
      if (active === "garden") garden = await getLearnerGarden(account, learnerId);
      if (active === "vocabulary") {
        // A stale or mistyped deck link opens the deck to resume instead.
        const deckId = typeof deck === "string" && uidPattern.test(deck) ? deck : null;
        vocabulary = await getLearnerVocabulary(account, learnerId, deckId, { openDefault: true });
      }
      retryDueCount = await countDueRetryItems(account, learnerId);
    } catch (error) {
      if (error instanceof ApiProblem) {
        if (error.code === "FAMILY_REQUIRED") redirect("/family/setup");
        if (error.code === "AUTH_REQUIRED") redirect("/login");
      } else {
        throw error;
      }
    }
  }

  return <ChildPage learnerId={learnerId} section={active} initialCatalog={initialCatalog} home={home} garden={garden}
    vocabulary={vocabulary}
    startPaperId={typeof paper === "string" ? paper : undefined} retryDueCount={retryDueCount} />;
}
