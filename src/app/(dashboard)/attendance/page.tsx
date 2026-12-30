import { PageHeader } from "@/components/ui/PageHeader";
import { createClient } from "@/lib/supabase/server";
import { getActiveAcademicYear } from "@/lib/utils";
import {
  buildHebrewMonth,
  formatHebrewDate,
  hebrewMonthFromIso,
  isDateInRange,
  schoolYearIsoBounds,
  todayIso,
} from "@/lib/dates/hebrew";
import {
  generateLessonOccurrences,
  lessonScheduleWindow,
} from "@/lib/lessons/occurrences";
import { mergeAttendanceBlocks } from "@/lib/attendance/blocks";
import { holidayDatesByKind } from "@/lib/lessons/holidays";
import {
  audienceForLesson,
  coverOpenLessonLinksForLessons,
  isNamedOnlyLesson,
  lessonMatchesAudienceFilter,
  lessonRosterKeepsLink,
  type LessonScope,
} from "@/lib/lessons/autoAssign";
import { isYearGGradeName } from "@/lib/years/grades";
import { audienceKey } from "@/lib/lessons/group-label";
import { calcUnitForLesson, lessonIdsInCalcUnit } from "@/lib/attendance/pools";
import { loadAttendanceShell, type ShellLesson, type ShellStudent } from "@/lib/attendance/load-shell";
import { bustAttendanceShellCache } from "@/lib/attendance/shell-cache";
import {
  fetchAttendanceCountsByOccurrence,
  fetchAttendanceForOccurrences,
  fetchManualOccurrencesForLessons,
  fetchSkinnyOccurrences,
} from "@/lib/attendance/load-occurrences";
import { embedOne } from "@/lib/supabase/embed";
import { teacherIdsSharingName } from "@/lib/teachers/name-group";
import {
  chunkIds,
  fetchAllPages,
  fetchAssignmentsByLessons,
  startEarly,
} from "@/lib/supabase/paged";
import { compareStudentsByLastName } from "@/lib/students/sort";
import { AttendanceBoard, type AttendanceMode } from "./AttendanceBoard";
import { LessonsFormDialog } from "../lessons/LessonsFormDialog";
import { loadLessonEditBundle } from "@/lib/lessons/edit-form";

interface Props {
  searchParams: {
    date?: string;
    from?: string;
    to?: string;
    occurrenceId?: string;
    classId?: string;
    trackId?: string;
    specializationId?: string;
    teacherId?: string;
    subject?: string;
    studentId?: string;
    lessonId?: string;
    mode?: string;
    editLesson?: string;
  };
}

