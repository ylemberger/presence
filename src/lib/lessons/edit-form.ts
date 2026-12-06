import type { SupabaseClient } from "@supabase/supabase-js";
import type { ActivityRange, AttendanceRule } from "@/types/database";
import { audienceForLesson, audienceMapFromRows } from "@/lib/lessons/autoAssign";
import { slotsFromLessonAndRows } from "@/lib/lessons/weekly-slots";
import { fetchAllPages } from "@/lib/supabase/paged";
import { embedOne } from "@/lib/supabase/embed";
import { compareByFamilyName } from "@/lib/students/sort";
import { filterFixedGrades } from "@/lib/years/grades";
import {
  salaryDisplayFields,
  uniqueSalaryAssignments,
} from "@/lib/teachers/salary-display";
import {
  fetchTeacherSourceRecords,
  groupSourceRowsByTeacher,
} from "@/lib/teachers/source-records";
import type { LessonFormDraft, LessonFormTeacher, LessonsFormProps } from "@/app/(dashboard)/lessons/LessonsForm";

export type LessonEditBundle = {
  form: Omit<LessonsFormProps, "initial" | "cancelHref" | "onCreated" | "onCancel" | "attendanceRecorded">;
  draft: LessonFormDraft;
  attendanceRecorded: boolean;
  markedMeetings: { id: string; date: string }[];
};

function one<T>(value: unknown): T | null {
  if (!value) return null;
  return (Array.isArray(value) ? value[0] : value) as T;
}

