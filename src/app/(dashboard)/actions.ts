"use server";

import { revalidatePath as nextRevalidatePath } from "next/cache";
import { normalizeAbsenceReason } from "@/lib/attendance/reasons";
import {
  bustAttendanceShellCache,
  bustPendingAttendanceCache,
} from "@/lib/attendance/shell-cache";

function revalidatePath(path: string, type?: "layout" | "page") {
  if (path === "/attendance") {
    bustPendingAttendanceCache();
  }
  if (
    path === "/lessons" ||
    path === "/students" ||
    path === "/teachers" ||
    path === "/settings" ||
    path.startsWith("/students/") ||
    path.startsWith("/teachers/")
  ) {
    bustAttendanceShellCache();
  }
  if (type) nextRevalidatePath(path, type);
  else nextRevalidatePath(path);
}
import { createActionClient, createClient } from "@/lib/supabase/server";
import { setActiveAcademicYear, getActiveAcademicYear } from "@/lib/utils";
import { syncTeacherSourceRecords } from "@/lib/sync/teachers";
import { generateLessonOccurrences, applyHolidaysToAllOccurrences, syncLessonOccurrences, addOccurrenceMeetingsForDate } from "@/lib/lessons/occurrences";
import {
  moveLessonMeetingsToDate,
  moveMarkedMeetingsForDayChange,
  plannedDayMoves,
  preflightMarkedDayMoves,
} from "@/lib/lessons/move-occurrence-date";
import { toggleHolidayDate, isMissingHolidayKind, holidayDateSet } from "@/lib/lessons/holidays";
import {
  audienceForLesson,
  audienceMapFromRows,
  autoAssignStudentsToLesson,
  closeOpenAutomaticAssignmentsForLesson,
  coverOpenLessonLinksFromEarliestOccurrence,
  lessonMismatchMessage,
  refreshAutomaticLessonAssignmentsForStudent,
  planYearStartLessonLinkCleanup,
  applyYearStartLessonLinkCleanup,
  narrowWholeGradeLessonToClass,
  refreshAutomaticAssignmentsForLesson,
} from "@/lib/lessons/autoAssign";
import { deleteStudentAttendanceOnLessons } from "@/lib/attendance/scrub-student";
import {
  ensureFixedGrades,
  promoteStudentsToYear,
  copyYearStructure,
  repairMissingPromotions,
} from "@/lib/years/promote";
import { filterFixedGrades, FIXED_GRADE_NAMES } from "@/lib/years/grades";
import {
  buildStudentImportTemplate,
  MAX_STUDENT_IMPORT_BYTES,
  parseStudentImportWorkbook,
  type StudentImportCatalogs,
  type StudentImportParseResult,
} from "@/lib/students/excelImport";
import { applyStudentImportRows } from "@/lib/students/importApply";
import type { AttendanceStatus, HolidayKind } from "@/types/database";
import { addDays, todayIso, formatHebrewDate, schoolYearIsoBounds } from "@/lib/dates/hebrew";
import { embedOne } from "@/lib/supabase/embed";
import { resolveOrCreateSubject } from "@/lib/lessons/subjects";
import { formatLessonHours, occupiedLessonNumbers } from "@/lib/lessons/hours";
import { calcUnitForLesson } from "@/lib/attendance/pools";
import { uniqueCoveredStudentIds } from "@/lib/attendance/roster";
import { fetchMarkedOccurrencesForLessons } from "@/lib/attendance/load-occurrences";
import {
  FLEXIBLE_RANGE_FORM_VALUE,
  isFlexibleActivityRange,
} from "@/lib/lessons/flexible-range";
import {
  parseWeeklySlotsFromFormData,
  primarySlot,
  slotsFromLessonAndRows,
  type WeeklySlot,
} from "@/lib/lessons/weekly-slots";
import { chunkIds, fetchAllPages } from "@/lib/supabase/paged";
import {
  isError,
  parseLessonBilling,
  audienceKindFromForm,
  parseLessonGradeIds,
  optionalUuid,
  requireId,
  requireIsoDate,
  requireText,
  requireUuid,
  validateEmail,
  validateIsraeliId,
  validatePhone,
} from "@/lib/validation";
import { hebrewDbError } from "@/lib/db/hebrew-error";
import {
  MAKEUP_CATALOG_PATCH,
  isMissingMakeupCatalog,
  parseMakeupPrice,
} from "@/lib/makeup/catalog";
import { loadMakeupYearData } from "@/lib/makeup/load-year";

function thrownHebrew(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : "";
  return /[\u0590-\u05FF]/.test(message) ? message : fallback;
}

function addDaysLocal(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d + days, 12, 0, 0);
  const yy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export async function setActiveYearAction(yearId: string) {
  await setActiveAcademicYear(yearId);
  revalidatePath("/", "layout");
}

// --- Academic Years ---
export async function createAcademicYearAction(formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const name = formData.get("name") as string;
  const isActive = formData.get("is_active") === "on";
  const shouldPromote = formData.get("promote_students") === "on";

  const { data: previousActive } = await supabase
    .from("academic_years")
    .select("id")
    .eq("is_active", true)
    .maybeSingle();

  if (isActive) {
    await supabase.from("academic_years").update({ is_active: false }).eq("is_active", true);
  }

  const { data: created, error } = await supabase
    .from("academic_years")
    .insert({ name, is_active: isActive })
    .select("id")
    .single();
  if (error || !created) return { error: error?.message ?? "יצירת שנה נכשלה" };

  await ensureFixedGrades(created.id);

  if (previousActive?.id) {
    await copyYearStructure(previousActive.id, created.id, supabase);
  }

  let promoteResult = null;
  if (shouldPromote && previousActive?.id) {
    promoteResult = await promoteStudentsToYear(previousActive.id, created.id, supabase);
  }

  revalidatePath("/settings");
  revalidatePath("/students");
  return { success: true, promoteResult };
}

export async function deleteAcademicYearAction(id: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { count } = await supabase
    .from("student_assignments")
    .select("*", { count: "exact", head: true })
    .eq("academic_year_id", id);
  if (count && count > 0) return { error: "לא ניתן למחוק שנה עם שיבוצי תלמידות" };

  const { error } = await supabase.from("academic_years").delete().eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { success: true };
}

/** Restore missing placements in the active year from the previous year's data. */
export async function repairMissingPromotionsAction() {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: active } = await supabase
    .from("academic_years")
    .select("id, name")
    .eq("is_active", true)
    .maybeSingle();
  if (!active) return { error: "אין שנה פעילה" };

  const result = await repairMissingPromotions(active.id, undefined, supabase);
  if (result.error) return { error: result.error };

  revalidatePath("/students");
  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return { success: true, result };
}

/** Restore meetings broken by reassign / soft-sync / holiday scrub. Does not delete marks. */
export async function repairBrokenOccurrencesAction() {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: active } = await supabase
    .from("academic_years")
    .select("id")
    .eq("is_active", true)
    .maybeSingle();
  if (!active) return { error: "אין שנה פעילה" };

  try {
    const { repairBrokenOccurrences } = await import(
      "@/lib/lessons/repair-broken-occurrences"
    );
    const result = await repairBrokenOccurrences(active.id, supabase);
    bustAttendanceShellCache();
    revalidatePath("/attendance");
    revalidatePath("/lessons");
    revalidatePath("/timetable");
    revalidatePath("/reports");
    revalidatePath("/settings");
    revalidatePath("/");
    return { success: true as const, result };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "תיקון המפגשים השבורים נכשל",
    };
  }
}

// --- Generic year-scoped entity CRUD helpers ---
async function createYearEntity(
  table:
    | "grades"
    | "classes"
    | "tracks"
    | "specializations"
    | "subjects"
    | "activity_ranges",
  data: Record<string, unknown>
) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase.from(table).insert(data);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { success: true };
}

export async function createGradeAction(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  if (!(FIXED_GRADE_NAMES as readonly string[]).includes(name)) {
    return { error: "שכבה חייבת להיות א, ב או ג בלבד" };
  }
  return createYearEntity("grades", {
    academic_year_id: formData.get("academic_year_id"),
    name,
  });
}

export async function createClassAction(formData: FormData) {
  const gradeId = String(formData.get("grade_id") ?? "").trim();
  if (!gradeId) return { error: "יש לבחור שכבה (א / ב / ג)" };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { data: grade } = await supabase
    .from("grades")
    .select("name")
    .eq("id", gradeId)
    .maybeSingle();
  if (!grade || !(FIXED_GRADE_NAMES as readonly string[]).includes(grade.name)) {
    return { error: "שכבה חייבת להיות א, ב או ג בלבד" };
  }

  return createYearEntity("classes", {
    academic_year_id: formData.get("academic_year_id"),
    grade_id: gradeId,
    name: formData.get("name"),
  });
}

export async function createTrackAction(formData: FormData) {
  return createYearEntity("tracks", {
    academic_year_id: formData.get("academic_year_id"),
    name: formData.get("name"),
  });
}

export async function createSpecializationAction(formData: FormData) {
  return createYearEntity("specializations", {
    academic_year_id: formData.get("academic_year_id"),
    name: formData.get("name"),
  });
}

export async function createSubjectAction(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "יש להזין שם מקצוע" };
  const result = await createYearEntity("subjects", {
    academic_year_id: formData.get("academic_year_id"),
    name,
  });
  if (!("error" in result && result.error)) {
    revalidatePath("/lessons");
  }
  return result;
}

export async function createActivityRangeAction(formData: FormData) {
  return createYearEntity("activity_ranges", {
    academic_year_id: formData.get("academic_year_id"),
    name: formData.get("name"),
    start_date: formData.get("start_date"),
    end_date: formData.get("end_date"),
    range_type: formData.get("range_type"),
  });
}

function revalidateLessonCalendarPaths() {
  revalidatePath("/settings");
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/timetable");
}

function parseHolidayKind(raw: unknown): HolidayKind | { error: string } {
  const kind = String(raw ?? "vacation").trim();
  if (kind === "vacation" || kind === "cancelled_studies") return kind;
  return { error: "יש לבחור סוג: חופשה או ביטול לימודים" };
}

function parseHolidayPeriodForm(formData: FormData) {
  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const name = requireText(formData.get("name"), "שם");
  if (isError(name)) return name;
  const kind = parseHolidayKind(formData.get("kind"));
  if (isError(kind)) return kind;
  const startDate = requireIsoDate(formData.get("start_date"), "תאריך התחלה");
  if (isError(startDate)) return startDate;
  const endRaw = String(formData.get("end_date") ?? "").trim().slice(0, 10);
  const endDate = requireIsoDate(endRaw || startDate, "תאריך סיום");
  if (isError(endDate)) return endDate;
  if (endDate < startDate) {
    return { error: "תאריך הסיום חייב להיות באותו יום או אחרי תאריך ההתחלה" };
  }
  return {
    academic_year_id: yearId,
    name,
    kind,
    start_date: startDate,
    end_date: endDate,
  };
}

function holidayWriteError(error: { message?: string; code?: string } | null): string {
  if (isMissingHolidayKind(error)) {
    return "יש להריץ ב-Supabase את הקובץ supabase/patches/009_holiday_kinds_and_student_notes.sql";
  }
  return "שמירת לוח החופשות נכשלה";
}

export async function createHolidayPeriodAction(formData: FormData) {
  const payload = parseHolidayPeriodForm(formData);
  if ("error" in payload) return payload;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { error } = await supabase.from("holiday_periods").insert(payload);
  if (error) return { error: holidayWriteError(error) };

  try {
    await applyHolidaysToAllOccurrences(supabase);
  } catch (e) {
    return { error: (e as Error).message };
  }

  revalidateLessonCalendarPaths();
  return { success: true };
}

export async function updateHolidayPeriodAction(id: string, formData: FormData) {
  const payload = parseHolidayPeriodForm(formData);
  if ("error" in payload) return payload;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { error } = await supabase
    .from("holiday_periods")
    .update({
      name: payload.name,
      kind: payload.kind,
      start_date: payload.start_date,
      end_date: payload.end_date,
    })
    .eq("id", id);
  if (error) return { error: holidayWriteError(error) };

  try {
    await applyHolidaysToAllOccurrences(supabase);
  } catch (e) {
    return { error: (e as Error).message };
  }

  revalidateLessonCalendarPaths();
  return { success: true };
}

export async function deleteHolidayPeriodAction(id: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: existing, error: loadError } = await supabase
    .from("holiday_periods")
    .select("academic_year_id")
    .eq("id", id)
    .maybeSingle();
  if (loadError) return { error: loadError.message };
  if (!existing) return { error: "תקופת החופשה לא נמצאה" };

  const { error } = await supabase.from("holiday_periods").delete().eq("id", id);
  if (error) return { error: error.message };

  try {
    await applyHolidaysToAllOccurrences(supabase);
  } catch (e) {
    return { error: (e as Error).message };
  }

  revalidateLessonCalendarPaths();
  return { success: true };
}

export async function toggleHolidayDayAction(
  yearId: string,
  iso: string,
  kind: HolidayKind,
  name: string
) {
  const date = requireIsoDate(iso, "תאריך");
  if (isError(date)) return date;
  const year = requireId(yearId, "שנה אקדמית");
  if (isError(year)) return year;
  const parsedKind = parseHolidayKind(kind);
  if (isError(parsedKind)) return parsedKind;
  const label =
    String(name ?? "").trim() ||
    (parsedKind === "cancelled_studies" ? "ביטול לימודים" : "חופשה");

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };

  const toggled = await toggleHolidayDate(actionAuth.supabase, year, date, parsedKind, label);
  if (toggled.error) return toggled;

  try {
    await applyHolidaysToAllOccurrences(actionAuth.supabase);
  } catch {
    return { error: "היום נשמר, אך רענון מופעי השיעור נכשל" };
  }

  revalidateLessonCalendarPaths();
  return { success: true };
}

export async function createAttendanceRuleAction(formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase.from("attendance_rules").insert({
    name: formData.get("name") as string,
    max_allowed_absence_percent: parseFloat(formData.get("max_allowed_absence_percent") as string),
  });
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { success: true };
}

async function countRefs(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: string,
  column: string,
  id: string
) {
  const { count } = await supabase
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq(column, id);
  return count ?? 0;
}

async function deleteEntityWithChecks(
  table:
    | "grades"
    | "classes"
    | "tracks"
    | "specializations"
    | "subjects"
    | "activity_ranges"
    | "attendance_rules"
    | "makeup_exam_dates"
    | "makeup_exam_prices",
  id: string,
  checks: Array<{ table: string; column: string }>,
  entityLabel: string
) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  for (const check of checks) {
    const count = await countRefs(supabase, check.table, check.column, id);
    if (count > 0) return { error: `לא ניתן למחוק ${entityLabel} - קיימות הפניות` };
  }

  const { error } = await supabase.from(table).delete().eq("id", id);
  if (error) {
    if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
    return { error: hebrewDbError(error, `לא ניתן למחוק ${entityLabel}. לא נשמר.`) };
  }
  revalidatePath("/settings");
  if (table === "makeup_exam_dates" || table === "makeup_exam_prices") {
    revalidatePath("/makeup");
  }
  return { success: true };
}

export async function deleteGradeAction(id: string) {
  return deleteEntityWithChecks(
    "grades",
    id,
    [
      { table: "student_assignments", column: "grade_id" },
      { table: "classes", column: "grade_id" },
      { table: "lessons", column: "grade_id" },
      { table: "teacher_teaching_assignments", column: "grade_id" },
    ],
    "שכבה"
  );
}

export async function deleteClassAction(id: string) {
  return deleteEntityWithChecks(
    "classes",
    id,
    [
      { table: "student_assignments", column: "class_id" },
      { table: "lessons", column: "class_id" },
      { table: "teacher_teaching_assignments", column: "class_id" },
    ],
    "כיתה"
  );
}

export async function deleteTrackAction(id: string) {
  return deleteEntityWithChecks(
    "tracks",
    id,
    [
      { table: "student_assignments", column: "track_id" },
      { table: "lessons", column: "track_id" },
      { table: "teacher_teaching_assignments", column: "track_id" },
    ],
    "מסלול"
  );
}

export async function deleteSpecializationAction(id: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const result = await tryDeleteUnusedSpecialization(supabase, id);
  if (result.error) return { error: result.error };
  revalidatePath("/settings");
  return {};
}

export async function deleteUnusedSpecializationsAction(yearId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const year = requireId(yearId, "שנה");
  if (isError(year)) return { error: year.error };

  const { data: specs, error } = await supabase
    .from("specializations")
    .select("id")
    .eq("academic_year_id", year);
  if (error) return { error: "טעינת ההתמחויות נכשלה" };

  let deleted = 0;
  let skipped = 0;
  for (const spec of specs ?? []) {
    const result = await tryDeleteUnusedSpecialization(supabase, spec.id);
    if (result.error) skipped += 1;
    else deleted += 1;
  }
  revalidatePath("/settings");
  if (deleted === 0 && skipped > 0) {
    return { error: "אין התמחויות למחיקה בלי תלמידות או שיעורים" };
  }
  return { success: true, deleted, skipped };
}

async function tryDeleteUnusedSpecialization(
  supabase: Awaited<ReturnType<typeof createClient>>,
  id: string
): Promise<{ error?: string }> {
  const studentPrimary = await countRefs(supabase, "student_assignments", "specialization_id", id);
  const studentSecondary = await countRefs(
    supabase,
    "student_assignments",
    "secondary_specialization_id",
    id
  );
  if (studentPrimary + studentSecondary > 0) {
    return { error: "לא ניתן למחוק — יש תלמידות משובצות להתמחות זו" };
  }

  const lessonRefs = await countRefs(supabase, "lessons", "specialization_id", id);
  const audienceRefs = await countRefs(supabase, "lesson_audience", "specialization_id", id);
  if (lessonRefs + audienceRefs > 0) {
    return { error: "לא ניתן למחוק — יש שיעורים בהתמחות זו" };
  }

  const { data: teaching } = await supabase
    .from("teacher_teaching_assignments")
    .select("id")
    .eq("specialization_id", id);
  const teachingIds = (teaching ?? []).map((row) => row.id);
  if (teachingIds.length > 0) {
    const { count: teachingLessons } = await supabase
      .from("lessons")
      .select("id", { count: "exact", head: true })
      .in("teacher_teaching_assignment_id", teachingIds);
    if ((teachingLessons ?? 0) > 0) {
      return { error: "לא ניתן למחוק — יש שיעורים המשויכים לשיבוץ הוראה של התמחות זו" };
    }
    const { error: teachingError } = await supabase
      .from("teacher_teaching_assignments")
      .delete()
      .in("id", teachingIds);
    if (teachingError) return { error: "לא ניתן לשחרר שיבוצי הוראה לא בשימוש" };
  }

  const { error } = await supabase.from("specializations").delete().eq("id", id);
  if (error) return { error: error.message };
  return {};
}

export async function deleteSubjectAction(id: string) {
  return deleteEntityWithChecks(
    "subjects",
    id,
    [
      { table: "lessons", column: "subject_id" },
      { table: "makeup_exams", column: "subject_id" },
    ],
    "מקצוע"
  );
}

export async function deleteActivityRangeAction(id: string) {
  return deleteEntityWithChecks(
    "activity_ranges",
    id,
    [{ table: "lessons", column: "activity_range_id" }],
    "טווח פעילות"
  );
}

export async function deleteAttendanceRuleAction(id: string) {
  return deleteEntityWithChecks(
    "attendance_rules",
    id,
    [{ table: "lessons", column: "attendance_rule_id" }],
    "כלל נוכחות"
  );
}

export async function updateAcademicYearAction(id: string, formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const isActive = formData.get("is_active") === "on";
  if (isActive) {
    await supabase.from("academic_years").update({ is_active: false }).eq("is_active", true);
  }
  const { error } = await supabase
    .from("academic_years")
    .update({ name: formData.get("name") as string, is_active: isActive })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  revalidatePath("/", "layout");
  return { success: true };
}

export async function updateGradeAction(id: string, formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  if (!(FIXED_GRADE_NAMES as readonly string[]).includes(name)) {
    return { error: "שכבה חייבת להיות א, ב או ג בלבד" };
  }
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase.from("grades").update({ name }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { success: true };
}

export async function updateClassAction(id: string, formData: FormData) {
  const gradeId = String(formData.get("grade_id") ?? "").trim();
  if (!gradeId) return { error: "יש לבחור שכבה (א / ב / ג)" };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { data: grade } = await supabase
    .from("grades")
    .select("name")
    .eq("id", gradeId)
    .maybeSingle();
  if (!grade || !(FIXED_GRADE_NAMES as readonly string[]).includes(grade.name)) {
    return { error: "שכבה חייבת להיות א, ב או ג בלבד" };
  }

  const { error } = await supabase
    .from("classes")
    .update({
      name: formData.get("name") as string,
      grade_id: gradeId,
    })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { success: true };
}

export async function updateTrackAction(id: string, formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("tracks")
    .update({ name: formData.get("name") as string })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { success: true };
}

export async function updateSpecializationAction(id: string, formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("specializations")
    .update({ name: formData.get("name") as string })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  return { success: true };
}

export async function updateSubjectAction(id: string, formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "יש להזין שם מקצוע" };
  const { error } = await supabase.from("subjects").update({ name }).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  revalidatePath("/lessons");
  return { success: true };
}

export async function updateActivityRangeAction(id: string, formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("activity_ranges")
    .update({
      name: formData.get("name") as string,
      range_type: formData.get("range_type") as string,
      start_date: formData.get("start_date") as string,
      end_date: formData.get("end_date") as string,
    })
    .eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/settings");
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  return { success: true };
}

export async function updateAttendanceRuleAction(id: string, formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("attendance_rules")
    .update({
      name: formData.get("name") as string,
      max_allowed_absence_percent: parseFloat(
        formData.get("max_allowed_absence_percent") as string
      ),
    })
    .eq("id", id);
  if (error) return { error: hebrewDbError(error, "לא ניתן לעדכן את כלל הנוכחות") };
  revalidatePath("/settings");
  return { success: true };
}

const REPORT_PRINT_NOTE_KINDS = new Set([
  "general",
  "half_a",
  "half_b",
  "student",
  "custom",
]);

function parseReportPrintNoteKind(raw: FormDataEntryValue | null): string {
  const kind = String(raw ?? "general").trim();
  return REPORT_PRINT_NOTE_KINDS.has(kind) ? kind : "general";
}

export async function createReportPrintNoteAction(formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const labelRaw = requireText(formData.get("label"), "שם הערה");
  if (isError(labelRaw)) return labelRaw;
  const bodyRaw = requireText(formData.get("body"), "תוכן ההערה");
  if (isError(bodyRaw)) return bodyRaw;
  const label = labelRaw.slice(0, 80);
  const body = bodyRaw.slice(0, 2000);
  const kind = parseReportPrintNoteKind(formData.get("kind"));
  const sortRaw = parseInt(String(formData.get("sort_order") ?? "0"), 10);
  const sort_order = Number.isFinite(sortRaw) ? sortRaw : 0;

  const { error } = await actionAuth.supabase.from("report_print_notes").insert({
    label,
    body,
    kind,
    sort_order,
    is_active: true,
  });
  if (error) return { error: hebrewDbError(error, "לא ניתן לשמור את ההערה") };
  revalidatePath("/settings");
  revalidatePath("/students");
  revalidatePath("/reports");
  return { success: true };
}

export async function updateReportPrintNoteAction(id: string, formData: FormData) {
  const noteId = requireUuid(id, "הערה");
  if (isError(noteId)) return noteId;
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const labelRaw = requireText(formData.get("label"), "שם הערה");
  if (isError(labelRaw)) return labelRaw;
  const bodyRaw = requireText(formData.get("body"), "תוכן ההערה");
  if (isError(bodyRaw)) return bodyRaw;
  const label = labelRaw.slice(0, 80);
  const body = bodyRaw.slice(0, 2000);
  const kind = parseReportPrintNoteKind(formData.get("kind"));
  const sortRaw = parseInt(String(formData.get("sort_order") ?? "0"), 10);
  const sort_order = Number.isFinite(sortRaw) ? sortRaw : 0;
  const is_active =
    formData.get("is_active") === "on" ||
    formData.get("is_active") === "1" ||
    formData.get("is_active") === "true";

  const { error, count } = await actionAuth.supabase
    .from("report_print_notes")
    .update({ label, body, kind, sort_order, is_active }, { count: "exact" })
    .eq("id", noteId);
  if (error) return { error: hebrewDbError(error, "לא ניתן לעדכן את ההערה") };
  if ((count ?? 0) < 1) return { error: "ההערה לא נמצאה לעדכון" };
  revalidatePath("/settings");
  revalidatePath("/students");
  revalidatePath("/reports");
  return { success: true };
}

export async function deleteReportPrintNoteAction(id: string) {
  const noteId = requireUuid(id, "הערה");
  if (isError(noteId)) return noteId;
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const { error, count } = await actionAuth.supabase
    .from("report_print_notes")
    .delete({ count: "exact" })
    .eq("id", noteId);
  if (error) return { error: hebrewDbError(error, "לא ניתן למחוק את ההערה") };
  if ((count ?? 0) < 1) return { error: "ההערה לא נמצאה למחיקה" };
  revalidatePath("/settings");
  revalidatePath("/students");
  revalidatePath("/reports");
  return { success: true };
}

// --- Students ---
function buildStudentFullName(firstName: string, lastName: string): string {
  return `${firstName} ${lastName}`.replace(/\s+/g, " ").trim();
}

function parseOptionalText(value: FormDataEntryValue | null, max = 200): string | null {
  const t = String(value ?? "").trim();
  if (!t) return null;
  return t.slice(0, max);
}

function parseChetzProgram(formData: FormData): boolean {
  const raw = String(formData.get("chetz_program") ?? "").trim().toLowerCase();
  return (
    formData.get("chetz_program") === "on" ||
    formData.get("chetz_program") === "1" ||
    raw === "כן" ||
    raw === "true" ||
    raw === "yes"
  );
}

