import { timingSafeEqual } from "crypto";

function normalizeSecret(value: string | null | undefined): string {
  return String(value ?? "")
    .replace(/^\uFEFF/, "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .trim();
}

function acceptedSecrets(): string[] {
  const values = [process.env.PRESENCE_SYNC_SECRET, process.env.EXAM_SYNC_SECRET]
    .map((value) => normalizeSecret(value))
    .filter((value) => value.length >= 24);
  return [...new Set(values)];
}

/** Shared secret for the exams system to pull catalog, teachers, and lessons. Read-only. */
export function isValidExamSyncRequest(authHeader: string | null): boolean {
  const secrets = acceptedSecrets();
  const header = String(authHeader ?? "").trim();
  if (secrets.length === 0 || !header.toLowerCase().startsWith("bearer ")) return false;

  const token = normalizeSecret(header.slice(header.indexOf(" ") + 1));
  const received = Buffer.from(token, "utf8");
  if (received.length < 24) return false;

  return secrets.some((secret) => {
    const expected = Buffer.from(secret, "utf8");
    if (expected.length !== received.length) return false;
    return timingSafeEqual(expected, received);
  });
}
