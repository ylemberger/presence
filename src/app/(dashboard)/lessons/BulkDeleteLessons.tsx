"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { DAY_OF_WEEK_LABELS } from "@/lib/constants";
import { formatHebrewDate } from "@/lib/dates/hebrew";
import { useAccess } from "@/components/auth/AccessProvider";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/Modal";
import { cancelLessonMeetingsOnDateAction, deleteLessonsAction } from "../actions";
import type { LessonTemplateCard } from "./LessonsCalendar";

const NO_CLASS = "__none__";

interface BulkDeleteLessonsProps {
  lessons: LessonTemplateCard[];
  selectedDate?: string;
}

export function BulkDeleteLessons({ lessons, selectedDate }: BulkDeleteLessonsProps) {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState("");
  const [className, setClassName] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState<"delete" | "cancel" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const ids = new Set(lessons.map((lesson) => lesson.id));
    setSelected((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (ids.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [lessons]);

  const classOptions = useMemo(() => {
    const names = new Set<string>();
    let hasNone = false;
    for (const lesson of lessons) {
      const list = lesson.classNames ?? [];
      if (list.length === 0) hasNone = true;
      for (const name of list) names.add(name);
    }
    return {
      names: [...names].sort((a, b) => a.localeCompare(b, "he")),
      hasNone,
    };
  }, [lessons]);

  const visible = useMemo(() => {
    const dayNumber = day === "" ? null : Number(day);
    const needle = query.trim();
    return lessons.filter((lesson) => {
      if (dayNumber != null && !(lesson.weekdays ?? [lesson.day_of_week]).includes(dayNumber)) {
        return false;
      }
      const classes = lesson.classNames ?? [];
      if (className === NO_CLASS && classes.length > 0) return false;
      if (className && className !== NO_CLASS && !classes.includes(className)) return false;
      if (!needle) return true;
      const hay = [
        lesson.subject,
        lesson.subjectParentName,
        lesson.teacherName,
        lesson.audienceLabel,
        lesson.scheduleLabel,
      ]
        .filter(Boolean)
        .join(" ");
      return hay.includes(needle);
    });
  }, [lessons, day, className, query]);

  if (!canWrite) return null;

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectVisible() {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const lesson of visible) next.add(lesson.id);
      return next;
    });
  }

  function close() {
    if (busy) return;
    setOpen(false);
    setError(null);
  }

  const chosen = lessons.filter((lesson) => selected.has(lesson.id));
  const withAttendance = chosen.filter((lesson) => lesson.attendanceLocked).length;

  async function removeTemplates() {
    if (chosen.length === 0 || busy) return;
    const attendanceLine =
      withAttendance > 0
        ? `\nל-${withAttendance} מהן כבר יש נוכחות, והיא תימחק יחד עם השיעור.`
        : "";
    const ok = window.confirm(
      `יימחקו ${chosen.length} שיעורים לכל השנה: התבנית, המופעים והנוכחות. התלמידות נשארות.${attendanceLine}\nלהמשיך?`
    );
    if (!ok) return;
    setBusy("delete");
    setError(null);
    setNote(null);
    try {
      const result = await deleteLessonsAction(chosen.map((lesson) => lesson.id));
      if ("error" in result && result.error) {
        setError(result.error);
        router.refresh();
        return;
      }
      setSelected(new Set());
      setOpen(false);
      router.refresh();
    } catch {
      setError("מחיקת השיעורים נכשלה");
    } finally {
      setBusy(null);
    }
  }

  async function cancelThisDate() {
    if (!selectedDate || chosen.length === 0 || busy) return;
    const ok = window.confirm(
      `יבוטלו המפגשים של ${chosen.length} שיעורים ביום ${formatHebrewDate(selectedDate)} בלבד. השיעור נשאר בשאר הימים. נוכחות שכבר סומנה ביום הזה נשארת, אבל המפגש לא ייספר.\nלהמשיך?`
    );
    if (!ok) return;
    setBusy("cancel");
    setError(null);
    setNote(null);
    try {
      const result = await cancelLessonMeetingsOnDateAction(
        chosen.map((lesson) => lesson.id),
        selectedDate
      );
      if ("error" in result && result.error) {
        setError(result.error);
        router.refresh();
        return;
      }
      const parts = [`בוטלו ${result.cancelled ?? 0} מפגשים`];
      if ((result.alreadyCancelled ?? 0) > 0) {
        parts.push(`${result.alreadyCancelled} כבר היו מבוטלים`);
      }
      if ((result.lessonsWithoutMeeting ?? 0) > 0) {
        parts.push(`${result.lessonsWithoutMeeting} שיעורים בלי מפגש ביום הזה`);
      }
      setNote(parts.join(". ") + ".");
      setSelected(new Set());
      router.refresh();
    } catch {
      setError("ביטול המפגשים נכשל");
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setNote(null);
          setOpen(true);
        }}
        className="inline-flex items-center gap-1 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-1.5 font-semibold text-caption text-primary hover:bg-surface-container-low"
      >
        <Icon name="delete_sweep" className="text-[16px]" />
        מחקי כמה שיעורים
      </button>
      <Modal
        open={open}
        onClose={close}
        dismissible={!busy}
        title="בחירת שיעורים למחיקה"
        description="סמני רק מה שצריך, למשל קודש ביום אחד או בכיתה אחת. מחיקה מורידה את השיעור לכל השנה. ביטול היום חל רק על התאריך שנבחר בלוח."
        className="max-w-3xl"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2">
            <p className="font-caption text-caption text-on-surface-variant">
              נבחרו {chosen.length}
              {withAttendance > 0 ? ` · ${withAttendance} עם נוכחות` : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={close} disabled={Boolean(busy)}>
                סגירה
              </Button>
              {selectedDate ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={cancelThisDate}
                  disabled={Boolean(busy) || chosen.length === 0}
                >
                  {busy === "cancel"
                    ? "מבטלת…"
                    : `בטלי רק ב-${formatHebrewDate(selectedDate)}`}
                </Button>
              ) : null}
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={removeTemplates}
                disabled={Boolean(busy) || chosen.length === 0}
              >
                {busy === "delete" ? "מוחקת…" : "מחקי את המסומנות לגמרי"}
              </Button>
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-3 p-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="flex flex-col gap-1 font-caption text-caption text-on-surface-variant">
              יום בשבוע
              <select
                value={day}
                onChange={(event) => setDay(event.target.value)}
                className="rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 font-body-md text-body-md text-on-surface"
              >
                <option value="">כל הימים</option>
                {DAY_OF_WEEK_LABELS.map((label, index) => (
                  <option key={label} value={String(index)}>
                    יום {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 font-caption text-caption text-on-surface-variant">
              כיתה
              <select
                value={className}
                onChange={(event) => setClassName(event.target.value)}
                className="rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 font-body-md text-body-md text-on-surface"
              >
                <option value="">כל הכיתות</option>
                {classOptions.hasNone ? <option value={NO_CLASS}>בלי כיתה</option> : null}
                {classOptions.names.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 font-caption text-caption text-on-surface-variant">
              חיפוש (למשל קודש)
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-2 font-body-md text-body-md text-on-surface"
              />
            </label>
          </div>
          <p className="font-caption text-caption text-on-surface-variant">
            יום א׳ הוא היום הראשון בשבוע. הרשימה לפי הסינון שכבר בחרת למעלה, ואז לפי היום והכיתה כאן.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={selectVisible}
              className="rounded-lg border border-outline-variant px-3 py-1.5 font-semibold text-caption text-primary hover:bg-surface-container-low"
            >
              סמני את מה שמוצג ({visible.length})
            </button>
            <button
              type="button"
              onClick={() => setSelected(new Set())}
              className="rounded-lg border border-outline-variant px-3 py-1.5 font-semibold text-caption text-primary hover:bg-surface-container-low"
            >
              בטלי את הסימון
            </button>
          </div>
          {error ? (
            <p className="rounded-lg border border-error/40 bg-error/10 px-3 py-2 font-body-md text-body-md text-error">
              {error}
            </p>
          ) : null}
          {note ? (
            <p className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 font-body-md text-body-md text-on-surface">
              {note}
            </p>
          ) : null}
          {visible.length === 0 ? (
            <p className="font-body-md text-body-md text-on-surface-variant">אין שיעורים לפי הסינון הזה.</p>
          ) : (
            <ul className="flex max-h-[45vh] flex-col gap-1 overflow-y-auto">
              {visible.map((lesson) => {
                const checked = selected.has(lesson.id);
                return (
                  <li key={lesson.id}>
                    <label
                      className={
                        checked
                          ? "flex cursor-pointer items-start gap-2 rounded-lg border border-secondary bg-secondary-container/30 px-3 py-2"
                          : "flex cursor-pointer items-start gap-2 rounded-lg border border-outline-variant/30 bg-surface-container-low px-3 py-2"
                      }
                    >
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={checked}
                        onChange={() => toggle(lesson.id)}
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold text-on-surface">
                          {lesson.subjectParentName ? `${lesson.subjectParentName} · ` : ""}
                          {lesson.subject}
                        </span>
                        <span className="mt-0.5 block font-caption text-caption text-on-surface-variant">
                          {[
                            lesson.scheduleLabel,
                            lesson.teacherName,
                            lesson.audienceLabel,
                            lesson.attendanceLocked ? "יש נוכחות" : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Modal>
    </>
  );
}