/** Catalog + draft for the same lesson editor used on the lessons tab. Loaded only when edit is opened. */
export async function loadLessonEditBundle(
  supabase: SupabaseClient,
  yearId: string,
  lessonId: string
): Promise<LessonEditBundle | null> {
  const [lessonRes, teachersRes, sourceRows, gradesRes, classesRes, tracksRes, specsRes, subjectsRes, rangesRes, rulesRes, audienceRes, slotRes] =
    await Promise.all([
      supabase
        .from("lessons")
        .select(
          "id, academic_year_id, subject, subject_id, grade_id, class_id, track_id, specialization_id, billing_type, for_psychology, day_of_week, lesson_number, period_count, repeat_every_weeks, activity_range_id, attendance_rule_id, subjects(name), teacher_teaching_assignments(teacher_id)"
        )
        .eq("id", lessonId)
        .eq("academic_year_id", yearId)
        .maybeSingle(),
      supabase.from("teachers").select("id, full_name, identity_number").order("full_name"),
      fetchTeacherSourceRecords(supabase),
      supabase.from("grades").select("id, name").eq("academic_year_id", yearId).order("name"),
      supabase.from("classes").select("id, name, grade_id").eq("academic_year_id", yearId).order("name"),
      supabase.from("tracks").select("id, name").eq("academic_year_id", yearId).order("name"),
      supabase.from("specializations").select("id, name").eq("academic_year_id", yearId).order("name"),
      supabase.from("subjects").select("id, name").eq("academic_year_id", yearId).order("name"),
      supabase.from("activity_ranges").select("*"),
      supabase.from("attendance_rules").select("*"),
      supabase
        .from("lesson_audience")
        .select("lesson_id, grade_id, class_id, track_id, specialization_id")
        .eq("lesson_id", lessonId),
      supabase
        .from("lesson_weekly_slots")
        .select("day_of_week, lesson_number, period_count")
        .eq("lesson_id", lessonId),
    ]);

  const lesson = lessonRes.data;
  if (lessonRes.error || !lesson) return null;

  const [yearStudents, namedRows, markedRows] = await Promise.all([
    fetchAllPages<{ student_id: string; students: unknown }>((from, to) =>
      supabase
        .from("student_assignments")
        .select("student_id, students(id, full_name, is_active)")
        .eq("academic_year_id", yearId)
        .is("end_date", null)
        .range(from, to)
    ),
    fetchAllPages<{ student_id: string }>((from, to) =>
      supabase
        .from("student_lesson_assignments")
        .select("student_id")
        .eq("lesson_id", lessonId)
        .eq("assignment_type", "manual")
        .is("end_date", null)
        .range(from, to)
    ),
    fetchAllPages<{ id: string; occurrence_date: string }>((from, to) =>
      supabase
        .from("lesson_occurrences")
        .select("id, occurrence_date, attendance!inner(id)")
        .eq("lesson_id", lessonId)
        .order("occurrence_date")
        .range(from, to)
    ),
  ]);

  const identityToTeacherId = new Map(
    (teachersRes.data ?? []).flatMap((t) =>
      t.identity_number ? [[t.identity_number, t.id] as const] : []
    )
  );
  const sourcesByTeacher = groupSourceRowsByTeacher(sourceRows, identityToTeacherId);
  const teachers: LessonFormTeacher[] = (teachersRes.data ?? [])
    .map((t) => ({
      id: t.id,
      full_name: t.full_name,
      salaryAssignments: uniqueSalaryAssignments(
        (sourcesByTeacher.get(t.id) ?? []).map((s) => salaryDisplayFields(s))
      ),
    }))
    .sort(compareByFamilyName);

  const students = [
    ...new Map(
      yearStudents
        .map((row) => {
          const s = embedOne<{ id: string; full_name: string; is_active?: boolean | null }>(row.students);
          return s?.is_active === false ? null : s ? ([s.id, { id: s.id, full_name: s.full_name }] as const) : null;
        })
        .filter((v): v is readonly [string, { id: string; full_name: string }] => Boolean(v))
    ).values(),
  ].sort(compareByFamilyName);

  const audience = audienceForLesson(
    {
      id: lesson.id,
      grade_id: lesson.grade_id,
      class_id: lesson.class_id,
      track_id: lesson.track_id,
      specialization_id: lesson.specialization_id,
    },
    audienceMapFromRows(audienceRes.data ?? [])
  );
  const namedOnly =
    !lesson.for_psychology &&
    audience.grade_ids.length === 0 &&
    audience.class_ids.length === 0 &&
    audience.track_ids.length === 0 &&
    audience.specialization_ids.length === 0;
  const slots = slotsFromLessonAndRows(lesson, slotRes.data ?? []);
  const seenMeetings = new Set<string>();
  const markedMeetings = markedRows.flatMap((row) => {
    if (!row.id || seenMeetings.has(row.id)) return [];
    seenMeetings.add(row.id);
    return [{ id: row.id, date: row.occurrence_date }];
  });

  const draft: LessonFormDraft = {
    id: lesson.id,
    lessonName: lesson.subject,
    subjectName: one<{ name: string }>(lesson.subjects)?.name ?? "",
    teacherId: one<{ teacher_id: string }>(lesson.teacher_teaching_assignments)?.teacher_id ?? "",
    billingType: lesson.billing_type === "specialization" ? "specialization" : "mandatory",
    forPsychology: Boolean(lesson.for_psychology),
    audienceKind: lesson.for_psychology ? "psychology" : namedOnly ? "named" : "catalog",
    gradeIds: audience.grade_ids,
    classIds: audience.class_ids,
    trackIds: audience.track_ids,
    specializationIds: audience.specialization_ids,
    wholeGrade:
      lesson.billing_type === "mandatory" &&
      !lesson.for_psychology &&
      !namedOnly &&
      audience.class_ids.length === 0 &&
      audience.track_ids.length === 0 &&
      audience.specialization_ids.length === 0,
    namedStudentIds: [...new Set(namedRows.map((row) => row.student_id))],
    weeklySlots: slots,
    repeatEveryWeeks: lesson.repeat_every_weeks === 2 ? 2 : 1,
    dayOfWeek: slots[0]?.dayOfWeek ?? lesson.day_of_week,
    lessonNumber: slots[0]?.lessonNumber ?? lesson.lesson_number,
    periodCount: slots[0]?.periodCount ?? lesson.period_count ?? 1,
    activityRangeId: lesson.activity_range_id,
    attendanceRuleId: lesson.attendance_rule_id,
  };

  return {
    form: {
      yearId,
      teachers,
      grades: filterFixedGrades(gradesRes.data ?? []),
      classes: classesRes.data ?? [],
      tracks: tracksRes.data ?? [],
      specializations: specsRes.data ?? [],
      ranges: (rangesRes.data ?? []) as ActivityRange[],
      rules: (rulesRes.data ?? []) as AttendanceRule[],
      subjects: subjectsRes.data ?? [],
      students,
    },
    draft,
    attendanceRecorded: markedMeetings.length > 0,
    markedMeetings,
  };
}
