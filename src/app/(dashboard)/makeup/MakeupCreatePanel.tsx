"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Combobox } from "@/components/ui/Combobox";
import { Select } from "@/components/ui/Input";
import { Table, TableRow, TableCell } from "@/components/ui/Table";
import { StatusPill } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { useAccess } from "@/components/auth/AccessProvider";
import { upsertMakeupExamAction } from "../actions";
import type { MakeupCatalogOption } from "./MakeupForms";

export type MakeupCreateLesson = {
  studentId: string;
  lessonId: string;
  subject: string;
  absencePercent: number;
  totalRequired: number;
  requiredExams: number;
  tier: "none" | "tier1" | "tier2" | "blocked";
  label: string;
  actionLabel: string;
  alreadyOpen: boolean;
};

export function MakeupCreatePanel({
  yearId,
  students,
  lessons,
  examDates = [],
  examPrices = [],
  defaultStudentId,
}: {
  yearId: string;
  students: { id: string; full_name: string }[];
  lessons: MakeupCreateLesson[];
  examDates?: MakeupCatalogOption[];
  examPrices?: MakeupCatalogOption[];
  defaultStudentId?: string;
}) {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [studentId, setStudentId] = useState(defaultStudentId ?? "");
  const [examDateId, setExamDateId] = useState("");
  const [examPriceId, setExamPriceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadingLessonId, setLoadingLessonId] = useState<string | null>(null);
  const [savedLessonId, setSavedLessonId] = useState<string | null>(null);

  const studentLessons = useMemo(
    () =>
      lessons
        .filter((row) => row.studentId === studentId)
        .filter(
          (row) =>
            row.alreadyOpen ||
            row.tier === "tier1" ||
            row.tier === "tier2" ||
            row.tier === "blocked"
        )
        .sort((a, b) => b.absencePercent - a.absencePercent || a.subject.localeCompare(b.subject, "he")),
    [lessons, studentId]
  );

  if (!canWrite) return null;

  const dateOptions = [
    { value: "", label: "בחרי תאריך" },
    ...examDates.map((d) => ({ value: d.id, label: d.label })),
  ];
  const priceOptions = [
    { value: "", label: "בחרי מחיר" },
    ...examPrices.map((p) => ({ value: p.id, label: p.label })),
  ];

  async function createForLesson(row: MakeupCreateLesson) {
    setError(null);
    setSavedLessonId(null);
    setLoadingLessonId(row.lessonId);
    try {
      const fd = new FormData();
      fd.set("academic_year_id", yearId);
      fd.set("student_id", row.studentId);
      fd.set("lesson_id", row.lessonId);
      fd.set("required_exams", String(row.requiredExams));
      fd.set("exam_date_id", examDateId);
      fd.set("exam_price_id", examPriceId);
      const result = await upsertMakeupExamAction(fd);
      if (result && "error" in result && result.error) {
        setError(result.error);
        alert(result.error);
        return;
      }
      setSavedLessonId(row.lessonId);
      const dateNote = examDateId ? " התאריך שנבחר נשמר." : " אפשר לבחור תאריך גם אחר כך בשורת המבחן.";
      alert(`נוצר מבחן השלמה.${dateNote}`);
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      const hebrew = /[\u0590-\u05FF]/.test(message) ? message : "שמירה נכשלה";
      setError(hebrew);
      alert(hebrew);
    } finally {
      setLoadingLessonId(null);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Combobox
        label="תלמידה"
        value={studentId}
        onChange={(v) => {
          setStudentId(v);
          setError(null);
          setSavedLessonId(null);
        }}
        options={students.map((s) => ({ value: s.id, label: s.full_name }))}
        emptyLabel="בחרי תלמידה"
      />
      <Select
        label="תאריך מבחן"
        value={examDateId}
        onChange={(e) => setExamDateId(e.target.value)}
        options={dateOptions}
      />
      {examDates.length === 0 ? (
        <p className="font-caption text-caption text-on-surface-variant">
          אין תאריכים ברשימה. הוסיפי תאריך בהגדרות → מבחני השלמה, או השאירי ריק ובחרי אחר כך בשורה.
        </p>
      ) : (
        <p className="font-caption text-caption text-on-surface-variant">
          התאריך נבחר מהרשימה בהגדרות, ונשמר עם יצירת המבחן. אפשר להשאיר ריק.
        </p>
      )}
      <Select
        label="מחיר מבחן"
        value={examPriceId}
        onChange={(e) => setExamPriceId(e.target.value)}
        options={priceOptions}
      />
      {examPrices.length === 0 ? (
        <p className="font-caption text-caption text-on-surface-variant">
          אין מחירים ברשימה. הוסיפי מחיר בהגדרות → מבחני השלמה, או השאירי ריק ובחרי אחר כך בשורה.
        </p>
      ) : null}

      {!studentId ? (
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          אחרי בחירת תלמידה יופיעו רק השיעורים הבעייתיים שלה, עם אחוז ההיעדרות והחריגות.
        </p>
      ) : studentLessons.length === 0 ? (
        <p className="font-body-sm text-body-sm text-on-surface-variant">
          אין שיעורים בעייתיים לתלמידה זו.
        </p>
      ) : (
        <Table compact headers={["שיעור", "היעדרות", "מה נדרש", "יצירה"]}>
          {studentLessons.map((row) => {
            const canCreate =
              (row.tier === "tier1" || row.tier === "tier2") &&
              row.requiredExams > 0 &&
              !row.alreadyOpen;
            return (
              <TableRow key={`${row.studentId}-${row.lessonId}`}>
                <TableCell compact className="font-semibold text-primary">
                  {row.subject}
                </TableCell>
                <TableCell compact className="font-semibold">
                  {row.totalRequired === 0 ? "אין סימון" : `${row.absencePercent}%`}
                </TableCell>
                <TableCell compact>
                  {row.alreadyOpen ? (
                    <StatusPill tone="ok">כבר נוצר מבחן</StatusPill>
                  ) : row.tier === "blocked" ? (
                    <StatusPill tone="danger">{row.label}</StatusPill>
                  ) : row.tier === "tier1" || row.tier === "tier2" ? (
                    <StatusPill tone={row.tier === "tier2" ? "danger" : "warn"}>
                      {row.actionLabel || row.label}
                    </StatusPill>
                  ) : (
                    <span className="text-on-surface-variant">אין צורך במבחן</span>
                  )}
                </TableCell>
                <TableCell compact>
                  {canCreate ? (
                    <Button
                      type="button"
                      size="sm"
                      disabled={loadingLessonId === row.lessonId}
                      variant={savedLessonId === row.lessonId ? "success" : "primary"}
                      onClick={() => createForLesson(row)}
                    >
                      {loadingLessonId === row.lessonId
                        ? "שומרת…"
                        : savedLessonId === row.lessonId
                          ? "נשמר"
                          : `צרי ${row.requiredExams} מבחן${row.requiredExams > 1 ? "ים" : ""}`}
                    </Button>
                  ) : (
                    <span className="text-on-surface-variant">—</span>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </Table>
      )}

      {error ? (
        <p className="rounded-lg bg-error-container/60 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
          {error}
        </p>
      ) : null}
    </div>
  );
}
