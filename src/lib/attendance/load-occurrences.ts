import type { SupabaseClient } from "@supabase/supabase-js";
import { chunkIds, fetchAllPages } from "@/lib/supabase/paged";
import {
  isMissingManualOccurrenceColumn,
  isMissingOccurrenceHourColumn,
} from "@/lib/lessons/occurrences";

export type SkinnyOccurrence = {
  id: string;
  occurrence_date: string;
  status: string;
  lesson_id: string;
  lesson_number: number | null;
  /** Extra date from «הוספת תאריך ידני»; soft-sync must keep these. */
  is_manual?: boolean;
};

/** After the first probe, skip the extra round-trip for lesson_number column presence. */
let occurrenceHourColumn: "yes" | "no" | "unknown" = "unknown";
/** After the first probe, skip the extra round-trip for is_manual column presence. */
let occurrenceManualColumn: "yes" | "no" | "unknown" = "unknown";

/** Prefer SQL aggregate RPC; fall back to row download if the function is missing. */
let attendanceCountRpc: "yes" | "no" | "unknown" = "unknown";

function occurrenceQuery(
  supabase: SupabaseClient,
  opts: {
    lessonIds: string[];
    lessonId?: string;
    fromDate?: string;
    toDate?: string;
    includeCancelled: boolean;
    withHour: boolean;
    withManual: boolean;
    from: number;
    to: number;
  }
) {
  const parts = ["id", "occurrence_date", "status", "lesson_id"];
  if (opts.withHour) parts.push("lesson_number");
  if (opts.withManual) parts.push("is_manual");
  let query = supabase.from("lesson_occurrences").select(parts.join(", ")).order("occurrence_date");
  if (opts.withHour) query = query.order("lesson_number");
  if (opts.lessonId) query = query.eq("lesson_id", opts.lessonId);
  else if (opts.lessonIds.length > 0) query = query.in("lesson_id", opts.lessonIds);
  if (opts.fromDate) query = query.gte("occurrence_date", opts.fromDate);
  if (opts.toDate) query = query.lte("occurrence_date", opts.toDate);
  if (!opts.includeCancelled) query = query.neq("status", "cancelled");
  return query.range(opts.from, opts.to);
}

function asSkinny(
  rows: Array<{
    id: string;
    occurrence_date: string;
    status: string;
    lesson_id: string;
    lesson_number?: number | null;
    is_manual?: boolean | null;
  }>
): SkinnyOccurrence[] {
  return rows.map((row) => ({
    id: row.id,
    occurrence_date: row.occurrence_date,
    status: row.status,
    lesson_id: row.lesson_id,
    lesson_number: row.lesson_number ?? null,
    is_manual: Boolean(row.is_manual),
  }));
}

type OccRow = {
  id: string;
  occurrence_date: string;
  status: string;
  lesson_id: string;
  lesson_number?: number | null;
  is_manual?: boolean | null;
};

async function loadOccurrencePages(
  supabase: SupabaseClient,
  opts: {
    lessonChunks: string[][];
    lessonId?: string;
    fromDate?: string;
    toDate?: string;
    includeCancelled: boolean;
    withHour: boolean;
    withManual: boolean;
  }
): Promise<OccRow[]> {
  const pages = await Promise.all(
    opts.lessonChunks.map((chunk) =>
      fetchAllPages<OccRow>((from, to) =>
        occurrenceQuery(supabase, {
          lessonIds: chunk,
          lessonId: opts.lessonId,
          fromDate: opts.fromDate,
          toDate: opts.toDate,
          includeCancelled: opts.includeCancelled,
          withHour: opts.withHour,
          withManual: opts.withManual,
          from,
          to,
        }) as PromiseLike<{ data: OccRow[] | null; error: { message: string } | null }>
      )
    )
  );
  return pages.flat();
}

/**
 * Month/day calendar: date-range query scoped to this year's lesson ids in SQL
 * (chunked `.in`), not "all dates then filter in memory".
 */
async function loadOccurrencesByDateRange(
  supabase: SupabaseClient,
  opts: {
    yearLessonIds: string[];
    fromDate: string;
    toDate: string;
    includeCancelled: boolean;
    withHour: boolean;
    withManual: boolean;
  }
): Promise<OccRow[]> {
  if (opts.yearLessonIds.length === 0) return [];
  return loadOccurrencePages(supabase, {
    lessonChunks: chunkIds(opts.yearLessonIds),
    fromDate: opts.fromDate,
    toDate: opts.toDate,
    includeCancelled: opts.includeCancelled,
    withHour: opts.withHour,
    withManual: opts.withManual,
  });
}

/**
 * Manual «הוספת תאריך ידני» / reassigned meetings for these lessons, even outside
 * the activity-range window used for automatic schedule fills.
 */
