import type { SupabaseClient } from "@supabase/supabase-js";
import { parseIsoDate, toIsoDate } from "@/lib/dates/hebrew";
import { occupiedLessonNumbers } from "@/lib/lessons/hours";
import { fetchAllPages } from "@/lib/supabase/paged";
import type { WeeklySlot } from "@/lib/lessons/weekly-slots";

type OccRow = {
  id: string;
  occurrence_date: string;
  lesson_number: number | null;
  status: string;
};

export type DayMovePlan = {
  fromDay: number;
  toDay: number;
  hours: number[];
};

/** Same calendar week, Sunday–Saturday. */
export function dateOnSameWeekWeekday(iso: string, weekday: number): string {
  const date = parseIsoDate(iso.slice(0, 10));
  date.setDate(date.getDate() + (weekday - date.getDay()));
  return toIsoDate(date);
}

/**
 * Match stored slots to the edited slots the same way a day change is allowed:
 * start hour stays, hours are not shortened. A different weekday is a move.
 */
export function plannedDayMoves(stored: WeeklySlot[], next: WeeklySlot[]): DayMovePlan[] {
  const used = new Set<number>();
  const moves: DayMovePlan[] = [];
  for (const old of stored) {
    const idx = next.findIndex(
      (slot, index) =>
        !used.has(index) &&
        slot.lessonNumber === old.lessonNumber &&
        slot.periodCount >= old.periodCount
    );
    if (idx < 0) continue;
    used.add(idx);
    const target = next[idx];
    if (target.dayOfWeek === old.dayOfWeek) continue;
    moves.push({
      fromDay: old.dayOfWeek,
      toDay: target.dayOfWeek,
      hours: occupiedLessonNumbers(old.lessonNumber, old.periodCount),
    });
  }
  return moves;
}

async function loadLessonOccurrences(
  supabase: SupabaseClient,
  lessonId: string
): Promise<OccRow[] | { error: string }> {
  try {
    return await fetchAllPages<OccRow>((from, to) =>
      supabase
        .from("lesson_occurrences")
        .select("id, occurrence_date, lesson_number, status")
        .eq("lesson_id", lessonId)
        .order("occurrence_date")
        .order("lesson_number")
        .range(from, to)
    );
  } catch {
    return { error: "לא ניתן לקרוא את מפגשי השיעור. לא הועבר כלום." };
  }
}

async function markedIds(
  supabase: SupabaseClient,
  ids: string[]
): Promise<Set<string> | { error: string }> {
  const marked = new Set<string>();
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const { data, error } = await supabase
      .from("attendance")
      .select("lesson_occurrence_id")
      .in("lesson_occurrence_id", chunk);
    if (error) return { error: "לא ניתן לבדוק נוכחות במפגש היעד. לא הועבר כלום." };
    for (const row of data ?? []) marked.add(row.lesson_occurrence_id);
  }
  return marked;
}

async function deleteEmptyOccurrences(
  supabase: SupabaseClient,
  ids: string[]
): Promise<{ error?: string }> {
  if (ids.length === 0) return {};
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const { error } = await supabase.from("lesson_occurrences").delete().in("id", chunk);
    if (error) return { error: "לא ניתן לפנות מפגש ריק ביום היעד. לא הועבר כלום." };
    const { data: stillThere, error: checkError } = await supabase
      .from("lesson_occurrences")
      .select("id")
      .in("id", chunk);
    if (checkError || (stillThere?.length ?? 0) > 0) {
      return { error: "לא ניתן לפנות מפגש ריק ביום היעד. לא הועבר כלום." };
    }
  }
  return {};
}