export async function createStudentAction(formData: FormData) {
  const firstName = requireText(formData.get("first_name"), "שם פרטי");
  if (isError(firstName)) return firstName;
  const lastName = requireText(formData.get("last_name"), "שם משפחה");
  if (isError(lastName)) return lastName;
  const fullName = buildStudentFullName(firstName, lastName);
  const identity = validateIsraeliId(String(formData.get("identity_number") ?? ""));
  if (isError(identity)) return identity;

  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const gradeId = requireId(formData.get("grade_id"), "שכבה");
  if (isError(gradeId)) return gradeId;
  const classId = requireId(formData.get("class_id"), "כיתה");
  if (isError(classId)) return classId;
  const trackId = requireId(formData.get("track_id"), "מסלול");
  if (isError(trackId)) return trackId;
  const startDate = requireText(formData.get("start_date"), "בתוקף מתאריך");
  if (isError(startDate)) return startDate;
  const cohortRaw = String(formData.get("cohort_number") ?? "").trim();
  const cohortNumber = parseInt(cohortRaw, 10);
  if (!cohortRaw || Number.isNaN(cohortNumber) || cohortNumber < 1) {
    return { error: "יש להזין מספר מחזור תקין (1 ומעלה)" };
  }
  const specId = requireId(formData.get("specialization_id"), "התמחות");
  if (isError(specId)) return specId;
  const secondarySpecId =
    String(formData.get("secondary_specialization_id") ?? "").trim() || null;
  if (secondarySpecId && secondarySpecId === specId) {
    return { error: "התמחות נוספת חייבת להיות שונה מההתמחות הראשית" };
  }
  const isPsychology =
    formData.get("is_psychology") === "on" || formData.get("is_psychology") === "1";

  const birthDateRaw = String(formData.get("birth_date") ?? "").trim();
  if (birthDateRaw) {
    const birthOk = requireIsoDate(birthDateRaw, "ת.ל. לועזי");
    if (isError(birthOk)) return birthOk;
  }

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { data: student, error } = await supabase
    .from("students")
    .insert({
      full_name: fullName,
      first_name: firstName,
      last_name: lastName,
      mi: parseOptionalText(formData.get("mi"), 40),
      identity_number: identity,
      cohort_number: cohortNumber,
      birth_date: birthDateRaw || null,
      birth_date_hebrew: parseOptionalText(formData.get("birth_date_hebrew"), 80),
      address: parseOptionalText(formData.get("address"), 200),
      city: parseOptionalText(formData.get("city"), 80),
      phone: parseOptionalText(formData.get("phone"), 40),
      father_phone: parseOptionalText(formData.get("father_phone"), 40),
      mother_phone: parseOptionalText(formData.get("mother_phone"), 40),
      student_phone: parseOptionalText(formData.get("student_phone"), 40),
      high_school: parseOptionalText(formData.get("high_school"), 120),
      chetz_program: parseChetzProgram(formData),
    })
    .select("id")
    .single();
  if (error || !student) {
    if (error?.code === "23505") return { error: 'מספר תעודת זהות כבר קיים במערכת' };
    return { error: error?.message ?? "יצירת תלמידה נכשלה" };
  }

  const { error: placementError } = await supabase.from("student_assignments").insert({
    student_id: student.id,
    academic_year_id: yearId,
    grade_id: gradeId,
    class_id: classId,
    track_id: trackId,
    specialization_id: specId,
    secondary_specialization_id: secondarySpecId,
    is_psychology: isPsychology,
    start_date: startDate,
    end_date: null,
  });
  if (placementError) {
    await supabase.from("students").update({ is_active: false }).eq("id", student.id);
    return { error: `התלמידה נוצרה אך השיבוץ נכשל: ${placementError.message}` };
  }

  try {
    await refreshAutomaticLessonAssignmentsForStudent(
      student.id,
      yearId,
      {
        grade_id: gradeId,
        class_id: classId,
        track_id: trackId,
        specialization_id: specId,
        secondary_specialization_id: secondarySpecId,
        is_psychology: isPsychology,
      },
      startDate,
      supabase
    );
  } catch (error) {
    return {
      error: thrownHebrew(
        error,
        "התלמידה נוצרה, אבל שיוך השיעורים שלה נכשל. אפשר לשייך מהכרטיס שלה."
      ),
    };
  }

  revalidatePath("/students");
  revalidatePath(`/students/${student.id}`);
  return { success: true };
}

/**
 * Student who left: never DELETE the students row.
 * Only this student_id: close open class placement, drop her lesson links, mark inactive.
 */
export async function leaveStudentAction(studentId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const sid = requireUuid(studentId, "תלמידה");
  if (isError(sid)) return sid;

  const { data: student, error: loadError } = await supabase
    .from("students")
    .select("id")
    .eq("id", sid)
    .maybeSingle();
  if (loadError) return { error: hebrewDbError(loadError, "טעינת התלמידה נכשלה") };
  if (!student?.id || student.id !== sid) return { error: "התלמידה לא נמצאה" };

  const today = todayIso();
  const { data: openPlacements, error: openError } = await supabase
    .from("student_assignments")
    .select("id, start_date")
    .eq("student_id", sid)
    .is("end_date", null);
  if (openError) return { error: hebrewDbError(openError, "סגירת השיבוץ נכשלה") };

  for (const row of openPlacements ?? []) {
    const endDate = row.start_date && row.start_date > today ? row.start_date : today;
    const { error: closeError } = await supabase
      .from("student_assignments")
      .update({ end_date: endDate })
      .eq("id", row.id)
      .eq("student_id", sid)
      .is("end_date", null);
    if (closeError) return { error: hebrewDbError(closeError, "סגירת השיבוץ נכשלה") };
  }

  const { error: unlinkError } = await supabase
    .from("student_lesson_assignments")
    .delete()
    .eq("student_id", sid);
  if (unlinkError) return { error: hebrewDbError(unlinkError, "הסרת השיוך לשיעורים נכשלה") };

  const { error: exclusionError } = await supabase
    .from("student_lesson_exclusions")
    .delete()
    .eq("student_id", sid);
  if (exclusionError && !/student_lesson_exclusions|schema cache|PGRST205|42P01/i.test(exclusionError.message)) {
    return { error: hebrewDbError(exclusionError, "הסרת החרגות השיעור נכשלה") };
  }

  const { data: deactivated, error: deactivateError } = await supabase
    .from("students")
    .update({ is_active: false })
    .eq("id", sid)
    .select("id");
  if (deactivateError) return { error: hebrewDbError(deactivateError, "עדכון התלמידה נכשל") };
  if (!deactivated?.some((row) => row.id === sid)) {
    return { error: "התלמידה לא עודכנה" };
  }

  revalidatePath("/students");
  revalidatePath(`/students/${sid}`);
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/lessons");
  revalidatePath("/timetable");
  return { success: true };
}

export async function updateStudentAction(id: string, formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const firstName = requireText(formData.get("first_name"), "שם פרטי");
  if (isError(firstName)) return firstName;
  const lastName = requireText(formData.get("last_name"), "שם משפחה");
  if (isError(lastName)) return lastName;
  const cohortRaw = String(formData.get("cohort_number") ?? "").trim();
  const cohortNumber = parseInt(cohortRaw, 10);
  const birthDateRaw = String(formData.get("birth_date") ?? "").trim();
  if (birthDateRaw) {
    const birthOk = requireIsoDate(birthDateRaw, "ת.ל. לועזי");
    if (isError(birthOk)) return birthOk;
  }

  const identity = validateIsraeliId(String(formData.get("identity_number") ?? ""));
  if (isError(identity)) return identity;

  const patch: Record<string, unknown> = {
    first_name: firstName,
    last_name: lastName,
    full_name: buildStudentFullName(firstName, lastName),
    identity_number: identity,
    is_active: formData.get("is_active") === "on",
    mi: parseOptionalText(formData.get("mi"), 40),
    birth_date: birthDateRaw || null,
    birth_date_hebrew: parseOptionalText(formData.get("birth_date_hebrew"), 80),
    address: parseOptionalText(formData.get("address"), 200),
    city: parseOptionalText(formData.get("city"), 80),
    phone: parseOptionalText(formData.get("phone"), 40),
    father_phone: parseOptionalText(formData.get("father_phone"), 40),
    mother_phone: parseOptionalText(formData.get("mother_phone"), 40),
    student_phone: parseOptionalText(formData.get("student_phone"), 40),
    high_school: parseOptionalText(formData.get("high_school"), 120),
    chetz_program: parseChetzProgram(formData),
  };
  if (cohortRaw && !Number.isNaN(cohortNumber) && cohortNumber >= 1) {
    patch.cohort_number = cohortNumber;
  }
  const { error } = await supabase.from("students").update(patch).eq("id", id);
  if (error) {
    if (error.code === "23505") return { error: "מספר תעודת זהות כבר קיים במערכת" };
    return { error: hebrewDbError(error, "שמירת פרטי התלמידה נכשלה") };
  }
  revalidatePath("/students");
  revalidatePath(`/students/${id}`);
  return { success: true };
}

export async function updateStudentPersonalNoteAction(formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const id = requireId(formData.get("student_id"), "תלמידה");
  if (isError(id)) return id;
  const note = String(formData.get("personal_note") ?? "").trim();
  if (note.length > 2000) return { error: "ההערה ארוכה מדי" };

  const { error } = await actionAuth.supabase
    .from("students")
    .update({ personal_note: note || null })
    .eq("id", id);
  if (error) {
    if (/personal_note|PGRST204/i.test(error.message)) {
      return { error: "יש להריץ ב-Supabase את הקובץ supabase/patches/009_holiday_kinds_and_student_notes.sql" };
    }
    return { error: "שמירת ההערה נכשלה" };
  }
  revalidatePath(`/students/${id}`);
  return { success: true };
}

export async function createStudentLessonAssignmentAction(formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const studentId = requireUuid(formData.get("student_id"), "תלמידה");
  if (isError(studentId)) return { error: "יש לבחור תלמידה מהרשימה" };
  const lessonId = requireUuid(formData.get("lesson_id"), "שיעור");
  if (isError(lessonId)) return { error: "יש לבחור שיעור מהרשימה" };
  const startDate = requireIsoDate(formData.get("start_date"), "מתאריך");
  if (isError(startDate)) return startDate;
  const endRaw = String(formData.get("end_date") ?? "").trim();
  let endDate: string | null = null;
  if (endRaw) {
    const parsedEnd = requireIsoDate(endRaw, "עד תאריך");
    if (isError(parsedEnd)) return parsedEnd;
    endDate = parsedEnd;
  }
  if (endDate && endDate < startDate) {
    return { error: "תאריך הסיום חייב להיות באותו יום או אחרי תאריך ההתחלה" };
  }
  const force = formData.get("force_mismatch") === "1";

  const [{ data: lesson, error: lessonError }, { data: audience, error: audienceError }] =
    await Promise.all([
      supabase
        .from("lessons")
        .select(
          "id, academic_year_id, class_id, track_id, specialization_id, billing_type, grade_id, subject, for_psychology"
        )
        .eq("id", lessonId)
        .maybeSingle(),
      supabase
        .from("lesson_audience")
        .select("lesson_id, grade_id, class_id, track_id, specialization_id")
        .eq("lesson_id", lessonId),
    ]);

  if (lessonError) return { error: hebrewDbError(lessonError, "השיעור לא נמצא") };
  if (audienceError) return { error: hebrewDbError(audienceError, "לא ניתן לקרוא את קהל השיעור") };
  if (!lesson) return { error: "השיעור לא נמצא" };

  const { data: placement, error: placementError } = await supabase
    .from("student_assignments")
    .select(
      "class_id, track_id, specialization_id, secondary_specialization_id, grade_id, is_psychology"
    )
    .eq("student_id", studentId)
    .eq("academic_year_id", lesson.academic_year_id)
    .is("end_date", null)
    .maybeSingle();
  if (placementError) {
    if (placementError.code === "PGRST116") {
      return { error: "לתלמידה יש יותר משיבוץ פתוח אחד בשנה הזו. צריך לסגור את הכפילות לפני שיוך לשיעור." };
    }
    return { error: hebrewDbError(placementError, "לא ניתן לקרוא את השיבוץ של התלמידה") };
  }
  if (!placement) return { error: "לתלמידה אין שיבוץ פעיל בשנה של השיעור" };

  const scoped = {
    ...lesson,
    audience: audienceForLesson(lesson, audienceMapFromRows(audience ?? [])),
  };
  const mismatch = lessonMismatchMessage(placement, scoped);
  if (mismatch && !force) {
    return { error: mismatch, code: "mismatch" as const };
  }

  // Clear exclusion first — otherwise the roster still hides her after a successful insert.
  const { error: clearExclusionError } = await supabase
    .from("student_lesson_exclusions")
    .delete()
    .eq("student_id", studentId)
    .eq("lesson_id", lessonId);
  if (
    clearExclusionError &&
    !/student_lesson_exclusions|schema cache|PGRST205|42P01/i.test(clearExclusionError.message)
  ) {
    return { error: hebrewDbError(clearExclusionError, "לא ניתן לשייך את התלמידה לשיעור") };
  }

  const { data: existingRows, error: existingError } = await supabase
    .from("student_lesson_assignments")
    .select("id, start_date, end_date")
    .eq("student_id", studentId)
    .eq("lesson_id", lessonId);
  if (existingError) {
    return { error: hebrewDbError(existingError, "לא ניתן לשייך את התלמידה לשיעור") };
  }

  const newEnd = endDate ?? "9999-12-31";
  const overlapping = (existingRows ?? []).filter((row) => {
    const start = String(row.start_date).slice(0, 10);
    const end = row.end_date ? String(row.end_date).slice(0, 10) : "9999-12-31";
    return start <= newEnd && startDate <= end;
  });
  if (overlapping.length > 0) {
    const only = overlapping.length === 1 ? overlapping[0] : null;
    const onlyStart = only ? String(only.start_date).slice(0, 10) : "";
    const onlyEnd = only?.end_date ? String(only.end_date).slice(0, 10) : null;
    if (only && !only.end_date && !endDate && startDate < onlyStart) {
      const { error } = await supabase
        .from("student_lesson_assignments")
        .update({ start_date: startDate })
        .eq("id", only.id);
      if (error) {
        return {
          error: hebrewDbError(
            error,
            "התלמידה כבר משויכת לשיעור, אבל לא ניתן להקדים את תאריך השיוך"
          ),
        };
      }
    } else if (only && onlyEnd && startDate > onlyEnd) {
      // Closed history ended before the new start — open a fresh manual link.
      const { error } = await supabase.from("student_lesson_assignments").insert({
        student_id: studentId,
        lesson_id: lessonId,
        assignment_type: "manual",
        start_date: startDate,
        end_date: endDate,
      });
      if (error) return { error: hebrewDbError(error, "לא ניתן לשייך את התלמידה לשיעור") };
    } else if (only && onlyEnd) {
      // Re-open the closed link from the requested start (or keep earlier start).
      const nextStart = startDate < onlyStart ? startDate : onlyStart;
      const { error } = await supabase
        .from("student_lesson_assignments")
        .update({
          end_date: endDate,
          start_date: nextStart,
          assignment_type: "manual",
        })
        .eq("id", only.id);
      if (error) return { error: hebrewDbError(error, "לא ניתן לשייך את התלמידה לשיעור") };
    } else {
      return {
        error:
          "התלמידה כבר משויכת לשיעור הזה בתאריכים האלה. לא נוסף שיוך נוסף. שיוך מיותר אפשר להסיר מהרשימה.",
      };
    }
  } else {
    const { error } = await supabase.from("student_lesson_assignments").insert({
      student_id: studentId,
      lesson_id: lessonId,
      assignment_type: "manual",
      start_date: startDate,
      end_date: endDate,
    });
    if (error) return { error: hebrewDbError(error, "לא ניתן לשייך את התלמידה לשיעור") };
  }

  revalidatePath(`/students/${studentId}`);
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/lessons");
  return { success: true };
}

type ActionSupabase = Awaited<ReturnType<typeof createClient>>;

async function selectAllRows<T>(
  load: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message?: string; code?: string } | null }>
): Promise<{ rows: T[] } | { error: string }> {
  const rows: T[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await load(from, from + 1000 - 1);
    if (error) return { error: hebrewDbError(error, "הטעינה נכשלה. לא נשמר.") };
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < 1000) return { rows };
  }
  return { rows };
}

/** Open or extend one manual link from startDate. Does not clear an exclusion. */
async function ensureManualLessonLink(
  supabase: ActionSupabase,
  studentId: string,
  lessonId: string,
  startDate: string
): Promise<{ error?: string; changed: boolean }> {
  const { data: existingRows, error: existingError } = await supabase
    .from("student_lesson_assignments")
    .select("id, start_date, end_date")
    .eq("student_id", studentId)
    .eq("lesson_id", lessonId);
  if (existingError) {
    return { error: hebrewDbError(existingError, "לא ניתן לשייך את התלמידה לשיעור"), changed: false };
  }

  const newEnd = "9999-12-31";
  const overlapping = (existingRows ?? []).filter((row) => {
    const start = String(row.start_date).slice(0, 10);
    const end = row.end_date ? String(row.end_date).slice(0, 10) : "9999-12-31";
    return start <= newEnd && startDate <= end;
  });

  if (overlapping.length > 1) {
    return {
      error: "לתלמידה יש יותר משיוך אחד חופף לשיעור. לא נוסף שיוך ולא סומנה נוכחות.",
      changed: false,
    };
  }

  if (overlapping.length === 1) {
    const only = overlapping[0];
    const onlyStart = String(only.start_date).slice(0, 10);
    const onlyEnd = only.end_date ? String(only.end_date).slice(0, 10) : null;
    if (!onlyEnd && startDate >= onlyStart) return { changed: false };
    const nextStart = !onlyEnd || startDate < onlyStart ? startDate : onlyStart;
    const { data: updated, error } = await supabase
      .from("student_lesson_assignments")
      .update({
        start_date: nextStart,
        end_date: null,
        assignment_type: "manual",
      })
      .eq("id", only.id)
      .select("id");
    if (error || (updated?.length ?? 0) !== 1) {
      return { error: hebrewDbError(error, "לא ניתן להקדים את תאריך השיוך"), changed: false };
    }
    return { changed: true };
  }

  const { data: inserted, error } = await supabase
    .from("student_lesson_assignments")
    .insert({
      student_id: studentId,
      lesson_id: lessonId,
      assignment_type: "manual",
      start_date: startDate,
      end_date: null,
    })
    .select("id");
  if (error || (inserted?.length ?? 0) !== 1) {
    return { error: hebrewDbError(error, "לא ניתן לשייך את התלמידה לשיעור"), changed: false };
  }
  return { changed: true };
}

/**
 * Assign a student to a teacher's lessons (or one lesson) from the activity-range
 * start, then mark her present on every unmarked meeting through today.
 * Existing marks stay. Excluded lessons stay closed.
 */
export async function fillStudentAttendanceFromYearStartAction(input: {
  studentId: string;
  teacherId?: string;
  lessonId?: string;
  force?: boolean;
}) {
  const studentId = requireUuid(input.studentId, "תלמידה");
  if (isError(studentId)) return { error: "יש לבחור תלמידה מהרשימה" };
  const teacherRaw = String(input.teacherId ?? "").trim();
  const lessonRaw = String(input.lessonId ?? "").trim();
  let teacherId: string | null = null;
  if (teacherRaw) {
    const parsedTeacher = requireUuid(teacherRaw, "מורה");
    if (isError(parsedTeacher)) return { error: "יש לבחור מורה מהרשימה" };
    teacherId = parsedTeacher;
  }
  let lessonId: string | null = null;
  if (lessonRaw) {
    const parsedLesson = requireUuid(lessonRaw, "שיעור");
    if (isError(parsedLesson)) return { error: "יש לבחור שיעור מהרשימה" };
    lessonId = parsedLesson;
  }
  if (!teacherId && !lessonId) return { error: "בחרי מורה או שיעור" };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const year = await getActiveAcademicYear();
  if (!year) return { error: "אין שנה אקדמית פעילה" };

  const lessonRows = await selectAllRows<{
    id: string;
    subject: string;
    academic_year_id: string;
    class_id: string | null;
    track_id: string | null;
    specialization_id: string | null;
    billing_type: string | null;
    grade_id: string | null;
    for_psychology: boolean | null;
    activity_ranges: { start_date: string } | { start_date: string }[] | null;
  }>((from, to) => {
    let query = supabase
      .from("lessons")
      .select(
        `id, subject, academic_year_id, class_id, track_id, specialization_id, billing_type, grade_id, for_psychology, activity_ranges(start_date), teacher_teaching_assignments${teacherId ? "!inner" : ""}(teacher_id)`
      )
      .eq("academic_year_id", year.id);
    if (teacherId) query = query.eq("teacher_teaching_assignments.teacher_id", teacherId);
    if (lessonId) query = query.eq("id", lessonId);
    return query.order("id").range(from, to);
  });
  if ("error" in lessonRows) return { error: lessonRows.error };
  if (lessonRows.rows.length === 0) {
    return { error: lessonId ? "השיעור לא נמצא אצל המורה בשנה הזו" : "למורה אין שיעורים בשנה הזו" };
  }

  const { data: placement, error: placementError } = await supabase
    .from("student_assignments")
    .select(
      "class_id, track_id, specialization_id, secondary_specialization_id, grade_id, is_psychology"
    )
    .eq("student_id", studentId)
    .eq("academic_year_id", year.id)
    .is("end_date", null)
    .maybeSingle();
  if (placementError) {
    if (placementError.code === "PGRST116") {
      return { error: "לתלמידה יש יותר משיבוץ פתוח אחד בשנה הזו. צריך לסגור את הכפילות לפני השלמת הנוכחות." };
    }
    return { error: hebrewDbError(placementError, "לא ניתן לקרוא את השיבוץ של התלמידה") };
  }
  if (!placement) return { error: "לתלמידה אין שיבוץ פעיל בשנה הזו" };

  const lessonIds = lessonRows.rows.map((row) => row.id);
  const audienceCollected: Array<{
    lesson_id: string;
    grade_id: string | null;
    class_id: string | null;
    track_id: string | null;
    specialization_id: string | null;
  }> = [];
  for (const idChunk of chunkIds(lessonIds)) {
    const audienceRows = await selectAllRows<{
      lesson_id: string;
      grade_id: string | null;
      class_id: string | null;
      track_id: string | null;
      specialization_id: string | null;
    }>((from, to) =>
      supabase
        .from("lesson_audience")
        .select("lesson_id, grade_id, class_id, track_id, specialization_id")
        .in("lesson_id", idChunk)
        .range(from, to)
    );
    if ("error" in audienceRows) return { error: audienceRows.error };
    audienceCollected.push(...audienceRows.rows);
  }
  const audienceByLesson = audienceMapFromRows(audienceCollected);

  const exclusionCollected: Array<{ lesson_id: string }> = [];
  let exclusionMissing = false;
  for (const idChunk of chunkIds(lessonIds)) {
    const exclusionRows = await selectAllRows<{ lesson_id: string }>((from, to) =>
      supabase
        .from("student_lesson_exclusions")
        .select("lesson_id")
        .eq("student_id", studentId)
        .in("lesson_id", idChunk)
        .range(from, to)
    );
    if ("error" in exclusionRows) {
      if (/student_lesson_exclusions|schema cache|PGRST205|42P01/i.test(exclusionRows.error)) {
        exclusionMissing = true;
        break;
      }
      return { error: exclusionRows.error };
    }
    exclusionCollected.push(...exclusionRows.rows);
  }
  const excluded = new Set<string>();
  if (!exclusionMissing) {
    for (const row of exclusionCollected) excluded.add(row.lesson_id);
  }

  const targets = lessonRows.rows.filter((row) => !excluded.has(row.id));
  const skippedExcluded = lessonRows.rows.length - targets.length;
  if (targets.length === 0) {
    return {
      error:
        skippedExcluded > 0
          ? "השיוך הוסר מהשיעורים האלה. הכפתור לא פותח אותם מחדש. אפשר לשייך ידנית מתוך השיעור."
          : "אין שיעורים להשלמה",
    };
  }

  if (!input.force) {
    const mismatches: string[] = [];
    for (const lesson of targets) {
      const scoped = {
        id: lesson.id,
        class_id: lesson.class_id,
        track_id: lesson.track_id,
        specialization_id: lesson.specialization_id,
        billing_type: lesson.billing_type ?? "mandatory",
        grade_id: lesson.grade_id ?? "",
        for_psychology: Boolean(lesson.for_psychology),
        audience: audienceForLesson(
          {
            id: lesson.id,
            class_id: lesson.class_id,
            track_id: lesson.track_id,
            specialization_id: lesson.specialization_id,
            grade_id: lesson.grade_id,
          },
          audienceByLesson
        ),
      };
      const mismatch = lessonMismatchMessage(placement, scoped);
      if (mismatch) mismatches.push(lesson.subject);
    }
    if (mismatches.length > 0) {
      const shown = mismatches.slice(0, 6).join(", ");
      const more = mismatches.length > 6 ? ` ועוד ${mismatches.length - 6}` : "";
      return {
        error: `התלמידה לא שייכת לקהל של: ${shown}${more}. אם תאשרי, השיעורים ייספרו כחיוב נוכחות שלה בדוחות, והמפגשים עד היום יסומנו נוכחת.`,
        code: "mismatch" as const,
      };
    }
  }

  const schoolStart = schoolYearIsoBounds(todayIso()).start;
  const today = todayIso();
  const startByLesson = new Map<string, string>();
  for (const lesson of targets) {
    const raw = lesson.activity_ranges;
    const range = (Array.isArray(raw) ? raw[0] : raw) as { start_date?: string } | null;
    const rangeStart = range?.start_date ? String(range.start_date).slice(0, 10) : schoolStart;
    const start = rangeStart > schoolStart ? rangeStart : schoolStart;
    startByLesson.set(lesson.id, start <= today ? start : today);
  }

  let linked = 0;
  for (const lesson of targets) {
    const start = startByLesson.get(lesson.id) ?? schoolStart;
    const result = await ensureManualLessonLink(supabase, studentId, lesson.id, start);
    if (result.error) return { error: result.error };
    if (result.changed) linked += 1;
  }

  const earliest = [...startByLesson.values()].sort()[0] ?? schoolStart;
  const occurrenceRows: Array<{
    id: string;
    lesson_id: string;
    occurrence_date: string;
    status: string;
  }> = [];
  for (const idChunk of chunkIds(targets.map((row) => row.id))) {
    const occurrences = await selectAllRows<{
      id: string;
      lesson_id: string;
      occurrence_date: string;
      status: string;
    }>((from, to) =>
      supabase
        .from("lesson_occurrences")
        .select("id, lesson_id, occurrence_date, status")
        .in("lesson_id", idChunk)
        .gte("occurrence_date", earliest)
        .lte("occurrence_date", today)
        .neq("status", "cancelled")
        .order("occurrence_date")
        .range(from, to)
    );
    if ("error" in occurrences) {
      return { error: "השיוך נשמר, אבל טעינת המפגשים נכשלה. נסי שוב. לא סומנה נוכחות." };
    }
    occurrenceRows.push(...occurrences.rows);
  }
  const occurrences = { rows: occurrenceRows };

  const holidayRows = await selectAllRows<{
    start_date: string;
    end_date: string;
    kind?: string | null;
  }>((from, to) =>
    supabase.from("holiday_periods").select("start_date, end_date, kind").range(from, to)
  );
  if (
    "error" in holidayRows &&
    !/holiday_periods|schema cache|PGRST205|42P01/i.test(holidayRows.error)
  ) {
    return { error: holidayRows.error };
  }
  const holidays = holidayDateSet("error" in holidayRows ? [] : holidayRows.rows);

  const openOccurrences = occurrences.rows.filter((row) => {
    const start = startByLesson.get(row.lesson_id);
    if (!start) return false;
    const date = String(row.occurrence_date).slice(0, 10);
    return date >= start && date <= today && !holidays.has(date);
  });

  const already = new Set<string>();
  for (const chunk of chunkIds(openOccurrences.map((row) => row.id))) {
    const marked = await selectAllRows<{ lesson_occurrence_id: string }>((from, to) =>
      supabase
        .from("attendance")
        .select("lesson_occurrence_id")
        .eq("student_id", studentId)
        .in("lesson_occurrence_id", chunk)
        .range(from, to)
    );
    if ("error" in marked) {
      return { error: "השיוך נשמר, אבל בדיקת הסימונים הקיימים נכשלה. נסי שוב. לא סומנה נוכחות חדשה." };
    }
    for (const row of marked.rows) already.add(row.lesson_occurrence_id);
  }

  const toWrite = openOccurrences.filter((row) => !already.has(row.id));
  if (toWrite.length > 0) {
    const written = await writeAttendanceRecords(
      supabase,
      toWrite.map((row) => ({
        student_id: studentId,
        lesson_occurrence_id: row.id,
        status: "present" as const,
        reason: null,
      }))
    );
    if ("error" in written) return { error: written.error };
    if (written.written !== toWrite.length) {
      return { error: "לא כל הסימונים נשמרו. נסי שוב." };
    }
    for (let i = 0; i < toWrite.length; i += 8) {
      await Promise.all(
        toWrite.slice(i, i + 8).map((row) => tryMarkOccurrenceComplete(supabase, row.id))
      );
    }
  }

  revalidatePath(`/students/${studentId}`);
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/lessons");
  return {
    success: true as const,
    lessons: targets.length,
    linked,
    marked: toWrite.length,
    alreadyMarked: openOccurrences.length - toWrite.length,
    skippedExcluded,
  };
}

