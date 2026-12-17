"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ActionSubmitButton } from "@/components/ui/ActionSubmitButton";
import { Combobox } from "@/components/ui/Combobox";
import { Modal } from "@/components/ui/Modal";
import { Icon } from "@/components/ui/Icon";
import { useAccess } from "@/components/auth/AccessProvider";
import { usePendingRouter } from "@/lib/ui/nav-pending";
import { formatLessonOptionLabel } from "@/lib/lessons/hours";
import { reassignOccurrenceLessonAction } from "../actions";

type LessonOption = {
  id: string;
  subject: string;
  teacherId?: string;
  teacherName?: string;
  groupLabel?: string;
  day_of_week?: number;
  lesson_number?: number;
  period_count?: number;
};

export function ReassignOccurrenceLesson({
  occurrenceIds,
  currentLessonId,
  occurrenceDate,
  lessons,
  currentTeacherId,
}: {
  occurrenceIds: string[];
  currentLessonId: string;
  occurrenceDate: string;
  lessons: LessonOption[];
  /** Prefer other lessons of the same teacher at the top of the list. */
  currentTeacherId?: string;
}) {
  const { canWrite } = useAccess();
  const { push, router } = usePendingRouter();
  const [open, setOpen] = useState(false);
  const [targetLessonId, setTargetLessonId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  const options = useMemo(() => {
    const rows = lessons
      .filter((lesson) => lesson.id !== currentLessonId)
      .map((lesson) => {
        const sameTeacher = Boolean(
          currentTeacherId && lesson.teacherId && lesson.teacherId === currentTeacherId
        );
        const label = [lesson.subject, lesson.teacherName, lesson.groupLabel]
          .filter(Boolean)
          .join(" · ");
        return {
          value: lesson.id,
          sameTeacher,
          label,
          description: [
            sameTeacher ? "אותה מורה" : null,
            formatLessonOptionLabel({
              subject: lesson.subject,
              day_of_week: lesson.day_of_week,
              lesson_number: lesson.lesson_number,
              period_count: lesson.period_count,
            }),
          ]
            .filter(Boolean)
            .join(" · "),
          keywords: [lesson.subject, lesson.teacherName, lesson.groupLabel, "אותה מורה"]
            .filter(Boolean)
            .join(" "),
        };
      });
    rows.sort((a, b) => {
      if (a.sameTeacher !== b.sameTeacher) return a.sameTeacher ? -1 : 1;
      return a.label.localeCompare(b.label, "he");
    });
    return rows.map(({ sameTeacher: _s, ...opt }) => opt);
  }, [lessons, currentLessonId, currentTeacherId]);

  const selectedOption = options.find((opt) => opt.value === targetLessonId);

  if (!canWrite || occurrenceIds.length === 0) return null;

  function close() {
    if (saving) return;
    setOpen(false);
    setError(null);
    setSaved(false);
    setTargetLessonId("");
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setError(null);
    setSaved(false);
    if (!targetLessonId) {
      setError("יש לבחור שיעור יעד מהרשימה (לחצי על שורה ברשימה)");
      return;
    }
    setSaving(true);
    try {
      const result = await reassignOccurrenceLessonAction({
        occurrenceIds,
        targetLessonId,
      });
      if (result && "error" in result && result.error) {
        setError(result.error);
        return;
      }
      setSaved(true);
      const occ =
        result && "occurrenceId" in result && result.occurrenceId
          ? String(result.occurrenceId)
          : occurrenceIds[0];
      const nextLesson =
        result && "lessonId" in result && result.lessonId
          ? String(result.lessonId)
          : targetLessonId;
      const params = new URLSearchParams();
      if (occurrenceDate) params.set("date", occurrenceDate);
      if (occ) params.set("occurrenceId", occ);
      if (nextLesson) params.set("lessonId", nextLesson);
      const href = `/attendance?${params.toString()}`;
      setOpen(false);
      setSaved(false);
      setTargetLessonId("");
      if (result && "notice" in result && result.notice) {
        window.setTimeout(() => window.alert(String(result.notice)), 0);
      }
      // Full navigation so the moved meeting is always loaded on the target lesson.
      window.location.assign(href);
      void push;
      void router;
    } catch {
      setError("העברת המופע נכשלה. לא נשמר.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        title="מעבירה רק את המופע הפתוח לשיעור אחר (למשל כשהמורה לימדה מקצוע אחר באותו יום)"
        onClick={() => setOpen(true)}
      >
        <Icon name="edit" className="text-[16px]" />
        עריכת שיעור
      </Button>
      <Modal
        open={open}
        title="העברת מופע לשיעור אחר"
        description="רק המופע הפתוח עובר לשיעור היעד. שאר המפגשים של השיעור המקורי נשארים. הסימונים נשארים ונספרים לשיעור היעד. אם ליעד יש מפגש ריק באותה שעה — מחליפים אותו."
        onClose={close}
        dismissible={!saving}
        className="max-w-lg"
      >
        <form onSubmit={handleSubmit} className="space-y-3">
          <Combobox
            label="שיעור יעד (המקצוע שהמורה באמת לימדה)"
            name="target_lesson_id"
            value={targetLessonId}
            onChange={setTargetLessonId}
            options={options}
            placeholder="חיפוש לפי מקצוע, מורה או קבוצה"
            emptyLabel="אין שיעור אחר בשנה הזו"
            required
          />
          {/* Native fallback — always works if the search list click is flaky in the modal */}
          <label className="block space-y-1">
            <span className="font-label-md text-label-md text-on-surface">או בחרי מרשימה</span>
            <select
              className="w-full rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 font-body-md text-body-md text-on-surface"
              value={targetLessonId}
              onChange={(e) => setTargetLessonId(e.target.value)}
              required
            >
              <option value="">— בחרי שיעור יעד —</option>
              {options.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                  {opt.description ? ` · ${opt.description}` : ""}
                </option>
              ))}
            </select>
          </label>
          {selectedOption ? (
            <p className="rounded-md bg-secondary-container/40 px-3 py-2 font-caption text-caption text-on-surface">
              נבחר: <strong>{selectedOption.label}</strong>
              {selectedOption.description ? ` · ${selectedOption.description}` : ""}
            </p>
          ) : (
            <p className="font-caption text-caption text-on-surface-variant">
              לחצי על שיעור ברשימה או בחרי בתיבת הבחירה למטה, ואז «העבירי מופע זה».
            </p>
          )}
          {error && (
            <p className="font-caption text-caption text-error" role="alert">
              {error}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button type="button" size="sm" variant="ghost" onClick={close} disabled={saving}>
              ביטול
            </Button>
            <ActionSubmitButton
              size="sm"
              loading={saving}
              saved={saved}
              idleLabel="העבירי מופע זה"
              loadingLabel="מעבירה…"
              savedLabel="נשמר"
              disabled={!targetLessonId}
            />
          </div>
        </form>
      </Modal>
    </>
  );
}
