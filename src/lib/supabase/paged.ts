import type { SupabaseClient } from "@supabase/supabase-js";

const PAGE_SIZE = 1000;
const MAX_ROWS = 50000;

/** PostgREST returns at most 1000 rows unless the query is paged. */
export async function fetchAllPages<T>(
  load: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  options?: { strict?: boolean; parallel?: number }
): Promise<T[]> {
  const rows: T[] = [];
  const width = Math.max(1, Math.floor(options?.parallel ?? 1));
  let from = 0;
  let step = 1;
  while (from < MAX_ROWS) {
    const starts: number[] = [];
    for (let i = 0; i < step && from + i * PAGE_SIZE < MAX_ROWS; i += 1) {
      starts.push(from + i * PAGE_SIZE);
    }
    const results =
      starts.length === 1
        ? [await load(from, from + PAGE_SIZE - 1)]
        : await Promise.all(starts.map((start) => load(start, start + PAGE_SIZE - 1)));
    for (const { data, error } of results) {
      if (error) {
        if (options?.strict) throw new Error(error.message);
        console.error("paged select failed");
        return rows;
      }
      const batch = data ?? [];
      for (const row of batch) rows.push(row);
      if (batch.length < PAGE_SIZE) return rows;
    }
    from += starts.length * PAGE_SIZE;
    step = width;
  }
  return rows;
}

export function chunkIds(ids: string[], size = 80): string[][] {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  return chunks;
}

/** Run tasks with a bounded number in flight, keeping input order in the result. */
export async function mapWithLimit<T, R>(
  items: T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

/** Start an independent read early; the caller still awaits the returned promise. */
export function startEarly<T>(promise: PromiseLike<T>): Promise<T> {
  const started = Promise.resolve(promise);
  started.catch(() => undefined);
  return started;
}

/** Every matching lesson link, past the default 1000-row cap. */
export async function fetchAssignmentsByLessons<T>(
  supabase: SupabaseClient,
  lessonIds: string[],
  columns: string,
  openOnly = false
): Promise<T[]> {
  if (lessonIds.length === 0) return [];
  const pages = await Promise.all(
    chunkIds(lessonIds).map((chunk) =>
      fetchAllPages<T>((from, to) => {
        let query = supabase
          .from("student_lesson_assignments")
          .select(columns)
          .in("lesson_id", chunk);
        if (openOnly) query = query.is("end_date", null);
        return query.range(from, to) as PromiseLike<{
          data: T[] | null;
          error: { message: string } | null;
        }>;
      })
    )
  );
  return pages.flat();
}
