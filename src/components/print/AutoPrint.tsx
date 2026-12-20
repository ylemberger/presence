"use client";

import { useEffect } from "react";

export function AutoPrint({
  enabled,
  documentTitle,
}: {
  enabled: boolean;
  documentTitle?: string;
}) {
  useEffect(() => {
    if (!enabled) return;
    const previousTitle = document.title;
    if (documentTitle) document.title = documentTitle;
    const timer = window.setTimeout(() => {
      window.print();
      if (documentTitle) document.title = previousTitle;
    }, 400);
    return () => window.clearTimeout(timer);
  }, [enabled, documentTitle]);
  return null;
}
