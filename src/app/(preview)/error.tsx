"use client";

import { usePreview } from "@/components/preview-context";
import { RecoveryNotice } from "@/components/ui-states";

export default function PreviewError({ reset }: { reset: () => void }) {
  const { m } = usePreview();
  return <main className="status-page"><RecoveryNotice title={m.somethingWrong} retry={{ label: m.tryAgain, run: reset }}
    link={{ label: m.backToFamily, href: "/family" }} /></main>;
}
