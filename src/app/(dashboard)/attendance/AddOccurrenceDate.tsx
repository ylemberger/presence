"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { HebrewDateInput } from "@/components/ui/HebrewDateInput";
import { Modal } from "@/components/ui/Modal";
import { useAccess } from "@/components/auth/AccessProvider";
import { parseFlexibleDate, todayIso } from "@/lib/dates/hebrew";
import { createOccurrenceForLessonAction } from "../actions";

function showSaveError(message: string) {
  window.alert(message);
}

export function AddOccurrenceDate({ lessonId }: { lessonId: string }) {
  const { canWrite } = useAccess();
  const [open, setOpen] = useState(false);
  const [dateIso, setDateIso] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!canWrite) return null;

  function close() {
    setOpen(false);
    setError(null);
    setLoading(false);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    setError(null);
    const typed =
      e.currentTarget.querySelector<HTMLInputElement>('input[type="text"]')?.value?.trim() ??
      "";
    const fromTyped = typed ? parseFlexibleDate(typed, dateIso || todayIso()) : null;
    const iso = (fromTyped || dateIso).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
      const msg = "בחרי תאריך מהיומן או כתבי תאריך בעברית (למשל כא חשוון) ואז לחצי הוספה. לא נשמר.";
      setError(msg);
      showSaveError(msg);
      return;
    }
    if (!lessonId) {
      const msg = "חסר שיעור. לא נשמר.";
      setError(msg);
      showSaveError(msg);
      return;
    }
    if (fromTyped) setDateIso(fromTyped);
    setLoading(true);
    try {
      const result = await Promise.race([
        createOccurrenceForLessonAction(lessonId, iso),
        new Promise<{ error: string }>((resolve) =>
          window.setTimeout(
            () =>
              resolve({
                error: "ההוספה לקחה יותר מדי זמן ולא אושרה. לא נשמר. נסי שוב.",
              }),
            25000
          )
        ),
      ]);
      if (!result || ("error" in result && result.error)) {
        const msg = (result && "error" in result && result.error) || "הוספה נכשלה. לא נשמר.";
        setError(msg);
        showSaveError(msg);
        return;
      }
      if (!("occurrenceId" in result) || !result.occurrenceId || !("date" in result) || !result.date) {
        const msg = "השרת לא אישר שמירה של מפגש. לא נשמר.";
        setError(msg);
        showSaveError(msg);
        return;
      }
      const qs = new URLSearchParams({
        lessonId,
        date: String(result.date),
        occurrenceId: String(result.occurrenceId),
      });
      setOpen(false);
      window.location.assign(`/attendance?${qs.toString()}`);
    } catch (err) {
      const msg =
        err instanceof Error ? `${err.message} לא נשמר.` : "הוספה נכשלה. לא נשמר.";
      setError(msg);
      showSaveError(msg);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setDateIso(todayIso());
          setError(null);
          setLoading(false);
          setOpen(true);
        }}
      >
        הוספת תאריך ידני
      </Button>
      <Modal
        open={open}
        title="הוספת תאריך ידני"
        description="יוצרים מפגש נוכחות לתאריך שבחרת, גם אם הוא לא ביום הקבוע של השיעור — כולל יום חופשה או ביטול לימודים. הסימונים הקיימים לא נמחקים."
        onClose={close}
        dismissible={!loading}
        className="max-w-lg"
      >
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <HebrewDateInput
            label="תאריך נוסף לשיעור"
            name="occurrence_date"
            required
            value={dateIso}
            onChange={(next) => {
              if (next) setDateIso(next);
            }}
          />
          {error ? (
            <p className="rounded-md bg-error-container/50 px-3 py-2 font-caption text-caption text-on-error-container" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button type="button" size="sm" variant="ghost" onClick={close}>
              ביטול
            </Button>
            <Button type="submit" size="sm" disabled={loading}>
              {loading ? "מוסיף..." : "הוספה"}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
