import { createClient } from "@/lib/supabase/server";
import { fetchAllPages } from "@/lib/supabase/paged";
import { embeddedTeacher } from "@/lib/supabase/embed";
import { calcUnitForLesson } from "@/lib/attendance/pools";
import { formatSubjectLessonLabel } from "@/lib/lessons/subject-label";
import { isYearGGradeName } from "@/lib/years/grades";
import { compareByFamilyName } from "@/lib/students/sort";
import { makeupParentName, type MakeupYearData } from "@/lib/makeup/load-year";
import {
  buildBlockingRows,
  type BlockingExamInput,
  type BlockingLessonInput,
  type BlockingOption,
  type BlockingRow,
  type BlockingStudent,
} from "@/lib/makeup/blocking-report";

type Supabase = Awaited<ReturnType<typeof createClient>>;

type Placement = {
  student_id: string;
  start_date: string;
  end_date: string | null;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
  secondary_specialization_id?: string | null;
};

/** Strict reads: a missing exam list would wrongly show completed students as blocked. */
export async function loadBlockingInputs(supabase: Supabase, yearId: string) {
  const [exams, placements, grades] = await Promise.all([
    fetchAllPages<BlockingExamInput>(
      (from, to) =>
        supabase
          .from("makeup_exams")
          .select("id, student_id, lesson_id, subject_id, required_exams, completed_exams, status")
          .eq("academic_year_id", yearId)
          .order("id")
          .range(from, to),
      { strict: true }
    ),
    fetchAllPages<Placement>(
      (from, to) =>
        supabase
          .from("student_assignments")
          .select("*")
          .eq("academic_year_id", yearId)
          .order("id")
          .range(from, to),
      { strict: true }
    ),
    supabase.from("grades").select("id, name").eq("academic_year_id", yearId),
  ]);
  if (grades.error) throw new Error("grades load failed");
  return { exams, placements, grades: (grades.data ?? []) as BlockingOption[] };
}

export function assembleBlockingReport(input: {
  data: Awaited<ReturnType<typeof loadBlockingInputs>>;
  yearData: MakeupYearData;
  classes: BlockingOption[];
  tracks: BlockingOption[];
  specializations: BlockingOption[];
}): { students: BlockingStudent[]; rows: BlockingRow[] } {
  const { data, yearData } = input;
  const index = (list: BlockingOption[]) => {
    const map = new Map(list.map((o) => [o.id, { id: o.id, name: o.name }]));
    return (id: string | null | undefined) => (id ? map.get(id) ?? null : null);
  };
  const grade = index(data.grades);
  const classGroup = index(input.classes);
  const track = index(input.tracks);
  const spec = index(input.specializations);

  const lessons = new Map<string, BlockingLessonInput>();
  for (const l of yearData.lessons) {
    const subject = makeupParentName(l);
    const teacher = embeddedTeacher(l.teacher_teaching_assignments);
    lessons.set(l.id, {
      id: l.id,
      subject,
      label: formatSubjectLessonLabel(subject, l.subject),
      teacher: teacher?.fullName ? { id: teacher.id || teacher.fullName, name: teacher.fullName } : null,
    });
  }

  const rows = buildBlockingRows({
    studentIds: new Set(yearData.students.map((s) => s.id)),
    stats: yearData.stats,
    exams: data.exams,
    lessons,
    unitOf: (id) => calcUnitForLesson(id, yearData.poolCatalog.byLesson),
  });

  // Open placement of this year, otherwise the latest one in this year.
  const current = new Map<string, Placement>();
  for (const p of data.placements) {
    const prev = current.get(p.student_id);
    if (!prev) {
      current.set(p.student_id, p);
      continue;
    }
    const prevOpen = prev.end_date == null;
    const open = p.end_date == null;
    if ((open && !prevOpen) || (open === prevOpen && p.start_date > prev.start_date)) {
      current.set(p.student_id, p);
    }
  }

  const inReport = new Set(rows.map((r) => r.studentId));
  const students = yearData.students
    .filter((s) => inReport.has(s.id))
    .sort(compareByFamilyName)
    .map((s) => {
      const p = current.get(s.id);
      const g = grade(p?.grade_id);
      const yearG = isYearGGradeName(g?.name);
      const specs = yearG
        ? []
        : [spec(p?.specialization_id), spec(p?.secondary_specialization_id)].filter(
            (o, i, all): o is BlockingOption =>
              Boolean(o) && all.findIndex((x) => x?.id === o?.id) === i
          );
      return {
        id: s.id,
        name: s.full_name,
        grade: g,
        classGroup: classGroup(p?.class_id),
        track: yearG ? null : track(p?.track_id),
        specializations: specs,
        chetz: !yearG && Boolean(s.chetz_program),
      };
    });
  return { students, rows };
}
