import { createClient } from "@/lib/supabase/server";
import { addDays, todayIso, toIsoDay } from "@/lib/dates/hebrew";
import { chunkIds, fetchAllPages } from "@/lib/supabase/paged";
import { hebrewDbError } from "@/lib/db/hebrew-error";
import { isYearGGradeName } from "@/lib/years/grades";

type Supabase = Awaited<ReturnType<typeof createClient>>;

async function dbOf(db?: Supabase): Promise<Supabase> {
  return db ?? (await createClient());
}

export type LessonAudienceIds = {
  grade_ids: string[];
  class_ids: string[];
  track_ids: string[];
  specialization_ids: string[];
};

export type LessonScope = {
  id: string;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
  billing_type: string;
  grade_id: string;
  for_psychology?: boolean;
  audience?: LessonAudienceIds;
};

export type Placement = {
  class_id: string;
  track_id: string;
  specialization_id: string | null;
  secondary_specialization_id?: string | null;
  grade_id: string;
  is_psychology?: boolean;
  /** Year ג is not enrolled in a track or specialization. */
  omitTrackAndSpecialization?: boolean;
};

function audienceOf(lesson: LessonScope): LessonAudienceIds {
  if (lesson.audience) {
    return {
      grade_ids: lesson.audience.grade_ids?.length
        ? lesson.audience.grade_ids
        : lesson.grade_id
          ? [lesson.grade_id]
          : [],
      class_ids: lesson.audience.class_ids ?? [],
      track_ids: lesson.audience.track_ids ?? [],
      specialization_ids: lesson.audience.specialization_ids ?? [],
    };
  }
  return {
    grade_ids: lesson.grade_id ? [lesson.grade_id] : [],
    class_ids: lesson.class_id ? [lesson.class_id] : [],
    track_ids: lesson.track_id ? [lesson.track_id] : [],
    specialization_ids: lesson.specialization_id ? [lesson.specialization_id] : [],
  };
}

/**
 * Named-only lesson: no catalog audience (no grade / class / track / specialization).
 * Roster comes only from manual named assignments — never from auto-match.
 */
export function isNamedOnlyLesson(
  lesson: {
    grade_id?: string | null;
    class_id?: string | null;
    track_id?: string | null;
    specialization_id?: string | null;
    for_psychology?: boolean | null;
    audience?: LessonAudienceIds;
  },
  audienceRows?: AudienceRow[]
): boolean {
  if (lesson.for_psychology) return false;
  const audience = lesson.audience
    ? audienceOf(lesson as LessonScope)
    : audienceRows
      ? audienceForLesson(
          {
            id: "x",
            grade_id: lesson.grade_id,
            class_id: lesson.class_id ?? null,
            track_id: lesson.track_id ?? null,
            specialization_id: lesson.specialization_id ?? null,
          },
          audienceMapFromRows(audienceRows)
        )
      : audienceOf({
          id: "x",
          class_id: lesson.class_id ?? null,
          track_id: lesson.track_id ?? null,
          specialization_id: lesson.specialization_id ?? null,
          billing_type: "mandatory",
          grade_id: lesson.grade_id ?? "",
          for_psychology: false,
        });
  return (
    audience.grade_ids.length === 0 &&
    audience.class_ids.length === 0 &&
    audience.track_ids.length === 0 &&
    audience.specialization_ids.length === 0
  );
}

/**
 * Match: student must be in one of the lesson grades.
 * Then AND across dimensions that have targets (class / track / specialization).
 * Within a dimension, any of the selected values matches (OR).
 * Empty catalog audience (named-only) never auto-matches.
 */
export function studentMatchesLesson(placement: Placement, lesson: LessonScope): boolean {
  const audience = audienceOf(lesson);
  const gradeIds =
    audience.grade_ids.length > 0
      ? audience.grade_ids
      : lesson.grade_id
        ? [lesson.grade_id]
        : [];

  if (lesson.for_psychology) {
    if (gradeIds.length > 0 && !gradeIds.includes(placement.grade_id)) {
      return false;
    }
    return Boolean(placement.is_psychology);
  }

  const hasClass = audience.class_ids.length > 0;
  const hasTrack = audience.track_ids.length > 0;
  const hasSpec = audience.specialization_ids.length > 0;

  // Named-only / no catalog scope: never auto-assign (manual roster only).
  if (gradeIds.length === 0 && !hasClass && !hasTrack && !hasSpec) {
    return false;
  }

  if (gradeIds.length > 0 && !gradeIds.includes(placement.grade_id)) {
    return false;
  }

  if (!hasClass && !hasTrack && !hasSpec) {
    return true;
  }

  if (placement.omitTrackAndSpecialization && (hasTrack || hasSpec)) {
    return false;
  }

  if (hasClass && !audience.class_ids.includes(placement.class_id)) {
    return false;
  }
  if (hasTrack && !audience.track_ids.includes(placement.track_id)) {
    return false;
  }
  if (hasSpec) {
    const specOk =
      (placement.specialization_id &&
        audience.specialization_ids.includes(placement.specialization_id)) ||
      (placement.secondary_specialization_id &&
        audience.specialization_ids.includes(placement.secondary_specialization_id));
    if (!specOk) return false;
  }
  return true;
}

export function lessonMismatchMessage(placement: Placement, lesson: LessonScope): string | null {
  if (studentMatchesLesson(placement, lesson)) return null;
  if (lesson.for_psychology) {
    return "השיעור מיועד לפסיכולוגיה והתלמידה אינה מסומנת כפסיכולוגיה. אם תאשרי, השיעור ייספר כחיוב נוכחות שלה בדוחות.";
  }
  return "התלמידה לא שייכת לשכבה/כיתה/מסלול/התמחות של השיעור. אם תאשרי, השיעור ייספר כחיוב נוכחות שלה בדוחות.";
}

function placementFromRow(
  p: {
    class_id: string;
    track_id: string;
    specialization_id: string | null;
    secondary_specialization_id?: string | null;
    grade_id: string;
    is_psychology?: boolean | null;
  },
  yearGGradeIds?: Set<string>
): Placement {
  return {
    class_id: p.class_id,
    track_id: p.track_id,
    specialization_id: p.specialization_id,
    secondary_specialization_id: p.secondary_specialization_id ?? null,
    grade_id: p.grade_id,
    is_psychology: Boolean(p.is_psychology),
    omitTrackAndSpecialization: yearGGradeIds?.has(p.grade_id) ?? false,
  };
}

async function yearGGradeIds(supabase: Supabase, academicYearId: string): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("grades")
    .select("id, name")
    .eq("academic_year_id", academicYearId);
  if (error) throw new Error(hebrewDbError(error, "לא ניתן לקרוא את השכבות"));
  return new Set((data ?? []).filter((grade) => isYearGGradeName(grade.name)).map((grade) => grade.id));
}

/**
 * Year ג does not study a track or specialization. Close open automatic links
 * that only exist because those fields were still on the placement.
 * Manual links and attendance rows stay.
 */