/** Remove every lesson-link row so she never appears on any meeting of this lesson. */
async function removeAllStudentLessonLinks(
  supabase: ActionSupabase,
  studentId: string,
  lessonId: string
): Promise<{ error?: string; removed: number }> {
  const { data: deleted, error } = await supabase
    .from("student_lesson_assignments")
    .delete()
    .eq("student_id", studentId)
    .eq("lesson_id", lessonId)
    .select("id");
  if (error) return { error: hebrewDbError(error, "הסרת השיוך נכשלה"), removed: 0 };
  return { removed: deleted?.length ?? 0 };
}

async function upsertLessonExclusion(
  supabase: ActionSupabase,
  studentId: string,
  lessonId: string
): Promise<{ error?: string }> {
  const { error } = await supabase.from("student_lesson_exclusions").upsert(
    { student_id: studentId, lesson_id: lessonId },
    { onConflict: "student_id,lesson_id" }
  );
  if (!error) return {};
  if (/student_lesson_exclusions|schema cache|PGRST205|42P01/i.test(error.message)) {
    return {
      error:
        "הסרת השיוך נכשלה: חסרה טבלת ההחרגות. יש להריץ ב-Supabase את supabase/patches/018_student_lesson_exclusions.sql",
    };
  }
  return { error: hebrewDbError(error, "הסרת השיוך נכשלה") };
}

export async function deleteStudentLessonAssignmentAction(id: string, studentId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const assignmentId = requireUuid(id, "שיוך");
  if (isError(assignmentId)) return { error: "השיוך לא זוהה" };
  const sid = requireUuid(studentId, "תלמידה");
  if (isError(sid)) return { error: "התלמידה לא זוהתה" };

  const { data: row, error: loadError } = await supabase
    .from("student_lesson_assignments")
    .select("id, lesson_id, assignment_type, start_date, end_date")
    .eq("id", assignmentId)
    .eq("student_id", sid)
    .maybeSingle();
  if (loadError) return { error: hebrewDbError(loadError, "הסרת השיוך נכשלה") };
  if (!row) return { error: "השיוך לא נמצא" };

  // Exclusion first — otherwise «שייך אוטומטית» / sync puts her back.
  const exclusion = await upsertLessonExclusion(supabase, sid, row.lesson_id);
  if (exclusion.error) return { error: exclusion.error };

  const removed = await removeAllStudentLessonLinks(supabase, sid, row.lesson_id);
  if (removed.error) return { error: removed.error };

  // Wipe marks so she is not on any meeting / print / report for this lesson.
  const scrub = await deleteStudentAttendanceOnLessons(supabase, sid, [row.lesson_id]);
  if (scrub.error) return { error: scrub.error };

  revalidatePath(`/students/${sid}`);
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/lessons");
  return { success: true, deletedAttendance: scrub.deleted };
}

export async function excludeStudentFromLessonAction(
  studentId: string,
  lessonId: string,
  _asOfDate?: string,
  alsoLessonIds?: string[]
) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const sid = requireId(studentId, "תלמידה");
  if (isError(sid)) return sid;
  const lid = requireId(lessonId, "שיעור");
  if (isError(lid)) return lid;

  const extra = (alsoLessonIds ?? [])
    .map((id) => requireUuid(id, "שיעור"))
    .filter((id): id is string => typeof id === "string");
  const lessonIds = [...new Set([lid, ...extra])];

  // Exclusion + wipe links + wipe ALL marks on these lessons (past included).
  for (const one of lessonIds) {
    const exclusion = await upsertLessonExclusion(supabase, sid, one);
    if (exclusion.error) return { error: exclusion.error };
    const removed = await removeAllStudentLessonLinks(supabase, sid, one);
    if (removed.error) return { error: removed.error };
  }

  const scrub = await deleteStudentAttendanceOnLessons(supabase, sid, lessonIds);
  if (scrub.error) return { error: scrub.error };

  revalidatePath(`/students/${sid}`);
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/lessons");
  return { success: true, deletedAttendance: scrub.deleted };
}

function parsePlacementFields(formData: FormData) {
  const studentId = requireId(formData.get("student_id"), "תלמידה");
  if (isError(studentId)) return studentId;
  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const gradeId = requireId(formData.get("grade_id"), "שכבה");
  if (isError(gradeId)) return gradeId;
  const classId = requireId(formData.get("class_id"), "כיתה");
  if (isError(classId)) return classId;
  const trackId = requireId(formData.get("track_id"), "מסלול");
  if (isError(trackId)) return trackId;
  const startDate = requireIsoDate(
    formData.get("start_date") ?? formData.get("transfer_date"),
    "בתוקף מתאריך"
  );
  if (isError(startDate)) return startDate;
  // התמחות רשות — «ללא» = null (למשל מסלול «ללא הוראה» בלי התמחות)
  const specRaw = String(formData.get("specialization_id") ?? "").trim();
  const specId = specRaw || null;
  const secondarySpecId =
    String(formData.get("secondary_specialization_id") ?? "").trim() || null;
  if (secondarySpecId && specId && secondarySpecId === specId) {
    return { error: "התמחות נוספת חייבת להיות שונה מההתמחות הראשית" };
  }
  if (secondarySpecId && !specId) {
    return { error: "אי אפשר לבחור התמחות נוספת בלי התמחות ראשית" };
  }
  const isPsychology =
    formData.get("is_psychology") === "on" || formData.get("is_psychology") === "1";
  return {
    student_id: studentId,
    academic_year_id: yearId,
    grade_id: gradeId,
    class_id: classId,
    track_id: trackId,
    specialization_id: specId,
    secondary_specialization_id: secondarySpecId,
    is_psychology: isPsychology,
    start_date: startDate,
  };
}

function parsePlacementChoice(formData: FormData) {
  const studentId = requireId(formData.get("student_id"), "תלמידה");
  if (isError(studentId)) return studentId;
  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const gradeId = requireId(formData.get("grade_id"), "שכבה");
  if (isError(gradeId)) return gradeId;
  const classId = requireId(formData.get("class_id"), "כיתה");
  if (isError(classId)) return classId;
  const trackId = requireId(formData.get("track_id"), "מסלול");
  if (isError(trackId)) return trackId;
  const specRaw = String(formData.get("specialization_id") ?? "").trim();
  const specId = specRaw || null;
  const secondarySpecId =
    String(formData.get("secondary_specialization_id") ?? "").trim() || null;
  if (secondarySpecId && specId && secondarySpecId === specId) {
    return { error: "התמחות נוספת חייבת להיות שונה מההתמחות הראשית" };
  }
  if (secondarySpecId && !specId) {
    return { error: "אי אפשר לבחור התמחות נוספת בלי התמחות ראשית" };
  }
  const isPsychology =
    formData.get("is_psychology") === "on" || formData.get("is_psychology") === "1";
  return {
    student_id: studentId,
    academic_year_id: yearId,
    grade_id: gradeId,
    class_id: classId,
    track_id: trackId,
    specialization_id: specId,
    secondary_specialization_id: secondarySpecId,
    is_psychology: isPsychology,
  };
}

/**
 * When the transfer date moves into a past window that already has closed
 * assignment rows, shorten those rows (or remove ones wholly replaced) so the
 * open assignment can start on the requested date without overlap.
 */
async function clearAssignmentWindowForTransfer(
  supabase: Awaited<ReturnType<typeof createClient>>,
  studentId: string,
  yearId: string,
  openAssignmentId: string,
  newStart: string,
  currentStart: string
): Promise<{ error?: string }> {
  if (newStart >= currentStart) return {};

  const { data: earlier, error: earlierError } = await supabase
    .from("student_assignments")
    .select("id, start_date, end_date")
    .eq("student_id", studentId)
    .eq("academic_year_id", yearId)
    .neq("id", openAssignmentId);
  if (earlierError) {
    return { error: hebrewDbError(earlierError, "בדיקת היסטוריית השיבוץ נכשלה") };
  }

  const dayBefore = addDaysLocal(newStart, -1);
  for (const row of earlier ?? []) {
    const start = String(row.start_date).slice(0, 10);
    const end = row.end_date ? String(row.end_date).slice(0, 10) : "9999-12-31";
    const touchesWindow = start <= currentStart && end >= newStart;
    if (!touchesWindow) continue;

    if (start >= newStart) {
      // Entire closed segment is replaced by the corrected transfer window.
      const { error } = await supabase.from("student_assignments").delete().eq("id", row.id);
      if (error) {
        return { error: hebrewDbError(error, "תיקון היסטוריית השיבוץ נכשל") };
      }
      continue;
    }

    // Started before newStart — keep history, end the day before the transfer.
    if (!row.end_date || end >= newStart) {
      if (dayBefore < start) {
        return {
          error:
            "אי אפשר להקדים את תאריך ההעברה ליום הזה כי יש שיבוץ קודם שמתחיל באותו יום או אחריו.",
        };
      }
      const { error } = await supabase
        .from("student_assignments")
        .update({ end_date: dayBefore })
        .eq("id", row.id);
      if (error) {
        return { error: hebrewDbError(error, "קיצור השיבוץ הקודם נכשל") };
      }
    }
  }
  return {};
}

export async function createStudentAssignmentAction(_formData: FormData) {
  return { error: "אין יצירת שיבוץ נפרד. בעת יצירת תלמידה ממלאים את כל הפרטים, ושינוי נעשה רק בהעברה." };
}

export async function transferStudentAction(formData: FormData) {
  const placement = parsePlacementFields(formData);
  if ("error" in placement) return placement;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { data: currentAssignment } = await supabase
    .from("student_assignments")
    .select("*")
    .eq("student_id", placement.student_id)
    .eq("academic_year_id", placement.academic_year_id)
    .is("end_date", null)
    .maybeSingle();

  if (currentAssignment) {
    const samePlacement =
      currentAssignment.grade_id === placement.grade_id &&
      currentAssignment.class_id === placement.class_id &&
      currentAssignment.track_id === placement.track_id &&
      (currentAssignment.specialization_id ?? null) === placement.specialization_id &&
      (currentAssignment.secondary_specialization_id ?? null) ===
        placement.secondary_specialization_id &&
      Boolean(currentAssignment.is_psychology) === placement.is_psychology;
    const currentStart = String(currentAssignment.start_date).slice(0, 10);
    if (samePlacement && placement.start_date === currentStart) {
      return {
        error:
          "לא בוצע שינוי. בחרי כיתה, מסלול, התמחות (או «ללא»), פסיכולוגיה — או תאריך העברה אחר.",
        code: "unchanged" as const,
      };
    }

    const nextPlacement = {
      grade_id: placement.grade_id,
      class_id: placement.class_id,
      track_id: placement.track_id,
      specialization_id: placement.specialization_id,
      secondary_specialization_id: placement.secondary_specialization_id,
      is_psychology: placement.is_psychology,
    };

    // Transfer on/before the open row's start: correct that row (past dates allowed),
    // and rewrite overlapping closed history so retroactive dates stick.
    if (placement.start_date <= currentStart) {
      if (placement.start_date < currentStart) {
        const cleared = await clearAssignmentWindowForTransfer(
          supabase,
          placement.student_id,
          placement.academic_year_id,
          currentAssignment.id,
          placement.start_date,
          currentStart
        );
        if (cleared.error) return { error: cleared.error };
      }
      const { error: updateError } = await supabase
        .from("student_assignments")
        .update({ ...nextPlacement, start_date: placement.start_date })
        .eq("id", currentAssignment.id);
      if (updateError) return { error: hebrewDbError(updateError, "ההעברה נכשלה") };
    } else {
      const endDate = addDaysLocal(placement.start_date, -1);
      const { error: closeError } = await supabase
        .from("student_assignments")
        .update({ end_date: endDate })
        .eq("id", currentAssignment.id);
      if (closeError) return { error: hebrewDbError(closeError, "סגירת השיבוץ הקודם נכשלה") };

      const { error } = await supabase.from("student_assignments").insert({
        ...placement,
        end_date: null,
      });
      if (error) return { error: hebrewDbError(error, "ההעברה נכשלה") };
    }
  } else {
    const { error } = await supabase.from("student_assignments").insert({
      ...placement,
      end_date: null,
    });
    if (error) return { error: hebrewDbError(error, "ההעברה נכשלה") };
  }

  let closedLessonIds: string[] = [];
  try {
    const refresh = await refreshAutomaticLessonAssignmentsForStudent(
      placement.student_id,
      placement.academic_year_id,
      {
        grade_id: placement.grade_id,
        class_id: placement.class_id,
        track_id: placement.track_id,
        specialization_id: placement.specialization_id,
        secondary_specialization_id: placement.secondary_specialization_id,
        is_psychology: placement.is_psychology,
      },
      placement.start_date,
      supabase,
      { clearExclusionsForMatches: true }
    );
    closedLessonIds = refresh.closedLessonIds ?? [];
  } catch (error) {
    return {
      error: thrownHebrew(
        error,
        "השיבוץ עודכן, אבל עדכון השיעורים של התלמידה נכשל. נסי שוב."
      ),
    };
  }

  // From the transfer date onward: drop marks on lessons she left, so lists/print/reports match.
  let deletedAttendance = 0;
  if (closedLessonIds.length > 0) {
    const scrub = await deleteStudentAttendanceOnLessons(
      supabase,
      placement.student_id,
      closedLessonIds,
      { fromDate: placement.start_date }
    );
    if (scrub.error) {
      return {
        error:
          "השיבוץ עודכן, אבל מחיקת הנוכחות בשיעורים הישנים מתאריך ההעברה נכשלה. נסי שוב.",
      };
    }
    deletedAttendance = scrub.deleted;
  }

  revalidatePath(`/students/${placement.student_id}`);
  revalidatePath("/attendance");
  revalidatePath("/lessons");
  revalidatePath("/reports");
  return { success: true, deletedAttendance, closedLessons: closedLessonIds.length };
}

/**
 * Rewrite one student's placement for the active year from the year start.
 * Deletes only that student's assignment rows in that year, then writes one open row.
 * Other students and other years are not touched.
 */
type YearAssignmentRow = {
  id: string;
  student_id: string;
  academic_year_id: string;
  grade_id: string;
  class_id: string;
  track_id: string;
  specialization_id: string | null;
  secondary_specialization_id: string | null;
  is_psychology: boolean | null;
  start_date: string;
  end_date: string | null;
};

async function countStudentAssignments(
  supabase: Awaited<ReturnType<typeof createClient>>,
  filter: { studentId?: string; yearId?: string; excludeStudentId?: string; excludeYearId?: string }
): Promise<number | null> {
  let query = supabase.from("student_assignments").select("id", { count: "exact", head: true });
  if (filter.studentId) query = query.eq("student_id", filter.studentId);
  if (filter.yearId) query = query.eq("academic_year_id", filter.yearId);
  if (filter.excludeStudentId) query = query.neq("student_id", filter.excludeStudentId);
  if (filter.excludeYearId) query = query.neq("academic_year_id", filter.excludeYearId);
  const { count, error } = await query;
  if (error || count == null) return null;
  return count;
}

export async function rewriteStudentPlacementFromYearStartAction(formData: FormData) {
  const placement = parsePlacementChoice(formData);
  if ("error" in placement) return placement;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const activeYear = await getActiveAcademicYear();
  if (!activeYear || activeYear.id !== placement.academic_year_id) {
    return { error: "אפשר לשנות שיבוץ רק בשנה הפעילה. לא נמחק." };
  }

  const { data: student, error: studentError } = await supabase
    .from("students")
    .select("id")
    .eq("id", placement.student_id)
    .maybeSingle();
  if (studentError) return { error: hebrewDbError(studentError, "בדיקת התלמידה נכשלה. לא נמחק.") };
  if (!student?.id) return { error: "התלמידה לא נמצאה. לא נמחק." };

  const [{ data: grade, error: gradeError }, { data: klass, error: classError }, { data: track, error: trackError }] =
    await Promise.all([
      supabase
        .from("grades")
        .select("id, academic_year_id")
        .eq("id", placement.grade_id)
        .maybeSingle(),
      supabase
        .from("classes")
        .select("id, grade_id, academic_year_id")
        .eq("id", placement.class_id)
        .maybeSingle(),
      supabase
        .from("tracks")
        .select("id, academic_year_id")
        .eq("id", placement.track_id)
        .maybeSingle(),
    ]);
  if (gradeError || classError || trackError) {
    return { error: "בדיקת השכבה, הכיתה או המסלול נכשלה. לא נמחק." };
  }
  if (
    !grade ||
    grade.academic_year_id !== placement.academic_year_id ||
    !klass ||
    klass.academic_year_id !== placement.academic_year_id ||
    klass.grade_id !== placement.grade_id ||
    !track ||
    track.academic_year_id !== placement.academic_year_id
  ) {
    return { error: "השכבה, הכיתה או המסלול לא שייכים לשנה הפעילה. לא נמחק." };
  }
  for (const specId of [placement.specialization_id, placement.secondary_specialization_id]) {
    if (!specId) continue;
    const { data: spec, error: specError } = await supabase
      .from("specializations")
      .select("id, academic_year_id")
      .eq("id", specId)
      .maybeSingle();
    if (specError) return { error: "בדיקת ההתמחות נכשלה. לא נמחק." };
    if (!spec || spec.academic_year_id !== placement.academic_year_id) {
      return { error: "ההתמחות לא שייכת לשנה הפעילה. לא נמחק." };
    }
  }

  const schoolBounds = schoolYearIsoBounds(todayIso());
  const ranges = await fetchAllPages<{ start_date: string }>(
    (from, to) => supabase.from("activity_ranges").select("start_date").range(from, to),
    { strict: true }
  ).catch(() => null);
  if (!ranges) return { error: "קריאת תחילת השנה נכשלה. לא נמחק." };
  const rangeStarts = ranges
    .map((row) => String(row.start_date ?? "").slice(0, 10))
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= schoolBounds.start && day <= schoolBounds.end)
    .sort();
  const rangeStart = rangeStarts[0] || schoolBounds.start;

  const existing = await fetchAllPages<YearAssignmentRow>(
    (from, to) =>
      supabase
        .from("student_assignments")
        .select(
          "id, student_id, academic_year_id, grade_id, class_id, track_id, specialization_id, secondary_specialization_id, is_psychology, start_date, end_date"
        )
        .eq("student_id", placement.student_id)
        .eq("academic_year_id", placement.academic_year_id)
        .order("id")
        .range(from, to),
    { strict: true }
  ).catch(() => null);
  if (!existing) return { error: "קריאת שיבוצי התלמידה נכשלה. לא נמחק." };
  if (existing.some((row) => row.student_id !== placement.student_id || row.academic_year_id !== placement.academic_year_id)) {
    return { error: "נמצאה שורת שיבוץ שלא שייכת לתלמידה הזו. לא נמחק." };
  }

  // Never start later than a placement this student already has in the year.
  const requestedStart = String(formData.get("start_date") ?? "").slice(0, 10);
  const yearStart = [
    rangeStart,
    ...existing.map((row) => String(row.start_date).slice(0, 10)),
    requestedStart,
  ]
    .filter((day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= schoolBounds.start && day <= schoolBounds.end)
    .sort()[0] ?? rangeStart;

  const otherStudentsBefore = await countStudentAssignments(supabase, {
    yearId: placement.academic_year_id,
    excludeStudentId: placement.student_id,
  });
  const otherYearsBefore = await countStudentAssignments(supabase, {
    studentId: placement.student_id,
    excludeYearId: placement.academic_year_id,
  });
  if (otherStudentsBefore == null || otherYearsBefore == null) {
    return { error: "בדיקת שאר השיבוצים נכשלה. לא נמחק." };
  }

  const ids = existing.map((row) => row.id);
  if (ids.length > 0) {
    const { error: deleteError } = await supabase
      .from("student_assignments")
      .delete()
      .eq("student_id", placement.student_id)
      .eq("academic_year_id", placement.academic_year_id)
      .in("id", ids);
    if (deleteError) {
      return { error: hebrewDbError(deleteError, "מחיקת שיבוצי השנה נכשלה. השיבוץ לא שונה.") };
    }
  }

  const leftover = await fetchAllPages<{ id: string }>(
    (from, to) =>
      supabase
        .from("student_assignments")
        .select("id")
        .eq("student_id", placement.student_id)
        .eq("academic_year_id", placement.academic_year_id)
        .range(from, to),
    { strict: true }
  ).catch(() => null);
  if (!leftover) {
    return { error: "המחיקה רצה, אבל לא ניתן לוודא ששיבוצי השנה ירדו. רענני את הכרטיס." };
  }
  if (leftover.length > 0) {
    return { error: "שיבוצי השנה של התלמידה עדיין במסד. השיבוץ החדש לא נכתב." };
  }

  const otherStudentsAfterDelete = await countStudentAssignments(supabase, {
    yearId: placement.academic_year_id,
    excludeStudentId: placement.student_id,
  });
  const otherYearsAfterDelete = await countStudentAssignments(supabase, {
    studentId: placement.student_id,
    excludeYearId: placement.academic_year_id,
  });
  const restorePrevious = async () => {
    if (existing.length === 0) return true;
    const { error: restoreError } = await supabase.from("student_assignments").insert(
      existing.map((row) => ({
        id: row.id,
        student_id: row.student_id,
        academic_year_id: row.academic_year_id,
        grade_id: row.grade_id,
        class_id: row.class_id,
        track_id: row.track_id,
        specialization_id: row.specialization_id,
        secondary_specialization_id: row.secondary_specialization_id,
        is_psychology: Boolean(row.is_psychology),
        start_date: String(row.start_date).slice(0, 10),
        end_date: row.end_date ? String(row.end_date).slice(0, 10) : null,
      }))
    );
    return !restoreError;
  };

  if (
    otherStudentsAfterDelete !== otherStudentsBefore ||
    otherYearsAfterDelete !== otherYearsBefore
  ) {
    const restored = await restorePrevious();
    return {
      error: restored
        ? "מספר השיבוצים האחרים השתנה בזמן הפעולה. השיבוץ הקודם של התלמידה הוחזר. נסי שוב."
        : "מספר השיבוצים האחרים השתנה, והשיבוץ הקודם של התלמידה לא הוחזר. בדקי את הכרטיס מיד.",
    };
  }

  const { data: saved, error: insertError } = await supabase
    .from("student_assignments")
    .insert({
      student_id: placement.student_id,
      academic_year_id: placement.academic_year_id,
      grade_id: placement.grade_id,
      class_id: placement.class_id,
      track_id: placement.track_id,
      specialization_id: placement.specialization_id,
      secondary_specialization_id: placement.secondary_specialization_id,
      is_psychology: placement.is_psychology,
      start_date: yearStart,
      end_date: null,
    })
    .select("id")
    .maybeSingle();
  if (insertError || !saved?.id) {
    const restored = await restorePrevious();
    return {
      error: restored
        ? hebrewDbError(insertError, "השיבוץ החדש לא נשמר. השיבוצים הקודמים של התלמידה הוחזרו.")
        : "השיבוץ החדש לא נשמר, והשיבוצים הקודמים של התלמידה לא הוחזרו. בדקי את הכרטיס מיד.",
    };
  }

  const after = await fetchAllPages<{ id: string }>(
    (from, to) =>
      supabase
        .from("student_assignments")
        .select("id")
        .eq("student_id", placement.student_id)
        .eq("academic_year_id", placement.academic_year_id)
        .range(from, to),
    { strict: true }
  ).catch(() => null);
  if (!after || after.length !== 1 || after[0]?.id !== saved.id) {
    return { error: "השיבוץ החדש לא נשמר לבד. בדקי את כרטיס התלמידה." };
  }

  const otherStudentsAfter = await countStudentAssignments(supabase, {
    yearId: placement.academic_year_id,
    excludeStudentId: placement.student_id,
  });
  const otherYearsAfter = await countStudentAssignments(supabase, {
    studentId: placement.student_id,
    excludeYearId: placement.academic_year_id,
  });
  if (otherStudentsAfter !== otherStudentsBefore || otherYearsAfter !== otherYearsBefore) {
    return { error: "השיבוץ נכתב, אבל נמצאה פגיעה בשיבוץ אחר. בדקי את המסד." };
  }

  const refreshScreens = () => {
    revalidatePath(`/students/${placement.student_id}`);
    revalidatePath("/attendance");
    revalidatePath("/lessons");
    revalidatePath("/reports");
    revalidatePath("/students");
    revalidatePath("/makeup");
  };

  const nextPlacement = {
    grade_id: placement.grade_id,
    class_id: placement.class_id,
    track_id: placement.track_id,
    specialization_id: placement.specialization_id,
    secondary_specialization_id: placement.secondary_specialization_id,
    is_psychology: placement.is_psychology,
  };
  let deletedAttendance = 0;
  let removedLessonLinks = 0;
  try {
    await refreshAutomaticLessonAssignmentsForStudent(
      placement.student_id,
      placement.academic_year_id,
      nextPlacement,
      yearStart,
      supabase,
      { clearExclusionsForMatches: true }
    );
    const plan = await planYearStartLessonLinkCleanup(
      placement.student_id,
      placement.academic_year_id,
      nextPlacement,
      yearStart,
      supabase
    );
    // Scrub before unlinking, so a retry still finds these lessons.
    if (plan.scrubLessonIds.length > 0) {
      const scrub = await deleteStudentAttendanceOnLessons(
        supabase,
        placement.student_id,
        plan.scrubLessonIds
      );
      if (scrub.error) {
        refreshScreens();
        return {
          error:
            "השיבוץ נכתב, אבל מחיקת הנוכחות בשיעורים הישנים מתחילת השנה נכשלה. נסי שוב.",
        };
      }
      deletedAttendance = scrub.deleted;
    }
    await applyYearStartLessonLinkCleanup(placement.student_id, plan, supabase);
    removedLessonLinks = plan.removeIds.length;
  } catch (error) {
    refreshScreens();
    return {
      error: thrownHebrew(
        error,
        "השיבוץ נכתב מתחילת השנה, אבל עדכון השיעורים של התלמידה נכשל. נסי שוב."
      ),
    };
  }

  refreshScreens();
  return {
    success: true,
    deletedAssignments: ids.length,
    deletedAttendance,
    removedLessonLinks,
    yearStart,
  };
}

// --- Teachers ---
export async function createTeacherAction(_formData: FormData) {
  return { error: "אי אפשר להוסיף מורה ידנית. מורות נכנסות ממערכת השכר אחרי אישור." };
}

export async function createSourceRecordAction(_formData: FormData) {
  return { error: "אי אפשר להוסיף רשומת מקור ידנית. מורות נכנסות ממערכת השכר אחרי אישור." };
}

export async function updateTeacherAction(formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const id = requireId(formData.get("teacher_id"), "מורה");
  if (isError(id)) return id;
  const fullName = requireText(formData.get("full_name"), "שם מלא");
  if (isError(fullName)) return fullName;

  const phoneRaw = String(formData.get("phone") ?? "").trim();
  let phone: string | null = null;
  if (phoneRaw) {
    const parsed = validatePhone(phoneRaw);
    if (isError(parsed)) return parsed;
    phone = parsed;
  }

  const emailRaw = String(formData.get("email") ?? "").trim();
  let email: string | null = null;
  if (emailRaw) {
    const parsed = validateEmail(emailRaw);
    if (isError(parsed)) return parsed;
    email = parsed;
  }

  const patch: {
    full_name: string;
    is_local: boolean;
    phone?: string;
    email?: string;
  } = { full_name: fullName, is_local: true };
  if (phone) patch.phone = phone;
  if (email) patch.email = email;

  const { error } = await supabase.from("teachers").update(patch).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/teachers");
  revalidatePath(`/teachers/${id}`);
  return { success: true };
}

