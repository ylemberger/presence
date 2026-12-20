import { PageHeader, StatusPill } from "@/components/ui/PageHeader";
import { Section } from "@/components/ui/Section";
import { Table, TableRow, TableCell } from "@/components/ui/Table";
import { getActiveAcademicYear } from "@/lib/utils";
import { createClient } from "@/lib/supabase/server";
import { fetchAttendancePools, calcUnitForLesson } from "@/lib/attendance/pools";
import { embeddedTeacher } from "@/lib/supabase/embed";
import { fetchAllPages } from "@/lib/supabase/paged";
import { audienceForLesson, audienceMapFromRows } from "@/lib/lessons/autoAssign";
import { MakeupForms } from "./MakeupForms";
import { MakeupCreatePanel, type MakeupCreateLesson } from "./MakeupCreatePanel";
import { MakeupDeleteButton } from "./MakeupDeleteButton";
import { MakeupExportButton, type MakeupExportRow } from "./MakeupExportButton";
import { MakeupFilters, type MakeupFilterStatus } from "./MakeupFilters";
import { MakeupListFilters } from "./MakeupListFilters";
import { formatSubjectLessonLabel } from "@/lib/lessons/subject-label";
import { Icon } from "@/components/ui/Icon";
import { compareByFamilyName } from "@/lib/students/sort";
import { formatGregorianDate, formatHebrewDate } from "@/lib/dates/hebrew";
import {
  MAKEUP_CATALOG_PATCH,
  formatMakeupPrice,
  isMissingMakeupCatalog,
} from "@/lib/makeup/catalog";
import { computeStudentLessonStats, type MakeupLessonStat } from "@/lib/makeup/student-lessons";

interface Props {
  searchParams: {
    classId?: string;
    trackId?: string;
    specializationId?: string;
    teacherId?: string;
    subject?: string;
    studentId?: string;
    lessonId?: string;
    status?: MakeupFilterStatus | string;
    chetz?: string;
  };
}

