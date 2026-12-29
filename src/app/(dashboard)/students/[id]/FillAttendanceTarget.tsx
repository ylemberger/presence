"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Combobox } from "@/components/ui/Combobox";
import { fillAttendanceToTargetAction } from "../../actions";
import { formatLessonOptionLabel } from "@/lib/lessons/hours";
import { useAccess } from "@/components/auth/AccessProvider";
import { Icon } from "@/components/ui/Icon";
import { Input } from "@/components/ui/Input";

function parseTargetPercent(value: string): number | null {
  const trimmed = value.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return null;
  const percent = Number(trimmed);
  return percent >= 1 && percent <= 100 ? percent : null;
}

interface LessonOption {
  id: string;
  subject: string;
  day_of_week?: number;
  lesson_number?: number;
  period_count?: number;
}

interface AssignmentRow {
  lesson_id: string;
  end_date: string | null;
}

export function FillAttendanceTarget({
  studentId,
  lessons,
  assignments,
}: {
  studentId: string;
  lessons: LessonOption[];
  assignments: AssignmentRow[];
}) {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [lessonId, setLessonId] = useState("");
  const [percentInput, setPercentInput] = useState("");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const assignedLessonIds = useMemo(
    () => new Set(assignments.filter((a) => a.end_date == null).map((a) => a.lesson_id)),
    [assignments]
  );

  const options = useMemo(
    () =>
      lessons
        .filter((l) => assignedLessonIds.has(l.id))
        .map((l) => ({
          value: l.id,
          label: formatLessonOptionLabel(l),
        })),
    [lessons, assignedLessonIds]
  );

  function run() {
    if (pending) return;
    if (!lessonId) {
      setError("יש לבחור שיעור");
      return;
    }
    const targetPercent = parseTargetPercent(percentInput);
    if (targetPercent === null) {
      setError("יש להזין מספר שלם בין 1 ל־100");
      return;
    }
    const label = options.find((o) => o.value === lessonId)?.label ?? "השיעור";
    const ok = window.confirm(
      `לסדר נוכחות ב«${label}» ל־${targetPercent}%?\n` +
        `מופעים לא מסומנים (ואם צריך גם היעדרויות) עד היום יסומנו כנוכחת.`
    );
    if (!ok) return;

    setError(null);
    setMessage(null);
    startTransition(async () => {
      const res = await fillAttendanceToTargetAction(studentId, lessonId, targetPercent);
      if (res && "error" in res && res.error) {
        setError(res.error);
        return;
      }
      const r = res && "result" in res ? res.result : null;
      if (r) {
        setMessage(
          r.marked === 0
            ? `כבר ב־${r.presencePercent}% (יעד ${r.targetPercent}%). לא נדרש שינוי.`
            : `סומנו ${r.marked} מופעים כנוכחת` +
                (r.convertedAbsent ? ` (מתוכן ${r.convertedAbsent} שהיו היעדרות)` : "") +
                `. כעת כ־${r.presencePercent}% מתוך ${r.total}.`
        );
      }
      router.refresh();
    });
  }

  if (!canWrite) return null;

  if (options.length === 0) {
    return (
      <p className="font-body-sm text-body-sm text-on-surface-variant">
        אין שיעורים משויכים — אי אפשר לסדר נוכחות אוטומטית.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="font-caption text-caption text-on-surface-variant">
        בוחרים שיעור ומזינים אחוז נוכחות עד 100% (מופעים עד היום בלבד).
      </p>
      <Combobox
        label="שיעור"
        value={lessonId}
        onChange={setLessonId}
        options={options}
        emptyLabel="בחרי שיעור"
      />
      <form
        className="flex flex-wrap items-center gap-2"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <Button type="submit" disabled={pending || !lessonId}>
          <Icon name="tune" className="text-[18px]" />
          {pending ? "מסדר…" : "סדר ל־"}
        </Button>
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          max={100}
          step={1}
          placeholder="1–100"
          aria-label="אחוז נוכחות בין 1 ל־100"
          className="w-24 text-center"
          dir="ltr"
          value={percentInput}
          disabled={pending}
          onChange={(e) => {
            setPercentInput(e.target.value);
            setError(null);
          }}
        />
        <span className="font-label-md text-label-md text-on-surface">%</span>
      </form>
      {message && (
        <p className="rounded-lg bg-secondary-container/50 px-3 py-2 font-body-sm text-body-sm text-on-secondary-container">
          {message}
        </p>
      )}
      {error && (
        <p className="rounded-lg bg-error-container/60 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
          {error}
        </p>
      )}
    </div>
  );
}