export async function syncTeachersAction() {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  try {
    const result = await syncTeacherSourceRecords(actionAuth.supabase);
    revalidatePath("/teachers");
    return { success: true, result };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "סנכרון המורות נכשל" };
  }
}

async function insertTeachingAssignmentFromForm(
  supabase: Awaited<ReturnType<typeof createClient>>,
  formData: FormData
) {
  const teacherId = requireId(formData.get("teacher_id"), "מורה");
  if (isError(teacherId)) return teacherId;
  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const subject = requireText(
    formData.get("lesson_name") || formData.get("subject"),
    "שם שיעור"
  );
  if (isError(subject)) return subject;
  const audienceKind = audienceKindFromForm(formData);
  const gradeIds = parseLessonGradeIds(formData);
  if ("error" in gradeIds) return gradeIds;
  const gradeId = gradeIds[0] ?? null;
  const billing =
    audienceKind === "named"
      ? {
          billing_type: "mandatory" as const,
          class_id: null,
          track_id: null,
          specialization_id: null,
          class_ids: [] as string[],
          track_ids: [] as string[],
          specialization_ids: [] as string[],
          for_psychology: false,
          whole_grade: false,
        }
      : parseLessonBilling(formData);
  if ("error" in billing) return billing;

  if (billing.class_ids.length > 0) {
    const allowedGrades = new Set(gradeIds);
    const { data: clsRows } = await supabase
      .from("classes")
      .select("id, grade_id")
      .in("id", billing.class_ids);
    if ((clsRows ?? []).length !== billing.class_ids.length) {
      return { error: "אחת הכיתות שנבחרו אינה תקינה" };
    }
    if ((clsRows ?? []).some((c) => !allowedGrades.has(c.grade_id))) {
      return { error: "כל הכיתות חייבות להיות מתוך השכבות שנבחרו" };
    }
  }

  const { data: assignment, error } = await supabase
    .from("teacher_teaching_assignments")
    .insert({
      teacher_id: teacherId,
      academic_year_id: yearId,
      subject,
      billing_type: billing.billing_type,
      grade_id: gradeId,
      class_id: billing.class_id,
      track_id: billing.track_id,
      specialization_id: billing.specialization_id,
      for_psychology: billing.for_psychology,
    })
    .select(
      "id, subject, billing_type, grade_id, class_id, track_id, specialization_id, for_psychology"
    )
    .single();

  if (error || !assignment) {
    return { error: error?.message ?? "יצירת שיבוץ הוראה נכשלה" };
  }

  return assignment;
}

export async function createTeachingAssignmentAction(formData: FormData) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const result = await insertTeachingAssignmentFromForm(supabase, formData);
  if ("error" in result) return result;
  revalidatePath("/teachers");
  revalidatePath("/lessons");
  return { success: true };
}

async function maybeDeleteUnusedFlexibleRange(
  supabase: Awaited<ReturnType<typeof createClient>>,
  rangeId: string | null | undefined
) {
  if (!rangeId) return;
  const { data: range } = await supabase
    .from("activity_ranges")
    .select("id, range_type")
    .eq("id", rangeId)
    .maybeSingle();
  if (!isFlexibleActivityRange(range)) return;
  const { count } = await supabase
    .from("lessons")
    .select("id", { count: "exact", head: true })
    .eq("activity_range_id", rangeId);
  if ((count ?? 0) > 0) return;
  await supabase.from("activity_ranges").delete().eq("id", rangeId);
}

async function resolveOrCreateFlexibleRange(
  supabase: Awaited<ReturnType<typeof createClient>>,
  startDate: string,
  endDate: string,
  yearId: string
) {
  const { data: existing } = await supabase
    .from("activity_ranges")
    .select("id")
    .eq("range_type", "flexible")
    .eq("start_date", startDate)
    .eq("end_date", endDate)
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id;

  const name =
    startDate === endDate
      ? `גמיש · ${formatHebrewDate(startDate)}`
      : `גמיש · ${formatHebrewDate(startDate)} – ${formatHebrewDate(endDate)}`;
  const { data: created, error } = await supabase
    .from("activity_ranges")
    .insert({
      academic_year_id: yearId,
      name,
      start_date: startDate,
      end_date: endDate,
      range_type: "flexible",
    })
    .select("id")
    .single();
  if (error || !created) {
    const msg = error?.message ?? "";
    if (msg.toLowerCase().includes("range_type") || msg.toLowerCase().includes("check")) {
      return {
        error: "יש להריץ ב-Supabase את הקובץ supabase/patches/021_flexible_activity_range.sql",
      };
    }
    return { error: "יצירת טווח גמיש נכשלה" };
  }
  return created.id;
}

async function resolveLessonActivityRangeId(
  supabase: Awaited<ReturnType<typeof createClient>>,
  formData: FormData,
  yearId: string
) {
  const raw = String(formData.get("activity_range_id") ?? "").trim();
  if (raw === FLEXIBLE_RANGE_FORM_VALUE) {
    const start = requireIsoDate(formData.get("flexible_start_date"), "תחילת הטווח הגמיש");
    if (isError(start)) return start;
    const endRaw = String(formData.get("flexible_end_date") ?? "").trim();
    const end = requireIsoDate(endRaw || start, "סיום הטווח הגמיש");
    if (isError(end)) return end;
    if (end < start) {
      return { error: "תאריך הסיום חייב להיות באותו יום או אחרי תאריך ההתחלה" };
    }
    return resolveOrCreateFlexibleRange(supabase, start, end, yearId);
  }
  return requireId(raw, "טווח פעילות");
}

async function buildLessonPayload(formData: FormData) {
  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const ruleId = requireId(formData.get("attendance_rule_id"), "כלל נוכחות");
  if (isError(ruleId)) return ruleId;

  const slots = parseWeeklySlotsFromFormData(formData);
  if ("error" in slots) return slots;
  const first = primarySlot(slots);
  const repeatRaw = Number(formData.get("repeat_every_weeks") ?? "1");
  const repeatEveryWeeks: 1 | 2 = repeatRaw === 2 ? 2 : 1;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const rangeId = await resolveLessonActivityRangeId(supabase, formData, yearId);
  if (isError(rangeId)) return rangeId;

  const lessonName = requireText(
    formData.get("lesson_name") || formData.get("subject"),
    "שם שיעור"
  );
  if (isError(lessonName)) return lessonName;

  const subjectName = String(
    formData.get("subject_name") ?? formData.get("new_subject_name") ?? ""
  ).trim();
  const subjectResolved = await resolveOrCreateSubject(
    supabase,
    yearId,
    String(formData.get("subject_id") ?? ""),
    subjectName || lessonName
  );
  if ("error" in subjectResolved) return subjectResolved;

  let teachingId = String(formData.get("teacher_teaching_assignment_id") ?? "").trim();
  let teaching: {
    subject: string;
    billing_type: string;
    grade_id: string | null;
    class_id: string | null;
    track_id: string | null;
    specialization_id: string | null;
    for_psychology: boolean;
  };

  if (teachingId) {
    const { data, error: teachingError } = await supabase
      .from("teacher_teaching_assignments")
      .select(
        "subject, billing_type, grade_id, class_id, track_id, specialization_id, for_psychology"
      )
      .eq("id", teachingId)
      .single();
    if (teachingError || !data) {
      return { error: "שיבוץ ההוראה שנבחר אינו תקין" };
    }
    teaching = data;
  } else {
    const created = await insertTeachingAssignmentFromForm(supabase, formData);
    if ("error" in created) return created;
    teachingId = created.id;
    teaching = created;
  }

  if (!teaching.billing_type) {
    return { error: "חסר סוג שיעור (חובה/התמחות)" };
  }

  const audienceKind = audienceKindFromForm(formData);
  const billingFromForm = parseLessonBilling(formData);
  // Named-only lessons have no catalog audience; grade may be null.
  let gradeId = teaching.grade_id as string | null;
  if (!gradeId && teaching.class_id) {
    const { data: cls } = await supabase
      .from("classes")
      .select("grade_id")
      .eq("id", teaching.class_id)
      .maybeSingle();
    gradeId = cls?.grade_id ?? null;
  }
  if (audienceKind !== "named" && "error" in billingFromForm) return billingFromForm;
  const catalogBilling = audienceKind === "named" || "error" in billingFromForm ? null : billingFromForm;
  const formGrades = parseLessonGradeIds(formData);
  const formGradeId = !("error" in formGrades) && formGrades[0] ? formGrades[0] : null;
  if (!formGradeId && !gradeId && audienceKind !== "named") {
    return { error: "חסרה שכבה לשיעור" };
  }

  const forPsychology =
    audienceKind === "psychology"
      ? true
      : audienceKind === "named"
        ? false
        : Boolean(catalogBilling?.for_psychology);

  return {
    academic_year_id: yearId,
    teacher_teaching_assignment_id: teachingId,
    subject_id: subjectResolved.id,
    subject: lessonName,
    grade_id: audienceKind === "named" ? null : (formGradeId ?? gradeId),
    class_id: audienceKind === "named" ? null : (catalogBilling?.class_id ?? null),
    track_id: audienceKind === "named" ? null : (catalogBilling?.track_id ?? null),
    specialization_id:
      audienceKind === "named" ? null : (catalogBilling?.specialization_id ?? null),
    billing_type:
      audienceKind === "named"
        ? ("mandatory" as const)
        : (catalogBilling?.billing_type ??
          (teaching.billing_type as "mandatory" | "specialization")),
    for_psychology: forPsychology,
    audience_kind:
      audienceKind === "named"
        ? ("named" as const)
        : audienceKind === "psychology"
          ? ("psychology" as const)
          : ("catalog" as const),
    day_of_week: first.dayOfWeek,
    lesson_number: first.lessonNumber,
    period_count: first.periodCount,
    repeat_every_weeks: repeatEveryWeeks,
    activity_range_id: rangeId,
    attendance_rule_id: ruleId,
    weekly_slots: slots,
  };
}

async function replaceLessonWeeklySlots(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lessonId: string,
  slots: WeeklySlot[]
) {
  const { error: clearError } = await supabase
    .from("lesson_weekly_slots")
    .delete()
    .eq("lesson_id", lessonId);
  if (clearError) {
    if (/lesson_weekly_slots|schema cache|PGRST205|42P01/i.test(clearError.message)) {
      return {
        error:
          "חסרה טבלת מפגשים שבועיים במסד — הריצי את supabase/patches/023_lesson_weekly_slots.sql",
      };
    }
    return { error: hebrewDbError(clearError, "עדכון מפגשי השבוע נכשל. לא נשמר.") };
  }
  if (slots.length === 0) return { success: true as const };
  const { error: insertError } = await supabase.from("lesson_weekly_slots").insert(
    slots.map((slot) => ({
      lesson_id: lessonId,
      day_of_week: slot.dayOfWeek,
      lesson_number: slot.lessonNumber,
      period_count: slot.periodCount,
    }))
  );
  if (insertError) {
    return { error: hebrewDbError(insertError, "שמירת מפגשי השבוע נכשלה. לא נשמר.") };
  }
  return { success: true as const };
}

function lessonAudienceRows(
  lessonId: string,
  gradeId: string | null,
  formData: FormData
): Array<{
  lesson_id: string;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
}> | { error: string } {
  if (audienceKindFromForm(formData) === "named") return [];

  const billing = parseLessonBilling(formData);
  const gradeIdsParsed = parseLessonGradeIds(formData);
  if ("error" in billing) return billing;
  if ("error" in gradeIdsParsed) return gradeIdsParsed;
  const gradeIdsForAudience =
    gradeIdsParsed.length > 0 ? gradeIdsParsed : gradeId ? [gradeId] : [];
  if (gradeIdsForAudience.length === 0) {
    return { error: "יש לבחור לפחות שכבה אחת" };
  }
  return [
    ...gradeIdsForAudience.map((grade_id) => ({
      lesson_id: lessonId,
      grade_id,
      class_id: null as string | null,
      track_id: null as string | null,
      specialization_id: null as string | null,
    })),
    ...billing.class_ids.map((class_id) => ({
      lesson_id: lessonId,
      grade_id: null as string | null,
      class_id,
      track_id: null as string | null,
      specialization_id: null as string | null,
    })),
    ...billing.track_ids.map((track_id) => ({
      lesson_id: lessonId,
      grade_id: null as string | null,
      class_id: null as string | null,
      track_id,
      specialization_id: null as string | null,
    })),
    ...billing.specialization_ids.map((specialization_id) => ({
      lesson_id: lessonId,
      grade_id: null as string | null,
      class_id: null as string | null,
      track_id: null as string | null,
      specialization_id,
    })),
  ];
}

function revalidateLessonPaths() {
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/teachers");
  revalidatePath("/settings");
  revalidatePath("/timetable");
  revalidatePath("/reports");
  revalidatePath("/makeup");
}

async function rollbackFailedLessonCreate(
  supabase: Awaited<ReturnType<typeof createClient>>,
  opts: { lessonId?: string; assignmentId?: string; removeAssignment?: boolean }
) {
  if (opts.lessonId) {
    await supabase.from("lessons").delete().eq("id", opts.lessonId);
  }
  if (opts.removeAssignment && opts.assignmentId) {
    await supabase
      .from("teacher_teaching_assignments")
      .delete()
      .eq("id", opts.assignmentId);
  }
}

export async function createLessonAction(formData: FormData) {
  const payload = await buildLessonPayload(formData);
  if ("error" in payload) return payload;

  const { weekly_slots: weeklySlots, ...lessonInsert } = payload;
  const isNewAssignment = !String(formData.get("teacher_teaching_assignment_id") ?? "").trim();
  const assignmentId = payload.teacher_teaching_assignment_id;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  let { data: lesson, error } = await supabase
    .from("lessons")
    .insert(lessonInsert)
    .select("id")
    .single();
  if (
    error &&
    /audience_kind|schema cache|PGRST204|42703/i.test(`${error.message ?? ""} ${error.code ?? ""}`)
  ) {
    const { audience_kind: _kind, ...withoutKind } = lessonInsert as typeof lessonInsert & {
      audience_kind?: string;
    };
    ({ data: lesson, error } = await supabase
      .from("lessons")
      .insert(withoutKind)
      .select("id")
      .single());
  }
  if (error || !lesson) {
    await rollbackFailedLessonCreate(supabase, {
      assignmentId,
      removeAssignment: isNewAssignment,
    });
    if (error && /audience_kind/i.test(`${error.message ?? ""} ${error.details ?? ""}`)) {
      return {
        error:
          "חסרה במסד העמודה audience_kind. הריצי ב-Supabase את supabase/patches/039_lesson_audience_kind.sql ואז רענני את הדף.",
      };
    }
    return { error: hebrewDbError(error, "יצירת שיעור נכשלה. לא נשמר.") };
  }

  const slotsResult = await replaceLessonWeeklySlots(supabase, lesson.id, weeklySlots);
  if ("error" in slotsResult) {
    await rollbackFailedLessonCreate(supabase, {
      lessonId: lesson.id,
      assignmentId,
      removeAssignment: isNewAssignment,
    });
    return slotsResult;
  }

  const audienceRows = lessonAudienceRows(lesson.id, payload.grade_id, formData);
  if ("error" in audienceRows) {
    await rollbackFailedLessonCreate(supabase, {
      lessonId: lesson.id,
      assignmentId,
      removeAssignment: isNewAssignment,
    });
    return audienceRows;
  }
  if (audienceRows.length > 0) {
    const { error: audienceError } = await supabase.from("lesson_audience").insert(audienceRows);
    if (audienceError) {
      await rollbackFailedLessonCreate(supabase, {
        lessonId: lesson.id,
        assignmentId,
        removeAssignment: isNewAssignment,
      });
      return { error: hebrewDbError(audienceError, "שמירת קהל היעד של השיעור נכשלה. לא נשמר.") };
    }
  }

  try {
    await generateLessonOccurrences(lesson.id);
  } catch (e) {
    await rollbackFailedLessonCreate(supabase, {
      lessonId: lesson.id,
      assignmentId,
      removeAssignment: isNewAssignment,
    });
    return {
      error: hebrewDbError(
        { message: e instanceof Error ? e.message : "" },
        "פתיחת מופעי השיעור נכשלה. השיעור לא נשמר."
      ),
    };
  }

  const audienceKind = audienceKindFromForm(formData);
  const namedIds = formData
    .getAll("named_student_ids")
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (audienceKind === "named" && namedIds.length === 0) {
    await rollbackFailedLessonCreate(supabase, {
      lessonId: lesson.id,
      assignmentId,
      removeAssignment: isNewAssignment,
    });
    return { error: "יש לבחור לפחות תלמידה אחת לשיעור" };
  }

  // Catalog/psychology audience gets automatic links; named-only is manual roster only.
  if (audienceKind !== "named") {
    await autoAssignStudentsToLesson(lesson.id, payload.academic_year_id, undefined, supabase);
  } else {
    await closeOpenAutomaticAssignmentsForLesson(lesson.id, supabase);
  }

  const named = await assignNamedStudentsToLesson(
    supabase,
    lesson.id,
    payload.academic_year_id,
    formData
  );
  if (named.error) {
    await rollbackFailedLessonCreate(supabase, {
      lessonId: lesson.id,
      assignmentId,
      removeAssignment: isNewAssignment,
    });
    return { error: named.error };
  }
  if (audienceKind === "named" && named.assigned === 0) {
    await rollbackFailedLessonCreate(supabase, {
      lessonId: lesson.id,
      assignmentId,
      removeAssignment: isNewAssignment,
    });
    return { error: "לא שויכה אף תלמידה לשיעור. בדקי את הרשימה ונסי שוב." };
  }

  revalidateLessonPaths();
  return { success: true };
}

/** Explicit student list from the lesson form (in addition to audience auto-assign). */
async function assignNamedStudentsToLesson(
  supabase: ActionSupabase,
  lessonId: string,
  academicYearId: string,
  formData: FormData
): Promise<{ error?: string; assigned: number }> {
  const rawIds = formData
    .getAll("named_student_ids")
    .map((v) => String(v).trim())
    .filter(Boolean);
  const studentIds = [...new Set(rawIds)];
  if (studentIds.length === 0) return { assigned: 0 };

  for (const studentId of studentIds) {
    const id = requireUuid(studentId, "תלמידה");
    if (isError(id)) return { error: "יש לבחור תלמידות מהרשימה", assigned: 0 };
  }

  const { data: rangeRow } = await supabase
    .from("lessons")
    .select("activity_ranges(start_date)")
    .eq("id", lessonId)
    .maybeSingle();
  const rawRange = rangeRow?.activity_ranges as unknown;
  const range = (Array.isArray(rawRange) ? rawRange[0] : rawRange) as {
    start_date?: string;
  } | null;
  const startDate = (range?.start_date ?? todayIso()).slice(0, 10);

  const { data: placements, error: placementError } = await supabase
    .from("student_assignments")
    .select("student_id")
    .eq("academic_year_id", academicYearId)
    .in("student_id", studentIds)
    .is("end_date", null);
  if (placementError) {
    return { error: hebrewDbError(placementError, "שיוך התלמידות לשיעור נכשל"), assigned: 0 };
  }
  const active = new Set((placements ?? []).map((p) => p.student_id));
  const missing = studentIds.filter((id) => !active.has(id));
  if (missing.length > 0) {
    return {
      error: "חלק מהתלמידות שנבחרו אין להן שיבוץ פעיל בשנה הזו. בדקי את הרשימה ונסי שוב.",
      assigned: 0,
    };
  }

  let assigned = 0;
  for (const studentId of studentIds) {
    const { error: clearExclusionError } = await supabase
      .from("student_lesson_exclusions")
      .delete()
      .eq("student_id", studentId)
      .eq("lesson_id", lessonId);
    if (
      clearExclusionError &&
      !/student_lesson_exclusions|schema cache|PGRST205|42P01/i.test(clearExclusionError.message)
    ) {
      return { error: hebrewDbError(clearExclusionError, "שיוך התלמידות לשיעור נכשל"), assigned };
    }

    const { data: existingRows, error: existingError } = await supabase
      .from("student_lesson_assignments")
      .select("id, start_date, end_date")
      .eq("student_id", studentId)
      .eq("lesson_id", lessonId);
    if (existingError) {
      return { error: hebrewDbError(existingError, "שיוך התלמידות לשיעור נכשל"), assigned };
    }

    const overlapping = (existingRows ?? []).filter((row) => {
      const start = String(row.start_date).slice(0, 10);
      const end = row.end_date ? String(row.end_date).slice(0, 10) : "9999-12-31";
      return start <= "9999-12-31" && startDate <= end;
    });
    if (overlapping.length > 0) {
      const open = overlapping.find((row) => !row.end_date);
      if (open) {
        const openStart = String(open.start_date).slice(0, 10);
        const patch: { assignment_type: "manual"; start_date?: string } = {
          assignment_type: "manual",
        };
        if (startDate < openStart) patch.start_date = startDate;
        const { error } = await supabase
          .from("student_lesson_assignments")
          .update(patch)
          .eq("id", open.id);
        if (error) return { error: hebrewDbError(error, "שיוך התלמידות לשיעור נכשל"), assigned };
        assigned += 1;
        continue;
      }
      const closed = overlapping[0];
      const { error } = await supabase
        .from("student_lesson_assignments")
        .update({
          end_date: null,
          start_date:
            startDate < String(closed.start_date).slice(0, 10)
              ? startDate
              : String(closed.start_date).slice(0, 10),
          assignment_type: "manual",
        })
        .eq("id", closed.id);
      if (error) return { error: hebrewDbError(error, "שיוך התלמידות לשיעור נכשל"), assigned };
      assigned += 1;
      continue;
    }

    const { error } = await supabase.from("student_lesson_assignments").insert({
      student_id: studentId,
      lesson_id: lessonId,
      assignment_type: "manual",
      start_date: startDate,
      end_date: null,
    });
    if (error) return { error: hebrewDbError(error, "שיוך התלמידות לשיעור נכשל"), assigned };
    assigned += 1;
  }

  return { assigned };
}

function idKey(ids: Array<string | null | undefined>): string {
  return [...new Set(ids.filter((id): id is string => Boolean(id)))].sort().join(",");
}

function scheduleKey(slots: WeeklySlot[], repeatEveryWeeks: number): string {
  const body = slots
    .map((slot) => `${slot.dayOfWeek}:${slot.lessonNumber}:${slot.periodCount}`)
    .join(",");
  return `${repeatEveryWeeks === 2 ? 2 : 1}|${body}`;
}

/**
 * With attendance saved, a slot may move to another weekday or gain hours.
 * Its start hour stays, its span is not shortened, and it is not removed.
 * Extra weekdays may be added. Frequency stays.
 */
function scheduleAddsOnly(
  stored: WeeklySlot[],
  next: WeeklySlot[],
  storedRepeat: number,
  nextRepeat: number
): boolean {
  if ((storedRepeat === 2 ? 2 : 1) !== (nextRepeat === 2 ? 2 : 1)) return false;
  const used = new Set<number>();
  for (const old of stored) {
    const idx = next.findIndex(
      (slot, index) =>
        !used.has(index) &&
        slot.lessonNumber === old.lessonNumber &&
        slot.periodCount >= old.periodCount
    );
    if (idx < 0) return false;
    used.add(idx);
  }
  return true;
}

/** A longer span on a day that was already marked keeps the same marks on the new hours. */
async function copyMarksOntoAddedHours(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lessonId: string,
  stored: WeeklySlot[],
  next: WeeklySlot[]
): Promise<{ error: string } | { copied: number }> {
  const used = new Set<number>();
  const growth: { oldHours: number[]; newHours: number[] }[] = [];
  for (const old of stored) {
    const sameDay = next.findIndex(
      (slot, index) =>
        !used.has(index) &&
        slot.dayOfWeek === old.dayOfWeek &&
        slot.lessonNumber === old.lessonNumber &&
        slot.periodCount >= old.periodCount
    );
    const idx =
      sameDay >= 0
        ? sameDay
        : next.findIndex(
            (slot, index) =>
              !used.has(index) &&
              slot.lessonNumber === old.lessonNumber &&
              slot.periodCount >= old.periodCount
          );
    if (idx < 0) continue;
    used.add(idx);
    const oldHours = occupiedLessonNumbers(old.lessonNumber, old.periodCount);
    const nextHours = occupiedLessonNumbers(next[idx].lessonNumber, next[idx].periodCount);
    const added = nextHours.filter((hour) => !oldHours.includes(hour));
    if (added.length > 0) growth.push({ oldHours, newHours: added });
  }
  if (growth.length === 0) return { copied: 0 };

  const occs = await selectAllRows<{
    id: string;
    occurrence_date: string;
    lesson_number: number | null;
    status: string;
  }>((from, to) =>
    supabase
      .from("lesson_occurrences")
      .select("id, occurrence_date, lesson_number, status")
      .eq("lesson_id", lessonId)
      .neq("status", "cancelled")
      .order("occurrence_date")
      .order("lesson_number")
      .range(from, to)
  );
  if ("error" in occs) {
    return { error: "השעות החדשות נוצרו, אבל העתקת הסימונים נכשלה." };
  }

  const byKey = new Map<string, string>();
  for (const row of occs.rows) {
    if (row.lesson_number == null) continue;
    byKey.set(`${String(row.occurrence_date).slice(0, 10)}|${row.lesson_number}`, row.id);
  }

  const dates = [...new Set(occs.rows.map((row) => String(row.occurrence_date).slice(0, 10)))];
  const sourceIds = new Set<string>();
  const plans: { date: string; oldHours: number[]; newHours: number[] }[] = [];
  for (const date of dates) {
    for (const item of growth) {
      const hasSource = item.oldHours.some((hour) => byKey.has(`${date}|${hour}`));
      const hasTarget = item.newHours.some((hour) => byKey.has(`${date}|${hour}`));
      if (!hasSource || !hasTarget) continue;
      for (const hour of item.oldHours) {
        const id = byKey.get(`${date}|${hour}`);
        if (id) sourceIds.add(id);
      }
      plans.push({ date, oldHours: item.oldHours, newHours: item.newHours });
    }
  }
  if (plans.length === 0) return { copied: 0 };

  type Mark = {
    student_id: string;
    lesson_occurrence_id: string;
    status: AttendanceStatus;
    reason: string | null;
  };
  const sourceMarks: Mark[] = [];
  for (const chunk of chunkIds([...sourceIds])) {
    const page = await selectAllRows<Mark>((from, to) =>
      supabase
        .from("attendance")
        .select("student_id, lesson_occurrence_id, status, reason")
        .in("lesson_occurrence_id", chunk)
        .order("student_id")
        .order("lesson_occurrence_id")
        .range(from, to)
    );
    if ("error" in page) {
      return { error: "השעות החדשות נוצרו, אבל העתקת הסימונים נכשלה." };
    }
    sourceMarks.push(...page.rows);
  }

  const marksBySource = new Map<string, Mark[]>();
  for (const mark of sourceMarks) {
    const list = marksBySource.get(mark.lesson_occurrence_id) ?? [];
    list.push(mark);
    marksBySource.set(mark.lesson_occurrence_id, list);
  }

  const targetIds = new Set<string>();
  const copies: { sourceId: string; targetIds: string[] }[] = [];
  for (const plan of plans) {
    const sourceId = plan.oldHours
      .map((hour) => byKey.get(`${plan.date}|${hour}`))
      .find((id) => id && (marksBySource.get(id)?.length ?? 0) > 0);
    if (!sourceId) continue;
    const targets = plan.newHours
      .map((hour) => byKey.get(`${plan.date}|${hour}`))
      .filter((id): id is string => Boolean(id));
    if (targets.length === 0) continue;
    for (const id of targets) targetIds.add(id);
    copies.push({ sourceId, targetIds: targets });
  }
  if (copies.length === 0) return { copied: 0 };

  const already = new Set<string>();
  for (const chunk of chunkIds([...targetIds])) {
    const page = await selectAllRows<{ student_id: string; lesson_occurrence_id: string }>(
      (from, to) =>
        supabase
          .from("attendance")
          .select("student_id, lesson_occurrence_id")
          .in("lesson_occurrence_id", chunk)
          .order("student_id")
          .order("lesson_occurrence_id")
          .range(from, to)
    );
    if ("error" in page) {
      return { error: "השעות החדשות נוצרו, אבל העתקת הסימונים נכשלה." };
    }
    for (const row of page.rows) already.add(`${row.student_id}::${row.lesson_occurrence_id}`);
  }

  const records: Mark[] = [];
  for (const copy of copies) {
    for (const mark of marksBySource.get(copy.sourceId) ?? []) {
      if (mark.status !== "present" && mark.status !== "absent" && mark.status !== "late") continue;
      for (const targetId of copy.targetIds) {
        const key = `${mark.student_id}::${targetId}`;
        if (already.has(key)) continue;
        already.add(key);
        records.push({
          student_id: mark.student_id,
          lesson_occurrence_id: targetId,
          status: mark.status,
          reason: mark.status === "absent" ? mark.reason : null,
        });
      }
    }
  }
  if (records.length === 0) return { copied: 0 };

  const written = await writeAttendanceRecords(supabase, records);
  if ("error" in written) return written;
  if (written.written !== records.length) {
    return { error: "לא כל הסימונים הועתקו לשעות החדשות." };
  }

  const touched = [...new Set(records.map((row) => row.lesson_occurrence_id))];
  for (let i = 0; i < touched.length; i += 8) {
    await Promise.all(touched.slice(i, i + 8).map((id) => tryMarkOccurrenceComplete(supabase, id)));
  }
  return { copied: written.written };
}

