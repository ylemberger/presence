"use client";

import { useState } from "react";
import Link from "@/components/ui/Link";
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
  const [printing, setPrinting] = useState(false);
  const printQuery = cardPrint?.query ?? "personalNote=0";
  const cardHref = `/students/${studentId}?${printQuery}`;
  const notePrintQuery = cardPrint?.query
    ? cardPrint.query.replace(/(?:^|&)noteId=[^&]*/g, "").replace(/^&/, "")
    : "personalNote=0";

  const printCardInPlace = (href: string) => printStudentCardInPlace(href, setPrinting);

  return (
    <div className="flex flex-col items-start gap-0.5 print:hidden">
      <button
        type="button"
        className="whitespace-nowrap font-caption text-caption text-primary hover:underline disabled:opacity-50"
        title={`הדפסת דוח רגיל · ${studentName}`}
        disabled={printing}
        onClick={() => printCardInPlace(cardHref)}
      >
        {printing ? "מדפיסה…" : "דוח רגיל"}
      </button>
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
      {cardPrint ? (
        <button
          type="button"
          className="whitespace-nowrap font-caption text-caption text-primary hover:underline"
          title={`הדפסה עם סינון · ${studentName}`}
          onClick={() => cardPrint.openStudentFilter(studentId, studentName)}
        >
          הדפסה עם סינון
        </button>
      ) : null}
      {noteOpen ? (
        <select
          className="max-w-[9rem] rounded border border-outline-variant/50 bg-surface-container-lowest px-1 py-0.5 text-caption text-on-surface"
          defaultValue=""
          aria-label={`בחרי הערת הדפסה · ${studentName}`}
          onChange={(event) => {
            const noteId = event.target.value;
            if (!noteId) return;
            printCardInPlace(
              `/students/${studentId}?${notePrintQuery}&noteId=${encodeURIComponent(noteId)}`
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

export function printStudentCardInPlace(href: string, setPrinting: (on: boolean) => void) {
    setPrinting(true);
    const frame = document.createElement("iframe");
    frame.title = "הדפסת דוח";
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-modals");
    // Chrome does not open a print dialog for an iframe parked off-screen.
    frame.style.cssText =
      "position:fixed;inset:0;width:100vw;height:100vh;border:0;background:#fff;z-index:70";
    let finished = false;
    let loadedStudentCard = false;
    let printTimer = 0;
    let printMedia: MediaQueryList | null = null;
    const onPrintMedia = (event: MediaQueryListEvent) => {
      if (!event.matches) finish();
    };
    const finish = () => {
      if (finished) return;
      finished = true;
      window.clearTimeout(loadTimeout);
      window.clearTimeout(printTimer);
      window.removeEventListener("afterprint", finish);
      printMedia?.removeEventListener("change", onPrintMedia);
      frame.remove();
      setPrinting(false);
    };
    const fail = (message: string) => {
      window.alert(message);
      finish();
    };
    const loadTimeout = window.setTimeout(() => {
      if (!loadedStudentCard) fail("הכרטיס לא נטען בזמן. נסי שוב.");
    }, 45000);
    frame.addEventListener("load", () => {
      const win = frame.contentWindow;
      if (!win) {
        fail("לא נפתח חלון ההדפסה.");
        return;
      }
      try {
        if (win.location.href === "about:blank") return;
        if (!win.location.pathname.startsWith("/students/")) {
          fail("הכרטיס לא נפתח להדפסה.");
          return;
        }
      } catch {
        fail("הכרטיס לא נפתח להדפסה.");
        return;
      }
      loadedStudentCard = true;
      window.clearTimeout(loadTimeout);
      win.addEventListener("afterprint", finish);
      window.addEventListener("afterprint", finish);
      printMedia = win.matchMedia("print");
      printMedia.addEventListener("change", onPrintMedia);
      printTimer = window.setTimeout(() => {
        try {
          win.focus();
          win.print();
        } catch {
          fail("לא נפתח חלון ההדפסה. נסי שוב.");
        }
      }, 300);
    });
    frame.addEventListener("error", () => fail("הכרטיס לא נפתח להדפסה."));
    frame.src = href;
    document.body.appendChild(frame);
}
