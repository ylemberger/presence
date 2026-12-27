"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "@/components/ui/Link";
import { PrintButton } from "@/components/ui/PrintButton";
import { AutoPrint } from "@/components/print/AutoPrint";
import { SeminarPrintHeader } from "@/components/print/SeminarPrintHeader";
import { Icon } from "@/components/ui/Icon";
import type { ReportPrintNote } from "@/types/database";
import {
  CARD_DETAIL_FIELDS,
  CARD_DETAIL_SECTIONS,
  type CardDetailFieldId,
  type CardDetailSectionId,
  defaultCardFields,
  flagsFromHidden,
} from "@/lib/print/card-details";

const DETAIL_FIELDS = CARD_DETAIL_FIELDS;
type DetailFieldId = CardDetailFieldId;
const SECTION_OPTS = CARD_DETAIL_SECTIONS;
type SectionId = CardDetailSectionId;

const NOTE_KIND_LABEL: Record<string, string> = {
  general: "כללי",
  half_a: "מחצית א",
  half_b: "מחצית ב",
  student: "לתלמידה",
  custom: "מותאם",
};

export function StudentCardPrintControls({
  studentName,
  subtitle,
  notes,
  hidePersonalNote = true,
  autoPrint = false,
  initialNoteId = "",
  hiddenFieldIds,
  hiddenSectionIds,
  hiddenLessonIds,
  children,
}: {
  studentName: string;
  subtitle?: string;
  notes: Pick<ReportPrintNote, "id" | "label" | "body" | "kind">[];
  hidePersonalNote?: boolean;
  autoPrint?: boolean;
  initialNoteId?: string;
  hiddenFieldIds?: string[];
  hiddenSectionIds?: string[];
  hiddenLessonIds?: string[];
  children: ReactNode;
}) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [fields, setFields] = useState<Record<DetailFieldId, boolean>>(() =>
    flagsFromHidden(DETAIL_FIELDS, hiddenFieldIds, defaultCardFields())
  );
  const [sections, setSections] = useState<Record<SectionId, boolean>>(() =>
    flagsFromHidden(SECTION_OPTS, hiddenSectionIds, {
      profile: true,
      personalNote: !hidePersonalNote,
      attendance: true,
      makeup: true,
    })
  );
  const [noteId, setNoteId] = useState<string>(initialNoteId);
  const [detailsOpen, setDetailsOpen] = useState(false);

  const selectedNote = useMemo(
    () => notes.find((n) => n.id === noteId)?.body ?? "",
    [notes, noteId]
  );
  const selectedLabel = notes.find((n) => n.id === noteId)?.label ?? "";

  const hiddenFieldCss = DETAIL_FIELDS.filter((f) => !fields[f.id])
    .map((f) => `[data-print-field="${f.id}"]{display:none!important}`)
    .join("");
  const hiddenSectionCss = SECTION_OPTS.filter((s) => !sections[s.id])
    .map((s) => `[data-print-section="${s.id}"]{display:none!important}`)
    .join("");
  const hideMakeupCol = !sections.makeup
    ? `[data-print-col="makeup"]{display:none!important}`
    : "";
  const hiddenLessonCss = (hiddenLessonIds ?? [])
    .map((id) => `[data-print-lesson="${id.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"]{display:none!important}`)
    .join("");

  return (
    <>
      <style media="print">{`${hiddenFieldCss}${hiddenSectionCss}${hideMakeupCol}${hiddenLessonCss}`}</style>
      <SeminarPrintHeader title={studentName} subtitle={subtitle} note={selectedNote} />

      <div className="print:hidden mb-3 rounded-xl border border-outline-variant/40 bg-secondary-container/20 shadow-tactile-sm">
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <button
            type="button"
            className="inline-flex min-w-0 flex-1 items-center gap-2 text-start font-label-md text-label-md text-primary"
            aria-expanded={panelOpen}
            onClick={() => setPanelOpen((v) => !v)}
          >
            <Icon name="print" className="shrink-0 text-[18px]" />
            <span>הדפסת כרטיס</span>
            {selectedLabel ? (
              <span className="truncate font-caption text-caption font-normal text-on-surface-variant">
                · {selectedLabel}
              </span>
            ) : null}
            <Icon
              name={panelOpen ? "expand_less" : "expand_more"}
              className="ms-auto shrink-0 text-[20px] text-on-surface-variant"
            />
          </button>
          <PrintButton
            documentTitle={`כרטיס-${studentName}`}
            label="הדפיסי"
            className="inline-flex items-center gap-1.5 rounded-lg bg-secondary px-3 py-1.5 font-label-md text-label-md text-on-secondary shadow-tactile-sm transition-all hover:bg-secondary-fixed-dim disabled:cursor-not-allowed disabled:opacity-50 print:hidden"
          />
        </div>
        <div className="flex flex-col gap-2 border-t border-outline-variant/30 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-caption text-caption text-on-surface-variant">הערה אישית בהדפסה:</span>
            <button
              type="button"
              className={`rounded-lg px-3 py-1.5 font-caption text-caption ${
                !sections.personalNote
                  ? "bg-secondary text-on-secondary"
                  : "border border-outline-variant/50 text-primary"
              }`}
              onClick={() => setSections((prev) => ({ ...prev, personalNote: false }))}
            >
              בלי הערה אישית
            </button>
            <button
              type="button"
              className={`rounded-lg px-3 py-1.5 font-caption text-caption ${
                sections.personalNote
                  ? "bg-secondary text-on-secondary"
                  : "border border-outline-variant/50 text-primary"
              }`}
              onClick={() => setSections((prev) => ({ ...prev, personalNote: true }))}
            >
              עם הערה אישית
            </button>
          </div>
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
        </div>
        {autoPrint ? <AutoPrint enabled documentTitle={`כרטיס-${studentName}`} /> : null}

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

            <button
              type="button"
              className="self-start font-caption text-caption text-primary underline"
              onClick={() => setDetailsOpen((v) => !v)}
            >
              {detailsOpen ? "הסתירי בחירת פרטים" : "בחרי אילו פרטים להדפיס"}
            </button>

            {detailsOpen ? (
              <div className="flex flex-col gap-2 border-t border-outline-variant/25 pt-2">
                <div className="flex flex-wrap gap-3">
                  {SECTION_OPTS.map((s) => (
                    <label
                      key={s.id}
                      className="inline-flex items-center gap-1.5 text-caption text-on-surface"
                    >
                      <input
                        type="checkbox"
                        checked={sections[s.id]}
                        onChange={(e) =>
                          setSections((prev) => ({ ...prev, [s.id]: e.target.checked }))
                        }
                      />
                      {s.label}
                    </label>
                  ))}
                </div>
                {sections.profile ? (
                  <div className="flex flex-wrap gap-3">
                    {DETAIL_FIELDS.map((f) => (
                      <label
                        key={f.id}
                        className="inline-flex items-center gap-1.5 text-caption text-on-surface"
                      >
                        <input
                          type="checkbox"
                          checked={fields[f.id]}
                          onChange={(e) =>
                            setFields((prev) => ({ ...prev, [f.id]: e.target.checked }))
                          }
                        />
                        {f.label}
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {children}
    </>
  );
}