async function markedOccurrenceDates(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lessonId: string
): Promise<string[]> {
  const rows = await fetchMarkedOccurrencesForLessons(supabase, [lessonId]);
  return [...new Set(rows.map((row) => row.occurrence_date.slice(0, 10)))].sort();
}

async function requestedRangeBounds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  formData: FormData
): Promise<{ start: string; end: string } | { error: string }> {
  const raw = String(formData.get("activity_range_id") ?? "").trim();
  if (raw === FLEXIBLE_RANGE_FORM_VALUE) {
    const start = requireIsoDate(formData.get("flexible_start_date"), "תחילת הטווח הגמיש");
    if (isError(start)) return start;
    const endRaw = String(formData.get("flexible_end_date") ?? "").trim();
    const end = requireIsoDate(endRaw || start, "סיום הטווח הגמיש");
    if (isError(end)) return end;
    if (end < start) {
      return { error: "תאריך הסיום חייב להיות באותו יום או אחרי תאריך ההתחלה" };
    }
    return { start, end };
  }
  const rangeId = requireId(raw, "טווח פעילות");
  if (isError(rangeId)) return rangeId;
  const { data, error } = await supabase
    .from("activity_ranges")
    .select("start_date, end_date")
    .eq("id", rangeId)
    .maybeSingle();
  if (error || !data?.start_date || !data.end_date) return { error: "טווח הפעילות לא נמצא" };
  return { start: data.start_date.slice(0, 10), end: data.end_date.slice(0, 10) };
}

export async function narrowLessonToClassAction(lessonId: string, classId: string) {
  const lid = requireId(lessonId, "שיעור");
  if (isError(lid)) return lid;
  const cid = requireId(classId, "כיתה");
  if (isError(cid)) return cid;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };

  const result = await narrowWholeGradeLessonToClass(actionAuth.supabase, lid, cid);
  if (result.error) return { error: result.error };

  revalidateLessonPaths();
  revalidatePath("/");
  return { success: true as const, closed: result.closed };
}

export async function updateLessonAction(formData: FormData) {
  const lessonId = requireId(formData.get("lesson_id"), "שיעור");
  if (isError(lessonId)) return lessonId;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: existing, error: loadError } = await supabase
    .from("lessons")
    .select(
      "id, academic_year_id, teacher_teaching_assignment_id, activity_range_id, grade_id, class_id, track_id, specialization_id, billing_type, for_psychology, audience_kind, day_of_week, lesson_number, period_count, repeat_every_weeks"
    )
    .eq("id", lessonId)
    .maybeSingle();
  if (loadError) return { error: "טעינת השיעור נכשלה" };
  if (!existing) return { error: "השיעור לא נמצא" };

  formData.set("teacher_teaching_assignment_id", existing.teacher_teaching_assignment_id);

  const teacherId = requireId(formData.get("teacher_id"), "מורה");
  if (isError(teacherId)) return teacherId;
  const lessonName = requireText(
    formData.get("lesson_name") || formData.get("subject"),
    "שם שיעור"
  );
  if (isError(lessonName)) return lessonName;
  const audienceKind = audienceKindFromForm(formData);
  const namedIdsForUpdate = formData
    .getAll("named_student_ids")
    .map((v) => String(v).trim())
    .filter(Boolean);
  if (audienceKind === "named" && namedIdsForUpdate.length === 0) {
    return { error: "יש לבחור לפחות תלמידה אחת לשיעור" };
  }
  const billing =
    audienceKind === "named"
      ? {
          billing_type: "mandatory" as const,
          class_id: null,
          track_id: null,
          specialization_id: null,
          class_ids: [] as string[],
          track_ids: [] as string[],
          specialization_ids: [] as string[],
          for_psychology: false,
          whole_grade: false,
        }
      : parseLessonBilling(formData);
  if ("error" in billing) return billing;
  const gradeIds = parseLessonGradeIds(formData);
  if ("error" in gradeIds) return gradeIds;
  const formSlots = parseWeeklySlotsFromFormData(formData);
  if ("error" in formSlots) return formSlots;
  const formRepeat = Number(formData.get("repeat_every_weeks") ?? "1") === 2 ? 2 : 1;
  const bounds = await requestedRangeBounds(supabase, formData);
  if ("error" in bounds) return bounds;

  const [{ data: audienceRows, error: audienceLoadError }, { data: slotRows, error: slotLoadError }, { data: oldRange }, markedDates] =
    await Promise.all([
      supabase
        .from("lesson_audience")
        .select("grade_id, class_id, track_id, specialization_id")
        .eq("lesson_id", lessonId),
      supabase
        .from("lesson_weekly_slots")
        .select("day_of_week, lesson_number, period_count")
        .eq("lesson_id", lessonId),
      existing.activity_range_id
        ? supabase
            .from("activity_ranges")
            .select("start_date")
            .eq("id", existing.activity_range_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      markedOccurrenceDates(supabase, lessonId),
    ]);
  if (audienceLoadError) return { error: "טעינת פרטי השיעור נכשלה" };
  if (
    slotLoadError &&
    !/lesson_weekly_slots|schema cache|PGRST205|42P01/i.test(slotLoadError.message ?? "")
  ) {
    return { error: "טעינת פרטי השיעור נכשלה" };
  }

  const hasMarks = markedDates.length > 0;
  const storedSlots = slotsFromLessonAndRows(existing, slotRows ?? []);
  const audienceChanged =
    existing.billing_type !== billing.billing_type ||
    Boolean(existing.for_psychology) !== billing.for_psychology ||
    (existing.audience_kind ?? null) !== audienceKind ||
    idKey([existing.grade_id, ...(audienceRows ?? []).map((row) => row.grade_id)]) !==
      idKey(gradeIds) ||
    idKey([existing.class_id, ...(audienceRows ?? []).map((row) => row.class_id)]) !==
      idKey(billing.class_ids) ||
    idKey([existing.track_id, ...(audienceRows ?? []).map((row) => row.track_id)]) !==
      idKey(billing.track_ids) ||
    idKey([
      existing.specialization_id,
      ...(audienceRows ?? []).map((row) => row.specialization_id),
    ]) !== idKey(billing.specialization_ids);
  const storedRepeat = existing.repeat_every_weeks === 2 ? 2 : 1;
  const scheduleChanged = scheduleKey(storedSlots, storedRepeat) !== scheduleKey(formSlots, formRepeat);
  const scheduleAdded = scheduleAddsOnly(storedSlots, formSlots, storedRepeat, formRepeat);
  const outsideMarks = markedDates.filter((date) => date < bounds.start || date > bounds.end);

  // Audience may change even with marks: marks stay; auto-links that no longer match are closed.
  if (hasMarks && scheduleChanged && !scheduleAdded) {
    return {
      error:
        "אי אפשר לשנות שעת התחלה, לקצר שעות, להסיר מפגש או לשנות תדירות כל עוד יש נוכחות. אפשר לשנות יום, להוסיף יום או שעות, וגם להאריך את טווח הפעילות. הסימונים שכבר נשמרו נשארים.",
    };
  }
  if (outsideMarks.length > 0) {
    const shown = outsideMarks.slice(0, 8).map((date) => formatHebrewDate(date)).join(", ");
    return {
      error: `אי אפשר לשנות לטווח הזה כי יש נוכחות במפגשים מחוץ לו: ${shown}. הטווח החדש חייב לכלול כל מפגש שכבר סומן.`,
    };
  }
  const dayMoves = hasMarks ? plannedDayMoves(storedSlots, formSlots) : [];
  if (dayMoves.length > 0) {
    const ready = await preflightMarkedDayMoves(supabase, lessonId, dayMoves);
    if (ready.error) return { error: ready.error };
  }

  const payload = await buildLessonPayload(formData);
  if ("error" in payload) return payload;

  const { error: ttaError } = await supabase
    .from("teacher_teaching_assignments")
    .update(
      !hasMarks || audienceChanged
        ? {
            teacher_id: teacherId,
            subject: lessonName,
            billing_type: billing.billing_type,
            grade_id: gradeIds[0] ?? null,
            class_id: audienceKind === "named" ? null : billing.class_id,
            track_id: audienceKind === "named" ? null : billing.track_id,
            specialization_id: audienceKind === "named" ? null : billing.specialization_id,
            for_psychology: audienceKind === "psychology" ? true : billing.for_psychology,
          }
        : { teacher_id: teacherId, subject: lessonName }
    )
    .eq("id", existing.teacher_teaching_assignment_id);
  if (ttaError) return { error: hebrewDbError(ttaError, "עדכון שיבוץ ההוראה נכשל. לא נשמר.") };

  const lessonUpdate = hasMarks
    ? {
        subject_id: payload.subject_id,
        subject: payload.subject,
        activity_range_id: payload.activity_range_id,
        attendance_rule_id: payload.attendance_rule_id,
        audience_kind: payload.audience_kind,
        ...(scheduleChanged && scheduleAdded
          ? {
              day_of_week: payload.day_of_week,
              lesson_number: payload.lesson_number,
              period_count: payload.period_count,
              repeat_every_weeks: payload.repeat_every_weeks,
            }
          : {}),
        ...(audienceChanged
          ? {
              grade_id: payload.grade_id,
              class_id: payload.class_id,
              track_id: payload.track_id,
              specialization_id: payload.specialization_id,
              billing_type: payload.billing_type,
              for_psychology: payload.for_psychology,
            }
          : {}),
      }
    : {
        subject_id: payload.subject_id,
        subject: payload.subject,
        grade_id: payload.grade_id,
        class_id: payload.class_id,
        track_id: payload.track_id,
        specialization_id: payload.specialization_id,
        billing_type: payload.billing_type,
        for_psychology: payload.for_psychology,
        audience_kind: payload.audience_kind,
        day_of_week: payload.day_of_week,
        lesson_number: payload.lesson_number,
        period_count: payload.period_count,
        repeat_every_weeks: payload.repeat_every_weeks,
        activity_range_id: payload.activity_range_id,
        attendance_rule_id: payload.attendance_rule_id,
      };
  let { error: updateError } = await supabase
    .from("lessons")
    .update(lessonUpdate)
    .eq("id", lessonId);
  if (
    updateError &&
    /audience_kind|PGRST204|42703/i.test(`${updateError.message ?? ""} ${updateError.code ?? ""}`)
  ) {
    const { audience_kind: _kind, ...withoutKind } = lessonUpdate as typeof lessonUpdate & {
      audience_kind?: string;
    };
    ({ error: updateError } = await supabase
      .from("lessons")
      .update(withoutKind)
      .eq("id", lessonId));
    if (updateError && /audience_kind/i.test(updateError.message ?? "")) {
      return {
        error:
          "חסרה במסד העמודה audience_kind. הריצי ב-Supabase את supabase/patches/039_lesson_audience_kind.sql ואז רענני את הדף.",
      };
    }
  }
  if (updateError) {
    if (/repeat_every_weeks/i.test(updateError.message ?? "")) {
      return {
        error:
          "חסרה במסד העמודה של תדירות השיעור. הריצי ב-Supabase את supabase/patches/024_lesson_number_13_and_fortnightly.sql ואז רענני את הדף.",
      };
    }
    if (/audience_kind/i.test(updateError.message ?? "")) {
      return {
        error:
          "חסרה במסד העמודה audience_kind. הריצי ב-Supabase את supabase/patches/039_lesson_audience_kind.sql ואז רענני את הדף.",
      };
    }
    return { error: hebrewDbError(updateError, "עדכון השיעור נכשל. לא נשמר.") };
  }

  if (!hasMarks || (scheduleChanged && scheduleAdded)) {
    const slotsResult = await replaceLessonWeeklySlots(
      supabase,
      lessonId,
      payload.weekly_slots
    );
    if ("error" in slotsResult) return slotsResult;
  }

  if (!hasMarks || audienceChanged) {
    const { error: clearAudienceError } = await supabase
      .from("lesson_audience")
      .delete()
      .eq("lesson_id", lessonId);
    if (clearAudienceError) return { error: "עדכון קהל היעד נכשל" };

    const nextAudience = lessonAudienceRows(lessonId, payload.grade_id, formData);
    if ("error" in nextAudience) return nextAudience;
    if (nextAudience.length > 0) {
      const { error: audienceError } = await supabase.from("lesson_audience").insert(nextAudience);
      if (audienceError) {
        return { error: hebrewDbError(audienceError, "עדכון קהל היעד נכשל. לא נשמר.") };
      }
    }
  }

  if (dayMoves.length > 0) {
    const moved = await moveMarkedMeetingsForDayChange(supabase, lessonId, dayMoves);
    if (moved.error) return { error: moved.error };
  }

  try {
    await syncLessonOccurrences(lessonId, supabase, { keepMarked: hasMarks });
  } catch (e) {
    return {
      error: hebrewDbError(
        { message: e instanceof Error ? e.message : "" },
        "עדכון מופעי השיעור נכשל. השיעור לא נשמר כמו שביקשת."
      ),
    };
  }

  if (hasMarks && scheduleChanged && scheduleAdded) {
    const copied = await copyMarksOntoAddedHours(supabase, lessonId, storedSlots, formSlots);
    if ("error" in copied) return { error: copied.error };
  }

  const oldStart = oldRange?.start_date?.slice(0, 10) ?? "";
  const rangeStartChanged = oldStart !== bounds.start;
  try {
    if (audienceKind === "named") {
      // Drop whole-grade automatic leftovers so the count is only the named roster.
      await closeOpenAutomaticAssignmentsForLesson(lessonId, supabase);
    } else if (!hasMarks || rangeStartChanged || audienceChanged) {
      await refreshAutomaticAssignmentsForLesson(lessonId, payload.academic_year_id, supabase);
    }
    const covered = await coverOpenLessonLinksFromEarliestOccurrence(supabase, lessonId);
    if (covered.error) return { error: covered.error };
  } catch (e) {
    return {
      error: hebrewDbError(
        { message: e instanceof Error ? e.message : "" },
        "עדכון שיוכי התלמידות נכשל. לא נשמר."
      ),
    };
  }

  const named = await assignNamedStudentsToLesson(
    supabase,
    lessonId,
    payload.academic_year_id,
    formData
  );
  if (named.error) return { error: named.error };

  if (existing.activity_range_id && existing.activity_range_id !== payload.activity_range_id) {
    await maybeDeleteUnusedFlexibleRange(supabase, existing.activity_range_id);
  }

  // Name / day / hour edits change what the attendance shell shows — drop the read cache.
  bustAttendanceShellCache();
  revalidateLessonPaths();
  return { success: true };
}

export async function deleteLessonAction(id: string) {
  const lessonId = requireId(id, "שיעור");
  if (isError(lessonId)) return lessonId;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: existing, error: loadError } = await supabase
    .from("lessons")
    .select("id, teacher_teaching_assignment_id, activity_range_id")
    .eq("id", lessonId)
    .maybeSingle();
  if (loadError) return { error: "טעינת השיעור נכשלה" };
  if (!existing) return { error: "השיעור לא נמצא" };

  const teachingId = existing.teacher_teaching_assignment_id;

  const { error } = await supabase.from("lessons").delete().eq("id", lessonId);
  if (error) return { error: "מחיקת השיעור נכשלה" };

  await maybeDeleteUnusedFlexibleRange(supabase, existing.activity_range_id);

  if (teachingId) {
    const { count } = await supabase
      .from("lessons")
      .select("id", { count: "exact", head: true })
      .eq("teacher_teaching_assignment_id", teachingId);
    if ((count ?? 0) === 0) {
      await supabase.from("teacher_teaching_assignments").delete().eq("id", teachingId);
    }
  }

  revalidateLessonPaths();
  return { success: true };
}

const MAX_BULK_LESSONS = 400;

function uniqueLessonIds(ids: string[]): { ids: string[] } | { error: string } {
  if (!Array.isArray(ids) || ids.length === 0) return { error: "לא נבחרו שיעורים" };
  if (ids.length > MAX_BULK_LESSONS) {
    return { error: `אפשר לבחור עד ${MAX_BULK_LESSONS} שיעורים בבת אחת` };
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of ids) {
    const parsed = requireUuid(typeof raw === "string" ? raw : "", "שיעור");
    if (isError(parsed)) return { error: "אחד השיעורים שנבחרו אינו תקין" };
    if (seen.has(parsed)) continue;
    seen.add(parsed);
    unique.push(parsed);
  }
  if (unique.length === 0) return { error: "לא נבחרו שיעורים" };
  return { ids: unique };
}

/** Delete lesson templates. Occurrences and their attendance go with them. Students stay. */
export async function deleteLessonsAction(ids: string[]) {
  const parsed = uniqueLessonIds(ids);
  if ("error" in parsed) return parsed;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const existing: {
    id: string;
    teacher_teaching_assignment_id: string | null;
    activity_range_id: string | null;
  }[] = [];
  for (const chunk of chunkIds(parsed.ids, 40)) {
    const { data, error } = await supabase
      .from("lessons")
      .select("id, teacher_teaching_assignment_id, activity_range_id")
      .in("id", chunk);
    if (error) return { error: "טעינת השיעורים נכשלה. לא נמחק כלום." };
    existing.push(...(data ?? []));
  }
  if (existing.length !== parsed.ids.length) {
    return { error: "חלק מהשיעורים לא נמצאו. לא נמחק כלום." };
  }

  let deleted = 0;
  for (const chunk of chunkIds(existing.map((row) => row.id), 40)) {
    const { data, error } = await supabase.from("lessons").delete().in("id", chunk).select("id");
    if (error || (data?.length ?? 0) !== chunk.length) {
      deleted += data?.length ?? 0;
      return {
        error:
          deleted === 0
            ? "מחיקת השיעורים נכשלה. לא נמחק כלום."
            : `נמחקו ${deleted} מתוך ${existing.length} שיעורים, ואז המחיקה נעצרה. רענני את הרשימה לפני ניסיון נוסף.`,
      };
    }
    deleted += data?.length ?? 0;
  }

  const rangeIds = [
    ...new Set(existing.map((row) => row.activity_range_id).filter((id): id is string => Boolean(id))),
  ];
  for (const rangeId of rangeIds) {
    await maybeDeleteUnusedFlexibleRange(supabase, rangeId);
  }

  const teachingIds = [
    ...new Set(
      existing
        .map((row) => row.teacher_teaching_assignment_id)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  for (const teachingId of teachingIds) {
    const { count, error } = await supabase
      .from("lessons")
      .select("id", { count: "exact", head: true })
      .eq("teacher_teaching_assignment_id", teachingId);
    if (error) {
      return {
        error: `השיעורים נמחקו (${deleted}), אבל ניקוי שיבוץ הוראה ריק נכשל. רענני את הרשימה.`,
      };
    }
    if ((count ?? 0) === 0) {
      const { error: deleteError } = await supabase
        .from("teacher_teaching_assignments")
        .delete()
        .eq("id", teachingId);
      if (deleteError) {
        return {
          error: `השיעורים נמחקו (${deleted}), אבל ניקוי שיבוץ הוראה ריק נכשל. רענני את הרשימה.`,
        };
      }
    }
  }

  revalidateLessonPaths();
  revalidatePath("/");
  return { success: true as const, deleted };
}

/** Cancel every meeting of the chosen lessons on one calendar date. Templates and marks stay. */
export async function cancelLessonMeetingsOnDateAction(ids: string[], dateRaw: string) {
  const parsed = uniqueLessonIds(ids);
  if ("error" in parsed) return parsed;
  const date = requireIsoDate(dateRaw, "תאריך");
  if (isError(date)) return date;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const rows: { id: string; lesson_id: string; status: string }[] = [];
  for (const chunk of chunkIds(parsed.ids, 40)) {
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await supabase
        .from("lesson_occurrences")
        .select("id, lesson_id, status")
        .in("lesson_id", chunk)
        .eq("occurrence_date", date)
        .order("id")
        .range(from, from + 999);
      if (error) return { error: "טעינת המפגשים נכשלה. לא בוטל כלום." };
      const batch = data ?? [];
      rows.push(...batch);
      if (batch.length < 1000) break;
    }
  }

  const lessonsWithMeeting = new Set(rows.map((row) => row.lesson_id));
  const lessonsWithoutMeeting = parsed.ids.filter((id) => !lessonsWithMeeting.has(id)).length;
  const alreadyCancelled = rows.filter((row) => row.status === "cancelled").length;
  const openIds = rows.filter((row) => row.status !== "cancelled").map((row) => row.id);

  if (openIds.length === 0) {
    if (alreadyCancelled > 0 && lessonsWithoutMeeting === 0) {
      return {
        success: true as const,
        cancelled: 0,
        alreadyCancelled,
        lessonsWithoutMeeting: 0,
      };
    }
    return { error: "אין מפגשים פתוחים בתאריך הזה לשיעורים שסומנו." };
  }

  let cancelled = 0;
  for (const chunk of chunkIds(openIds, 80)) {
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .update({ status: "cancelled", gap_handling: null })
      .in("id", chunk)
      .select("id");
    if (error || (data?.length ?? 0) !== chunk.length) {
      cancelled += data?.length ?? 0;
      return {
        error:
          cancelled === 0
            ? "ביטול המפגשים נכשל. לא בוטל כלום."
            : `בוטלו ${cancelled} מתוך ${openIds.length} מפגשים, ואז הפעולה נעצרה. רענני לפני ניסיון נוסף.`,
      };
    }
    cancelled += data?.length ?? 0;
  }

  revalidateLessonPaths();
  revalidatePath("/");
  return {
    success: true as const,
    cancelled,
    alreadyCancelled,
    lessonsWithoutMeeting,
  };
}

/** Restore every cancelled meeting of the chosen lessons on one calendar date. Marks stay. */
export async function restoreLessonMeetingsOnDateAction(ids: string[], dateRaw: string) {
  const parsed = uniqueLessonIds(ids);
  if ("error" in parsed) return parsed;
  const date = requireIsoDate(dateRaw, "תאריך");
  if (isError(date)) return date;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const rows: { id: string; lesson_id: string; status: string }[] = [];
  for (const chunk of chunkIds(parsed.ids, 40)) {
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await supabase
        .from("lesson_occurrences")
        .select("id, lesson_id, status")
        .in("lesson_id", chunk)
        .eq("occurrence_date", date)
        .order("id")
        .range(from, from + 999);
      if (error) return { error: "טעינת המפגשים נכשלה. לא הוחזר כלום." };
      const batch = data ?? [];
      rows.push(...batch);
      if (batch.length < 1000) break;
    }
  }

  const cancelledIds = rows.filter((row) => row.status === "cancelled").map((row) => row.id);
  if (cancelledIds.length === 0) {
    return { error: "אין מפגשים מבוטלים בתאריך הזה לשיעורים שסומנו." };
  }

  let restored = 0;
  for (const chunk of chunkIds(cancelledIds, 80)) {
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .update({ status: "scheduled", gap_handling: null })
      .in("id", chunk)
      .eq("status", "cancelled")
      .select("id");
    if (error || (data?.length ?? 0) !== chunk.length) {
      restored += data?.length ?? 0;
      return {
        error:
          restored === 0
            ? "החזרת המפגשים נכשלה. לא הוחזר כלום."
            : `הוחזרו ${restored} מתוך ${cancelledIds.length} מפגשים, ואז הפעולה נעצרה. רענני לפני ניסיון נוסף.`,
      };
    }
    restored += data?.length ?? 0;
  }

  revalidateLessonPaths();
  revalidatePath("/");
  return {
    success: true as const,
    restored,
  };
}

export async function generateOccurrencesAction(academicYearId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };

  try {
    const result = await generateLessonOccurrences(undefined, academicYearId, actionAuth.supabase);
    revalidatePath("/lessons");
    return { success: true, result };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function cancelOccurrenceAction(occurrenceId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const id = String(occurrenceId ?? "").trim();
  if (!id) return { error: "חסר מופע" };
  const { data, error } = await supabase
    .from("lesson_occurrences")
    .update({ status: "cancelled", gap_handling: null })
    .eq("id", id)
    .neq("status", "cancelled")
    .select("id");
  if (error) return { error: hebrewDbError(error, "ביטול המפגש נכשל. לא בוטל.") };
  if (!data?.length) return { error: "המפגש כבר בוטל או לא נמצא." };
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/timetable");
  revalidatePath("/");
  return { success: true };
}

export async function restoreCancelledOccurrenceAction(occurrenceId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const id = String(occurrenceId ?? "").trim();
  if (!id) return { error: "חסר מופע" };
  const { error } = await supabase
    .from("lesson_occurrences")
    .update({ status: "scheduled", gap_handling: null })
    .eq("id", id)
    .eq("status", "cancelled");
  if (error) return { error: "לא ניתן להחזיר את המופע" };
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/timetable");
  return { success: true };
}

/** Move this lesson's meetings on one date to another date, including attendance marks. */
export async function moveOccurrenceDateAction(
  lessonIdRaw: string,
  fromDateRaw: string,
  toDateRaw: string
) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const lessonId = requireId(lessonIdRaw, "שיעור");
  if (isError(lessonId)) return lessonId;
  const fromDate = requireIsoDate(fromDateRaw, "תאריך המפגש");
  if (isError(fromDate)) return fromDate;
  const toDate = requireIsoDate(toDateRaw, "תאריך היעד");
  if (isError(toDate)) return toDate;

  const moved = await moveLessonMeetingsToDate(
    actionAuth.supabase,
    lessonId,
    fromDate,
    toDate
  );
  if ("error" in moved) return { error: moved.error };

  const covered = await coverOpenLessonLinksFromEarliestOccurrence(
    actionAuth.supabase,
    lessonId
  );
  if (covered.error) return { error: covered.error };

  bustAttendanceShellCache();
  revalidatePath("/attendance");
  revalidatePath("/lessons");
  revalidatePath("/reports");
  revalidatePath("/timetable");
  revalidatePath("/");
  return {
    success: true as const,
    lessonId,
    date: toDate,
    occurrenceId: moved.occurrenceId,
    moved: moved.moved,
  };
}

