import {
  evaluateMakeupRequirement,
  summarizeAttendance,
  type MakeupTier,
} from "@/lib/attendance/calculator";
import { calcUnitForLesson, type PoolCatalog } from "@/lib/attendance/pools";
import { isDateInRange } from "@/lib/dates/hebrew";
import type { AttendanceStatus } from "@/types/database";

export type MakeupLessonStat = {
  studentId: string;
  unitKey: string;
  lessonId: string;
  /** Every lesson of this student inside the calc unit. */
  memberLessonIds?: string[];
  subjectId: string;
  subject: string;
  classId: string | null;
  trackId: string | null;
  specializationId: string | null;
  classIds: string[];
  trackIds: string[];
  specializationIds: string[];
  teacherId: string | null;
  absencePercent: number;
  totalRequired: number;
  maxAllowed: number;
  requiredExams: 0 | 1 | 2;
  tier: MakeupTier | "none";
  label: string;
  actionLabel: string;
};

type LessonRow = {
  id: string;
  subject: string;
  subject_id?: string | null;
  attendance_rules?: unknown;
  class_id?: string | null;
  track_id?: string | null;
  specialization_id?: string | null;
};

type LessonLink = {
  student_id: string;
  lesson_id: string;
  start_date: string;
  end_date: string | null;
};

type Placement = {
  student_id: string;
  start_date: string;
  end_date: string | null;
};

type Occurrence = {
  id: string;
  occurrence_date: string;
  status: string;
  lesson_id: string;
};

type AttendanceRow = {
  student_id: string;
  lesson_occurrence_id: string;
  status: string;
};

export function computeStudentLessonStats(input: {
  lessonLinks: LessonLink[];
  lessons: LessonRow[];
  placements: Placement[];
  occurrences: Occurrence[];
  attendance: AttendanceRow[];
  poolCatalog: PoolCatalog;
  parentName: (lesson: { subject: string; subjects?: unknown }) => string;
  audienceOf: (lesson: {
    id: string;
    class_id: string | null;
    track_id: string | null;
    specialization_id: string | null;
  }) => {
    class_ids: string[];
    track_ids: string[];
    specialization_ids: string[];
  };
  teacherIdOf: (lesson: LessonRow) => string | null;
}): MakeupLessonStat[] {
  const lessonById = new Map(input.lessons.map((l) => [l.id, l]));
  const attendanceByStudentOcc = new Map<string, string>();
  for (const a of input.attendance) {
    attendanceByStudentOcc.set(`${a.student_id}::${a.lesson_occurrence_id}`, a.status);
  }
  const placementsByStudent = new Map<string, Placement[]>();
  for (const p of input.placements) {
    const list = placementsByStudent.get(p.student_id) ?? [];
    list.push(p);
    placementsByStudent.set(p.student_id, list);
  }
  const occurrencesByLesson = new Map<string, Occurrence[]>();
  for (const occurrence of input.occurrences) {
    const list = occurrencesByLesson.get(occurrence.lesson_id) ?? [];
    list.push(occurrence);
    occurrencesByLesson.set(occurrence.lesson_id, list);
  }

  const groups = new Map<
    string,
    {
      studentId: string;
      unitKey: string;
      links: LessonLink[];
      lessonsInGroup: LessonRow[];
    }
  >();

  for (const link of input.lessonLinks) {
    const lesson = lessonById.get(link.lesson_id);
    if (!lesson) continue;
    const unit = calcUnitForLesson(lesson.id, input.poolCatalog.byLesson);
    const key = `${link.student_id}::${unit.key}`;
    const g = groups.get(key) ?? {
      studentId: link.student_id,
      unitKey: unit.key,
      links: [] as LessonLink[],
      lessonsInGroup: [] as LessonRow[],
    };
    g.links.push(link);
    if (!g.lessonsInGroup.some((l) => l.id === lesson.id)) g.lessonsInGroup.push(lesson);
    groups.set(key, g);
  }

  const stats: MakeupLessonStat[] = [];
  for (const g of groups.values()) {
    const percents = g.lessonsInGroup.map((lesson) => {
      const raw = lesson.attendance_rules;
      const rule = (Array.isArray(raw) ? raw[0] : raw) as
        | { max_allowed_absence_percent?: number }
        | null
        | undefined;
      return Number(rule?.max_allowed_absence_percent) || 20;
    });
    const max = Math.min(...percents);
    const studentPlacements = placementsByStudent.get(g.studentId) ?? [];
    const lessonIds = new Set(g.lessonsInGroup.map((l) => l.id));
    const linkByLesson = new Map(g.links.map((link) => [link.lesson_id, link]));
    const groupOccurrences: Occurrence[] = [];
    for (const lessonId of lessonIds) {
      const rows = occurrencesByLesson.get(lessonId);
      if (rows) groupOccurrences.push(...rows);
    }

    const eligible = groupOccurrences
      .filter((o) => {
        const date = o.occurrence_date;
        const inPlacement = studentPlacements.some((p) =>
          isDateInRange(date, p.start_date, p.end_date)
        );
        const link = linkByLesson.get(o.lesson_id);
        if (!link) return false;
        const inLesson = isDateInRange(date, link.start_date, link.end_date);
        return inPlacement && inLesson;
      })
      .map((o) => ({
        occurrenceId: o.id,
        occurrenceDate: o.occurrence_date,
        status: o.status,
        attendanceStatus: attendanceByStudentOcc.get(`${g.studentId}::${o.id}`) as
          | AttendanceStatus
          | undefined,
      }));

    const summary = summarizeAttendance(eligible);
    const makeup = evaluateMakeupRequirement(summary.absencePercent, max);
    const lesson = g.lessonsInGroup[0];
    const unit = calcUnitForLesson(lesson.id, input.poolCatalog.byLesson);
    const names = g.lessonsInGroup.map((l) => input.parentName(l));
    const audience = input.audienceOf({
      id: lesson.id,
      class_id: lesson.class_id ?? null,
      track_id: lesson.track_id ?? null,
      specialization_id: lesson.specialization_id ?? null,
    });

    stats.push({
      studentId: g.studentId,
      unitKey: g.unitKey,
      lessonId: lesson.id,
      memberLessonIds: [...lessonIds],
      subjectId: String(lesson.subject_id ?? ""),
      subject: unit.poolName || [...new Set(names)].join(" · "),
      classId: audience.class_ids[0] ?? null,
      trackId: audience.track_ids[0] ?? null,
      specializationId: audience.specialization_ids[0] ?? null,
      specializationIds: audience.specialization_ids,
      classIds: audience.class_ids,
      trackIds: audience.track_ids,
      teacherId: input.teacherIdOf(lesson),
      absencePercent: summary.absencePercent,
      totalRequired: summary.totalRequired,
      maxAllowed: max,
      requiredExams: makeup.requiredExams,
      tier: makeup.tier,
      label: makeup.label,
      actionLabel: makeup.actionLabel,
    });
  }

  return stats;
}
