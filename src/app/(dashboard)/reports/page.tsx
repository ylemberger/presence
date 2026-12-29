import { Table, TableRow, TableCell } from "@/components/ui/Table";
import { PageHeader, StatusPill } from "@/components/ui/PageHeader";
import { Section } from "@/components/ui/Section";
import { createClient } from "@/lib/supabase/server";
import { getActiveAcademicYear } from "@/lib/utils";
import { isYearGGradeName } from "@/lib/years/grades";
import { isDateInRange, formatHebrewDate, formatGregorianDate } from "@/lib/dates/hebrew";
import {
  summarizeAttendance,
  combineAttendanceSummaries,
  displayAbsenceStatusLabel,
  evaluateMakeupRequirement,
  type EligibleOccurrence,
} from "@/lib/attendance/calculator";
import { fetchAttendancePools, calcUnitForLesson, lessonIdsInCalcUnit } from "@/lib/attendance/pools";
import { fetchAttendanceForOccurrences } from "@/lib/attendance/load-occurrences";
import { chunkIds, fetchAllPages } from "@/lib/supabase/paged";
import { ReportsFilter } from "./ReportsFilter";
import { ExportCsvButton } from "./ExportCsvButton";
import { ReportPrintFooter, ReportPrintHeader } from "./ReportPrintChrome";
import { ReportPrintOptions } from "./ReportPrintOptions";
import { ReportCardPrintProvider } from "./ReportCardPrintScope";
import { ReportStudentPrintButtons } from "./ReportStudentPrintButtons";
import {
  ReportBlockedLessons,
  ReportDetailPrint,
  type ReportDetailStudent,
} from "./ReportDetailPrint";
import { PrintPoolMembers } from "@/components/print/PrintPoolMembers";
import type { PrintBlockedLesson } from "@/components/print/PrintBlockedLessons";
import { StudentTrendChart } from "./StudentTrendChart";
import { todayIso } from "@/lib/dates/hebrew";
import type { AttendanceStatus, ReportPrintNote } from "@/types/database";
import { cn } from "@/lib/cn";
import Link from "@/components/ui/Link";
import { Icon } from "@/components/ui/Icon";
import { ATTENDANCE_STATUS_LABELS, BILLING_TYPE_LABELS, DAY_OF_WEEK_LABELS } from "@/lib/constants";
import { formatLessonHours } from "@/lib/lessons/hours";
import { formatSubjectLessonLabel } from "@/lib/lessons/subject-label";
import { audienceForLesson, audienceMapFromRows } from "@/lib/lessons/autoAssign";
import { compareByFamilyName } from "@/lib/students/sort";
import { studentCardFromReportHref } from "@/lib/ui/workspace-tabs";

interface Props {
  searchParams: {
    classId?: string;
    gradeId?: string;
    trackId?: string;
    specializationId?: string;
    teacherId?: string;
    subject?: string;
    studentId?: string;
    lessonId?: string;
    occurrenceId?: string;
    minAbsence?: string;
    ruleId?: string;
    chetz?: string;
    run?: string;
    autoprint?: string;
    printMode?: string;
  };
}

function one<T>(v: unknown): T | null {
  if (!v) return null;
  return (Array.isArray(v) ? v[0] : v) as T;
}

function lessonParentName(lesson: { subject: string; subjects?: unknown }): string {
  const name = one<{ name: string }>(lesson.subjects)?.name;
  return (name ?? "").trim() || lesson.subject;
}

function teacherFullName(ta: unknown): string {
  const assignment = one<{ teachers?: unknown }>(ta);
  const teacher = one<{ full_name?: string }>(assignment?.teachers);
  return teacher?.full_name ?? "";
}

function teacherIdOf(ta: unknown): string | null {
  const assignment = one<{ teacher_id?: string }>(ta);
  return assignment?.teacher_id ?? null;
}

function dayLabel(dayOfWeek: number): string {
  const name = DAY_OF_WEEK_LABELS[dayOfWeek];
  return name ? `יום ${name}` : "";
}

