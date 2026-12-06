export const ABSENCE_REASONS = [
  { value: "illness", label: "מחלה" },
  { value: "permission", label: "רשות" },
  { value: "family", label: "משפחתי" },
  { value: "unexcused", label: "לא מוצדק" },
] as const;

export const ABSENCE_NOTE_MAX = 200;

export type AbsenceReason = (typeof ABSENCE_REASONS)[number]["value"];

export function isAbsenceReason(value: string | null | undefined): value is AbsenceReason {
  return ABSENCE_REASONS.some((r) => r.value === value);
}

/** Hebrew label for a stored code. Free text is shown as written. */
export function absenceReasonLabel(value: string | null | undefined): string {
  if (!value) return "";
  return ABSENCE_REASONS.find((r) => r.value === value)?.label ?? value;
}

/** Empty becomes null. A list label is stored as its code. Other text is kept. */
export function normalizeAbsenceReason(value: string | null | undefined): string | null {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const byLabel = ABSENCE_REASONS.find((r) => r.label === text);
  if (byLabel) return byLabel.value;
  if (isAbsenceReason(text)) return text;
  return text.slice(0, ABSENCE_NOTE_MAX);
}
