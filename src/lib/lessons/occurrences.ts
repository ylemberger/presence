import { createClient } from "@/lib/supabase/server";
import { parseIsoDate, toIsoDate } from "@/lib/dates/hebrew";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAllPages } from "@/lib/supabase/paged";
import { hoursForRequestedCount, occupiedLessonNumbers } from "@/lib/lessons/hours";
import { fetchHolidayDateSet, holidayDateSet, isMissingHolidayTable } from "./holidays";
import {
  primarySlot,
  slotsFromLessonAndRows,
  type WeeklySlot,
  type WeeklySlotRow,
} from "./weekly-slots";

export const OCCURRENCE_HOUR_PATCH =
  "כל שעה היא מפגש נוכחות נפרד. הריצי supabase/patches/031_occurrence_per_hour.sql ואז נסי שוב.";

export const MANUAL_OCCURRENCE_PATCH =
  "הוספת תאריך ידני דורשת עדכון מסד. הריצי supabase/patches/042_manual_occurrence.sql ואז נסי שוב.";

export function isMissingOccurrenceHourColumn(
  error: { message?: string; code?: string } | null
): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ""} ${error.code ?? ""}`;
  return /lesson_number/i.test(msg) && /lesson_occurrences|schema cache|PGRST204/i.test(msg);
}

export function isMissingManualOccurrenceColumn(
  error: { message?: string; code?: string } | null
): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ""} ${error.code ?? ""}`;
  return /is_manual/i.test(msg) && /lesson_occurrences|schema cache|PGRST204|column/i.test(msg);
}

export interface GenerateOccurrencesResult {
  created: number;
  skipped: number;
}

function getDatesForDayOfWeek(
  startDate: string,
  endDate: string,
  dayOfWeek: number,
  everyWeeks = 1
): string[] {
  const stepWeeks = everyWeeks === 2 ? 2 : 1;
  const dates: string[] = [];
  const current = parseIsoDate(startDate);
  const end = parseIsoDate(endDate);

  while (current.getDay() !== dayOfWeek && current <= end) {
    current.setDate(current.getDate() + 1);
  }

  while (current <= end) {
    dates.push(toIsoDate(current));
    current.setDate(current.getDate() + 7 * stepWeeks);
  }

  return dates;
}

function datesForSlots(
  startDate: string,
  endDate: string,
  slots: WeeklySlot[],
  holidays: Set<string>,
  everyWeeks = 1
): string[] {
  const dates = new Set<string>();
  for (const slot of slots) {
    for (const date of getDatesForDayOfWeek(
      startDate,
      endDate,
      slot.dayOfWeek,
      everyWeeks
    )) {
      if (!holidays.has(date)) dates.add(date);
    }
  }
  return [...dates].sort();
}

/** One key per attendance meeting: date + the single hour. */
function expectedMeetingKeys(
  startDate: string,
  endDate: string,
  slots: WeeklySlot[],
  holidays: Set<string>,
  everyWeeks = 1
): Set<string> {
  const keys = new Set<string>();
  for (const slot of slots) {
    const hours = occupiedLessonNumbers(slot.lessonNumber, slot.periodCount);
    for (const date of getDatesForDayOfWeek(startDate, endDate, slot.dayOfWeek, everyWeeks)) {
      if (holidays.has(date)) continue;
      for (const hour of hours) keys.add(`${date}|${hour}`);
    }
  }
  return keys;
}

type NewMeeting = {
  id: string;
  lesson_id: string;
  occurrence_date: string;
  lesson_number: number;
};

/**
 * A new hour on a date that already has marks copies those marks from the first hour
 * of that date, so a week that was already filled stays filled.
 */
