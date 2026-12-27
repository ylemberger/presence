import { PageHeader } from "@/components/ui/PageHeader";
import {
  audienceForLesson,
  audienceMapFromRows,
  studentMatchesLesson,
} from "@/lib/lessons/autoAssign";
import { formatLessonOptionLabel } from "@/lib/lessons/hours";
import { embeddedTeacher } from "@/lib/supabase/embed";
import {
  chunkIds,
  fetchAllPages,
  fetchAssignmentsByLessons,
  startEarly,
} from "@/lib/supabase/paged";
import { viewerMayReadStudentCard } from "@/lib/auth/allowed-emails";
import { createClient, requireAuthenticatedUser } from "@/lib/supabase/server";
import { getActiveAcademicYear, getAllAcademicYears } from "@/lib/utils";
import { filterFixedGrades, isYearGGradeName } from "@/lib/years/grades";
import { StudentsDirectory } from "./StudentsDirectory";
import { RepairPromotionsButton } from "../settings/RepairPromotionsButton";
import type { Student } from "@/types/database";
import type { SupabaseClient } from "@supabase/supabase-js";

async function fetchOpenLessonAssignments(
  supabase: SupabaseClient,
  yearLessonIds: string[]
): Promise<{ student_id: string; lesson_id: string }[]> {
  return fetchAssignmentsByLessons<{ student_id: string; lesson_id: string }>(
    supabase,
    yearLessonIds,
    "student_id, lesson_id",
    true
  );
}

type YearAssignment = {
  student_id: string;
  grade_id: string;
  class_id: string;
  track_id: string;
  specialization_id: string | null;
  secondary_specialization_id: string | null;
  is_psychology: boolean;
  start_date: string;
  end_date: string | null;
};

/** Prefer open placement; otherwise the latest assignment in that year (archive). */
function pickPlacementForYear(rows: YearAssignment[]): Map<string, YearAssignment> {
  const byStudent = new Map<string, YearAssignment>();
  const sorted = [...rows].sort((a, b) => {
    if (a.end_date === null && b.end_date !== null) return -1;
    if (a.end_date !== null && b.end_date === null) return 1;
    return b.start_date.localeCompare(a.start_date);
  });
  for (const row of sorted) {
    if (!byStudent.has(row.student_id)) byStudent.set(row.student_id, row);
  }
  return byStudent;
}

