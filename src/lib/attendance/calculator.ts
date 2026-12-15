import type { AttendanceStatus } from "@/types/database";

export interface AttendanceCalcInput {
  totalRequired: number;
  absentCount: number;
}

export function calculateAbsencePercent(input: AttendanceCalcInput): number {
  if (input.totalRequired === 0) return 0;
  return Math.round((input.absentCount / input.totalRequired) * 10000) / 100;
}

export function countsAsPresent(status: AttendanceStatus): boolean {
  return status === "present" || status === "late";
}

export function countsAsAbsent(status: AttendanceStatus): boolean {
  return status === "absent";
}

/** שני איחורים = חיסור אחד; איחור בודד שנשאר נספר כנוכחות. */
export function effectiveAbsentCount(absentCount: number, lateCount: number): number {
  return absentCount + Math.floor(Math.max(0, lateCount) / 2);
}

export interface EligibleOccurrence {
  occurrenceId: string;
  occurrenceDate: string;
  status: string;
  attendanceStatus?: AttendanceStatus;
}

export function summarizeAttendance(occurrences: EligibleOccurrence[]) {
  const required = occurrences.filter((o) => o.status !== "cancelled");
  // Unmarked meetings do not enter the % — as if they did not exist.
  const marked = required.filter(
    (o) =>
      o.attendanceStatus === "present" ||
      o.attendanceStatus === "absent" ||
      o.attendanceStatus === "late"
  );
  const absentCount = marked.filter((o) => o.attendanceStatus === "absent").length;
  const lateCount = marked.filter((o) => o.attendanceStatus === "late").length;
  const presentOnlyCount = marked.filter((o) => o.attendanceStatus === "present").length;
  const presentCount = marked.filter(
    (o) => o.attendanceStatus && countsAsPresent(o.attendanceStatus)
  ).length;
  const unmarked = required.filter((o) => !o.attendanceStatus).length;
  const effectiveAbsent = effectiveAbsentCount(absentCount, lateCount);

  return {
    /** Marked meetings only — denominator for absence %. */
    totalRequired: marked.length,
    absentCount,
    lateCount,
    leftoverLate: lateCount % 2,
    effectiveAbsentCount: effectiveAbsent,
    presentOnlyCount,
    presentCount,
    unmarked,
    absencePercent: calculateAbsencePercent({
      totalRequired: marked.length,
      absentCount: effectiveAbsent,
    }),
  };
}

export type AttendanceSummary = ReturnType<typeof summarizeAttendance>;

/** מאחד יחידות חישוב נפרדות — איחור עודף בשיעור אחד לא מזווג עם איחור בשיעור אחר. */
export function combineAttendanceSummaries(parts: AttendanceSummary[]): AttendanceSummary {
  const totalRequired = parts.reduce((s, p) => s + p.totalRequired, 0);
  const absentCount = parts.reduce((s, p) => s + p.absentCount, 0);
  const lateCount = parts.reduce((s, p) => s + p.lateCount, 0);
  const leftoverLate = parts.reduce((s, p) => s + p.leftoverLate, 0);
  const effectiveAbsent = parts.reduce((s, p) => s + p.effectiveAbsentCount, 0);
  const presentOnlyCount = parts.reduce((s, p) => s + p.presentOnlyCount, 0);
  const presentCount = parts.reduce((s, p) => s + p.presentCount, 0);
  const unmarked = parts.reduce((s, p) => s + p.unmarked, 0);
  return {
    totalRequired,
    absentCount,
    lateCount,
    leftoverLate,
    effectiveAbsentCount: effectiveAbsent,
    presentOnlyCount,
    presentCount,
    unmarked,
    absencePercent: calculateAbsencePercent({
      totalRequired,
      absentCount: effectiveAbsent,
    }),
  };
}

/** איחור: כל זוג = חיסור; איחור יחיד שנשאר = נוכחות. */
export type AbsenceRuleLevel = "ok" | "warning" | "blocked";

export function evaluateAbsenceAgainstRule(
  absencePercent: number,
  maxAllowedPercent: number | null | undefined
): { level: AbsenceRuleLevel; label: string; isExceeded: boolean } {
  if (maxAllowedPercent == null || Number.isNaN(Number(maxAllowedPercent))) {
    return { level: "ok", label: "תקין", isExceeded: false };
  }

  const max = Number(maxAllowedPercent);
  if (absencePercent > max) {
    return {
      level: "blocked",
      label: max <= 0 ? "חריגה — אסור חיסורים" : `חריגה מעל סף ${max}%`,
      isExceeded: true,
    };
  }

  if (max > 0 && absencePercent >= max * 0.8) {
    return {
      level: "warning",
      label: `קרוב לסף (${max}%)`,
      isExceeded: false,
    };
  }

  return { level: "ok", label: "תקין", isExceeded: false };
}