function lessonOptionLabel(
  subject: string,
  teacherName: string,
  dayOfWeek: number,
  lessonNumber: number,
  periodCount = 1
): string {
  return [
    subject,
    teacherName,
    dayLabel(dayOfWeek),
    lessonNumber ? formatLessonHours(lessonNumber, periodCount) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function lessonPrintLabel(subject: string, lessonName: string, teacherName: string): string {
  const name = formatSubjectLessonLabel(subject, lessonName);
  return teacherName ? `${name} · ${teacherName}` : name;
}

function statusLabel(status: AttendanceStatus | undefined): string {
  return status ? ATTENDANCE_STATUS_LABELS[status] : "לא סומן";
}

function buildReportHref(
  current: Props["searchParams"],
  next: { lessonId?: string | null; occurrenceId?: string | null } = {}
): string {
  const p = new URLSearchParams();
  for (const key of [
    "gradeId",
    "classId",
    "trackId",
    "specializationId",
    "teacherId",
    "subject",
    "studentId",
    "minAbsence",
    "ruleId",
    "chetz",
  ] as const) {
    const value = current[key];
    if (value) p.set(key, value);
  }
  let lessonId = current.lessonId;
  let occurrenceId = current.occurrenceId;
  if (next.lessonId !== undefined) {
    lessonId = next.lessonId ?? undefined;
    occurrenceId = undefined;
  }
  if (next.occurrenceId !== undefined) {
    occurrenceId = next.occurrenceId ?? undefined;
  }
  if (lessonId) p.set("lessonId", lessonId);
  if (occurrenceId) p.set("occurrenceId", occurrenceId);
  p.set("run", "1");
  return `/reports?${p.toString()}`;
}

function buildStudentDetailHref(
  current: Props["searchParams"],
  studentId: string
): string {
  const p = new URLSearchParams();
  for (const key of [
    "gradeId",
    "classId",
    "trackId",
    "specializationId",
    "teacherId",
    "subject",
    "minAbsence",
    "ruleId",
    "chetz",
    "lessonId",
  ] as const) {
    const value = current[key];
    if (value) p.set(key, value);
  }
  p.set("studentId", studentId);
  p.set("run", "1");
  p.set("autoprint", "1");
  p.set("printMode", "detail");
  return `/reports?${p.toString()}`;
}

export default async function ReportsPage({ searchParams }: Props) {
  const params = searchParams;
  const activeYear = await getActiveAcademicYear();
  const supabase = await createClient();

  if (!activeYear) {
    return (
      <div>
        <PageHeader title="דוחות" description="יש להגדיר שנה אקדמית פעילה." />
      </div>
    );
  }

  const minAbsence = params.minAbsence ? parseFloat(params.minAbsence) : 0;
  const shouldRun = true;

  const [
    { data: grades },
    { data: classes },
    { data: tracks },
    { data: specializations },
    { data: teachers },
    yearLessons,
    { data: rules },
    audienceRows,
    yearPlacements,
    printNotesRes,
    { data: yearRanges },
    poolCatalog,
  ] = await Promise.all([
    supabase.from("grades").select("id, name").eq("academic_year_id", activeYear.id).order("name"),
    supabase.from("classes").select("id, name, grade_id").eq("academic_year_id", activeYear.id).order("name"),
    supabase.from("tracks").select("id, name").eq("academic_year_id", activeYear.id).order("name"),
    supabase
      .from("specializations")
      .select("id, name")
      .eq("academic_year_id", activeYear.id)
      .order("name"),
    supabase.from("teachers").select("id, full_name").order("full_name"),
    fetchAllPages<{
      id: string;
      subject: string;
      subject_id: string | null;
      grade_id: string | null;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
      teacher_teaching_assignment_id: string | null;
      day_of_week: number;
      lesson_number: number;
      period_count: number | null;
      billing_type: string;
      subjects: unknown;
      teacher_teaching_assignments: unknown;
    }>((from, to) =>
      supabase
        .from("lessons")
        .select(
          `id, subject, subject_id, grade_id, class_id, track_id, specialization_id, teacher_teaching_assignment_id, day_of_week, lesson_number, period_count, billing_type,
         subjects(name), teacher_teaching_assignments(teacher_id, teachers(full_name))`
        )
        .eq("academic_year_id", activeYear.id)
        .range(from, to)
    ),
    supabase.from("attendance_rules").select("id, name, max_allowed_absence_percent").order("name"),
    fetchAllPages<{
      lesson_id: string;
      grade_id: string | null;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
    }>((from, to) =>
      supabase
        .from("lesson_audience")
        .select("lesson_id, grade_id, class_id, track_id, specialization_id")
        .range(from, to)
    ),
    fetchAllPages<{
      student_id: string;
      grade_id: string;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
      secondary_specialization_id: string | null;
      students: unknown;
    }>((from, to) =>
      supabase
        .from("student_assignments")
        .select(
          "student_id, grade_id, class_id, track_id, specialization_id, secondary_specialization_id, students(id, full_name, is_active, chetz_program)"
        )
        .eq("academic_year_id", activeYear.id)
        .is("end_date", null)
        .range(from, to)
    ),
    supabase
      .from("report_print_notes")
      .select("id, label, body, kind")
      .eq("is_active", true)
      .order("sort_order")
      .order("label"),
    supabase.from("activity_ranges").select("start_date, end_date"),
    fetchAttendancePools(supabase, activeYear.id),
  ]);
  const rangeStarts = (yearRanges ?? []).map((r) => r.start_date).sort();
  const rangeEnds = (yearRanges ?? []).map((r) => r.end_date).sort();
  const yearStart = rangeStarts[0] ?? activeYear.created_at.split("T")[0];
  const yearEnd = rangeEnds[rangeEnds.length - 1] ?? todayIso();
  const startDate = yearStart;
  const endDate = yearEnd < todayIso() ? yearEnd : todayIso();
  const printNotes: Pick<ReportPrintNote, "id" | "label" | "body" | "kind">[] =
    printNotesRes.error ? [] : printNotesRes.data ?? [];
  const yearLessonIdSet = new Set(yearLessons.map((lesson) => lesson.id));
  const audienceByLesson = audienceMapFromRows(
    audienceRows.filter((row) => yearLessonIdSet.has(row.lesson_id))
  );

  const subjects = [
    ...new Set(yearLessons.map((l) => lessonParentName(l))),
  ].sort((a, b) => a.localeCompare(b, "he"));

  const filterStudents: Array<{
    id: string;
    full_name: string;
    gradeId: string | null;
    classId: string | null;
    trackId: string | null;
    specId: string | null;
    secondarySpecId: string | null;
    chetz: boolean;
  }> = [];
  const seenStudents = new Set<string>();
  for (const row of yearPlacements) {
    const s = one<{ id: string; full_name: string; is_active: boolean; chetz_program?: boolean }>(
      row.students
    );
    if (!s?.is_active || seenStudents.has(s.id)) continue;
    seenStudents.add(s.id);
    const yearG = isYearGGradeName(grades?.find((grade) => grade.id === row.grade_id)?.name);
    filterStudents.push({
      id: s.id,
      full_name: s.full_name,
      gradeId: row.grade_id,
      classId: row.class_id,
      trackId: yearG ? null : row.track_id,
      specId: yearG ? null : row.specialization_id,
      secondarySpecId: yearG ? null : row.secondary_specialization_id,
      chetz: yearG ? false : Boolean(s.chetz_program),
    });
  }
  filterStudents.sort(compareByFamilyName);

  const filterLessons = yearLessons.map((l) => {
    const audience = audienceForLesson(
      {
        id: l.id,
        grade_id: (l as { grade_id?: string | null }).grade_id ?? null,
        class_id: l.class_id,
        track_id: l.track_id,
        specialization_id: l.specialization_id,
      },
      audienceByLesson
    );
    return {
      id: l.id,
      label: lessonOptionLabel(
        formatSubjectLessonLabel(lessonParentName(l), l.subject),
        teacherFullName(l.teacher_teaching_assignments),
        l.day_of_week,
        l.lesson_number,
        l.period_count ?? 1
      ),
      teacherId: teacherIdOf(l.teacher_teaching_assignments),
      subject: lessonParentName(l),
      gradeIds: audience.grade_ids,
      classIds: audience.class_ids,
      trackIds: audience.track_ids,
      specializationIds: audience.specialization_ids,
    };
  });

  const selectedRule = (rules ?? []).find((r) => r.id === params.ruleId);
  const defaultRule =
    (rules ?? []).find((r) => Number(r.max_allowed_absence_percent) > 0) ?? (rules ?? [])[0];
  /** Status vs rule — never use the "min absence filter" (defaults to 0) as the rule. */
  const threshold = selectedRule
    ? Number(selectedRule.max_allowed_absence_percent)
    : defaultRule
      ? Number(defaultRule.max_allowed_absence_percent)
      : 20;
  /** Optional list filter only: show students from this % up. Not the rule for «תקין/חריגה». */
  const filterFrom = Number.isFinite(minAbsence) ? minAbsence : 0;

  let reportRows: Array<{
    studentId: string;
    studentName: string;
    gradeName: string;
    className: string;
    trackName: string;
    specName: string;
    studies: string;
    totalRequired: number;
    presentOnlyCount: number;
    lateCount: number;
    absentCount: number;
    unmarkedCount: number;
    absencePercent: number;
    ruleLabel: string;
    ruleLevel: "ok" | "warning" | "blocked";
    makeupAction: string;
    makeupTier: "none" | "tier1" | "tier2" | "blocked";
  }> = [];

  let lessonRows: Array<{
    lessonId: string;
    subject: string;
    teacherName: string;
    dayLabel: string;
    billingLabel: string;
    totalRequired: number;
    presentOnlyCount: number;
    lateCount: number;
    absentCount: number;
    unmarkedCount: number;
    absencePercent: number;
    ruleLabel: string;
    ruleLevel: "ok" | "warning" | "blocked";
    makeupAction: string;
    makeupTier: "none" | "tier1" | "tier2" | "blocked";
    poolMember?: boolean;
    printPoolName?: string;
    poolMembers?: Array<{ lessonId: string; subject: string; teacherName: string }>;
  }> = [];

  let occurrenceRows: Array<{
    occurrenceId: string;
    date: string;
    totalRequired: number;
    presentOnlyCount: number;
    lateCount: number;
    absentCount: number;
    unmarkedCount: number;
    studentStatus?: string;
  }> = [];

  let occurrenceStudentRows: Array<{
    studentId: string;
    studentName: string;
    gradeName: string;
    className: string;
    status: string;
  }> = [];

  let trendMonths: Array<{
    label: string;
    present: number;
    late: number;
    absent: number;
  }> = [];

  let singleStudentName: string | null = null;
  const detailStudents: ReportDetailStudent[] = [];

  type YearLesson = (typeof yearLessons)[number];
  const lessonCatalog = new Map(
    yearLessons.map((l) => [
      l.id,
      {
        id: l.id,
        subjectId: (l as { subject_id?: string }).subject_id ?? l.id,
        subject: lessonParentName(l),
        lessonName: l.subject,
        teacherName: teacherFullName(l.teacher_teaching_assignments),
        dayOfWeek: l.day_of_week,
        lessonNumber: l.lesson_number,
        periodCount: l.period_count ?? 1,
        billingType: l.billing_type as keyof typeof BILLING_TYPE_LABELS | string,
      },
    ])
  );
  const trackById = new Map((tracks ?? []).map((t) => [t.id, t.name]));
  const specById = new Map((specializations ?? []).map((s) => [s.id, s.name]));

  if (shouldRun) {
    let scopedLessonIds: string[] | null = null;
    let lessons: YearLesson[] = yearLessons;

    if (params.teacherId) {
      lessons = lessons.filter((l) => {
        const ta = one<{ teacher_id: string }>(l.teacher_teaching_assignments);
        return ta?.teacher_id === params.teacherId;
      });
    }
    if (params.subject) {
      lessons = lessons.filter(
        (l) => lessonParentName(l) === params.subject || l.subject === params.subject
      );
    }
    if (params.lessonId) {
      const unitIds = lessonIdsInCalcUnit(params.lessonId, poolCatalog);
      const unitSet = new Set(unitIds);
      lessons = yearLessons.filter((l) => unitSet.has(l.id));
      scopedLessonIds = unitIds;
    } else if (params.teacherId || params.subject) {
      scopedLessonIds = lessons.map((l) => l.id);
    }

    let studentIds: string[] = [];
    const chetzOnly = params.chetz === "yes" ? true : params.chetz === "no" ? false : null;
    if (params.studentId) {
      studentIds = [params.studentId];
      if (chetzOnly !== null) {
        const picked = filterStudents.find((s) => s.id === params.studentId);
        if (!picked || picked.chetz !== chetzOnly) studentIds = [];
      }
    } else {
      const yearGGradeIds = new Set(
        (grades ?? []).filter((grade) => isYearGGradeName(grade.name)).map((grade) => grade.id)
      );
      const assignments = await fetchAllPages<{ student_id: string; grade_id: string }>((from, to) => {
        let q = supabase
          .from("student_assignments")
          .select("student_id, grade_id, students!inner(chetz_program)")
          .eq("academic_year_id", activeYear.id)
          .is("end_date", null);
        if (chetzOnly !== null) q = q.eq("students.chetz_program", chetzOnly);
        if (params.gradeId) q = q.eq("grade_id", params.gradeId);
        if (params.classId) q = q.eq("class_id", params.classId);
        if (params.trackId) q = q.eq("track_id", params.trackId);
        if (params.specializationId) q = q.eq("specialization_id", params.specializationId);
        return q.range(from, to);
      });
      const hideYearG =
        Boolean(params.trackId) || Boolean(params.specializationId) || chetzOnly === true;
      studentIds = [
        ...new Set(
          assignments
            .filter((row) => !hideYearG || !yearGGradeIds.has(row.grade_id))
            .map((row) => row.student_id)
        ),
      ];
      if (
        chetzOnly === false &&
        !params.trackId &&
        !params.specializationId &&
        yearGGradeIds.size > 0
      ) {
        const yearGRows = await fetchAllPages<{ student_id: string }>((from, to) => {
          let yearGQ = supabase
            .from("student_assignments")
            .select("student_id")
            .eq("academic_year_id", activeYear.id)
            .is("end_date", null)
            .in("grade_id", [...yearGGradeIds]);
          if (params.gradeId) yearGQ = yearGQ.eq("grade_id", params.gradeId);
          if (params.classId) yearGQ = yearGQ.eq("class_id", params.classId);
          return yearGQ.range(from, to);
        });
        for (const row of yearGRows) studentIds.push(row.student_id);
        studentIds = [...new Set(studentIds)];
      }

      if (params.teacherId || params.subject || params.lessonId) {
        const scopedIds =
          scopedLessonIds?.length ? scopedLessonIds : ["00000000-0000-0000-0000-000000000000"];
        const linkPages = await Promise.all(
          chunkIds(scopedIds).map((chunk) =>
            fetchAllPages<{ student_id: string; lesson_id: string }>((from, to) =>
              supabase
                .from("student_lesson_assignments")
                .select("student_id, lesson_id")
                .in("lesson_id", chunk)
                .is("end_date", null)
                .range(from, to)
            )
          )
        );
        const fromLessons = new Set(linkPages.flat().map((l) => l.student_id));
        studentIds = studentIds.filter((id) => fromLessons.has(id));
      }
    }

    const lessonItems = new Map<string, EligibleOccurrence[]>();
    const occById = new Map<string, { date: string; items: EligibleOccurrence[] }>();

    if (studentIds.length > 0) {
      const studentChunks = chunkIds(studentIds);
      const occurrenceSelect = "id, occurrence_date, status, lesson_id, lessons!inner(academic_year_id)";
      const [
        students,
        assignments,
        lessonAssignments,
        occurrences,
      ] = await Promise.all([
        Promise.all(
          studentChunks.map((chunk) =>
            fetchAllPages<{ id: string; full_name: string }>((from, to) =>
              supabase.from("students").select("id, full_name").in("id", chunk).range(from, to)
            )
          )
        ).then((pages) => pages.flat()),
        Promise.all(
          studentChunks.map((chunk) =>
            fetchAllPages<{
              student_id: string;
              start_date: string;
              end_date: string | null;
              track_id: string | null;
              specialization_id: string | null;
              classes: unknown;
              grades: unknown;
            }>((from, to) =>
              supabase
                .from("student_assignments")
                .select(
                  "student_id, start_date, end_date, track_id, specialization_id, classes(name), grades(name)"
                )
                .eq("academic_year_id", activeYear.id)
                .in("student_id", chunk)
                .range(from, to)
            )
          )
        ).then((pages) => pages.flat()),
        Promise.all(
          studentChunks.map((chunk) =>
            fetchAllPages<{
              student_id: string;
              lesson_id: string;
              start_date: string;
              end_date: string | null;
            }>((from, to) =>
              supabase
                .from("student_lesson_assignments")
                .select("student_id, lesson_id, start_date, end_date, lessons!inner(academic_year_id)")
                .eq("lessons.academic_year_id", activeYear.id)
                .in("student_id", chunk)
                .range(from, to)
            )
          )
        ).then((pages) => pages.flat()),
        scopedLessonIds
          ? Promise.all(
              chunkIds(
                scopedLessonIds.length > 0
                  ? scopedLessonIds
                  : ["00000000-0000-0000-0000-000000000000"]
              ).map((chunk) =>
                fetchAllPages<{
                  id: string;
                  occurrence_date: string;
                  status: string;
                  lesson_id: string;
                  lessons: unknown;
                }>((from, to) =>
                  supabase
                    .from("lesson_occurrences")
                    .select(occurrenceSelect)
                    .eq("lessons.academic_year_id", activeYear.id)
                    .in("lesson_id", chunk)
                    .gte("occurrence_date", startDate)
                    .lte("occurrence_date", endDate)
                    .neq("status", "cancelled")
                    .range(from, to)
                )
              )
            ).then((pages) => pages.flat())
          : fetchAllPages<{
              id: string;
              occurrence_date: string;
              status: string;
              lesson_id: string;
              lessons: unknown;
            }>((from, to) =>
              supabase
                .from("lesson_occurrences")
                .select(occurrenceSelect)
                .eq("lessons.academic_year_id", activeYear.id)
                .gte("occurrence_date", startDate)
                .lte("occurrence_date", endDate)
                .neq("status", "cancelled")
                .range(from, to),
              { parallel: 4 }
            ),
      ]);
      // Only meetings of lessons these students are linked to can enter the report.
      const linkedLessonIds = new Set(lessonAssignments.map((la) => la.lesson_id));
      const attendanceRecords = await fetchAttendanceForOccurrences<{
        student_id: string;
        lesson_occurrence_id: string;
        status: string;
      }>(
        supabase,
        occurrences.filter((row) => linkedLessonIds.has(row.lesson_id)).map((row) => row.id),
        "student_id, lesson_occurrence_id, status",
        studentIds
      );

      const occList = occurrences;

      const studentMap = new Map(students.map((s) => [s.id, s.full_name]));
      const assignmentsByStudent = new Map<string, typeof assignments>();
      for (const a of assignments) {
        const list = assignmentsByStudent.get(a.student_id) ?? [];
        list.push(a);
        assignmentsByStudent.set(a.student_id, list);
      }
      const lessonByStudent = new Map<string, typeof lessonAssignments>();
      for (const la of lessonAssignments) {
        const list = lessonByStudent.get(la.student_id) ?? [];
        list.push(la);
        lessonByStudent.set(la.student_id, list);
      }
      const attendanceByStudent = new Map<string, typeof attendanceRecords>();
      for (const att of attendanceRecords ?? []) {
        const list = attendanceByStudent.get(att.student_id) ?? [];
        list.push(att);
        attendanceByStudent.set(att.student_id, list);
      }
      const occByLesson = new Map<string, typeof occList>();
      for (const occ of occList) {
        const list = occByLesson.get(occ.lesson_id) ?? [];
        list.push(occ);
        occByLesson.set(occ.lesson_id, list);
      }

      const hebrewDateByIso = new Map<string, string>();
      const hebrewDateOf = (iso: string) => {
        let label = hebrewDateByIso.get(iso);
        if (label === undefined) {
          label = formatHebrewDate(iso);
          hebrewDateByIso.set(iso, label);
        }
        return label;
      };

      for (const studentId of studentIds) {
        const studentName = studentMap.get(studentId);
        if (!studentName) continue;

        const studentAssignments = assignmentsByStudent.get(studentId) ?? [];
        const studentLessonAssignments = lessonByStudent.get(studentId) ?? [];
        const studentAttendance = attendanceByStudent.get(studentId) ?? [];
        const attendanceByOcc = new Map(
          studentAttendance.map((row) => [row.lesson_occurrence_id, row.status] as const)
        );

        const eligible: typeof occList = [];
        const seenOcc = new Set<string>();
        for (const la of studentLessonAssignments) {
          for (const occ of occByLesson.get(la.lesson_id) ?? []) {
            if (seenOcc.has(occ.id)) continue;
            const date = occ.occurrence_date;
            if (!isDateInRange(date, la.start_date, la.end_date)) continue;
            const inAssignment = studentAssignments.some((a) =>
              isDateInRange(date, a.start_date, a.end_date)
            );
            if (!inAssignment) continue;
            seenOcc.add(occ.id);
            eligible.push(occ);
          }
        }

        const eligibleWithAttendance = eligible.map((o) => ({
          occurrenceId: o.id,
          occurrenceDate: o.occurrence_date,
          lessonId: o.lesson_id,
          status: o.status,
          attendanceStatus: attendanceByOcc.get(o.id) as AttendanceStatus | undefined,
        }));

        const byUnit = new Map<string, typeof eligibleWithAttendance>();
        for (const e of eligibleWithAttendance) {
          const key = calcUnitForLesson(e.lessonId, poolCatalog.byLesson).key;
          const list = byUnit.get(key) ?? [];
          list.push(e);
          byUnit.set(key, list);
        }
        const summary = combineAttendanceSummaries(
          [...byUnit.values()].map((rows) => summarizeAttendance(rows))
        );
        const currentAssignment =
          studentAssignments.find((a) => !a.end_date) ?? studentAssignments[0];
        const className =
          (currentAssignment?.classes as unknown as { name: string } | null)?.name ?? "-";
        const gradeName =
          (currentAssignment?.grades as unknown as { name: string } | null)?.name ?? "-";
        const yearG = isYearGGradeName(gradeName);
        const trackName = yearG
          ? "-"
          : currentAssignment?.track_id
            ? trackById.get(currentAssignment.track_id) ?? "-"
            : "-";
        const specName = yearG
          ? "-"
          : currentAssignment?.specialization_id
            ? specById.get(currentAssignment.specialization_id) ?? "-"
            : "-";
        const studies = "";
        if (!(filterFrom > 0 && summary.absencePercent < filterFrom)) {
          const evaluated = displayAbsenceStatusLabel(summary.absencePercent, threshold);
          const makeup = evaluateMakeupRequirement(summary.absencePercent, threshold);

          reportRows.push({
            studentId,
            studentName,
            gradeName,
            className,
            trackName,
            specName,
            studies,
            totalRequired: summary.totalRequired,
            presentOnlyCount: summary.presentOnlyCount,
            lateCount: summary.lateCount,
            absentCount: summary.absentCount,
            unmarkedCount: summary.unmarked,
            absencePercent: summary.absencePercent,
            ruleLabel: evaluated.label,
            ruleLevel: evaluated.level,
            makeupAction: makeup.actionLabel,
            makeupTier: makeup.tier,
          });
        }

        const detailByLesson = new Map<
          string,
          {
            dates: {
              key: string;
              label: string;
              dateLabel: string;
              statusLabel: string;
              isoDate: string;
            }[];
          }
        >();
        for (const e of eligibleWithAttendance) {
          if (e.attendanceStatus === "absent" || e.attendanceStatus === "late") {
            const bucket = detailByLesson.get(e.lessonId) ?? { dates: [] };
            const statusText = e.attendanceStatus === "absent" ? "נעדרה" : "איחור";
            const dateLabel = hebrewDateOf(e.occurrenceDate);
            bucket.dates.push({
              key: `${studentId}|${e.lessonId}|${e.occurrenceId}`,
              label: `${dateLabel} · ${statusText}`,
              dateLabel,
              statusLabel: statusText,
              isoDate: e.occurrenceDate,
            });
            detailByLesson.set(e.lessonId, bucket);
          }
          const lessonList = lessonItems.get(e.lessonId) ?? ([] as EligibleOccurrence[]);
          lessonList.push(e);
          lessonItems.set(e.lessonId, lessonList);

          if (params.lessonId && e.lessonId === params.lessonId) {
            const occ = occById.get(e.occurrenceId) ?? {
              date: e.occurrenceDate,
              items: [] as EligibleOccurrence[],
            };
            occ.items.push(e);
            occById.set(e.occurrenceId, occ);
          }

          if (params.occurrenceId && e.occurrenceId === params.occurrenceId) {
            occurrenceStudentRows.push({
              studentId,
              studentName,
              gradeName,
              className,
              status: statusLabel(e.attendanceStatus),
            });
          }
        }

        if (params.studentId && studentId === params.studentId) {
          singleStudentName = studentName;
          for (const la of studentLessonAssignments) {
            if (scopedLessonIds && !scopedLessonIds.includes(la.lesson_id)) continue;
            if (!lessonItems.has(la.lesson_id)) lessonItems.set(la.lesson_id, []);
          }
          const byMonth = new Map<string, { present: number; late: number; absent: number }>();
          for (const e of eligibleWithAttendance) {
            if (!e.attendanceStatus) continue;
            const key = e.occurrenceDate.slice(0, 7);
            const bucket = byMonth.get(key) ?? { present: 0, late: 0, absent: 0 };
            if (e.attendanceStatus === "present") bucket.present++;
            else if (e.attendanceStatus === "late") bucket.late++;
            else if (e.attendanceStatus === "absent") bucket.absent++;
            byMonth.set(key, bucket);
          }
          trendMonths = [...byMonth.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([key, v]) => ({
              label: key.slice(5),
              present: v.present,
              late: v.late,
              absent: v.absent,
            }));
        }

        if (
          detailByLesson.size > 0 &&
          !(filterFrom > 0 && summary.absencePercent < filterFrom)
        ) {
          const detailLessonsForStudent: ReportDetailStudent["lessons"] = [];
          const lessonIdsForDetail = [...detailByLesson.keys()].sort((a, b) => {
            const aName = lessonCatalog.get(a)?.lessonName ?? a;
            const bName = lessonCatalog.get(b)?.lessonName ?? b;
            return aName.localeCompare(bName, "he");
          });
          for (const lessonId of lessonIdsForDetail) {
            const meta = lessonCatalog.get(lessonId);
            const dates = (detailByLesson.get(lessonId)?.dates ?? []).sort((a, b) =>
              a.isoDate.localeCompare(b.isoDate)
            );
            detailLessonsForStudent.push({
              lessonId,
              subject: meta
                ? formatSubjectLessonLabel(meta.subject, meta.lessonName)
                : lessonId,
              teacherName: meta?.teacherName ?? "",
              dates,
            });
          }
          const seenDetailPools = new Set<string>();
          for (const lesson of detailLessonsForStudent) {
            const unit = calcUnitForLesson(lesson.lessonId, poolCatalog.byLesson);
            if (!unit.poolId || seenDetailPools.has(unit.poolId)) continue;
            const memberIds = lessonIdsInCalcUnit(lesson.lessonId, poolCatalog);
            if (memberIds.length < 2) continue;
            seenDetailPools.add(unit.poolId);
            const memberRows = eligibleWithAttendance.filter((row) =>
              memberIds.includes(row.lessonId)
            );
            const pooled = summarizeAttendance(memberRows);
            lesson.poolSummary = `סיכום · ${unit.poolName || "קיבוץ נוכחות"} · ${pooled.absencePercent}% חיסורים`;
            lesson.poolId = `pool:${unit.poolId}`;
            lesson.poolMemberIds = [...new Set(memberRows.map((row) => row.lessonId))];
          }
          const blockedLessons: PrintBlockedLesson[] = [];
          for (const unitRows of byUnit.values()) {
            const unitSummary = summarizeAttendance(unitRows);
            if (evaluateMakeupRequirement(unitSummary.absencePercent, threshold).tier !== "blocked") {
              continue;
            }
            const unitLessonIds = [...new Set(unitRows.map((row) => row.lessonId))];
            const members = unitLessonIds
              .map((lessonId) => {
                const meta = lessonCatalog.get(lessonId);
                return {
                  lessonId,
                  subject: meta ? formatSubjectLessonLabel(meta.subject, meta.lessonName) : lessonId,
                  teacherName: meta?.teacherName ?? "",
                };
              })
              .sort((a, b) => a.subject.localeCompare(b.subject, "he"));
            const first = members[0];
            if (!first) continue;
            const unit = calcUnitForLesson(first.lessonId, poolCatalog.byLesson);
            if (unit.poolId && members.length > 1) {
              blockedLessons.push({
                id: `pool:${unit.poolId}`,
                subject: unit.poolName || "קיבוץ נוכחות",
                teacherName: "",
                absencePercent: unitSummary.absencePercent,
                poolMembers: members,
              });
            } else {
              blockedLessons.push({
                id: first.lessonId,
                subject: first.subject,
                teacherName: first.teacherName,
                absencePercent: unitSummary.absencePercent,
              });
            }
          }
          blockedLessons.sort((a, b) => a.subject.localeCompare(b.subject, "he"));
          detailStudents.push({
            studentId,
            studentName,
            lessons: detailLessonsForStudent,
            blockedLessons,
          });
        }
      }

      reportRows.sort((a, b) => b.absencePercent - a.absencePercent);
      detailStudents.sort((a, b) =>
        compareByFamilyName({ full_name: a.studentName }, { full_name: b.studentName })
      );
      occurrenceStudentRows.sort((a, b) =>
        compareByFamilyName({ full_name: a.studentName }, { full_name: b.studentName })
      );
    }

    const lessonIdsToShow = new Set(lessonItems.keys());
    if (params.teacherId || params.subject || params.lessonId) {
      for (const l of lessons) lessonIdsToShow.add(l.id);
    }

    for (const lessonId of lessonIdsToShow) {
      const meta = lessonCatalog.get(lessonId);
      if (!meta) continue;
      const summary = summarizeAttendance(lessonItems.get(lessonId) ?? []);
      const evaluated = displayAbsenceStatusLabel(summary.absencePercent, threshold);
      const makeup = evaluateMakeupRequirement(summary.absencePercent, threshold);
      const subjectLabel = formatSubjectLessonLabel(meta.subject, meta.lessonName);
      lessonRows.push({
        lessonId,
        subject: subjectLabel,
        teacherName: meta.teacherName,
        dayLabel: [
          dayLabel(meta.dayOfWeek),
          meta.lessonNumber ? formatLessonHours(meta.lessonNumber, meta.periodCount ?? 1) : "",
        ]
          .filter(Boolean)
          .join(" · "),
        billingLabel:
          meta.billingType && meta.billingType in BILLING_TYPE_LABELS
            ? BILLING_TYPE_LABELS[meta.billingType as keyof typeof BILLING_TYPE_LABELS]
            : "",
        totalRequired: summary.totalRequired,
        presentOnlyCount: summary.presentOnlyCount,
        lateCount: summary.lateCount,
        absentCount: summary.absentCount,
        unmarkedCount: summary.unmarked,
        absencePercent: summary.absencePercent,
        ruleLabel: evaluated.label,
        ruleLevel: evaluated.level,
        makeupAction: makeup.actionLabel,
        makeupTier: makeup.tier,
      });
    }
    lessonRows.sort((a, b) => a.subject.localeCompare(b.subject, "he"));
    const poolLessonRows = new Map<string, typeof lessonRows>();
    for (const row of lessonRows) {
      const unit = calcUnitForLesson(row.lessonId, poolCatalog.byLesson);
      if (!unit.poolId) continue;
      const list = poolLessonRows.get(unit.poolId) ?? [];
      list.push(row);
      poolLessonRows.set(unit.poolId, list);
    }
    const emittedPoolIds = new Set<string>();
    const groupedLessonRows: typeof lessonRows = [];
    for (const row of lessonRows) {
      const unit = calcUnitForLesson(row.lessonId, poolCatalog.byLesson);
      const members = unit.poolId ? poolLessonRows.get(unit.poolId) ?? [] : [];
      if (!unit.poolId || members.length < 2) {
        groupedLessonRows.push(row);
        continue;
      }
      if (emittedPoolIds.has(unit.poolId)) continue;
      emittedPoolIds.add(unit.poolId);
      const ordered = [...members].sort((a, b) => a.subject.localeCompare(b.subject, "he"));
      groupedLessonRows.push(...ordered.map((member) => ({ ...member, poolMember: true })));
      const combinedItems = ordered.flatMap((member) => lessonItems.get(member.lessonId) ?? []);
      const summary = summarizeAttendance(combinedItems);
      const evaluated = displayAbsenceStatusLabel(summary.absencePercent, threshold);
      const makeup = evaluateMakeupRequirement(summary.absencePercent, threshold);
      groupedLessonRows.push({
        lessonId: `pool:${unit.poolId}`,
        subject: `סיכום · ${unit.poolName || "קיבוץ נוכחות"}`,
        teacherName: [...new Set(ordered.map((member) => member.teacherName).filter(Boolean))].join(" · "),
        dayLabel: "",
        billingLabel: "",
        totalRequired: summary.totalRequired,
        presentOnlyCount: summary.presentOnlyCount,
        lateCount: summary.lateCount,
        absentCount: summary.absentCount,
        unmarkedCount: summary.unmarked,
        absencePercent: summary.absencePercent,
        ruleLabel: evaluated.label,
        ruleLevel: evaluated.level,
        makeupAction: makeup.actionLabel,
        makeupTier: makeup.tier,
        printPoolName: unit.poolName || "קיבוץ נוכחות",
        poolMembers: ordered.map((member) => ({
          lessonId: member.lessonId,
          subject: member.subject,
          teacherName: member.teacherName,
        })),
      });
    }
    lessonRows = groupedLessonRows;

    if (params.lessonId) {
      occurrenceRows = [...occById.entries()]
        .map(([occurrenceId, { date, items }]) => {
          const summary = summarizeAttendance(items);
          return {
            occurrenceId,
            date,
            totalRequired: summary.totalRequired,
            presentOnlyCount: summary.presentOnlyCount,
            lateCount: summary.lateCount,
            absentCount: summary.absentCount,
            unmarkedCount: summary.unmarked,
            studentStatus: params.studentId ? statusLabel(items[0]?.attendanceStatus) : undefined,
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date));
    }
  }

  const topAbsentees = params.classId || params.gradeId ? reportRows.slice(0, 5) : [];
  const printedOn = todayIso();
  const canPrint = shouldRun && (reportRows.length > 0 || lessonRows.length > 0);

  const printFilters: Array<{ label: string; value: string; printKey?: string }> = [
    { label: "שנה", value: activeYear.name },
  ];
  const filterGradeName = (grades ?? []).find((g) => g.id === params.gradeId)?.name;
  const filterClassName = (classes ?? []).find((c) => c.id === params.classId)?.name;
  const filterTrackName = (tracks ?? []).find((t) => t.id === params.trackId)?.name;
  const filterSpecName = (specializations ?? []).find(
    (s) => s.id === params.specializationId
  )?.name;
  const filterTeacherName = (teachers ?? []).find((t) => t.id === params.teacherId)
    ?.full_name;
  const selectedLessonMeta = params.lessonId ? lessonCatalog.get(params.lessonId) : undefined;
  const printTitle = singleStudentName
    ? `דוח נוכחות · ${singleStudentName} · ${activeYear.name}`
    : selectedLessonMeta
      ? `דוח נוכחות · ${lessonPrintLabel(
          selectedLessonMeta.subject,
          selectedLessonMeta.lessonName,
          selectedLessonMeta.teacherName
        )} · ${activeYear.name}`
    : filterTeacherName
      ? `דוח נוכחות · ${filterTeacherName} · ${activeYear.name}`
      : `דוח נוכחות · ${activeYear.name}`;
  if (filterGradeName) printFilters.push({ label: "שכבה נוכחית", value: filterGradeName });
  if (filterClassName) printFilters.push({ label: "כיתה נוכחית", value: filterClassName });
  if (filterTrackName) printFilters.push({ label: "מסלול", value: filterTrackName });
  if (filterSpecName) printFilters.push({ label: "התמחות", value: filterSpecName });
  if (filterTeacherName) printFilters.push({ label: "מורה", value: filterTeacherName });
  if (params.subject) printFilters.push({ label: "מקצוע", value: params.subject });
  if (params.chetz === "yes") printFilters.push({ label: "תוכנית חץ", value: "לומדת חץ" });
  if (params.chetz === "no") printFilters.push({ label: "תוכנית חץ", value: "לא לומדת חץ" });
  if (selectedLessonMeta) {
    printFilters.push({
      label: "שיעור",
      value: lessonPrintLabel(
        selectedLessonMeta.subject,
        selectedLessonMeta.lessonName,
        selectedLessonMeta.teacherName
      ),
    });
  }
  if (singleStudentName) {
    printFilters.push({ label: "תלמידה", value: singleStudentName });
  }
  printFilters.push({
    label: "סף כלל לסטטוס",
    value: selectedRule
      ? `${threshold}% (${selectedRule.name})`
      : defaultRule
        ? `${threshold}% (${defaultRule.name})`
        : `${threshold}%`,
  });
  if (filterFrom > 0) {
    printFilters.push({
      label: "סינון מינימום היעדרות",
      value: `${filterFrom}%`,
    });
  }
  if (canPrint && !singleStudentName) {
    printFilters.push({
      label: "תלמידות",
      value: reportRows.length.toLocaleString("he-IL"),
      printKey: "student-count",
    });
  }

  const printPoolMembers = new Map<string, string[]>();
  for (const row of lessonRows) {
    const unit = calcUnitForLesson(row.lessonId, poolCatalog.byLesson);
    if (!unit.poolId) continue;
    const key = `pool:${unit.poolId}`;
    printPoolMembers.set(key, [...(printPoolMembers.get(key) ?? []), row.lessonId]);
  }
  const printPools = [...printPoolMembers].map(([id, memberIds]) => ({ id, memberIds }));

  return (
    <ReportCardPrintProvider
      initialPrintMode={params.printMode === "detail" ? "detail" : "regular"}
      printPools={printPools}
    >
    <div className="print-sheet flex flex-col gap-stack_lg print:gap-3">
      {canPrint && (
        <ReportPrintHeader
          title={printTitle}
          yearName={activeYear.name}
          printedHebrew={formatHebrewDate(printedOn)}
          printedGregorian={formatGregorianDate(printedOn)}
          filters={printFilters}
        />
      )}

      <div className="print:hidden">
        <PageHeader
          title="דוחות נוכחות"
          description="שיעורים ומצב כל שיעור לפי השנה הפעילה, מורה, תלמידה או שכבה נוכחית. מופעים מוצגים רק אחרי בחירת שיעור."
          size="headline"
          actions={
            <div className="flex flex-wrap gap-2">
              <ExportCsvButton
                rows={reportRows}
                lessonRows={lessonRows}
                occurrenceRows={occurrenceRows}
                occurrenceStudentRows={occurrenceStudentRows}
                title={printTitle}
                filename={`attendance-${activeYear.name}.csv`}
              />
            </div>
          }
        />
      </div>

      <ReportPrintOptions
        printTitle={printTitle}
        canPrint={canPrint}
        notes={printNotes}
        hasStudentRows={reportRows.length > 0}
        hasLessonRows={lessonRows.length > 0}
        lessons={lessonRows.map((row) => ({
          id: row.lessonId,
          label: [row.subject, row.teacherName].filter(Boolean).join(" · "),
        }))}
        selectedLessonIds={
          params.lessonId
            ? [
                ...lessonIdsInCalcUnit(params.lessonId, poolCatalog),
                ...lessonRows
                  .filter((row) => row.lessonId.startsWith("pool:"))
                  .map((row) => row.lessonId),
              ]
            : params.subject
              ? lessonRows.map((row) => row.lessonId)
              : []
        }
        selectedHideLabel={
          params.lessonId
            ? selectedLessonMeta
              ? lessonPrintLabel(
                  selectedLessonMeta.subject,
                  selectedLessonMeta.lessonName,
                  selectedLessonMeta.teacherName
                )
              : "שיעור"
            : params.subject
              ? params.subject
              : undefined
        }
        detailLessons={[
          ...new Map(
            detailStudents.flatMap((student) =>
              student.lessons.map((lesson) => [
                lesson.lessonId,
                {
                  id: lesson.lessonId,
                  label: [lesson.subject, lesson.teacherName].filter(Boolean).join(" · "),
                },
              ])
            )
          ).values(),
        ]}
        autoPrint={params.autoprint === "1"}
        initialPrintMode={params.printMode === "detail" ? "detail" : "regular"}
      />

      <div className="print:hidden">
        <ReportsFilter
          grades={grades ?? []}
          classes={classes ?? []}
          tracks={tracks ?? []}
          specializations={specializations ?? []}
          teachers={[...(teachers ?? [])]
            .sort(compareByFamilyName)
            .map((t) => ({ id: t.id, name: t.full_name }))}
          students={filterStudents}
          subjects={subjects}
          lessons={filterLessons}
          rules={rules ?? []}
          defaultOpen={!shouldRun}
          defaults={{
            minAbsence: String(minAbsence),
            gradeId: params.gradeId,
            classId: params.classId,
            trackId: params.trackId,
            specializationId: params.specializationId,
            teacherId: params.teacherId,
            subject: params.subject,
            studentId: params.studentId,
            lessonId: params.lessonId,
            ruleId: params.ruleId,
            chetz: params.chetz === "yes" || params.chetz === "no" ? params.chetz : undefined,
          }}
        />
      </div>

      {!shouldRun ? (
        <Section className="print:hidden">
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Icon name="filter_alt" className="text-5xl text-outline-variant" />
            <p className="font-title-lg text-title-lg text-primary">
              בחרי מסננים והפעילי את הסינון
            </p>
            <p className="max-w-md text-body-md text-on-surface-variant">
              הדוח יציג רק תלמידות שעומדות בסף החיסורים שנבחר, לפי הכיתות / מסלולים / מורים שאת בוחרת.
            </p>
          </div>
        </Section>
      ) : reportRows.length === 0 && lessonRows.length === 0 ? (
        <Section className="print:hidden">
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Icon name="check_circle" className="text-5xl text-attendance-present" />
            <p className="font-title-lg text-title-lg text-primary">
              אין נתונים לדוח לפי הסינון
            </p>
            <p className="text-body-md text-on-surface-variant">
              בדקי שיש תלמידות משובצות בשנה הפעילה, או הרחיבי את הסינון.
            </p>
          </div>
        </Section>
      ) : (
        <>
          <p className="print:hidden font-caption text-caption text-on-surface-variant">
            אחוז היעדרות מתוך 100% של מפגשים שסומנו בלבד (בלי סימון = לא נכנס לחישוב). כל שני איחורים = חיסור אחד. שיעורים מחושבים לחוד, אלא אם קובצו ידנית ביומן השיעורים.
          </p>
          {(topAbsentees.length > 0 || trendMonths.length > 0) && (
            <div className="grid grid-cols-1 gap-gutter lg:grid-cols-3 print:hidden">
              {topAbsentees.length > 0 && (
                <Section icon="warning" title="חריגות בולטות" className="print:hidden">
                  <ul className="flex flex-col divide-y divide-outline-variant/25">
                    {topAbsentees.map((r, i) => (
                      <li
                        key={r.studentId}
                        className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                      >
                        <Link
                          href={studentCardFromReportHref(r.studentId, buildReportHref(params))}
                          className="flex min-w-0 items-center gap-2 text-label-md text-primary hover:underline"
                        >
                          <span className="w-4 text-caption text-on-surface-variant">
                            {i + 1}.
                          </span>
                          <span className="truncate">{r.studentName}</span>
                        </Link>
                        <StatusPill
                          tone={r.ruleLevel === "blocked" ? "danger" : "warn"}
                        >
                          {r.absencePercent}% חיסורים
                        </StatusPill>
                      </li>
                    ))}
                  </ul>
                </Section>
              )}
              {trendMonths.length > 0 && (
                <div
                  className={
                    topAbsentees.length > 0 ? "lg:col-span-2" : "lg:col-span-3"
                  }
                >
                  <Section
                    icon="trending_up"
                    title="מגמת נוכחות חודשית"
                    subtitle="ממוצע לפי סטטוס לאורך התקופה שנבחרה"
                  >
                    <StudentTrendChart months={trendMonths} />
                  </Section>
                </div>
              )}
            </div>
          )}

          {reportRows.length > 0 && (
          <div
            data-print-regular=""
            data-print-scope={params.lessonId || params.subject ? "selected-lesson" : undefined}
          >
          <Section
            icon="table_view"
            title={printTitle}
            subtitle={`שנה ${activeYear.name} · שורה לכל תלמידה לפי הסינון`}
            bodyBleed
            className="print:border-0"
            headerClassName="print:hidden"
          >
            <Table
              compact
              headers={[
                { label: "תלמידה", printAttr: { "data-print-scol": "student" } },
                { label: "שכבה", printAttr: { "data-print-scol": "grade" } },
                { label: "כיתה", printAttr: { "data-print-scol": "class" } },
                { label: "מסלול", printAttr: { "data-print-scol": "track" } },
                { label: "התמחות", printAttr: { "data-print-scol": "spec" } },
                { label: "מופעים", printAttr: { "data-print-scol": "total" } },
                { label: "נוכחת", printAttr: { "data-print-scol": "present" } },
                { label: "איחור", printAttr: { "data-print-scol": "late" } },
                { label: "נעדרה", printAttr: { "data-print-scol": "absent" } },
                { label: "הדפסה", printAttr: { className: "print:hidden" } },
                { label: "לא סומן", printAttr: { "data-print-scol": "unmarked" } },
                { label: "% חיסורים", printAttr: { "data-print-scol": "percent" } },
                {
                  label: "סטטוס",
                  printAttr: { "data-print-scol": "status", className: "hidden print:table-cell" },
                },
              ]}
            >
              {reportRows.map((row) => (
                <TableRow key={row.studentId}>
                  <TableCell compact className="font-medium text-primary" data-print-scol="student">
                    <Link
                      href={studentCardFromReportHref(row.studentId, buildReportHref(params))}
                      className="hover:underline"
                    >
                      {row.studentName}
                    </Link>
                  </TableCell>
                  <TableCell compact className="text-on-surface-variant" data-print-scol="grade">
                    {row.gradeName}
                  </TableCell>
                  <TableCell compact className="text-on-surface-variant" data-print-scol="class">
                    {row.className}
                  </TableCell>
                  <TableCell compact className="text-on-surface-variant" data-print-scol="track">
                    {row.trackName}
                  </TableCell>
                  <TableCell compact className="text-on-surface-variant" data-print-scol="spec">
                    {row.specName}
                  </TableCell>
                  <TableCell compact className="print-num" data-print-scol="total">{row.totalRequired}</TableCell>
                  <TableCell compact className="print-num text-attendance-present" data-print-scol="present">
                    {row.presentOnlyCount}
                  </TableCell>
                  <TableCell compact className="print-num text-attendance-late" data-print-scol="late">
                    {row.lateCount}
                  </TableCell>
                  <TableCell compact className="print-num text-attendance-absent" data-print-scol="absent">
                    {row.absentCount}
                  </TableCell>
                  <TableCell compact className="print:hidden">
                    <ReportStudentPrintButtons
                      studentId={row.studentId}
                      studentName={row.studentName}
                      notes={printNotes}
                    />
                  </TableCell>
                  <TableCell compact className="print-num text-on-surface-variant" data-print-scol="unmarked">
                    {row.unmarkedCount}
                  </TableCell>
                  <TableCell
                    compact
                    data-print-scol="percent"
                    className={cn(
                      "print-num font-semibold",
                      row.ruleLevel === "blocked" && "text-attendance-absent",
                      row.ruleLevel === "warning" && "text-attendance-late",
                      row.ruleLevel === "ok" && "text-attendance-present"
                    )}
                  >
                    {row.absencePercent}%
                  </TableCell>
                  <TableCell compact className="print-status hidden print:table-cell" data-print-scol="status">
                    <StatusPill
                      tone={
                        row.ruleLevel === "blocked"
                          ? "danger"
                          : row.ruleLevel === "warning"
                            ? "warn"
                            : "ok"
                      }
                    >
                      {row.ruleLabel}
                    </StatusPill>
                  </TableCell>
                </TableRow>
              ))}
            </Table>
          </Section>
          </div>
          )}

          {(params.teacherId ||
            params.subject ||
            params.lessonId ||
            params.studentId) &&
            lessonRows.length > 0 && (
            <div data-print-regular="">
            {params.studentId ? (
              <ReportBlockedLessons
                lessons={lessonRows
                  .filter((row) => !row.poolMember && row.makeupTier === "blocked")
                  .map((row) => ({
                    id: row.lessonId,
                    subject: row.lessonId.startsWith("pool:")
                      ? row.printPoolName || row.subject
                      : row.subject,
                    teacherName: row.teacherName,
                    absencePercent: row.absencePercent,
                    poolMembers: row.lessonId.startsWith("pool:") ? row.poolMembers : undefined,
                  }))}
              />
            ) : null}
            <Section
              icon="menu_book"
              title={
                params.studentId
                  ? "שיעורים לפי התלמידה"
                  : params.teacherId
                    ? "שיעורים לפי המורה"
                    : "שיעורים לפי הסינון"
              }
              subtitle={
                params.lessonId
                  ? "בחרי שיעור אחר כדי לחזור לרשימה, או לחצי על מופע למטה"
                  : "שורה לכל שיעור. שיעורים שקובצו נספרים יחד, והאחוז נקבע בשורת הסיכום. לחצי על שיעור כדי לראות מופעים. עמודת «מה נדרש» לפי מעל 20%/40%/60%."
              }
              bodyBleed
              className="print:border-0"
            >
              {params.lessonId && (
                <div className="mb-3 px-4 print:hidden">
                  <Link
                    href={buildReportHref(params, { lessonId: null })}
                    className="font-label-md text-label-md text-primary hover:underline"
                  >
                    ← כל השיעורים
                  </Link>
                </div>
              )}
              <Table
                compact
                headers={[
                  { label: "שיעור", printAttr: { "data-print-lcol": "subject" } },
                  { label: "מורה", printAttr: { "data-print-lcol": "teacher" } },
                  { label: "יום", printAttr: { "data-print-lcol": "day" } },
                  { label: "מופעים", printAttr: { "data-print-lcol": "total" } },
                  { label: "נוכחת", printAttr: { "data-print-lcol": "present" } },
                  { label: "איחור", printAttr: { "data-print-lcol": "late" } },
                  { label: "נעדרה", printAttr: { "data-print-lcol": "absent" } },
                  { label: "לא סומן", printAttr: { "data-print-lcol": "unmarked" } },
                  { label: "% חיסורים", printAttr: { "data-print-lcol": "percent" } },
                  {
                    label: "סטטוס",
                    printAttr: { "data-print-lcol": "status", className: "hidden print:table-cell" },
                  },
                  { label: "מה נדרש", printAttr: { "data-print-lcol": "makeup" } },
                ]}
              >
                {lessonRows.map((row) => (
                  <TableRow
                    key={row.lessonId}
                    data-print-lesson={row.lessonId}
                    className={
                      row.poolMember
                        ? "print:hidden"
                        : row.lessonId.startsWith("pool:")
                          ? "bg-surface-container-low print-pool-row"
                          : params.lessonId === row.lessonId
                            ? "bg-primary/5"
                            : undefined
                    }
                  >
                    <TableCell compact className="font-medium text-primary" data-print-lcol="subject">
                      {row.lessonId.startsWith("pool:") ? (
                        <>
                          <span className="print:hidden">{row.subject}</span>
                          <span className="hidden print:inline">{row.printPoolName || row.subject}</span>
                          <PrintPoolMembers members={row.poolMembers ?? []} />
                        </>
                      ) : (
                      <Link
                        href={buildReportHref(params, { lessonId: row.lessonId })}
                        className="hover:underline"
                      >
                        {row.subject}
                        {row.billingLabel ? (
                          <span
                            data-print-lcol="billing"
                            className="mt-0.5 block font-caption text-caption font-normal text-on-surface-variant"
                          >
                            {row.billingLabel}
                          </span>
                        ) : null}
                      </Link>
                      )}
                    </TableCell>
                    <TableCell compact className="report-teacher-name font-semibold text-on-surface" data-print-lcol="teacher">
                      {row.lessonId.startsWith("pool:") && (row.poolMembers?.length ?? 0) > 0 ? (
                        <>
                          <span className="print:hidden">{row.teacherName || "—"}</span>
                          <span className="hidden print:inline" />
                        </>
                      ) : (
                        row.teacherName || "—"
                      )}
                    </TableCell>
                    <TableCell compact className="text-on-surface-variant" data-print-lcol="day">
                      {row.dayLabel}
                    </TableCell>
                    <TableCell compact className="print-num" data-print-lcol="total">{row.totalRequired}</TableCell>
                    <TableCell compact className="print-num text-attendance-present" data-print-lcol="present">
                      {row.presentOnlyCount}
                    </TableCell>
                    <TableCell compact className="print-num text-attendance-late" data-print-lcol="late">
                      {row.lateCount}
                    </TableCell>
                    <TableCell compact className="print-num text-attendance-absent" data-print-lcol="absent">
                      {row.absentCount}
                    </TableCell>
                    <TableCell compact className="print-num text-on-surface-variant" data-print-lcol="unmarked">
                      {row.unmarkedCount}
                    </TableCell>
                    <TableCell
                      compact
                      data-print-lcol="percent"
                      className={cn(
                        "print-num font-semibold",
                        !row.poolMember &&
                          (row.ruleLevel === "blocked" || row.makeupTier !== "none") &&
                          "text-attendance-absent",
                        !row.poolMember &&
                          row.ruleLevel === "warning" &&
                          row.makeupTier === "none" &&
                          "text-attendance-late",
                        !row.poolMember &&
                          row.ruleLevel === "ok" &&
                          row.makeupTier === "none" &&
                          "text-attendance-present"
                      )}
                    >
                      {row.poolMember ? "—" : `${row.absencePercent}%`}
                    </TableCell>
                    <TableCell compact className="print-status hidden print:table-cell" data-print-lcol="status">
                      {row.poolMember ? (
                        <span className="text-on-surface-variant">לפי הקיבוץ</span>
                      ) : (
                      <StatusPill
                        tone={
                          row.ruleLevel === "blocked"
                            ? "danger"
                            : row.ruleLevel === "warning"
                              ? "warn"
                              : "ok"
                        }
                      >
                        {row.ruleLabel}
                      </StatusPill>
                      )}
                    </TableCell>
                    <TableCell compact className="print-makeup" data-print-lcol="makeup">
                      {row.poolMember ? (
                        <span className="text-on-surface-variant">—</span>
                      ) : row.makeupAction ? (
                        <span
                          data-print-makeup-pool={
                            row.lessonId.startsWith("pool:") ? row.lessonId : undefined
                          }
                        >
                          <StatusPill
                            tone={
                              row.makeupTier === "blocked" || row.makeupTier === "tier2"
                                ? "danger"
                                : "warn"
                            }
                          >
                            {row.makeupAction}
                          </StatusPill>
                        </span>
                      ) : (
                        <span className="text-on-surface-variant">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </Table>
            </Section>
            </div>
          )}

          {params.lessonId && (
            <div data-print-regular="" data-print-lesson={params.lessonId}>
            <Section
              icon="event_repeat"
              title={
                selectedLessonMeta
                  ? `מופעים · ${selectedLessonMeta.subject}`
                  : "מופעי השיעור"
              }
              subtitle={
                params.studentId
                  ? "סטטוס התלמידה בכל מופע. לחצי על תאריך לפירוט."
                  : "לחצי על מופע כדי לראות נוכחות של כל תלמידה"
              }
              bodyBleed
              className="print:border-0"
            >
              {occurrenceRows.length === 0 ? (
                <p className="px-4 py-6 text-body-md text-on-surface-variant">
                  אין מופעים לשיעור זה בטווח השנה הפעילה.
                </p>
              ) : (
                <Table
                  headers={
                    params.studentId
                      ? ["תאריך", "סטטוס", "נוכחות"]
                      : ["תאריך", "תלמידות", "נוכחת", "איחור", "נעדרה", "לא סומן", "נוכחות"]
                  }
                >
                  {occurrenceRows.map((row) => (
                    <TableRow
                      key={row.occurrenceId}
                      className={
                        params.occurrenceId === row.occurrenceId ? "bg-primary/5" : undefined
                      }
                    >
                      <TableCell className="font-label-md text-label-md text-primary">
                        <Link
                          href={buildReportHref(params, { occurrenceId: row.occurrenceId })}
                          className="hover:underline"
                        >
                          {formatHebrewDate(row.date)}
                        </Link>
                      </TableCell>
                      {params.studentId ? (
                        <TableCell className="text-on-surface">
                          {row.studentStatus ?? "לא סומן"}
                        </TableCell>
                      ) : (
                        <>
                          <TableCell className="text-on-surface">{row.totalRequired}</TableCell>
                          <TableCell className="text-attendance-present">
                            {row.presentOnlyCount}
                          </TableCell>
                          <TableCell className="text-attendance-late">{row.lateCount}</TableCell>
                          <TableCell className="text-attendance-absent">{row.absentCount}</TableCell>
                          <TableCell className="text-on-surface-variant">
                            {row.unmarkedCount}
                          </TableCell>
                        </>
                      )}
                      <TableCell>
                        <Link
                          href={`/attendance?date=${row.date}&occurrenceId=${row.occurrenceId}`}
                          className="font-label-md text-label-md text-primary hover:underline print:hidden"
                        >
                          פתיחה
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))}
                </Table>
              )}
            </Section>
            </div>
          )}

          {params.occurrenceId && (
            <div data-print-regular="" data-print-lesson={params.lessonId ?? undefined}>
            <Section
              icon="how_to_reg"
              title="נוכחות במופע"
              subtitle={
                occurrenceRows.find((o) => o.occurrenceId === params.occurrenceId)
                  ? formatHebrewDate(
                      occurrenceRows.find((o) => o.occurrenceId === params.occurrenceId)!.date
                    )
                  : undefined
              }
              bodyBleed
              className="print:border-0"
            >
              <div className="mb-3 px-4 print:hidden">
                <Link
                  href={buildReportHref(params, { occurrenceId: null })}
                  className="font-label-md text-label-md text-primary hover:underline"
                >
                  ← כל המופעים
                </Link>
              </div>
              {occurrenceStudentRows.length === 0 ? (
                <p className="px-4 py-6 text-body-md text-on-surface-variant">
                  אין תלמידות למופע זה לפי הסינון.
                </p>
              ) : (
                <Table headers={["תלמידה", "שכבה", "כיתה", "סטטוס"]}>
                  {occurrenceStudentRows.map((row) => (
                    <TableRow key={row.studentId}>
                      <TableCell className="font-label-md text-label-md text-primary">
                        {row.studentName}
                      </TableCell>
                      <TableCell className="text-on-surface-variant">{row.gradeName}</TableCell>
                      <TableCell className="text-on-surface-variant">{row.className}</TableCell>
                      <TableCell className="text-on-surface">{row.status}</TableCell>
                    </TableRow>
                  ))}
                </Table>
              )}
            </Section>
            </div>
          )}
          <ReportDetailPrint students={detailStudents} />
          <ReportPrintFooter studentCount={reportRows.length} />
        </>
      )}
    </div>
    </ReportCardPrintProvider>
  );
}
