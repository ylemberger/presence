"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { PrintButton } from "@/components/ui/PrintButton";
import { Icon } from "@/components/ui/Icon";
import type { ReportPrintNote } from "@/types/database";

const STUDENT_COLS = [
  { id: "student", label: "תלמידה", defaultOn: true },
  { id: "grade", label: "שכבה", defaultOn: true },
  { id: "class", label: "כיתה", defaultOn: true },
  { id: "track", label: "מסלול", defaultOn: false },
  { id: "spec", label: "התמחות", defaultOn: false },
  { id: "total", label: "מופעים", defaultOn: true },
  { id: "present", label: "נוכחת", defaultOn: true },
  { id: "late", label: "איחור", defaultOn: true },
  { id: "absent", label: "נעדרה", defaultOn: true },
  { id: "unmarked", label: "לא סומן", defaultOn: false },
  { id: "percent", label: "אחוז היעדרות", defaultOn: true },
  { id: "status", label: "סטטוס", defaultOn: true },
] as const;

const LESSON_COLS = [
  { id: "subject", label: "שיעור", defaultOn: true },
  { id: "teacher", label: "מורה", defaultOn: true },
  { id: "day", label: "יום", defaultOn: true },
  { id: "billing", label: "סוג", defaultOn: false },
  { id: "total", label: "מופעים", defaultOn: true },
  { id: "present", label: "נוכחת", defaultOn: true },
  { id: "late", label: "איחור", defaultOn: true },
  { id: "absent", label: "נעדרה", defaultOn: true },
  { id: "unmarked", label: "לא סומן", defaultOn: false },
  { id: "percent", label: "אחוז היעדרות", defaultOn: true },
  { id: "status", label: "סטטוס", defaultOn: true },
  { id: "makeup", label: "מה נדרש", defaultOn: true },
] as const;

const NOTE_KIND_LABEL: Record<string, string> = {
  general: "כללי",
  half_a: "מחצית א",
  half_b: "מחצית ב",
  student: "לתלמידה",
  custom: "מותאם",
};

type StudentColId = (typeof STUDENT_COLS)[number]["id"];
type LessonColId = (typeof LESSON_COLS)[number]["id"];

