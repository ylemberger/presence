import type { SupabaseClient } from "@supabase/supabase-js";
import { chunkIds, fetchAllPages } from "@/lib/supabase/paged";
import { holidayDateSet, isMissingHolidayTable } from "@/lib/lessons/holidays";
import {
  generateLessonOccurrences,
  isMissingManualOccurrenceColumn,
  lessonScheduleWindow,
} from "@/lib/lessons/occurrences";
import { schoolYearIsoBounds, todayIso } from "@/lib/dates/hebrew";

export type RepairBrokenOccurrencesResult = {
  markedManual: number;
  reopenedHolidayMarked: number;
  markedOffSchedule: number;
  generated: number;
  skippedGenerate: number;
};

const MANUAL_PATCH =
  "חסרה עמודת is_manual במסד. ב-Supabase → SQL Editor הריצי את supabase/patches/042_manual_occurrence.sql ואז נסי שוב.";

type OccRow = {
  id: string;
  lesson_id: string;
  occurrence_date: string;
  lesson_number: number | null;
  status: string;
  is_manual: boolean | null;
};

/**
 * Repair meetings broken by reassign / soft-sync / holiday scrub:
 * - mark rows with attendance as is_manual (stay visible, survive sync)
 * - reopen cancelled+marked rows on holiday dates (scrub left them unusable)
 * - mark surviving off-schedule rows as is_manual
 * - fill missing automatic slots (does not delete anything)
 */
export async function repairBrokenOccurrences(
  academicYearId: string,
  supabase: SupabaseClient
): Promise<RepairBrokenOccurrencesResult> {
  const probe = await supabase.from("lesson_occurrences").select("is_manual").limit(1);
  if (probe.error && isMissingManualOccurrenceColumn(probe.error)) {
    throw new Error(MANUAL_PATCH);
  }
  if (probe.error) {
    throw new Error("לא ניתן לבדוק את עמודת is_manual במסד");
  }

  const { data: yearLessons, error: lessonsError } = await supabase
    .from("lessons")
    .select("id")
    .eq("academic_year_id", academicYearId);
  if (lessonsError) throw new Error("לא ניתן לטעון את שיעורי השנה");
  const lessonIds = (yearLessons ?? []).map((row) => row.id);
  if (lessonIds.length === 0) {
    return {
      markedManual: 0,
      reopenedHolidayMarked: 0,
      markedOffSchedule: 0,
      generated: 0,
      skippedGenerate: 0,
    };
  }

  const allOccs: OccRow[] = [];
  for (const chunk of chunkIds(lessonIds, 80)) {
    const rows = await fetchAllPages<OccRow>((from, to) =>
      supabase
        .from("lesson_occurrences")
        .select("id, lesson_id, occurrence_date, lesson_number, status, is_manual")
        .in("lesson_id", chunk)
        .range(from, to) as PromiseLike<{
        data: OccRow[] | null;
        error: { message: string } | null;
      }>
    );
    allOccs.push(...rows);
  }

  const markedIds = new Set<string>();
  for (const chunk of chunkIds(
    allOccs.map((o) => o.id),
    200
  )) {
    const { data: att, error: attError } = await supabase
      .from("attendance")
      .select("lesson_occurrence_id")
      .in("lesson_occurrence_id", chunk);
    if (attError) throw new Error("לא ניתן לקרוא סימוני נוכחות לתיקון");
    for (const row of att ?? []) markedIds.add(row.lesson_occurrence_id);
  }

  let holidayDates = new Set<string>();
  const { data: periods, error: periodError } = await supabase
    .from("holiday_periods")
    .select("start_date, end_date");
  if (periodError && !isMissingHolidayTable(periodError)) {
    throw new Error("לא ניתן לקרוא את לוח החופשות");
  }
  if (!periodError) {
    holidayDates = holidayDateSet(periods ?? []);
  }

  const toMarkManual = new Set<string>();
  const toReopen: string[] = [];

  for (const occ of allOccs) {
    const hasMarks = markedIds.has(occ.id);
    if (hasMarks && !occ.is_manual) {
      toMarkManual.add(occ.id);
    }
    // Holiday scrub cancelled marked auto meetings — reopen as manual so attendance works.
    if (
      hasMarks &&
      occ.status === "cancelled" &&
      holidayDates.has(String(occ.occurrence_date).slice(0, 10))
    ) {
      toReopen.push(occ.id);
      toMarkManual.add(occ.id);
    }
  }

  let markedManual = 0;
  for (const chunk of chunkIds([...toMarkManual], 200)) {
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .update({ is_manual: true })
      .in("id", chunk)
      .select("id");
    if (error) {
      if (isMissingManualOccurrenceColumn(error)) throw new Error(MANUAL_PATCH);
      throw new Error("סימון מפגשים כתאריך ידני נכשל");
    }
    markedManual += data?.length ?? 0;
  }

  let reopenedHolidayMarked = 0;
  for (const chunk of chunkIds(toReopen, 200)) {
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .update({ status: "scheduled", is_manual: true, gap_handling: null })
      .in("id", chunk)
      .eq("status", "cancelled")
      .select("id");
    if (error) {
      if (isMissingManualOccurrenceColumn(error)) throw new Error(MANUAL_PATCH);
      throw new Error("פתיחה מחדש של מפגשים ביום חופש נכשלה");
    }
    reopenedHolidayMarked += data?.length ?? 0;
  }

  // Off-schedule survivors (reassign without is_manual, or leftover after day change).
  const bounds = schoolYearIsoBounds(todayIso());
  const alreadyManual = new Set(
    allOccs.filter((o) => o.is_manual || toMarkManual.has(o.id)).map((o) => o.id)
  );
  const occsByLesson = new Map<string, OccRow[]>();
  for (const occ of allOccs) {
    const list = occsByLesson.get(occ.lesson_id) ?? [];
    list.push(occ);
    occsByLesson.set(occ.lesson_id, list);
  }
  const offScheduleIds: string[] = [];
  for (const lessonId of lessonIds) {
    let window: Awaited<ReturnType<typeof lessonScheduleWindow>> = null;
    try {
      window = await lessonScheduleWindow(lessonId, bounds, supabase);
    } catch {
      continue;
    }
    if (!window || window.expectedKeys.size === 0) continue;
    for (const occ of occsByLesson.get(lessonId) ?? []) {
      if (occ.status === "cancelled" || occ.lesson_number == null) continue;
      if (alreadyManual.has(occ.id)) continue;
      const key = `${String(occ.occurrence_date).slice(0, 10)}|${occ.lesson_number}`;
      if (!window.expectedKeys.has(key)) {
        offScheduleIds.push(occ.id);
      }
    }
  }

  let markedOffSchedule = 0;
  for (const chunk of chunkIds(offScheduleIds, 200)) {
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .update({ is_manual: true })
      .in("id", chunk)
      .select("id");
    if (error) {
      if (isMissingManualOccurrenceColumn(error)) throw new Error(MANUAL_PATCH);
      throw new Error("סימון מפגשים מחוץ ללוח נכשל");
    }
    markedOffSchedule += data?.length ?? 0;
  }

  // Fill missing automatic slots only — generate never deletes.
  const gen = await generateLessonOccurrences(undefined, academicYearId, supabase);

  return {
    markedManual,
    reopenedHolidayMarked,
    markedOffSchedule,
    generated: gen.created,
    skippedGenerate: gen.skipped,
  };
}
