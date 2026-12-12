import { FamilyPicker } from "@/components/family-picker";
import { getFamilyProgress } from "@/lib/home";
import { authConfig, getVerifiedAccount } from "@/lib/supabase";
import { isUiPreviewEnabled } from "@/lib/ui-preview";

export default async function FamilyPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { notice } = await searchParams;
  // The layout has already redirected signed-out accounts and accounts without a family.
  const account = !isUiPreviewEnabled() && authConfig() ? await getVerifiedAccount() : null;
  const progress = account ? await getFamilyProgress(account) : undefined;
  return <FamilyPicker existingFamilyNotice={notice === "already-joined"} progress={progress} />;
}
