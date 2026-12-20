"use client";

import { useState } from "react";
import Link from "next/link";
import type { ReportPrintNote } from "@/types/database";
import { useReportCardPrint } from "./ReportCardPrintScope";

const NOTE_KIND_LABEL: Record<string, string> = {
  general: "כללי",
  half_a: "מחצית א",
  half_b: "מחצית ב",
  student: "לתלמידה",
  custom: "מותאם",
};

export function ReportStudentPrintButtons({
  studentId,
  studentName,
  notes,
}: {
  studentId: string;
  studentName: string;
  notes: Pick<ReportPrintNote, "id" | "label" | "kind">[];
}) {
  const [noteOpen, setNoteOpen] = useState(false);
  const cardPrint = useReportCardPrint();
  const printQuery = cardPrint?.query ?? "personalNote=0";
  const cardHref = `/students/${studentId}?${printQuery}&autoprint=1`;
  const notePrintQuery = cardPrint?.query
    ? cardPrint.query.replace(/(?:^|&)noteId=[^&]*/g, "").replace(/^&/, "")
    : "personalNote=0";

  return (
    <div className="flex flex-col items-start gap-0.5 print:hidden">
      <Link
        href={cardHref}
        className="whitespace-nowrap font-caption text-caption text-primary hover:underline"
        title={`הדפסת דוח רגיל · ${studentName}`}
      >
        דוח רגיל
      </Link>
      <button
        type="button"
        className="whitespace-nowrap font-caption text-caption text-primary hover:underline"
        title={`הדפסת דוח מפורט · ${studentName}`}
        onClick={() => cardPrint?.printStudentDetail(studentId)}
      >
        דוח מפורט
      </button>
      <button
        type="button"
        className="whitespace-nowrap font-caption text-caption text-primary hover:underline"
        title={`הערת הדפסה · ${studentName}`}
        onClick={() => setNoteOpen((open) => !open)}
      >
        הערה הדפסה
      </button>
      {noteOpen ? (
        <select
          className="max-w-[9rem] rounded border border-outline-variant/50 bg-surface-container-lowest px-1 py-0.5 text-caption text-on-surface"
          defaultValue=""
          aria-label={`בחרי הערת הדפסה · ${studentName}`}
          onChange={(event) => {
            const noteId = event.target.value;
            if (!noteId) return;
            window.location.assign(
              `/students/${studentId}?${notePrintQuery}&autoprint=1&noteId=${encodeURIComponent(noteId)}`
            );
          }}
        >
          <option value="">בחרי הערה…</option>
          {notes.map((note) => (
            <option key={note.id} value={note.id}>
              {note.label}
              {NOTE_KIND_LABEL[note.kind] ? ` · ${NOTE_KIND_LABEL[note.kind]}` : ""}
            </option>
          ))}
        </select>
      ) : null}
      {noteOpen && notes.length === 0 ? (
        <Link href="/settings?tab=printNotes" className="text-caption text-primary underline">
          הוסיפי בהגדרות
        </Link>
      ) : null}
    </div>
  );
}
