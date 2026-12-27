"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BILLING_TYPE_LABELS, DAY_OF_WEEK_LABELS } from "@/lib/constants";
import { formatHebrewDate } from "@/lib/dates/hebrew";
import { formatLessonHours } from "@/lib/lessons/hours";
import { useAccess } from "@/components/auth/AccessProvider";
import { deleteLessonAction, narrowLessonToClassAction } from "../actions";
import type { Lesson } from "@/types/database";
import { Icon } from "@/components/ui/Icon";
import { AssignStudentToLesson } from "./AssignStudentToLesson";
import { ResetLessonAttendanceButton } from "./ResetLessonAttendanceButton";
import { AddOccurrenceDate } from "../attendance/AddOccurrenceDate";
import { DeleteButton } from "@/components/ui/DeleteButton";
import { BulkDeleteLessons } from "./BulkDeleteLessons";
import Link from "@/components/ui/Link";

export type LessonTemplateCard = Lesson & {
  teacherName: string;
  gradeName: string;
  audienceLabel: string;
  scheduleLabel?: string;
  rangeName: string;
  studentCount: number;
  subjectParentName?: string;
  attendanceLocked?: boolean;
  markedMeetings?: { id: string; date: string }[];
  classNames?: string[];
  weekdays?: number[];
  /** Saved for every girl in the grades, with no class. */
  wholeGrade?: boolean;
  narrowClasses?: { id: string; name: string }[];
};

interface LessonsCalendarProps {
  lessons: LessonTemplateCard[];
  monthQuery: string;
  students?: { id: string; full_name: string }[];
  editingId?: string;
  /** Print one lesson roster (secretary / read-only friendly). */
  onPrintRoster?: (lessonId: string) => void;
  canPrintRoster?: (lessonId: string) => boolean;
  /** Calendar day currently open above the list. Used to cancel that day only. */
  selectedDate?: string;
}

