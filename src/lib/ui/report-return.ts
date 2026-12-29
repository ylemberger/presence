export const FROM_REPORT_PARAM = "fromReport";

const REPORT_KEYS = [
  "gradeId",
  "classId",
  "trackId",
  "specializationId",
  "teacherId",
  "subject",
  "studentId",
  "minAbsence",
  "ruleId",
  "chetz",
  "lessonId",
  "occurrenceId",
  "run",
] as const;

function reportQuery(source: URLSearchParams): string {
  const clean = new URLSearchParams();
  for (const key of REPORT_KEYS) {
    const value = source.get(key);
    if (value && value.length <= 200) clean.set(key, value);
  }
  clean.set("run", "1");
  return clean.toString();
}

/** Student card link that remembers the report it was opened from. */
export function studentCardFromReportHref(studentId: string, reportHref: string): string {
  const query = reportQuery(new URLSearchParams(reportHref.split("?")[1] ?? ""));
  return `/students/${studentId}?${FROM_REPORT_PARAM}=${encodeURIComponent(query)}`;
}

/** Only ever rebuilds a /reports address from known filter keys. */
export function reportReturnHref(value: unknown): string | null {
  if (typeof value !== "string" || !value || value.length > 3000) return null;
  return `/reports?${reportQuery(new URLSearchParams(value))}`;
}

export function isStudentCardFromReport(href: string): boolean {
  const [path, query = ""] = href.split("?");
  if (!/^\/students\/[^/]+$/.test(path || "")) return false;
  return reportReturnHref(new URLSearchParams(query).get(FROM_REPORT_PARAM)) !== null;
}
