"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { HebrewDateInput } from "@/components/ui/HebrewDateInput";
import { Modal } from "@/components/ui/Modal";
import { useAccess } from "@/components/auth/AccessProvider";
import { parseFlexibleDate, todayIso } from "@/lib/dates/hebrew";
import { createOccurrenceForLessonAction } from "../actions";

export function AddOccurrenceDate({ lessonId }: { lessonId: string }) {
  const { canWrite } = useAccess();
  const [open, setOpen] = useState(false);
  const [dateIso, setDateIso] = useState(todayIso());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!canWrite) return null;

  function close() {
    // Always allow close — never trap the user on «מוסיף...»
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
      setError("בחרי תאריך מהיומן או כתבי תאריך בעברית (למשל כא חשוון) ואז לחצי הוספה.");
      return;
    }
    if (fromTyped) setDateIso(fromTyped);
    setLoading(true);
    try {
      const result = await Promise.race([
        createOccurrenceForLessonAction(lessonId, iso),
        new Promise<{ error: string }>((resolve) =>
          window.setTimeout(
            () => resolve({ error: "ההוספה לקחה יותר מדי זמן. נסי שוב, או רענני את הדף." }),
            25000
          )
        ),
      ]);
      if (result && "error" in result && result.error) {
        setError(result.error);
        setLoading(false);
        return;
      }
      if (result && "date" in result && result.date) {
        const occ = "occurrenceId" in result ? String(result.occurrenceId) : "";
        const qs = new URLSearchParams({
          lessonId,
          date: String(result.date),
        });
        if (occ) qs.set("occurrenceId", occ);
        setOpen(false);
        setLoading(false);
        window.location.assign(`/attendance?${qs.toString()}`);
        return;
      }
      setError("הוספת התאריך לא החזירה מפגש. נסי שוב.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "הוספה נכשלה");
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
            onChange={(iso) => {
              if (iso) setDateIso(iso);
            }}
          />
          {error ? (
            <p className="font-caption text-caption text-error" role="alert">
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
