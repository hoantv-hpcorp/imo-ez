import { FamilyPicker } from "@/components/family-picker";

export default async function FamilyPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  const { notice } = await searchParams;
  return <FamilyPicker existingFamilyNotice={notice === "already-joined"} />;
}
