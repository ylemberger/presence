"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CARD_DETAIL_FIELDS,
  CARD_DETAIL_SECTIONS,
  type CardDetailFieldId,
  type CardDetailSectionId,
  cardPrintQuery,
  expandHiddenPrintLessons,
  type PrintPoolGroup,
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
  hiddenDetailLessonIds: string[];
  setHiddenDetailLessonIds: (ids: string[] | ((prev: string[]) => string[])) => void;
  printPools: PrintPoolGroup[];
  noteId: string;
  setNoteId: (noteId: string) => void;
  query: string;
  printMode: "regular" | "detail";
  setPrintMode: (mode: "regular" | "detail") => void;
  printStudentId: string | null;
  printStudentDetail: (studentId: string) => void;
  filterStudent: { id: string; name: string; nonce: number } | null;
  openStudentFilter: (studentId: string, studentName: string) => void;
  closeStudentFilter: () => void;
};

const CardPrintContext = createContext<CardPrintScope | null>(null);

const NO_POOLS: PrintPoolGroup[] = [];

export function ReportCardPrintProvider({
  children,
  initialPrintMode = "regular",
  printPools = NO_POOLS,
}: {
  children: ReactNode;
  initialPrintMode?: "regular" | "detail";
  printPools?: PrintPoolGroup[];
}) {
  const [hiddenDetailLessonIds, setHiddenDetailLessonIds] = useState<string[]>([]);
  const [fields, setFields] = useState(defaultCardFields);
  const [sections, setSections] = useState(defaultCardSections);
  const [hiddenLessonIds, setHiddenLessonIdsState] = useState<string[]>([]);
  const [noteId, setNoteId] = useState("");
  const [printMode, setPrintMode] = useState<"regular" | "detail">(initialPrintMode);
  const [printStudentId, setPrintStudentId] = useState<string | null>(null);
  const [printNonce, setPrintNonce] = useState(0);
  const [filterStudent, setFilterStudent] = useState<CardPrintScope["filterStudent"]>(null);
  const [ready, setReady] = useState(false);
  const restoreModeRef = useRef(initialPrintMode);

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

  useEffect(() => {
    if (!printStudentId || printNonce === 0) return;
    const restoreMode = restoreModeRef.current;
    let restored = false;
    const onAfterPrint = () => {
      if (restored) return;
      restored = true;
      setPrintStudentId(null);
      setPrintMode(restoreMode);
    };
    const media = window.matchMedia("print");
    const onPrintMedia = (event: MediaQueryListEvent) => {
      if (!event.matches) onAfterPrint();
    };
    window.addEventListener("afterprint", onAfterPrint);
    media.addEventListener("change", onPrintMedia);
    const timer = window.setTimeout(() => {
      window.print();
    }, 80);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", onAfterPrint);
      media.removeEventListener("change", onPrintMedia);
    };
  }, [printStudentId, printNonce]);

  const value = useMemo<CardPrintScope>(
    () => ({
      fields,
      sections,
      setField: (id, on) => setFields((prev) => ({ ...prev, [id]: on })),
      setSection: (id, on) => setSections((prev) => ({ ...prev, [id]: on })),
      hiddenLessonIds,
      setHiddenLessonIds: (ids) =>
        setHiddenLessonIdsState((prev) => (typeof ids === "function" ? ids(prev) : ids)),
      hiddenDetailLessonIds,
      setHiddenDetailLessonIds,
      printPools,
      noteId,
      setNoteId,
      query: cardPrintQuery(
        fields,
        sections,
        expandHiddenPrintLessons(hiddenLessonIds, printPools),
        noteId
      ),
      printMode,
      setPrintMode,
      printStudentId,
      printStudentDetail: (studentId: string) => {
        restoreModeRef.current = printMode;
        setPrintMode("detail");
        setPrintStudentId(studentId);
        setPrintNonce((nonce) => nonce + 1);
      },
      filterStudent,
      openStudentFilter: (id, name) =>
        setFilterStudent((prev) => ({ id, name, nonce: (prev?.nonce ?? 0) + 1 })),
      closeStudentFilter: () => setFilterStudent(null),
    }),
    [
      fields,
      sections,
      hiddenLessonIds,
      hiddenDetailLessonIds,
      printPools,
      noteId,
      printMode,
      printStudentId,
      filterStudent,
    ]
  );
  return <CardPrintContext.Provider value={value}>{children}</CardPrintContext.Provider>;
}

export function useReportCardPrint(): CardPrintScope | null {
  return useContext(CardPrintContext);
}

export { CARD_DETAIL_FIELDS, CARD_DETAIL_SECTIONS };
