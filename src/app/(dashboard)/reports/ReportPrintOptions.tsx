"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { printStudentCardInPlace } from "./ReportStudentPrintButtons";
import Link from "@/components/ui/Link";
import { PrintButton } from "@/components/ui/PrintButton";
import { AutoPrint } from "@/components/print/AutoPrint";
import { Icon } from "@/components/ui/Icon";
import type { ReportPrintNote } from "@/types/database";
import {
  CARD_DETAIL_FIELDS,
  CARD_DETAIL_SECTIONS,
  useReportCardPrint,
} from "./ReportCardPrintScope";
import { expandHiddenPrintLessons, poolsWithHiddenMembers } from "@/lib/print/card-details";

export type PrintLessonOption = {
  id: string;
  label: string;
};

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
  { id: "status", label: "סטטוס", defaultOn: false },
] as const;

const LESSON_COLS = [
  { id: "subject", label: "שיעור", defaultOn: true },
  { id: "teacher", label: "מורה", defaultOn: true },
  { id: "day", label: "יום", defaultOn: false },
  { id: "billing", label: "סוג", defaultOn: false },
  { id: "total", label: "מופעים", defaultOn: true },
  { id: "present", label: "נוכחת", defaultOn: true },
  { id: "late", label: "איחור", defaultOn: true },
  { id: "absent", label: "נעדרה", defaultOn: true },
  { id: "unmarked", label: "לא סומן", defaultOn: false },
  { id: "percent", label: "אחוז היעדרות", defaultOn: true },
  { id: "status", label: "סטטוס", defaultOn: false },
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

function cssAttrValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function ReportPrintOptions({
  printTitle,
  canPrint,
  notes,
  hasStudentRows,
  hasLessonRows,
  lessons = [],
  selectedLessonIds = [],
  selectedHideLabel,
  detailLessons = [],
  autoPrint = false,
  initialPrintMode = "regular",
}: {
  printTitle: string;
  canPrint: boolean;
  notes: Pick<ReportPrintNote, "id" | "label" | "body" | "kind">[];
  hasStudentRows: boolean;
  hasLessonRows: boolean;
  lessons?: PrintLessonOption[];
  selectedLessonIds?: string[];
  selectedHideLabel?: string;
  detailLessons?: PrintLessonOption[];
  autoPrint?: boolean;
  initialPrintMode?: "regular" | "detail";
}) {
  const [panelOpen, setPanelOpen] = useState(false);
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
  const [localNoteId, setLocalNoteId] = useState("");
  const [showFilters, setShowFilters] = useState(true);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [localHiddenLessonIds, setLocalHiddenLessonIds] = useState<string[]>([]);
  const [lessonQuery, setLessonQuery] = useState("");
  const cardPrint = useReportCardPrint();
  const noteId = cardPrint?.noteId ?? localNoteId;
  const setNoteId = cardPrint?.setNoteId ?? setLocalNoteId;
  const hiddenLessonIds = cardPrint?.hiddenLessonIds ?? localHiddenLessonIds;
  const setHiddenLessonIds = cardPrint?.setHiddenLessonIds ?? setLocalHiddenLessonIds;
  const [localPrintMode, setLocalPrintMode] = useState<"regular" | "detail">(initialPrintMode);
  const printMode = cardPrint?.printMode ?? localPrintMode;
  const setPrintMode = cardPrint?.setPrintMode ?? setLocalPrintMode;
  const [localHiddenDetailLessonIds, setLocalHiddenDetailLessonIds] = useState<string[]>([]);
  const hiddenDetailLessonIds = cardPrint?.hiddenDetailLessonIds ?? localHiddenDetailLessonIds;
  const setHiddenDetailLessonIds =
    cardPrint?.setHiddenDetailLessonIds ?? setLocalHiddenDetailLessonIds;
  const printPools = cardPrint?.printPools ?? [];
  const panelRef = useRef<HTMLDivElement>(null);
  const [studentPrinting, setStudentPrinting] = useState(false);
  const filterStudent = cardPrint?.filterStudent ?? null;
  const filterKey = filterStudent ? `${filterStudent.id}:${filterStudent.nonce}` : "";

  useEffect(() => {
    if (!filterKey) return;
    setPanelOpen(true);
    const frame = requestAnimationFrame(() => {
      panelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [filterKey]);

  const lessonIdsKey = lessons.map((lesson) => lesson.id).join("|");
  useEffect(() => {
    const allowed = new Set(lessonIdsKey ? lessonIdsKey.split("|") : []);
    setHiddenLessonIds((prev) => {
      const next = prev.filter((id) => allowed.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [lessonIdsKey, setHiddenLessonIds]);

  const hiddenLessonSet = useMemo(() => new Set(hiddenLessonIds), [hiddenLessonIds]);
  const hideScopedStudents = selectedLessonIds.some((id) => hiddenLessonSet.has(id));
  const visiblePrintLessons = useMemo(() => {
    const q = lessonQuery.trim().toLowerCase();
    if (!q) return lessons;
    return lessons.filter((lesson) => lesson.label.toLowerCase().includes(q));
  }, [lessonQuery, lessons]);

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
    !showFilters ? `[data-print-section="filters"]{display:none!important}` : "",
    selectedNote
      ? ""
      : `[data-print-section="report-note"]{display:none!important}`,
    ...expandHiddenPrintLessons(hiddenLessonIds, printPools).map(
      (id) => `[data-print-lesson="${cssAttrValue(id)}"]{display:none!important}`
    ),
    ...poolsWithHiddenMembers(hiddenLessonIds, printPools).map(
      (id) => `[data-print-makeup-pool="${cssAttrValue(id)}"]{display:none!important}`
    ),
    hideScopedStudents ? `[data-print-scope="selected-lesson"]{display:none!important}` : "",
    printMode === "detail"
      ? `[data-print-regular]{display:none!important}[data-print-detailed]{display:block!important}`
      : `[data-print-detailed]{display:none!important}`,
    cardPrint?.printStudentId
      ? `[data-print-detail-student]{display:none!important}[data-print-detail-student="${cssAttrValue(cardPrint.printStudentId)}"]{display:block!important}[data-print-filter="student-count"]{display:none!important}`
      : "",
    ...hiddenDetailLessonIds.map(
      (id) => `[data-print-detail-lesson="${cssAttrValue(id)}"]{display:none!important}`
    ),
  ].join("");

  return (
    <>
      <style media="print">{css}</style>
      <div
        ref={panelRef}
        className="print:hidden scroll-mt-24 rounded-xl border border-outline-variant/40 bg-secondary-container/20 shadow-tactile-sm"
      >
        {cardPrint && filterStudent ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-primary/20 bg-primary/10 px-3 py-2">
            <div className="min-w-0">
              <p className="font-label-md text-label-md font-semibold text-primary">
                הדפסה עם סינון · {filterStudent.name}
              </p>
              <p className="font-caption text-caption text-on-surface-variant">
                הסירי סימון מ«אחוזי נוכחות» או משיעור שלא יודפס, ואז הדפיסי את הדוח של התלמידה.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={studentPrinting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 font-label-md text-label-md font-semibold text-white shadow-tactile-sm hover:bg-primary-container disabled:opacity-50"
                onClick={() =>
                  printStudentCardInPlace(
                    `/students/${filterStudent.id}?${cardPrint.query}`,
                    setStudentPrinting
                  )
                }
              >
                <Icon name="print" className="text-[18px]" />
                {studentPrinting ? "מדפיסה…" : "הדפיסי לתלמידה"}
              </button>
              <button
                type="button"
                className="rounded-lg border border-outline-variant/50 px-3 py-1.5 font-caption text-caption text-primary"
                onClick={() => {
                  cardPrint.closeStudentFilter();
                  setPanelOpen(false);
                }}
              >
                סגירה
              </button>
            </div>
          </div>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-primary px-4 py-2 font-label-md text-label-md font-semibold text-white shadow-tactile-sm transition-colors hover:bg-primary-container active:translate-y-px"
              aria-expanded={panelOpen}
              onClick={() => setPanelOpen((v) => !v)}
            >
              <Icon name="print" className="shrink-0 text-[18px]" />
              <span>הדפסת דוח</span>
              <Icon
                name={panelOpen ? "expand_less" : "expand_more"}
                className="shrink-0 text-[20px]"
              />
            </button>
            {selectedLabel ? (
              <span className="truncate font-caption text-caption text-on-surface-variant">
                {selectedLabel}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedLessonIds.length > 0 ? (
              <button
                type="button"
                className="rounded-lg border border-outline-variant/50 px-3 py-1.5 font-caption text-caption text-primary"
                onClick={() => {
                  setHiddenLessonIds((prev) => [
                    ...new Set([...prev, ...selectedLessonIds]),
                  ]);
                }}
              >
                הסתר בהדפסה
              </button>
            ) : null}
            <PrintButton
              label="הדפיסי"
              documentTitle={printTitle}
              disabled={!canPrint}
              disabledReason="יש להפיק דוח עם נתונים לפני הדפסה"
              className="inline-flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-1.5 font-label-md text-label-md text-on-secondary shadow-tactile-sm transition-all hover:bg-secondary-fixed-dim disabled:cursor-not-allowed disabled:opacity-50 print:hidden"
              onBeforePrint={() => {
                const el = document.querySelector("[data-report-print-note]");
                if (el) el.textContent = selectedNote;
              }}
            />
          </div>
        </div>
        {autoPrint && canPrint ? <AutoPrint enabled documentTitle={printTitle} /> : null}

        <div className="border-t border-outline-variant/30 px-3 py-2">
          <label className="flex flex-col gap-1.5">
            <span className="font-label-md text-label-md text-primary">
              בחרי הערה להדפסה (תופיע ליד הלוגו)
            </span>
            <select
              className="min-h-[2.5rem] w-full rounded-lg border border-outline-variant/50 bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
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
          {notes.length === 0 ? (
            <p className="mt-2 text-caption text-on-surface-variant">
              עדיין אין הערות.{" "}
              <Link href="/settings?tab=printNotes" className="text-primary underline">
                הוסיפי בהגדרות → הערות להדפסה
              </Link>
            </p>
          ) : null}
        </div>

        {cardPrint ? (
          <div className="border-t border-outline-variant/30 px-3 py-3">
            <p className="mb-1 font-label-md text-label-md text-primary">הסתרת פרטים</p>
            <p className="mb-2 font-caption text-caption text-on-surface-variant">
              מה שמסומן כאן חל על כל התלמידות בסינון הזה, גם כשמדפיסים אחר כך כל אחת ב«דוח רגיל» וב«הערה הדפסה». השיעורים שהוסתרו בהדפסת הדוח, וההערה שנבחרה כאן, חלים גם על ההדפסה של כל תלמידה.
            </p>
            <div className="flex flex-wrap gap-3">
              {CARD_DETAIL_SECTIONS.map((section) => (
                <label
                  key={section.id}
                  className="inline-flex items-center gap-1.5 text-caption text-on-surface"
                >
                  <input
                    type="checkbox"
                    checked={cardPrint.sections[section.id]}
                    onChange={(e) => cardPrint.setSection(section.id, e.target.checked)}
                  />
                  {section.label}
                </label>
              ))}
            </div>
            {cardPrint.sections.profile ? (
              <div className="mt-2 flex flex-wrap gap-3">
                {CARD_DETAIL_FIELDS.map((field) => (
                  <label
                    key={field.id}
                    className="inline-flex items-center gap-1.5 text-caption text-on-surface"
                  >
                    <input
                      type="checkbox"
                      checked={cardPrint.fields[field.id]}
                      onChange={(e) => cardPrint.setField(field.id, e.target.checked)}
                    />
                    {field.label}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {panelOpen ? (
          <div className="flex flex-col gap-3 border-t border-outline-variant/30 px-3 py-3">
            <div className="rounded-lg border border-primary/15 bg-surface-container-lowest p-3">
              <label className="flex flex-col gap-1.5">
                <span className="font-label-md text-label-md text-primary">
                  בחרי הערה להדפסה (תופיע ליד הלוגו)
                </span>
                <select
                  className="min-h-[2.5rem] w-full rounded-lg border border-outline-variant/50 bg-surface-container-lowest px-3 py-2 text-body-sm text-on-surface"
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

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={`rounded-lg px-3 py-1.5 font-caption text-caption ${
                  printMode === "regular"
                    ? "bg-secondary text-on-secondary"
                    : "border border-outline-variant/50 text-primary"
                }`}
                onClick={() => setPrintMode("regular")}
              >
                דוח רגיל
              </button>
              <button
                type="button"
                className={`rounded-lg px-3 py-1.5 font-caption text-caption ${
                  printMode === "detail"
                    ? "bg-secondary text-on-secondary"
                    : "border border-outline-variant/50 text-primary"
                }`}
                onClick={() => setPrintMode("detail")}
              >
                דוח מפורט
              </button>
              {selectedLessonIds.length > 0 ? (
                <button
                  type="button"
                  className="rounded-lg border border-outline-variant/50 px-3 py-1.5 font-caption text-caption text-primary"
                  onClick={() => {
                    setHiddenLessonIds((prev) => [
                      ...new Set([...prev, ...selectedLessonIds]),
                    ]);
                  }}
                >
                  הסתר בהדפסה{selectedHideLabel ? ` · ${selectedHideLabel}` : ""}
                </button>
              ) : null}
            </div>

            {printMode === "detail" && detailLessons.length > 0 ? (
              <div className="rounded-lg border border-primary/15 bg-surface-container-lowest p-3">
                <p className="mb-2 font-label-md text-label-md text-primary">
                  שיעורים בדוח המפורט
                </p>
                <p className="mb-2 font-caption text-caption text-on-surface-variant">
                  רק שיעורים עם חיסור או איחור. הסירי סימון כדי לא להדפיס שיעור.
                </p>
                <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
                  {detailLessons.map((lesson) => {
                    const checked = !hiddenDetailLessonIds.includes(lesson.id);
                    return (
                      <label
                        key={lesson.id}
                        className="inline-flex items-start gap-1.5 text-caption"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={checked}
                          onChange={(e) => {
                            setHiddenDetailLessonIds((prev) =>
                              e.target.checked
                                ? prev.filter((id) => id !== lesson.id)
                                : prev.includes(lesson.id)
                                  ? prev
                                  : [...prev, lesson.id]
                            );
                          }}
                        />
                        <span>{lesson.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {hasLessonRows && lessons.length > 0 ? (
              <div className="rounded-lg border border-primary/15 bg-surface-container-lowest p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <p className="font-label-md text-label-md text-primary">
                    שיעורים להדפסה
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="font-caption text-caption text-primary underline"
                      onClick={() => setHiddenLessonIds([])}
                    >
                      סמני הכל
                    </button>
                    <button
                      type="button"
                      className="font-caption text-caption text-primary underline"
                      onClick={() => setHiddenLessonIds(lessons.map((lesson) => lesson.id))}
                    >
                      הסירי הכל
                    </button>
                  </div>
                </div>
                <p className="mb-2 font-caption text-caption text-on-surface-variant">
                  הסירי סימון משיעור שלא יופיע בהדפסה. גם דרישת המבחן שלו לא תודפס. במסך הוא נשאר.
                </p>
                {lessons.length > 8 ? (
                  <input
                    type="search"
                    value={lessonQuery}
                    onChange={(e) => setLessonQuery(e.target.value)}
                    placeholder="חיפוש שיעור…"
                    className="mb-2 min-h-[2.25rem] w-full rounded-lg border border-outline-variant/50 bg-surface-container-lowest px-3 py-1.5 text-body-sm text-on-surface"
                  />
                ) : null}
                <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
                  {visiblePrintLessons.map((lesson) => {
                    const checked = !hiddenLessonSet.has(lesson.id);
                    return (
                      <label
                        key={lesson.id}
                        className="inline-flex items-start gap-1.5 text-caption"
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={checked}
                          onChange={(e) => {
                            setHiddenLessonIds((prev) =>
                              e.target.checked
                                ? prev.filter((id) => id !== lesson.id)
                                : prev.includes(lesson.id)
                                  ? prev
                                  : [...prev, lesson.id]
                            );
                          }}
                        />
                        <span>{lesson.label}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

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
        ) : null}
      </div>
    </>
  );
}
