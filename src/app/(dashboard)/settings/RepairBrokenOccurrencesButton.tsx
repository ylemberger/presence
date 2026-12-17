"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { repairBrokenOccurrencesAction } from "@/app/(dashboard)/actions";
import { useAccess } from "@/components/auth/AccessProvider";

export function RepairBrokenOccurrencesButton() {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!canWrite) return null;

  function run() {
    if (
      !window.confirm(
        "לתקן מפגשים שנעלמו או נחסמו אחרי העברת שיעור / יום חופש?\n\nמסמנים מפגשים עם נוכחות כתאריך ידני, פותחים מחדש מפגשים שבוטלו ביום חופש אם יש עליהם סימונים, וממלאים מפגשים אוטומטיים חסרים.\nלא מוחקים סימונים ולא מוחקים תלמידות."
      )
    ) {
      return;
    }
    setMessage(null);
    setError(null);
    startTransition(async () => {
      const res = await repairBrokenOccurrencesAction();
      if (res?.error) {
        setError(res.error);
        return;
      }
      const r = res.result;
      setMessage(
        `תוקן: ${r?.markedManual ?? 0} מפגשים עם סימון סומנו כידניים` +
          (r?.reopenedHolidayMarked
            ? `, ${r.reopenedHolidayMarked} נפתחו מחדש ביום חופש`
            : "") +
          (r?.markedOffSchedule
            ? `, ${r.markedOffSchedule} מחוץ ללוח`
            : "") +
          (r?.generated ? `, ${r.generated} מפגשים אוטומטיים נוספו` : "") +
          "."
      );
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-body-sm text-on-surface-variant">
        אם אחרי «עריכת שיעור» (העברת מופע) או יום חופש מפגשים נעלמו או לא נפתחים לסימון —
        התיקון משחזר אותם בלי למחוק נוכחות. דורש את{" "}
        <code className="font-caption text-caption">042_manual_occurrence.sql</code> במסד.
      </p>
      <Button type="button" onClick={run} disabled={pending} variant="secondary">
        <Icon name="build" className="text-[18px]" />
        {pending ? "מתקנת…" : "תקני מפגשים שנשברו"}
      </Button>
      {message && (
        <p className="rounded-lg bg-secondary-container/50 px-3 py-2 text-body-sm text-on-secondary-container">
          {message}
        </p>
      )}
      {error && (
        <p className="rounded-lg bg-error-container/60 px-3 py-2 text-body-sm text-on-error-container">
          {error}
        </p>
      )}
    </div>
  );
}