async function applyDateMoves(
  supabase: SupabaseClient,
  moves: { id: string; toDate: string }[],
  markManual: boolean
): Promise<{ error?: string }> {
  for (const move of moves) {
    const patch = markManual
      ? { occurrence_date: move.toDate, is_manual: true, gap_handling: null }
      : { occurrence_date: move.toDate, gap_handling: null };
    let { error } = await supabase.from("lesson_occurrences").update(patch).eq("id", move.id);
    if (error && markManual && /is_manual/i.test(`${error.message ?? ""} ${error.code ?? ""}`)) {
      ({ error } = await supabase
        .from("lesson_occurrences")
        .update({ occurrence_date: move.toDate, gap_handling: null })
        .eq("id", move.id));
    }
    if (error) return { error: "העברת המפגש ליום האחר נכשלה. לא כל המפגשים הועברו." };
  }

  const ids = moves.map((move) => move.id);
  const confirmed: { id: string; occurrence_date: string }[] = [];
  for (let i = 0; i < ids.length; i += 80) {
    const chunk = ids.slice(i, i + 80);
    const { data, error } = await supabase
      .from("lesson_occurrences")
      .select("id, occurrence_date")
      .in("id", chunk);
    if (error) return { error: "ההעברה לא אושרה מהמסד. רענני ובדקי את התאריך." };
    confirmed.push(...(data ?? []));
  }
  const byId = new Map(confirmed.map((row) => [row.id, String(row.occurrence_date).slice(0, 10)]));
  const missed = moves.filter((move) => byId.get(move.id) !== move.toDate);
  if (missed.length > 0) {
    return { error: "לא כל המפגשים עברו ליום החדש. לא מדווחים הצלחה." };
  }
  return {};
}

function clashOnTarget(
  rows: OccRow[],
  movingIds: Set<string>,
  toDate: string,
  hour: number
): OccRow | undefined {
  return rows.find(
    (row) =>
      !movingIds.has(row.id) &&
      String(row.occurrence_date).slice(0, 10) === toDate &&
      row.lesson_number === hour &&
      row.status !== "cancelled"
  );
}

/** Move every meeting of this lesson on fromDate to toDate. Marks stay on the same rows. */
export async function moveLessonMeetingsToDate(
  supabase: SupabaseClient,
  lessonId: string,
  fromDate: string,
  toDate: string
): Promise<{ error: string } | { occurrenceId: string; moved: number }> {
  if (fromDate === toDate) return { error: "בחרי תאריך אחר. לא הועבר כלום." };

  const loaded = await loadLessonOccurrences(supabase, lessonId);
  if ("error" in loaded) return loaded;

  const source = loaded.filter(
    (row) =>
      String(row.occurrence_date).slice(0, 10) === fromDate && row.status !== "cancelled"
  );
  if (source.length === 0) {
    return { error: "אין מפגש פתוח בתאריך הזה. לא הועבר כלום." };
  }

  const movingIds = new Set(source.map((row) => row.id));
  const emptyClashIds: string[] = [];
  for (const row of source) {
    if (row.lesson_number == null) {
      return { error: "למפגש חסרה שעה. לא הועבר כלום." };
    }
    const clash = clashOnTarget(loaded, movingIds, toDate, row.lesson_number);
    if (!clash) continue;
    emptyClashIds.push(clash.id);
  }

  if (emptyClashIds.length > 0) {
    const marked = await markedIds(supabase, emptyClashIds);
    if ("error" in marked) return marked;
    if (emptyClashIds.some((id) => marked.has(id))) {
      return {
        error:
          "ביום היעד כבר יש מפגש עם סימוני נוכחות באותה שעה. אפסי קודם את המפגש שם, או בחרי תאריך אחר. לא דורסים סימונים.",
      };
    }
    const cleared = await deleteEmptyOccurrences(supabase, emptyClashIds);
    if (cleared.error) return { error: cleared.error };
  }

  const applied = await applyDateMoves(
    supabase,
    source.map((row) => ({ id: row.id, toDate })),
    true
  );
  if (applied.error) return { error: applied.error };

  const first = [...source].sort(
    (a, b) => (a.lesson_number ?? 0) - (b.lesson_number ?? 0)
  )[0];
  return { occurrenceId: first.id, moved: source.length };
}

