"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CARD_DETAIL_FIELDS,
  CARD_DETAIL_SECTIONS,
  type CardDetailFieldId,
  type CardDetailSectionId,
  cardPrintQuery,
  defaultCardFields,
  defaultCardSections,
  readReportPrintChoice,
  saveReportPrintChoice,
} from "@/lib/print/card-details";

type CardPrintScope = {
  fields: Record<CardDetailFieldId, boolean>;
  sections: Record<CardDetailSectionId, boolean>;
  setField: (id: CardDetailFieldId, on: boolean) => void;
  setSection: (id: CardDetailSectionId, on: boolean) => void;
  hiddenLessonIds: string[];
  setHiddenLessonIds: (ids: string[] | ((prev: string[]) => string[])) => void;
  noteId: string;
  setNoteId: (noteId: string) => void;
  query: string;
  printMode: "regular" | "detail";
  setPrintMode: (mode: "regular" | "detail") => void;
  printStudentId: string | null;
  printStudentDetail: (studentId: string) => void;
};

const CardPrintContext = createContext<CardPrintScope | null>(null);

export function ReportCardPrintProvider({
  children,
  initialPrintMode = "regular",
}: {
  children: ReactNode;
  initialPrintMode?: "regular" | "detail";
}) {
  const [fields, setFields] = useState(defaultCardFields);
  const [sections, setSections] = useState(defaultCardSections);
  const [hiddenLessonIds, setHiddenLessonIdsState] = useState<string[]>([]);
  const [noteId, setNoteId] = useState("");
  const [printMode, setPrintMode] = useState<"regular" | "detail">(initialPrintMode);
  const [printStudentId, setPrintStudentId] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const saved = readReportPrintChoice();
    if (saved) {
      setFields(saved.fields);
      setSections(saved.sections);
      setHiddenLessonIdsState(saved.hiddenLessonIds);
      setNoteId(saved.noteId);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    saveReportPrintChoice({ fields, sections, hiddenLessonIds, noteId });
  }, [ready, fields, sections, hiddenLessonIds, noteId]);

  const value = useMemo<CardPrintScope>(
    () => ({
      fields,
      sections,
      setField: (id, on) => setFields((prev) => ({ ...prev, [id]: on })),
      setSection: (id, on) => setSections((prev) => ({ ...prev, [id]: on })),
      hiddenLessonIds,
      setHiddenLessonIds: (ids) =>
        setHiddenLessonIdsState((prev) => (typeof ids === "function" ? ids(prev) : ids)),
      noteId,
      setNoteId,
      query: cardPrintQuery(fields, sections, hiddenLessonIds, noteId),
      printMode,
      setPrintMode,
      printStudentId,
      printStudentDetail: (studentId: string) => {
        const previousMode = printMode;
        setPrintMode("detail");
        setPrintStudentId(studentId);
        const cleanup = () => {
          setPrintStudentId(null);
          setPrintMode(previousMode);
          window.removeEventListener("afterprint", cleanup);
        };
        window.addEventListener("afterprint", cleanup);
        window.setTimeout(() => {
          window.print();
          window.setTimeout(cleanup, 0);
        }, 150);
      },
    }),
    [fields, sections, hiddenLessonIds, noteId, printMode, printStudentId]
  );
  return <CardPrintContext.Provider value={value}>{children}</CardPrintContext.Provider>;
}

export function useReportCardPrint(): CardPrintScope | null {
  return useContext(CardPrintContext);
}

export { CARD_DETAIL_FIELDS, CARD_DETAIL_SECTIONS };
