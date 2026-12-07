import { notFound } from "next/navigation";
import { ParentPage } from "@/components/learning-shell";

export default async function ParentLearnerPage({ params, searchParams }: {
  params: Promise<{ learnerId: string; section: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { learnerId, section } = await params;
  if (section !== "history" && section !== "overview") notFound();
  const { status } = await searchParams;
  const active = section === "history" && status === "pending" ? "pending" : section;

  return <ParentPage learnerId={learnerId} section={active} />;
}