async function copyMarksOntoNewHours(supabase: SupabaseClient, created: NewMeeting[]) {
  if (created.length === 0) return;

  const byLesson = new Map<string, NewMeeting[]>();
  for (const row of created) {
    const date = row.occurrence_date.slice(0, 10);
    const list = byLesson.get(row.lesson_id) ?? [];
    list.push({ ...row, occurrence_date: date });
    byLesson.set(row.lesson_id, list);
  }

  for (const [lessonId, meetings] of byLesson) {
    const dates = [...new Set(meetings.map((meeting) => meeting.occurrence_date))];
    const newIds = new Set(meetings.map((meeting) => meeting.id));
    const siblings: {
      id: string;
      occurrence_date: string;
      lesson_number: number;
      status: string;
    }[] = [];

    for (let i = 0; i < dates.length; i += 40) {
      const dateChunk = dates.slice(i, i + 40);
      let page: {
        id: string;
        occurrence_date: string;
        lesson_number: number | null;
        status: string;
      }[];
      try {
        page = await fetchAllPages((from, to) =>
          supabase
            .from("lesson_occurrences")
            .select("id, occurrence_date, lesson_number, status")
            .eq("lesson_id", lessonId)
            .in("occurrence_date", dateChunk)
            .order("occurrence_date")
            .order("lesson_number")
            .range(from, to),
          { strict: true }
        );
      } catch {
        throw new Error("העתקת הסימונים לשעה החדשה נכשלה");
      }
      for (const row of page) {
        if (row.lesson_number == null || newIds.has(row.id)) continue;
        siblings.push({
          id: row.id,
          occurrence_date: String(row.occurrence_date).slice(0, 10),
          lesson_number: row.lesson_number,
          status: row.status,
        });
      }
    }
    if (siblings.length === 0) continue;

    const startByDate = new Map<string, { id: string; lesson_number: number; status: string }>();
    for (const row of siblings) {
      const prev = startByDate.get(row.occurrence_date);
      if (!prev || row.lesson_number < prev.lesson_number) startByDate.set(row.occurrence_date, row);
    }

    const startIds = [...new Set([...startByDate.values()].map((row) => row.id))];
    const marks: {
      student_id: string;
      lesson_occurrence_id: string;
      status: "present" | "absent" | "late";
      reason: string | null;
    }[] = [];
    await chunkedIn(startIds, 80, async (chunk) => {
      let page: {
        student_id: string | null;
        lesson_occurrence_id: string;
        status: string;
        reason: string | null;
      }[];
      try {
        page = await fetchAllPages((from, to) =>
          supabase
            .from("attendance")
            .select("student_id, lesson_occurrence_id, status, reason")
            .in("lesson_occurrence_id", chunk)
            .order("lesson_occurrence_id")
            .order("student_id")
            .range(from, to),
          { strict: true }
        );
      } catch {
        throw new Error("העתקת הסימונים לשעה החדשה נכשלה");
      }
      for (const row of page) {
        if (!row.student_id) continue;
        if (row.status !== "present" && row.status !== "absent" && row.status !== "late") continue;
        marks.push({
          student_id: row.student_id,
          lesson_occurrence_id: row.lesson_occurrence_id,
          status: row.status,
          reason: row.reason ?? null,
        });
      }
    });

    const marksByOcc = new Map<string, typeof marks>();
    for (const mark of marks) {
      const list = marksByOcc.get(mark.lesson_occurrence_id) ?? [];
      list.push(mark);
      marksByOcc.set(mark.lesson_occurrence_id, list);
    }

    const toWrite: typeof marks = [];
    const seen = new Set<string>();
    const completeIds: string[] = [];
    for (const meeting of meetings) {
      const start = startByDate.get(meeting.occurrence_date);
      if (!start || start.lesson_number === meeting.lesson_number) continue;
      const source = marksByOcc.get(start.id) ?? [];
      for (const mark of source) {
        const key = `${mark.student_id}::${meeting.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        toWrite.push({
          student_id: mark.student_id,
          lesson_occurrence_id: meeting.id,
          status: mark.status,
          reason: mark.status === "absent" ? mark.reason : null,
        });
      }
      if (start.status === "completed" && source.length > 0) completeIds.push(meeting.id);
    }

    let written = 0;
    for (let i = 0; i < toWrite.length; i += 200) {
      const chunk = toWrite.slice(i, i + 200);
      const { data, error } = await supabase.from("attendance").insert(chunk).select("student_id");
      if (error?.code === "23505") {
        for (const row of chunk) {
          const { error: oneErr } = await supabase.from("attendance").insert(row);
          if (!oneErr || oneErr.code === "23505") written += 1;
          else throw new Error("העתקת הסימונים לשעה החדשה נכשלה");
        }
        continue;
      }
      if (error || (data?.length ?? 0) !== chunk.length) {
        throw new Error("העתקת הסימונים לשעה החדשה נכשלה");
      }
      written += data?.length ?? 0;
    }
    if (written !== toWrite.length) throw new Error("העתקת הסימונים לשעה החדשה נכשלה");

    let completed = 0;
    for (let i = 0; i < completeIds.length; i += 200) {
      const chunk = completeIds.slice(i, i + 200);
      const { data, error } = await supabase
        .from("lesson_occurrences")
        .update({ status: "completed", gap_handling: null })
        .in("id", chunk)
        .select("id");
      if (error || (data?.length ?? 0) !== chunk.length) {
        throw new Error("העתקת הסימונים לשעה החדשה נכשלה");
      }
      completed += data?.length ?? 0;
    }
    if (completed !== completeIds.length) throw new Error("העתקת הסימונים לשעה החדשה נכשלה");
  }
}

/**
 * Activity-range window clipped to the school year, plus expected date|hour keys.
 * Used to hide stale meetings that no longer match the lesson schedule.
 */
export async function lessonScheduleWindow(
  lessonId: string,
  schoolBounds: { start: string; end: string },
  supabaseClient?: SupabaseClient
): Promise<{ fromDate: string; toDate: string; expectedKeys: Set<string> } | null> {
  const supabase = supabaseClient ?? (await createClient());
  const { data: lesson, error } = await supabase
    .from("lessons")
    .select(
      "id, day_of_week, lesson_number, period_count, repeat_every_weeks, academic_year_id, activity_ranges(start_date, end_date)"
    )
    .eq("id", lessonId)
    .maybeSingle();
  if (error || !lesson) return null;

  const rawRange = lesson.activity_ranges as unknown;
  const range = (Array.isArray(rawRange) ? rawRange[0] : rawRange) as {
    start_date: string;
    end_date: string;
  } | null;
  if (!range?.start_date || !range?.end_date) return null;

  const fromDate =
    range.start_date > schoolBounds.start ? range.start_date.slice(0, 10) : schoolBounds.start;
  const toDate =
    range.end_date < schoolBounds.end ? range.end_date.slice(0, 10) : schoolBounds.end;
  if (fromDate > toDate) return { fromDate, toDate, expectedKeys: new Set() };

  const holidaysByYear = await fetchHolidayDateSet(supabase, [lesson.academic_year_id]);
  const holidays = holidaysByYear.get(lesson.academic_year_id) ?? new Set<string>();
  const slotsByLesson = await loadSlotsForLessons(supabase, [lessonId]);
  const slots = slotsFromLessonAndRows(lesson, slotsByLesson.get(lessonId));
  const everyWeeks = lesson.repeat_every_weeks === 2 ? 2 : 1;
  const expectedKeys = expectedMeetingKeys(fromDate, toDate, slots, holidays, everyWeeks);
  return { fromDate, toDate, expectedKeys };
}

function isMissingWeeklySlotsTable(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ""} ${error.code ?? ""}`;
  return /lesson_weekly_slots|schema cache|PGRST205|42P01/i.test(msg);
}

async function loadSlotsForLessons(
  supabase: SupabaseClient,
  lessonIds: string[]
): Promise<Map<string, WeeklySlotRow[]>> {
  const map = new Map<string, WeeklySlotRow[]>();
  if (lessonIds.length === 0) return map;
  const { data, error } = await supabase
    .from("lesson_weekly_slots")
    .select("lesson_id, day_of_week, lesson_number, period_count")
    .in("lesson_id", lessonIds);
  if (error) {
    if (isMissingWeeklySlotsTable(error)) return map;
    throw error;
  }
  for (const row of data ?? []) {
    const list = map.get(row.lesson_id) ?? [];
    list.push({
      day_of_week: row.day_of_week,
      lesson_number: row.lesson_number,
      period_count: row.period_count,
    });
    map.set(row.lesson_id, list);
  }
  return map;
}

export async function generateLessonOccurrences(
  lessonId?: string,
  academicYearId?: string,
  supabaseClient?: SupabaseClient
): Promise<GenerateOccurrencesResult> {
  const supabase = supabaseClient ?? (await createClient());
  const result: GenerateOccurrencesResult = { created: 0, skipped: 0 };

  let lessonsQuery = supabase
    .from("lessons")
    .select(
      "id, subject, day_of_week, lesson_number, period_count, repeat_every_weeks, academic_year_id, activity_ranges(start_date, end_date)"
    );

  if (lessonId) {
    lessonsQuery = lessonsQuery.eq("id", lessonId);
  } else if (academicYearId) {
    lessonsQuery = lessonsQuery.eq("academic_year_id", academicYearId);
  }

  let { data: lessons, error } = await lessonsQuery;
  if (error && /repeat_every_weeks/i.test(error.message)) {
    let fallback = supabase
      .from("lessons")
      .select(
        "id, subject, day_of_week, lesson_number, period_count, academic_year_id, activity_ranges(start_date, end_date)"
      );
    if (lessonId) fallback = fallback.eq("id", lessonId);
    else if (academicYearId) fallback = fallback.eq("academic_year_id", academicYearId);
    const retry = await fallback;
    lessons = (retry.data ?? []).map((row) => ({ ...row, repeat_every_weeks: 1 }));
    error = retry.error;
  }
  if (error) throw error;
  if (!lessons?.length) {
    if (lessonId) {
      throw new Error("לא נמצאו שיעורים ליצירת מופעים");
    }
    return result;
  }

  const yearIds = [
    ...new Set(
      lessons
        .map((lesson) => lesson.academic_year_id)
        .filter((id): id is string => Boolean(id))
    ),
  ];
  const holidaysByYear = await fetchHolidayDateSet(supabase, yearIds);
  const slotsByLesson = await loadSlotsForLessons(
    supabase,
    lessons.map((l) => l.id)
  );

  const hourProbe = await supabase.from("lesson_occurrences").select("lesson_number").limit(1);
  if (hourProbe.error && isMissingOccurrenceHourColumn(hourProbe.error)) {
    throw new Error(OCCURRENCE_HOUR_PATCH);
  }

  const rowsToInsert: {
    lesson_id: string;
    occurrence_date: string;
    lesson_number: number;
    status: "scheduled";
  }[] = [];

  for (const lesson of lessons) {
    const rawRange = lesson.activity_ranges as unknown;
    const range = (Array.isArray(rawRange) ? rawRange[0] : rawRange) as {
      start_date: string;
      end_date: string;
    } | null;
    if (!range) {
      throw new Error(`לשיעור "${lesson.subject}" חסר טווח פעילות`);
    }

    const slots = slotsFromLessonAndRows(lesson, slotsByLesson.get(lesson.id));
    const everyWeeks =
      lesson.repeat_every_weeks === 2 ? 2 : 1;
    const holidays = holidaysByYear.get(lesson.academic_year_id) ?? new Set<string>();
    const candidateDates = slots.flatMap((slot) =>
      getDatesForDayOfWeek(range.start_date, range.end_date, slot.dayOfWeek, everyWeeks)
    );
    if (candidateDates.length === 0) {
      throw new Error(
        `לא נוצרו מופעים לשיעור "${lesson.subject}" — אין תאריכים תואמים בטווח הפעילות לימים שנבחרו`
      );
    }

    const dates = datesForSlots(
      range.start_date,
      range.end_date,
      slots,
      holidays,
      everyWeeks
    );
    if (dates.length === 0) {
      result.skipped += new Set(candidateDates).size;
      continue;
    }

    const existingRows = await fetchAllPages<{
      occurrence_date: string;
      lesson_number: number | null;
    }>((from, to) =>
      supabase
        .from("lesson_occurrences")
        .select("occurrence_date, lesson_number")
        .eq("lesson_id", lesson.id)
        .gte("occurrence_date", range.start_date)
        .lte("occurrence_date", range.end_date)
        .order("occurrence_date")
        .order("lesson_number")
        .range(from, to)
    );

    const openDates = new Set(dates);
    const existingSet = new Set(
      existingRows.map((row) => `${row.occurrence_date}|${row.lesson_number ?? ""}`)
    );
    for (const slot of slots) {
      const hours = occupiedLessonNumbers(slot.lessonNumber, slot.periodCount);
      for (const date of getDatesForDayOfWeek(
        range.start_date,
        range.end_date,
        slot.dayOfWeek,
        everyWeeks
      )) {
        if (!openDates.has(date)) continue;
        for (const hour of hours) {
          const key = `${date}|${hour}`;
          if (existingSet.has(key)) {
            result.skipped++;
            continue;
          }
          rowsToInsert.push({
            lesson_id: lesson.id,
            occurrence_date: date,
            lesson_number: hour,
            status: "scheduled",
          });
        }
      }
    }
  }

  const createdMeetings: NewMeeting[] = [];
  const chunkSize = 200;
  for (let i = 0; i < rowsToInsert.length; i += chunkSize) {
    const chunk = rowsToInsert.slice(i, i + chunkSize);
    const { data: inserted, error: insertError } = await supabase
      .from("lesson_occurrences")
      .insert(chunk)
      .select("id, lesson_id, occurrence_date, lesson_number");
    if (insertError) {
      if (isMissingOccurrenceHourColumn(insertError)) {
        throw new Error(OCCURRENCE_HOUR_PATCH);
      }
      if (insertError.code === "23505") {
        for (const row of chunk) {
          const { data: one, error: oneErr } = await supabase
            .from("lesson_occurrences")
            .insert(row)
            .select("id, lesson_id, occurrence_date, lesson_number")
            .maybeSingle();
          if (!oneErr && one?.id && one.lesson_number != null) {
            result.created++;
            createdMeetings.push({
              id: one.id,
              lesson_id: one.lesson_id,
              occurrence_date: String(one.occurrence_date),
              lesson_number: one.lesson_number,
            });
          } else if (!oneErr && one?.id) {
            result.created++;
          } else if (oneErr?.code === "23505") result.skipped++;
          else if (oneErr && isMissingOccurrenceHourColumn(oneErr)) throw new Error(OCCURRENCE_HOUR_PATCH);
          else throw new Error("יצירת המופעים נכשלה");
        }
        continue;
      }
      throw new Error("יצירת המופעים נכשלה");
    }
    if (!inserted || inserted.length !== chunk.length) throw new Error("יצירת המופעים נכשלה");
    result.created += inserted.length;
    for (const row of inserted) {
      if (row.lesson_number == null) continue;
      createdMeetings.push({
        id: row.id,
        lesson_id: row.lesson_id,
        occurrence_date: String(row.occurrence_date),
        lesson_number: row.lesson_number,
      });
    }
  }

  await copyMarksOntoNewHours(supabase, createdMeetings);

  return result;
}

/** One calendar date of a lesson: a meeting for every hour in that day's span. */
export async function addOccurrenceMeetingsForDate(
  supabase: SupabaseClient,
  lessonId: string,
  date: string,
  periodCount?: number
): Promise<{ occurrenceId: string; saved: number }> {
  const { data: lesson, error: lessonError } = await supabase
    .from("lessons")
    .select("id, day_of_week, lesson_number, period_count")
    .eq("id", lessonId)
    .maybeSingle();
  if (lessonError || !lesson) throw new Error("השיעור לא נמצא. לא נשמר.");

  const slotsByLesson = await loadSlotsForLessons(supabase, [lessonId]);
  const slots = slotsFromLessonAndRows(lesson, slotsByLesson.get(lessonId));
  const weekday = parseIsoDate(date).getDay();
  const slot = slots.find((item) => item.dayOfWeek === weekday) ?? primarySlot(slots);
  const requested = periodCount == null ? slot.periodCount : periodCount;
  const planned = hoursForRequestedCount(slot.lessonNumber, requested);
  if ("error" in planned) throw new Error(planned.error);
  const hours = planned.hours;
  if (hours.length === 0) {
    throw new Error("לא ניתן לקבוע שעות למפגש. לא נשמר.");
  }

  const { data: existing, error: existingError } = await supabase
    .from("lesson_occurrences")
    .select("id, status, lesson_number")
    .eq("lesson_id", lessonId)
    .eq("occurrence_date", date);
  if (existingError) {
    if (isMissingOccurrenceHourColumn(existingError)) throw new Error(OCCURRENCE_HOUR_PATCH);
    throw new Error("לא ניתן לקרוא את מפגשי היום. לא נשמר.");
  }

  const byHour = new Map<number, { id: string; status: string }>();
  for (const row of existing ?? []) {
    if (row.lesson_number == null) continue;
    byHour.set(row.lesson_number, { id: row.id, status: row.status });
  }

  async function markManual(id: string, alsoReopen: boolean): Promise<void> {
    const patch = alsoReopen
      ? { status: "scheduled" as const, gap_handling: null, is_manual: true }
      : { is_manual: true };
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .update(patch)
      .eq("id", id)
      .select("id, is_manual")
      .maybeSingle();
    if (error && isMissingManualOccurrenceColumn(error)) {
      throw new Error(MANUAL_OCCURRENCE_PATCH);
    }
    if (error) throw new Error("שמירת המפגש כתאריך ידני נכשלה. לא נשמר.");
    if (!data?.id) throw new Error("המפגש לא עודכן במסד. לא נשמר.");
  }

  let firstId = "";
  let saved = 0;
  const createdMeetings: NewMeeting[] = [];
  for (const hour of hours) {
    const found = byHour.get(hour);
    if (found) {
      await markManual(found.id, found.status === "cancelled");
      if (!firstId) firstId = found.id;
      saved += 1;
      continue;
    }

    const { data: created, error } = await supabase
      .from("lesson_occurrences")
      .insert({
        lesson_id: lessonId,
        occurrence_date: date,
        lesson_number: hour,
        status: "scheduled",
        is_manual: true,
      })
      .select("id, is_manual")
      .single();

    if (error && isMissingManualOccurrenceColumn(error)) {
      throw new Error(MANUAL_OCCURRENCE_PATCH);
    }
    if (error?.code === "23505") {
      const { data: again, error: againError } = await supabase
        .from("lesson_occurrences")
        .select("id, status")
        .eq("lesson_id", lessonId)
        .eq("occurrence_date", date)
        .eq("lesson_number", hour)
        .maybeSingle();
      if (againError || !again?.id) {
        throw new Error("הוספת המפגש נכשלה (כפילות). לא נשמר.");
      }
      await markManual(again.id, again.status === "cancelled");
      if (!firstId) firstId = again.id;
      saved += 1;
      continue;
    }
    if (error && isMissingOccurrenceHourColumn(error)) throw new Error(OCCURRENCE_HOUR_PATCH);
    if (error) throw new Error("הוספת המפגש למסד נכשלה. לא נשמר.");
    if (!created?.id) throw new Error("הוספת המפגש לא החזירה מזהה. לא נשמר.");

    // Confirm the row is actually there (RLS can return empty without error).
    const { data: confirmed, error: confirmError } = await supabase
      .from("lesson_occurrences")
      .select("id")
      .eq("id", created.id)
      .maybeSingle();
    if (confirmError || !confirmed?.id) {
      throw new Error("המפגש לא נשמר במסד (אין הרשאה או כשל כתיבה). לא נשמר.");
    }
    if (!firstId) firstId = created.id;
    createdMeetings.push({
      id: created.id,
      lesson_id: lessonId,
      occurrence_date: date,
      lesson_number: hour,
    });
    saved += 1;
  }

  await copyMarksOntoNewHours(supabase, createdMeetings);

  if (!firstId || saved !== hours.length) {
    throw new Error(
      `לא כל המפגשים נשמרו (${saved} מתוך ${hours.length}). לא נשמר במלואו.`
    );
  }
  return { occurrenceId: firstId, saved };
}

/** After editing a lesson: create missing dates, then drop/cancel dates that no longer belong. */
export async function syncLessonOccurrences(
  lessonId: string,
  supabaseClient?: SupabaseClient,
  options?: { keepMarked?: boolean }
) {
  const supabase = supabaseClient ?? (await createClient());
  const gen = await generateLessonOccurrences(lessonId, undefined, supabase);

  const { data: lesson, error: lessonError } = await supabase
    .from("lessons")
    .select(
      "id, day_of_week, lesson_number, period_count, repeat_every_weeks, academic_year_id, activity_ranges(start_date, end_date)"
    )
    .eq("id", lessonId)
    .maybeSingle();
  if (lessonError) throw lessonError;
  if (!lesson) return { ...gen, removed: 0, cancelled: 0 };

  const rawRange = lesson.activity_ranges as unknown;
  const range = (Array.isArray(rawRange) ? rawRange[0] : rawRange) as {
    start_date: string;
    end_date: string;
  } | null;
  if (!range) return { ...gen, removed: 0, cancelled: 0 };

  const holidaysByYear = await fetchHolidayDateSet(supabase, [lesson.academic_year_id]);
  const holidays = holidaysByYear.get(lesson.academic_year_id) ?? new Set<string>();
  const slotsByLesson = await loadSlotsForLessons(supabase, [lessonId]);
  const slots = slotsFromLessonAndRows(lesson, slotsByLesson.get(lessonId));
  const everyWeeks = lesson.repeat_every_weeks === 2 ? 2 : 1;
  const expected = expectedMeetingKeys(
    range.start_date,
    range.end_date,
    slots,
    holidays,
    everyWeeks
  );

  type SyncOcc = {
    id: string;
    occurrence_date: string;
    status: string;
    lesson_number: number | null;
    is_manual?: boolean | null;
  };
  const manualProbe = await supabase
    .from("lesson_occurrences")
    .select("is_manual")
    .eq("lesson_id", lessonId)
    .limit(1);
  const withManual = !(
    manualProbe.error && isMissingManualOccurrenceColumn(manualProbe.error)
  );
  // Dynamic select string — cast so supabase-js types don't reject the optional is_manual column.
  const occColumns = withManual
    ? "id, occurrence_date, status, lesson_number, is_manual"
    : "id, occurrence_date, status, lesson_number";
  const occs = await fetchAllPages<SyncOcc>((from, to) =>
    supabase
      .from("lesson_occurrences")
      .select(occColumns)
      .eq("lesson_id", lessonId)
      .order("occurrence_date")
      .order("lesson_number")
      .range(from, to) as PromiseLike<{
      data: SyncOcc[] | null;
      error: { message: string } | null;
    }>
  );

  const stale = occs.filter((o) => {
    if (o.status === "cancelled" || o.lesson_number == null) return false;
    // Intentional extra dates from «הוספת תאריך ידני» stay even without marks.
    if (o.is_manual) return false;
    return !expected.has(`${o.occurrence_date}|${o.lesson_number}`);
  });
  if (stale.length === 0) {
    return { created: gen.created, skipped: gen.skipped, removed: 0, cancelled: 0 };
  }

  const ids = stale.map((o) => o.id);
  const attended = new Set<string>();
  await chunkedIn(ids, 200, async (chunk) => {
    const { data: att, error } = await supabase
      .from("attendance")
      .select("lesson_occurrence_id")
      .in("lesson_occurrence_id", chunk);
    if (error) throw error;
    for (const row of att ?? []) attended.add(row.lesson_occurrence_id);
  });

  const toDelete = ids.filter((id) => !attended.has(id));
  const toCancel = options?.keepMarked ? [] : ids.filter((id) => attended.has(id));
  let removed = 0;
  let cancelled = 0;

  await chunkedIn(toDelete, 200, async (chunk) => {
    const { error } = await supabase.from("lesson_occurrences").delete().in("id", chunk);
    if (error) throw error;
    removed += chunk.length;
  });
  await chunkedIn(toCancel, 200, async (chunk) => {
    const { error } = await supabase
      .from("lesson_occurrences")
      .update({ status: "cancelled" })
      .in("id", chunk);
    if (error) throw error;
    cancelled += chunk.length;
  });

  return { created: gen.created, skipped: gen.skipped, removed, cancelled };
}

async function chunkedIn<T>(
  ids: string[],
  chunkSize: number,
  run: (chunk: string[]) => Promise<T>
): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += chunkSize) {
    out.push(await run(ids.slice(i, i + chunkSize)));
  }
  return out;
}

/**
 * After holiday calendar changes: create missing non-holiday occurrences,
 * then drop (or cancel if attendance exists) occurrences that fall on holidays.
 */
export async function applyHolidaysToYearOccurrences(
  academicYearId: string,
  supabase: SupabaseClient
): Promise<{ created: number; skipped: number; removed: number; cancelled: number }> {
  const gen = await generateLessonOccurrences(undefined, academicYearId, supabase);

  const { data: periods, error: periodError } = await supabase
    .from("holiday_periods")
    .select("start_date, end_date");
  if (periodError) {
    if (isMissingHolidayTable(periodError)) {
      return { created: gen.created, skipped: gen.skipped, removed: 0, cancelled: 0 };
    }
    throw periodError;
  }

  const holidays = holidayDateSet(periods ?? []);
  if (holidays.size === 0) {
    return { created: gen.created, skipped: gen.skipped, removed: 0, cancelled: 0 };
  }

  type HolidayOcc = {
    id: string;
    occurrence_date: string;
    status: string;
    is_manual?: boolean | null;
  };
  const holidayManualProbe = await supabase
    .from("lesson_occurrences")
    .select("is_manual")
    .limit(1);
  const holidayWithManual = !(
    holidayManualProbe.error && isMissingManualOccurrenceColumn(holidayManualProbe.error)
  );
  const holidayOccColumns = holidayWithManual
    ? "id, occurrence_date, status, is_manual, lessons!inner(academic_year_id)"
    : "id, occurrence_date, status, lessons!inner(academic_year_id)";
  const occs = await fetchAllPages<HolidayOcc>((from, to) =>
    supabase
      .from("lesson_occurrences")
      .select(holidayOccColumns)
      .eq("lessons.academic_year_id", academicYearId)
      .range(from, to) as PromiseLike<{
      data: HolidayOcc[] | null;
      error: { message: string } | null;
    }>
  );

  // Manual extra dates on a holiday stay (secretary added them on purpose).
  const onHoliday = occs.filter(
    (o) =>
      holidays.has(o.occurrence_date) &&
      o.status !== "cancelled" &&
      !o.is_manual
  );
  if (onHoliday.length === 0) {
    return { created: gen.created, skipped: gen.skipped, removed: 0, cancelled: 0 };
  }

  const ids = onHoliday.map((o) => o.id);
  const attended = new Set<string>();
  await chunkedIn(ids, 200, async (chunk) => {
    const { data: att, error } = await supabase
      .from("attendance")
      .select("lesson_occurrence_id")
      .in("lesson_occurrence_id", chunk);
    if (error) throw error;
    for (const row of att ?? []) attended.add(row.lesson_occurrence_id);
  });

  const toDelete = ids.filter((id) => !attended.has(id));
  const toCancel = ids.filter((id) => attended.has(id));
  let removed = 0;
  let cancelled = 0;

  await chunkedIn(toDelete, 200, async (chunk) => {
    const { error } = await supabase.from("lesson_occurrences").delete().in("id", chunk);
    if (error) throw error;
    removed += chunk.length;
  });
  await chunkedIn(toCancel, 200, async (chunk) => {
    const { error } = await supabase
      .from("lesson_occurrences")
      .update({ status: "cancelled" })
      .in("id", chunk);
    if (error) throw error;
    cancelled += chunk.length;
  });

  return { created: gen.created, skipped: gen.skipped, removed, cancelled };
}

/** Shared holiday calendar — refresh occurrences for every academic year. */
export async function applyHolidaysToAllOccurrences(supabase: SupabaseClient) {
  const { data: years, error } = await supabase.from("academic_years").select("id");
  if (error) throw error;
  let created = 0;
  let skipped = 0;
  let removed = 0;
  let cancelled = 0;
  for (const year of years ?? []) {
    const result = await applyHolidaysToYearOccurrences(year.id, supabase);
    created += result.created;
    skipped += result.skipped;
    removed += result.removed;
    cancelled += result.cancelled;
  }
  return { created, skipped, removed, cancelled };
}

/**
 * Fix leftover scheduled meetings on one holiday/cancelled-studies date
 * (for calendars saved before full paging). Does not delete attendance marks.
 */
export async function scrubScheduledOccurrencesOnDate(
  academicYearId: string,
  date: string,
  supabase: SupabaseClient
): Promise<{ removed: number; cancelled: number }> {
  const iso = date.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return { removed: 0, cancelled: 0 };

  type ScrubOcc = { id: string; status: string; is_manual?: boolean | null };
  const scrubManualProbe = await supabase
    .from("lesson_occurrences")
    .select("is_manual")
    .limit(1);
  const scrubWithManual = !(
    scrubManualProbe.error && isMissingManualOccurrenceColumn(scrubManualProbe.error)
  );
  const scrubColumns = scrubWithManual
    ? "id, status, is_manual, lessons!inner(academic_year_id)"
    : "id, status, lessons!inner(academic_year_id)";
  const occs = await fetchAllPages<ScrubOcc>((from, to) =>
    supabase
      .from("lesson_occurrences")
      .select(scrubColumns)
      .eq("lessons.academic_year_id", academicYearId)
      .eq("occurrence_date", iso)
      .neq("status", "cancelled")
      .range(from, to) as PromiseLike<{
      data: ScrubOcc[] | null;
      error: { message: string } | null;
    }>
  );
  const autoOccs = occs.filter((o) => !o.is_manual);
  if (autoOccs.length === 0) return { removed: 0, cancelled: 0 };

  const ids = autoOccs.map((o) => o.id);
  const attended = new Set<string>();
  await chunkedIn(ids, 200, async (chunk) => {
    const { data: att, error } = await supabase
      .from("attendance")
      .select("lesson_occurrence_id")
      .in("lesson_occurrence_id", chunk);
    if (error) throw error;
    for (const row of att ?? []) attended.add(row.lesson_occurrence_id);
  });

  const toDelete = ids.filter((id) => !attended.has(id));
  const toCancel = ids.filter((id) => attended.has(id));
  let removed = 0;
  let cancelled = 0;

  await chunkedIn(toDelete, 200, async (chunk) => {
    const { error } = await supabase.from("lesson_occurrences").delete().in("id", chunk);
    if (error) throw error;
    removed += chunk.length;
  });
  await chunkedIn(toCancel, 200, async (chunk) => {
    const { error } = await supabase
      .from("lesson_occurrences")
      .update({ status: "cancelled" })
      .in("id", chunk);
    if (error) throw error;
    cancelled += chunk.length;
  });

  return { removed, cancelled };
}
