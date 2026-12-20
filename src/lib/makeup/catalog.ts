/** Settings catalogs for makeup exam date + price, chosen on the makeup screen. */

export const MAKEUP_CATALOG_PATCH =
  "חסרות טבלאות תאריכי/מחירי מבחני השלמה. הריצי ב-Supabase SQL Editor את supabase/patches/046_makeup_exam_dates_and_prices.sql ואז רענני.";

export function isMissingMakeupCatalog(
  error: { message?: string; code?: string } | null | undefined
): boolean {
  if (!error) return false;
  const msg = `${error.message ?? ""} ${error.code ?? ""}`;
  return /makeup_exam_dates|makeup_exam_prices|exam_date_id|exam_price_id|schema cache|PGRST205|PGRST204|42P01/i.test(
    msg
  );
}

export function formatMakeupPrice(amount: number | string | null | undefined): string {
  const n = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(n)) return "—";
  return `${n.toLocaleString("he-IL", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ₪`;
}

export function parseMakeupPrice(raw: string): number | { error: string } {
  const text = raw.trim().replace(",", ".");
  if (!text) return { error: "יש להזין מחיר." };
  const n = Number(text);
  if (!Number.isFinite(n) || n < 0) return { error: "המחיר חייב להיות מספר שאינו שלילי." };
  if (n > 999999.99) return { error: "המחיר גבוה מדי." };
  return Math.round(n * 100) / 100;
}
