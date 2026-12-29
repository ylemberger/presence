"use client";

import { useMemo, useState } from "react";
import { PrintBlockedLessons, type PrintBlockedLesson } from "@/components/print/PrintBlockedLessons";
import { useReportCardPrint } from "./ReportCardPrintScope";
import { expandHiddenPrintLessons } from "@/lib/print/card-details";

export type ReportDetailDate = {
  key: string;
  label: string;
  dateLabel: string;
  statusLabel: string;
  isoDate: string;
};

export type ReportDetailLesson = {
  lessonId: string;
  subject: string;
  teacherName: string;
  dates: ReportDetailDate[];
  poolSummary?: string;
  poolId?: string;
  poolMemberIds?: string[];
};

export type ReportDetailStudent = {
  studentId: string;
  studentName: string;
  lessons: ReportDetailLesson[];
  blockedLessons?: PrintBlockedLesson[];
};

function cssAttrValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function ReportBlockedLessons({
  lessons,
  detailed = false,
}: {
  lessons: PrintBlockedLesson[];
  detailed?: boolean;
}) {
  const cardPrint = useReportCardPrint();
  if (cardPrint?.sections.makeup === false) return null;
  const hiddenLessons = new Set([
    ...expandHiddenPrintLessons(cardPrint?.hiddenLessonIds ?? [], cardPrint?.printPools ?? []),
    ...(detailed ? cardPrint?.hiddenDetailLessonIds ?? [] : []),
  ]);
  return (
    <PrintBlockedLessons
      lessons={lessons.filter(
        (lesson) =>
          !hiddenLessons.has(lesson.id) &&
          !(lesson.poolMembers ?? []).some((member) => hiddenLessons.has(member.lessonId))
      )}
    />
  );
}

