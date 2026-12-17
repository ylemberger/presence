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
        "לתקן מפגשים שנעלמו אחרי «עריכת שיעור» (העברה למקצוע אחר)?\n\nהמפגשים עם הסימונים עדיין במסד — התיקון מציג אותם שוב בשיעור היעד.\nלא מוחקים סימונים ולא מוחקים תלמידות."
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
        `תוקן: ${r?.markedManual ?? 0} מפגשים עם סימון חזרו לתצוגה` +
          (r?.reopenedHolidayMarked
            ? `, ${r.reopenedHolidayMarked} נפתחו מחדש ביום חופש`
            : "") +
          (r?.markedOffSchedule
            ? `, ${r.markedOffSchedule} מחוץ ללוח הקבוע`
            : "") +
          (r?.generated ? `, ${r.generated} מפגשים אוטומטיים חסרים נוספו` : "") +
          ". חפשי בשיעור היעד לפי התאריך."
      );
      router.refresh();
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-body-sm text-on-surface-variant">
        למפגשים שנעלמו אחרי ניסיון להעביר מקצוע ב«עריכת שיעור»: הסימונים נשמרו במסד על
        השיעור היעד, אבל המסך לא הציג אותם. התיקון מחזיר אותם לתצוגה. אחרי זה פתחי את{" "}
        <strong>המקצוע שהמורה באמת לימדה</strong> באותו תאריך. אם עדיין לא הורץ במסד — גם{" "}
        <code className="font-caption text-caption">042</code> ו־
        <code className="font-caption text-caption">044</code>.
      </p>
      <Button type="button" onClick={run} disabled={pending} variant="secondary">
        <Icon name="build" className="text-[18px]" />
        {pending ? "מתקנת…" : "החזירי מפגשים שנעלמו בהעברה"}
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
