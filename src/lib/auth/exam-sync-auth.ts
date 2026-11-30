import { timingSafeEqual } from "crypto";

function normalizeSecret(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
}

/** Shared secret for the exams system to pull catalog/teachers/lessons (read-only). */
export function isValidExamSyncRequest(authHeader: string | null): boolean {
  const secret = normalizeSecret(
    process.env.PRESENCE_SYNC_SECRET || process.env.EXAM_SYNC_SECRET,
  );
  const header = String(authHeader ?? "").trim();
  if (!secret || !header.toLowerCase().startsWith("bearer ")) return false;

  const token = normalizeSecret(header.slice(header.indexOf(" ") + 1));
  const expected = Buffer.from(secret, "utf8");
  const received = Buffer.from(token, "utf8");
  if (expected.length !== received.length || expected.length === 0) return false;

  return timingSafeEqual(expected, received);
}
