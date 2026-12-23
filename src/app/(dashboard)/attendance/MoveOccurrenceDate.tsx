"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { HebrewDateInput } from "@/components/ui/HebrewDateInput";
import { Modal } from "@/components/ui/Modal";
import { useAccess } from "@/components/auth/AccessProvider";
import { formatHebrewDate, parseFlexibleDate } from "@/lib/dates/hebrew";
import { moveOccurrenceDateAction } from "../actions";

function showSaveError(message: string) {
  window.alert(message);
}

export function MoveOccurrenceDate({
  lessonId,
  fromDate,
}: {
  lessonId: string;
  fromDate: string;
}) {
  const { canWrite } = useAccess();
  const [open, setOpen] = useState(false);
  const [dateIso, setDateIso] = useState(fromDate);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  if (!canWrite || !lessonId || !fromDate) return null;

  function close() {
    if (loading) return;
    setOpen(false);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (loading) return;
    setError(null);
    const typed = String(new FormData(e.currentTarget).get("move_occurrence_date") ?? "");
    const iso = parseFlexibleDate(typed) || dateIso;
    if (!iso) {
      setError("יש לבחור תאריך יעד");
      return;
    }
    if (iso === fromDate) {
      setError("בחרי תאריך אחר. לא הועבר כלום.");
      return;
    }
    const ok = window.confirm(
      `להעביר את מפגשי השיעור מ־${formatHebrewDate(fromDate)} ל־${formatHebrewDate(iso)}, כולל סימוני הנוכחות? התבנית של שאר הימים לא משתנה.`
    );
    if (!ok) return;

    setLoading(true);
    try {
      const result = await moveOccurrenceDateAction(lessonId, fromDate, iso);
      if (!result || ("error" in result && result.error)) {
        const msg =
          (result && "error" in result && result.error) || "ההעברה נכשלה. לא נשמר.";
        setError(msg);
        showSaveError(msg);
        return;
      }
      if (!("occurrenceId" in result) || !result.occurrenceId || !("date" in result)) {
        const msg = "השרת לא אישר את ההעברה. לא נשמר.";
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
    } catch {
      const msg = "ההעברה נכשלה. לא נשמר.";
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
        title="מעבירה את מפגשי היום הזה, כולל הנוכחות, לתאריך אחר"
        onClick={() => {
          setDateIso(fromDate);
          setError(null);
          setOpen(true);
        }}
      >
        העבירי ליום אחר
      </Button>
      <Modal
        open={open}
        title="העברת השיעור ליום אחר"
        description="כל השעות של השיעור בתאריך הפתוח עוברות לתאריך החדש, עם הסימונים. שאר הימים של השיעור לא משתנים."
        onClose={close}
        dismissible={!loading}
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          <p className="font-body-md text-body-md text-on-surface">
            מהתאריך {formatHebrewDate(fromDate)}
          </p>
          <HebrewDateInput
            label="תאריך היעד"
            name="move_occurrence_date"
            required
            value={dateIso}
            onChange={setDateIso}
          />
          {error ? (
            <p className="font-caption text-caption text-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button type="button" size="sm" variant="ghost" onClick={close} disabled={loading}>
              ביטול
            </Button>
            <Button type="submit" size="sm" disabled={loading}>
              {loading ? "מעבירה…" : "העבירי עם הנוכחות"}
            </Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
