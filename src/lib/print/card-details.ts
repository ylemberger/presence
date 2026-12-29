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

export function cardPrintQuery(
  fields: Record<string, boolean>,
  sections: Record<string, boolean>,
  hiddenLessonIds: string[] = [],
  noteId = ""
): string {
  const params = new URLSearchParams();
  params.set("cardPrint", "1");
  params.set("hideFields", hiddenIds(fields));
  params.set("hideSections", hiddenIds(sections));
  params.set("hideLessons", hiddenLessonIds.filter((id) => isSafePrintId(id)).join(","));
  if (noteId && isSafePrintId(noteId)) params.set("noteId", noteId);
  return params.toString();
}

export function isSafePrintId(value: string): boolean {
  return /^[a-zA-Z0-9:_-]+$/.test(value);
}

export function parseSafeIdList(value: string | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter((id) => isSafePrintId(id));
}

export type PrintPoolGroup = {
  id: string;
  memberIds: string[];
};

/**
 * Expand the lessons hidden from print so a pool and its members stay consistent:
 * hiding a pool hides its members, and hiding every member hides the pool.
 */
export function expandHiddenPrintLessons(
  hiddenIds: readonly string[],
  pools: readonly PrintPoolGroup[]
): string[] {
  const hidden = new Set(hiddenIds);
  for (const pool of pools) {
    if (pool.memberIds.length === 0) continue;
    if (hidden.has(pool.id)) {
      for (const id of pool.memberIds) hidden.add(id);
    } else if (pool.memberIds.every((id) => hidden.has(id))) {
      hidden.add(pool.id);
    }
  }
  return [...hidden];
}

/** Pools whose makeup requirement includes a lesson hidden from print. */
export function poolsWithHiddenMembers(
  hiddenIds: readonly string[],
  pools: readonly PrintPoolGroup[]
): string[] {
  const hidden = new Set(hiddenIds);
  return pools
    .filter((pool) => hidden.has(pool.id) || pool.memberIds.some((id) => hidden.has(id)))
    .map((pool) => pool.id);
}

export const REPORT_PRINT_CHOICE_KEY = "presence-report-print-choice";

export type ReportPrintChoice = {
  fields: Record<CardDetailFieldId, boolean>;
  sections: Record<CardDetailSectionId, boolean>;
  hiddenLessonIds: string[];
  noteId: string;
};

export function defaultReportPrintChoice(): ReportPrintChoice {
  return {
    fields: defaultCardFields(),
    sections: defaultCardSections(),
    hiddenLessonIds: [],
    noteId: "",
  };
}

export function readReportPrintChoice(): ReportPrintChoice | null {
  try {
    const raw = sessionStorage.getItem(REPORT_PRINT_CHOICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ReportPrintChoice>;
    const defaults = defaultReportPrintChoice();
    const fields = { ...defaults.fields };
    const sections = { ...defaults.sections };
    for (const field of CARD_DETAIL_FIELDS) {
      if (typeof parsed.fields?.[field.id] === "boolean") fields[field.id] = parsed.fields[field.id];
    }
    for (const section of CARD_DETAIL_SECTIONS) {
      if (typeof parsed.sections?.[section.id] === "boolean") {
        sections[section.id] = parsed.sections[section.id];
      }
    }
    return {
      fields,
      sections,
      hiddenLessonIds: Array.isArray(parsed.hiddenLessonIds)
        ? parsed.hiddenLessonIds.filter((id) => typeof id === "string" && isSafePrintId(id))
        : [],
      noteId: typeof parsed.noteId === "string" && isSafePrintId(parsed.noteId) ? parsed.noteId : "",
    };
  } catch {
    return null;
  }
}

export function saveReportPrintChoice(choice: ReportPrintChoice): void {
  try {
    sessionStorage.setItem(REPORT_PRINT_CHOICE_KEY, JSON.stringify(choice));
  } catch {
    /* session storage may be unavailable */
  }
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
