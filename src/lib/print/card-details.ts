export const CARD_DETAIL_FIELDS = [
  { id: "identity", label: "מ.ז." },
  { id: "cohort", label: "מחזור" },
  { id: "city", label: "עיר" },
  { id: "address", label: "כתובת" },
  { id: "birth", label: "תאריכי לידה" },
  { id: "phone", label: "טלפון" },
  { id: "fatherPhone", label: "פל׳ אב" },
  { id: "motherPhone", label: "פל׳ אם" },
  { id: "studentPhone", label: "פל׳ תלמידה" },
  { id: "highSchool", label: "תיכון" },
] as const;

export const CARD_DETAIL_SECTIONS = [
  { id: "profile", label: "פרטי תלמידה" },
  { id: "personalNote", label: "הערה אישית" },
  { id: "attendance", label: "אחוזי נוכחות" },
  { id: "makeup", label: "הנחיית מבחנים" },
] as const;

export type CardDetailFieldId = (typeof CARD_DETAIL_FIELDS)[number]["id"];
export type CardDetailSectionId = (typeof CARD_DETAIL_SECTIONS)[number]["id"];

export function defaultCardFields(): Record<CardDetailFieldId, boolean> {
  return Object.fromEntries(CARD_DETAIL_FIELDS.map((field) => [field.id, true])) as Record<
    CardDetailFieldId,
    boolean
  >;
}

export function defaultCardSections(): Record<CardDetailSectionId, boolean> {
  return {
    profile: true,
    personalNote: false,
    attendance: true,
    makeup: true,
  };
}

export function hiddenIds(flags: Record<string, boolean>): string {
  return Object.entries(flags)
    .filter(([, on]) => !on)
    .map(([id]) => id)
    .join(",");
}

export function cardPrintQuery(fields: Record<string, boolean>, sections: Record<string, boolean>): string {
  const params = new URLSearchParams();
  params.set("cardPrint", "1");
  params.set("hideFields", hiddenIds(fields));
  params.set("hideSections", hiddenIds(sections));
  return params.toString();
}

export function flagsFromHidden<T extends string>(
  all: readonly { id: T }[],
  hidden: string[] | undefined,
  fallback: Record<T, boolean>
): Record<T, boolean> {
  if (!hidden) return fallback;
  const hiddenSet = new Set(hidden);
  return Object.fromEntries(all.map((item) => [item.id, !hiddenSet.has(item.id)])) as Record<
    T,
    boolean
  >;
}

export function parseHiddenList(
  value: string | undefined,
  allowed: readonly { id: string }[]
): string[] {
  const allow = new Set(allowed.map((item) => item.id));
  return (value ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => allow.has(id));
}
