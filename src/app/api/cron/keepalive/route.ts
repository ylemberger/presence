import { NextResponse } from "next/server";
import { isValidCronRequest } from "@/lib/auth/cron-auth";
import { createServiceRoleClient } from "@/lib/supabase/admin";

/**
 * Keeps the free-tier Supabase project from pausing, and refreshes planner stats.
 * Does not delete rows. VACUUM cannot run inside a Postgres function — autovacuum handles that.
 */
export async function GET(request: Request) {
  if (!isValidCronRequest(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let supabase;
  try {
    supabase = createServiceRoleClient();
  } catch {
    return NextResponse.json({ error: "Server misconfigured" }, { status: 500 });
  }

  // Touch the DB so a free project is not marked inactive / paused.
  const { data: year, error: wakeError } = await supabase
    .from("academic_years")
    .select("id")
    .eq("is_active", true)
    .limit(1)
    .maybeSingle();

  if (wakeError) {
    return NextResponse.json({ error: "Database wake failed" }, { status: 503 });
  }

  const { data: maintain, error: maintainError } = await supabase.rpc(
    "maintain_presence_stats"
  );

  if (maintainError) {
    // Wake still succeeded — report partial so cron logs show the DB was touched.
    return NextResponse.json(
      {
        ok: true,
        woke: true,
        activeYearId: year?.id ?? null,
        maintain: null,
        maintainError: "stats refresh unavailable — run patch 038",
      },
      { status: 200 }
    );
  }

  return NextResponse.json({
    ok: true,
    woke: true,
    activeYearId: year?.id ?? null,
    maintain,
  });
}

export async function POST() {
  return NextResponse.json({ error: "Method not allowed" }, { status: 405 });
}
