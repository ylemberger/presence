"use client";

import { useMemo, useState } from "react";
import * as XLSX from "xlsx";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";

const EXPORT_COLS = [
  { id: "student", label: "שם תלמידה", defaultOn: true },
  { id: "exam", label: "מבחן", defaultOn: true },
  { id: "price", label: "מחיר", defaultOn: true },
  { id: "date", label: "תאריך", defaultOn: false },
  { id: "className", label: "כיתה", defaultOn: false },
  { id: "required", label: "נדרש", defaultOn: false },
  { id: "completed", label: "הושלם", defaultOn: false },
] as const;

type ColId = (typeof EXPORT_COLS)[number]["id"];

export type MakeupExportRow = {
  studentName: string;
  exam: string;
  price: string;
  date: string;
  className: string;
  required: number;
  completed: number;
};

export function MakeupExportButton({
  rows,
  yearName,
}: {
  rows: MakeupExportRow[];
  yearName: string;
}) {
  const [cols, setCols] = useState<Record<ColId, boolean>>(
    () =>
      Object.fromEntries(EXPORT_COLS.map((c) => [c.id, c.defaultOn])) as Record<
        ColId,
        boolean
      >
  );

  const selected = useMemo(
    () => EXPORT_COLS.filter((c) => cols[c.id]),
    [cols]
  );

  function cell(row: MakeupExportRow, id: ColId): string | number {
    if (id === "student") return row.studentName;
    if (id === "exam") return row.exam;
    if (id === "price") return row.price;
    if (id === "date") return row.date;
    if (id === "className") return row.className;
    if (id === "required") return row.required;
    return row.completed;
  }

  return (
    <div className="mb-3 flex flex-col gap-2 print:hidden">
      <p className="font-caption text-caption text-on-surface-variant">
        ייצוא לתשלומים: שורה לכל מבחן שהושלם. אותו שם תלמידה יכול להופיע בכמה שורות.
      </p>
      <div className="flex flex-wrap gap-3">
        {EXPORT_COLS.map((c) => (
          <label key={c.id} className="inline-flex items-center gap-1.5 text-caption">
            <input
              type="checkbox"
              checked={cols[c.id]}
              onChange={(e) =>
                setCols((prev) => ({ ...prev, [c.id]: e.target.checked }))
              }
            />
            {c.label}
          </label>
        ))}
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        disabled={rows.length === 0 || selected.length === 0}
        title={rows.length === 0 ? "אין מבחנים שהושלמו לייצוא" : undefined}
        onClick={() => {
          const header = selected.map((c) => c.label);
          const body = rows.map((row) => selected.map((c) => cell(row, c.id)));
          const sheet = XLSX.utils.aoa_to_sheet([header, ...body]);
          sheet["!cols"] = selected.map((c) => ({
            wch: Math.min(28, Math.max(10, c.label.length + 4)),
          }));
          const workbook = XLSX.utils.book_new();
          XLSX.utils.book_append_sheet(workbook, sheet, "תשלומי מבחנים");
          const safeYear = yearName.replace(/[\\/:*?"<>|]/g, "-");
          XLSX.writeFile(workbook, `מבחני-השלמה-${safeYear}.xlsx`);
        }}
      >
        <Icon name="download" className="text-[18px]" />
        ייצוא לאקסל
      </Button>
    </div>
  );
}
