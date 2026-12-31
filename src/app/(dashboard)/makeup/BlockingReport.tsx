"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/Icon";
import { Select } from "@/components/ui/Input";
import { Section } from "@/components/ui/Section";
import { SearchMultiSelect, type SearchMultiOption } from "@/components/ui/SearchMultiSelect";
import { Table, TableCell, TableRow } from "@/components/ui/Table";
import { SeminarPrintHeader } from "@/components/print/SeminarPrintHeader";
import { PrintPoolMembers } from "@/components/print/PrintPoolMembers";
import { compareByFamilyName } from "@/lib/students/sort";
import {
  blockingRemainingLabel,
  type BlockingOption,
  type BlockingRow,
  type BlockingStudent,
} from "@/lib/makeup/blocking-report";

type Dim = "grade" | "class" | "track" | "spec" | "lesson" | "subject" | "teacher" | "student";

const DIMS: { id: Dim; label: string; none: string }[] = [
  { id: "grade", label: "שכבה", none: "ללא שכבה" },
  { id: "class", label: "כיתה", none: "ללא כיתה" },
  { id: "track", label: "מסלול", none: "ללא מסלול" },
  { id: "spec", label: "התמחות", none: "ללא התמחות" },
  { id: "lesson", label: "שיעור", none: "ללא שיעור" },
  { id: "subject", label: "מקצוע", none: "ללא מקצוע" },
  { id: "teacher", label: "מורה", none: "ללא מורה" },
  { id: "student", label: "תלמידה", none: "" },
];

type Entry = { row: BlockingRow; student: BlockingStudent };
type Group = { id: string; title: string; entries: Entry[] };
type Filters = Partial<Record<Dim, string[]>>;

function teacherText(row: BlockingRow) {
  return row.teachers.map((t) => t.name).join(", ");
}

function valuesOf(dim: Dim, { row, student }: Entry): BlockingOption[] {
  const one = (o: BlockingOption | null) => (o ? [o] : []);
  switch (dim) {
    case "grade":
      return one(student.grade);
    case "class":
      return one(student.classGroup);
    case "track":
      return one(student.track);
    case "spec":
      return student.specializations;
    case "lesson":
      return [{ id: row.unitKey, name: row.lessonName }];
    case "subject":
      return row.subjects.map((s) => ({ id: s, name: s }));
    case "teacher":
      return row.teachers;
    case "student":
      return [{ id: student.id, name: student.name }];
  }
}

function compareDim(dim: Dim, a: string, b: string) {
  return dim === "student" || dim === "teacher"
    ? compareByFamilyName({ full_name: a }, { full_name: b })
    : a.localeCompare(b, "he", { numeric: true });
}

function countStudents(entries: Entry[]) {
  return new Set(entries.map((e) => e.student.id)).size;
}

function studentsText(n: number) {
  return n === 1 ? "תלמידה אחת" : `${n} תלמידות`;
}

function percentText(row: BlockingRow) {
  return row.absencePercent == null ? "—" : `${row.absencePercent}%`;
}

function lessonFull(row: BlockingRow) {
  return row.poolMembers.length > 0
    ? `${row.lessonName} (${row.poolMembers.join(", ")})`
    : row.lessonName;
}

const PRINT_CSS = `
#blocking-report-print { display: none; }
@media print {
  body > *:not(#blocking-report-print) { display: none !important; }
  #blocking-report-print { display: block !important; padding: 1.5mm 1mm; }
  #blocking-report-print section { margin-bottom: 5mm; }
  #blocking-report-print h2 { font-size: 13px; font-weight: 700; margin: 0 0 1.5mm; break-after: avoid; }
  #blocking-report-print tr { break-inside: avoid; }
  #blocking-report-print .blocking-page-break { break-before: page; }
}`;