export async function createOccurrenceAction(formData: FormData) {
  const lessonId = requireId(formData.get("lesson_id"), "שיעור");
  if (isError(lessonId)) return lessonId;
  const date = requireIsoDate(formData.get("occurrence_date"), "תאריך");
  if (isError(date)) return date;
  return createOccurrenceForLessonAction(lessonId, date);
}

/** Plain-args variant — avoids FormData stalls from modal footer submit. */
export async function createOccurrenceForLessonAction(
  lessonIdRaw: string,
  dateRaw: string,
  periodCountRaw?: number
) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const lessonId = requireId(lessonIdRaw, "שיעור");
  if (isError(lessonId)) return lessonId;
  const date = requireIsoDate(dateRaw, "תאריך");
  if (isError(date)) return date;
  let periodCount: number | undefined;
  if (periodCountRaw != null) {
    const count = Math.floor(Number(periodCountRaw));
    if (!Number.isInteger(count) || count < 1 || count > 13) {
      return { error: "מספר השיעורים ביום חייב להיות בין 1 ל־13. לא נשמר." };
    }
    periodCount = count;
  }

  const { data: lesson, error: lessonError } = await supabase
    .from("lessons")
    .select("id")
    .eq("id", lessonId)
    .maybeSingle();
  if (lessonError || !lesson) return { error: "השיעור לא נמצא" };

  try {
    const created = await addOccurrenceMeetingsForDate(supabase, lessonId, date, periodCount);
    if (!created.occurrenceId || created.saved < 1) {
      return { error: "המפגש לא נשמר במסד. לא נשמר." };
    }
    const covered = await coverOpenLessonLinksFromEarliestOccurrence(supabase, lessonId);
    if (covered.error) return { error: covered.error };
    bustAttendanceShellCache();
    revalidatePath("/attendance");
    revalidatePath("/lessons");
    return {
      success: true as const,
      occurrenceId: created.occurrenceId,
      date,
      saved: created.saved,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "הוספת התאריך נכשלה. לא נשמר.",
    };
  }
}

export async function setOccurrenceGapHandlingAction(
  occurrenceId: string,
  handling: "in_treatment" | "continued"
) {
  try {
    const actionAuth = await createActionClient();
    if ("error" in actionAuth) return { error: actionAuth.error };
    const supabase = actionAuth.supabase;
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .update({ gap_handling: handling })
      .eq("id", occurrenceId)
      .select("id, gap_handling")
      .maybeSingle();
    if (error) return { error: error.message };
    if (!data) {
      return { error: "לא נמצא המופע לעדכון. ייתכן שחסרה עמודת gap_handling במסד — הריצי את supabase/patches/022_occurrence_gap_handling.sql" };
    }
    revalidatePath("/attendance");
    revalidatePath("/");
    return { success: true as const, gapHandling: data.gap_handling as typeof handling };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "עדכון הטיפול בשיעור החסר נכשל" };
  }
}

function occurrenceNoteError(error: { message?: string; code?: string } | null): string {
  const msg = error?.message ?? "";
  if (
    /lesson_occurrence_id|schema cache|PGRST204|PGRST205|attendance_notes_one_target|check constraint|column .* does not exist/i.test(
      msg
    )
  ) {
    return "הערת מופע עדיין לא במסד. ב-Supabase → SQL Editor הריצי את supabase/patches/030_occurrence_notes.sql (בטוח להריץ שוב), ואז רענני. לא נשמר.";
  }
  return hebrewDbError(error, "שמירת ההערה נכשלה. לא נשמר.");
}

function slotNoteError(error: { message?: string; code?: string } | null): string {
  const msg = error?.message ?? "";
  if (
    /slot_date|slot_lesson_number|schema cache|PGRST204|PGRST205|attendance_notes_one_target|check constraint|column .* does not exist/i.test(
      msg
    )
  ) {
    return "הערת יום ושעה עדיין לא במסד. ב-Supabase → SQL Editor הריצי את הקובץ supabase/patches/035_slot_notes.sql (בטוח להריץ שוב), ואז רענני את האתר. לא נשמר.";
  }
  return hebrewDbError(error, "שמירת ההערה נכשלה. לא נשמר.");
}

function lessonOrStudentNoteError(error: { message?: string; code?: string } | null): string {
  const msg = error?.message ?? "";
  if (/attendance_notes_one_target|check constraint|schema cache|PGRST204/i.test(msg)) {
    return "לא נשמר במסד: סוג ההערה לא תואם. רענני ונסי שוב.";
  }
  return hebrewDbError(error, "שמירת ההערה נכשלה. לא נשמר.");
}

export async function upsertAttendanceNoteAction(formData: FormData) {
  const yearId = requireId(formData.get("academic_year_id"), "שנה");
  if (isError(yearId)) return yearId;
  const occurrenceRaw = String(formData.get("lesson_occurrence_id") ?? "").trim();
  const studentId = String(formData.get("student_id") ?? "").trim() || null;
  const lessonId = String(formData.get("lesson_id") ?? "").trim() || null;

  const slotDateRaw = String(formData.get("slot_date") ?? "").trim();
  const slotHourRaw = String(formData.get("slot_lesson_number") ?? "").trim();

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  if (slotDateRaw || slotHourRaw) {
    const slotDate = requireIsoDate(slotDateRaw, "תאריך");
    if (isError(slotDate)) return slotDate;
    const slotHour = Number(slotHourRaw);
    if (!Number.isInteger(slotHour) || slotHour < 1 || slotHour > 19) {
      return { error: "שעת השיעור לא תקינה" };
    }
    const body = String(formData.get("body") ?? "").trim();
    const { data: existing, error: loadError } = await supabase
      .from("attendance_notes")
      .select("id")
      .eq("academic_year_id", yearId)
      .eq("slot_date", slotDate)
      .eq("slot_lesson_number", slotHour)
      .maybeSingle();
    if (loadError) return { error: slotNoteError(loadError) };
    if (!body) {
      if (!existing) {
        revalidatePath("/attendance");
        return { success: true };
      }
      const { error } = await supabase.from("attendance_notes").delete().eq("id", existing.id);
      if (error) return { error: slotNoteError(error) };
      revalidatePath("/attendance");
      return { success: true };
    }
    const row = {
      academic_year_id: yearId,
      student_id: null as string | null,
      lesson_id: null as string | null,
      lesson_occurrence_id: null as string | null,
      slot_date: slotDate,
      slot_lesson_number: slotHour,
      body,
      updated_at: new Date().toISOString(),
    };
    // Do not require RETURNING length — empty representation used to block a successful write.
    if (existing) {
      const { error } = await supabase.from("attendance_notes").update(row).eq("id", existing.id);
      if (error) return { error: slotNoteError(error) };
    } else {
      const { error } = await supabase.from("attendance_notes").insert(row);
      if (error) return { error: slotNoteError(error) };
    }
    revalidatePath("/attendance");
    return { success: true };
  }

  if (occurrenceRaw) {
    const occurrenceId = requireUuid(occurrenceRaw, "מופע");
    if (isError(occurrenceId)) return occurrenceId;
    const body = String(formData.get("body") ?? "").trim();
    const { data: occ, error: occError } = await supabase
      .from("lesson_occurrences")
      .select("id, lessons!inner(academic_year_id)")
      .eq("id", occurrenceId)
      .eq("lessons.academic_year_id", yearId)
      .maybeSingle();
    if (occError || !occ) return { error: "המופע לא נמצא" };

    const { data: existing, error: loadError } = await supabase
      .from("attendance_notes")
      .select("id")
      .eq("lesson_occurrence_id", occurrenceId)
      .maybeSingle();
    if (loadError) return { error: occurrenceNoteError(loadError) };

    if (!body) {
      if (!existing) {
        revalidatePath("/attendance");
        return { success: true };
      }
      const { error } = await supabase.from("attendance_notes").delete().eq("id", existing.id);
      if (error) return { error: occurrenceNoteError(error) };
      revalidatePath("/attendance");
      return { success: true };
    }

    const row = {
      academic_year_id: yearId,
      student_id: null as string | null,
      lesson_id: null as string | null,
      lesson_occurrence_id: occurrenceId,
      slot_date: null as string | null,
      slot_lesson_number: null as number | null,
      body,
      updated_at: new Date().toISOString(),
    };
    if (existing) {
      const { error } = await supabase.from("attendance_notes").update(row).eq("id", existing.id);
      if (error) return { error: occurrenceNoteError(error) };
    } else {
      const { error } = await supabase.from("attendance_notes").insert(row);
      if (error) return { error: occurrenceNoteError(error) };
    }
    revalidatePath("/attendance");
    return { success: true };
  }

  // General note on a whole lesson template, or on one student (not both).
  if (!studentId && !lessonId) return { error: "חסר הקשר להערה" };
  if (studentId && lessonId) return { error: "הערה כללית היא לתלמידה או לשיעור, לא לשניהם" };

  const body = String(formData.get("body") ?? "").trim();
  const targetQuery = studentId
    ? supabase
        .from("attendance_notes")
        .select("id")
        .eq("academic_year_id", yearId)
        .eq("student_id", studentId)
    : supabase
        .from("attendance_notes")
        .select("id")
        .eq("academic_year_id", yearId)
        .eq("lesson_id", lessonId!);
  const { data: existing, error: loadError } = await targetQuery.maybeSingle();
  if (loadError) return { error: lessonOrStudentNoteError(loadError) };

  if (!body) {
    if (!existing) {
      revalidatePath("/attendance");
      return { success: true };
    }
    const { error } = await supabase.from("attendance_notes").delete().eq("id", existing.id);
    if (error) return { error: lessonOrStudentNoteError(error) };
    revalidatePath("/attendance");
    return { success: true };
  }

  const row = {
    academic_year_id: yearId,
    student_id: studentId,
    lesson_id: lessonId,
    lesson_occurrence_id: null as string | null,
    slot_date: null as string | null,
    slot_lesson_number: null as number | null,
    body,
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    const { error } = await supabase.from("attendance_notes").update(row).eq("id", existing.id);
    if (error) return { error: lessonOrStudentNoteError(error) };
  } else {
    const { error } = await supabase.from("attendance_notes").insert(row);
    if (error) return { error: lessonOrStudentNoteError(error) };
  }

  revalidatePath("/attendance");
  return { success: true };
}

export async function upsertMakeupExamAction(formData: FormData) {
  const yearId = requireId(formData.get("academic_year_id"), "שנה");
  if (isError(yearId)) return yearId;
  const studentId = requireId(formData.get("student_id"), "תלמידה");
  if (isError(studentId)) return studentId;
  const lessonId = requireId(formData.get("lesson_id"), "שיעור");
  if (isError(lessonId)) return lessonId;
  const required = parseInt(String(formData.get("required_exams") ?? "1"), 10);
  if (Number.isNaN(required) || required < 1 || required > 4) {
    return { error: "מספר מבחנים חייב להיות בין 1 ל-4" };
  }

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  let subjectId = String(formData.get("subject_id") ?? "").trim();
  if (!subjectId) {
    const { data: lesson } = await supabase
      .from("lessons")
      .select("subject_id")
      .eq("id", lessonId)
      .maybeSingle();
    subjectId = lesson?.subject_id ?? "";
  }
  if (!subjectId) return { error: "לא נמצא מקצוע לשיעור שנבחר" };

  const catalog = await resolveMakeupCatalogIds(supabase, yearId, formData);
  if ("error" in catalog) return catalog;

  const { data: saved, error } = await supabase
    .from("makeup_exams")
    .upsert(
      {
        academic_year_id: yearId,
        student_id: studentId,
        lesson_id: lessonId,
        subject_id: subjectId,
        required_exams: required,
        status: "open",
        ...catalog.fields,
      },
      { onConflict: "student_id,subject_id" }
    )
    .select("id, exam_date_id, exam_price_id")
    .maybeSingle();
  if (error) {
    if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
    return { error: hebrewDbError(error, "לא ניתן לפתוח מבחן השלמה. לא נשמר.") };
  }
  if (!saved?.id) return { error: "מבחן ההשלמה לא נשמר. נסי שוב." };
  if (
    catalog.fields.exam_date_id &&
    saved.exam_date_id !== catalog.fields.exam_date_id
  ) {
    return { error: "המבחן נוצר, אבל תאריך המבחן לא נשמר. עדכני את התאריך בשורה." };
  }
  if (
    catalog.fields.exam_price_id &&
    saved.exam_price_id !== catalog.fields.exam_price_id
  ) {
    return { error: "המבחן נוצר, אבל מחיר המבחן לא נשמר. עדכני את המחיר בשורה." };
  }
  revalidatePath("/makeup");
  return { success: true };
}

export async function createMakeupExamsBatchAction(input: {
  yearId: string;
  studentId?: string;
  classId?: string;
  examDateId?: string;
  examPriceId?: string;
}) {
  const yearId = requireUuid(input.yearId, "שנה");
  if (isError(yearId)) return yearId;
  const studentId = input.studentId ? requireUuid(input.studentId, "תלמידה") : "";
  if (studentId && isError(studentId)) return studentId;
  const classId = input.classId ? requireUuid(input.classId, "כיתה") : "";
  if (classId && isError(classId)) return classId;
  if (!studentId && !classId) return { error: "יש לבחור תלמידה או כיתה." };
  if (studentId && classId) return { error: "בחרי תלמידה או כיתה, לא את שתיהן יחד." };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const catalogFd = new FormData();
  catalogFd.set("exam_date_id", String(input.examDateId ?? "").trim());
  catalogFd.set("exam_price_id", String(input.examPriceId ?? "").trim());
  const catalog = await resolveMakeupCatalogIds(supabase, yearId, catalogFd);
  if ("error" in catalog) return catalog;

  if (classId) {
    const { data: classRow, error: classError } = await supabase
      .from("classes")
      .select("id")
      .eq("id", classId)
      .eq("academic_year_id", yearId)
      .maybeSingle();
    if (classError) return { error: hebrewDbError(classError, "לא ניתן לבדוק את הכיתה. לא נוצר.") };
    if (!classRow?.id) return { error: "הכיתה לא נמצאה בשנה הפעילה. לא נוצר." };
  }

  let yearData: Awaited<ReturnType<typeof loadMakeupYearData>>;
  try {
    yearData = await loadMakeupYearData(supabase, yearId);
  } catch {
    return { error: "לא ניתן לחשב את מבחני ההשלמה. לא נוצר." };
  }
  const existing = await fetchAllPages<{
    student_id: string;
    lesson_id: string | null;
    subject_id: string | null;
  }>((from, to) =>
    supabase
      .from("makeup_exams")
      .select("student_id, lesson_id, subject_id")
      .eq("academic_year_id", yearId)
      .range(from, to)
  );

  const existingKeys = new Set(
    existing.map((row) => {
      const unit = calcUnitForLesson(String(row.lesson_id ?? ""), yearData.poolCatalog.byLesson);
      return `${row.student_id}::${unit.key}`;
    })
  );
  const existingSubjectKeys = new Set(
    existing.map((row) => `${row.student_id}::${row.subject_id}`)
  );

  const targetStudentIds = new Set<string>();
  if (studentId) {
    if (!yearData.students.some((s) => s.id === studentId)) {
      return { error: "התלמידה לא נמצאה. לא נוצר." };
    }
    targetStudentIds.add(studentId);
  } else {
    for (const student of yearData.students) {
      if (yearData.currentClassIdByStudent.get(student.id) === classId) {
        targetStudentIds.add(student.id);
      }
    }
    if (targetStudentIds.size === 0) {
      return { error: "אין תלמידות פעילות בכיתה שנבחרה. לא נוצר." };
    }
  }

  let skippedBlocked = 0;
  let skippedExisting = 0;
  const planned: Array<{
    academic_year_id: string;
    student_id: string;
    lesson_id: string;
    subject_id: string;
    required_exams: number;
    status: "open";
    exam_date_id?: string | null;
    exam_price_id?: string | null;
  }> = [];
  const plannedSubjectKeys = new Set<string>();

  for (const stat of yearData.stats) {
    if (!targetStudentIds.has(stat.studentId)) continue;
    const alreadyOpen =
      existingKeys.has(`${stat.studentId}::${stat.unitKey}`) ||
      (Boolean(stat.subjectId) && existingSubjectKeys.has(`${stat.studentId}::${stat.subjectId}`));
    if (stat.tier === "blocked") {
      skippedBlocked += 1;
      continue;
    }
    if (stat.tier !== "tier1" && stat.tier !== "tier2") continue;
    if (stat.requiredExams < 1) continue;
    if (alreadyOpen) {
      skippedExisting += 1;
      continue;
    }
    if (!stat.subjectId) {
      return { error: "לא נמצא מקצוע לאחד השיעורים. לא נוצר." };
    }
    const subjectKey = `${stat.studentId}::${stat.subjectId}`;
    if (plannedSubjectKeys.has(subjectKey)) continue;
    plannedSubjectKeys.add(subjectKey);
    planned.push({
      academic_year_id: yearId,
      student_id: stat.studentId,
      lesson_id: stat.lessonId,
      subject_id: stat.subjectId,
      required_exams: stat.requiredExams,
      status: "open",
      ...catalog.fields,
    });
  }

  if (planned.length === 0) {
    return {
      error:
        skippedBlocked > 0
          ? `אין מבחנים ליצירה. ${skippedBlocked} שיעורים מעל 60% נשארים לפנייה להנהלה.`
          : "אין מבחני השלמה ליצירה בבחירה הזו.",
    };
  }

  let created = 0;
  let skippedRace = 0;
  for (let i = 0; i < planned.length; i += 80) {
    const chunk = planned.slice(i, i + 80);
    const { data: saved, error } = await supabase
      .from("makeup_exams")
      .insert(chunk)
      .select("id, student_id, subject_id, exam_date_id, exam_price_id");
    if (error) {
      if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
      if (error.code === "23505") {
        for (const row of chunk) {
          const { data: one, error: oneError } = await supabase
            .from("makeup_exams")
            .insert(row)
            .select("id, exam_date_id, exam_price_id")
            .maybeSingle();
          if (oneError) {
            if (oneError.code === "23505") {
              skippedRace += 1;
              skippedExisting += 1;
              continue;
            }
            revalidatePath("/makeup");
            return { error: hebrewDbError(oneError, "לא ניתן לפתוח את כל מבחני ההשלמה. חלק לא נשמרו.") };
          }
          if (!one?.id) {
            revalidatePath("/makeup");
            return { error: "מבחן השלמה לא נשמר. בדקי את הרשימה ונסי שוב." };
          }
          if (catalog.fields.exam_date_id && one.exam_date_id !== catalog.fields.exam_date_id) {
            revalidatePath("/makeup");
            return { error: "חלק מהמבחנים נוצרו, אבל תאריך המבחן לא נשמר. בדקי את הרשימה." };
          }
          if (catalog.fields.exam_price_id && one.exam_price_id !== catalog.fields.exam_price_id) {
            revalidatePath("/makeup");
            return { error: "חלק מהמבחנים נוצרו, אבל מחיר המבחן לא נשמר. בדקי את הרשימה." };
          }
          created += 1;
        }
        continue;
      }
      revalidatePath("/makeup");
      return { error: hebrewDbError(error, "לא ניתן לפתוח את מבחני ההשלמה. לא נשמר.") };
    }
    const savedRows = saved ?? [];
    if (savedRows.length !== chunk.length) {
      revalidatePath("/makeup");
      return {
        error: `נשמרו ${created + savedRows.length} מתוך ${planned.length} מבחנים. בדקי את הרשימה.`,
      };
    }
    for (const row of savedRows) {
      if (catalog.fields.exam_date_id && row.exam_date_id !== catalog.fields.exam_date_id) {
        revalidatePath("/makeup");
        return { error: "המבחנים נוצרו, אבל תאריך המבחן לא נשמר. בדקי את הרשימה." };
      }
      if (catalog.fields.exam_price_id && row.exam_price_id !== catalog.fields.exam_price_id) {
        revalidatePath("/makeup");
        return { error: "המבחנים נוצרו, אבל מחיר המבחן לא נשמר. בדקי את הרשימה." };
      }
    }
    created += savedRows.length;
  }

  if (created + skippedRace !== planned.length) {
    revalidatePath("/makeup");
    return {
      error: `נוצרו ${created} מתוך ${planned.length} מבחנים. בדקי את הרשימה ונסי שוב.`,
    };
  }
  if (created === 0) {
    return { error: "לא נוצר אף מבחן. ייתכן שכבר קיימים מבחנים לבחירה הזו." };
  }

  revalidatePath("/makeup");
  return {
    success: true,
    created,
    skippedExisting,
    skippedBlocked,
    planned: planned.length,
  };
}

export async function deleteMakeupExamAction(id: string) {
  const examId = requireUuid(id, "מבחן השלמה");
  if (isError(examId)) return examId;
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { data: before, error: loadError } = await supabase
    .from("makeup_exams")
    .select("id")
    .eq("id", examId)
    .maybeSingle();
  if (loadError) return { error: hebrewDbError(loadError, "לא ניתן לבדוק את מבחן ההשלמה. לא נמחק.") };
  if (!before?.id) return { error: "מבחן ההשלמה לא נמצא. לא נמחק." };

  const { error } = await supabase.from("makeup_exams").delete().eq("id", examId);
  if (error) return { error: hebrewDbError(error, "לא ניתן למחוק את מבחן ההשלמה. לא נמחק.") };

  const { data: after, error: checkError } = await supabase
    .from("makeup_exams")
    .select("id")
    .eq("id", examId)
    .maybeSingle();
  if (checkError) return { error: hebrewDbError(checkError, "המחיקה רצה, אבל לא ניתן לוודא שהשורה ירדה. רענני את הרשימה.") };
  if (after?.id) return { error: "מבחן ההשלמה עדיין ברשימה. לא נמחק." };

  revalidatePath("/makeup");
  return { success: true };
}

export async function updateMakeupExamAction(id: string, formData: FormData) {
  const completed = parseInt(String(formData.get("completed_exams") ?? "0"), 10);
  const required = parseInt(String(formData.get("required_exams") ?? "1"), 10);
  const status = String(formData.get("status") ?? "open");
  if (!["open", "done", "blocked"].includes(status)) return { error: "סטטוס לא תקין" };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: existing, error: loadError } = await supabase
    .from("makeup_exams")
    .select("id, academic_year_id")
    .eq("id", id)
    .maybeSingle();
  if (loadError) return { error: hebrewDbError(loadError, "לא ניתן לטעון את מבחן ההשלמה") };
  if (!existing?.id) return { error: "מבחן ההשלמה לא נמצא. לא נשמר." };

  const catalog = await resolveMakeupCatalogIds(supabase, existing.academic_year_id, formData);
  if ("error" in catalog) return catalog;

  const { data: saved, error } = await supabase
    .from("makeup_exams")
    .update({
      completed_exams: Number.isNaN(completed) ? 0 : completed,
      required_exams: Number.isNaN(required) ? 1 : required,
      status,
      notes: String(formData.get("notes") ?? "").trim() || null,
      ...catalog.fields,
    })
    .eq("id", id)
    .select("id, exam_date_id, exam_price_id")
    .maybeSingle();
  if (error) {
    if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
    return { error: hebrewDbError(error, "לא ניתן לעדכן את מבחן ההשלמה. לא נשמר.") };
  }
  if (!saved?.id) return { error: "העדכון לא נשמר. רענני את הרשימה ונסי שוב." };
  if (
    "exam_date_id" in catalog.fields &&
    (saved.exam_date_id ?? null) !== (catalog.fields.exam_date_id ?? null)
  ) {
    return { error: "המבחן עודכן, אבל תאריך המבחן לא נשמר. נסי שוב." };
  }
  if (
    "exam_price_id" in catalog.fields &&
    (saved.exam_price_id ?? null) !== (catalog.fields.exam_price_id ?? null)
  ) {
    return { error: "המבחן עודכן, אבל מחיר המבחן לא נשמר. נסי שוב." };
  }
  revalidatePath("/makeup");
  return { success: true };
}

async function resolveMakeupCatalogIds(
  supabase: Awaited<ReturnType<typeof createClient>>,
  yearId: string,
  formData: FormData
): Promise<
  | { error: string }
  | { fields: { exam_date_id?: string | null; exam_price_id?: string | null } }
> {
  const hasDateField = formData.has("exam_date_id");
  const hasPriceField = formData.has("exam_price_id");
  if (!hasDateField && !hasPriceField) return { fields: {} };

  const fields: { exam_date_id?: string | null; exam_price_id?: string | null } = {};

  if (hasDateField) {
    const dateId = optionalUuid(formData.get("exam_date_id"), "תאריך מבחן");
    if (dateId && typeof dateId === "object") return dateId;
    if (dateId) {
      const { data, error } = await supabase
        .from("makeup_exam_dates")
        .select("id")
        .eq("id", dateId)
        .eq("academic_year_id", yearId)
        .maybeSingle();
      if (error) {
        if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
        return { error: hebrewDbError(error, "לא ניתן לבדוק את תאריך המבחן") };
      }
      if (!data?.id) return { error: "תאריך המבחן שנבחר לא קיים בהגדרות. לא נשמר." };
    }
    fields.exam_date_id = dateId;
  }

  if (hasPriceField) {
    const priceId = optionalUuid(formData.get("exam_price_id"), "מחיר מבחן");
    if (priceId && typeof priceId === "object") return priceId;
    if (priceId) {
      const { data, error } = await supabase
        .from("makeup_exam_prices")
        .select("id")
        .eq("id", priceId)
        .eq("academic_year_id", yearId)
        .maybeSingle();
      if (error) {
        if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
        return { error: hebrewDbError(error, "לא ניתן לבדוק את מחיר המבחן") };
      }
      if (!data?.id) return { error: "מחיר המבחן שנבחר לא קיים בהגדרות. לא נשמר." };
    }
    fields.exam_price_id = priceId;
  }

  return { fields };
}

export async function createMakeupExamDateAction(formData: FormData) {
  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const examDate = requireIsoDate(formData.get("exam_date"), "תאריך מבחן");
  if (isError(examDate)) return examDate;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase.from("makeup_exam_dates").insert({
    academic_year_id: yearId,
    exam_date: examDate,
  });
  if (error) {
    if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
    return { error: hebrewDbError(error, "לא ניתן לשמור את תאריך המבחן. לא נשמר.") };
  }
  revalidatePath("/settings");
  revalidatePath("/makeup");
  return { success: true };
}

export async function updateMakeupExamDateAction(id: string, formData: FormData) {
  const examDate = requireIsoDate(formData.get("exam_date"), "תאריך מבחן");
  if (isError(examDate)) return examDate;
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("makeup_exam_dates")
    .update({ exam_date: examDate })
    .eq("id", id);
  if (error) {
    if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
    return { error: hebrewDbError(error, "לא ניתן לעדכן את תאריך המבחן. לא נשמר.") };
  }
  revalidatePath("/settings");
  revalidatePath("/makeup");
  return { success: true };
}

export async function deleteMakeupExamDateAction(id: string) {
  return deleteEntityWithChecks(
    "makeup_exam_dates",
    id,
    [{ table: "makeup_exams", column: "exam_date_id" }],
    "תאריך מבחן השלמה"
  );
}

