"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Combobox } from "@/components/ui/Combobox";
import { Input, Select } from "@/components/ui/Input";
import { DAY_OF_WEEK_LABELS, BILLING_TYPE_LABELS } from "@/lib/constants";
import { createLessonAction, updateLessonAction } from "../actions";
import { describeAudienceScope } from "@/lib/validation";
import {
  formatLessonHours,
  isAfternoonLesson,
  lessonHourSelectOptions,
  MAX_AFTERNOON_PERIODS,
  MAX_NUMBERED_LESSON,
} from "@/lib/lessons/hours";
import {
  formatSalaryAssignment,
  salaryAssignmentEntries,
  salarySearchKeywords,
  type SalaryDisplayFields,
} from "@/lib/teachers/salary-display";
import type { ActivityRange, AttendanceRule } from "@/types/database";
import { Icon } from "@/components/ui/Icon";
import { MultiSelect } from "@/components/ui/MultiSelect";
import { SearchMultiSelect } from "@/components/ui/SearchMultiSelect";
import { HebrewDateRangePicker } from "@/components/ui/HebrewDateRangePicker";
import {
  FLEXIBLE_RANGE_FORM_VALUE,
  isFlexibleActivityRange,
} from "@/lib/lessons/flexible-range";
import {
  formatWeeklySlotsLabel,
  type WeeklySlot,
} from "@/lib/lessons/weekly-slots";

export type LessonFormTeacher = {
  id: string;
  full_name: string;
  salaryAssignments: SalaryDisplayFields[];
};

export type LessonAudienceKind = "catalog" | "psychology" | "named";

export type LessonFormDraft = {
  id: string;
  lessonName: string;
  subjectName: string;
  teacherId: string;
  billingType: "mandatory" | "specialization";
  forPsychology: boolean;
  /** How the lesson picks its roster. Named = only the student list. */
  audienceKind?: LessonAudienceKind;
  gradeIds: string[];
  classIds: string[];
  trackIds: string[];
  specializationIds: string[];
  wholeGrade: boolean;
  namedStudentIds?: string[];
  weeklySlots: WeeklySlot[];
  /** 1 = every week, 2 = every other week */
  repeatEveryWeeks: 1 | 2;
  dayOfWeek: number;
  lessonNumber: number;
  periodCount: number;
  activityRangeId: string;
  attendanceRuleId: string;
};

export interface LessonsFormProps {
  yearId: string;
  teachers: LessonFormTeacher[];
  grades: { id: string; name: string }[];
  classes: { id: string; name: string; grade_id: string }[];
  tracks: { id: string; name: string }[];
  specializations: { id: string; name: string }[];
  ranges: ActivityRange[];
  rules: AttendanceRule[];
  subjects: { id: string; name: string }[];
  /** Active-year students for the optional named roster under audience. */
  students?: { id: string; full_name: string }[];
  initial?: LessonFormDraft | null;
  cancelHref?: string;
  onCreated?: () => void;
  onCancel?: () => void;
  /** Some meetings already have marks. Audience may change with a confirm; marks stay. Existing day and start hour stay. */
  attendanceRecorded?: boolean;
}