export type MakeupTier = "tier1" | "tier2" | "blocked";

/** ספי מבחני השלמה באחוזי היעדרות מוחלטים (לא יחס לכלל השיעור). */
export const MAKEUP_TIER1_PERCENT = 20;
export const MAKEUP_TIER2_PERCENT = 40;
export const MAKEUP_BLOCKED_PERCENT = 60;

export interface MakeupEvaluation {
  /** האם קיימת דרישת מבחן השלמה לפי חוקי המערכת */
  tier: MakeupTier | "none";
  /** 0 = חסומה/אין אפשרות להשלים */
  requiredExams: 0 | 1 | 2;
  /** תצוגה בלבד: "חסומה" */
  isBlocked: boolean;
  /** תווית קצרה לטבלאות (חריגה מעל X%) */
  label: string;
  /** מה התלמידה צריכה לעשות (מבחן בקיאות וכו׳) */
  actionLabel: string;
  /** absencePercent / 20 — לתצוגה בלבד */
  ratio: number;
}

/** הנחיה לתלמידה לפי מספר מבחני הבקיאות שנדרשים. */
export function makeupActionLabel(
  tier: MakeupTier | "none",
  requiredExams: 0 | 1 | 2
): string {
  if (tier === "blocked") {
    return "מעל 60% — לא יכולה להשלים, יש לפנות להנהלה";
  }
  if (requiredExams === 2) {
    return "מעל 40% — צריכה להשלים 2 מבחנים";
  }
  if (requiredExams === 1) {
    return "מעל 20% — צריכה להשלים מבחן 1";
  }
  return "";
}

/**
 * תווית סטטוס לתצוגה: כשיש מבחן השלמה — הסף המוצג הוא 20/40/60
 * (לא סף «רגיל» של הכלל), כדי שלא יופיע «חריגה מעל 20%» ליד «2 מבחנים».
 */
export function displayAbsenceStatusLabel(
  absencePercent: number,
  maxAllowedPercent: number | null | undefined
): { level: AbsenceRuleLevel; label: string; isExceeded: boolean } {
  const makeup = evaluateMakeupRequirement(absencePercent, maxAllowedPercent);
  if (makeup.tier === "blocked") {
    return { level: "blocked", label: "חריגה מעל סף 60%", isExceeded: true };
  }
  if (makeup.tier === "tier2") {
    return { level: "blocked", label: "חריגה מעל סף 40%", isExceeded: true };
  }
  if (makeup.tier === "tier1") {
    return { level: "blocked", label: "חריגה מעל סף 20%", isExceeded: true };
  }
  return evaluateAbsenceAgainstRule(absencePercent, maxAllowedPercent);
}

/**
 * כללי מבחני השלמה (אחוז היעדרות מוחלט מתוך 100% של מפגשים שסומנו):
 * - מעל 20% עד 40% (כולל) → מבחן 1
 * - מעל 40% עד 60% (כולל) → 2 מבחנים
 * - מעל 60% → לא יכולה להשלים; לפנות להנהלה
 */
export function evaluateMakeupRequirement(
  absencePercent: number,
  _maxAllowedPercent?: number | null | undefined
): MakeupEvaluation {
  const pct = Number(absencePercent);
  if (!Number.isFinite(pct) || pct < 0) {
    return {
      tier: "none",
      requiredExams: 0,
      isBlocked: false,
      label: "אין צורך במבחני השלמה",
      actionLabel: "",
      ratio: 0,
    };
  }

  const ratio = pct / MAKEUP_TIER1_PERCENT;

  if (pct > MAKEUP_BLOCKED_PERCENT) {
    return {
      tier: "blocked",
      requiredExams: 0,
      isBlocked: true,
      label: "מעל 60% — לא יכולה להשלים",
      actionLabel: makeupActionLabel("blocked", 0),
      ratio,
    };
  }

  if (pct > MAKEUP_TIER2_PERCENT) {
    return {
      tier: "tier2",
      requiredExams: 2,
      isBlocked: false,
      label: "41%–60% — 2 מבחנים",
      actionLabel: makeupActionLabel("tier2", 2),
      ratio,
    };
  }

  if (pct > MAKEUP_TIER1_PERCENT) {
    return {
      tier: "tier1",
      requiredExams: 1,
      isBlocked: false,
      label: "21%–40% — מבחן 1",
      actionLabel: makeupActionLabel("tier1", 1),
      ratio,
    };
  }

  return {
    tier: "none",
    requiredExams: 0,
    isBlocked: false,
    label: "אין צורך במבחני השלמה",
    actionLabel: "",
    ratio,
  };
}