export async function fetchManualOccurrencesForLessons(
  supabase: SupabaseClient,
  lessonIds: string[],
  fromDate: string,
  toDate: string
): Promise<SkinnyOccurrence[]> {
  if (lessonIds.length === 0) return [];
  if (occurrenceManualColumn === "no") return [];

  const withHour = occurrenceHourColumn !== "no";
  let columnMissing = false;
  const pages = await Promise.all(
    chunkIds(lessonIds).map((chunk) =>
      fetchAllPages<OccRow>((from, to) => {
        const parts = ["id", "occurrence_date", "status", "lesson_id", "is_manual"];
        if (withHour) parts.push("lesson_number");
        let query = supabase
          .from("lesson_occurrences")
          .select(parts.join(", "))
          .in("lesson_id", chunk)
          .eq("is_manual", true)
          .gte("occurrence_date", fromDate)
          .lte("occurrence_date", toDate)
          .order("occurrence_date");
        if (withHour) query = query.order("lesson_number");
        return query.range(from, to) as PromiseLike<{
          data: OccRow[] | null;
          error: { message: string } | null;
        }>;
      }).catch((err) => {
        if (isMissingManualOccurrenceColumn(err as { message?: string })) {
          columnMissing = true;
          occurrenceManualColumn = "no";
          return [] as OccRow[];
        }
        throw err;
      })
    )
  );
  if (columnMissing) return [];
  occurrenceManualColumn = "yes";
  return asSkinny(pages.flat());
}

/** All matching occurrences, past the 1000-row cap. Skinny rows — lesson metadata comes from the shell. */
export async function fetchSkinnyOccurrences(
  supabase: SupabaseClient,
  opts: {
    yearLessonIds: string[];
    lessonId?: string;
    fromDate?: string;
    toDate?: string;
    includeCancelled?: boolean;
    /** Prefer per-lesson queries (for a few lessons over a long date range). */
    chunkByLesson?: boolean;
  }
): Promise<SkinnyOccurrence[]> {
  const includeCancelled = Boolean(opts.includeCancelled);
  const lessonId = opts.lessonId;
  const lessonChunks = lessonId ? [[lessonId]] : chunkIds(opts.yearLessonIds);
  if (!lessonId && opts.yearLessonIds.length === 0) return [];
  if (lessonId && lessonChunks.length === 0) return [];

  let withHour = occurrenceHourColumn !== "no";
  let withManual = occurrenceManualColumn !== "no";
  if (occurrenceHourColumn === "unknown" || occurrenceManualColumn === "unknown") {
    const probeChunk = lessonId ? [lessonId] : opts.yearLessonIds.slice(0, 1);
    const probeBoth = await occurrenceQuery(supabase, {
      lessonIds: probeChunk,
      lessonId,
      fromDate: opts.fromDate,
      toDate: opts.toDate,
      includeCancelled,
      withHour: true,
      withManual: true,
      from: 0,
      to: 0,
    });
    if (!probeBoth.error) {
      withHour = true;
      withManual = true;
      occurrenceHourColumn = "yes";
      occurrenceManualColumn = "yes";
    } else {
      if (isMissingOccurrenceHourColumn(probeBoth.error)) {
        withHour = false;
        occurrenceHourColumn = "no";
      } else if (occurrenceHourColumn === "unknown") {
        withHour = true;
        occurrenceHourColumn = "yes";
      }
      if (isMissingManualOccurrenceColumn(probeBoth.error)) {
        withManual = false;
        occurrenceManualColumn = "no";
      } else if (occurrenceManualColumn === "unknown") {
        const probeManual = await occurrenceQuery(supabase, {
          lessonIds: probeChunk,
          lessonId,
          fromDate: opts.fromDate,
          toDate: opts.toDate,
          includeCancelled,
          withHour,
          withManual: true,
          from: 0,
          to: 0,
        });
        if (probeManual.error && isMissingManualOccurrenceColumn(probeManual.error)) {
          withManual = false;
          occurrenceManualColumn = "no";
        } else if (!probeManual.error) {
          withManual = true;
          occurrenceManualColumn = "yes";
        } else {
          withManual = false;
          occurrenceManualColumn = "no";
        }
      }
    }
  }

  if (!lessonId && opts.fromDate && opts.toDate && !opts.chunkByLesson) {
    return asSkinny(
      await loadOccurrencesByDateRange(supabase, {
        yearLessonIds: opts.yearLessonIds,
        fromDate: opts.fromDate,
        toDate: opts.toDate,
        includeCancelled,
        withHour,
        withManual,
      })
    );
  }

  return asSkinny(
    await loadOccurrencePages(supabase, {
      lessonChunks: lessonChunks.length > 0 ? lessonChunks : [[]],
      lessonId,
      fromDate: opts.fromDate,
      toDate: opts.toDate,
      includeCancelled,
      withHour,
      withManual,
    })
  );
}