export default async function MakeupPage({ searchParams }: Props) {
  const params = searchParams;
  const activeYear = await getActiveAcademicYear();
  const supabase = await createClient();

  if (!activeYear) {
    return (
      <div>
        <PageHeader
          title="מבחני השלמה"
          description="יש להגדיר שנה אקדמית פעילה."
          size="headline"
        />
      </div>
    );
  }

  const status: MakeupFilterStatus =
    params.status === "open" || params.status === "done" || params.status === "blocked"
      ? params.status
      : "all";

  const [
    existing,
    students,
    classes,
    tracks,
    specializations,
    teachers,
    lessons,
    audienceRows,
    placements,
    lessonLinks,
    occurrences,
    attendance,
    makeupDatesRes,
    makeupPricesRes,
    classPlacements,
  ] = await Promise.all([
    fetchAllPages<Record<string, unknown>>((from, to) =>
      supabase
        .from("makeup_exams")
        .select(
          "*, students(full_name), lessons(subject, subject_id, class_id, track_id, specialization_id, subjects(name), teacher_teaching_assignments(teacher_id, teachers(full_name)), attendance_rules(name, max_allowed_absence_percent))"
        )
        .eq("academic_year_id", activeYear.id)
        .order("created_at", { ascending: false })
        .range(from, to)
    ),
    fetchAllPages<{ id: string; full_name: string; chetz_program: boolean | null }>((from, to) =>
      supabase
        .from("students")
        .select("id, full_name, chetz_program")
        .eq("is_active", true)
        .order("full_name")
        .range(from, to)
    ),
    supabase
      .from("classes")
      .select("id, name")
      .eq("academic_year_id", activeYear.id)
      .order("name")
      .then((r) => r.data ?? []),
    supabase
      .from("tracks")
      .select("id, name")
      .eq("academic_year_id", activeYear.id)
      .order("name")
      .then((r) => r.data ?? []),
    supabase
      .from("specializations")
      .select("id, name")
      .eq("academic_year_id", activeYear.id)
      .order("name")
      .then((r) => r.data ?? []),
    supabase
      .from("teachers")
      .select("id, full_name")
      .order("full_name")
      .then((r) => r.data ?? []),
    fetchAllPages<{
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
    }>((from, to) =>
      supabase
        .from("lessons")
        .select(
          "id, subject, subject_id, attendance_rule_id, attendance_rules(max_allowed_absence_percent), class_id, track_id, specialization_id, subjects(name), teacher_teaching_assignments(teacher_id, teachers(full_name))"
        )
        .eq("academic_year_id", activeYear.id)
        .order("subject")
        .range(from, to)
    ),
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
      start_date: string;
      end_date: string | null;
    }>((from, to) =>
      supabase
        .from("student_assignments")
        .select("student_id, start_date, end_date")
        .eq("academic_year_id", activeYear.id)
        .range(from, to)
    ),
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
        .is("end_date", null)
        .range(from, to)
    ),
    fetchAllPages<{
      id: string;
      occurrence_date: string;
      status: string;
      lesson_id: string;
    }>((from, to) =>
      supabase
        .from("lesson_occurrences")
        .select("id, occurrence_date, status, lesson_id, lessons!inner(academic_year_id)")
        .eq("lessons.academic_year_id", activeYear.id)
        .neq("status", "cancelled")
        .range(from, to)
    ),
    fetchAllPages<{
      student_id: string;
      lesson_occurrence_id: string;
      status: string;
    }>((from, to) =>
      supabase.from("attendance").select("student_id, lesson_occurrence_id, status").range(from, to)
    ),
    supabase
      .from("makeup_exam_dates")
      .select("id, exam_date")
      .eq("academic_year_id", activeYear.id)
      .order("exam_date"),
    supabase
      .from("makeup_exam_prices")
      .select("id, amount")
      .eq("academic_year_id", activeYear.id)
      .order("amount"),
    fetchAllPages<{
      student_id: string;
      class_id: string | null;
      end_date: string | null;
    }>((from, to) =>
      supabase
        .from("student_assignments")
        .select("student_id, class_id, end_date")
        .eq("academic_year_id", activeYear.id)
        .range(from, to)
    ),
  ]);

  const makeupCatalogMissing =
    isMissingMakeupCatalog(makeupDatesRes.error ?? null) ||
    isMissingMakeupCatalog(makeupPricesRes.error ?? null);
  const makeupCatalogLoadFailed =
    Boolean(makeupDatesRes.error || makeupPricesRes.error) && !makeupCatalogMissing;
  const examDateOptions = (makeupDatesRes.data ?? []).map((row) => {
    const iso = String(row.exam_date).slice(0, 10);
    return {
      id: row.id,
      label: `${formatHebrewDate(iso)} (${formatGregorianDate(iso)})`,
    };
  });
  const examPriceOptions = (makeupPricesRes.data ?? []).map((row) => ({
    id: row.id,
    label: formatMakeupPrice(row.amount),
  }));
  const dateLabelById = new Map(examDateOptions.map((d) => [d.id, d.label]));
  const priceLabelById = new Map(examPriceOptions.map((p) => [p.id, p.label]));
  const classNameById = new Map(classes.map((c) => [c.id, c.name]));
  const currentClassByStudent = new Map<string, string>();
  for (const row of classPlacements) {
    if (row.end_date == null && row.class_id) {
      currentClassByStudent.set(row.student_id, classNameById.get(row.class_id) ?? "");
    }
  }

  const poolCatalog = await fetchAttendancePools(supabase, activeYear.id);
  const audienceMap = audienceMapFromRows(audienceRows ?? []);

  function parentName(lesson: {
    subject: string;
    subjects?: unknown;
  }): string {
    const embedded = lesson.subjects as { name: string } | { name: string }[] | null | undefined;
    const name = Array.isArray(embedded) ? embedded[0]?.name : embedded?.name;
    return (name ?? "").trim() || lesson.subject;
  }

  function lessonAudienceIds(lesson: {
    id: string;
    class_id: string | null;
    track_id: string | null;
    specialization_id: string | null;
  }) {
    return audienceForLesson(lesson, audienceMap);
  }

  const existingKeys = new Set(
    existing.map((e) => {
      const unit = calcUnitForLesson(String(e.lesson_id ?? ""), poolCatalog.byLesson);
      return `${e.student_id}::${unit.key}`;
    })
  );
  const existingSubjectKeys = new Set(
    existing.map((e) => `${e.student_id}::${e.subject_id}`)
  );
  const studentName = new Map(students.map((s) => [s.id, s.full_name]));
  const chetzByStudent = new Map(students.map((s) => [s.id, Boolean(s.chetz_program)]));
  const chetzOnly = params.chetz === "yes" ? true : params.chetz === "no" ? false : null;
  function matchesChetz(studentId: string) {
    if (chetzOnly === null) return true;
    return chetzByStudent.get(studentId) === chetzOnly;
  }

  const lessonStats = computeStudentLessonStats({
    lessonLinks,
    lessons,
    placements,
    occurrences,
    attendance,
    poolCatalog,
    parentName,
    audienceOf: lessonAudienceIds,
    teacherIdOf: (lesson) =>
      embeddedTeacher(
        (lesson as { teacher_teaching_assignments?: unknown }).teacher_teaching_assignments
      )?.id ?? null,
  });

  const subjects = [...new Set(lessons.map((l) => parentName(l)))].sort((a, b) =>
    a.localeCompare(b, "he")
  );
  const lessonOptions = [...lessons]
    .map((l) => {
      const teacher = embeddedTeacher(l.teacher_teaching_assignments)?.fullName ?? "";
      const name = formatSubjectLessonLabel(parentName(l), l.subject);
      return { id: l.id, label: teacher ? `${name} · ${teacher}` : name };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "he"));

  function examCompleted(row: Record<string, unknown>) {
    const required = Number(row.required_exams ?? 0);
    const completed = Number(row.completed_exams ?? 0);
    return row.status === "done" || (required > 0 && completed >= required);
  }

  function matchesLessonFilter(lessonId: string) {
    if (!params.lessonId) return true;
    if (lessonId === params.lessonId) return true;
    const selected = calcUnitForLesson(params.lessonId, poolCatalog.byLesson);
    const current = calcUnitForLesson(lessonId, poolCatalog.byLesson);
    return selected.key === current.key;
  }

  function matchStat(s: MakeupLessonStat) {
    if (!matchesChetz(s.studentId)) return false;
    if (params.studentId && s.studentId !== params.studentId) return false;
    if (params.classId) {
      if (s.classIds.length > 0 ? !s.classIds.includes(params.classId) : s.classId !== params.classId) {
        return false;
      }
    }
    if (params.trackId) {
      if (s.trackIds.length > 0 ? !s.trackIds.includes(params.trackId) : s.trackId !== params.trackId) {
        return false;
      }
    }
    if (params.specializationId) {
      if (
        s.specializationIds.length > 0
          ? !s.specializationIds.includes(params.specializationId)
          : s.specializationId !== params.specializationId
      ) {
        return false;
      }
    }
    if (params.teacherId && s.teacherId !== params.teacherId) return false;
    if (params.subject && s.subject !== params.subject) return false;
    if (!matchesLessonFilter(s.lessonId)) return false;
    return true;
  }

  let blockedStats = lessonStats.filter(
    (s) => s.tier === "blocked" && !existingKeys.has(`${s.studentId}::${s.unitKey}`) && matchStat(s)
  );
  if (status === "open" || status === "done") {
    blockedStats = [];
  }

  const blockedByStudent = new Map<string, MakeupLessonStat[]>();
  for (const row of blockedStats) {
    const list = blockedByStudent.get(row.studentId) ?? [];
    list.push(row);
    blockedByStudent.set(row.studentId, list);
  }
  const blockedStudents = [...blockedByStudent.entries()]
    .map(([studentId, rows]) => ({
      studentId,
      studentName: studentName.get(studentId) ?? "תלמידה",
      rows: rows.sort((a, b) => b.absencePercent - a.absencePercent),
    }))
    .sort((a, b) => compareByFamilyName({ full_name: a.studentName }, { full_name: b.studentName }));

  const filteredExisting = existing.filter((row) => {
    if (status === "open" && (examCompleted(row) || row.status === "blocked")) return false;
    if (status === "done" && !examCompleted(row)) return false;
    if (status === "blocked" && row.status !== "blocked") return false;

    const lesson = row.lessons as
      | {
          class_id?: string | null;
          track_id?: string | null;
          specialization_id?: string | null;
          subject?: string;
          subjects?: { name: string } | { name: string }[] | null;
          teacher_teaching_assignments?: { teacher_id?: string | null } | null;
        }
      | undefined;

    const studentId = String(row.student_id ?? "");
    if (!matchesChetz(studentId)) return false;
    if (params.studentId && studentId !== params.studentId) return false;
    const lessonId = String(row.lesson_id ?? "");
    if (!matchesLessonFilter(lessonId)) return false;
    const existingAudience = lessonId
      ? lessonAudienceIds({
          id: lessonId,
          class_id: lesson?.class_id ?? null,
          track_id: lesson?.track_id ?? null,
          specialization_id: lesson?.specialization_id ?? null,
        })
      : null;
    if (params.classId) {
      const ids = existingAudience?.class_ids ?? [];
      if (ids.length > 0 ? !ids.includes(params.classId) : (lesson?.class_id ?? null) !== params.classId) {
        return false;
      }
    }
    if (params.trackId) {
      const ids = existingAudience?.track_ids ?? [];
      if (ids.length > 0 ? !ids.includes(params.trackId) : (lesson?.track_id ?? null) !== params.trackId) {
        return false;
      }
    }
    if (params.specializationId) {
      const ids = existingAudience?.specialization_ids ?? [];
      if (
        ids.length > 0
          ? !ids.includes(params.specializationId)
          : (lesson?.specialization_id ?? null) !== params.specializationId
      ) {
        return false;
      }
    }
    if (params.teacherId) {
      const teacherId = embeddedTeacher(lesson?.teacher_teaching_assignments)?.id ?? null;
      if (teacherId !== params.teacherId) return false;
    }
    if (params.subject) {
      const name = lesson ? parentName({ subject: lesson.subject ?? "", subjects: lesson.subjects }) : "";
      if (name !== params.subject && (lesson?.subject ?? "") !== params.subject) return false;
    }

    return true;
  });

  const completedExportRows: MakeupExportRow[] = filteredExisting
    .filter((row) => {
      const required = Number(row.required_exams ?? 0);
      const completed = Number(row.completed_exams ?? 0);
      return row.status === "done" || (required > 0 && completed >= required);
    })
    .map((row) => {
      const lesson = row.lessons as { subject?: string; subjects?: unknown } | undefined;
      const studentId = String(row.student_id ?? "");
      return {
        studentName:
          (row.students as { full_name?: string } | null)?.full_name ??
          studentName.get(studentId) ??
          "—",
        exam: lesson ? parentName({ subject: lesson.subject ?? "", subjects: lesson.subjects }) : "—",
        price: row.exam_price_id ? priceLabelById.get(String(row.exam_price_id)) ?? "" : "",
        date: row.exam_date_id ? dateLabelById.get(String(row.exam_date_id)) ?? "" : "",
        className: currentClassByStudent.get(studentId) ?? "",
        required: Number(row.required_exams ?? 0),
        completed: Number(row.completed_exams ?? 0),
      };
    });

  const createLessons: MakeupCreateLesson[] = lessonStats
    .filter((s) => matchesChetz(s.studentId))
    .map((s) => ({
      studentId: s.studentId,
      lessonId: s.lessonId,
      subject: s.subject,
      absencePercent: s.absencePercent,
      totalRequired: s.totalRequired,
      requiredExams: s.requiredExams,
      tier: s.tier,
      label: s.label,
      actionLabel: s.actionLabel,
      alreadyOpen:
        existingKeys.has(`${s.studentId}::${s.unitKey}`) ||
        (Boolean(s.subjectId) && existingSubjectKeys.has(`${s.studentId}::${s.subjectId}`)),
    }))
    .filter(
      (row) =>
        row.alreadyOpen ||
        row.tier === "tier1" ||
        row.tier === "tier2" ||
        row.tier === "blocked"
    );

  return (
    <div className="flex flex-col gap-stack_lg">
      <PageHeader
        title="ניהול מבחני השלמה"
        description="ברשימה: כל התלמידות עם היעדרות מעל 60% בכל שיעור חורג. ביצירה מוצגים רק השיעורים הבעייתיים של התלמידה. אחוז מתוך מפגשים שסומנו בלבד."
        size="headline"
      />

      {makeupCatalogMissing ? (
        <p className="rounded-lg bg-error-container/60 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
          {MAKEUP_CATALOG_PATCH}
        </p>
      ) : null}
      {makeupCatalogLoadFailed ? (
        <p className="rounded-lg bg-error-container/60 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
          לא ניתן לטעון את רשימות התאריכים והמחירים. רענני את הדף. בלי הרשימות אפשר ליצור מבחן בלי תאריך, ואז לבחור תאריך בשורה אחרי שהרשימה נטענת.
        </p>
      ) : null}

      <div className="print:hidden">
        <MakeupFilters
          classes={classes.map((c) => ({ id: c.id, name: c.name }))}
          tracks={tracks.map((t) => ({ id: t.id, name: t.name }))}
          specializations={specializations.map((s) => ({ id: s.id, name: s.name }))}
          teachers={[...teachers]
            .sort(compareByFamilyName)
            .map((t) => ({ id: t.id, name: t.full_name }))}
          students={[...students]
            .filter((s) => matchesChetz(s.id))
            .sort(compareByFamilyName)
            .map((s) => ({ id: s.id, full_name: s.full_name }))}
          subjects={subjects}
          lessons={lessonOptions}
          defaults={{
            classId: params.classId,
            trackId: params.trackId,
            specializationId: params.specializationId,
            teacherId: params.teacherId,
            subject: params.subject,
            studentId: params.studentId,
            lessonId: params.lessonId,
            status,
            chetz: params.chetz === "yes" || params.chetz === "no" ? params.chetz : undefined,
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-gutter xl:grid-cols-3">
        <div className="flex flex-col gap-gutter xl:col-span-2">
          <Section icon="event_available" title="רשימת מבחני השלמה">
            <MakeupListFilters
              students={[...students]
                .filter((s) => matchesChetz(s.id))
                .sort(compareByFamilyName)
                .map((s) => ({ id: s.id, full_name: s.full_name }))}
              lessons={lessonOptions}
              defaults={{
                classId: params.classId,
                trackId: params.trackId,
                specializationId: params.specializationId,
                teacherId: params.teacherId,
                subject: params.subject,
                studentId: params.studentId,
                lessonId: params.lessonId,
                status,
                chetz: params.chetz === "yes" || params.chetz === "no" ? params.chetz : undefined,
              }}
            />
            <MakeupExportButton rows={completedExportRows} yearName={activeYear.name} />
            {filteredExisting.length === 0 ? (
              <div className="rounded-lg border border-dashed border-outline-variant/50 bg-surface-container-low/60 px-4 py-8 text-center">
                <Icon name="fact_check" className="mb-2 block text-[36px] text-secondary" />
                <p className="font-body-md text-body-md text-on-surface-variant">
                  עדיין אין רשומות.
                </p>
              </div>
            ) : (
              <Table
                headers={["תלמידה", "שיעור", "נדרש", "הושלם", "תאריך", "מחיר", "עדכון"]}
              >
                {filteredExisting.map((row) => {
                  const name =
                    (row.students as { full_name?: string } | null)?.full_name ?? "—";
                  const required = Number(row.required_exams ?? 0);
                  const completed = Number(row.completed_exams ?? 0);
                  const isCompleted = row.status === "done" || (required > 0 && completed >= required);
                  return (
                    <TableRow key={String(row.id)}>
                      <TableCell className="font-semibold text-primary">{name}</TableCell>
                      <TableCell className="text-on-surface-variant">
                        {row.lessons
                          ? parentName(row.lessons as { subject: string; subjects?: unknown })
                          : "—"}
                      </TableCell>
                      <TableCell className="text-on-surface-variant">{required}</TableCell>
                      <TableCell className="font-semibold text-attendance-present">
                        {completed}
                      </TableCell>
                      <TableCell className="text-on-surface-variant">
                        {row.exam_date_id
                          ? dateLabelById.get(String(row.exam_date_id)) ?? "—"
                          : "—"}
                      </TableCell>
                      <TableCell className="text-on-surface-variant">
                        {row.exam_price_id
                          ? priceLabelById.get(String(row.exam_price_id)) ?? "—"
                          : "—"}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-start gap-2">
                          <MakeupForms
                            yearId={activeYear.id}
                            students={[]}
                            lessons={[]}
                            examDates={examDateOptions}
                            examPrices={examPriceOptions}
                            editId={String(row.id)}
                            editDefaults={{
                              required_exams: required,
                              completed_exams: completed,
                              status: String(row.status ?? "open"),
                              notes: String(row.notes ?? ""),
                              exam_date_id: (row.exam_date_id as string | null) ?? null,
                              exam_price_id: (row.exam_price_id as string | null) ?? null,
                            }}
                            compact
                          />
                          <MakeupDeleteButton
                            examId={String(row.id)}
                            studentName={name}
                            completed={isCompleted}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </Table>
            )}
          </Section>

          {blockedStudents.length > 0 && (
            <Section icon="report" title="מעל 60% — לא יכולה להשלים" accent="danger">
              <p className="mb-3 font-body-sm text-body-sm text-on-error-container">
                כל התלמידות עם היעדרות מעל 60%. לכל אחת מוצגים כל השיעורים החורגים. יש לפנות להנהלה.
              </p>
              <div className="flex flex-col gap-4">
                {blockedStudents.map((student) => (
                  <div
                    key={student.studentId}
                    className="rounded-lg border border-attendance-absent/20 bg-attendance-absent/5 p-3"
                  >
                    <p className="mb-2 font-label-md text-label-md text-primary">
                      {student.studentName}
                    </p>
                    <Table compact headers={["שיעור", "היעדרות", "סף כלל", "מה נדרש"]}>
                      {student.rows.map((s) => (
                        <TableRow key={`blocked-${s.studentId}-${s.lessonId}`}>
                          <TableCell compact className="text-on-surface-variant">
                            {s.subject}
                          </TableCell>
                          <TableCell compact className="font-bold text-attendance-absent">
                            {s.absencePercent}%
                          </TableCell>
                          <TableCell compact className="text-on-surface-variant">
                            {s.maxAllowed}%
                          </TableCell>
                          <TableCell compact>
                            <StatusPill tone="danger">{s.label}</StatusPill>
                          </TableCell>
                        </TableRow>
                      ))}
                    </Table>
                  </div>
                ))}
              </div>
            </Section>
          )}
        </div>

        <div className="flex flex-col gap-gutter">
          <Section icon="post_add" title="פתיחת מבחן השלמה" accent="featured">
            <MakeupCreatePanel
              yearId={activeYear.id}
              students={[...students]
                .filter((s) => matchesChetz(s.id))
                .sort(compareByFamilyName)
                .map((s) => ({ id: s.id, full_name: s.full_name }))}
              lessons={createLessons}
              examDates={examDateOptions}
              examPrices={examPriceOptions}
              defaultStudentId={params.studentId}
            />
          </Section>
        </div>
      </div>

      {blockedStudents.length === 0 && filteredExisting.length === 0 && (
        <Section>
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-outline-variant/50 bg-surface-container-low/60 px-6 py-10 text-center">
            <Icon name="check_circle" className="text-[36px] text-attendance-present" />
            <p className="font-title-lg text-title-lg text-primary">אין מבחני השלמה פעילים</p>
            <p className="font-body-md text-body-md text-on-surface-variant">
              אין חריגות מעל 60% ואין רשומות מבחני השלמה לפי הסינון.
            </p>
          </div>
        </Section>
      )}
    </div>
  );
}