export default async function StudentsPage() {
  const [activeYear, allYears, supabase] = await Promise.all([
    getActiveAcademicYear(),
    getAllAcademicYears(),
    createClient(),
  ]);

  const studentsPromise = startEarly(fetchAllPages<Student>((from, to) =>
    supabase
      .from("students")
      .select(
        "id, full_name, first_name, last_name, mi, identity_number, cohort_number, birth_date, birth_date_hebrew, address, city, phone, father_phone, mother_phone, student_phone, high_school, chetz_program, is_active, personal_note, created_at"
      )
      .eq("is_active", true)
      .order("full_name")
      .range(from, to)
  ));

  const assignments: Record<
    string,
    {
      gradeId: string;
      classId: string;
      trackId: string;
      specId: string | null;
      secondarySpecId: string | null;
      className: string;
      gradeName: string;
      trackName: string;
      specializationName: string;
      secondarySpecializationName: string;
      isPsychology: boolean;
    }
  > = {};

  let yearOptions = null;
  const placedStudentIds = new Set<string>();

  if (activeYear) {
    const [
      yearAssignments,
      { data: grades },
      { data: classes },
      { data: tracks },
      { data: specializations },
      yearLessons,
    ] = await Promise.all([
      fetchAllPages<YearAssignment>((from, to) =>
        supabase
          .from("student_assignments")
          .select(
            "student_id, grade_id, class_id, track_id, specialization_id, secondary_specialization_id, is_psychology, start_date, end_date"
          )
          .eq("academic_year_id", activeYear.id)
          .range(from, to)
      ),
      supabase.from("grades").select("*").eq("academic_year_id", activeYear.id).order("name"),
      supabase.from("classes").select("*").eq("academic_year_id", activeYear.id).order("name"),
      supabase.from("tracks").select("*").eq("academic_year_id", activeYear.id).order("name"),
      supabase
        .from("specializations")
        .select("*")
        .eq("academic_year_id", activeYear.id)
        .order("name"),
      fetchAllPages<{
        id: string;
        subject: string;
        day_of_week: number;
        lesson_number: number;
        period_count: number | null;
        billing_type: string;
        for_psychology: boolean | null;
        grade_id: string | null;
        class_id: string | null;
        track_id: string | null;
        specialization_id: string | null;
        subjects: unknown;
        teacher_teaching_assignments: unknown;
      }>((from, to) =>
        supabase
          .from("lessons")
          .select(
            "id, subject, day_of_week, lesson_number, period_count, billing_type, for_psychology, grade_id, class_id, track_id, specialization_id, subjects(name), teacher_teaching_assignments(teacher_id, teachers(full_name))"
          )
          .eq("academic_year_id", activeYear.id)
          .order("subject")
          .range(from, to)
      ),
    ]);

    const gradeNameById = new Map((grades ?? []).map((g) => [g.id, g.name]));
    const classNameById = new Map((classes ?? []).map((c) => [c.id, c.name]));
    const trackNameById = new Map((tracks ?? []).map((t) => [t.id, t.name]));
    const specNameById = new Map((specializations ?? []).map((s) => [s.id, s.name]));

    const picked = pickPlacementForYear(yearAssignments);
    for (const [studentId, a] of picked) {
      placedStudentIds.add(studentId);
      assignments[studentId] = {
        gradeId: a.grade_id,
        classId: a.class_id,
        trackId: a.track_id,
        specId: a.specialization_id,
        secondarySpecId: a.secondary_specialization_id,
        className: classNameById.get(a.class_id) ?? "לא משובצת",
        gradeName: gradeNameById.get(a.grade_id) ?? "—",
        trackName: trackNameById.get(a.track_id) ?? "—",
        specializationName: a.specialization_id
          ? specNameById.get(a.specialization_id) ?? "—"
          : "—",
        secondarySpecializationName: a.secondary_specialization_id
          ? specNameById.get(a.secondary_specialization_id) ?? "—"
          : "—",
        isPsychology: Boolean(a.is_psychology),
      };
    }

    const yearLessonIds = yearLessons.map((lesson) => lesson.id);
    const [openLessonAssignments, audienceRows, exclusionRows] = await Promise.all([
      fetchOpenLessonAssignments(supabase, yearLessonIds),
      yearLessonIds.length > 0
        ? Promise.all(
            chunkIds(yearLessonIds).map((chunk) =>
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
                  .in("lesson_id", chunk)
                  .range(from, to)
              )
            )
          ).then((pages) => pages.flat())
        : Promise.resolve(
            [] as {
              lesson_id: string;
              grade_id: string | null;
              class_id: string | null;
              track_id: string | null;
              specialization_id: string | null;
            }[]
          ),
      yearLessonIds.length > 0
        ? Promise.all(
            chunkIds(yearLessonIds).map((chunk) =>
              fetchAllPages<{ student_id: string; lesson_id: string }>((from, to) =>
                supabase
                  .from("student_lesson_exclusions")
                  .select("student_id, lesson_id")
                  .in("lesson_id", chunk)
                  .range(from, to)
              )
            )
          ).then((pages) => pages.flat())
        : Promise.resolve([] as { student_id: string; lesson_id: string }[]),
    ]);
    const audienceByLesson = audienceMapFromRows(audienceRows);

    const lessons = yearLessons.map((lesson) => {
      const embedded = lesson.subjects as { name: string } | { name: string }[] | null;
      const subjectName = Array.isArray(embedded)
        ? embedded[0]?.name ?? null
        : embedded?.name ?? null;
      const teacher = embeddedTeacher(lesson.teacher_teaching_assignments);
      const audience = audienceForLesson(
        {
          id: lesson.id as string,
          grade_id: (lesson.grade_id as string | null) ?? null,
          class_id: (lesson.class_id as string | null) ?? null,
          track_id: (lesson.track_id as string | null) ?? null,
          specialization_id: (lesson.specialization_id as string | null) ?? null,
        },
        audienceByLesson
      );
      const teacherName = teacher?.fullName ?? "";
      return {
        id: lesson.id as string,
        subjectKey: (subjectName || String(lesson.subject ?? "")).trim(),
        label: formatLessonOptionLabel({
          subject: String(lesson.subject ?? ""),
          subjectName,
          day_of_week: lesson.day_of_week as number | null,
          lesson_number: lesson.lesson_number as number | null,
          period_count: (lesson.period_count as number | null) ?? 1,
          billing_type: lesson.billing_type as string | null,
        }),
        teacherId: teacher?.id || null,
        teacherName,
        gradeIds: audience.grade_ids.length
          ? audience.grade_ids
          : lesson.grade_id
            ? [String(lesson.grade_id)]
            : [],
        classIds: audience.class_ids,
        trackIds: audience.track_ids,
        specializationIds: audience.specialization_ids,
      };
    });
    const excluded = new Set(
      exclusionRows.map((row) => `${row.student_id}::${row.lesson_id}`)
    );

    const assignedLessonIdsByStudent: Record<string, string[]> = {};
    function addLesson(studentId: string, lessonId: string) {
      if (excluded.has(`${studentId}::${lessonId}`)) return;
      const list = assignedLessonIdsByStudent[studentId] ?? [];
      if (!list.includes(lessonId)) list.push(lessonId);
      assignedLessonIdsByStudent[studentId] = list;
    }
    for (const row of openLessonAssignments) {
      addLesson(row.student_id, row.lesson_id);
    }
    const lessonScopes = yearLessons.map((lesson) => {
      const audience = audienceForLesson(
        {
          id: lesson.id as string,
          grade_id: (lesson.grade_id as string | null) ?? null,
          class_id: (lesson.class_id as string | null) ?? null,
          track_id: (lesson.track_id as string | null) ?? null,
          specialization_id: (lesson.specialization_id as string | null) ?? null,
        },
        audienceByLesson
      );
      return {
        id: lesson.id as string,
        class_id: (lesson.class_id as string | null) ?? null,
        track_id: (lesson.track_id as string | null) ?? null,
        specialization_id: (lesson.specialization_id as string | null) ?? null,
        billing_type: String(lesson.billing_type ?? "mandatory"),
        grade_id: String(lesson.grade_id ?? ""),
        for_psychology: Boolean(lesson.for_psychology),
        audience,
      };
    });
    for (const [studentId, a] of picked) {
      const placement = {
        grade_id: a.grade_id,
        class_id: a.class_id,
        track_id: a.track_id,
        specialization_id: a.specialization_id,
        secondary_specialization_id: a.secondary_specialization_id,
        is_psychology: Boolean(a.is_psychology),
        omitTrackAndSpecialization: isYearGGradeName(gradeNameById.get(a.grade_id)),
      };
      for (const lesson of lessonScopes) {
        if (studentMatchesLesson(placement, lesson)) addLesson(studentId, lesson.id);
      }
    }

    yearOptions = {
      yearId: activeYear.id,
      grades: filterFixedGrades(grades ?? []),
      classes: classes ?? [],
      tracks: tracks ?? [],
      specializations: specializations ?? [],
      lessons,
      assignedLessonIdsByStudent,
    };
  }

  const students = await studentsPromise;
  const rows = students.map((s) => {
      const placed = assignments[s.id];
      const yearG = isYearGGradeName(placed?.gradeName);
      return {
      id: s.id,
      full_name: s.full_name,
      first_name: s.first_name ?? "",
      last_name: s.last_name ?? "",
      mi: s.mi ?? null,
      identity_number: s.identity_number,
      cohort_number: s.cohort_number ?? 1,
      city: s.city ?? null,
      phone: s.phone ?? null,
      father_phone: s.father_phone ?? null,
      mother_phone: s.mother_phone ?? null,
      student_phone: s.student_phone ?? null,
      high_school: s.high_school ?? null,
      chetz_program: yearG ? false : Boolean(s.chetz_program),
      birth_date: s.birth_date ?? null,
      birth_date_hebrew: s.birth_date_hebrew ?? null,
      address: s.address ?? null,
      personal_note: s.personal_note ?? null,
      is_active: s.is_active,
      gradeId: placed?.gradeId ?? "",
      classId: placed?.classId ?? "",
      trackId: yearG ? "" : placed?.trackId ?? "",
      specId: yearG ? null : placed?.specId ?? null,
      secondarySpecId: yearG ? null : placed?.secondarySpecId ?? null,
      className: placed?.className ?? "לא משובצת",
      gradeName: placed?.gradeName ?? "—",
      trackName: yearG ? "—" : placed?.trackName ?? "—",
      specializationName: yearG ? "—" : placed?.specializationName ?? "—",
      secondarySpecializationName: yearG ? "—" : placed?.secondarySpecializationName ?? "—",
      isPsychology: placed?.isPsychology ?? false,
    };
    });

  const activeUnplaced = rows.filter((s) => s.is_active && !placedStudentIds.has(s.id)).length;
  const yearIdx = allYears.findIndex((y) => y.id === activeYear?.id);
  const previousYear = yearIdx >= 0 ? allYears[yearIdx + 1] : allYears[1];

  const { accessRole, user } = await requireAuthenticatedUser();
  const listOnly = accessRole === "viewer";
  const canWrite = accessRole === "editor";
  const canOpenCard = !listOnly || viewerMayReadStudentCard(user.email);

  return (
    <div>
      <div className="print:hidden">
      <PageHeader
        title="תלמידות"
        description={
          listOnly && !canOpenCard
            ? "הרשאת קריאה חלקית. אפשר לחפש, לסנן ולייצא לאקסל. אין פתיחת כרטיס ואין עריכה."
            : listOnly
              ? "הרשאת קריאה. אפשר לחפש, לסנן ולייצא לאקסל, ולפתוח כרטיס. אין הוספה ואין עריכה."
            : canWrite
              ? "כרטסת של התלמידות שלומדות עכשיו. שיבוץ לפי השנה שנבחרה למעלה. מי שיצאה לא מופיעה ברשימה."
              : "הרשאת קריאה. אפשר לחפש, לסנן ולייצא לאקסל, ולפתוח כרטיס. אין הוספה ואין עריכה."
        }
      />
      </div>
      {canWrite && activeUnplaced > 0 && previousYear && (
        <div className="mb-4 rounded-xl border border-primary/20 bg-secondary-container/40 p-4 print:hidden">
          <p className="mb-2 text-body-md font-medium text-on-surface">
            {activeUnplaced} תלמידות פעילות בלי שיבוץ בשנה הנוכחית
          </p>
          <RepairPromotionsButton
            missingCount={activeUnplaced}
            previousYearName={previousYear.name}
          />
        </div>
      )}
      <StudentsDirectory
        students={rows}
        yearOptions={yearOptions}
        viewOnly={listOnly}
        openCard={canOpenCard}
        canWrite={canWrite}
        yearName={activeYear?.name ?? ""}
      />
    </div>
  );
}
