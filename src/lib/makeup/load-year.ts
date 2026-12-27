import { createClient } from "@/lib/supabase/server";
import { fetchAllPages } from "@/lib/supabase/paged";
import { fetchAttendanceForOccurrences } from "@/lib/attendance/load-occurrences";
import { fetchAttendancePools, type PoolCatalog } from "@/lib/attendance/pools";
import {
  audienceForLesson,
  audienceMapFromRows,
} from "@/lib/lessons/autoAssign";
import { embeddedTeacher } from "@/lib/supabase/embed";
import { computeStudentLessonStats, type MakeupLessonStat } from "@/lib/makeup/student-lessons";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type MakeupYearLesson = {
  id: string;
  subject: string;
  subject_id: string | null;
  attendance_rule_id: string | null;
  attendance_rules: unknown;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
  subjects: unknown;
  teacher_teaching_assignments: unknown;
};

export type MakeupYearStudent = {
  id: string;
  full_name: string;
  chetz_program: boolean | null;
};

export type MakeupYearPlacement = {
  student_id: string;
  start_date: string;
  end_date: string | null;
  class_id: string | null;
};

export type MakeupYearAudienceRow = {
  lesson_id: string;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
};

export type MakeupYearData = {
  students: MakeupYearStudent[];
  lessons: MakeupYearLesson[];
  placements: MakeupYearPlacement[];
  currentClassIdByStudent: Map<string, string>;
  poolCatalog: PoolCatalog;
  stats: MakeupLessonStat[];
  audienceRows: MakeupYearAudienceRow[];
};

function parentName(lesson: { subject: string; subjects?: unknown }): string {
  const embedded = lesson.subjects as { name: string } | { name: string }[] | null | undefined;
  const name = Array.isArray(embedded) ? embedded[0]?.name : embedded?.name;
  return (name ?? "").trim() || lesson.subject;
}

/** Year-scoped makeup inputs. Attendance is loaded only for this year's meetings. */
export async function loadMakeupYearData(
  supabase: Supabase,
  yearId: string
): Promise<MakeupYearData> {
  const [
    students,
    lessons,
    audienceRows,
    placements,
    lessonLinks,
    occurrences,
    poolCatalog,
  ] = await Promise.all([
    fetchAllPages<MakeupYearStudent>((from, to) =>
      supabase
        .from("students")
        .select("id, full_name, chetz_program")
        .eq("is_active", true)
        .order("full_name")
        .range(from, to),
      { strict: true }
    ),
    fetchAllPages<MakeupYearLesson>(
      (from, to) =>
        supabase
          .from("lessons")
          .select(
            "id, subject, subject_id, attendance_rule_id, attendance_rules(max_allowed_absence_percent), class_id, track_id, specialization_id, subjects(name), teacher_teaching_assignments(teacher_id, teachers(full_name))"
          )
          .eq("academic_year_id", yearId)
          .order("subject")
          .range(from, to),
      { strict: true }
    ),
    fetchAllPages<{
      lesson_id: string;
      grade_id: string | null;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
    }>(
      (from, to) =>
        supabase
          .from("lesson_audience")
          .select("lesson_id, grade_id, class_id, track_id, specialization_id")
          .range(from, to),
      { strict: true }
    ),
    fetchAllPages<MakeupYearPlacement>(
      (from, to) =>
        supabase
          .from("student_assignments")
          .select("student_id, start_date, end_date, class_id")
          .eq("academic_year_id", yearId)
          .range(from, to),
      { strict: true }
    ),
    fetchAllPages<{
      student_id: string;
      lesson_id: string;
      start_date: string;
      end_date: string | null;
    }>(
      (from, to) =>
        supabase
          .from("student_lesson_assignments")
          .select("student_id, lesson_id, start_date, end_date, lessons!inner(academic_year_id)")
          .eq("lessons.academic_year_id", yearId)
          .is("end_date", null)
          .range(from, to),
      { strict: true, parallel: 3 }
    ),
    fetchAllPages<{
      id: string;
      occurrence_date: string;
      status: string;
      lesson_id: string;
    }>(
      (from, to) =>
        supabase
          .from("lesson_occurrences")
          .select("id, occurrence_date, status, lesson_id, lessons!inner(academic_year_id)")
          .eq("lessons.academic_year_id", yearId)
          .neq("status", "cancelled")
          .range(from, to),
      { strict: true, parallel: 4 }
    ),
    fetchAttendancePools(supabase, yearId),
  ]);

  const attendance = await fetchAttendanceForOccurrences<{
    student_id: string;
    lesson_occurrence_id: string;
    status: string;
  }>(
    supabase,
    occurrences.map((row) => row.id),
    "student_id, lesson_occurrence_id, status",
    undefined,
    { strict: true }
  );

  const yearLessonIds = new Set(lessons.map((lesson) => lesson.id));
  const yearAudienceRows = audienceRows.filter((row) => yearLessonIds.has(row.lesson_id));
  const audienceMap = audienceMapFromRows(yearAudienceRows);
  const currentClassIdByStudent = new Map<string, string>();
  for (const row of placements) {
    if (row.end_date == null && row.class_id) {
      currentClassIdByStudent.set(row.student_id, row.class_id);
    }
  }

  const stats = computeStudentLessonStats({
    lessonLinks,
    lessons,
    placements,
    occurrences,
    attendance,
    poolCatalog,
    parentName,
    audienceOf: (lesson) => audienceForLesson(lesson, audienceMap),
    teacherIdOf: (lesson) =>
      embeddedTeacher(
        (lesson as { teacher_teaching_assignments?: unknown }).teacher_teaching_assignments
      )?.id ?? null,
  });

  return {
    students,
    lessons,
    placements,
    currentClassIdByStudent,
    poolCatalog,
    stats,
    audienceRows: yearAudienceRows,
  };
}

export function makeupParentName(lesson: { subject: string; subjects?: unknown }): string {
  return parentName(lesson);
}
