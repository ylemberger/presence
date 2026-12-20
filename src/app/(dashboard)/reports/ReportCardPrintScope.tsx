"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import {
  CARD_DETAIL_FIELDS,
  CARD_DETAIL_SECTIONS,
  type CardDetailFieldId,
  type CardDetailSectionId,
  cardPrintQuery,
  defaultCardFields,
  defaultCardSections,
} from "@/lib/print/card-details";

type CardPrintScope = {
  fields: Record<CardDetailFieldId, boolean>;
  sections: Record<CardDetailSectionId, boolean>;
  setField: (id: CardDetailFieldId, on: boolean) => void;
  setSection: (id: CardDetailSectionId, on: boolean) => void;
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
  const [printMode, setPrintMode] = useState<"regular" | "detail">(initialPrintMode);
  const [printStudentId, setPrintStudentId] = useState<string | null>(null);
  const value = useMemo<CardPrintScope>(
    () => ({
      fields,
      sections,
      setField: (id, on) => setFields((prev) => ({ ...prev, [id]: on })),
      setSection: (id, on) => setSections((prev) => ({ ...prev, [id]: on })),
      query: cardPrintQuery(fields, sections),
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
    [fields, sections, printMode, printStudentId]
  );
  return <CardPrintContext.Provider value={value}>{children}</CardPrintContext.Provider>;
}

export function useReportCardPrint(): CardPrintScope | null {
  return useContext(CardPrintContext);
}

export { CARD_DETAIL_FIELDS, CARD_DETAIL_SECTIONS };