export default async function AttendancePage({ searchParams }: Props) {
  const params = searchParams;
  const activeYear = await getActiveAcademicYear();
  const supabase = await createClient();

  if (!activeYear) {
    return (
      <div>
        <PageHeader
          title="נוכחות"
          description="יש להגדיר שנה אקדמית פעילה."
          size="headline"
        />
      </div>
    );
  }

  // Roster repair runs on lessons/students pages and after placement mutations — not on every attendance load.

  const mode: AttendanceMode = params.mode === "single" ? "single" : "group";
  const selectedDate = params.date || todayIso();
  const monthSeed = hebrewMonthFromIso(params.from || selectedDate);
  const month = buildHebrewMonth(monthSeed.year, monthSeed.month);
  const monthFrom = params.from || month.rangeStart;
  const monthTo = params.to || month.rangeEnd;
  const schoolBounds = schoolYearIsoBounds(selectedDate);

  // Lesson search: clip to activity range; soft-sync only when schedule and DB diverge.
  // Shell + student links + lesson window run together — Nano in Singapore costs per round-trip.
  let lessonWindow: Awaited<ReturnType<typeof lessonScheduleWindow>> = null;
  type StudentLinkRow = {
    lesson_id: string;
    start_date: string;
    end_date: string | null;
    assignment_type: string | null;
  };
  const [shell, studentLinks, studentExclusions, lessonWindowParallel] = await Promise.all([
    loadAttendanceShell(activeYear.id),
    params.studentId
      ? fetchAllPages<StudentLinkRow>((from, to) =>
          supabase
            .from("student_lesson_assignments")
            .select("lesson_id, start_date, end_date, assignment_type")
            .eq("student_id", params.studentId)
            .range(from, to)
        ).then((rows) => ({ data: rows }))
      : Promise.resolve({ data: [] as StudentLinkRow[] }),
    params.studentId
      ? fetchAllPages<{ lesson_id: string }>((from, to) =>
          supabase
            .from("student_lesson_exclusions")
            .select("lesson_id")
            .eq("student_id", params.studentId)
            .range(from, to)
        )
      : Promise.resolve([] as { lesson_id: string }[]),
    params.lessonId
      ? lessonScheduleWindow(params.lessonId, schoolBounds, supabase).catch(() => null)
      : Promise.resolve(null),
  ]);
  lessonWindow = lessonWindowParallel;

  const yearLessonIds = shell.lessons.map((l) => l.id);
  const yearGGradeIdsForStudent = new Set(
    (shell.catalog.grades ?? [])
      .filter((grade) => isYearGGradeName(grade.name))
      .map((grade) => grade.id)
  );
  const studentPlacement = params.studentId
    ? shell.placements.find((row) => row.studentId === params.studentId)
    : undefined;
  const excludedStudentLessonIds = new Set(studentExclusions.map((row) => row.lesson_id));
  const shellLessonById = new Map(shell.lessons.map((lesson) => [lesson.id, lesson]));
  // Same keep-rule as the lesson roster: leftover automatic links to another class
  // stay in the database, but they are not this student's lessons.
  const keptStudentLinks = (studentLinks.data ?? []).filter((link) => {
    if (excludedStudentLessonIds.has(link.lesson_id)) return false;
    const lesson = shellLessonById.get(link.lesson_id);
    if (!lesson) return false;
    return lessonRosterKeepsLink(
      link.assignment_type,
      studentPlacement
        ? {
            class_id: studentPlacement.classId,
            track_id: studentPlacement.trackId,
            specialization_id: studentPlacement.specializationId,
            secondary_specialization_id: studentPlacement.secondarySpecializationId,
            grade_id: studentPlacement.gradeId,
            is_psychology: studentPlacement.isPsychology,
          }
        : null,
      {
        id: lesson.id,
        class_id: lesson.classId,
        track_id: lesson.trackId,
        specialization_id: lesson.specializationId,
        billing_type: lesson.billing_type ?? "mandatory",
        grade_id: lesson.gradeId ?? "",
        for_psychology: lesson.for_psychology,
        audience_kind: lesson.audience_kind,
        audience: audienceForLesson(
          {
            id: lesson.id,
            grade_id: lesson.gradeId,
            class_id: lesson.classId,
            track_id: lesson.trackId,
            specialization_id: lesson.specializationId,
          },
          shell.audienceByLesson
        ),
      },
      yearGGradeIdsForStudent
    );
  });
  const studentLinkedLessonIds = new Set(keptStudentLinks.map((row) => row.lesson_id));
  const subjectMatchesLesson = (lesson: ShellLesson) => {
    if (!params.subject) return false;
    return (
      lesson.subjectKey === params.subject ||
      lesson.subject === params.subject ||
      lesson.subject.startsWith(`${params.subject} ·`) ||
      lesson.subjectRaw === params.subject
    );
  };
  /** Student + lesson, or student + subject: year-long meeting sheet. */
  const subjectSheetLessonIds =
    params.studentId && params.subject && !params.lessonId
      ? shell.lessons
          .filter((l) => studentLinkedLessonIds.has(l.id) && subjectMatchesLesson(l))
          .map((l) => l.id)
      : [];
  const yearSheetMode = Boolean(
    params.lessonId || (params.studentId && params.subject && subjectSheetLessonIds.length > 0)
  );
  const yearSheetLessonIds = params.lessonId
    ? [params.lessonId]
    : subjectSheetLessonIds;

  const teacherFilterIds = params.teacherId
    ? teacherIdsSharingName(
        shell.catalog.teachers.map((teacher) => ({ id: teacher.id, full_name: teacher.name })),
        params.teacherId
      )
    : null;
  const hasAudienceFilter = Boolean(
    params.classId || params.trackId || params.specializationId
  );
  const hasListFilter = Boolean(
    params.lessonId ||
      params.studentId ||
      params.teacherId ||
      params.subject ||
      hasAudienceFilter
  );

  // Scope lesson ids BEFORE the occurrence query. Never download the whole year then filter.
  let scopedLessonIds: string[] = yearLessonIds;
  if (params.lessonId) {
    scopedLessonIds = [params.lessonId];
  } else if (yearSheetMode) {
    scopedLessonIds = yearSheetLessonIds;
  } else {
    scopedLessonIds = shell.lessons
      .filter((lesson) => {
        if (teacherFilterIds && (!lesson.teacherId || !teacherFilterIds.has(lesson.teacherId))) {
          return false;
        }
        if (params.subject && !subjectMatchesLesson(lesson)) return false;
        if (params.studentId && !params.teacherId && !studentLinkedLessonIds.has(lesson.id)) {
          return false;
        }
        if (hasAudienceFilter) {
          return lessonMatchesAudienceFilter(
            audienceForLesson(
              {
                id: lesson.id,
                class_id: lesson.classId,
                track_id: lesson.trackId,
                specialization_id: lesson.specializationId,
              },
              shell.audienceByLesson
            ),
            {
              classId: params.classId,
              trackId: params.trackId,
              specializationId: params.specializationId,
            }
          );
        }
        return true;
      })
      .map((lesson) => lesson.id);
  }

  // No lesson/student/teacher focus: only today's meetings (not the whole month × all lessons).
  const occFromDate = yearSheetMode
    ? params.lessonId
      ? (lessonWindow?.fromDate ?? schoolBounds.start)
      : schoolBounds.start
    : hasListFilter
      ? monthFrom
      : selectedDate;
  const occToDate = yearSheetMode
    ? params.lessonId
      ? (lessonWindow?.toDate ?? schoolBounds.end)
      : schoolBounds.end
    : hasListFilter
      ? monthTo
      : selectedDate;

  // Always load cancelled so «החזר שיעור זה» / «החזר את כל היום» stay available after cancel.
  let rawOccs =
    scopedLessonIds.length === 0
      ? []
      : await fetchSkinnyOccurrences(supabase, {
          yearLessonIds: scopedLessonIds,
          lessonId: params.lessonId,
          fromDate: occFromDate,
          toDate: occToDate,
          includeCancelled: true,
          chunkByLesson: Boolean(params.studentId && params.subject && !params.lessonId),
        });

  if (params.lessonId && rawOccs.length === 0) {
    try {
      await generateLessonOccurrences(params.lessonId, undefined, supabase);
      rawOccs = await fetchSkinnyOccurrences(supabase, {
        yearLessonIds: scopedLessonIds,
        lessonId: params.lessonId,
        fromDate: occFromDate,
        toDate: occToDate,
        includeCancelled: true,
      });
    } catch {
      // Keep empty list; user can open the lesson editor if needed.
    }
  }

  // After «עריכת שיעור» / הוספת תאריך ידני the URL pins occurrenceId. If the row
  // falls outside the date window or was just moved, still load it so it does not
  // vanish from both the source and the target lesson views.
  const pinnedOccurrenceId = String(params.occurrenceId ?? "").trim();
  if (pinnedOccurrenceId && !rawOccs.some((o) => o.id === pinnedOccurrenceId)) {
    const pinCols = "id, occurrence_date, status, lesson_id, lesson_number, is_manual";
    let pinned = await supabase
      .from("lesson_occurrences")
      .select(pinCols)
      .eq("id", pinnedOccurrenceId)
      .maybeSingle();
    if (pinned.error && /is_manual/i.test(pinned.error.message ?? "")) {
      pinned = await supabase
        .from("lesson_occurrences")
        .select("id, occurrence_date, status, lesson_id, lesson_number")
        .eq("id", pinnedOccurrenceId)
        .maybeSingle();
    }
    if (!pinned.error && pinned.data) {
      const row = pinned.data as {
        id: string;
        occurrence_date: string;
        status: string;
        lesson_id: string;
        lesson_number?: number | null;
        is_manual?: boolean | null;
      };
      if (!params.lessonId || row.lesson_id === params.lessonId) {
        rawOccs = [
          ...rawOccs,
          {
            id: row.id,
            occurrence_date: row.occurrence_date,
            status: row.status,
            lesson_id: row.lesson_id,
            lesson_number: row.lesson_number ?? null,
            is_manual: Boolean(row.is_manual),
          },
        ];
      }
    }
  }

  // Lesson id for the scrollable «מופעים של…» list (may be set without URL lessonId
  // when the user opened a day card under teacher/student search).
  let browseLessonId =
    params.lessonId ||
    rawOccs.find((o) => o.id === pinnedOccurrenceId)?.lesson_id ||
    "";

  // Manual / reassigned meetings can sit outside the activity-range window. Always
  // merge them into the scroll list (and into rawOccs so the day card stays too).
  async function mergeManualMeetings(lessonIds: string[]) {
    const ids = [...new Set(lessonIds.filter(Boolean))];
    if (ids.length === 0) return;
    try {
      const manuals = await fetchManualOccurrencesForLessons(
        supabase,
        ids,
        schoolBounds.start,
        schoolBounds.end
      );
      if (manuals.length === 0) return;
      const have = new Set(rawOccs.map((o) => o.id));
      for (const row of manuals) {
        if (have.has(row.id)) continue;
        rawOccs.push(row);
        have.add(row.id);
      }
    } catch {
      // Missing is_manual column — day view already works without the flag.
    }
  }

  const dayLessonIdsForCover = [
    ...new Set(
      rawOccs
        .filter((row) => row.occurrence_date === selectedDate)
        .map((row) => row.lesson_id)
    ),
  ];
  const coverLessonIds = browseLessonId
    ? [...new Set([browseLessonId, ...dayLessonIdsForCover])]
    : dayLessonIdsForCover;

  // Teacher/student day view: load that lesson's full schedule into rawOccs so the
  // scrollable meeting list includes every date (not only the selected day card).
  let browseLessonWindow = lessonWindow;
  const yearMeetingsPromise =
    browseLessonId && !params.lessonId
      ? (async () => {
          try {
            const window =
              (await lessonScheduleWindow(browseLessonId, schoolBounds, supabase).catch(() => null)) ??
              null;
            const fromDate = window?.fromDate ?? schoolBounds.start;
            const toDate = window?.toDate ?? schoolBounds.end;
            const lessonOccs = await fetchSkinnyOccurrences(supabase, {
              yearLessonIds: [browseLessonId],
              lessonId: browseLessonId,
              fromDate,
              toDate,
              includeCancelled: true,
            });
            return { window, lessonOccs };
          } catch {
            return { window: null, lessonOccs: [] as typeof rawOccs };
          }
        })()
      : Promise.resolve(null);

  // Lessons screen counts open links. Attendance counts only links that cover the meeting date.
  const coveredPromise =
    coverLessonIds.length > 0
      ? startEarly(coverOpenLessonLinksForLessons(supabase, coverLessonIds))
      : null;

  if (browseLessonId) {
    await mergeManualMeetings([browseLessonId]);
  } else if (yearSheetLessonIds.length > 0 && yearSheetMode) {
    await mergeManualMeetings(yearSheetLessonIds);
  }

  let linksBackfilled = false;
  if (coveredPromise) {
    const covered = await coveredPromise;
    linksBackfilled = covered.backfilled > 0;
    if (covered.error) console.error("lesson links were not covered from the earliest meeting");
  }

  const yearMeetings = await yearMeetingsPromise;
  if (yearMeetings) {
    browseLessonWindow = yearMeetings.window;
    const have = new Set(rawOccs.map((o) => o.id));
    for (const row of yearMeetings.lessonOccs) {
      if (have.has(row.id)) continue;
      rawOccs.push(row);
      have.add(row.id);
    }
  }

  // Do NOT soft-sync-delete on page load. That wiped «הוספת תאריך ידני» and dates
  // the user brought back after an edit. Cleanup of truly stale meetings runs on
  // lesson edit (updateLessonAction → syncLessonOccurrences keepMarked). Off-schedule
  // rows stay listed below with the offSchedule flag (including unmarked leftovers).

  let lessonById = new Map(shell.lessons.map((l) => [l.id, l]));
  if (rawOccs.some((o) => !lessonById.has(o.lesson_id))) {
    bustAttendanceShellCache();
    const fresh = await loadAttendanceShell(activeYear.id);
    Object.assign(shell, fresh);
    lessonById = new Map(fresh.lessons.map((l) => [l.id, l]));
  }

  const audienceByLesson = shell.audienceByLesson;
  const poolCatalog = shell.poolCatalog;
  const catalog = shell.catalog;

  type MappedOcc = {
    id: string;
    date: string;
    status: string;
    subject: string;
    subjectId: string;
    lessonNumber: number;
    periodCount: number;
    teacherName: string;
    teacherId: string;
    lessonId: string;
    classId: string | null;
    trackId: string | null;
    specializationId: string | null;
    attendanceRuleId: string | null;
    groupLabel: string;
    calcUnitKey: string;
    audienceKey: string;
    /** Manual extra date — stays visible/markable even on a holiday. */
    isManual: boolean;
  };

  function mapOccurrence(o: (typeof rawOccs)[number], lesson: ShellLesson): MappedOcc {
    const audience = audienceForLesson(
      {
        id: lesson.id,
        grade_id: lesson.gradeId,
        class_id: lesson.classId,
        track_id: lesson.trackId,
        specialization_id: lesson.specializationId,
      },
      audienceByLesson
    );
    return {
      id: o.id,
      date: o.occurrence_date,
      status: o.status,
      subject: lesson.subject,
      subjectId: lesson.subjectId ?? lesson.id,
      lessonNumber: o.lesson_number ?? lesson.lesson_number ?? 0,
      periodCount: o.lesson_number != null ? 1 : (lesson.period_count ?? 1),
      teacherName: lesson.teacherName,
      teacherId: lesson.teacherId,
      lessonId: lesson.id,
      classId: lesson.classId,
      trackId: lesson.trackId,
      specializationId: lesson.specializationId,
      attendanceRuleId: lesson.attendance_rule_id,
      groupLabel: lesson.groupLabel,
      calcUnitKey: calcUnitForLesson(lesson.id, poolCatalog.byLesson).key,
      audienceKey: audienceKey({
        teacherId: lesson.teacherId,
        subject: lesson.subjectRaw,
        gradeIds: audience.grade_ids,
        classIds: audience.class_ids,
        trackIds: audience.track_ids,
        specializationIds: audience.specialization_ids,
        forPsychology: lesson.for_psychology,
      }),
      isManual: Boolean(o.is_manual),
    };
  }

  let monthOccurrences = rawOccs
    .filter((o) => o.occurrence_date >= monthFrom && o.occurrence_date <= monthTo)
    .map((o) => {
      const lesson = lessonById.get(o.lesson_id);
      return lesson ? mapOccurrence(o, lesson) : null;
    })
    .filter((o): o is MappedOcc => o !== null);

  monthOccurrences = monthOccurrences.filter((o) =>
    lessonMatchesAudienceFilter(
      audienceForLesson(
        {
          id: o.lessonId,
          class_id: o.classId,
          track_id: o.trackId,
          specialization_id: o.specializationId,
        },
        audienceByLesson
      ),
      {
        classId: params.classId,
        trackId: params.trackId,
        specializationId: params.specializationId,
      }
    )
  );
  if (params.teacherId) {
    const teacherIds = teacherIdsSharingName(
      catalog.teachers.map((teacher) => ({ id: teacher.id, full_name: teacher.name })),
      params.teacherId
    );
    monthOccurrences = monthOccurrences.filter(
      (o) => Boolean(o.teacherId) && teacherIds.has(o.teacherId)
    );
  }
  if (params.subject) {
    monthOccurrences = monthOccurrences.filter(
      (o) => o.subject === params.subject || o.subject.startsWith(`${params.subject} ·`)
    );
  }
  if (params.lessonId) monthOccurrences = monthOccurrences.filter((o) => o.lessonId === params.lessonId);
  // Teacher or a specific lesson: show meetings even when the student is not assigned yet.
  if (params.studentId && !params.teacherId && !params.lessonId) {
    monthOccurrences = monthOccurrences.filter((o) =>
      keptStudentLinks.some(
        (la) =>
          la.lesson_id === o.lessonId && isDateInRange(o.date, la.start_date, la.end_date)
      )
    );
  }

  const holidaySetsEarly = holidayDatesByKind(shell.holidayRows);
  const cancelledDateSet = new Set(holidaySetsEarly.cancelled);
  const vacationDateSet = new Set(holidaySetsEarly.vacation);
  // Hide automatic meetings on holiday / cancelled-studies days.
  // Manual «הוספת תאריך ידני» stays — those days can still take attendance.
  // User-cancelled meetings stay visible so «החזר שיעור זה» / «החזר את כל היום» work.
  monthOccurrences = monthOccurrences.filter(
    (o) =>
      o.status === "cancelled" ||
      o.isManual ||
      (!cancelledDateSet.has(o.date) && !vacationDateSet.has(o.date))
  );
  const dayOccurrences = monthOccurrences.filter((o) => o.date === selectedDate);
  const openMonthOccurrences = monthOccurrences.filter((o) => o.status !== "cancelled");
  const allStudentsMap = new Map(shell.allStudents.map((s) => [s.id, s]));
  const allStudents = shell.allStudents;
  const yearGGradeIds = new Set(
    (catalog.grades ?? [])
      .filter((grade) => isYearGGradeName(grade.name))
      .map((grade) => grade.id)
  );
  const placementByStudent = new Map(shell.placements.map((row) => [row.studentId, row]));

  function scopeForLesson(lessonId: string): LessonScope | null {
    const lesson = lessonById.get(lessonId);
    if (!lesson) return null;
    return {
      id: lesson.id,
      class_id: lesson.classId,
      track_id: lesson.trackId,
      specialization_id: lesson.specializationId,
      billing_type: lesson.billing_type ?? "mandatory",
      grade_id: lesson.gradeId ?? "",
      for_psychology: lesson.for_psychology,
      audience_kind: lesson.audience_kind,
      audience: audienceForLesson(
        {
          id: lesson.id,
          grade_id: lesson.gradeId,
          class_id: lesson.classId,
          track_id: lesson.trackId,
          specialization_id: lesson.specializationId,
        },
        audienceByLesson
      ),
    };
  }

  const selectedRaw =
    params.occurrenceId && dayOccurrences.find((o) => o.id === params.occurrenceId)
      ? dayOccurrences.find((o) => o.id === params.occurrenceId)!
      : dayOccurrences.length === 1
        ? dayOccurrences[0]
        : null;

  let lessonStudents: ShellStudent[] = [];

  const dayLessonIds = [...new Set(dayOccurrences.map((o) => o.lessonId))];
  const dayOccIds = dayOccurrences.map((o) => o.id);
  const clickedOcc =
    (params.occurrenceId && dayOccurrences.find((o) => o.id === params.occurrenceId)) ||
    selectedRaw ||
    null;

  let linkLessonIds: string[];
  let attendanceOccIds: string[];
  let calendarFromStatus = false;
  /** Lesson search: count marks for the year list; full rows only for the open meeting. */
  const studentYearSheet = Boolean(params.studentId && yearSheetMode);
  const browseSheetActive = Boolean(browseLessonId) || studentYearSheet;
  const lessonSearchCounts = Boolean(browseLessonId) && !params.studentId;
  const yearOccIdsForCounts = lessonSearchCounts
    ? rawOccs.filter((o) => o.lesson_id === browseLessonId).map((o) => o.id)
    : [];
  /** Calendar dots for a selected lesson: counts only, not full month attendance rows. */
  let calendarCountOccIds: string[] = [];

  if (browseLessonId || studentYearSheet) {
    linkLessonIds = browseLessonId ? [browseLessonId] : yearSheetLessonIds;
    if (params.studentId) {
      // One student's marks across the year sheet — needed for the picker per meeting.
      attendanceOccIds = rawOccs.map((o) => o.id);
    } else {
      const openIds = new Set(dayOccIds);
      if (params.occurrenceId) openIds.add(params.occurrenceId);
      attendanceOccIds = [...openIds];
    }
  } else if (params.studentId) {
    linkLessonIds = [...new Set(monthOccurrences.map((o) => o.lessonId))];
    attendanceOccIds = monthOccurrences.map((o) => o.id);
  } else if (clickedOcc) {
    linkLessonIds = lessonIdsInCalcUnit(clickedOcc.lessonId, poolCatalog);
    const focus = new Set(linkLessonIds);
    // Full rows only for today's meetings of this calc unit (sheet + same-day hours).
    attendanceOccIds = dayOccurrences.filter((o) => focus.has(o.lessonId)).map((o) => o.id);
    if (params.occurrenceId && !attendanceOccIds.includes(params.occurrenceId)) {
      attendanceOccIds.push(params.occurrenceId);
    }
    calendarCountOccIds = monthOccurrences
      .filter((o) => focus.has(o.lessonId))
      .map((o) => o.id);
  } else {
    linkLessonIds = dayLessonIds;
    attendanceOccIds = dayOccIds;
    calendarFromStatus = true;
  }

  const countOccIds = lessonSearchCounts
    ? yearOccIdsForCounts
    : calendarCountOccIds;

  const namedLessonIds = new Set(
    shell.lessons
      .filter((lesson) =>
        isNamedOnlyLesson({
          audience_kind: lesson.audience_kind,
          grade_id: lesson.gradeId,
          class_id: lesson.classId,
          track_id: lesson.trackId,
          specialization_id: lesson.specializationId,
          for_psychology: lesson.for_psychology,
          audience: audienceForLesson(
            {
              id: lesson.id,
              grade_id: lesson.gradeId,
              class_id: lesson.classId,
              track_id: lesson.trackId,
              specialization_id: lesson.specializationId,
            },
            audienceByLesson
          ),
        })
      )
      .map((lesson) => lesson.id)
  );

  const slotNotesEarly = startEarly(
    supabase
      .from("attendance_notes")
      .select("slot_lesson_number, body")
      .eq("academic_year_id", activeYear.id)
      .eq("slot_date", selectedDate)
  );
  const dayNotesEarly =
    dayOccIds.length > 0
      ? startEarly(
          supabase
            .from("attendance_notes")
            .select("lesson_occurrence_id")
            .in("lesson_occurrence_id", dayOccIds)
            .not("body", "eq", "")
        )
      : null;

  const [monthLinks, monthAttendance, lessonMarkCounts, exclusionRows] = await Promise.all([
    fetchAssignmentsByLessons<{
      id: string;
      lesson_id: string;
      student_id: string;
      start_date: string;
      end_date: string | null;
      assignment_type: string | null;
      students: unknown;
    }>(
      supabase,
      linkLessonIds,
      "id, lesson_id, student_id, start_date, end_date, assignment_type, students(id, full_name, first_name, last_name, is_active)"
    ),
    fetchAttendanceForOccurrences<{
      student_id: string;
      lesson_occurrence_id: string;
      status: string;
      reason?: string | null;
    }>(
      supabase,
      attendanceOccIds,
      "student_id, lesson_occurrence_id, status, reason",
      params.studentId
    ),
    countOccIds.length > 0
      ? fetchAttendanceCountsByOccurrence(supabase, countOccIds)
      : Promise.resolve(new Map<string, number>()),
    linkLessonIds.length > 0
      ? Promise.all(
          chunkIds(linkLessonIds).map((chunk) =>
            fetchAllPages<{ student_id: string; lesson_id: string }>((from, to) =>
              supabase
                .from("student_lesson_exclusions")
                .select("student_id, lesson_id")
                .in("lesson_id", chunk)
                .range(from, to)
            )
          )
        )
          .then((pages) => pages.flat())
          .catch(() => [] as { student_id: string; lesson_id: string }[])
      : Promise.resolve([] as { student_id: string; lesson_id: string }[]),
  ]);

  const excludedPairs = new Set(
    exclusionRows.map((row) => `${row.lesson_id}::${row.student_id}`)
  );

  // Named leftovers are closed by patch 039 / lesson save — never on every attendance render
  // (closing hundreds of rows here was freezing the page). Count still ignores them below.

  function rosterStudent(link: {
    student_id: string;
    lesson_id?: string;
    students: unknown;
  }): ShellStudent | null {
    if (link.lesson_id && excludedPairs.has(`${link.lesson_id}::${link.student_id}`)) {
      return null;
    }
    const embedded = embedOne<ShellStudent>(link.students);
    const s = embedded ?? allStudentsMap.get(link.student_id) ?? null;
    if (!s || s.is_active === false) return null;
    return { ...s, id: s.id || link.student_id };
  }

  function linkCoversDate(
    link: { start_date: string; end_date: string | null },
    date: string
  ): boolean {
    return isDateInRange(date, link.start_date, link.end_date);
  }

  const linksByLesson = new Map<string, typeof monthLinks>();
  for (const link of monthLinks) {
    if (excludedPairs.has(`${link.lesson_id}::${link.student_id}`)) continue;
    // A class / track / specialization lesson does not count leftover whole-grade links.
    // Named lessons keep only the hand-picked list. Marks on the dropped links stay in the database.
    const scope = scopeForLesson(link.lesson_id);
    const placement = placementByStudent.get(link.student_id);
    if (
      scope &&
      !lessonRosterKeepsLink(
        link.assignment_type,
        placement
          ? {
              class_id: placement.classId,
              track_id: placement.trackId,
              specialization_id: placement.specializationId,
              secondary_specialization_id: placement.secondarySpecializationId,
              grade_id: placement.gradeId,
              is_psychology: placement.isPsychology,
            }
          : null,
        scope,
        yearGGradeIds
      )
    ) {
      continue;
    }
    const list = linksByLesson.get(link.lesson_id);
    if (list) list.push(link);
    else linksByLesson.set(link.lesson_id, [link]);
  }
  const markedCountByOccurrence = new Map<string, number>(lessonMarkCounts);
  const attendanceByPair = new Map<string, (typeof monthAttendance)[number]>();
  const occLessonDate = new Map<string, { lessonId: string; date: string }>();
  for (const o of monthOccurrences) {
    occLessonDate.set(o.id, { lessonId: o.lessonId, date: o.date });
  }
  for (const o of rawOccs) {
    if (!occLessonDate.has(o.id)) {
      occLessonDate.set(o.id, { lessonId: o.lesson_id, date: o.occurrence_date });
    }
  }
  for (const row of monthAttendance) {
    attendanceByPair.set(`${row.lesson_occurrence_id}::${row.student_id}`, row);
  }

  function linksFor(lessonId: string) {
    return linksByLesson.get(lessonId) ?? [];
  }

  const rosterIdsByLessonDate = new Map<string, Set<string>>();
  function rosterIds(lessonId: string, date: string): Set<string> {
    const key = `${lessonId}|${date}`;
    const cached = rosterIdsByLessonDate.get(key);
    if (cached) return cached;
    const ids = new Set<string>();
    for (const link of linksFor(lessonId)) {
      const student = rosterStudent(link);
      if (!student) continue;
      if (!linkCoversDate(link, date)) continue;
      ids.add(student.id);
    }
    rosterIdsByLessonDate.set(key, ids);
    return ids;
  }

  function countRoster(lessonId: string, date: string) {
    return rosterIds(lessonId, date).size;
  }

  if (!lessonSearchCounts && calendarCountOccIds.length === 0) {
    for (const row of monthAttendance) {
      const meta = occLessonDate.get(row.lesson_occurrence_id);
      if (meta && !rosterIds(meta.lessonId, meta.date).has(row.student_id)) continue;
      markedCountByOccurrence.set(
        row.lesson_occurrence_id,
        (markedCountByOccurrence.get(row.lesson_occurrence_id) ?? 0) + 1
      );
    }
  } else if (lessonSearchCounts) {
    // One selected lesson only — recount with the filtered roster so class leftovers
    // do not inflate year-list numbers. Avoid scanning every narrowed lesson in the year.
    const studentIds = new Set<string>();
    let needsRosterFilter = false;
    for (const lessonId of linkLessonIds) {
      const scope = scopeForLesson(lessonId);
      const audience = scope?.audience;
      const narrowed = Boolean(
        namedLessonIds.has(lessonId) ||
          scope?.for_psychology ||
          (audience &&
            (audience.class_ids.length > 0 ||
              audience.track_ids.length > 0 ||
              audience.specialization_ids.length > 0))
      );
      if (!narrowed) continue;
      needsRosterFilter = true;
      for (const link of linksFor(lessonId)) {
        const student = rosterStudent(link);
        if (student) studentIds.add(student.id);
      }
    }
    if (needsRosterFilter) {
      if (studentIds.size === 0) {
        for (const id of yearOccIdsForCounts) markedCountByOccurrence.set(id, 0);
      } else {
        const recount = await fetchAttendanceCountsByOccurrence(
          supabase,
          yearOccIdsForCounts,
          [...studentIds]
        );
        for (const id of yearOccIdsForCounts) {
          markedCountByOccurrence.set(id, recount.get(id) ?? 0);
        }
      }
    }
  }

  const studentCounts = new Map<string, number>();
  const markedCounts = new Map<string, number>();
  const attendanceByOccurrence = new Map<string, typeof monthAttendance>();
  for (const row of monthAttendance) {
    const list = attendanceByOccurrence.get(row.lesson_occurrence_id);
    if (list) list.push(row);
    else attendanceByOccurrence.set(row.lesson_occurrence_id, [row]);
  }
  for (const occ of dayOccurrences) {
    const roster = rosterIds(occ.lessonId, occ.date);
    studentCounts.set(occ.id, roster.size);
    let marked = 0;
    let sawLoadedRow = false;
    for (const row of attendanceByOccurrence.get(occ.id) ?? []) {
      sawLoadedRow = true;
      if (roster.has(row.student_id)) marked += 1;
    }
    markedCounts.set(
      occ.id,
      sawLoadedRow ? marked : (markedCountByOccurrence.get(occ.id) ?? 0)
    );
  }

  const dayBlocks = mergeAttendanceBlocks(
    dayOccurrences.map((o) => ({
      ...o,
      studentCount: studentCounts.get(o.id) ?? 0,
      markedCount: markedCounts.get(o.id) ?? 0,
    }))
  );

  // Whole-day marking for one student: only meetings of lessons she is assigned to that day,
  // even when teacher + student shows every lesson of the teacher.
  let studentAssignedOccurrenceIds: string[] = [];
  if (params.studentId && dayOccurrences.length > 0) {
    const filteredStudentId = params.studentId;
    const loadedLinkLessons = new Set(linkLessonIds);
    let ownLinks = keptStudentLinks;
    if (
      linksBackfilled &&
      dayLessonIds.some((id) => studentLinkedLessonIds.has(id) && !loadedLinkLessons.has(id))
    ) {
      const fresh = await fetchAllPages<StudentLinkRow>((from, to) =>
        supabase
          .from("student_lesson_assignments")
          .select("lesson_id, start_date, end_date, assignment_type")
          .eq("student_id", filteredStudentId)
          .range(from, to)
      );
      ownLinks = fresh.filter((link) => studentLinkedLessonIds.has(link.lesson_id));
    }
    studentAssignedOccurrenceIds = dayOccurrences
      .filter(
        (o) =>
          rosterIds(o.lessonId, o.date).has(filteredStudentId) ||
          ownLinks.some(
            (la) => la.lesson_id === o.lessonId && linkCoversDate(la, o.date)
          )
      )
      .map((o) => o.id);
  }

  const wantedId = params.occurrenceId || selectedRaw?.id;
  const blockForWanted = wantedId
    ? dayBlocks.find(
        (b) => b.id === wantedId || b.linkedOccurrenceIds.includes(wantedId)
      )
    : null;
  // Same lesson, several hours today: without a click, open the earliest hour so
  // the first meeting can be filled and later copied — never jump to a later hour.
  const earliestDayBlock =
    !wantedId && params.lessonId && dayBlocks.length > 0
      ? [...dayBlocks].sort(
          (a, b) => (a.lessonNumber || 0) - (b.lessonNumber || 0) || a.id.localeCompare(b.id)
        )[0]
      : null;
  const selectedOcc =
    blockForWanted ||
    earliestDayBlock ||
    (dayBlocks.length === 1 ? dayBlocks[0] : null);
  // Honor the clicked/requested meeting id. Never substitute a sibling hour.
  const openOccurrenceId = wantedId
    ? wantedId
    : selectedOcc?.id ?? params.occurrenceId;

  if (selectedOcc) {
    const map = new Map<string, ShellStudent>();
    for (const lessonId of selectedOcc.linkedLessonIds) {
      for (const link of linksFor(lessonId)) {
        if (!linkCoversDate(link, selectedOcc.date)) continue;
        const s = rosterStudent(link);
        if (s) map.set(s.id, s);
      }
    }
    lessonStudents = [...map.values()].sort(compareStudentsByLastName);

    if (params.studentId) {
      lessonStudents = lessonStudents.filter((s) => s.id === params.studentId);
    }
  }

  if (params.studentId && lessonStudents.length === 0) {
    const one = allStudentsMap.get(params.studentId);
    const coversOpenLesson = Boolean(
      selectedOcc &&
        keptStudentLinks.some(
          (la) =>
            (selectedOcc.linkedLessonIds ?? [selectedOcc.lessonId]).includes(la.lesson_id) &&
            isDateInRange(selectedOcc.date, la.start_date, la.end_date)
        )
    );
    // Teacher + student may mark a lesson before the backfill assignment exists.
    // Student-only search must not put her on a class she does not belong to.
    if (one && one.is_active !== false && (params.teacherId || coversOpenLesson)) {
      lessonStudents = [one];
    }
  }

  const selectedOccIds = new Set(selectedOcc?.linkedOccurrenceIds ?? []);
  // Same lesson, several hours today: the sheet shows every hour, so their marks load too.
  // Different lessons that share one card stay on that card's ids only.
  const sameLessonDayIds = new Set<string>();
  if (selectedOcc && (selectedOcc.linkedLessonIds?.length ?? 0) <= 1) {
    for (const block of dayBlocks) {
      if (
        block.date === selectedOcc.date &&
        block.lessonId === selectedOcc.lessonId &&
        block.status !== "cancelled"
      ) {
        for (const id of block.linkedOccurrenceIds) sameLessonDayIds.add(id);
      }
    }
  }
  const attendanceRecords =
    studentYearSheet
      ? monthAttendance
      : monthAttendance.filter((a) =>
          selectedOcc
            ? selectedOccIds.has(a.lesson_occurrence_id) ||
              sameLessonDayIds.has(a.lesson_occurrence_id)
            : dayOccIds.includes(a.lesson_occurrence_id)
        );

  const completeDates: string[] = [];
  const partialDates: string[] = [];
  if (openMonthOccurrences.length > 0) {
    const occsByDate = new Map<string, typeof openMonthOccurrences>();
    for (const o of openMonthOccurrences) {
      const list = occsByDate.get(o.date) ?? [];
      list.push(o);
      occsByDate.set(o.date, list);
    }

    if (calendarFromStatus) {
      for (const [date, occs] of occsByDate) {
        if (occs.length === 0) continue;
        if (occs.every((o) => o.status === "completed")) completeDates.push(date);
        else if (occs.some((o) => o.status === "completed")) partialDates.push(date);
      }
    } else {
      const monthStudentCounts = new Map<string, number>();
      const monthMarkedCounts = new Map<string, number>();
      for (const occ of openMonthOccurrences) {
        monthStudentCounts.set(occ.id, countRoster(occ.lessonId, occ.date));
        monthMarkedCounts.set(occ.id, markedCountByOccurrence.get(occ.id) ?? 0);
      }
      for (const [date, occs] of occsByDate) {
        if (params.studentId) {
          const allDone = occs.every((o) =>
            attendanceByPair.has(`${o.id}::${params.studentId}`)
          );
          if (allDone) completeDates.push(date);
          else partialDates.push(date);
          continue;
        }
        const withStudents = occs.filter((o) => (monthStudentCounts.get(o.id) ?? 0) > 0);
        if (withStudents.length === 0) continue;
        const allDone = withStudents.every((o) => {
          const total = monthStudentCounts.get(o.id) ?? 0;
          const marked = monthMarkedCounts.get(o.id) ?? 0;
          return marked >= total;
        });
        if (allDone) completeDates.push(date);
        else partialDates.push(date);
      }
    }
  }

  let selectedLessonOccurrences: Array<{
    id: string;
    date: string;
    lessonNumber: number | null;
    studentCount: number;
    markedCount: number;
    cancelled: boolean;
    /** Kept after a weekday/hour edit — still has marks on the old date. */
    offSchedule?: boolean;
    /** «הוספת תאריך ידני» / העברה לשיעור אחר */
    isManual?: boolean;
  }> = [];
  if (browseSheetActive) {
    const studentCoverLinks = keptStudentLinks;
    const sheetLessonSet = new Set(
      browseLessonId ? [browseLessonId] : yearSheetLessonIds
    );
    const scheduleWindow = browseLessonWindow ?? lessonWindow;
    selectedLessonOccurrences = rawOccs
      .filter((o) => sheetLessonSet.has(o.lesson_id))
      .filter((o) => {
        if (!params.studentId) return true;
        if (params.teacherId || params.lessonId || browseLessonId) return true;
        return studentCoverLinks.some(
          (la) =>
            la.lesson_id === o.lesson_id &&
            isDateInRange(o.occurrence_date, la.start_date, la.end_date)
        );
      })
      .map((o) => {
        const key =
          o.lesson_number == null ? null : `${o.occurrence_date}|${o.lesson_number}`;
        const isManual = Boolean(o.is_manual);
        const offSchedule = Boolean(
          scheduleWindow &&
            scheduleWindow.expectedKeys.size > 0 &&
            key != null &&
            !scheduleWindow.expectedKeys.has(key) &&
            o.status !== "cancelled"
        );
        return {
          id: o.id,
          date: o.occurrence_date,
          lessonNumber: o.lesson_number,
          studentCount: countRoster(o.lesson_id, o.occurrence_date),
          markedCount: markedCountByOccurrence.get(o.id) ?? 0,
          cancelled:
            o.status === "cancelled" ||
            (!isManual &&
              (cancelledDateSet.has(o.occurrence_date) ||
                vacationDateSet.has(o.occurrence_date))),
          offSchedule: offSchedule || isManual,
          isManual,
        };
      })
      .sort(
        (a, b) =>
          a.date.localeCompare(b.date) || (a.lessonNumber ?? 0) - (b.lessonNumber ?? 0)
      );
  }

  const dayOccurrenceIds = dayBlocks.flatMap((o) =>
    o.linkedOccurrenceIds?.length ? o.linkedOccurrenceIds : [o.id]
  );

  const noteLessonId =
    params.lessonId || selectedOcc?.lessonId || selectedRaw?.lessonId || null;

  const noteQuery = selectedOcc
    ? supabase
        .from("attendance_notes")
        .select("body")
        .eq("lesson_occurrence_id", selectedOcc.id)
        .maybeSingle()
    : mode === "single" && params.studentId
      ? supabase
          .from("attendance_notes")
          .select("body")
          .eq("academic_year_id", activeYear.id)
          .eq("student_id", params.studentId)
          .maybeSingle()
      : Promise.resolve({ data: null as { body: string | null } | null });

  const lessonNoteQuery = noteLessonId
    ? supabase
        .from("attendance_notes")
        .select("body")
        .eq("academic_year_id", activeYear.id)
        .eq("lesson_id", noteLessonId)
        .maybeSingle()
    : Promise.resolve({ data: null as { body: string | null } | null });

  const dayOccIdSet = new Set(dayOccIds);
  const sameDayIds =
    dayOccurrenceIds.length === dayOccIdSet.size &&
    dayOccurrenceIds.every((id) => dayOccIdSet.has(id));
  const dayNotesQuery =
    dayNotesEarly && sameDayIds
      ? dayNotesEarly
      : dayOccurrenceIds.length > 0
      ? supabase
          .from("attendance_notes")
          .select("lesson_occurrence_id")
          .in("lesson_occurrence_id", dayOccurrenceIds)
          .not("body", "eq", "")
      : Promise.resolve({ data: [] as { lesson_occurrence_id: string }[] });

  const slotNotesQuery = slotNotesEarly;

  const [noteRes, lessonNoteRes, dayNotesRes, slotNotesRes] = await Promise.all([
    noteQuery,
    lessonNoteQuery,
    dayNotesQuery,
    slotNotesQuery,
  ]);

  const noteBody = noteRes.data?.body ?? "";
  const lessonNoteBody = lessonNoteRes.data?.body ?? "";
  const holidaySets = holidaySetsEarly;

  const occurrenceIdsWithNotes = (dayNotesRes.data ?? [])
    .map((n) => n.lesson_occurrence_id)
    .filter(Boolean);

  const slotNotes =
    slotNotesRes.error || !slotNotesRes.data
      ? []
      : slotNotesRes.data
          .map((row) => ({
            lessonNumber: Number(row.slot_lesson_number),
            body: String(row.body ?? "").trim(),
          }))
          .filter((row) => Number.isInteger(row.lessonNumber) && row.lessonNumber > 0 && row.body);

  /** Teacher print: active students with an open lesson link. Ended links (left or transferred) stay off the sheet. */
  let lessonPrintRoster: {
    subject: string;
    teacherName: string;
    groupLabel: string;
    students: Array<{
      id: string;
      full_name: string;
      last_name?: string | null;
      first_name?: string | null;
      assignmentNote: string | null;
    }>;
  } | null = null;
  if (params.lessonId) {
    const lessonMeta = lessonById.get(params.lessonId);
    const occDates = [
      ...new Set(
        rawOccs
          .filter(
            (o) =>
              o.lesson_id === params.lessonId &&
              o.status !== "cancelled" &&
              (o.is_manual ||
                (!cancelledDateSet.has(o.occurrence_date) &&
                  !vacationDateSet.has(o.occurrence_date)))
          )
          .map((o) => o.occurrence_date)
      ),
    ].sort();
    const firstOcc = occDates[0] ?? "";
    const lastOcc = occDates[occDates.length - 1] ?? "";
    const byStudent = new Map<
      string,
      {
        student: ShellStudent;
        links: Array<{ start_date: string; end_date: string | null }>;
      }
    >();
    for (const link of linksFor(params.lessonId)) {
      if (link.end_date) continue;
      const student = rosterStudent(link);
      if (!student) continue;
      const cur = byStudent.get(student.id);
      if (cur) cur.links.push({ start_date: link.start_date, end_date: link.end_date });
      else byStudent.set(student.id, {
        student,
        links: [{ start_date: link.start_date, end_date: link.end_date }],
      });
    }
    const students = [...byStudent.values()]
      .map(({ student, links }) => {
        const coversAll =
          occDates.length === 0 ||
          occDates.every((date) =>
            links.some((l) => isDateInRange(date, l.start_date, l.end_date))
          );
        let assignmentNote: string | null = null;
        if (!coversAll) {
          const starts = links.map((l) => l.start_date.slice(0, 10)).sort();
          const earliest = starts[0] ?? "";
          const open = links.some((l) => !l.end_date);
          const ends = links
            .map((l) => (l.end_date ? l.end_date.slice(0, 10) : null))
            .filter((d): d is string => Boolean(d))
            .sort();
          const latestEnd = open ? null : (ends[ends.length - 1] ?? null);
          const parts: string[] = [];
          if (earliest && (!firstOcc || earliest > firstOcc)) {
            parts.push(`מ־${formatHebrewDate(earliest)}`);
          }
          if (latestEnd && (!lastOcc || latestEnd < lastOcc)) {
            parts.push(`עד ${formatHebrewDate(latestEnd)}`);
          }
          if (parts.length === 0 && earliest) {
            parts.push(`מ־${formatHebrewDate(earliest)}`);
            if (latestEnd) parts.push(`עד ${formatHebrewDate(latestEnd)}`);
          }
          assignmentNote = parts.length > 0 ? parts.join(" · ") : null;
        }
        return {
          id: student.id,
          full_name: student.full_name,
          last_name: student.last_name,
          first_name: student.first_name,
          assignmentNote,
        };
      })
      .sort(compareStudentsByLastName);
    lessonPrintRoster = {
      subject: lessonMeta?.subject ?? "שיעור",
      teacherName: lessonMeta?.teacherName ?? "",
      groupLabel: lessonMeta?.groupLabel ?? "",
      students,
    };
  }

  const editLessonId = (params.editLesson ?? "").trim();
  const editLessonRequested =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(editLessonId);
  const lessonEdit = editLessonRequested
    ? await loadLessonEditBundle(supabase, activeYear.id, editLessonId)
    : null;
  const attendanceBack = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (!value || key === "editLesson") continue;
    attendanceBack.set(key, value);
  }
  const attendanceBackHref = attendanceBack.toString()
    ? `/attendance?${attendanceBack.toString()}`
    : "/attendance";

  return (
    <div className="flex flex-col gap-stack_lg print:gap-0">
      <PageHeader title="נוכחות" size="headline" />

      <AttendanceBoard
        yearId={activeYear.id}
        monthFrom={monthFrom}
        monthTo={monthTo}
        selectedDate={selectedDate}
        selectedOccurrenceId={openOccurrenceId}
        mode={mode}
        classId={params.classId}
        trackId={params.trackId}
        specializationId={params.specializationId}
        teacherId={params.teacherId}
        subject={params.subject}
        studentId={params.studentId}
        lessonId={params.lessonId}
        classes={catalog.classes}
        grades={catalog.grades}
        tracks={catalog.tracks}
        specializations={catalog.specializations}
        studentPlacement={
          studentPlacement
            ? {
                grade_id: studentPlacement.gradeId,
                class_id: studentPlacement.classId,
                track_id: studentPlacement.trackId,
                specialization_id: studentPlacement.specializationId,
                secondary_specialization_id: studentPlacement.secondarySpecializationId,
                is_psychology: studentPlacement.isPsychology,
              }
            : null
        }
        teachers={catalog.teachers}
        subjects={shell.subjects}
        lessons={shell.lessons.map((l) => {
          const audience = audienceForLesson(
            {
              id: l.id,
              grade_id: l.gradeId,
              class_id: l.classId,
              track_id: l.trackId,
              specialization_id: l.specializationId,
            },
            audienceByLesson
          );
          return {
          id: l.id,
          subject: l.subject,
          subjectKey: l.subjectKey,
          teacherId: l.teacherId,
          teacherName: l.teacherName,
          classId: audience.class_ids[0] ?? l.classId,
          classIds: audience.class_ids,
          trackId: audience.track_ids[0] ?? l.trackId,
          trackIds: audience.track_ids,
          specializationId: audience.specialization_ids[0] ?? l.specializationId,
          specializationIds: audience.specialization_ids,
          groupLabel: l.groupLabel,
          namedOnly: namedLessonIds.has(l.id),
          day_of_week: l.day_of_week ?? undefined,
          lesson_number: l.lesson_number ?? undefined,
          period_count: l.period_count ?? undefined,
          };
        })}
        selectedLessonOccurrences={selectedLessonOccurrences}
        allStudents={allStudents.map((s) => ({ id: s.id, full_name: s.full_name }))}
        monthOccurrences={openMonthOccurrences.map((o) => ({ id: o.id, date: o.date }))}
        studentLessonIds={[...studentLinkedLessonIds]}
        studentAssignedOccurrenceIds={studentAssignedOccurrenceIds}
        dayOccurrences={dayBlocks.map((o) => {
          const multiLessonMerge = (o.linkedLessonIds?.length ?? 0) > 1;
          return {
            id: o.id,
            date: o.date,
            status: o.status,
            subject: o.subject,
            teacherName: o.teacherName,
            teacherId: o.teacherId,
            lessonId: o.lessonId,
            lessonNumber: o.lessonNumber,
            // One lesson-hour meeting is always a single hour on the card.
            periodCount: multiLessonMerge ? o.periodCount : 1,
            groupLabel: o.groupLabel,
            studentCount: o.studentCount,
            markedCount: o.markedCount,
            linkedOccurrenceIds: o.linkedOccurrenceIds,
            linkedLessonIds: o.linkedLessonIds,
          };
        })}
        lessonStudents={lessonStudents.map((s) => ({ id: s.id, full_name: s.full_name }))}
        attendance={attendanceRecords}
        noteBody={noteBody}
        noteOccurrenceId={openOccurrenceId ?? null}
        lessonNoteBody={lessonNoteBody}
        completeDates={completeDates}
        partialDates={partialDates}
        holidayDates={holidaySets.vacation}
        cancelledDates={holidaySets.cancelled}
        studyRanges={shell.activityRanges}
        insightsByStudent={{}}
        occurrenceIdsWithNotes={occurrenceIdsWithNotes}
        slotNotes={slotNotes}
        lessonPrintRoster={lessonPrintRoster}
      />
      {editLessonRequested ? (
        <div className="print:hidden">
          <LessonsFormDialog
            key={editLessonId}
            startOpen
            hideTrigger
            noTeachers={(lessonEdit?.form.teachers.length ?? 0) === 0}
            editNotFound={!lessonEdit}
            attendanceRecorded={lessonEdit?.attendanceRecorded ?? false}
            markedMeetings={lessonEdit?.markedMeetings ?? []}
            {...(lessonEdit?.form ?? {
              yearId: activeYear.id,
              teachers: [],
              grades: [],
              classes: [],
              tracks: [],
              specializations: [],
              ranges: [],
              rules: [],
              subjects: [],
              students: [],
            })}
            initial={lessonEdit?.draft ?? null}
            cancelHref={attendanceBackHref}
          />
        </div>
      ) : null}
    </div>
  );
}