function NarrowLessonClass({
  lessonId,
  studentCount,
  classes,
}: {
  lessonId: string;
  studentCount: number;
  classes: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [classId, setClassId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    if (!classId || busy) return;
    const chosen = classes.find((row) => row.id === classId);
    const ok = window.confirm(
      `השיעור כולל עכשיו ${studentCount} תלמידות מכל השכבות. אחרי השמירה יישארו רק בנות כיתה ${chosen?.name ?? ""}. סימוני נוכחות נשארים. להמשיך?`
    );
    if (!ok) return;
    setBusy(true);
    setError(null);
    const result = await narrowLessonToClassAction(lessonId, classId);
    setBusy(false);
    if (result && "error" in result && result.error) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  if (classes.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <select
        value={classId}
        onChange={(event) => setClassId(event.target.value)}
        className="min-w-0 flex-1 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-1.5 font-body-md text-body-md text-on-surface"
      >
        <option value="">בחרי כיתה</option>
        {classes.map((row) => (
          <option key={row.id} value={row.id}>
            {row.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={!classId || busy}
        onClick={() => void save()}
        className="rounded-lg border border-primary bg-primary px-3 py-1.5 font-semibold text-caption text-on-primary disabled:opacity-50"
      >
        {busy ? "שומרת…" : "השאירי רק את הכיתה"}
      </button>
      {error ? <p className="w-full font-caption text-caption text-error">{error}</p> : null}
    </div>
  );
}

export function LessonsCalendar({
  lessons,
  monthQuery,
  students = [],
  editingId,
  onPrintRoster,
  canPrintRoster,
  selectedDate,
}: LessonsCalendarProps) {
  const { canWrite } = useAccess();
  const router = useRouter();

  return (
    <section className="rounded-xl border border-outline-variant/30 bg-surface-container-lowest p-stack_md shadow-tactile-md print:hidden">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-title-lg text-title-lg text-primary">
          <Icon name="view_agenda" className="text-secondary" />
          תבניות שיעור
        </h3>
        <div className="flex flex-wrap items-center gap-2">
          <BulkDeleteLessons lessons={lessons} selectedDate={selectedDate} />
          <span className="rounded-full bg-surface-container-high px-3 py-1 font-label-md text-label-md text-on-surface-variant">
            {lessons.length} לפי הסינון
          </span>
        </div>
      </div>
      {lessons.length === 0 ? (
        <p className="font-body-md text-body-md text-on-surface-variant">
          אין שיעורים לפי הסינון. לחצי על יצירת שיעור כדי להוסיף.
        </p>
      ) : (
        <ul className="flex flex-col gap-2 font-body-md text-body-md">
          {lessons.map((l) => {
            const schedule =
              l.scheduleLabel ||
              [
                DAY_OF_WEEK_LABELS[l.day_of_week]
                  ? `יום ${DAY_OF_WEEK_LABELS[l.day_of_week]}`
                  : "",
                formatLessonHours(l.lesson_number, l.period_count ?? 1),
              ]
                .filter(Boolean)
                .join(" · ");
            const billing =
              BILLING_TYPE_LABELS[l.billing_type as keyof typeof BILLING_TYPE_LABELS] ??
              l.billing_type;
            return (
              <li
                key={l.id}
                className={
                  editingId === l.id
                    ? "rounded-lg border border-secondary bg-secondary-container/30 px-3 py-3"
                    : "rounded-lg border border-outline-variant/30 bg-surface-container-low px-3 py-3 transition-colors hover:border-secondary/40"
                }
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    {l.subjectParentName ? (
                      <div className="font-caption text-caption text-on-surface-variant">
                        מקצוע: {l.subjectParentName}
                      </div>
                    ) : null}
                    <div className="font-semibold text-on-surface">{l.subject}</div>
                    <p className="mt-0.5 font-caption text-caption text-on-surface-variant">
                      {[schedule, billing, l.for_psychology ? "פסיכולוגיה" : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    <p className="mt-0.5 font-caption text-caption text-on-surface-variant">
                      {[l.teacherName, l.audienceLabel, l.rangeName].filter(Boolean).join(" · ")}
                    </p>
                    <p className="mt-0.5 font-caption text-caption text-on-surface-variant">
                      {l.studentCount === 0
                        ? "אין תלמידות משויכות"
                        : l.wholeGrade
                          ? `${l.studentCount} תלמידות — כל השכבות, בלי כיתה`
                          : `${l.studentCount} תלמידות משויכות`}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-stretch gap-1">
                    {onPrintRoster ? (
                      <button
                        type="button"
                        disabled={canPrintRoster ? !canPrintRoster(l.id) : l.studentCount === 0}
                        title={
                          (canPrintRoster ? !canPrintRoster(l.id) : l.studentCount === 0)
                            ? "אין תלמידות משויכות"
                            : undefined
                        }
                        onClick={() => onPrintRoster(l.id)}
                        className="inline-flex items-center justify-center gap-1 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-1.5 font-semibold text-caption text-primary hover:bg-surface-container-low disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Icon name="print" className="text-[16px]" />
                        הדפסת רשימה
                      </button>
                    ) : null}
                    {canWrite ? (
                      <>
                        <Link
                          href={`/lessons?${new URLSearchParams({
                            ...(monthQuery
                              ? Object.fromEntries(new URLSearchParams(monthQuery))
                              : {}),
                            edit: l.id,
                          }).toString()}`}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-outline-variant bg-surface-container-lowest px-3 py-1.5 font-semibold text-caption text-primary hover:bg-surface-container-low"
                        >
                          <Icon name="edit" className="text-[16px]" />
                          עריכה
                        </Link>
                        <DeleteButton
                          label="מחק שיעור"
                          confirmMessage="יימחקו השיעור, שיבוצי התלמידות לשיעור, המופעים והנוכחות שלהם. התלמידות עצמן לא יימחקו. להמשיך?"
                          onDelete={async () => {
                            const result = await deleteLessonAction(l.id);
                            if (!result?.error && editingId === l.id) {
                              const params = new URLSearchParams(monthQuery);
                              params.delete("edit");
                              const q = params.toString();
                              router.push(q ? `/lessons?${q}` : "/lessons", { scroll: false });
                            }
                            return result;
                          }}
                        />
                      </>
                    ) : null}
                  </div>
                </div>
                {canWrite && l.wholeGrade ? (
                  <div className="mt-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
                    <p className="font-caption text-caption text-on-surface">
                      השיעור נפתח לכל הבנות בשכבות שנבחרו, בלי כיתה. בחרי כיתה — הרשימה תצטמצם אליה. הסימונים נשארים.
                    </p>
                    <NarrowLessonClass
                      lessonId={l.id}
                      studentCount={l.studentCount}
                      classes={l.narrowClasses ?? []}
                    />
                  </div>
                ) : null}
                {canWrite && l.attendanceLocked && !l.wholeGrade ? (
                  <div className="mt-2 rounded-lg border border-outline-variant/40 bg-surface-container-lowest px-3 py-2">
                    <p className="font-caption text-caption text-on-surface">
                      יש נוכחות בחלק מהמפגשים. אפשר לערוך שם, מורה, קהל יעד, כלל, טווח ויום, ולהוסיף יום או שעות. שינוי יום מעביר את המפגשים עם הסימונים. שעת ההתחלה נשארת. העריכה לא מוחקת סימונים.
                    </p>
                    <div className="mt-2">
                      <ResetLessonAttendanceButton lessonId={l.id} />
                    </div>
                    {(l.markedMeetings ?? []).length > 0 ? (
                      <ul className="mt-2 flex max-h-36 flex-col gap-1 overflow-auto">
                        {(l.markedMeetings ?? []).map((meeting) => (
                          <li key={meeting.id}>
                            <Link
                              href={`/attendance?date=${encodeURIComponent(meeting.date)}&occurrenceId=${encodeURIComponent(meeting.id)}`}
                              className="font-caption text-caption font-semibold text-secondary hover:underline"
                            >
                              {formatHebrewDate(meeting.date)} — אפסי את המפגש
                            </Link>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
                {students.length > 0 && (
                  <div className="mt-2">
                    <AssignStudentToLesson lessonId={l.id} students={students} />
                  </div>
                )}
                <div className="mt-2">
                  <AddOccurrenceDate lessonId={l.id} defaultPeriodCount={l.period_count ?? 1} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