export async function createMakeupExamPriceAction(formData: FormData) {
  const yearId = requireId(formData.get("academic_year_id"), "שנה אקדמית");
  if (isError(yearId)) return yearId;
  const amount = parseMakeupPrice(String(formData.get("amount") ?? ""));
  if (typeof amount !== "number") return amount;

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase.from("makeup_exam_prices").insert({
    academic_year_id: yearId,
    amount,
  });
  if (error) {
    if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
    return { error: hebrewDbError(error, "לא ניתן לשמור את מחיר המבחן. לא נשמר.") };
  }
  revalidatePath("/settings");
  revalidatePath("/makeup");
  return { success: true };
}

export async function updateMakeupExamPriceAction(id: string, formData: FormData) {
  const amount = parseMakeupPrice(String(formData.get("amount") ?? ""));
  if (typeof amount !== "number") return amount;
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("makeup_exam_prices")
    .update({ amount })
    .eq("id", id);
  if (error) {
    if (isMissingMakeupCatalog(error)) return { error: MAKEUP_CATALOG_PATCH };
    return { error: hebrewDbError(error, "לא ניתן לעדכן את מחיר המבחן. לא נשמר.") };
  }
  revalidatePath("/settings");
  revalidatePath("/makeup");
  return { success: true };
}

export async function deleteMakeupExamPriceAction(id: string) {
  return deleteEntityWithChecks(
    "makeup_exam_prices",
    id,
    [{ table: "makeup_exams", column: "exam_price_id" }],
    "מחיר מבחן השלמה"
  );
}

export async function completeOccurrenceAction(occurrenceId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("lesson_occurrences")
    .update({ status: "completed" })
    .eq("id", occurrenceId);
  if (error) return { error: error.message };
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/");
  return { success: true };
}

export async function restoreOccurrenceAction(occurrenceId: string) {
  return restoreOccurrencesAction([occurrenceId]);
}

/** Reopen completed occurrences so attendance can be finished or corrected. Existing marks are kept. */
export async function restoreOccurrencesAction(occurrenceIds: string[]) {
  const ids = [...new Set(occurrenceIds.map((id) => String(id ?? "").trim()).filter(Boolean))];
  if (ids.length === 0) return { error: "חסר מופע" };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase
    .from("lesson_occurrences")
    .update({ status: "scheduled", gap_handling: null })
    .in("id", ids)
    .eq("status", "completed");
  if (error) return { error: "לא ניתן להחזיר את השיעור לעריכה" };
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/");
  return { success: true };
}

/** Clear marks for these occurrences and return them to not-yet-filled. The lesson and the occurrence stay. */
export async function resetOccurrenceAttendanceAction(occurrenceIds: string[]) {
  const ids = [
    ...new Set(
      occurrenceIds
        .map((id) => requireUuid(id, "מופע"))
        .filter((id): id is string => typeof id === "string")
    ),
  ];
  if (ids.length === 0) return { error: "חסר מופע" };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: occs, error: loadError } = await supabase
    .from("lesson_occurrences")
    .select("id, status")
    .in("id", ids);
  if (loadError || !occs?.length) return { error: "לא נמצא המופע" };

  const resetIds = occs.filter((row) => row.status !== "cancelled").map((row) => row.id);
  if (resetIds.length === 0) {
    return { error: "שיעור שלא התקיים לא מתאפס מכאן. אפשר להחזירו ללוח." };
  }

  const { count: planned, error: countError } = await supabase
    .from("attendance")
    .select("id", { count: "exact", head: true })
    .in("lesson_occurrence_id", resetIds);
  if (countError) return { error: "לא ניתן לאפס את הנוכחות" };

  const { error: deleteError, count: cleared } = await supabase
    .from("attendance")
    .delete({ count: "exact" })
    .in("lesson_occurrence_id", resetIds);
  if (deleteError) return { error: "לא ניתן לאפס את הנוכחות" };
  if (planned != null && cleared != null && cleared !== planned) {
    return { error: "לא כל הסימונים נמחקו. נסי שוב." };
  }

  const { error: statusError } = await supabase
    .from("lesson_occurrences")
    .update({ status: "scheduled", gap_handling: null })
    .in("id", resetIds);
  if (statusError) return { error: "הסימונים נמחקו, אבל לא ניתן לעדכן את מצב השיעור" };

  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/makeup");
  revalidatePath("/students", "layout");
  revalidatePath("/");
  return { success: true as const, cleared: cleared ?? planned ?? 0 };
}

/** Move these meetings to another lesson. Marks stay on the same occurrence ids and then count for the target. */
export async function reassignOccurrenceLessonAction(payload: {
  occurrenceIds: string[];
  targetLessonId: string;
}) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const targetLessonId = requireUuid(payload?.targetLessonId, "שיעור יעד");
  if (isError(targetLessonId)) return { error: "יש לבחור שיעור יעד מהרשימה" };

  const ids = [
    ...new Set(
      (payload?.occurrenceIds ?? [])
        .map((id) => requireUuid(id, "מופע"))
        .filter((id): id is string => typeof id === "string")
    ),
  ];
  if (ids.length === 0) return { error: "חסר מופע" };

  const { data: occs, error: occError } = await supabase
    .from("lesson_occurrences")
    .select("id, lesson_id, occurrence_date, lesson_number, status")
    .in("id", ids);
  if (occError) return { error: hebrewDbError(occError, "לא ניתן לקרוא את המופע") };
  if (!occs?.length || occs.length !== ids.length) {
    return { error: "לא נמצא המופע" };
  }
  if (occs.some((row) => row.status === "cancelled")) {
    return { error: "שיעור שלא התקיים לא מועבר מכאן" };
  }

  const sourceLessonIds = [...new Set(occs.map((row) => row.lesson_id))];
  const { data: sourceLessons, error: sourceError } = await supabase
    .from("lessons")
    .select("id, academic_year_id")
    .in("id", sourceLessonIds);
  if (sourceError || !sourceLessons?.length) {
    return { error: "לא ניתן לקרוא את השיעור של המופע" };
  }
  const yearIds = [...new Set(sourceLessons.map((row) => row.academic_year_id))];
  if (yearIds.length !== 1) {
    return { error: "אפשר להעביר רק מופעים מאותה שנה" };
  }
  const yearId = yearIds[0];

  const { data: target, error: targetError } = await supabase
    .from("lessons")
    .select("id, academic_year_id")
    .eq("id", targetLessonId)
    .maybeSingle();
  if (targetError || !target) return { error: "שיעור היעד לא נמצא" };
  if (target.academic_year_id !== yearId) {
    return { error: "שיעור היעד חייב להיות באותה שנה אקדמית" };
  }

  const toMove = occs.filter((row) => row.lesson_id !== targetLessonId);
  if (toMove.length === 0) {
    return { error: "המופע כבר שייך לשיעור הזה" };
  }

  const dates = [...new Set(toMove.map((row) => String(row.occurrence_date).slice(0, 10)))];
  const { data: existingTarget, error: existError } = await supabase
    .from("lesson_occurrences")
    .select("id, occurrence_date, lesson_number")
    .eq("lesson_id", targetLessonId)
    .in("occurrence_date", dates);
  if (existError) {
    return {
      error: hebrewDbError(
        existError,
        "לא ניתן לבדוק אם לשיעור היעד כבר יש מפגש באותה שעה"
      ),
    };
  }

  const moveIdSet = new Set(toMove.map((row) => row.id));
  const wanted = new Set(
    toMove.map((row) => `${String(row.occurrence_date).slice(0, 10)}::${row.lesson_number}`)
  );
  const clashes = (existingTarget ?? []).filter((row) => {
    if (moveIdSet.has(row.id)) return false;
    return wanted.has(`${String(row.occurrence_date).slice(0, 10)}::${row.lesson_number}`);
  });

  // Common case: target already has an empty generated meeting that day/hour
  // (teacher taught the other subject). Replace the empty clash; never wipe marks.
  async function clearEmptyClashes(
    rows: { id: string; occurrence_date: string; lesson_number: number | null }[]
  ): Promise<{ error?: string }> {
    if (rows.length === 0) return {};
    const clashIds = rows.map((row) => row.id);
    const clashMarked = new Set<string>();
    for (const chunk of chunkIds(clashIds)) {
      const { data: att, error: attError } = await supabase
        .from("attendance")
        .select("lesson_occurrence_id")
        .in("lesson_occurrence_id", chunk);
      if (attError) {
        return {
          error: hebrewDbError(
            attError,
            "לא ניתן לבדוק אם למפגש בשיעור היעד יש נוכחות"
          ),
        };
      }
      for (const row of att ?? []) clashMarked.add(row.lesson_occurrence_id);
    }
    const markedClashes = rows.filter((row) => clashMarked.has(row.id));
    if (markedClashes.length > 0) {
      const hours = [
        ...new Set(
          markedClashes.map((row) =>
            formatLessonHours(row.lesson_number ?? 1, 1)
          )
        ),
      ].join(", ");
      return {
        error: `לשיעור היעד כבר יש מפגש עם סימוני נוכחות באותו תאריך ב${hours}. אפסי קודם את המפגש בשיעור היעד, או בחרי שיעור אחר. לא דורסים סימונים.`,
      };
    }
    for (const chunk of chunkIds(clashIds)) {
      const { error: delError } = await supabase
        .from("lesson_occurrences")
        .delete()
        .in("id", chunk);
      if (delError) {
        return {
          error:
            "לא ניתן לפנות מפגש ריק בשיעור היעד לפני ההעברה. לא הועבר כלום.",
        };
      }
      // Do not trust delete count (often null with PostgREST) — verify rows are gone.
      const { data: stillThere, error: checkError } = await supabase
        .from("lesson_occurrences")
        .select("id")
        .in("id", chunk);
      if (checkError || (stillThere?.length ?? 0) > 0) {
        return {
          error:
            "לא ניתן לפנות מפגש ריק בשיעור היעד לפני ההעברה. לא הועבר כלום.",
        };
      }
    }
    return {};
  }

  const cleared = await clearEmptyClashes(clashes);
  if (cleared.error) return { error: cleared.error };

  const toMoveIds = toMove.map((row) => row.id);

  async function applyMove(): Promise<{ error?: { message?: string; code?: string } }> {
    // is_manual keeps the meeting on the target even when that weekday isn't in its template
    // and so soft-sync / holiday filters do not hide it after the move.
    let { error: updateError } = await supabase
      .from("lesson_occurrences")
      .update({ lesson_id: targetLessonId, is_manual: true, gap_handling: null })
      .in("id", toMoveIds);
    if (
      updateError &&
      /is_manual/i.test(`${updateError.message ?? ""} ${updateError.code ?? ""}`)
    ) {
      ({ error: updateError } = await supabase
        .from("lesson_occurrences")
        .update({ lesson_id: targetLessonId, gap_handling: null })
        .in("id", toMoveIds));
    }
    return { error: updateError ?? undefined };
  }

  // Do not require RETURNING length — empty representation used to report failure
  // after the lesson_id was already updated, so the meeting vanished from both views.
  let moveResult = await applyMove();
  if (moveResult.error?.code === "23505") {
    // Race / missed clash: clear empty target rows once more, then retry move.
    const { data: againTarget } = await supabase
      .from("lesson_occurrences")
      .select("id, occurrence_date, lesson_number")
      .eq("lesson_id", targetLessonId)
      .in("occurrence_date", dates);
    const againClashes = (againTarget ?? []).filter((row) => {
      if (moveIdSet.has(row.id)) return false;
      return wanted.has(`${String(row.occurrence_date).slice(0, 10)}::${row.lesson_number}`);
    });
    const againCleared = await clearEmptyClashes(againClashes);
    if (againCleared.error) return { error: againCleared.error };
    moveResult = await applyMove();
  }
  if (moveResult.error) {
    if (moveResult.error.code === "23505") {
      return {
        error: "לשיעור היעד כבר יש מפגש באותו תאריך ובאותה שעה. לא מעבירים כדי לא לדרוס.",
      };
    }
    return { error: hebrewDbError(moveResult.error, "העברת המופע נכשלה. לא נשמר.") };
  }

  const { data: confirmed, error: confirmError } = await supabase
    .from("lesson_occurrences")
    .select("id, lesson_id")
    .in("id", toMoveIds);
  if (confirmError) {
    // Move may have succeeded — send the user to the target with the same ids.
    bustAttendanceShellCache();
    revalidatePath("/attendance");
    revalidatePath("/lessons");
    revalidatePath("/reports");
    return {
      success: true as const,
      lessonId: targetLessonId,
      occurrenceId: toMoveIds[0],
      assigned: 0,
      notice:
        "ייתכן שהמופע הועבר. רענני וחפשי בשיעור היעד לפי התאריך אם הוא לא נפתח מיד.",
    };
  }
  const movedOk = (confirmed ?? []).filter((row) => row.lesson_id === targetLessonId);
  if (movedOk.length !== toMoveIds.length) {
    return {
      error:
        "לא כל המופעים הועברו לשיעור היעד. רענני ובדקי את שני השיעורים לפי התאריך.",
    };
  }

  const marks: { student_id: string; lesson_occurrence_id: string }[] = [];
  for (const chunk of chunkIds(toMoveIds)) {
    const { data, error } = await supabase
      .from("attendance")
      .select("student_id, lesson_occurrence_id")
      .in("lesson_occurrence_id", chunk);
    if (error) {
      bustAttendanceShellCache();
      revalidatePath("/attendance");
      revalidatePath("/lessons");
      revalidatePath("/reports");
      revalidatePath("/students", "layout");
      return {
        success: true as const,
        lessonId: targetLessonId,
        occurrenceId: toMoveIds[0],
        assigned: 0,
        notice:
          "המופע הועבר לשיעור היעד. לא ניתן היה לשייך תלמידות אוטומטית — הסימונים נשארו.",
      };
    }
    marks.push(...(data ?? []));
  }

  const dateByOcc = new Map(
    toMove.map((row) => [row.id, String(row.occurrence_date).slice(0, 10)])
  );
  const studentDates = new Map<string, Set<string>>();
  for (const mark of marks) {
    const date = dateByOcc.get(mark.lesson_occurrence_id);
    if (!date || !mark.student_id) continue;
    const set = studentDates.get(mark.student_id) ?? new Set<string>();
    set.add(date);
    studentDates.set(mark.student_id, set);
  }

  let assigned = 0;
  const markedStudentIds = [...studentDates.keys()];
  if (markedStudentIds.length > 0) {
    type LinkRow = {
      id: string;
      student_id: string;
      start_date: string;
      end_date: string | null;
    };
    const existing: LinkRow[] = [];
    for (const chunk of chunkIds(markedStudentIds)) {
      const { data, error } = await supabase
        .from("student_lesson_assignments")
        .select("id, student_id, start_date, end_date")
        .eq("lesson_id", targetLessonId)
        .in("student_id", chunk);
      if (error) {
        bustAttendanceShellCache();
        revalidatePath("/attendance");
        revalidatePath("/lessons");
        revalidatePath("/reports");
        revalidatePath("/students", "layout");
        return {
          success: true as const,
          lessonId: targetLessonId,
          occurrenceId: toMoveIds[0],
          assigned: 0,
          notice:
            "המופע הועבר לשיעור היעד, אבל לא ניתן לקרוא שיוכים. הסימונים נשארו — אפשר לשייך ידנית.",
        };
      }
      existing.push(...((data ?? []) as LinkRow[]));
    }

    const existingByStudent = new Map<string, LinkRow[]>();
    for (const row of existing) {
      const list = existingByStudent.get(row.student_id) ?? [];
      list.push(row);
      existingByStudent.set(row.student_id, list);
    }

    const toInsert: Array<{
      student_id: string;
      lesson_id: string;
      assignment_type: "manual";
      start_date: string;
      end_date: string;
    }> = [];
    for (const [studentId, dateSet] of studentDates) {
      const rows = existingByStudent.get(studentId) ?? [];
      for (const date of dateSet) {
        const covered = rows.some((row) => {
          const start = String(row.start_date).slice(0, 10);
          const end = row.end_date ? String(row.end_date).slice(0, 10) : "9999-12-31";
          return start <= date && date <= end;
        });
        if (!covered) {
          toInsert.push({
            student_id: studentId,
            lesson_id: targetLessonId,
            assignment_type: "manual",
            start_date: date,
            end_date: date,
          });
        }
      }
    }

    let assignNotice: string | undefined;
    if (toInsert.length > 0) {
      const { error: insertError } = await supabase
        .from("student_lesson_assignments")
        .insert(toInsert);
      if (insertError) {
        // Meeting already moved — still succeed so the UI lands on the target lesson.
        assignNotice =
          "המופע הועבר לשיעור היעד, אבל לא כל התלמידות שסומנו שויכו אוטומטית. אפשר לשייך ידנית.";
      } else {
        assigned = toInsert.length;
      }
    }

    if (!assignNotice) {
      for (const chunk of chunkIds(markedStudentIds)) {
        const { error: exclusionError } = await supabase
          .from("student_lesson_exclusions")
          .delete()
          .eq("lesson_id", targetLessonId)
          .in("student_id", chunk);
        if (
          exclusionError &&
          !/student_lesson_exclusions|schema cache|PGRST205|42P01/i.test(
            exclusionError.message
          )
        ) {
          assignNotice =
            "המופע הועבר לשיעור היעד, אבל לא ניתן לעדכן חריגה. הסימונים נשארו.";
          break;
        }
      }
    }

    bustAttendanceShellCache();
    revalidatePath("/attendance");
    revalidatePath("/lessons");
    revalidatePath("/reports");
    revalidatePath("/students", "layout");
    return {
      success: true as const,
      lessonId: targetLessonId,
      occurrenceId: toMoveIds[0],
      assigned,
      ...(assignNotice ? { notice: assignNotice } : {}),
    };
  }

  bustAttendanceShellCache();
  revalidatePath("/attendance");
  revalidatePath("/lessons");
  revalidatePath("/reports");
  revalidatePath("/students", "layout");
  return {
    success: true as const,
    lessonId: targetLessonId,
    occurrenceId: toMoveIds[0],
    assigned,
  };
}

/** Clear every non-cancelled meeting of one lesson. The lesson, meetings, and students stay. */
export async function resetLessonAttendanceAction(lessonId: string) {
  const id = requireUuid(lessonId, "שיעור");
  if (isError(id)) return { error: "השיעור לא זוהה" };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const occs: { id: string; status: string }[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .select("id, status")
      .eq("lesson_id", id)
      .range(from, from + 999);
    if (error) return { error: "לא ניתן לטעון את מפגשי השיעור" };
    const batch = data ?? [];
    occs.push(...batch);
    if (batch.length < 1000) break;
  }

  const resetIds = occs.filter((row) => row.status !== "cancelled").map((row) => row.id);
  if (resetIds.length === 0) {
    return { error: "אין מפגשים לאיפוס. שיעור שלא התקיים לא מתאפס מכאן." };
  }

  let planned = 0;
  let cleared = 0;
  for (const chunk of chunkIds(resetIds)) {
    const { count: chunkPlanned, error: countError } = await supabase
      .from("attendance")
      .select("id", { count: "exact", head: true })
      .in("lesson_occurrence_id", chunk);
    if (countError) return { error: "לא ניתן לאפס את הנוכחות" };
    const { error: deleteError, count: chunkCleared } = await supabase
      .from("attendance")
      .delete({ count: "exact" })
      .in("lesson_occurrence_id", chunk);
    if (deleteError) return { error: "לא ניתן לאפס את הנוכחות" };
    if (chunkPlanned != null && chunkCleared != null && chunkCleared !== chunkPlanned) {
      return { error: "לא כל הסימונים נמחקו. נסי שוב." };
    }
    planned += chunkPlanned ?? 0;
    cleared += chunkCleared ?? 0;
  }

  for (const chunk of chunkIds(resetIds)) {
    const { data: updated, error: statusError } = await supabase
      .from("lesson_occurrences")
      .update({ status: "scheduled", gap_handling: null })
      .in("id", chunk)
      .select("id");
    if (statusError || (updated?.length ?? 0) !== chunk.length) {
      return { error: "הסימונים נמחקו, אבל לא ניתן לעדכן את מצב השיעור" };
    }
  }

  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/reports");
  revalidatePath("/makeup");
  revalidatePath("/students", "layout");
  revalidatePath("/");
  return { success: true as const, cleared };
}

// --- Attendance ---

const ATTENDANCE_WRITE_CHUNK = 200;