export function LessonsForm({
  yearId,
  teachers,
  grades,
  classes,
  tracks,
  specializations,
  ranges,
  rules,
  subjects,
  students = [],
  initial,
  cancelHref,
  onCreated,
  onCancel,
  attendanceRecorded = false,
}: LessonsFormProps) {
  const editing = Boolean(initial?.id);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [formEpoch, setFormEpoch] = useState(0);
  const [billingType, setBillingType] = useState<"mandatory" | "specialization">(
    initial?.billingType ?? "mandatory"
  );
  const [audienceKind, setAudienceKind] = useState<LessonAudienceKind>(() => {
    if (initial?.audienceKind) return initial.audienceKind;
    if (initial?.forPsychology) return "psychology";
    if (
      initial &&
      initial.gradeIds.length === 0 &&
      initial.classIds.length === 0 &&
      initial.trackIds.length === 0 &&
      initial.specializationIds.length === 0
    ) {
      return "named";
    }
    return "catalog";
  });
  const [forPsychology, setForPsychology] = useState(
    initial?.forPsychology ?? audienceKind === "psychology"
  );
  const [gradeIds, setGradeIds] = useState<string[]>(initial?.gradeIds ?? []);
  const [classIds, setClassIds] = useState<string[]>(initial?.classIds ?? []);
  const [trackIds, setTrackIds] = useState<string[]>(initial?.trackIds ?? []);
  const [specializationIds, setSpecializationIds] = useState<string[]>(
    initial?.specializationIds ?? []
  );
  const [wholeGrade, setWholeGrade] = useState(initial?.wholeGrade ?? false);
  const [namedStudentIds, setNamedStudentIds] = useState<string[]>(
    initial?.namedStudentIds ?? []
  );
  const savedWeeklySlots: WeeklySlot[] = initial?.weeklySlots?.length
    ? initial.weeklySlots
    : [
        {
          dayOfWeek: initial?.dayOfWeek ?? 0,
          lessonNumber: initial?.lessonNumber ?? 1,
          periodCount: initial?.periodCount ?? 1,
        },
      ];
  const [weeklySlots, setWeeklySlots] = useState<WeeklySlot[]>(savedWeeklySlots);
  const [repeatEveryWeeks, setRepeatEveryWeeks] = useState<1 | 2>(
    initial?.repeatEveryWeeks === 2 ? 2 : 1
  );
  const [assignmentKey, setAssignmentKey] = useState(() => {
    if (!initial?.teacherId) return "";
    const teacher = teachers.find((t) => t.id === initial.teacherId);
    if (teacher && teacher.salaryAssignments.length > 0) return `${initial.teacherId}::0`;
    return `${initial.teacherId}::`;
  });
  const [subjectName, setSubjectName] = useState(initial?.subjectName ?? "");
  const skipSalarySubject = useRef(Boolean(initial));
  const subjectListId = useId();
  const initialRange = ranges.find((r) => r.id === initial?.activityRangeId);
  const defaultNamedRangeId =
    ranges.find((r) => r.range_type === "annual" && !isFlexibleActivityRange(r))?.id ??
    ranges.find((r) => !isFlexibleActivityRange(r))?.id ??
    "";
  const [rangeChoice, setRangeChoice] = useState(() =>
    isFlexibleActivityRange(initialRange)
      ? FLEXIBLE_RANGE_FORM_VALUE
      : (initial?.activityRangeId ?? defaultNamedRangeId)
  );
  const namedRanges = useMemo(
    () => ranges.filter((r) => !isFlexibleActivityRange(r)),
    [ranges]
  );
  const flexibleDefaults = isFlexibleActivityRange(initialRange)
    ? { start: initialRange?.start_date, end: initialRange?.end_date }
    : { start: undefined, end: undefined };

  const filteredClasses = useMemo(() => {
    const base =
      gradeIds.length === 0
        ? classes
        : classes.filter((c) => gradeIds.includes(c.grade_id));
    const byId = new Map(base.map((c) => [c.id, c]));
    // Keep already-selected classes visible even if grade filter would hide them.
    for (const id of classIds) {
      if (byId.has(id)) continue;
      const cls = classes.find((c) => c.id === id);
      if (cls) byId.set(cls.id, cls);
    }
    return [...byId.values()];
  }, [classes, gradeIds, classIds]);

  const assignmentOptions = useMemo(
    () =>
      teachers.flatMap((t) => {
        if (t.salaryAssignments.length === 0) {
          return [
            {
              value: `${t.id}::`,
              label: t.full_name,
              description: "אין שיבוצי שכר",
              keywords: t.full_name,
            },
          ];
        }
        return t.salaryAssignments.map((a, i) => ({
          value: `${t.id}::${i}`,
          label: t.full_name,
          description: formatSalaryAssignment(a),
          selectedLabel: a.subject ? `${t.full_name} · ${a.subject}` : t.full_name,
          keywords: `${t.full_name} ${salarySearchKeywords([a])}`,
        }));
      }),
    [teachers]
  );

  const picked = useMemo(() => {
    if (!assignmentKey) return null;
    const sep = assignmentKey.indexOf("::");
    if (sep < 0) return null;
    const teacherId = assignmentKey.slice(0, sep);
    const indexRaw = assignmentKey.slice(sep + 2);
    const teacher = teachers.find((t) => t.id === teacherId) ?? null;
    if (!teacher) return null;
    const index = indexRaw === "" ? null : Number(indexRaw);
    const selectedAssignment =
      index != null && Number.isFinite(index) ? (teacher.salaryAssignments[index] ?? null) : null;
    return { teacher, teacherId, index, selectedAssignment };
  }, [assignmentKey, teachers]);

  const teacherId = picked?.teacherId ?? "";
  const teacherSalary = picked?.teacher.salaryAssignments ?? [];
  const selectedAssignment = picked?.selectedAssignment ?? null;

  useEffect(() => {
    if (skipSalarySubject.current) {
      skipSalarySubject.current = false;
      return;
    }
    const fromSalary = selectedAssignment?.subject?.trim() ?? "";
    if (fromSalary) setSubjectName(fromSalary);
  }, [assignmentKey, selectedAssignment?.subject]);

  const gradeNames = grades.filter((g) => gradeIds.includes(g.id)).map((g) => g.name);
  const classNames = classes.filter((c) => classIds.includes(c.id)).map((c) => c.name);
  const trackNames = tracks.filter((t) => trackIds.includes(t.id)).map((t) => t.name);
  const specializationNames = specializations
    .filter((s) => specializationIds.includes(s.id))
    .map((s) => s.name);

  const audienceSummary =
    audienceKind === "named"
      ? namedStudentIds.length > 0
        ? `שיעור לתלמידות שנבחרו בשם (${namedStudentIds.length})`
        : "שיעור לתלמידות שנבחרות בשם"
      : audienceKind === "psychology"
        ? "ישויכו תלמידות המסומנות כפסיכולוגיה באחת השכבות שנבחרו."
        : describeAudienceScope({
            billing_type: billingType,
            gradeNames,
            classNames,
            trackNames,
            specializationNames,
            forPsychology,
            wholeGrade,
          });

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setError(null);
    setLoading(true);
    try {
      const fd = new FormData(form);
      fd.set("academic_year_id", yearId);
      fd.set("audience_kind", audienceKind);
      fd.set(
        "billing_type",
        audienceKind === "named" || audienceKind === "psychology" ? "mandatory" : billingType
      );
      if (!teacherId) {
        setError("יש לבחור מורה ושיבוץ");
        setLoading(false);
        return;
      }
      if (audienceKind === "named") {
        if (namedStudentIds.length === 0) {
          setError("יש לבחור לפחות תלמידה אחת לשיעור");
          setLoading(false);
          return;
        }
      } else if (gradeIds.length === 0) {
        setError("יש לבחור לפחות שכבה אחת");
        setLoading(false);
        return;
      } else if (
        audienceKind === "catalog" &&
        billingType === "mandatory" &&
        !wholeGrade &&
        classIds.length === 0 &&
        trackIds.length === 0 &&
        specializationIds.length === 0
      ) {
        setError(
          "בחרי כיתה או מסלול, או סמני «כל התלמידות בשכבות שנבחרו». בלי זה השיעור נפתח לכל הבנות בשכבות."
        );
        setLoading(false);
        return;
      }
      if (gradeIds[0]) fd.set("grade_id", gradeIds[0]);
      else fd.set("grade_id", "");
      const putIds = (name: string, values: string[]) => {
        fd.delete(name);
        for (const value of values) fd.append(name, value);
      };
      putIds("grade_ids", audienceKind === "named" ? [] : gradeIds);
      putIds("class_ids", audienceKind === "catalog" && !forPsychology ? classIds : []);
      putIds("track_ids", audienceKind === "catalog" && !forPsychology ? trackIds : []);
      putIds(
        "specialization_ids",
        audienceKind === "catalog" ? specializationIds : []
      );
      putIds("named_student_ids", namedStudentIds);
      putIds(
        "slot_day_of_week",
        weeklySlots.map((slot) => String(slot.dayOfWeek))
      );
      putIds(
        "slot_lesson_number",
        weeklySlots.map((slot) => String(slot.lessonNumber))
      );
      putIds(
        "slot_period_count",
        weeklySlots.map((slot) => String(slot.periodCount))
      );
      fd.set("repeat_every_weeks", String(repeatEveryWeeks));
      const classWins =
        classIds.length > 0 || trackIds.length > 0 || specializationIds.length > 0;
      if (audienceKind === "catalog" && wholeGrade && !classWins) fd.set("whole_grade", "1");
      if (audienceKind === "psychology" || (audienceKind === "catalog" && forPsychology)) {
        fd.set("for_psychology", "1");
        fd.set("class_id", "");
        fd.set("track_id", "");
        fd.set("specialization_id", "");
      } else if (audienceKind === "named") {
        fd.set("for_psychology", "");
        fd.set("class_id", "");
        fd.set("track_id", "");
        fd.set("specialization_id", "");
      } else if (billingType === "specialization") {
        fd.set("class_id", "");
        fd.set("track_id", "");
        fd.set("for_psychology", "");
      } else {
        fd.set("for_psychology", "");
      }

      if (attendanceRecorded) {
        fd.set("repeat_every_weeks", String(initial?.repeatEveryWeeks === 2 ? 2 : 1));
      }
      if (editing && attendanceRecorded && initial) {
        const sameIds = (a: string[], b: string[]) =>
          [...a].sort().join("|") === [...b].sort().join("|");
        const initialKind =
          initial.audienceKind ??
          (initial.forPsychology ? "psychology" : "catalog");
        const audienceDirty =
          audienceKind !== initialKind ||
          Boolean(forPsychology) !== Boolean(initial.forPsychology) ||
          billingType !== initial.billingType ||
          !sameIds(gradeIds, initial.gradeIds) ||
          !sameIds(classIds, initial.classIds) ||
          !sameIds(trackIds, initial.trackIds) ||
          !sameIds(specializationIds, initial.specializationIds) ||
          Boolean(wholeGrade) !== Boolean(initial.wholeGrade) ||
          (audienceKind === "named" &&
            !sameIds(namedStudentIds, initial.namedStudentIds ?? []));
        if (audienceDirty) {
          const ok = window.confirm(
            "יש כבר נוכחות בשיעור. שינוי קהל היעד לא מוחק סימונים.\n\nשיוך אוטומטי של תלמידות שלא מתאימות לקהל החדש ייסגר. תלמידות שמתאימות ישויכו מהיום. להמשיך?"
          );
          if (!ok) {
            setLoading(false);
            return;
          }
        }
        const dayChanged = savedWeeklySlots.some(
          (slot, index) => weeklySlots[index] && weeklySlots[index].dayOfWeek !== slot.dayOfWeek
        );
        if (dayChanged) {
          const ok = window.confirm(
            "שינוי היום יעביר את המפגשים של השיעור, כולל סימוני הנוכחות, לאותו שבוע ביום החדש. לא מוחקים סימונים. להמשיך?"
          );
          if (!ok) {
            setLoading(false);
            return;
          }
        }
      }
      if (editing) fd.set("lesson_id", initial!.id);
      const result = editing ? await updateLessonAction(fd) : await createLessonAction(fd);

      if (result && "error" in result && result.error) {
        setError(result.error);
        return;
      }

      if (editing) {
        if (cancelHref) router.push(cancelHref, { scroll: false });
        else router.refresh();
        onCreated?.();
        return;
      }

      form.reset();
      setAudienceKind("catalog");
      setBillingType("mandatory");
      setForPsychology(false);
      setGradeIds([]);
      setClassIds([]);
      setTrackIds([]);
      setSpecializationIds([]);
      setWholeGrade(false);
      setNamedStudentIds([]);
      setWeeklySlots([{ dayOfWeek: 0, lessonNumber: 1, periodCount: 1 }]);
      setRepeatEveryWeeks(1);
      setAssignmentKey("");
      setSubjectName("");
      setRangeChoice("");
      setFormEpoch((n) => n + 1);
      onCreated?.();
      router.refresh();
    } catch (err) {
      const raw = err instanceof Error ? err.message : "";
      setError(/[\u0590-\u05FF]/.test(raw) ? raw : "שמירה נכשלה. השיעור לא נשמר.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form key={`${initial?.id ?? "new"}-${formEpoch}`} onSubmit={handleSubmit} className="flex flex-col gap-6">
      {error && (
        <p className="rounded-lg bg-error-container/60 px-4 py-3 font-body-lg text-body-lg text-on-error-container" role="alert">
          {error}
        </p>
      )}
      <div>
        <p className="mb-3 font-headline-md text-headline-md text-primary">מורה ושיעור</p>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
          <div className="flex flex-col gap-4 lg:col-span-5">
            {editing ? <input type="hidden" name="lesson_id" value={initial!.id} /> : null}
            <input type="hidden" name="teacher_id" value={teacherId} />
            <Combobox
              fieldSize="lg"
              label="מורה ושיבוץ שכר"
              value={assignmentKey}
              onChange={setAssignmentKey}
              options={assignmentOptions}
              emptyLabel="בחרי מורה ושיבוץ"
              placeholder="הקלידי שם מורה, מקצוע או מסלול…"
              maxSuggestions={40}
            />
            <Input
              fieldSize="lg"
              label="שם מקצוע"
              name="subject_name"
              required
              list={subjectListId}
              value={subjectName}
              onChange={(e) => setSubjectName(e.target.value)}
              placeholder="למשל בישול"
            />
            <datalist id={subjectListId}>
              {subjects.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
            <Input
              fieldSize="lg"
              label="שם השיעור"
              name="lesson_name"
              required
              defaultValue={initial?.lessonName ?? ""}
              placeholder="למשל בישול — קבוצה א"
            />
            <p className="font-body-md text-body-md text-on-surface-variant">
              כל שיעור נספר לבד בנוכחות, גם אם יש כמה שיעורים באותו שם. קיבוץ לנוכחות אחת נעשה ידנית ביומן השיעורים.
            </p>
          </div>
          <div className="min-w-0 lg:col-span-7">
            {!picked ? (
              <div className="rounded-lg border border-dashed border-outline-variant/50 bg-surface-container-low/60 px-4 py-5">
                <p className="font-title-lg text-title-lg text-on-surface">שיבוץ נבחר</p>
                <p className="mt-2 font-body-md text-body-md text-on-surface-variant">
                  בחרי מורה ואת השיבוץ הספציפי שלה. הפרטים יופיעו כאן בצד, כדי לעזור למלא את
                  השיעור.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="rounded-lg border border-secondary/30 bg-secondary-container/40 p-4">
                  <p className="font-title-lg text-title-lg text-primary">
                    השיבוץ שנבחר · {picked.teacher.full_name}
                  </p>
                  {selectedAssignment ? (
                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                      {salaryAssignmentEntries(selectedAssignment).map((item) => (
                        <div key={item.label} className="min-w-0">
                          <dt className="font-body-md text-body-md text-on-surface-variant">
                            {item.label}
                          </dt>
                          <dd className="break-words font-body-lg text-body-lg text-on-surface">
                            {item.value}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="mt-2 font-body-md text-body-md text-on-surface-variant">
                      אין שיבוצי שכר מיובאים למורה זו.
                    </p>
                  )}
                </div>
                {teacherSalary.length > 1 && (
                  <div>
                    <p className="mb-2 font-body-md text-body-md text-on-surface-variant">
                      כל השיבוצים של {picked.teacher.full_name} — לחצי כדי לבחור שיבוץ אחר
                    </p>
                    <ul className="flex flex-col gap-1.5">
                      {teacherSalary.map((row, i) => {
                        const active = picked.index === i;
                        return (
                          <li key={`${row.subject}-${row.track}-${i}`}>
                            <button
                              type="button"
                              onClick={() => setAssignmentKey(`${picked.teacherId}::${i}`)}
                              className={
                                active
                                  ? "w-full rounded-md border border-secondary bg-secondary-container/50 px-4 py-3 text-right"
                                  : "w-full rounded-md border border-outline-variant/40 bg-surface-container-lowest px-4 py-3 text-right hover:border-secondary/40"
                              }
                            >
                              <span className="block font-title-lg text-title-lg text-primary">
                                {row.subject || "שיבוץ"}
                                {active ? " · נבחר" : ""}
                              </span>
                              <span className="mt-1 block break-words font-body-md text-body-md text-on-surface-variant">
                                {formatSalaryAssignment(row)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <div>
        <p className="mb-3 font-headline-md text-headline-md text-primary">קהל יעד</p>
        {attendanceRecorded ? (
          <p className="mb-3 rounded-lg bg-surface-container-low px-4 py-3 font-body-md text-body-md text-on-surface-variant">
            יש נוכחות בשיעור. אפשר לשנות קהל יעד — הסימונים נשארים. שיוך אוטומטי של תלמידות שלא מתאימות לקהל החדש ייסגר. לפני השמירה תופיע אזהרה לאישור.
          </p>
        ) : null}
        <fieldset className="min-w-0 border-0 p-0">
        <div
          className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-3"
          role="radiogroup"
          aria-label="סוג קהל יעד"
        >
          {(
            [
              {
                value: "catalog" as const,
                title: "לפי שכבה / כיתה",
                hint: "שיוך אוטומטי לפי שכבה, כיתה, מסלול או התמחות",
              },
              {
                value: "psychology" as const,
                title: "לפי פסיכולוגיה",
                hint: "תלמידות שמסומנות כפסיכולוגיה בשכבות שנבחרו",
              },
              {
                value: "named" as const,
                title: "תלמידות בשם",
                hint: "בלי כיתה — בוחרות תלמידות מהרשימה והשיעור נוצר להן",
              },
            ] as const
          ).map((opt) => {
            const active = audienceKind === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setAudienceKind(opt.value);
                  if (opt.value === "psychology") {
                    setBillingType("mandatory");
                    setForPsychology(true);
                    setClassIds([]);
                    setTrackIds([]);
                    setSpecializationIds([]);
                    setWholeGrade(false);
                  } else if (opt.value === "named") {
                    setBillingType("mandatory");
                    setForPsychology(false);
                    setGradeIds([]);
                    setClassIds([]);
                    setTrackIds([]);
                    setSpecializationIds([]);
                    setWholeGrade(false);
                  } else {
                    setForPsychology(false);
                  }
                }}
                className={`rounded-xl border px-4 py-3 text-right transition ${
                  active
                    ? "border-primary bg-primary/5 text-primary"
                    : "border-outline-variant/60 bg-surface text-on-surface hover:border-outline"
                }`}
              >
                <span className="block font-title-lg text-title-lg">{opt.title}</span>
                <span className="mt-1 block font-caption text-caption text-on-surface-variant">
                  {opt.hint}
                </span>
              </button>
            );
          })}
        </div>

        {audienceKind === "named" ? (
          <div className="rounded-xl border border-primary/20 bg-surface-container-low/60 p-4">
            <SearchMultiSelect
              label="תלמידות לשיעור"
              values={namedStudentIds}
              onChange={setNamedStudentIds}
              options={students.map((s) => ({ value: s.id, label: s.full_name }))}
              placeholder="הקלידי שמות תלמידות…"
            />
            <p className="mt-2 font-caption text-caption text-on-surface-variant">
              בוחרות כאן את כל התלמידות של השיעור. נוצר שיעור רגיל עם שיוך ידני לכל אחת — בלי שכבה
              או כיתה.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="sm:col-span-2 xl:col-span-4">
                <MultiSelect
                  fieldSize="lg"
                  label="שכבות"
                  name="grade_ids"
                  values={gradeIds}
                  onChange={(next) => {
                    setGradeIds(next);
                    setClassIds((prev) =>
                      prev.filter((id) => {
                        const cls = classes.find((c) => c.id === id);
                        return cls ? next.includes(cls.grade_id) : false;
                      })
                    );
                  }}
                  options={grades.map((g) => ({ value: g.id, label: g.name }))}
                  hint="אפשר כמה שכבות. תלמידה תשויך אם היא באחת מהן (ובנוסף עומדת בשאר התנאים)."
                />
              </div>
              {audienceKind === "psychology" ? null : (
                <Select
                  fieldSize="lg"
                  label="סוג שיעור"
                  name="billing_type_ui"
                  required
                  value={billingType}
                  onChange={(e) =>
                    setBillingType(e.target.value as "mandatory" | "specialization")
                  }
                  options={Object.entries(BILLING_TYPE_LABELS).map(([v, l]) => ({
                    value: v,
                    label: l,
                  }))}
                />
              )}
              {audienceKind === "psychology" ? null : billingType === "specialization" ? (
                <div className="sm:col-span-2 xl:col-span-3">
                  <MultiSelect
                    fieldSize="lg"
                    label="התמחויות"
                    name="specialization_ids"
                    values={specializationIds}
                    onChange={setSpecializationIds}
                    options={specializations.map((s) => ({ value: s.id, label: s.name }))}
                    hint="תלמידה תשויך אם היא באחת השכבות שנבחרו וגם יש לה אחת מההתמחויות (ראשית או נוספת)."
                  />
                </div>
              ) : (
                <>
                  <label className="flex items-center gap-3 font-title-lg text-title-lg text-on-surface sm:col-span-2 xl:col-span-4">
                    <input
                      type="checkbox"
                      checked={wholeGrade}
                      onChange={(e) => {
                        setWholeGrade(e.target.checked);
                        if (e.target.checked) {
                          setClassIds([]);
                          setTrackIds([]);
                          setSpecializationIds([]);
                        }
                      }}
                      className="h-5 w-5 rounded border-outline-variant"
                    />
                    כל התלמידות בשכבות שנבחרו (בלי כיתה)
                  </label>
                  {!wholeGrade && (
                    <>
                      <MultiSelect
                        fieldSize="lg"
                        label="כיתות"
                        name="class_ids"
                        values={classIds}
                        onChange={setClassIds}
                        options={filteredClasses.map((c) => {
                          const gName = grades.find((g) => g.id === c.grade_id)?.name;
                          return {
                            value: c.id,
                            label: gradeIds.length > 1 && gName ? `${gName} · ${c.name}` : c.name,
                          };
                        })}
                        hint="אופציונלי. אם נבחר — חייבת להיות באחת הכיתות."
                      />
                      <MultiSelect
                        fieldSize="lg"
                        label="מסלולים"
                        name="track_ids"
                        values={trackIds}
                        onChange={setTrackIds}
                        options={tracks.map((t) => ({ value: t.id, label: t.name }))}
                        hint="אופציונלי. אם נבחר — חייבת להיות באחד המסלולים."
                      />
                      <div className="sm:col-span-2 xl:col-span-2">
                        <MultiSelect
                          fieldSize="lg"
                          label="התמחויות (רשות)"
                          name="specialization_ids"
                          values={specializationIds}
                          onChange={setSpecializationIds}
                          options={specializations.map((s) => ({ value: s.id, label: s.name }))}
                          hint="אופציונלי. אם נבחר — חייבת להיות עם אחת מההתמחויות."
                        />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
            <p className="mt-3 rounded-lg bg-surface-container-low px-4 py-3 font-body-md text-body-md text-on-surface-variant">
              {audienceSummary}
            </p>
            <div className="mt-4 rounded-xl border border-dashed border-outline-variant/50 bg-surface-container-low/50 p-4">
              <SearchMultiSelect
                label="תלמידות ספציפיות (רשות)"
                values={namedStudentIds}
                onChange={setNamedStudentIds}
                options={students.map((s) => ({ value: s.id, label: s.full_name }))}
                placeholder="הקלידי שמות תלמידות…"
              />
              <p className="mt-2 font-caption text-caption text-on-surface-variant">
                בנוסף לקהל למעלה — אפשר לבחור כאן תלמידות בשמות. הן ישויכו לשיעור ידנית גם אם אינן
                בכיתה או בהתמחות של השיעור.
              </p>
            </div>
          </>
        )}
        </fieldset>
      </div>

      <div>
        <p className="mb-3 font-headline-md text-headline-md text-primary">לוח זמנים ונוכחות</p>
        <div className="mb-4 space-y-3">
          <p className="font-body-md text-body-md text-on-surface-variant">
            אפשר כמה מפגשים בשבוע לאותו שיעור (למשל ראשון שיעורים 6–7 ורביעי שיעור 3). כל מפגש
            יוצר מופעי נוכחות נפרדים תחת אותו שיעור.
          </p>
          {attendanceRecorded ? (
            <p className="rounded-lg bg-surface-container-low px-4 py-3 font-body-md text-body-md text-on-surface-variant">
              אפשר לשנות יום, להוסיף יום או שעות, וגם להאריך את טווח הפעילות. שינוי יום מעביר את המפגשים עם הסימונים לאותו שבוע ביום החדש. שעת ההתחלה והתדירות נשארות. טווח חדש חייב לכלול כל מפגש שסומן. שעה חדשה ביום שכבר סומן מקבלת את אותו סימון.
            </p>
          ) : null}
          <fieldset className="min-w-0 space-y-3 border-0 p-0">
          <Select
            fieldSize="lg"
            label="תדירות"
            name="repeat_every_weeks"
            required
            disabled={attendanceRecorded}
            value={String(repeatEveryWeeks)}
            onChange={(e) =>
              setRepeatEveryWeeks(e.target.value === "2" ? 2 : 1)
            }
            options={[
              { value: "1", label: "כל שבוע" },
              { value: "2", label: "פעם בשבועיים" },
            ]}
          />
          {repeatEveryWeeks === 2 && (
            <p className="rounded-lg border border-secondary/25 bg-secondary/5 px-3 py-2 font-caption text-caption text-on-surface-variant">
              המופע הראשון הוא היום הראשון שמתאים בטווח הפעילות, ואז כל שבועיים. אפשר לכוון את
              תאריך ההתחלה של הטווח (או טווח גמיש) כדי לבחור באיזה שבוע מתחילים.
            </p>
          )}
          {weeklySlots.map((slot, index) => {
            const slotLocked = attendanceRecorded && index < savedWeeklySlots.length;
            const maxCount = isAfternoonLesson(slot.lessonNumber)
              ? MAX_AFTERNOON_PERIODS
              : MAX_NUMBERED_LESSON;
            const minCount = slotLocked
              ? Math.min(maxCount, Math.max(1, savedWeeklySlots[index]?.periodCount ?? 1))
              : 1;
            return (
            <div
              key={`slot-${index}`}
              className="grid grid-cols-1 gap-3 rounded-xl border border-outline-variant/40 bg-surface-container-low/40 p-3 sm:grid-cols-2 xl:grid-cols-4"
            >
              <Select
                fieldSize="lg"
                label={index === 0 ? "יום בשבוע" : `יום נוסף ${index + 1}`}
                id={`slot_day_of_week_${index}`}
                name="slot_day_of_week"
                required
                value={String(slot.dayOfWeek)}
                onChange={(e) => {
                  const dayOfWeek = Number(e.target.value);
                  setWeeklySlots((prev) =>
                    prev.map((s, i) => (i === index ? { ...s, dayOfWeek } : s))
                  );
                }}
                options={DAY_OF_WEEK_LABELS.map((l, i) => ({ value: String(i), label: l }))}
              />
              <Select
                fieldSize="lg"
                label="שעת התחלה"
                id={`slot_lesson_number_${index}`}
                name="slot_lesson_number"
                required
                disabled={slotLocked}
                value={String(slot.lessonNumber)}
                onChange={(e) => {
                  const lessonNumber = Number(e.target.value);
                  setWeeklySlots((prev) =>
                    prev.map((s, i) => {
                      if (i !== index) return s;
                      const afternoon = isAfternoonLesson(lessonNumber);
                      const maxPeriods = afternoon ? MAX_AFTERNOON_PERIODS : MAX_NUMBERED_LESSON;
                      return {
                        ...s,
                        lessonNumber,
                        periodCount: Math.min(Math.max(1, s.periodCount), maxPeriods),
                      };
                    })
                  );
                }}
                options={lessonHourSelectOptions()}
              />
              <div>
              <Select
                fieldSize="lg"
                label="מספר שעות רצופות"
                id={`slot_period_count_${index}`}
                name="slot_period_count"
                required
                value={String(slot.periodCount)}
                onChange={(e) => {
                  const periodCount = Number(e.target.value);
                  setWeeklySlots((prev) =>
                    prev.map((s, i) => (i === index ? { ...s, periodCount } : s))
                  );
                }}
                options={Array.from({ length: maxCount - minCount + 1 }, (_, i) => {
                  const count = minCount + i;
                  return {
                    value: String(count),
                    label: count === 1 ? "שעה אחת" : `${count} שעות`,
                  };
                })}
              />
              <p className="mt-1 font-caption text-caption text-on-surface-variant">
                {slotLocked
                  ? "אפשר לשנות את היום ולהוסיף שעות. שינוי היום מעביר את המפגשים עם הסימונים. שעת ההתחלה נשארת. שעה חדשה ביום שכבר סומן מקבלת את אותו סימון."
                  : isAfternoonLesson(slot.lessonNumber)
                    ? "גם באחר הצהריים: כל שעה היא מפגש נוכחות נפרד באותו יום."
                    : "כל שעה היא מפגש נוכחות נפרד. שלוש שעות = שלושה מפגשים באותו יום."}
              </p>
              </div>
              <div className="flex items-end">
                {slotLocked ? (
                  <p className="pb-2 font-caption text-caption text-on-surface-variant">
                    שעת ההתחלה נשארת
                  </p>
                ) : weeklySlots.length > 1 ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={() =>
                      setWeeklySlots((prev) => prev.filter((_, i) => i !== index))
                    }
                  >
                    הסרת מפגש
                  </Button>
                ) : (
                  <p className="pb-2 font-caption text-caption text-on-surface-variant">
                    מפגש ראשון
                  </p>
                )}
              </div>
            </div>
            );
          })}
          {weeklySlots.length < 7 && (
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                const used = new Set(weeklySlots.map((s) => s.dayOfWeek));
                let nextDay = 0;
                while (used.has(nextDay) && nextDay < 6) nextDay += 1;
                if (used.has(nextDay)) return;
                setWeeklySlots((prev) => [
                  ...prev,
                  { dayOfWeek: nextDay, lessonNumber: 1, periodCount: 1 },
                ]);
              }}
            >
              <Icon name="add" className="text-[18px]" />
              הוסיפי יום נוסף בשבוע
            </Button>
          )}
          </fieldset>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Combobox
            fieldSize="lg"
            label="טווח פעילות"
            name="activity_range_id"
            required
            value={rangeChoice}
            onChange={setRangeChoice}
            maxSuggestions={Math.max(12, namedRanges.length + 1)}
            options={[
              {
                value: FLEXIBLE_RANGE_FORM_VALUE,
                label: "גמישה",
                description: "בחירת טווח תאריכים בלוח",
              },
              ...namedRanges.map((r) => ({ value: r.id, label: r.name })),
            ]}
            emptyLabel="בחרי טווח"
          />
          <Combobox
            fieldSize="lg"
            label="כלל נוכחות"
            name="attendance_rule_id"
            required
            defaultValue={initial?.attendanceRuleId ?? ""}
            options={rules.map((r) => ({
              value: r.id,
              label: `${r.name} (${r.max_allowed_absence_percent}%)`,
            }))}
            emptyLabel="בחרי כלל"
          />
        </div>
        {attendanceRecorded ? (
          <p className="mt-3 font-caption text-caption text-on-surface-variant">
            אפשר לבחור טווח ארוך יותר או טווח גמיש. המפגשים החדשים נוצרים בטווח, והנוכחות שכבר סומנה נשארת. טווח שמשאיר מפגש מסומן בחוץ לא נשמר.
          </p>
        ) : null}
        {rangeChoice === FLEXIBLE_RANGE_FORM_VALUE && (
          <div className="mt-4 rounded-xl border border-outline-variant/40 bg-surface-container-low/60 p-4">
            <p className="mb-3 font-label-md text-label-md text-primary">טווח גמיש</p>
            <p className="mb-3 font-caption text-caption text-on-surface-variant">
              בחרי חודש ושנת לימודים בלוח, ואז תאריך התחלה ותאריך סיום. התאריכים עבריים.
              אלול שלפני ראש השנה פותח את השנה החדשה. ליום אחד — לחצי פעמיים על אותו תאריך,
              או «יום אחד בלבד».
            </p>
            <HebrewDateRangePicker
              key={`${formEpoch}-${flexibleDefaults.start ?? ""}-${flexibleDefaults.end ?? ""}`}
              startName="flexible_start_date"
              endName="flexible_end_date"
              defaultStart={flexibleDefaults.start}
              defaultEnd={flexibleDefaults.end}
              required
            />
          </div>
        )}
        <p className="mt-3 font-body-md text-body-md text-on-surface-variant">
          שיעור של שעתיים רצופות באותו יום: שעת התחלה 1 ומשך 2 (
          {formatLessonHours(1, 2)}). גם «אחרי צהריים» יכולה להיות כמה שעות — כל אחת מפגש
          נוכחות נפרד בסוף היום. ימי חופשה מגדירים ב־הגדרות ← לשונית «לוח חופשות».
        </p>
      </div>

      {(audienceKind === "named" ? namedStudentIds.length > 0 : gradeIds.length > 0) && (
        <div className="rounded-lg border border-secondary/20 bg-secondary-container/40 px-4 py-3 font-body-lg text-body-lg text-primary">
          <div className="font-semibold">סיכום</div>
          <div className="mt-1 text-on-surface-variant">קהל: {audienceSummary}</div>
          <div className="mt-1 text-on-surface-variant">
            מפגשים: {formatWeeklySlotsLabel(weeklySlots) || "—"}
            {repeatEveryWeeks === 2 ? " · פעם בשבועיים" : ""}
          </div>
        </div>
      )}

      <div className="mt-1 flex flex-wrap items-center gap-3">
        <Button type="submit" size="lg" disabled={loading} className="w-full sm:w-auto">
          <Icon name="save" className="text-[22px]" />
          {loading
            ? editing
              ? "שומר שיעור..."
              : "יוצר שיעור ומופעים..."
            : editing
              ? "שמור שינויים"
              : "שמור שיעור"}
        </Button>
        {editing && cancelHref ? (
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => {
              router.push(cancelHref, { scroll: false });
              onCancel?.();
            }}
          >
            ביטול עריכה
          </Button>
        ) : onCancel ? (
          <Button type="button" variant="outline" size="lg" onClick={onCancel}>
            ביטול
          </Button>
        ) : null}
      </div>

      {error && (
        <p className="rounded-lg bg-error-container/60 px-4 py-3 font-body-lg text-body-lg text-on-error-container">
          {error}
        </p>
      )}
    </form>
  );
}