export async function fetchAttendanceForOccurrences<T extends Record<string, unknown>>(
  supabase: SupabaseClient,
  occurrenceIds: string[],
  columns: string,
  studentIds?: string | string[],
  options?: { strict?: boolean }
): Promise<T[]> {
  if (occurrenceIds.length === 0) return [];
  const studentFilter = Array.isArray(studentIds)
    ? studentIds.filter(Boolean)
    : studentIds
      ? [studentIds]
      : [];
  const studentChunks =
    studentFilter.length > 1 ? chunkIds(studentFilter) : [studentFilter];
  const pages = await Promise.all(
    chunkIds(occurrenceIds).flatMap((chunk) =>
      studentChunks.map((students) =>
        fetchAllPages<T>(
          (from, to) => {
            let query = supabase
              .from("attendance")
              .select(columns)
              .in("lesson_occurrence_id", chunk);
            if (students.length === 1) query = query.eq("student_id", students[0]);
            else if (students.length > 1) query = query.in("student_id", students);
            return query.range(from, to) as PromiseLike<{
              data: T[] | null;
              error: { message: string } | null;
            }>;
          },
          options
        )
      )
    )
  );
  return pages.flat();
}

function isMissingRpcError(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  const msg = (error.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "42883" ||
    msg.includes("could not find the function") ||
    msg.includes("attendance_mark_counts")
  );
}

async function fetchAttendanceCountsViaRpc(
  supabase: SupabaseClient,
  occurrenceIds: string[],
  studentFilter: string[]
): Promise<Map<string, number> | null> {
  const counts = new Map<string, number>();
  const chunks = chunkIds(occurrenceIds);
  for (const chunk of chunks) {
    const { data, error } = await supabase.rpc("attendance_mark_counts", {
      p_occurrence_ids: chunk,
      p_student_ids: studentFilter.length > 0 ? studentFilter : null,
    });
    if (error) {
      if (isMissingRpcError(error)) return null;
      console.error("attendance mark counts rpc failed");
      return null;
    }
    for (const row of (data ?? []) as Array<{
      lesson_occurrence_id: string;
      mark_count: number | string;
    }>) {
      counts.set(row.lesson_occurrence_id, Number(row.mark_count) || 0);
    }
  }
  return counts;
}

/** How many marks per meeting — SQL aggregate when available; otherwise skinny ids. */
export async function fetchAttendanceCountsByOccurrence(
  supabase: SupabaseClient,
  occurrenceIds: string[],
  studentIds?: string | string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (occurrenceIds.length === 0) return counts;
  const studentFilter = Array.isArray(studentIds)
    ? studentIds.filter(Boolean)
    : studentIds
      ? [studentIds]
      : [];

  if (attendanceCountRpc !== "no") {
    const viaRpc = await fetchAttendanceCountsViaRpc(supabase, occurrenceIds, studentFilter);
    if (viaRpc) {
      attendanceCountRpc = "yes";
      return viaRpc;
    }
    if (attendanceCountRpc === "unknown") attendanceCountRpc = "no";
  }

  const rows = await fetchAttendanceForOccurrences<{ lesson_occurrence_id: string }>(
    supabase,
    occurrenceIds,
    "lesson_occurrence_id",
    studentFilter
  );
  for (const row of rows) {
    counts.set(row.lesson_occurrence_id, (counts.get(row.lesson_occurrence_id) ?? 0) + 1);
  }
  return counts;
}

export type MarkedOccurrence = {
  id: string;
  lesson_id: string;
  occurrence_date: string;
};

/**
 * Meetings that already have at least one attendance mark.
 * Uses the existing count RPC when available; otherwise counts attendance rows.
 */
export async function fetchMarkedOccurrencesForLessons(
  supabase: SupabaseClient,
  lessonIds: string[]
): Promise<MarkedOccurrence[]> {
  if (lessonIds.length === 0) return [];

  const occurrencePages = await Promise.all(
    chunkIds(lessonIds).map((chunk) =>
      fetchAllPages<MarkedOccurrence>((from, to) =>
        supabase
          .from("lesson_occurrences")
          .select("id, lesson_id, occurrence_date")
          .in("lesson_id", chunk)
          .order("occurrence_date")
          .order("id")
          .range(from, to)
      )
    )
  );
  const occurrences = occurrencePages.flat();
  if (occurrences.length === 0) return [];

  const counts = await fetchAttendanceCountsByOccurrence(
    supabase,
    occurrences.map((row) => row.id)
  );
  const seen = new Set<string>();
  const marked: MarkedOccurrence[] = [];
  for (const row of occurrences) {
    if (!row.id || !row.lesson_id || seen.has(row.id)) continue;
    if ((counts.get(row.id) ?? 0) <= 0) continue;
    seen.add(row.id);
    marked.push({
      id: row.id,
      lesson_id: row.lesson_id,
      occurrence_date: row.occurrence_date,
    });
  }
  return marked;
}
