"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Combobox } from "@/components/ui/Combobox";
import { Select } from "@/components/ui/Input";
import { Table, TableRow, TableCell } from "@/components/ui/Table";
import { StatusPill } from "@/components/ui/PageHeader";
import { Button } from "@/components/ui/Button";
import { useAccess } from "@/components/auth/AccessProvider";
import { createMakeupExamsBatchAction, upsertMakeupExamAction } from "../actions";
import type { MakeupCatalogOption } from "./MakeupForms";

export type MakeupCreateLesson = {
  studentId: string;
  studentClassId: string | null;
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

function isCreatable(row: MakeupCreateLesson) {
  return (
    (row.tier === "tier1" || row.tier === "tier2") &&
    row.requiredExams > 0 &&
    !row.alreadyOpen
  );
}

export function MakeupCreatePanel({
  yearId,
  students,
  classes,
  lessons,
  examDates = [],
  examPrices = [],
  defaultStudentId,
  defaultClassId,
}: {
  yearId: string;
  students: { id: string; full_name: string; classId: string | null }[];
  classes: { id: string; name: string }[];
  lessons: MakeupCreateLesson[];
  examDates?: MakeupCatalogOption[];
  examPrices?: MakeupCatalogOption[];
  defaultStudentId?: string;
  defaultClassId?: string;
}) {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [mode, setMode] = useState<"student" | "class">(defaultClassId && !defaultStudentId ? "class" : "student");
  const [studentId, setStudentId] = useState(defaultStudentId ?? "");
  const [classId, setClassId] = useState(defaultClassId ?? "");
  const [examDateId, setExamDateId] = useState("");
  const [examPriceId, setExamPriceId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loadingLessonIds, setLoadingLessonIds] = useState<string[]>([]);
  const [savedLessonIds, setSavedLessonIds] = useState<string[]>([]);
  const [bulkLoading, setBulkLoading] = useState(false);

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

  const studentCreatable = studentLessons.filter(isCreatable);
  const classLessons = useMemo(
    () => lessons.filter((row) => row.studentClassId === classId),
    [lessons, classId]
  );
  const classCreatable = classLessons.filter(isCreatable);
  const classBlocked = classLessons.filter((row) => row.tier === "blocked" && !row.alreadyOpen).length;
  const classStudents = students.filter((s) => s.classId === classId).length;
  const studentName = new Map(students.map((s) => [s.id, s.full_name]));

  if (!canWrite) return null;

  const dateOptions = [
    { value: "", label: "בחרי תאריך" },
    ...examDates.map((d) => ({ value: d.id, label: d.label })),
  ];
  const priceOptions = [
    { value: "", label: "בחרי מחיר" },
    ...examPrices.map((p) => ({ value: p.id, label: p.label })),
  ];

  function hebrewError(err: unknown, fallback: string) {
    const message = err instanceof Error ? err.message : "";
    return /[\u0590-\u05FF]/.test(message) ? message : fallback;
  }

  async function createForLesson(row: MakeupCreateLesson) {
    setError(null);
    setLoadingLessonIds((ids) => (ids.includes(row.lessonId) ? ids : [...ids, row.lessonId]));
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
      setSavedLessonIds((ids) => (ids.includes(row.lessonId) ? ids : [...ids, row.lessonId]));
      router.refresh();
    } catch (err) {
      const hebrew = hebrewError(err, "שמירה נכשלה");
      setError(hebrew);
      alert(hebrew);
    } finally {
      setLoadingLessonIds((ids) => ids.filter((id) => id !== row.lessonId));
    }
  }

  async function createBatch(kind: "student" | "class") {
    const count = kind === "student" ? studentCreatable.length : classCreatable.length;
    if (count === 0) {
      const message = "אין מבחני השלמה ליצירה בבחירה הזו.";
      setError(message);
      alert(message);
      return;
    }
    const blockedNote =
      kind === "class" && classBlocked > 0
        ? ` ${classBlocked} שיעורים מעל 60% לא יקבלו מבחן, ויישארו לפנייה להנהלה.`
        : "";
    const who =
      kind === "student"
        ? "לתלמידה שנבחרה"
        : `לכל הכיתה (${classStudents} תלמידות)`;
    if (
      !confirm(
        `ליצור ${count} מבחני השלמה ${who}? מספר המבחנים לכל שיעור נקבע לפי אחוז ההיעדרות.${blockedNote} מבחן שכבר קיים לא יידרס.`
      )
    ) {
      return;
    }
    setError(null);
    setBulkLoading(true);
    try {
      const result = await createMakeupExamsBatchAction({
        yearId,
        studentId: kind === "student" ? studentId : undefined,
        classId: kind === "class" ? classId : undefined,
        examDateId,
        examPriceId,
      });
      if (result && "error" in result && result.error) {
        setError(result.error);
        alert(result.error);
        return;
      }
      const created = result && "created" in result ? Number(result.created ?? 0) : 0;
      const skippedExisting =
        result && "skippedExisting" in result ? Number(result.skippedExisting ?? 0) : 0;
      const skippedBlocked =
        result && "skippedBlocked" in result ? Number(result.skippedBlocked ?? 0) : 0;
      const dateNote = examDateId ? " התאריך שנבחר נשמר." : " אפשר לבחור תאריך אחר כך בשורת המבחן.";
      alert(
        `נוצרו ${created} מבחני השלמה.${dateNote}${
          skippedExisting ? ` ${skippedExisting} כבר היו קיימים.` : ""
        }${skippedBlocked ? ` ${skippedBlocked} מעל 60% לא נוצרו.` : ""}`
      );
      router.refresh();
    } catch (err) {
      const hebrew = hebrewError(err, "שמירה נכשלה");
      setError(hebrew);
      alert(hebrew);
    } finally {
      setBulkLoading(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant={mode === "student" ? "primary" : "outline"}
          onClick={() => {
            setMode("student");
            setError(null);
          }}
        >
          תלמידה
        </Button>
        <Button
          type="button"
          size="sm"
          variant={mode === "class" ? "primary" : "outline"}
          onClick={() => {
            setMode("class");
            setError(null);
          }}
        >
          כיתה שלמה
        </Button>
      </div>

      <p className="font-caption text-caption text-on-surface-variant">
        ביצירה לא מקלידים כמה מבחנים: המספר נקבע מההיעדרות — מעל 20% מבחן אחד, מעל 40% שני מבחנים.
        תאריך ומחיר אפשר לבחור עכשיו או אחר כך בשורה.
      </p>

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

      {mode === "student" ? (
        <>
          <Combobox
            label="תלמידה"
            value={studentId}
            onChange={(v) => {
              setStudentId(v);
              setError(null);
              setSavedLessonIds([]);
            }}
            options={students.map((s) => ({ value: s.id, label: s.full_name }))}
            emptyLabel="בחרי תלמידה"
          />

          {!studentId ? (
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              אחרי בחירת תלמידה יופיעו רק השיעורים הבעייתיים שלה. אפשר ליצור שיעור אחד, כמה במקביל, או את כולם יחד.
            </p>
          ) : studentLessons.length === 0 ? (
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              אין שיעורים בעייתיים לתלמידה זו.
            </p>
          ) : (
            <>
              {studentCreatable.length > 0 ? (
                <Button
                  type="button"
                  disabled={bulkLoading || loadingLessonIds.length > 0}
                  onClick={() => createBatch("student")}
                >
                  {bulkLoading ? "יוצרת…" : `צרי את כל המבחנים של התלמידה (${studentCreatable.length})`}
                </Button>
              ) : null}
              <Table compact headers={["שיעור", "היעדרות", "מה נדרש", "יצירה"]}>
                {studentLessons.map((row) => {
                  const canCreate = isCreatable(row);
                  const loading = loadingLessonIds.includes(row.lessonId);
                  const saved = savedLessonIds.includes(row.lessonId);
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
                            disabled={loading || bulkLoading}
                            variant={saved ? "success" : "primary"}
                            onClick={() => createForLesson(row)}
                          >
                            {loading
                              ? "שומרת…"
                              : saved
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
            </>
          )}
        </>
      ) : (
        <>
          <Combobox
            label="כיתה"
            value={classId}
            onChange={(v) => {
              setClassId(v);
              setError(null);
            }}
            options={classes.map((c) => ({ value: c.id, label: c.name }))}
            emptyLabel="בחרי כיתה"
          />
          {!classId ? (
            <p className="font-body-sm text-body-sm text-on-surface-variant">
              אחרי בחירת כיתה אפשר ליצור בבת אחת את כל מבחני ההשלמה שחסרים לתלמידות הכיתה.
            </p>
          ) : (
            <>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                בכיתה {classStudents} תלמידות. ליצירה עכשיו: {classCreatable.length} מבחנים.
                {classBlocked > 0 ? ` ${classBlocked} שיעורים מעל 60% — פנייה להנהלה, בלי יצירה.` : ""}
              </p>
              {classCreatable.length === 0 ? (
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  אין מבחני השלמה ליצירה בכיתה זו.
                </p>
              ) : (
                <>
                  <Button
                    type="button"
                    disabled={bulkLoading}
                    onClick={() => createBatch("class")}
                  >
                    {bulkLoading ? "יוצרת…" : `צרי לכל הכיתה (${classCreatable.length})`}
                  </Button>
                  <Table compact headers={["תלמידה", "שיעור", "היעדרות", "מה נדרש"]}>
                    {classCreatable
                      .slice()
                      .sort(
                        (a, b) =>
                          (studentName.get(a.studentId) ?? "").localeCompare(
                            studentName.get(b.studentId) ?? "",
                            "he"
                          ) || b.absencePercent - a.absencePercent
                      )
                      .map((row) => (
                        <TableRow key={`class-${row.studentId}-${row.lessonId}`}>
                          <TableCell compact className="font-semibold text-primary">
                            {studentName.get(row.studentId) ?? "תלמידה"}
                          </TableCell>
                          <TableCell compact>{row.subject}</TableCell>
                          <TableCell compact className="font-semibold">
                            {row.absencePercent}%
                          </TableCell>
                          <TableCell compact>
                            <StatusPill tone={row.tier === "tier2" ? "danger" : "warn"}>
                              {row.actionLabel || row.label}
                            </StatusPill>
                          </TableCell>
                        </TableRow>
                      ))}
                  </Table>
                </>
              )}
            </>
          )}
        </>
      )}

      {error ? (
        <p className="rounded-lg bg-error-container/60 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
          {error}
        </p>
      ) : null}
    </div>
  );
}
