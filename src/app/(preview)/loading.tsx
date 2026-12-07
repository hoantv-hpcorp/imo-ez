"use client";

import { usePreview } from "@/components/preview-context";
import { LoadingNotice } from "@/components/ui-states";

export default function PreviewLoading() {
  const { m } = usePreview();
  return <main className="status-page"><LoadingNotice label={m.loading} /></main>;
}