export async function closeYearGTrackAndSpecializationLinks(
  supabase: Supabase,
  academicYearId: string
): Promise<{ closed: number; error?: string }> {
  try {
    const gradeG = await yearGGradeIds(supabase, academicYearId);
    if (gradeG.size === 0) return { closed: 0 };

    const placements = await loadAllRows<{
      student_id: string;
      class_id: string;
      track_id: string;
      specialization_id: string | null;
      secondary_specialization_id: string | null;
      grade_id: string;
      is_psychology: boolean | null;
    }>((from, to) =>
      supabase
        .from("student_assignments")
        .select(
          "student_id, class_id, track_id, specialization_id, secondary_specialization_id, grade_id, is_psychology"
        )
        .eq("academic_year_id", academicYearId)
        .is("end_date", null)
        .in("grade_id", [...gradeG])
        .order("id")
        .range(from, to)
    );
    if (placements.length === 0) return { closed: 0 };

    const byStudent = new Map(placements.map((row) => [row.student_id, row]));
    const links: Array<{
      id: string;
      student_id: string;
      lesson_id: string;
      start_date: string;
    }> = [];
    for (const chunk of chunkIds([...byStudent.keys()], 40)) {
      const batch = await loadAllRows<{
        id: string;
        student_id: string;
        lesson_id: string;
        start_date: string;
      }>((from, to) =>
        supabase
          .from("student_lesson_assignments")
          .select("id, student_id, lesson_id, start_date, lessons!inner(academic_year_id)")
          .in("student_id", chunk)
          .eq("assignment_type", "automatic")
          .is("end_date", null)
          .eq("lessons.academic_year_id", academicYearId)
          .order("id")
          .range(from, to)
      );
      links.push(...batch);
    }
    if (links.length === 0) return { closed: 0 };

    const lessonIds = [...new Set(links.map((link) => link.lesson_id))];
    const lessonRows: Array<{
      id: string;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
      billing_type: string;
      grade_id: string;
      for_psychology: boolean | null;
    }> = [];
    const audienceRows: AudienceRow[] = [];
    for (const chunk of chunkIds(lessonIds, 40)) {
      const { data, error } = await supabase
        .from("lessons")
        .select("id, class_id, track_id, specialization_id, billing_type, grade_id, for_psychology")
        .in("id", chunk);
      if (error) return { closed: 0, error: "לא ניתן לקרוא את השיעורים. השיוכים לא נסגרו." };
      lessonRows.push(...(data ?? []));
      audienceRows.push(
        ...(await loadAllRows<AudienceRow>((from, to) =>
          supabase
            .from("lesson_audience")
            .select("lesson_id, grade_id, class_id, track_id, specialization_id")
            .in("lesson_id", chunk)
            .order("lesson_id")
            .range(from, to)
        ))
      );
    }

    const lessonById = new Map(
      lessonRows.map((lesson) => [
        lesson.id,
        withAudience(
          { ...lesson, for_psychology: Boolean(lesson.for_psychology) },
          audienceRows
        ),
      ])
    );
    const toClose: Array<{ id: string; start_date: string }> = [];
    for (const link of links) {
      const placement = byStudent.get(link.student_id);
      const lesson = lessonById.get(link.lesson_id);
      if (!placement || !lesson) continue;
      if (studentMatchesLesson(placementFromRow(placement, gradeG), lesson)) continue;
      toClose.push({ id: link.id, start_date: link.start_date });
    }
    return await closeAutomaticLinksByIds(supabase, toClose);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      closed: 0,
      error: /[\u0590-\u05FF]/.test(message)
        ? message
        : "סגירת שיוכי שנה ג למסלול ולהתמחות נכשלה",
    };
  }
}

/**
 * Close open automatic links that no longer match the lesson audience.
 * Does not add students and does not delete attendance marks.
 */
export async function closeAutomaticLinksOutsideAudience(
  supabase: Supabase,
  academicYearId: string
): Promise<{ closed: number; error?: string }> {
  try {
    const gradeG = await yearGGradeIds(supabase, academicYearId);
    const lessons = await loadAllRows<{
      id: string;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
      billing_type: string;
      grade_id: string | null;
      for_psychology: boolean | null;
    }>((from, to) =>
      supabase
        .from("lessons")
        .select(
          "id, class_id, track_id, specialization_id, billing_type, grade_id, for_psychology"
        )
        .eq("academic_year_id", academicYearId)
        .order("id")
        .range(from, to)
    );
    if (lessons.length === 0) return { closed: 0 };

    const audienceRows: AudienceRow[] = [];
    for (const chunk of chunkIds(
      lessons.map((lesson) => lesson.id),
      40
    )) {
      audienceRows.push(
        ...(await loadAllRows<AudienceRow>((from, to) =>
          supabase
            .from("lesson_audience")
            .select("lesson_id, grade_id, class_id, track_id, specialization_id")
            .in("lesson_id", chunk)
            .order("lesson_id")
            .range(from, to)
        ))
      );
    }

    const lessonById = new Map(
      lessons.map((lesson) => [
        lesson.id,
        withAudience(
          {
            ...lesson,
            grade_id: lesson.grade_id ?? "",
            for_psychology: Boolean(lesson.for_psychology),
          },
          audienceRows
        ),
      ])
    );

    const links: Array<{
      id: string;
      student_id: string;
      lesson_id: string;
      start_date: string;
    }> = [];
    for (const chunk of chunkIds(
      lessons.map((lesson) => lesson.id),
      40
    )) {
      links.push(
        ...(await loadAllRows<{
          id: string;
          student_id: string;
          lesson_id: string;
          start_date: string;
        }>((from, to) =>
          supabase
            .from("student_lesson_assignments")
            .select("id, student_id, lesson_id, start_date")
            .in("lesson_id", chunk)
            .eq("assignment_type", "automatic")
            .is("end_date", null)
            .order("id")
            .range(from, to)
        ))
      );
    }
    if (links.length === 0) return { closed: 0 };

    const placements = new Map<
      string,
      {
        class_id: string;
        track_id: string;
        specialization_id: string | null;
        secondary_specialization_id: string | null;
        grade_id: string;
        is_psychology: boolean | null;
      }
    >();
    for (const chunk of chunkIds(
      [...new Set(links.map((link) => link.student_id))],
      40
    )) {
      const rows = await loadAllRows<{
        student_id: string;
        class_id: string;
        track_id: string;
        specialization_id: string | null;
        secondary_specialization_id: string | null;
        grade_id: string;
        is_psychology: boolean | null;
      }>((from, to) =>
        supabase
          .from("student_assignments")
          .select(
            "student_id, class_id, track_id, specialization_id, secondary_specialization_id, grade_id, is_psychology"
          )
          .eq("academic_year_id", academicYearId)
          .is("end_date", null)
          .in("student_id", chunk)
          .order("student_id")
          .range(from, to)
      );
      for (const row of rows) placements.set(row.student_id, row);
    }

    const toClose: Array<{ id: string; start_date: string }> = [];
    for (const link of links) {
      const placement = placements.get(link.student_id);
      const lesson = lessonById.get(link.lesson_id);
      if (!placement || !lesson) continue;
      if (studentMatchesLesson(placementFromRow(placement, gradeG), lesson)) continue;
      toClose.push({ id: link.id, start_date: link.start_date });
    }
    return await closeAutomaticLinksByIds(supabase, toClose);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      closed: 0,
      error: /[\u0590-\u05FF]/.test(message)
        ? message
        : "סגירת שיוכים שלא תואמים לקהל השיעור נכשלה",
    };
  }
}