async function writeAttendanceRecords(
  supabase: Awaited<ReturnType<typeof createClient>>,
  records: Array<{
    student_id: string;
    lesson_occurrence_id: string;
    status: AttendanceStatus;
    reason: string | null;
  }>
): Promise<{ error: string } | { written: number }> {
  if (records.length === 0) return { error: "אין סימונים לשמירה" };

  const seen = new Set<string>();
  const unique: typeof records = [];
  for (const row of records) {
    if (!row.student_id || !row.lesson_occurrence_id) continue;
    if (row.status !== "present" && row.status !== "absent" && row.status !== "late") continue;
    const key = `${row.student_id}::${row.lesson_occurrence_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  if (unique.length === 0) {
    return { error: "הסימון לא נשמר: חסר מפגש או תלמידה. רענני את הדף ונסי שוב." };
  }

  let written = 0;
  for (let i = 0; i < unique.length; i += ATTENDANCE_WRITE_CHUNK) {
    const chunk = unique.slice(i, i + ATTENDANCE_WRITE_CHUNK);
    // Upsert is all-or-nothing per statement. Do not treat empty RETURNING as failure.
    // After a clean upsert, confirm the planned keys exist so a silent miss alerts loudly.
    const { error } = await supabase
      .from("attendance")
      .upsert(chunk, { onConflict: "student_id,lesson_occurrence_id" });
    if (error) {
      const detail = `${error.message ?? ""} ${error.details ?? ""} ${error.hint ?? ""}`.toLowerCase();
      if (detail.includes("attendance_reason") || (error.code === "23514" && detail.includes("reason"))) {
        return {
          error:
            "לא נשמר במסד. הערה חופשית דורשת להריץ supabase/patches/036_absence_reason_text.sql ואז לרענן.",
        };
      }
      if (error.code === "42501" || detail.includes("permission") || detail.includes("row-level")) {
        return { error: "לא נשמר במסד: אין הרשאת כתיבה. התחברי מחדש או בדקי שהחשבון הוא עורכת." };
      }
      if (error.code === "23503" || detail.includes("foreign key")) {
        return { error: "לא נשמר במסד: המפגש או התלמידה לא נמצאו. רענני את הדף." };
      }
      if (error.code === "57014" || detail.includes("timeout") || detail.includes("canceling statement")) {
        return { error: "לא נשמר במסד: המסד לא ענה בזמן. נסי שוב בעוד רגע." };
      }
      return { error: "לא נשמר במסד. נסי שוב. אם זה חוזר — רענני את הדף והתחברי מחדש." };
    }

    const occIds = [...new Set(chunk.map((row) => row.lesson_occurrence_id))];
    const studentIds = [...new Set(chunk.map((row) => row.student_id))];
    const expected = new Set(chunk.map((row) => `${row.student_id}::${row.lesson_occurrence_id}`));
    const { data: verified, error: verifyError } = await supabase
      .from("attendance")
      .select("student_id, lesson_occurrence_id, status")
      .in("lesson_occurrence_id", occIds)
      .in("student_id", studentIds);
    if (verifyError) {
      return {
        error:
          "לא ניתן לאשר שהסימון נשמר במסד. רענני ובדקי אם הסימון באמת שם — אם לא, נסי שוב.",
      };
    }
    const found = new Map(
      (verified ?? []).map((row) => [
        `${row.student_id}::${row.lesson_occurrence_id}`,
        row.status as string,
      ])
    );
    for (const row of chunk) {
      const key = `${row.student_id}::${row.lesson_occurrence_id}`;
      const status = found.get(key);
      if (!status) {
        return {
          error: `לא נשמר במסד: חסרה שורת נוכחות אחרי השמירה. רענני ונסי שוב.`,
        };
      }
      if (status !== row.status) {
        return {
          error: `לא נשמר במסד כמו שסומן (הסטטוס במסד לא תואם). רענני ונסי שוב.`,
        };
      }
    }
    for (const key of expected) {
      if (!found.has(key)) {
        return { error: "לא נשמר במסד במלואו. רענני ונסי שוב." };
      }
    }
    written += chunk.length;
  }
  if (written !== unique.length) {
    return { error: "לא נשמר במסד במלואו. נסי שוב." };
  }
  return { written };
}

async function tryMarkOccurrenceComplete(
  supabase: Awaited<ReturnType<typeof createClient>>,
  occurrenceId: string
) {
  const { data: occ } = await supabase
    .from("lesson_occurrences")
    .select("lesson_id, occurrence_date, status")
    .eq("id", occurrenceId)
    .single();
  if (!occ || occ.status === "cancelled") return;

  const links = await fetchAllPages<{
    student_id: string;
    start_date: string;
    end_date: string | null;
    students: unknown;
  }>((from, to) =>
    supabase
      .from("student_lesson_assignments")
      .select("student_id, start_date, end_date, students(is_active)")
      .eq("lesson_id", occ.lesson_id)
      .range(from, to)
  );

  const studentIds = uniqueCoveredStudentIds(links, occ.occurrence_date);
  if (studentIds.length === 0) return;

  const markedPages = await Promise.all(
    chunkIds(studentIds).map((chunk) =>
      fetchAllPages<{ student_id: string }>((from, to) =>
        supabase
          .from("attendance")
          .select("student_id")
          .eq("lesson_occurrence_id", occurrenceId)
          .in("student_id", chunk)
          .range(from, to)
      )
    )
  );
  const marked = markedPages.flat();

  if (marked.length >= studentIds.length) {
    await supabase
      .from("lesson_occurrences")
      .update({ status: "completed", gap_handling: null })
      .eq("id", occurrenceId);
  }
}

export async function syncLessonStudentsAction(lessonId: string, academicYearId: string) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };

  try {
    // Close automatic links that no longer match the audience, then add missing ones.
    const result = await refreshAutomaticAssignmentsForLesson(
      lessonId,
      academicYearId,
      actionAuth.supabase
    );
    revalidatePath("/attendance");
    revalidatePath("/students");
    revalidatePath("/lessons");
    revalidatePath("/reports");
    return {
      success: true,
      assigned: result.assigned,
      backfilled: result.backfilled,
      closed: result.closed,
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function saveAttendancePoolAction(input: {
  yearId: string;
  poolId?: string | null;
  name: string;
  lessonIds: string[];
}) {
  const yearId = requireId(input.yearId, "שנה");
  if (isError(yearId)) return yearId;
  const name = requireText(input.name, "שם הקיבוץ");
  if (isError(name)) return name;
  const lessonIds = [...new Set((input.lessonIds ?? []).filter(Boolean))];
  if (lessonIds.length < 2) {
    return { error: "יש לבחור לפחות שני שיעורים לקיבוץ" };
  }

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const { data: lessons, error: lessonError } = await supabase
    .from("lessons")
    .select("id, academic_year_id, grade_id, class_id, track_id, specialization_id, for_psychology")
    .in("id", lessonIds);
  if (lessonError) return { error: "לא ניתן לטעון את השיעורים שנבחרו" };
  if ((lessons ?? []).length !== lessonIds.length) {
    return { error: "חלק מהשיעורים שנבחרו לא נמצאו" };
  }
  if ((lessons ?? []).some((l) => l.academic_year_id !== yearId)) {
    return { error: "כל השיעורים חייבים להיות מאותה שנה אקדמית" };
  }

  const { data: taken, error: takenError } = await supabase
    .from("attendance_pool_members")
    .select("lesson_id, pool_id")
    .in("lesson_id", lessonIds);
  if (takenError) return { error: "לא ניתן לבדוק אם השיעורים כבר בקיבוץ" };
  const conflict = (taken ?? []).find(
    (row) => !input.poolId || row.pool_id !== input.poolId
  );
  if (conflict) {
    return { error: "אחד השיעורים כבר שייך לקיבוץ נוכחות אחר" };
  }

  let poolId = input.poolId ?? null;
  let previousLessonIds: string[] = [];
  const createdNow = !poolId;
  if (poolId) {
    const { data: existingPool, error: poolLoadError } = await supabase
      .from("attendance_pools")
      .select("id")
      .eq("id", poolId)
      .eq("academic_year_id", yearId)
      .maybeSingle();
    if (poolLoadError || !existingPool) return { error: "הקיבוץ לא נמצא בשנה הנוכחית" };

    const { data: previousMembers, error: previousError } = await supabase
      .from("attendance_pool_members")
      .select("lesson_id")
      .eq("pool_id", poolId);
    if (previousError) return { error: "לא ניתן לטעון את שיעורי הקיבוץ" };
    previousLessonIds = (previousMembers ?? []).map((row) => row.lesson_id);

    const { error } = await supabase
      .from("attendance_pools")
      .update({ name })
      .eq("id", poolId)
      .eq("academic_year_id", yearId);
    if (error) {
      if (error.message.includes("attendance_pools") && error.message.toLowerCase().includes("unique")) {
        return { error: "כבר קיים קיבוץ בשם זה בשנה הנוכחית" };
      }
      return { error: "שמירת הקיבוץ נכשלה" };
    }
    const { error: delError } = await supabase
      .from("attendance_pool_members")
      .delete()
      .eq("pool_id", poolId);
    if (delError) return { error: "עדכון השיעורים בקיבוץ נכשל" };
  } else {
    const { data: created, error } = await supabase
      .from("attendance_pools")
      .insert({ academic_year_id: yearId, name })
      .select("id")
      .single();
    if (error || !created) {
      if (error?.message.toLowerCase().includes("unique")) {
        return { error: "כבר קיים קיבוץ בשם זה בשנה הנוכחית" };
      }
      return { error: "יצירת הקיבוץ נכשלה. אם זו הפעם הראשונה — הריצי את 015_attendance_pools.sql" };
    }
    poolId = created.id;
  }

  const { data: inserted, error: memberError } = await supabase
    .from("attendance_pool_members")
    .insert(lessonIds.map((lesson_id) => ({ pool_id: poolId, lesson_id })))
    .select("lesson_id");
  if (memberError || (inserted ?? []).length !== lessonIds.length) {
    if (createdNow && poolId) {
      await supabase.from("attendance_pools").delete().eq("id", poolId);
    } else if (poolId && previousLessonIds.length > 0) {
      await supabase.from("attendance_pool_members").insert(
        previousLessonIds.map((lesson_id) => ({ pool_id: poolId, lesson_id }))
      );
    }
    return { error: "צירוף השיעורים לקיבוץ נכשל" };
  }

  const { data: savedMembers, error: verifyError } = await supabase
    .from("attendance_pool_members")
    .select("lesson_id")
    .eq("pool_id", poolId);
  if (verifyError || (savedMembers ?? []).length !== lessonIds.length) {
    if (createdNow && poolId) {
      await supabase.from("attendance_pools").delete().eq("id", poolId);
    } else if (poolId) {
      await supabase.from("attendance_pool_members").delete().eq("pool_id", poolId);
      if (previousLessonIds.length > 0) {
        await supabase.from("attendance_pool_members").insert(
          previousLessonIds.map((lesson_id) => ({ pool_id: poolId, lesson_id }))
        );
      }
    }
    return { error: "צירוף השיעורים לקיבוץ נכשל" };
  }

  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/students");
  revalidatePath("/reports");
  revalidatePath("/makeup");
  return { success: true };
}

export async function deleteAttendancePoolAction(poolId: string) {
  const id = requireId(poolId, "קיבוץ");
  if (isError(id)) return id;
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const { error } = await supabase.from("attendance_pools").delete().eq("id", id);
  if (error) return { error: "פירוק הקיבוץ נכשל" };
  const { data: stillThere, error: verifyError } = await supabase
    .from("attendance_pools")
    .select("id")
    .eq("id", id)
    .maybeSingle();
  if (verifyError || stillThere) return { error: "פירוק הקיבוץ נכשל" };
  revalidatePath("/lessons");
  revalidatePath("/attendance");
  revalidatePath("/students");
  revalidatePath("/reports");
  revalidatePath("/makeup");
  return { success: true };
}

type AttendanceMarkInput = {
  studentId: string;
  occurrenceId: string;
  status: AttendanceStatus;
  reason?: string | null;
};

type AttendanceWritePayload = {
  updates: AttendanceMarkInput[];
  refresh?: boolean;
  /** Kept for callers; previous-week gaps are a soft reminder only and never block saves. */
  skipPreviousWeek?: boolean;
  /** After the marks are written, mark a meeting completed when everyone is filled. No page refresh. */
  markComplete?: boolean;
};

export async function upsertAttendanceAction(
  studentId: string,
  occurrenceId: string,
  status: AttendanceStatus,
  reason?: string | null,
  options?: { refresh?: boolean; skipPreviousWeek?: boolean }
) {
  return bulkAttendanceAction({
    updates: [{ studentId, occurrenceId, status, reason }],
    refresh: options?.refresh,
    skipPreviousWeek: options?.skipPreviousWeek,
  });
}

export async function bulkAttendanceAction(
  input: AttendanceMarkInput[] | AttendanceWritePayload
) {
  const payload: AttendanceWritePayload = Array.isArray(input)
    ? { updates: input, refresh: true }
    : input;
  const updates = payload.updates ?? [];
  if (updates.length === 0) return { error: "לא נשמר במסד: אין סימונים לשמירה." };

  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const refresh = payload.refresh !== false;
  // Incomplete previous-week meetings are a reminder only — never block saving here.
  const records = updates.map((u) => ({
    student_id: u.studentId,
    lesson_occurrence_id: u.occurrenceId,
    status: u.status,
    reason:
      u.status === "absent" || u.status === "late"
        ? normalizeAbsenceReason(u.reason)
        : null,
  }));
  const written = await writeAttendanceRecords(supabase, records);
  if ("error" in written) return written;
  if (written.written <= 0) {
    return { error: "לא נשמר במסד: לא נכתבה אף שורה." };
  }

  if (!refresh) {
    if (payload.markComplete) {
      const occurrenceIds = [...new Set(updates.map((u) => u.occurrenceId))];
      await Promise.all(occurrenceIds.map((occId) => tryMarkOccurrenceComplete(supabase, occId)));
    }
    bustPendingAttendanceCache();
    return { success: true, written: written.written };
  }

  const occurrenceIds = [...new Set(updates.map((u) => u.occurrenceId))];
  await Promise.all(occurrenceIds.map((occId) => tryMarkOccurrenceComplete(supabase, occId)));

  revalidatePath("/attendance");
  return { success: true, written: written.written };
}

/** Mark every assigned student on these meetings. Roster comes from the database, not the screen list. */
export async function markOccurrenceRosterAction(payload: {
  occurrenceIds: string[];
  status: AttendanceStatus;
  onlyUnmarked?: boolean;
}) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const status = payload.status;
  if (status !== "present" && status !== "absent" && status !== "late") {
    return { error: "סטטוס לא תקין" };
  }
  const ids = [
    ...new Set(
      (payload.occurrenceIds ?? [])
        .map((id) => requireUuid(id, "מופע"))
        .filter((id): id is string => typeof id === "string")
    ),
  ];
  if (ids.length === 0) return { error: "חסר מופע" };

  const { data: occs, error: occError } = await supabase
    .from("lesson_occurrences")
    .select("id, lesson_id, occurrence_date, status")
    .in("id", ids);
  if (occError || !occs?.length) return { error: "לא נמצא המופע" };

  const records: Array<{
    student_id: string;
    lesson_occurrence_id: string;
    status: AttendanceStatus;
    reason: string | null;
  }> = [];
  let planned = 0;

  for (const occ of occs) {
    if (occ.status === "cancelled") continue;
    const links = await fetchAllPages<{
      student_id: string;
      start_date: string;
      end_date: string | null;
      students: unknown;
    }>((from, to) =>
      supabase
        .from("student_lesson_assignments")
        .select("student_id, start_date, end_date, students(is_active)")
        .eq("lesson_id", occ.lesson_id)
        .range(from, to)
    );
    let studentIds = uniqueCoveredStudentIds(links, occ.occurrence_date);
    if (studentIds.length === 0) continue;

    if (payload.onlyUnmarked) {
      const already = new Set<string>();
      for (const chunk of chunkIds(studentIds)) {
        const rows = await fetchAllPages<{ student_id: string }>((from, to) =>
          supabase
            .from("attendance")
            .select("student_id")
            .eq("lesson_occurrence_id", occ.id)
            .in("student_id", chunk)
            .range(from, to)
        );
        for (const row of rows) already.add(row.student_id);
      }
      studentIds = studentIds.filter((id) => !already.has(id));
    }

    planned += studentIds.length;
    for (const studentId of studentIds) {
      records.push({
        student_id: studentId,
        lesson_occurrence_id: occ.id,
        status,
        reason: null,
      });
    }
  }

  if (records.length === 0) {
    if (payload.onlyUnmarked) {
      return { success: true as const, planned: 0, written: 0 };
    }
    return { error: "לא נשמרו סימונים. בדקי שהמופע הנכון פתוח ושיש תלמידות משויכות." };
  }

  const written = await writeAttendanceRecords(supabase, records);
  if ("error" in written) return written;
  if (written.written !== records.length) {
    return { error: "לא כל הסימונים נשמרו. נסי שוב." };
  }

  await Promise.all(occs.map((occ) => tryMarkOccurrenceComplete(supabase, occ.id)));
  revalidatePath("/attendance");
  return { success: true as const, planned, written: written.written };
}

/**
 * Fill past attendance for one student+lesson so presence reaches the chosen percent (1–100).
 * Keeps present/late; fills unmarked first (oldest→newest); then converts absent if needed.
 */
export async function fillAttendanceToTargetAction(
  studentId: string,
  lessonId: string,
  targetPercent: number
) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  if (
    typeof targetPercent !== "number" ||
    !Number.isInteger(targetPercent) ||
    targetPercent < 1 ||
    targetPercent > 100
  ) {
    return { error: "יש להזין מספר שלם בין 1 ל־100" };
  }

  const { data: link } = await supabase
    .from("student_lesson_assignments")
    .select("start_date, end_date")
    .eq("student_id", studentId)
    .eq("lesson_id", lessonId)
    .is("end_date", null)
    .maybeSingle();

  const openLink = link;
  const { data: anyLink } =
    openLink
      ? { data: null }
      : await supabase
          .from("student_lesson_assignments")
          .select("start_date, end_date")
          .eq("student_id", studentId)
          .eq("lesson_id", lessonId)
          .order("start_date", { ascending: false })
          .limit(1)
          .maybeSingle();

  const assignment = openLink ?? anyLink;
  if (!assignment) return { error: "התלמידה אינה משויכת לשיעור זה" };

  const today = todayIso();
  const { data: occurrences, error: occError } = await supabase
    .from("lesson_occurrences")
    .select("id, occurrence_date, status")
    .eq("lesson_id", lessonId)
    .lte("occurrence_date", today)
    .neq("status", "cancelled")
    .gte("occurrence_date", assignment.start_date)
    .order("occurrence_date", { ascending: true });

  if (occError) return { error: "טעינת מופעים נכשלה" };

  const eligible = (occurrences ?? []).filter((o) => {
    if (assignment.end_date && o.occurrence_date > assignment.end_date) return false;
    return true;
  });

  if (eligible.length === 0) {
    return { error: "אין מופעי שיעור עד היום לסדר" };
  }

  const occIds = eligible.map((o) => o.id);
  const { data: attendanceRows, error: attendanceError } = await supabase
    .from("attendance")
    .select("lesson_occurrence_id, status")
    .eq("student_id", studentId)
    .in("lesson_occurrence_id", occIds);
  if (attendanceError) return { error: "טעינת הנוכחות נכשלה" };

  const statusByOcc = new Map(
    (attendanceRows ?? []).map((r) => [r.lesson_occurrence_id, r.status as AttendanceStatus])
  );

  const alreadyPresent = eligible.filter((o) => {
    const s = statusByOcc.get(o.id);
    return s === "present" || s === "late";
  }).length;

  const targetPresent = Math.ceil((eligible.length * targetPercent) / 100);
  let need = Math.max(0, targetPresent - alreadyPresent);

  if (need === 0) {
    return {
      success: true,
      result: {
        total: eligible.length,
        alreadyPresent,
        marked: 0,
        convertedAbsent: 0,
        targetPercent,
        presencePercent: Math.round((alreadyPresent / eligible.length) * 100),
      },
    };
  }

  const unmarked = eligible.filter((o) => !statusByOcc.has(o.id));
  const absents = eligible.filter((o) => statusByOcc.get(o.id) === "absent");

  const updates: {
    studentId: string;
    occurrenceId: string;
    status: AttendanceStatus;
    reason?: null;
  }[] = [];

  for (const o of unmarked) {
    if (need <= 0) break;
    updates.push({ studentId, occurrenceId: o.id, status: "present", reason: null });
    need--;
  }

  let convertedAbsent = 0;
  for (const o of absents) {
    if (need <= 0) break;
    updates.push({ studentId, occurrenceId: o.id, status: "present", reason: null });
    convertedAbsent++;
    need--;
  }

  if (updates.length === 0) {
    return { error: "לא נמצאו מופעים למילוי" };
  }

  const records = updates.map((u) => ({
    student_id: u.studentId,
    lesson_occurrence_id: u.occurrenceId,
    status: u.status,
    reason: null as string | null,
  }));

  const { data: saved, error } = await supabase
    .from("attendance")
    .upsert(records, { onConflict: "student_id,lesson_occurrence_id" })
    .select("id");
  if (error || (saved ?? []).length !== records.length) {
    return { error: "שמירת הנוכחות נכשלה" };
  }

  for (const occId of [...new Set(updates.map((u) => u.occurrenceId))]) {
    await tryMarkOccurrenceComplete(supabase, occId);
  }

  const finalPresent = alreadyPresent + updates.length;
  revalidatePath("/attendance");
  revalidatePath(`/students/${studentId}`);
  revalidatePath("/");
  return {
    success: true,
    result: {
      total: eligible.length,
      alreadyPresent,
      marked: updates.length,
      convertedAbsent,
      targetPercent,
      presencePercent: Math.round((finalPresent / eligible.length) * 100),
    },
  };
}

function copiedAttendanceStatus(value: unknown): AttendanceStatus | null {
  if (value === "present" || value === "absent" || value === "late") return value;
  return null;
}

function copiedAbsenceReason(status: AttendanceStatus, value: unknown): string | null {
  if (status !== "absent" || typeof value !== "string") return null;
  return normalizeAbsenceReason(value);
}

type PreviousAttendanceRow = {
  student_id: string;
  status: string;
  reason: string | null;
};

async function loadAttendanceRowsForOccurrence(
  supabase: Awaited<ReturnType<typeof createClient>>,
  occurrenceId: string
): Promise<PreviousAttendanceRow[]> {
  return fetchAllPages<PreviousAttendanceRow>((from, to) =>
    supabase
      .from("attendance")
      .select("student_id, status, reason")
      .eq("lesson_occurrence_id", occurrenceId)
      .range(from, to)
  );
}

async function loadPreviousSameHourAttendance(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lessonId: string,
  occurrenceDate: string,
  lessonNumber: number | null
): Promise<{ found: boolean; rows: PreviousAttendanceRow[] }> {
  if (lessonNumber != null) {
    const earlierToday = await fetchAllPages<{ id: string; lesson_number: number }>((from, to) =>
      supabase
        .from("lesson_occurrences")
        .select("id, lesson_number")
        .eq("lesson_id", lessonId)
        .eq("occurrence_date", occurrenceDate)
        .lt("lesson_number", lessonNumber)
        .neq("status", "cancelled")
        .order("lesson_number", { ascending: false })
        .range(from, to)
    );
    for (const occ of earlierToday) {
      const rows = await loadAttendanceRowsForOccurrence(supabase, occ.id);
      if (rows.length > 0) return { found: true, rows };
    }
  }

  let query = supabase
    .from("lesson_occurrences")
    .select("id")
    .eq("lesson_id", lessonId)
    .lt("occurrence_date", occurrenceDate)
    .neq("status", "cancelled")
    .order("occurrence_date", { ascending: false })
    .limit(1);
  if (lessonNumber != null) query = query.eq("lesson_number", lessonNumber);
  const { data: previous } = await query.maybeSingle();
  if (!previous) return { found: false, rows: [] };

  const rows = await loadAttendanceRowsForOccurrence(supabase, previous.id);
  return { found: true, rows };
}

/** Copy exact statuses from the previous hour today of the same lesson, else last week's same hour. */
export async function copyPreviousAttendanceAction(
  occurrenceId: string,
  alsoOccurrenceIds: string[] = []
) {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;

  const primaryId = requireUuid(occurrenceId, "מופע");
  if (isError(primaryId)) return primaryId;

  const targetIds = [
    ...new Set([
      primaryId,
      ...alsoOccurrenceIds
        .map((id) => requireUuid(id, "מופע"))
        .filter((id): id is string => typeof id === "string"),
    ]),
  ];

  const { data: targets, error: occError } = await supabase
    .from("lesson_occurrences")
    .select("id, lesson_id, occurrence_date, lesson_number, status")
    .in("id", targetIds);
  if (occError) return { error: "לא ניתן לטעון את המופע" };
  if (!targets?.length) return { error: "מופע לא נמצא" };

  const byId = new Map(targets.map((row) => [row.id, row]));
  const primary = byId.get(primaryId);
  if (!primary) return { error: "מופע לא נמצא" };

  const prevCache = new Map<string, { found: boolean; rows: PreviousAttendanceRow[] }>();
  const records: Array<{
    student_id: string;
    lesson_occurrence_id: string;
    status: AttendanceStatus;
    reason: string | null;
  }> = [];
  const primaryRecords: Array<{
    student_id: string;
    status: AttendanceStatus;
    reason: string | null;
  }> = [];

  let primaryPreviousFound = false;
  let primaryPreviousHadRows = false;

  for (const targetId of targetIds) {
    const occ = byId.get(targetId);
    if (!occ || occ.status === "cancelled") continue;

    const cacheKey = `${occ.lesson_id}|${occ.occurrence_date}|${occ.lesson_number ?? ""}`;
    let previous = prevCache.get(cacheKey);
    if (!previous) {
      previous = await loadPreviousSameHourAttendance(
        supabase,
        occ.lesson_id,
        occ.occurrence_date,
        occ.lesson_number ?? null
      );
      prevCache.set(cacheKey, previous);
    }

    if (targetId === primaryId) {
      primaryPreviousFound = previous.found;
      primaryPreviousHadRows = previous.rows.length > 0;
    }
    if (!previous.found || previous.rows.length === 0) continue;

    const links = await fetchAllPages<{
      student_id: string;
      start_date: string;
      end_date: string | null;
      students: unknown;
    }>((from, to) =>
      supabase
        .from("student_lesson_assignments")
        .select("student_id, start_date, end_date, students(is_active)")
        .eq("lesson_id", occ.lesson_id)
        .range(from, to)
    );
    const eligible = new Set(uniqueCoveredStudentIds(links, occ.occurrence_date));

    for (const row of previous.rows) {
      if (!eligible.has(row.student_id)) continue;
      const status = copiedAttendanceStatus(row.status);
      if (!status) continue;
      const record = {
        student_id: row.student_id,
        lesson_occurrence_id: occ.id,
        status,
        reason: copiedAbsenceReason(status, row.reason),
      };
      records.push(record);
      if (targetId === primaryId) {
        primaryRecords.push({
          student_id: row.student_id,
          status,
          reason: record.reason,
        });
      }
    }
  }

  if (!primaryPreviousFound) return { error: "אין שיעור קודם להעתקה" };
  if (!primaryPreviousHadRows) return { error: "בשיעור הקודם אין רישומי נוכחות" };
  if (primaryRecords.length === 0 || records.length === 0) {
    return { error: "אין תלמידות משותפות להעתקה" };
  }

  const written = await writeAttendanceRecords(supabase, records);
  if ("error" in written) return written;
  if (written.written !== records.length) {
    return { error: "השמירה לא הושלמה לכל הרישומים" };
  }

  await Promise.all(targetIds.map((id) => tryMarkOccurrenceComplete(supabase, id)));
  revalidatePath("/attendance");

  return {
    success: true as const,
    copied: primaryRecords.length,
    written: written.written,
    present: primaryRecords.filter((row) => row.status === "present").length,
    late: primaryRecords.filter((row) => row.status === "late").length,
    absent: primaryRecords.filter((row) => row.status === "absent").length,
    records: primaryRecords,
  };
}

export async function downloadStudentImportTemplateAction() {
  const actionAuth = await createActionClient();
  if ("error" in actionAuth) return { error: actionAuth.error };
  const supabase = actionAuth.supabase;
  const activeYear = await getActiveAcademicYear();
  if (!activeYear) return { error: "יש להגדיר שנה אקדמית פעילה לפני הורדת הדוגמה." };

  const [{ data: grades }, { data: classes }, { data: tracks }, { data: specializations }] =
    await Promise.all([
      supabase.from("grades").select("id, name").eq("academic_year_id", activeYear.id).order("name"),
      supabase
        .from("classes")
        .select("id, name, grade_id")
        .eq("academic_year_id", activeYear.id)
        .order("name"),
      supabase.from("tracks").select("id, name").eq("academic_year_id", activeYear.id).order("name"),
      supabase
        .from("specializations")
        .select("id, name")
        .eq("academic_year_id", activeYear.id)
        .order("name"),
    ]);

  const bytes = buildStudentImportTemplate({
    grades: filterFixedGrades(grades ?? []),
    classes: classes ?? [],
    tracks: tracks ?? [],
    specializations: specializations ?? [],
  });
  return {
    filename: `students-import-template.xlsx`,
    base64: Buffer.from(bytes).toString("base64"),
  };
}

export async function importStudentsFromExcelAction(formData: FormData) {
  try {
    const actionAuth = await createActionClient();
    if ("error" in actionAuth) return { error: actionAuth.error };
    const supabase = actionAuth.supabase;
    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return { error: "יש להגדיר שנה אקדמית פעילה לפני ייבוא." };

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return { error: "יש לבחור קובץ אקסל או CSV." };
    }
    if (file.size > MAX_STUDENT_IMPORT_BYTES) {
      return { error: "הקובץ גדול מדי. הגודל המרבי הוא 3MB." };
    }
    const name = file.name.toLowerCase();
    if (!name.endsWith(".xlsx") && !name.endsWith(".xls") && !name.endsWith(".csv")) {
      return { error: "יש להעלות קובץ בפורמט Excel (.xlsx) או CSV." };
    }

    const loaded = await loadStudentImportParse(supabase, file, activeYear.id);
    if (!loaded.parsed) return { error: loaded.error ?? "קריאת הקובץ נכשלה" };

    const parsed = loaded.parsed;
    if (parsed.errors.length > 0) {
      return {
        error: "הקובץ לא יובא. יש לתקן את כל השגיאות קודם — אף תלמידה לא נשמרה.",
        errors: parsed.errors,
        created: 0,
        updated: 0,
        unchanged: 0,
      };
    }
    if (parsed.rows.length === 0) {
      return {
        error: "לא נמצאו שורות תקינות לייבוא.",
        errors: parsed.errors,
        created: 0,
        updated: 0,
        unchanged: 0,
      };
    }

    const applied = await applyStudentImportRows(supabase, activeYear.id, parsed.rows);
    if (applied.errors.length > 0) {
      return {
        error: applied.errors[0]?.message ?? "הייבוא בוטל — אף תלמידה לא נשמרה.",
        errors: applied.errors,
        created: 0,
        updated: 0,
        unchanged: 0,
      };
    }

    revalidatePath("/students");
    revalidatePath("/attendance");
    return {
      success: true as const,
      created: applied.created,
      updated: applied.updated,
      unchanged: applied.unchanged,
      errors: [] as { rowNumber: number; message: string }[],
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "הייבוא נכשל",
      errors: [] as { rowNumber: number; message: string }[],
      created: 0,
      updated: 0,
      unchanged: 0,
    };
  }
}

export async function previewStudentsExcelAction(formData: FormData) {
  try {
    const actionAuth = await createActionClient();
    if ("error" in actionAuth) return { error: actionAuth.error };
    const supabase = actionAuth.supabase;
    const activeYear = await getActiveAcademicYear();
    if (!activeYear) return { error: "יש להגדיר שנה אקדמית פעילה לפני ייבוא." };

    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return { error: "יש לבחור קובץ אקסל או CSV." };
    }
    if (file.size > MAX_STUDENT_IMPORT_BYTES) {
      return { error: "הקובץ גדול מדי. הגודל המרבי הוא 3MB." };
    }
    const name = file.name.toLowerCase();
    if (!name.endsWith(".xlsx") && !name.endsWith(".xls") && !name.endsWith(".csv")) {
      return { error: "יש להעלות קובץ בפורמט Excel (.xlsx) או CSV." };
    }

    const loaded = await loadStudentImportParse(supabase, file, activeYear.id);
    if (!loaded.parsed || !loaded.catalogs) {
      return { error: loaded.error ?? "קריאת הקובץ נכשלה" };
    }

    const catalogs = loaded.catalogs;
    const parsed = loaded.parsed;
    const classById = new Map(catalogs.classes.map((item) => [item.id, item.name]));
    const trackById = new Map(catalogs.tracks.map((item) => [item.id, item.name]));
    const specById = new Map(catalogs.specializations.map((item) => [item.id, item.name]));

    return {
      ok: parsed.errors.length === 0 && parsed.rows.length > 0,
      fileName: file.name,
      count: parsed.rows.length,
      errors: parsed.errors,
      rows: parsed.rows.map((row) => ({
        rowNumber: row.rowNumber,
        fullName: row.fullName,
        identityNumber: row.identityNumber,
        className: classById.get(row.classId) ?? "",
        trackName: trackById.get(row.trackId) ?? "",
        specializationName: specById.get(row.specializationId) ?? "",
      })),
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "בדיקת הקובץ נכשלה" };
  }
}

async function loadStudentImportParse(
  supabase: Awaited<ReturnType<typeof createClient>>,
  file: File,
  yearId: string
): Promise<
  | { error: string; catalogs?: undefined; parsed?: undefined }
  | { error?: undefined; catalogs: StudentImportCatalogs; parsed: StudentImportParseResult }
> {
  const [{ data: grades }, { data: classes }, { data: tracks }, { data: specializations }] =
    await Promise.all([
      supabase.from("grades").select("id, name").eq("academic_year_id", yearId).order("name"),
      supabase
        .from("classes")
        .select("id, name, grade_id")
        .eq("academic_year_id", yearId)
        .order("name"),
      supabase.from("tracks").select("id, name").eq("academic_year_id", yearId).order("name"),
      supabase
        .from("specializations")
        .select("id, name")
        .eq("academic_year_id", yearId)
        .order("name"),
    ]);

  const catalogs = {
    grades: filterFixedGrades(grades ?? []),
    classes: classes ?? [],
    tracks: tracks ?? [],
    specializations: specializations ?? [],
  };
  if (
    catalogs.grades.length === 0 ||
    catalogs.classes.length === 0 ||
    catalogs.tracks.length === 0 ||
    catalogs.specializations.length === 0
  ) {
    return { error: "חסרות הגדרות בשנה הפעילה. יש להוסיף שכבה, כיתה, מסלול והתמחות לפני ייבוא." };
  }

  const parsed = parseStudentImportWorkbook(await file.arrayBuffer(), file.name, catalogs);
  return { catalogs, parsed };
}