export function ReportDetailPrint({ students }: { students: ReportDetailStudent[] }) {
  const [open, setOpen] = useState(false);
  const [hiddenDateKeys, setHiddenDateKeys] = useState<string[]>([]);
  const hidden = useMemo(() => new Set(hiddenDateKeys), [hiddenDateKeys]);
  const cardPrint = useReportCardPrint();
  const focusStudentId = cardPrint?.printStudentId ?? null;
  const hiddenLessons = new Set([
    ...expandHiddenPrintLessons(cardPrint?.hiddenLessonIds ?? [], cardPrint?.printPools ?? []),
    ...(cardPrint?.hiddenDetailLessonIds ?? []),
  ]);
  const visibleStudents = focusStudentId
    ? students.filter((student) => student.studentId === focusStudentId)
    : students;
  const css = [
    ...hiddenDateKeys.map(
      (key) => `[data-print-detail-date="${cssAttrValue(key)}"]{display:none!important}`
    ),
    `@media print {
      .detail-print-student { margin: 0 0 10mm; }
      .detail-print-student + .detail-print-student { break-before: page; }
      .detail-print-name {
        margin: 0 0 3mm;
        padding: 0 0 2mm;
        border-bottom: 1.5px solid #1b4d4a;
        font-size: 16px;
        font-weight: 700;
        color: #1b4d4a;
      }
      .detail-print-table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      .detail-print-table th,
      .detail-print-table td {
        border: 1px solid #b7c0bf;
        padding: 1.6mm 1.8mm !important;
        font-size: 11px !important;
        line-height: 1.35 !important;
        text-align: right;
        vertical-align: top;
      }
      .detail-print-table th {
        background: #eef3f2 !important;
        font-weight: 700;
        color: #1b4d4a;
      }
      .detail-print-table .detail-print-lesson {
        width: 38%;
        font-weight: 600;
      }
      .detail-print-table .detail-print-teacher { width: 24%; }
      .detail-print-table .detail-print-date { width: 24%; }
      .detail-print-table .detail-print-status { width: 14%; }
      .detail-print-summary td {
        background: #f6f8f8 !important;
        font-weight: 600;
      }
    }`,
  ].join("");

  if (visibleStudents.length === 0) {
    return (
      <div data-print-detailed className="hidden print:block">
        <p className="text-body-md text-on-surface-variant">אין חיסורים או איחורים לפי הסינון.</p>
      </div>
    );
  }

  return (
    <>
      <style media="print">{css}</style>
      <div className="print:hidden">
        <button
          type="button"
          className="font-caption text-caption text-primary underline"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "הסתירי עריכת דוח מפורט" : "ערכי דוח מפורט לפני הדפסה"}
        </button>
        {open ? (
          <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-outline-variant/40 p-3">
            {visibleStudents.map((student) => (
              <div key={student.studentId} className="mb-3 last:mb-0">
                <p className="font-label-md text-label-md text-primary">{student.studentName}</p>
                {student.lessons.map((lesson) => (
                  <div key={`${student.studentId}-${lesson.lessonId}`} className="mt-1">
                    <p className="text-caption text-on-surface">
                      {lesson.subject}
                      {lesson.teacherName ? ` · ${lesson.teacherName}` : ""}
                    </p>
                    <div className="mt-1 flex flex-col gap-1">
                      {lesson.dates.map((item) => (
                        <label key={item.key} className="inline-flex items-center gap-1.5 text-caption">
                          <input
                            type="checkbox"
                            checked={!hidden.has(item.key)}
                            onChange={(e) => {
                              setHiddenDateKeys((prev) =>
                                e.target.checked
                                  ? prev.filter((key) => key !== item.key)
                                  : prev.includes(item.key)
                                    ? prev
                                    : [...prev, item.key]
                              );
                            }}
                          />
                          <span>{item.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div data-print-detailed className="hidden print:block">
        <h2 className="mb-3 font-title-lg text-title-lg text-primary">דוח מפורט · חיסורים ואיחורים</h2>
        {visibleStudents.map((student) => (
          <section
            key={student.studentId}
            data-print-detail-student={student.studentId}
            className="detail-print-student"
          >
            <p className="detail-print-name">{student.studentName}</p>
            <ReportBlockedLessons lessons={student.blockedLessons ?? []} detailed />
            <table className="detail-print-table">
              <thead>
                <tr>
                  <th className="detail-print-lesson">שיעור</th>
                  <th className="detail-print-teacher">מורה</th>
                  <th className="detail-print-date">תאריך</th>
                  <th className="detail-print-status">סטטוס</th>
                </tr>
              </thead>
              <tbody>
                {student.lessons
                  .flatMap((lesson) =>
                    lesson.dates.map((item) => ({
                      lesson,
                      item,
                    }))
                  )
                  .sort(
                    (a, b) =>
                      a.lesson.subject.localeCompare(b.lesson.subject, "he") ||
                      a.item.isoDate.localeCompare(b.item.isoDate)
                  )
                  .map(({ lesson, item }) => (
                    <tr
                      key={item.key}
                      data-print-detail-date={item.key}
                      data-print-detail-lesson={lesson.lessonId}
                      data-print-lesson={lesson.lessonId}
                    >
                      <td className="detail-print-lesson">{lesson.subject}</td>
                      <td className="detail-print-teacher">{lesson.teacherName || "—"}</td>
                      <td className="detail-print-date">{item.dateLabel}</td>
                      <td className="detail-print-status">{item.statusLabel}</td>
                    </tr>
                  ))}
                {student.lessons
                  .filter(
                    (lesson) =>
                      lesson.poolSummary &&
                      !hiddenLessons.has(lesson.poolId ?? lesson.lessonId) &&
                      !(lesson.poolMemberIds ?? [lesson.lessonId]).some((id) => hiddenLessons.has(id))
                  )
                  .map((lesson) => (
                    <tr
                      key={`${student.studentId}-${lesson.lessonId}-pool`}
                      className="detail-print-summary"
                      data-print-detail-lesson={lesson.lessonId}
                      data-print-lesson={lesson.lessonId}
                    >
                      <td colSpan={4}>{lesson.poolSummary}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </>
  );
}