export function ReportPrintOptions({
  printTitle,
  canPrint,
  notes,
  hasStudentRows,
  hasLessonRows,
}: {
  printTitle: string;
  canPrint: boolean;
  notes: Pick<ReportPrintNote, "id" | "label" | "body" | "kind">[];
  hasStudentRows: boolean;
  hasLessonRows: boolean;
}) {
  const [studentCols, setStudentCols] = useState<Record<StudentColId, boolean>>(() =>
    Object.fromEntries(STUDENT_COLS.map((c) => [c.id, c.defaultOn])) as Record<
      StudentColId,
      boolean
    >
  );
  const [lessonCols, setLessonCols] = useState<Record<LessonColId, boolean>>(() =>
    Object.fromEntries(LESSON_COLS.map((c) => [c.id, c.defaultOn])) as Record<
      LessonColId,
      boolean
    >
  );
  const [noteId, setNoteId] = useState("");
  const [showKpis, setShowKpis] = useState(true);
  const [showFilters, setShowFilters] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === noteId)?.body ?? "",
    [notes, noteId]
  );
  const selectedLabel = notes.find((n) => n.id === noteId)?.label ?? "";

  const css = [
    ...STUDENT_COLS.filter((c) => !studentCols[c.id]).map(
      (c) => `[data-print-scol="${c.id}"]{display:none!important}`
    ),
    ...LESSON_COLS.filter((c) => !lessonCols[c.id]).map(
      (c) => `[data-print-lcol="${c.id}"]{display:none!important}`
    ),
    !showKpis ? `[data-print-section="kpis"]{display:none!important}` : "",
    !showFilters ? `[data-print-section="filters"]{display:none!important}` : "",
    selectedNote
      ? ""
      : `[data-print-section="report-note"]{display:none!important}`,
  ].join("");

  return (
    <>
      <style media="print">{css}</style>
      <div className="print:hidden flex flex-col gap-3 rounded-xl border-2 border-secondary/40 bg-secondary-container/30 p-4 shadow-tactile-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-2 font-label-md text-label-md text-primary">
            <Icon name="print" className="text-[20px]" />
            הדפסת דוח
          </p>
          <PrintButton
            label="הדפיסי עכשיו"
            documentTitle={printTitle}
            disabled={!canPrint}
            disabledReason="יש להפיק דוח עם נתונים לפני הדפסה"
            onBeforePrint={() => {
              const el = document.querySelector("[data-report-print-note]");
              if (el) el.textContent = selectedNote;
            }}
          />
        </div>

        <div className="rounded-lg border border-primary/20 bg-surface-container-lowest p-3">
          <label className="flex flex-col gap-1.5">
            <span className="font-label-md text-label-md text-primary">
              בחרי הערה להדפסה (תופיע ליד הלוגו)
            </span>
            <select
              className="min-h-[2.75rem] w-full rounded-lg border-2 border-primary/30 bg-surface-container-lowest px-3 py-2 text-body-md font-medium text-on-surface"
              value={noteId}
              onChange={(e) => setNoteId(e.target.value)}
            >
              <option value="">ללא הערה</option>
              {notes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                  {NOTE_KIND_LABEL[n.kind] ? ` · ${NOTE_KIND_LABEL[n.kind]}` : ""}
                </option>
              ))}
            </select>
          </label>
          {noteId && selectedNote ? (
            <p className="mt-2 whitespace-pre-wrap rounded-md bg-surface-container-low px-3 py-2 text-caption text-on-surface-variant">
              <span className="font-semibold text-primary">{selectedLabel}: </span>
              {selectedNote}
            </p>
          ) : null}
          {notes.length === 0 ? (
            <p className="mt-2 text-caption text-on-surface-variant">
              עדיין אין הערות.{" "}
              <Link href="/settings?tab=printNotes" className="text-primary underline">
                הוסיפי בהגדרות → הערות להדפסה
              </Link>
            </p>
          ) : null}
        </div>

        <button
          type="button"
          className="self-start font-caption text-caption text-primary underline"
          onClick={() => setDetailsOpen((v) => !v)}
        >
          {detailsOpen ? "הסתירי בחירת עמודות" : "בחרי אילו עמודות להדפיס"}
        </button>

        {detailsOpen ? (
          <div className="flex flex-col gap-3 border-t border-outline-variant/25 pt-3">
            <div className="flex flex-wrap gap-3">
              <label className="inline-flex items-center gap-1.5 text-caption">
                <input
                  type="checkbox"
                  checked={showKpis}
                  onChange={(e) => setShowKpis(e.target.checked)}
                />
                סיכום מספרי
              </label>
              <label className="inline-flex items-center gap-1.5 text-caption">
                <input
                  type="checkbox"
                  checked={showFilters}
                  onChange={(e) => setShowFilters(e.target.checked)}
                />
                מסננים בכותרת
              </label>
            </div>
            {hasStudentRows ? (
              <div>
                <p className="mb-1 text-caption font-semibold text-on-surface-variant">
                  עמודות תלמידות
                </p>
                <div className="flex flex-wrap gap-3">
                  {STUDENT_COLS.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-1.5 text-caption">
                      <input
                        type="checkbox"
                        checked={studentCols[c.id]}
                        onChange={(e) =>
                          setStudentCols((prev) => ({ ...prev, [c.id]: e.target.checked }))
                        }
                      />
                      {c.label}
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
            {hasLessonRows ? (
              <div>
                <p className="mb-1 text-caption font-semibold text-on-surface-variant">
                  עמודות שיעורים
                </p>
                <div className="flex flex-wrap gap-3">
                  {LESSON_COLS.map((c) => (
                    <label key={c.id} className="inline-flex items-center gap-1.5 text-caption">
                      <input
                        type="checkbox"
                        checked={lessonCols[c.id]}
                        onChange={(e) =>
                          setLessonCols((prev) => ({ ...prev, [c.id]: e.target.checked }))
                        }
                      />
                      {c.label}
                    </label>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}