/** One class name written in the lesson title, and no longer name that contains it. */
export function soleClassNamedInText(
  text: string,
  classes: Array<{ id: string; name: string; grade_id: string }>,
  gradeIds: string[]
): string | null {
  const hay = text.replace(/\s+/g, " ").trim();
  if (!hay) return null;
  const allowed = classes.filter((row) => {
    const name = row.name.trim().replace(/\s+/g, " ");
    return gradeIds.includes(row.grade_id) && name.length >= 3;
  });
  const hits = allowed.filter((row) => {
    const name = row.name.trim().replace(/\s+/g, " ");
    if (!hay.includes(name)) return false;
    return !allowed.some((other) => {
      if (other.id === row.id) return false;
      const otherName = other.name.trim().replace(/\s+/g, " ");
      return otherName.length > name.length && otherName.includes(name) && hay.includes(otherName);
    });
  });
  const ids = [...new Set(hits.map((row) => row.id))];
  return ids.length === 1 ? ids[0] : null;
}

/**
 * A whole-grade lesson becomes one class. Automatic links outside that class close.
 * Attendance marks and the students themselves stay.
 */
export async function narrowWholeGradeLessonToClass(
  supabase: Supabase,
  lessonId: string,
  classId: string
): Promise<{ closed: number; error?: string }> {
  const { data: lesson, error: lessonError } = await supabase
    .from("lessons")
    .select(
      "id, academic_year_id, subject, grade_id, class_id, track_id, specialization_id, billing_type, for_psychology"
    )
    .eq("id", lessonId)
    .maybeSingle();
  if (lessonError || !lesson) return { closed: 0, error: "השיעור לא נמצא" };

  const { data: classRow, error: classError } = await supabase
    .from("classes")
    .select("id, grade_id, academic_year_id")
    .eq("id", classId)
    .maybeSingle();
  if (classError || !classRow || classRow.academic_year_id !== lesson.academic_year_id) {
    return { closed: 0, error: "הכיתה לא נמצאה בשנה של השיעור" };
  }

  const { data: audienceRows, error: audienceError } = await supabase
    .from("lesson_audience")
    .select("grade_id, class_id, track_id, specialization_id")
    .eq("lesson_id", lessonId);
  if (audienceError) return { closed: 0, error: "לא ניתן לקרוא את קהל השיעור" };

  const gradeIds = [
    ...new Set(
      [lesson.grade_id, ...(audienceRows ?? []).map((row) => row.grade_id)].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  const classIds = [
    ...new Set(
      [lesson.class_id, ...(audienceRows ?? []).map((row) => row.class_id)].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  const trackIds = [
    ...new Set(
      [lesson.track_id, ...(audienceRows ?? []).map((row) => row.track_id)].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  const specIds = [
    ...new Set(
      [lesson.specialization_id, ...(audienceRows ?? []).map((row) => row.specialization_id)].filter(
        (id): id is string => Boolean(id)
      )
    ),
  ];
  if (lesson.for_psychology || lesson.billing_type !== "mandatory") {
    return { closed: 0, error: "אפשר לצמצם כך רק שיעור חובה שנפתח לכל השכבות" };
  }
  if (trackIds.length > 0 || specIds.length > 0) {
    return { closed: 0, error: "לשיעור כבר יש מסלול או התמחות" };
  }
  if (classIds.length > 0 && !(classIds.length === 1 && classIds[0] === classId)) {
    return { closed: 0, error: "לשיעור כבר יש כיתה" };
  }
  if (!gradeIds.includes(classRow.grade_id)) {
    return { closed: 0, error: "הכיתה לא שייכת לשכבות של השיעור" };
  }

  if (!classIds.includes(classId)) {
    const { error: updateError } = await supabase
      .from("lessons")
      .update({ class_id: classId })
      .eq("id", lessonId);
    if (updateError) {
      return { closed: 0, error: hebrewDbError(updateError, "צמצום השיעור לכיתה נכשל. לא נשמר.") };
    }
    const { error: insertError } = await supabase.from("lesson_audience").insert({
      lesson_id: lessonId,
      grade_id: null,
      class_id: classId,
      track_id: null,
      specialization_id: null,
    });
    if (insertError) {
      return { closed: 0, error: hebrewDbError(insertError, "שמירת הכיתה על השיעור נכשלה. לא נשמר.") };
    }
  }

  try {
    const refreshed = await refreshAutomaticAssignmentsForLesson(
      lessonId,
      lesson.academic_year_id,
      supabase
    );
    return { closed: refreshed.closed };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      closed: 0,
      error: /[\u0590-\u05FF]/.test(message)
        ? message
        : "צמצום רשימת הבנות נכשל. הכיתה נשמרה — רענני את הדף.",
    };
  }
}

/** If a whole-grade lesson title names exactly one class, keep only that class. */
export async function narrowWholeGradeLessonsNamedByClass(
  supabase: Supabase,
  academicYearId: string
): Promise<{ narrowed: number; error?: string }> {
  try {
    const [lessons, classes] = await Promise.all([
      loadAllRows<{
        id: string;
        subject: string;
        grade_id: string | null;
        class_id: string | null;
        track_id: string | null;
        specialization_id: string | null;
        billing_type: string;
        for_psychology: boolean | null;
      }>((from, to) =>
        supabase
          .from("lessons")
          .select(
            "id, subject, grade_id, class_id, track_id, specialization_id, billing_type, for_psychology"
          )
          .eq("academic_year_id", academicYearId)
          .order("id")
          .range(from, to)
      ),
      loadAllRows<{ id: string; name: string; grade_id: string }>((from, to) =>
        supabase
          .from("classes")
          .select("id, name, grade_id")
          .eq("academic_year_id", academicYearId)
          .order("id")
          .range(from, to)
      ),
    ]);
    if (lessons.length === 0 || classes.length === 0) return { narrowed: 0 };

    const audienceRows: AudienceRow[] = [];
    for (const chunk of chunkIds(
      lessons.map((lesson) => lesson.id),
      40
    )) {
      audienceRows.push(
        ...(await loadAllRows<AudienceRow>((from, to) =>
          supabase
            .from("lesson_audience")
            .select("lesson_id, grade_id, class_id, track_id, specialization_id")
            .in("lesson_id", chunk)
            .order("lesson_id")
            .range(from, to)
        ))
      );
    }
    const audienceByLesson = audienceMapFromRows(audienceRows);
    let narrowed = 0;
    for (const lesson of lessons) {
      if (lesson.for_psychology || lesson.billing_type !== "mandatory") continue;
      if (lesson.class_id || lesson.track_id || lesson.specialization_id) continue;
      const audience = audienceForLesson(
        {
          id: lesson.id,
          grade_id: lesson.grade_id,
          class_id: lesson.class_id,
          track_id: lesson.track_id,
          specialization_id: lesson.specialization_id,
        },
        audienceByLesson
      );
      if (
        audience.class_ids.length > 0 ||
        audience.track_ids.length > 0 ||
        audience.specialization_ids.length > 0
      ) {
        continue;
      }
      const gradeIds =
        audience.grade_ids.length > 0
          ? audience.grade_ids
          : lesson.grade_id
            ? [lesson.grade_id]
            : [];
      const classId = soleClassNamedInText(lesson.subject ?? "", classes, gradeIds);
      if (!classId) continue;
      const result = await narrowWholeGradeLessonToClass(supabase, lesson.id, classId);
      if (result.error) return { narrowed, error: result.error };
      narrowed += 1;
    }
    return { narrowed };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      narrowed: 0,
      error: /[\u0590-\u05FF]/.test(message)
        ? message
        : "צמצום שיעור לפי שם הכיתה נכשל",
    };
  }
}

type RepairLesson = {
  id: string;
  subject: string;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
  billing_type: string;
  for_psychology: boolean | null;
};

type RepairPlacement = {
  student_id: string;
  class_id: string;
  track_id: string;
  specialization_id: string | null;
  secondary_specialization_id: string | null;
  grade_id: string;
  is_psychology: boolean | null;
  start_date: string;
  end_date: string | null;
};

function rangesOverlap(
  aStart: string,
  aEnd: string | null,
  bStart: string,
  bEnd: string | null
): boolean {
  const aE = aEnd ? aEnd.slice(0, 10) : "9999-12-31";
  const bE = bEnd ? bEnd.slice(0, 10) : "9999-12-31";
  return aStart.slice(0, 10) <= bE && bStart.slice(0, 10) <= aE;
}

/** Students who already have a mark on the lesson. Their link stays so the mark still has a roster row. */
async function markedStudentLessonPairs(
  supabase: Supabase,
  pairs: Array<{ student_id: string; lesson_id: string }>
): Promise<Set<string>> {
  const marked = new Set<string>();
  const lessonIds = [...new Set(pairs.map((row) => row.lesson_id))];
  const studentIds = [...new Set(pairs.map((row) => row.student_id))];
  if (lessonIds.length === 0 || studentIds.length === 0) return marked;
  for (const lessonChunk of chunkIds(lessonIds)) {
    for (const studentChunk of chunkIds(studentIds)) {
      const rows = await loadAllRows<{
        student_id: string;
        lesson_occurrences: { lesson_id: string } | { lesson_id: string }[] | null;
      }>((from, to) =>
        supabase
          .from("attendance")
          .select("student_id, lesson_occurrences!inner(lesson_id)")
          .in("student_id", studentChunk)
          .in("lesson_occurrences.lesson_id", lessonChunk)
          .order("id")
          .range(from, to)
      );
      for (const row of rows) {
        const occ = Array.isArray(row.lesson_occurrences)
          ? row.lesson_occurrences[0]
          : row.lesson_occurrences;
        if (!occ?.lesson_id) continue;
        marked.add(`${row.student_id}|${occ.lesson_id}`);
      }
    }
  }
  return marked;
}

async function loadChunks<T>(
  ids: string[],
  load: (chunk: string[], from: number, to: number) => PromiseLike<{
    data: T[] | null;
    error: { message?: string; code?: string } | null;
  }>
): Promise<T[]> {
  if (ids.length === 0) return [];
  const parts = await Promise.all(
    chunkIds(ids).map((chunk) =>
      loadAllRows<T>((from, to) => load(chunk, from, to))
    )
  );
  return parts.flat();
}

/**
 * One read of the year's lessons, audience, automatic links, and placements.
 * Closes the same mismatches as the year-ג / outside-audience / title-class passes.
 * A girl who was never in the lesson's class, track, or specialization, and has no attendance mark,
 * is removed from that lesson so past meetings do not keep listing her.
 * Does not delete attendance marks or students, and does not add links.
 */
export async function repairOpenLessonRosters(
  supabase: Supabase,
  academicYearId: string
): Promise<{ closed: number; narrowed: number; error?: string }> {
  try {
    const [gradeG, classes, lessons, placements] = await Promise.all([
      yearGGradeIds(supabase, academicYearId),
      loadAllRows<{ id: string; name: string; grade_id: string }>((from, to) =>
        supabase
          .from("classes")
          .select("id, name, grade_id")
          .eq("academic_year_id", academicYearId)
          .order("id")
          .range(from, to)
      ),
      loadAllRows<RepairLesson>((from, to) =>
        supabase
          .from("lessons")
          .select(
            "id, subject, grade_id, class_id, track_id, specialization_id, billing_type, for_psychology"
          )
          .eq("academic_year_id", academicYearId)
          .order("id")
          .range(from, to)
      ),
      loadAllRows<RepairPlacement>((from, to) =>
        supabase
          .from("student_assignments")
          .select(
            "student_id, class_id, track_id, specialization_id, secondary_specialization_id, grade_id, is_psychology, start_date, end_date"
          )
          .eq("academic_year_id", academicYearId)
          .order("student_id")
          .range(from, to)
      ),
    ]);
    if (lessons.length === 0) return { closed: 0, narrowed: 0 };

    const lessonIds = lessons.map((lesson) => lesson.id);
    const [audienceRows, links] = await Promise.all([
      loadChunks<AudienceRow>(lessonIds, (chunk, from, to) =>
        supabase
          .from("lesson_audience")
          .select("lesson_id, grade_id, class_id, track_id, specialization_id")
          .in("lesson_id", chunk)
          .order("lesson_id")
          .range(from, to)
      ),
      loadChunks<{
        id: string;
        student_id: string;
        lesson_id: string;
        start_date: string;
        end_date: string | null;
      }>(lessonIds, (chunk, from, to) =>
        supabase
          .from("student_lesson_assignments")
          .select("id, student_id, lesson_id, start_date, end_date")
          .in("lesson_id", chunk)
          .eq("assignment_type", "automatic")
          .or(`end_date.is.null,end_date.gte.${addDays(todayIso(), -1)}`)
          .order("id")
          .range(from, to)
      ),
    ]);

    const audienceByLesson = audienceMapFromRows(audienceRows);
    const narrows: Array<{ lessonId: string; classId: string }> = [];
    for (const lesson of lessons) {
      if (lesson.for_psychology || lesson.billing_type !== "mandatory") continue;
      if (lesson.class_id || lesson.track_id || lesson.specialization_id) continue;
      const audience = audienceForLesson(
        {
          id: lesson.id,
          grade_id: lesson.grade_id,
          class_id: lesson.class_id,
          track_id: lesson.track_id,
          specialization_id: lesson.specialization_id,
        },
        audienceByLesson
      );
      if (
        audience.class_ids.length > 0 ||
        audience.track_ids.length > 0 ||
        audience.specialization_ids.length > 0
      ) {
        continue;
      }
      const gradeIds =
        audience.grade_ids.length > 0
          ? audience.grade_ids
          : lesson.grade_id
            ? [lesson.grade_id]
            : [];
      const classId = soleClassNamedInText(lesson.subject ?? "", classes, gradeIds);
      if (!classId) continue;
      narrows.push({ lessonId: lesson.id, classId });
    }

    let narrowed = 0;
    let narrowError: string | undefined;
    if (narrows.length > 0) {
      const saved: Array<{ lessonId: string; classId: string }> = [];
      for (const chunk of chunkIds(narrows.map((row) => row.lessonId))) {
        const group = narrows.filter((row) => chunk.includes(row.lessonId));
        const results = await Promise.all(
          group.map(async (row) => {
            const { data, error } = await supabase
              .from("lessons")
              .update({ class_id: row.classId })
              .eq("id", row.lessonId)
              .select("id");
            if (error || (data?.length ?? 0) !== 1) return null;
            return row;
          })
        );
        for (const row of results) {
          if (row) saved.push(row);
          else narrowError = "צמצום שיעור לכיתה שבשמו נכשל. לא כל השיעורים נשמרו.";
        }
      }
      if (saved.length > 0) {
        const { data, error } = await supabase
          .from("lesson_audience")
          .insert(
            saved.map((row) => ({
              lesson_id: row.lessonId,
              grade_id: null,
              class_id: row.classId,
              track_id: null,
              specialization_id: null,
            }))
          )
          .select("lesson_id");
        if (error || (data?.length ?? 0) !== saved.length) {
          narrowError = "שמירת הכיתה על השיעור נכשלה. לא כל השיעורים נשמרו.";
        }
        const written = new Set((data ?? []).map((row) => row.lesson_id));
        for (const row of saved) {
          if (!written.has(row.lessonId)) continue;
          const lesson = lessons.find((item) => item.id === row.lessonId);
          if (lesson) lesson.class_id = row.classId;
          const audience = audienceByLesson.get(row.lessonId) ?? {
            grade_ids: [],
            class_ids: [],
            track_ids: [],
            specialization_ids: [],
          };
          audience.class_ids.push(row.classId);
          audienceByLesson.set(row.lessonId, audience);
          narrowed += 1;
          try {
            await refreshAutomaticAssignmentsForLesson(
              row.lessonId,
              academicYearId,
              supabase
            );
          } catch (error) {
            const message = error instanceof Error ? error.message : "";
            narrowError = /[\u0590-\u05FF]/.test(message)
              ? message
              : "עדכון שיוכי הכיתה נכשל. הכיתה נשמרה.";
          }
        }
      }
    }

    const classById = new Map(classes.map((row) => [row.id, row]));
    const missingClassRows: Array<{ lessonId: string; classId: string }> = [];
    for (const lesson of lessons) {
      if (!lesson.class_id || lesson.for_psychology) continue;
      const mapped = audienceByLesson.get(lesson.id);
      if (mapped && mapped.class_ids.length > 0) continue;
      const classRow = classById.get(lesson.class_id);
      if (!classRow) continue;
      const gradeIds =
        mapped && mapped.grade_ids.length > 0
          ? mapped.grade_ids
          : lesson.grade_id
            ? [lesson.grade_id]
            : [];
      if (gradeIds.length > 0 && !gradeIds.includes(classRow.grade_id)) continue;
      missingClassRows.push({ lessonId: lesson.id, classId: lesson.class_id });
    }
    if (missingClassRows.length > 0) {
      for (const chunk of chunkIds(missingClassRows.map((row) => row.lessonId))) {
        const group = missingClassRows.filter((row) => chunk.includes(row.lessonId));
        const { data, error } = await supabase
          .from("lesson_audience")
          .insert(
            group.map((row) => ({
              lesson_id: row.lessonId,
              grade_id: null,
              class_id: row.classId,
              track_id: null,
              specialization_id: null,
            }))
          )
          .select("lesson_id");
        if (error || (data?.length ?? 0) !== group.length) {
          narrowError = "שמירת הכיתה על השיעור נכשלה. לא כל השיעורים נשמרו.";
          continue;
        }
        const written = new Set((data ?? []).map((row) => row.lesson_id));
        for (const row of group) {
          if (!written.has(row.lessonId)) continue;
          const audience = audienceByLesson.get(row.lessonId) ?? {
            grade_ids: [],
            class_ids: [],
            track_ids: [],
            specialization_ids: [],
          };
          audience.class_ids.push(row.classId);
          audienceByLesson.set(row.lessonId, audience);
        }
      }
    }

    const openByStudent = new Map<string, RepairPlacement>();
    const historyByStudent = new Map<string, RepairPlacement[]>();
    for (const row of placements) {
      const list = historyByStudent.get(row.student_id) ?? [];
      list.push(row);
      historyByStudent.set(row.student_id, list);
      if (!row.end_date) openByStudent.set(row.student_id, row);
    }
    const lessonById = new Map(
      lessons.map((lesson) => {
        const audience = audienceForLesson(
          {
            id: lesson.id,
            grade_id: lesson.grade_id,
            class_id: lesson.class_id,
            track_id: lesson.track_id,
            specialization_id: lesson.specialization_id,
          },
          audienceByLesson
        );
        return [
          lesson.id,
          {
            ...lesson,
            grade_id: lesson.grade_id ?? "",
            for_psychology: Boolean(lesson.for_psychology),
            audience,
          } as LessonScope,
        ];
      })
    );

    const toEnd: Array<{ id: string; start_date: string }> = [];
    const neverBelonged: Array<{
      id: string;
      student_id: string;
      lesson_id: string;
      start_date: string;
      end_date: string | null;
    }> = [];
    for (const link of links) {
      const lesson = lessonById.get(link.lesson_id);
      if (!lesson) continue;
      const current = openByStudent.get(link.student_id);
      if (current && studentMatchesLesson(placementFromRow(current, gradeG), lesson)) continue;
      const history = historyByStudent.get(link.student_id) ?? [];
      const belonged = history.some(
        (row) =>
          rangesOverlap(row.start_date, row.end_date, link.start_date, link.end_date) &&
          studentMatchesLesson(placementFromRow(row, gradeG), lesson)
      );
      if (belonged) {
        if (!link.end_date) toEnd.push({ id: link.id, start_date: link.start_date });
        continue;
      }
      neverBelonged.push(link);
    }

    const marked = await markedStudentLessonPairs(supabase, neverBelonged);
    const deleteIds: string[] = [];
    for (const link of neverBelonged) {
      if (marked.has(`${link.student_id}|${link.lesson_id}`)) {
        if (!link.end_date) toEnd.push({ id: link.id, start_date: link.start_date });
        continue;
      }
      deleteIds.push(link.id);
    }
    let deleted = 0;
    for (const chunk of chunkIds(deleteIds)) {
      const { data, error } = await supabase
        .from("student_lesson_assignments")
        .delete()
        .in("id", chunk)
        .select("id");
      if (error) {
        return {
          closed: deleted,
          narrowed,
          error: hebrewDbError(error, "הסרת שיוך אוטומטי של מי שלא בכיתה נכשלה"),
        };
      }
      if ((data?.length ?? 0) !== chunk.length) {
        return {
          closed: deleted + (data?.length ?? 0),
          narrowed,
          error: "לא כל הבנות שאינן בכיתה הוסרו מהשיעור. רענני ונסי שוב.",
        };
      }
      deleted += chunk.length;
    }
    const closed = await closeAutomaticLinksByIds(supabase, toEnd);
    closed.closed += deleted;
    if (closed.error || narrowError) {
      return { closed: closed.closed, narrowed, error: closed.error ?? narrowError };
    }
    if (narrowed !== narrows.length && narrows.length > 0) {
      return {
        closed: closed.closed,
        narrowed,
        error: "צמצום שיעור לכיתה שבשמו נכשל. לא כל השיעורים נשמרו.",
      };
    }
    return { closed: closed.closed, narrowed };
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return {
      closed: 0,
      narrowed: 0,
      error: /[\u0590-\u05FF]/.test(message)
        ? message
        : "בדיקת שיוכי השיעורים נכשלה",
    };
  }
}

export type AudienceRow = {
  lesson_id: string;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
};

export function audienceMapFromRows(rows: AudienceRow[]): Map<string, LessonAudienceIds> {
  const map = new Map<string, LessonAudienceIds>();
  for (const r of rows) {
    const cur = map.get(r.lesson_id) ?? {
      grade_ids: [],
      class_ids: [],
      track_ids: [],
      specialization_ids: [],
    };
    if (r.grade_id) cur.grade_ids.push(r.grade_id);
    if (r.class_id) cur.class_ids.push(r.class_id);
    if (r.track_id) cur.track_ids.push(r.track_id);
    if (r.specialization_id) cur.specialization_ids.push(r.specialization_id);
    map.set(r.lesson_id, cur);
  }
  return map;
}

export function audienceForLesson(
  lesson: {
    id: string;
    grade_id?: string | null;
    class_id: string | null;
    track_id: string | null;
    specialization_id: string | null;
  },
  map: Map<string, LessonAudienceIds>
): LessonAudienceIds {
  const fromMap = map.get(lesson.id);
  const grade_ids =
    fromMap && fromMap.grade_ids.length > 0
      ? fromMap.grade_ids
      : lesson.grade_id
        ? [lesson.grade_id]
        : [];
  // Prefer multi-target rows from lesson_audience; fall back to legacy columns on lessons
  // when a dimension was never written to the audience table (common once grade rows exist).
  const class_ids =
    fromMap && fromMap.class_ids.length > 0
      ? fromMap.class_ids
      : lesson.class_id
        ? [lesson.class_id]
        : [];
  const track_ids =
    fromMap && fromMap.track_ids.length > 0
      ? fromMap.track_ids
      : lesson.track_id
        ? [lesson.track_id]
        : [];
  const specialization_ids =
    fromMap && fromMap.specialization_ids.length > 0
      ? fromMap.specialization_ids
      : lesson.specialization_id
        ? [lesson.specialization_id]
        : [];
  return { grade_ids, class_ids, track_ids, specialization_ids };
}

/** A chosen class, track, or specialization must be on the lesson. A whole-grade lesson does not match a class filter. */
export function lessonMatchesAudienceFilter(
  audience: LessonAudienceIds,
  filter: { classId?: string; trackId?: string; specializationId?: string }
): boolean {
  if (filter.classId && !audience.class_ids.includes(filter.classId)) {
    return false;
  }
  if (filter.trackId && !audience.track_ids.includes(filter.trackId)) {
    return false;
  }
  if (
    filter.specializationId &&
    !audience.specialization_ids.includes(filter.specializationId)
  ) {
    return false;
  }
  return true;
}

function withAudience(
  lesson: Omit<LessonScope, "audience"> & { id: string },
  rows: AudienceRow[]
): LessonScope {
  const mine = rows.filter((r) => r.lesson_id === lesson.id);
  const fromRows: LessonAudienceIds = {
    grade_ids: mine.map((r) => r.grade_id).filter((id): id is string => Boolean(id)),
    class_ids: mine.map((r) => r.class_id).filter((id): id is string => Boolean(id)),
    track_ids: mine.map((r) => r.track_id).filter((id): id is string => Boolean(id)),
    specialization_ids: mine
      .map((r) => r.specialization_id)
      .filter((id): id is string => Boolean(id)),
  };
  return {
    ...lesson,
    audience: audienceForLesson(lesson, new Map([[lesson.id, fromRows]])),
  };
}

function isMissingExclusionTable(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ""} ${error.code ?? ""}`;
  return /student_lesson_exclusions|schema cache|PGRST205|42P01/i.test(msg);
}

async function excludedStudentIdsForLesson(
  supabase: Supabase,
  lessonId: string
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("student_lesson_exclusions")
    .select("student_id")
    .eq("lesson_id", lessonId);
  if (error) {
    if (isMissingExclusionTable(error)) return new Set();
    throw error;
  }
  return new Set((data ?? []).map((row) => row.student_id));
}

async function excludedLessonIdsForStudent(
  supabase: Supabase,
  studentId: string
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("student_lesson_exclusions")
    .select("lesson_id")
    .eq("student_id", studentId);
  if (error) {
    if (isMissingExclusionTable(error)) return new Set();
    throw error;
  }
  return new Set((data ?? []).map((row) => row.lesson_id));
}

/** Close these automatic link rows in batches. Future-only rows are removed; past rows end yesterday. */
export async function closeAutomaticLinksByIds(
  supabase: Supabase,
  rows: Array<{ id: string; start_date: string }>
): Promise<{ closed: number; error?: string }> {
  if (rows.length === 0) return { closed: 0 };
  const today = todayIso();
  const yesterday = addDays(today, -1);
  const deleteIds: string[] = [];
  const closeByEnd = new Map<string, string[]>();
  for (const row of rows) {
    const start = String(row.start_date).slice(0, 10);
    if (start >= today) {
      deleteIds.push(row.id);
      continue;
    }
    const endDate = start > yesterday ? start : yesterday;
    const list = closeByEnd.get(endDate) ?? [];
    list.push(row.id);
    closeByEnd.set(endDate, list);
  }
  let closed = 0;
  for (const chunk of chunkIds(deleteIds)) {
    const { data, error } = await supabase
      .from("student_lesson_assignments")
      .delete()
      .in("id", chunk)
      .select("id");
    if (error) return { closed, error: hebrewDbError(error, "סגירת שיוך אוטומטי נכשלה") };
    closed += data?.length ?? 0;
  }
  for (const [endDate, ids] of closeByEnd) {
    for (const chunk of chunkIds(ids)) {
      const { data, error } = await supabase
        .from("student_lesson_assignments")
        .update({ end_date: endDate })
        .in("id", chunk)
        .select("id");
      if (error) return { closed, error: hebrewDbError(error, "סגירת שיוך אוטומטי נכשלה") };
      closed += data?.length ?? 0;
    }
  }
  return { closed };
}

/** Close open automatic links (named-only lessons / leftover whole-grade sync). */
export async function closeOpenAutomaticAssignmentsForLesson(
  lessonId: string,
  db?: Supabase
): Promise<{ closed: number }> {
  const supabase = await dbOf(db);
  const openAutomatic = await fetchAllPages<{
    id: string;
    start_date: string;
  }>((from, to) =>
    supabase
      .from("student_lesson_assignments")
      .select("id, start_date")
      .eq("lesson_id", lessonId)
      .eq("assignment_type", "automatic")
      .is("end_date", null)
      .range(from, to)
  );
  if (openAutomatic.length === 0) return { closed: 0 };
  const result = await closeAutomaticLinksByIds(supabase, openAutomatic);
  if (result.error) throw new Error(result.error);
  return { closed: result.closed };
}

export async function autoAssignStudentsToLesson(
  lessonId: string,
  academicYearId: string,
  startDate?: string,
  db?: Supabase
) {
  const supabase = await dbOf(db);
  const excludedStudents = await excludedStudentIdsForLesson(supabase, lessonId);

  const [{ data: lesson }, placements, existingLinks, { data: audience }] = await Promise.all([
    supabase
      .from("lessons")
      .select(
        "id, class_id, track_id, specialization_id, billing_type, grade_id, for_psychology, activity_ranges(start_date)"
      )
      .eq("id", lessonId)
      .single(),
    fetchAllPages<{
      student_id: string;
      class_id: string;
      track_id: string;
      specialization_id: string;
      secondary_specialization_id: string | null;
      grade_id: string;
      is_psychology: boolean | null;
    }>((from, to) =>
      supabase
        .from("student_assignments")
        .select(
          "student_id, class_id, track_id, specialization_id, secondary_specialization_id, grade_id, is_psychology"
        )
        .eq("academic_year_id", academicYearId)
        .is("end_date", null)
        .range(from, to)
    ),
    fetchAllPages<{
      id: string;
      student_id: string;
      start_date: string;
      assignment_type: string;
    }>((from, to) =>
      supabase
        .from("student_lesson_assignments")
        .select("id, student_id, start_date, assignment_type")
        .eq("lesson_id", lessonId)
        .is("end_date", null)
        .range(from, to)
    ),
    supabase
      .from("lesson_audience")
      .select("lesson_id, grade_id, class_id, track_id, specialization_id")
      .eq("lesson_id", lessonId),
  ]);

  if (!lesson) return { assigned: 0, backfilled: 0 };

  const scoped = withAudience(
    { ...lesson, for_psychology: Boolean(lesson.for_psychology) },
    audience ?? []
  );
  // Named-only: never auto-assign; drop leftover automatic links from an earlier whole-grade sync.
  if (isNamedOnlyLesson(scoped, audience ?? [])) {
    const closed = await closeOpenAutomaticAssignmentsForLesson(lessonId, supabase);
    return { assigned: 0, backfilled: 0, closed: closed.closed };
  }

  const rawRange = lesson.activity_ranges as unknown;
  const range = (Array.isArray(rawRange) ? rawRange[0] : rawRange) as {
    start_date: string;
  } | null;
  const effectiveFrom =
    toIsoDay(startDate || range?.start_date) || todayIso();

  const gradeG = await yearGGradeIds(supabase, academicYearId);
  const already = new Set(existingLinks.map((r) => r.student_id));
  const rows = placements
    .filter((p) => studentMatchesLesson(placementFromRow(p, gradeG), scoped))
    .filter((p) => !already.has(p.student_id))
    .filter((p) => !excludedStudents.has(p.student_id))
    .map((p) => ({
      student_id: p.student_id,
      lesson_id: lessonId,
      assignment_type: "automatic" as const,
      start_date: effectiveFrom,
      end_date: null,
    }));

  if (rows.length > 0) {
    const { error } = await supabase.from("student_lesson_assignments").insert(rows);
    if (error) throw new Error(error.message);
  }

  const toBackfill = existingLinks.filter(
    (r) => r.assignment_type === "automatic" && toIsoDay(r.start_date) > effectiveFrom
  );
  if (toBackfill.length > 0) {
    const { error } = await supabase
      .from("student_lesson_assignments")
      .update({ start_date: effectiveFrom })
      .in(
        "id",
        toBackfill.map((r) => r.id)
      );
    if (error) throw new Error(error.message);
  }

  return { assigned: rows.length, backfilled: toBackfill.length };
}

/** Close automatic links that no longer match the lesson audience, then add missing ones. */
export async function refreshAutomaticAssignmentsForLesson(
  lessonId: string,
  academicYearId: string,
  db?: Supabase
) {
  const supabase = await dbOf(db);
  const result = await autoAssignStudentsToLesson(lessonId, academicYearId, undefined, supabase);
  if ("closed" in result && typeof result.closed === "number" && result.closed > 0) {
    // Named-only path already closed leftover automatic links.
    return { assigned: result.assigned, backfilled: result.backfilled, closed: result.closed };
  }

  const [{ data: lesson }, placements, existingLinks, { data: audience }] = await Promise.all([
    supabase
      .from("lessons")
      .select("id, class_id, track_id, specialization_id, billing_type, grade_id, for_psychology")
      .eq("id", lessonId)
      .maybeSingle(),
    fetchAllPages<{
      student_id: string;
      class_id: string;
      track_id: string;
      specialization_id: string;
      secondary_specialization_id: string | null;
      grade_id: string;
      is_psychology: boolean | null;
    }>((from, to) =>
      supabase
        .from("student_assignments")
        .select(
          "student_id, class_id, track_id, specialization_id, secondary_specialization_id, grade_id, is_psychology"
        )
        .eq("academic_year_id", academicYearId)
        .is("end_date", null)
        .range(from, to)
    ),
    fetchAllPages<{
      id: string;
      student_id: string;
      start_date: string;
      assignment_type: string;
    }>((from, to) =>
      supabase
        .from("student_lesson_assignments")
        .select("id, student_id, start_date, assignment_type")
        .eq("lesson_id", lessonId)
        .eq("assignment_type", "automatic")
        .is("end_date", null)
        .range(from, to)
    ),
    supabase
      .from("lesson_audience")
      .select("lesson_id, grade_id, class_id, track_id, specialization_id")
      .eq("lesson_id", lessonId),
  ]);

  if (!lesson) return { ...result, closed: 0 };

  const scoped = withAudience(
    { ...lesson, for_psychology: Boolean(lesson.for_psychology) },
    audience ?? []
  );
  const gradeG = await yearGGradeIds(supabase, academicYearId);
  const matching = new Set(
    placements
      .filter((p) => studentMatchesLesson(placementFromRow(p, gradeG), scoped))
      .map((p) => p.student_id)
  );

  const toClose = existingLinks.filter((row) => !matching.has(row.student_id));
  if (toClose.length === 0) return { ...result, closed: 0 };

  // End yesterday so today is already off the roster; delete rows that never covered a past day.
  const today = todayIso();
  const yesterday = addDays(today, -1);
  for (const row of toClose) {
    const start = row.start_date.slice(0, 10);
    if (start >= today) {
      const { error } = await supabase
        .from("student_lesson_assignments")
        .delete()
        .eq("id", row.id);
      if (error) throw new Error(error.message);
      continue;
    }
    const endDate = start > yesterday ? start : yesterday;
    const { error } = await supabase
      .from("student_lesson_assignments")
      .update({ end_date: endDate })
      .eq("id", row.id);
    if (error) throw new Error(error.message);
  }

  return { ...result, closed: toClose.length };
}

async function loadAllRows<T>(
  load: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message?: string; code?: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await load(from, from + 999);
    if (error) throw new Error(hebrewDbError(error, "עדכון שיעורי התלמידה נכשל"));
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < 1000) break;
  }
  return rows;
}

export async function refreshAutomaticLessonAssignmentsForStudent(
  studentId: string,
  academicYearId: string,
  placement: Placement,
  effectiveFrom: string,
  db?: Supabase,
  options?: { clearExclusionsForMatches?: boolean }
) {
  const supabase = await dbOf(db);
  const closeDate = addDays(effectiveFrom, -1);
  let excludedLessons = await excludedLessonIdsForStudent(supabase, studentId);

  const [openLinks, lessons, audience] = await Promise.all([
    loadAllRows<{
      id: string;
      lesson_id: string;
      start_date: string;
      assignment_type: string;
    }>((from, to) =>
      supabase
        .from("student_lesson_assignments")
        .select("id, lesson_id, start_date, assignment_type, lessons!inner(academic_year_id)")
        .eq("student_id", studentId)
        .is("end_date", null)
        .eq("lessons.academic_year_id", academicYearId)
        .range(from, to)
    ),
    loadAllRows<{
      id: string;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
      billing_type: string;
      grade_id: string;
      for_psychology: boolean | null;
    }>((from, to) =>
      supabase
        .from("lessons")
        .select("id, class_id, track_id, specialization_id, billing_type, grade_id, for_psychology")
        .eq("academic_year_id", academicYearId)
        .range(from, to)
    ),
    loadAllRows<AudienceRow>((from, to) =>
      supabase
        .from("lesson_audience")
        .select("lesson_id, grade_id, class_id, track_id, specialization_id")
        .range(from, to)
    ),
  ]);

  const { data: gradeRow, error: gradeError } = await supabase
    .from("grades")
    .select("name")
    .eq("id", placement.grade_id)
    .maybeSingle();
  if (gradeError) throw new Error(hebrewDbError(gradeError, "לא ניתן לקרוא את השכבה"));
  const placementForMatch: Placement = {
    ...placement,
    omitTrackAndSpecialization: isYearGGradeName(gradeRow?.name),
  };

  const matchIds = lessons
    .map((lesson) =>
      withAudience({ ...lesson, for_psychology: Boolean(lesson.for_psychology) }, audience)
    )
    .filter((lesson) => studentMatchesLesson(placementForMatch, lesson))
    .map((lesson) => lesson.id);

  // On transfer: drop exclusions for lessons that now match so specialization
  // lessons open automatically (manual «הסר שיוך» still blocks until transfer).
  if (options?.clearExclusionsForMatches && excludedLessons.size > 0 && matchIds.length > 0) {
    const toClear = matchIds.filter((id) => excludedLessons.has(id));
    if (toClear.length > 0) {
      const { error: clearError } = await supabase
        .from("student_lesson_exclusions")
        .delete()
        .eq("student_id", studentId)
        .in("lesson_id", toClear);
      if (clearError && !isMissingExclusionTable(clearError)) {
        throw new Error(hebrewDbError(clearError, "הסרת החרגות לשיעורים החדשים נכשלה"));
      }
      excludedLessons = new Set(
        [...excludedLessons].filter((id) => !toClear.includes(id))
      );
    }
  }

  const matching = new Set(
    matchIds.filter((id) => !excludedLessons.has(id))
  );

  const toClose = openLinks.filter(
    (row) => row.assignment_type === "automatic" && !matching.has(row.lesson_id)
  );
  for (const row of toClose) {
    const start = String(row.start_date).slice(0, 10);
    const endDate = start > closeDate ? start : closeDate;
    const { error } = await supabase
      .from("student_lesson_assignments")
      .update({ end_date: endDate })
      .eq("id", row.id)
      .is("end_date", null);
    if (error) throw new Error(hebrewDbError(error, "סגירת שיוך השיעור הקודם נכשלה"));
  }

  const closedIds = new Set(toClose.map((row) => row.id));
  const closedLessonIds = [...new Set(toClose.map((row) => row.lesson_id))];
  const stillOpen = new Set(
    openLinks.filter((row) => !closedIds.has(row.id)).map((row) => row.lesson_id)
  );

  for (const row of openLinks) {
    if (closedIds.has(row.id) || row.assignment_type !== "automatic") continue;
    if (!matching.has(row.lesson_id)) continue;
    const start = String(row.start_date).slice(0, 10);
    if (start <= effectiveFrom) continue;
    const { error } = await supabase
      .from("student_lesson_assignments")
      .update({ start_date: effectiveFrom })
      .eq("id", row.id);
    if (error) throw new Error(hebrewDbError(error, "עדכון תאריך השיוך לשיעור נכשל"));
  }

  const needAssign = [...matching].filter((lessonId) => !stillOpen.has(lessonId));
  let assigned = 0;

  if (needAssign.length > 0) {
    // Re-open closed automatic rows that would overlap the new window (common after
    // transfer / retroactive date fix), instead of inserting a second overlapping row.
    const closedForLessons = await loadAllRows<{
      id: string;
      lesson_id: string;
      start_date: string;
      end_date: string | null;
      assignment_type: string;
    }>((from, to) =>
      supabase
        .from("student_lesson_assignments")
        .select("id, lesson_id, start_date, end_date, assignment_type")
        .eq("student_id", studentId)
        .in("lesson_id", needAssign)
        .not("end_date", "is", null)
        .gte("end_date", effectiveFrom)
        .range(from, to)
    );

    const reopenByLesson = new Map<string, (typeof closedForLessons)[number]>();
    for (const row of closedForLessons) {
      if (row.assignment_type !== "automatic") continue;
      const prev = reopenByLesson.get(row.lesson_id);
      if (!prev || String(row.end_date) > String(prev.end_date)) {
        reopenByLesson.set(row.lesson_id, row);
      }
    }

    const reopenedIds = new Set<string>();
    for (const [lessonId, row] of reopenByLesson) {
      const start = String(row.start_date).slice(0, 10);
      const nextStart = start < effectiveFrom ? start : effectiveFrom;
      const { error } = await supabase
        .from("student_lesson_assignments")
        .update({ end_date: null, start_date: nextStart, assignment_type: "automatic" })
        .eq("id", row.id);
      if (error) throw new Error(hebrewDbError(error, "פתיחה מחדש של שיוך השיעור נכשלה"));
      assigned += 1;
      stillOpen.add(lessonId);
      reopenedIds.add(row.id);
    }

    // Shorten other closed rows that would still overlap the new open window.
    for (const row of closedForLessons) {
      if (reopenedIds.has(row.id)) continue;
      if (!needAssign.includes(row.lesson_id)) continue;
      const start = String(row.start_date).slice(0, 10);
      if (start > closeDate) {
        const { error } = await supabase
          .from("student_lesson_assignments")
          .delete()
          .eq("id", row.id);
        if (error) {
          throw new Error(hebrewDbError(error, "ניקוי שיוך שיעור חופף נכשל"));
        }
        continue;
      }
      const { error } = await supabase
        .from("student_lesson_assignments")
        .update({ end_date: closeDate })
        .eq("id", row.id);
      if (error) {
        throw new Error(hebrewDbError(error, "קיצור שיוך שיעור קודם נכשל"));
      }
    }

    const rows = needAssign
      .filter((lessonId) => !stillOpen.has(lessonId))
      .map((lessonId) => ({
        student_id: studentId,
        lesson_id: lessonId,
        assignment_type: "automatic" as const,
        start_date: effectiveFrom,
        end_date: null,
      }));

    if (rows.length > 0) {
      const { error } = await supabase.from("student_lesson_assignments").insert(rows);
      if (error) throw new Error(hebrewDbError(error, "שיוך השיעורים החדשים נכשל"));
      assigned += rows.length;
    }
  }

  return {
    assigned,
    closed: toClose.length,
    closedLessonIds,
  };
}
