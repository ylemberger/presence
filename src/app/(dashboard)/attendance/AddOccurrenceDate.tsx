"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { HebrewDateInput } from "@/components/ui/HebrewDateInput";
import { Modal } from "@/components/ui/Modal";
import { useAccess } from "@/components/auth/AccessProvider";
import { usePendingRouter } from "@/lib/ui/nav-pending";
import { createOccurrenceAction } from "../actions";

export function AddOccurrenceDate({ lessonId }: { lessonId: string }) {
  const { canWrite } = useAccess();
  const { push, router } = usePendingRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!canWrite) return null;

  function close() {
    if (loading) return;
    setOpen(false);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const fd = new FormData(e.currentTarget);
      fd.set("lesson_id", lessonId);
      const result = await createOccurrenceAction(fd);
      if (result && "error" in result && result.error) {
        setError(result.error);
        return;
      }
      if (result && "date" in result && result.date) {
        const occ = "occurrenceId" in result ? result.occurrenceId : "";
        const qs = new URLSearchParams({
          lessonId,
          date: result.date,
        });
        if (occ) qs.set("occurrenceId", occ);
        setOpen(false);
        push(`/attendance?${qs.toString()}`, { scroll: false });
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "הוספה נכשלה");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        הוספת תאריך ידני
      </Button>
      <Modal
        open={open}
        title="הוספת תאריך ידני"
        description="יוצרים מפגש נוכחות לתאריך שבחרת, גם אם הוא לא ביום הקבוע של השיעור. הסימונים הקיימים לא נמחקים."
        onClose={close}
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={close} disabled={loading}>
              ביטול
            </Button>
            <Button type="submit" size="sm" form="add-occurrence-date-form" disabled={loading}>
              {loading ? "מוסיף..." : "הוספה"}
            </Button>
          </div>
        }
      >
        <form id="add-occurrence-date-form" onSubmit={handleSubmit} className="flex flex-col gap-3">
          <HebrewDateInput label="תאריך נוסף לשיעור" name="occurrence_date" required />
          {error ? (
            <p className="font-caption text-caption text-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      </Modal>
    </>
  );
}
