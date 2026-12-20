"use client";

import { useMemo, useState } from "react";

export type ReportDetailDate = {
  key: string;
  label: string;
};

export type ReportDetailLesson = {
  lessonId: string;
  subject: string;
  teacherName: string;
  dates: ReportDetailDate[];
  poolSummary?: string;
};

export type ReportDetailStudent = {
  studentId: string;
  studentName: string;
  lessons: ReportDetailLesson[];
};

function cssAttrValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function ReportDetailPrint({ students }: { students: ReportDetailStudent[] }) {
  const [open, setOpen] = useState(false);
  const [hiddenDateKeys, setHiddenDateKeys] = useState<string[]>([]);
  const hidden = useMemo(() => new Set(hiddenDateKeys), [hiddenDateKeys]);
  const css = hiddenDateKeys
    .map((key) => `[data-print-detail-date="${cssAttrValue(key)}"]{display:none!important}`)
    .join("");

  if (students.length === 0) {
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
            {students.map((student) => (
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
        <h2 className="mb-2 font-title-lg text-title-lg text-primary">דוח מפורט · חיסורים ואיחורים</h2>
        {students.map((student) => (
          <section key={student.studentId} className="mb-3 break-inside-avoid">
            <p className="font-label-md text-label-md text-primary">{student.studentName}</p>
            {student.lessons.map((lesson) => (
              <div
                key={`${student.studentId}-${lesson.lessonId}`}
                data-print-detail-lesson={lesson.lessonId}
                data-print-lesson={lesson.lessonId}
                className="mt-1"
              >
                <p className="text-caption font-semibold text-on-surface">
                  {lesson.subject}
                  {lesson.teacherName ? ` · ${lesson.teacherName}` : ""}
                </p>
                <ul className="ms-4 list-disc text-caption text-on-surface">
                  {lesson.dates.map((item) => (
                    <li key={item.key} data-print-detail-date={item.key}>
                      {item.label}
                    </li>
                  ))}
                </ul>
                {lesson.poolSummary ? (
                  <p className="mt-0.5 text-caption text-on-surface-variant">{lesson.poolSummary}</p>
                ) : null}
              </div>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}