export function BlockingReport({
  report,
  yearName,
  dateLabel,
}: {
  report: { students: BlockingStudent[]; rows: BlockingRow[] } | null;
  yearName: string;
  dateLabel: string;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [filters, setFilters] = useState<Filters>({});
  const [groupBy, setGroupBy] = useState<Dim | "none">("class");
  const [kind, setKind] = useState("all");
  const [chetz, setChetz] = useState("all");
  const [layout, setLayout] = useState("detail");
  const [showPercent, setShowPercent] = useState(true);
  const [pageBreak, setPageBreak] = useState(false);
  const [printing, setPrinting] = useState<{ studentId: string | null } | null>(null);

  const entries = useMemo<Entry[]>(() => {
    if (!report) return [];
    const byStudent = new Map<string, BlockingRow[]>();
    for (const row of report.rows) {
      const list = byStudent.get(row.studentId) ?? [];
      list.push(row);
      byStudent.set(row.studentId, list);
    }
    return report.students.flatMap((student) =>
      (byStudent.get(student.id) ?? [])
        .sort((a, b) => a.lessonName.localeCompare(b.lessonName, "he"))
        .map((row) => ({ row, student }))
    );
  }, [report]);

  const options = useMemo(() => {
    const result = {} as Record<Dim, SearchMultiOption[]>;
    for (const { id } of DIMS) {
      const map = new Map<string, SearchMultiOption>();
      for (const entry of entries) {
        for (const v of valuesOf(id, entry)) {
          if (map.has(v.id)) continue;
          const description =
            id === "lesson"
              ? teacherText(entry.row)
              : id === "student"
                ? entry.student.classGroup?.name
                : undefined;
          map.set(v.id, { value: v.id, label: v.name, description: description || undefined });
        }
      }
      result[id] = [...map.values()].sort((a, b) => compareDim(id, a.label, b.label));
    }
    return result;
  }, [entries]);

  const filtered = useMemo(
    () =>
      entries.filter((entry) => {
        if (kind !== "all" && entry.row.kind !== kind) return false;
        if (chetz === "yes" && !entry.student.chetz) return false;
        if (chetz === "no" && entry.student.chetz) return false;
        return DIMS.every(({ id }) => {
          const selected = filters[id] ?? [];
          return (
            selected.length === 0 || valuesOf(id, entry).some((v) => selected.includes(v.id))
          );
        });
      }),
    [entries, filters, kind, chetz]
  );

  const groups = useMemo<Group[]>(() => {
    if (groupBy === "none") {
      return filtered.length ? [{ id: "all", title: "", entries: filtered }] : [];
    }
    const dim = DIMS.find((d) => d.id === groupBy)!;
    const selected = filters[groupBy] ?? [];
    const map = new Map<string, Group>();
    for (const entry of filtered) {
      let values = valuesOf(groupBy, entry);
      if (selected.length > 0) values = values.filter((v) => selected.includes(v.id));
      if (values.length === 0) values = [{ id: "", name: dim.none }];
      for (const v of values) {
        let group = map.get(v.id);
        if (!group) {
          const extra =
            groupBy === "lesson"
              ? teacherText(entry.row)
              : groupBy === "student"
                ? entry.student.classGroup?.name ?? ""
                : "";
          const prefix = groupBy === "grade" && v.id ? "שכבה " : "";
          group = {
            id: v.id,
            title: `${prefix}${v.name}${extra ? ` · ${extra}` : ""}`,
            entries: [],
          };
          map.set(v.id, group);
        }
        group.entries.push(entry);
      }
    }
    return [...map.values()].sort((a, b) => {
      if (!a.id) return 1;
      if (!b.id) return -1;
      return compareDim(groupBy, a.title, b.title);
    });
  }, [filtered, filters, groupBy]);

  useEffect(() => {
    if (!printing) return;
    const previousTitle = document.title;
    const name = printing.studentId
      ? report?.students.find((s) => s.id === printing.studentId)?.name
      : null;
    document.title = name ? `דוח חסימה - ${name}` : "דוח חסימה";
    const finish = () => {
      document.title = previousTitle;
      setPrinting(null);
    };
    window.addEventListener("afterprint", finish);
    const timer = window.setTimeout(() => {
      window.print();
      // Browsers that skip afterprint: drop the sheet on the next interaction.
      window.addEventListener("pointerdown", finish, { once: true });
    }, 100);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", finish);
      window.removeEventListener("pointerdown", finish);
      document.title = previousTitle;
    };
    // Only a new print request should reopen the dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printing]);

  if (!report) {
    return (
      <Section icon="block" title="דוח חסימה" className="print:hidden">
        <p className="font-body-sm text-body-sm text-on-error-container">
          לא ניתן לטעון את נתוני דוח החסימה. רענני את הדף.
        </p>
      </Section>
    );
  }

  const totalStudents = countStudents(entries);
  const studentCount = countStudents(filtered);
  const singleStudent = (filters.student?.length ?? 0) === 1;
  const summary = layout === "summary";
  const showStudent = groupBy !== "student";
  const showClass = groupBy !== "class" && groupBy !== "student";
  const groupLabel = DIMS.find((d) => d.id === groupBy)?.label ?? "";

  function perStudent(list: Entry[]) {
    const map = new Map<string, { student: BlockingStudent; rows: BlockingRow[] }>();
    for (const { student, row } of list) {
      const item = map.get(student.id) ?? { student, rows: [] };
      item.rows.push(row);
      map.set(student.id, item);
    }
    return [...map.values()];
  }

  function headersFor(withStudent: boolean, withClass: boolean, asSummary: boolean) {
    const lead = [...(withStudent ? ["תלמידה"] : []), ...(withClass ? ["כיתה"] : [])];
    return asSummary
      ? [...lead, "מספר שיעורים", "מה נשאר להשלים"]
      : [...lead, "שיעור", "מורה", ...(showPercent ? ["אחוז היעדרות"] : []), "מה נשאר"];
  }

  function exportExcel() {
    const header = [
      ...(groupBy !== "none" ? [`חלוקה: ${groupLabel}`] : []),
      "תלמידה",
      "שכבה",
      "כיתה",
      "מסלול",
      "התמחות",
      ...(summary
        ? ["מספר שיעורים", "מה נשאר להשלים"]
        : ["שיעור", "מורה", ...(showPercent ? ["אחוז היעדרות"] : []), "מה נשאר"]),
    ];
    const lead = (g: Group, s: BlockingStudent) => [
      ...(groupBy !== "none" ? [g.title] : []),
      s.name,
      s.grade?.name ?? "",
      s.classGroup?.name ?? "",
      s.track?.name ?? "",
      s.specializations.map((o) => o.name).join(", "),
    ];
    const body = groups.flatMap((g) =>
      summary
        ? perStudent(g.entries).map(({ student, rows }) => [
            ...lead(g, student),
            rows.length,
            rows.map((r) => `${lessonFull(r)}: ${blockingRemainingLabel(r)}`).join("; "),
          ])
        : g.entries.map(({ student, row }) => [
            ...lead(g, student),
            lessonFull(row),
            teacherText(row),
            ...(showPercent ? [row.absencePercent ?? ""] : []),
            blockingRemainingLabel(row),
          ])
    );
    const sheet = XLSX.utils.aoa_to_sheet([header, ...body]);
    sheet["!cols"] = header.map((h) => ({
      wch: h === "מה נשאר להשלים" ? 60 : h === "שיעור" || h === "מה נשאר" ? 30 : 18,
    }));
    const workbook = XLSX.utils.book_new();
    workbook.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(workbook, sheet, "דוח חסימה");
    XLSX.writeFile(workbook, `דוח-חסימה-${yearName.replace(/[\\/:*?"<>|]/g, "-")}.xlsx`);
  }

  function printTable(list: Entry[], withStudent: boolean, withClass: boolean, asSummary: boolean) {
    const lead = (s: BlockingStudent) => (
      <>
        {withStudent ? <td className="font-semibold">{s.name}</td> : null}
        {withClass ? <td>{s.classGroup?.name ?? "—"}</td> : null}
      </>
    );
    return (
      <table>
        <thead>
          <tr>
            {headersFor(withStudent, withClass, asSummary).map((h) => (
              <th key={h} className="text-right">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {asSummary
            ? perStudent(list).map(({ student, rows }) => (
                <tr key={student.id}>
                  {lead(student)}
                  <td className="print-num">{rows.length}</td>
                  <td>
                    {rows.map((r) => (
                      <div key={r.key}>
                        <strong>{lessonFull(r)}</strong>
                        {r.poolMembers.length === 0 && r.teachers.length > 0
                          ? ` (${teacherText(r)})`
                          : ""}
                        {showPercent && r.absencePercent != null ? ` ${r.absencePercent}%` : ""}
                        {" — "}
                        {blockingRemainingLabel(r)}
                      </div>
                    ))}
                  </td>
                </tr>
              ))
            : list.map(({ student, row }) => (
                <tr key={row.key}>
                  {lead(student)}
                  <td className="font-semibold">
                    <div>{row.lessonName}</div>
                    <PrintPoolMembers
                      members={row.poolMembers.map((m) => ({
                        lessonId: m,
                        subject: m,
                        teacherName: "",
                      }))}
                    />
                  </td>
                  <td className="report-teacher-name">
                    {row.poolMembers.length > 0 ? "" : teacherText(row) || "—"}
                  </td>
                  {showPercent ? <td className="print-num">{percentText(row)}</td> : null}
                  <td className="print-makeup">{blockingRemainingLabel(row)}</td>
                </tr>
              ))}
        </tbody>
      </table>
    );
  }

  function printSheet() {
    const base = `${yearName} · נכון ל־${dateLabel}`;
    const one = printing?.studentId ? entries.filter((e) => e.student.id === printing.studentId) : [];
    if (one.length > 0) {
      const s = one[0].student;
      return (
        <>
          <SeminarPrintHeader
            title={`דוח חסימה — ${s.name}`}
            subtitle={[s.classGroup?.name, base].filter(Boolean).join(" · ")}
          />
          {printTable(one, false, false, false)}
        </>
      );
    }
    return (
      <>
        <SeminarPrintHeader
          title="דוח חסימה"
          subtitle={singleStudent ? base : `${base} · ${studentsText(studentCount)}`}
        />
        {groups.map((g, i) => (
          <section key={g.id} className={pageBreak && i > 0 ? "blocking-page-break" : undefined}>
            {g.title ? (
              <h2>
                {g.title}
                {showStudent && !singleStudent ? ` (${studentsText(countStudents(g.entries))})` : ""}
              </h2>
            ) : null}
            {printTable(g.entries, showStudent || summary, showClass, summary)}
          </section>
        ))}
      </>
    );
  }

  const printOne = (s: BlockingStudent) => (
    <TableCell>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        title={`הדפסת דוח חסימה מלא של ${s.name}`}
        aria-label={`הדפסת דוח חסימה של ${s.name}`}
        onClick={() => setPrinting({ studentId: s.id })}
      >
        <Icon name="print" className="text-[16px]" />
      </Button>
    </TableCell>
  );

  return (
    <Section
      icon="block"
      title="דוח חסימה"
      subtitle={`כל תלמידה עם חריגה מעל 20% שעדיין לא השלימה · כרגע ${studentsText(totalStudents)}`}
      accent="info"
      collapsible
      className="print:hidden"
    >
      <div className="flex flex-col gap-4">
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          שיעור יורד מהדוח כשהמבחנים שלו הושלמו ברשימה למטה. שכבה, כיתה, מסלול והתמחות הם לפי
          השיבוץ של התלמידה. הסינון כאן נפרד מהסינון של המסך.
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {DIMS.map((d) => (
            <SearchMultiSelect
              key={d.id}
              label={d.label}
              values={filters[d.id] ?? []}
              onChange={(next) => setFilters((prev) => ({ ...prev, [d.id]: next }))}
              options={options[d.id]}
            />
          ))}
          <Select
            id="blocking-group"
            label="חלוקה לפי"
            value={groupBy}
            onChange={(e) => setGroupBy(e.target.value as Dim | "none")}
            options={[
              ...DIMS.map((d) => ({ value: d.id, label: d.label })),
              { value: "none", label: "בלי חלוקה" },
            ]}
          />
          <Select
            id="blocking-kind"
            label="סוג חריגה"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            options={[
              { value: "all", label: "הכל" },
              { value: "pending", label: "נשארו מבחני השלמה" },
              { value: "blocked", label: "מעל 60% / חסומה" },
            ]}
          />
          <Select
            id="blocking-chetz"
            label="תוכנית חץ"
            value={chetz}
            onChange={(e) => setChetz(e.target.value)}
            options={[
              { value: "all", label: "הכל" },
              { value: "yes", label: "רק חץ" },
              { value: "no", label: "בלי חץ" },
            ]}
          />
          <Select
            id="blocking-layout"
            label="תצוגה"
            value={layout}
            onChange={(e) => setLayout(e.target.value)}
            options={[
              { value: "detail", label: "שורה לכל שיעור" },
              { value: "summary", label: "שורה אחת לכל תלמידה" },
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-4 text-caption">
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={showPercent}
              onChange={(e) => setShowPercent(e.target.checked)}
            />
            אחוז היעדרות
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={pageBreak}
              onChange={(e) => setPageBreak(e.target.checked)}
            />
            כל קבוצה בעמוד נפרד בהדפסה
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            disabled={filtered.length === 0}
            onClick={() => setPrinting({ studentId: null })}
          >
            <Icon name="print" className="text-[18px]" />
            הדפסת דוח חסימה
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={filtered.length === 0}
            onClick={exportExcel}
          >
            <Icon name="download" className="text-[18px]" />
            ייצוא דוח חסימה לאקסל
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={refreshing}
            onClick={() => startRefresh(() => router.refresh())}
          >
            <Icon name="sync" className={`text-[18px] ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "מעדכנת…" : "רענון נתונים"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setFilters({});
              setKind("all");
              setChetz("all");
            }}
          >
            <Icon name="filter_alt_off" className="text-[18px]" />
            ניקוי סינון
          </Button>
          <span className="font-label-md text-label-md text-primary" data-blocking-total>
            {studentsText(studentCount)} · {filtered.length === 1 ? "שיעור אחד" : `${filtered.length} שיעורים`}
          </span>
        </div>

        {filtered.length === 0 ? (
          <p className="rounded-lg border border-dashed border-outline-variant/50 px-4 py-6 text-center text-on-surface-variant">
            {entries.length === 0
              ? "אין תלמידות שנשארו להן השלמות."
              : "אין תלמידות לפי הסינון שנבחר."}
          </p>
        ) : (
          groups.map((g) => (
            <div key={g.id}>
              {g.title ? (
                <h4 className="mb-2 font-label-md text-label-md font-bold text-primary">
                  {g.title}
                  {showStudent ? ` (${studentsText(countStudents(g.entries))})` : ""}
                </h4>
              ) : null}
              <Table headers={[...headersFor(showStudent || summary, showClass, summary), "דוח לתלמידה"]}>
                {summary
                  ? perStudent(g.entries).map(({ student, rows }) => (
                      <TableRow key={student.id}>
                        <TableCell className="font-semibold text-primary">{student.name}</TableCell>
                        {showClass ? <TableCell>{student.classGroup?.name ?? "—"}</TableCell> : null}
                        <TableCell>{rows.length}</TableCell>
                        <TableCell>
                          {rows.map((r) => (
                            <div key={r.key}>
                              <strong>{lessonFull(r)}</strong>
                              {showPercent && r.absencePercent != null ? ` ${r.absencePercent}%` : ""}
                              {" — "}
                              {blockingRemainingLabel(r)}
                            </div>
                          ))}
                        </TableCell>
                        {printOne(student)}
                      </TableRow>
                    ))
                  : g.entries.map(({ student, row }) => (
                      <TableRow key={row.key}>
                        {showStudent ? (
                          <TableCell className="font-semibold text-primary">{student.name}</TableCell>
                        ) : null}
                        {showClass ? <TableCell>{student.classGroup?.name ?? "—"}</TableCell> : null}
                        <TableCell>
                          {row.lessonName}
                          {row.poolMembers.length > 0 ? (
                            <div className="text-caption text-on-surface-variant">
                              {row.poolMembers.join(", ")}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell>{teacherText(row) || "—"}</TableCell>
                        {showPercent ? <TableCell>{percentText(row)}</TableCell> : null}
                        <TableCell
                          className={row.kind === "blocked" ? "font-semibold text-attendance-absent" : ""}
                        >
                          {blockingRemainingLabel(row)}
                        </TableCell>
                        {printOne(student)}
                      </TableRow>
                    ))}
              </Table>
            </div>
          ))
        )}
      </div>
      {printing
        ? createPortal(
            <div id="blocking-report-print" className="print-sheet" dir="rtl">
              <style>{PRINT_CSS}</style>
              {printSheet()}
            </div>,
            document.body
          )
        : null}
    </Section>
  );
}
