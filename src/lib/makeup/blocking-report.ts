export type BlockingOption = { id: string; name: string };

export type BlockingStudent = {
  id: string;
  name: string;
  grade: BlockingOption | null;
  classGroup: BlockingOption | null;
  track: BlockingOption | null;
  specializations: BlockingOption[];
  chetz: boolean;
};

export type BlockingRow = {
  key: string;
  studentId: string;
  unitKey: string;
  lessonName: string;
  poolMembers: string[];
  subjects: string[];
  teachers: BlockingOption[];
  absencePercent: number | null;
  /** "pending" = makeup exams left; "blocked" = over 60% or marked blocked. */
  kind: "pending" | "blocked";
  required: number;
  completed: number;
};

export type BlockingStatInput = {
  studentId: string;
  unitKey: string;
  lessonId: string;
  memberLessonIds?: string[];
  subjectId: string;
  subject: string;
  absencePercent: number;
  requiredExams: number;
  tier: "none" | "tier1" | "tier2" | "blocked";
};

export type BlockingExamInput = {
  id: string;
  student_id: string;
  lesson_id: string;
  subject_id: string | null;
  required_exams: number | null;
  completed_exams: number | null;
  status: string | null;
};

export type BlockingLessonInput = {
  id: string;
  label: string;
  subject: string;
  teacher: BlockingOption | null;
};

function examDone(exam: BlockingExamInput): boolean {
  const required = Number(exam.required_exams ?? 0);
  const completed = Number(exam.completed_exams ?? 0);
  return exam.status === "done" || (required > 0 && completed >= required);
}

/**
 * Everything a student still owes: each exception over 20% that was not completed,
 * plus makeup exams that are still open. Uses the existing makeup calculation.
 */
export function buildBlockingRows(input: {
  studentIds: Set<string>;
  stats: BlockingStatInput[];
  exams: BlockingExamInput[];
  lessons: Map<string, BlockingLessonInput>;
  unitOf: (lessonId: string) => { key: string; poolName: string | null };
}): BlockingRow[] {
  const examByUnit = new Map<string, BlockingExamInput>();
  const examBySubject = new Map<string, BlockingExamInput>();
  for (const exam of input.exams) {
    examByUnit.set(`${exam.student_id}::${input.unitOf(exam.lesson_id).key}`, exam);
    if (exam.subject_id) examBySubject.set(`${exam.student_id}::${exam.subject_id}`, exam);
  }
  const statByUnit = new Map(input.stats.map((s) => [`${s.studentId}::${s.unitKey}`, s]));
  const usedExams = new Set<string>();
  const rows: BlockingRow[] = [];

  function describe(lessonId: string, memberIds: string[], fallback: string) {
    const unit = input.unitOf(lessonId);
    const members = memberIds
      .map((id) => input.lessons.get(id))
      .filter((l): l is BlockingLessonInput => Boolean(l));
    const teachers = new Map<string, BlockingOption>();
    for (const m of members) if (m.teacher) teachers.set(m.teacher.id || m.teacher.name, m.teacher);
    return {
      unitKey: unit.key,
      lessonName: unit.poolName || input.lessons.get(lessonId)?.label || fallback || "—",
      poolMembers: members.length > 1 ? [...new Set(members.map((m) => m.label))] : [],
      subjects: [...new Set(members.map((m) => m.subject).filter(Boolean))],
      teachers: [...teachers.values()],
    };
  }

  function fromExam(exam: BlockingExamInput) {
    const required = Number(exam.required_exams ?? 0);
    const completed = Number(exam.completed_exams ?? 0);
    const kind: BlockingRow["kind"] = exam.status === "blocked" ? "blocked" : "pending";
    return { kind, required, completed };
  }

  for (const stat of input.stats) {
    if (!input.studentIds.has(stat.studentId) || stat.tier === "none") continue;
    const key = `${stat.studentId}::${stat.unitKey}`;
    // One exam per student and subject: a sibling lesson of the same subject follows it.
    const exam =
      examByUnit.get(key) ??
      (stat.tier !== "blocked" && stat.subjectId
        ? examBySubject.get(`${stat.studentId}::${stat.subjectId}`)
        : undefined);
    const base = {
      key,
      studentId: stat.studentId,
      ...describe(stat.lessonId, stat.memberLessonIds ?? [stat.lessonId], stat.subject),
      absencePercent: stat.absencePercent,
    };
    if (exam) {
      usedExams.add(exam.id);
      if (examDone(exam)) continue;
      rows.push({ ...base, ...fromExam(exam) });
      continue;
    }
    rows.push({
      ...base,
      kind: stat.tier === "blocked" ? "blocked" : "pending",
      required: stat.requiredExams,
      completed: 0,
    });
  }

  for (const exam of input.exams) {
    if (usedExams.has(exam.id) || examDone(exam) || !input.studentIds.has(exam.student_id)) {
      continue;
    }
    const key = `${exam.student_id}::${input.unitOf(exam.lesson_id).key}`;
    const stat = statByUnit.get(key);
    rows.push({
      key: `exam:${exam.id}`,
      studentId: exam.student_id,
      ...describe(exam.lesson_id, stat?.memberLessonIds ?? [exam.lesson_id], stat?.subject ?? ""),
      absencePercent: stat ? stat.absencePercent : null,
      ...fromExam(exam),
    });
  }
  return rows;
}

export function blockingRemainingLabel(row: BlockingRow): string {
  if (row.kind === "blocked") {
    return row.absencePercent != null && row.absencePercent > 60
      ? "מעל 60% — פנייה להנהלה"
      : "חסומה — פנייה להנהלה";
  }
  const left = Math.max(0, row.required - row.completed);
  if (left === 0) return "לא הושלם";
  const text = left === 1 ? "נותר מבחן 1" : `נותרו ${left} מבחנים`;
  return row.completed > 0 ? `${text} (הושלמו ${row.completed} מתוך ${row.required})` : text;
}
