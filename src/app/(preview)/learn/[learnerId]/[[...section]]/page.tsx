import { notFound } from "next/navigation";
import { ChildPage, type ChildSection } from "@/components/learning-shell";

const sections: readonly ChildSection[] = ["papers", "retry", "vocabulary", "garden"];

export default async function LearnerPage({ params }: {
  params: Promise<{ learnerId: string; section?: string[] }>;
}) {
  const { learnerId, section } = await params;
  const active = section ? sections.find((name) => name === section[0]) : "home";
  if (!active || (section && section.length !== 1)) notFound();

  return <ChildPage learnerId={learnerId} section={active} />;
}