/** Before saving a weekday change: refuse if the target day already has marks. */
export async function preflightMarkedDayMoves(
  supabase: SupabaseClient,
  lessonId: string,
  moves: DayMovePlan[]
): Promise<{ error?: string }> {
  if (moves.length === 0) return {};
  const loaded = await loadLessonOccurrences(supabase, lessonId);
  if ("error" in loaded) return loaded;

  const planned: { id: string; toDate: string; hour: number }[] = [];
  for (const row of loaded) {
    if (row.status === "cancelled" || row.lesson_number == null) continue;
    const date = String(row.occurrence_date).slice(0, 10);
    const weekday = parseIsoDate(date).getDay();
    const move = moves.find(
      (item) => item.fromDay === weekday && item.hours.includes(row.lesson_number as number)
    );
    if (!move) continue;
    planned.push({
      id: row.id,
      toDate: dateOnSameWeekWeekday(date, move.toDay),
      hour: row.lesson_number,
    });
  }
  if (planned.length === 0) return {};

  const targetKeys = new Set<string>();
  for (const item of planned) {
    const key = `${item.toDate}|${item.hour}`;
    if (targetKeys.has(key)) {
      return { error: "שני מפגשים היו נוחתים על אותו יום ואותה שעה. לא נשמר." };
    }
    targetKeys.add(key);
  }

  const movingIds = new Set(planned.map((item) => item.id));
  const clashIds: string[] = [];
  for (const item of planned) {
    const clash = clashOnTarget(loaded, movingIds, item.toDate, item.hour);
    if (clash) clashIds.push(clash.id);
  }
  if (clashIds.length === 0) return {};
  const marked = await markedIds(supabase, clashIds);
  if ("error" in marked) return marked;
  if (clashIds.some((id) => marked.has(id))) {
    return {
      error:
        "ביום החדש כבר יש מפגש עם סימוני נוכחות באותה שעה. אפסי קודם את המפגש שם. לא דורסים סימונים.",
    };
  }
  return {};
}

/** After the template day changed: move marked meetings, with their attendance, onto the new weekday. */
export async function moveMarkedMeetingsForDayChange(
  supabase: SupabaseClient,
  lessonId: string,
  moves: DayMovePlan[]
): Promise<{ error?: string; moved: number }> {
  if (moves.length === 0) return { moved: 0 };
  const loaded = await loadLessonOccurrences(supabase, lessonId);
  if ("error" in loaded) return { error: loaded.error, moved: 0 };

  const planned: { id: string; toDate: string; hour: number }[] = [];
  for (const row of loaded) {
    if (row.status === "cancelled" || row.lesson_number == null) continue;
    const date = String(row.occurrence_date).slice(0, 10);
    const weekday = parseIsoDate(date).getDay();
    const move = moves.find(
      (item) => item.fromDay === weekday && item.hours.includes(row.lesson_number as number)
    );
    if (!move) continue;
    planned.push({
      id: row.id,
      toDate: dateOnSameWeekWeekday(date, move.toDay),
      hour: row.lesson_number,
    });
  }
  if (planned.length === 0) return { moved: 0 };

  const movingIds = new Set(planned.map((item) => item.id));
  const emptyClashIds: string[] = [];
  for (const item of planned) {
    const clash = clashOnTarget(loaded, movingIds, item.toDate, item.hour);
    if (!clash) continue;
    emptyClashIds.push(clash.id);
  }
  if (emptyClashIds.length > 0) {
    const marked = await markedIds(supabase, emptyClashIds);
    if ("error" in marked) return { error: marked.error, moved: 0 };
    if (emptyClashIds.some((id) => marked.has(id))) {
      return {
        error:
          "ביום החדש כבר יש מפגש עם סימוני נוכחות באותה שעה. השיעור נשמר, אבל המפגשים לא הועברו.",
        moved: 0,
      };
    }
    const cleared = await deleteEmptyOccurrences(supabase, emptyClashIds);
    if (cleared.error) return { error: cleared.error, moved: 0 };
  }

  const applied = await applyDateMoves(
    supabase,
    planned.map((item) => ({ id: item.id, toDate: item.toDate })),
    false
  );
  if (applied.error) return { error: applied.error, moved: 0 };
  return { moved: planned.length };
}
