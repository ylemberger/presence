/** Match OCR / pasted lines to a lesson roster. Client-safe, no network. */

export type RosterName = { id: string; full_name: string };

export type NameMatch = {
  studentId: string;
  fullName: string;
  score: number;
  matchedText: string | null;
};

function normalizeHebrewName(raw: string): string {
  return raw
    .replace(/[\u0591-\u05C7]/g, "")
    .replace(/[״"'`´]/g, "")
    .replace(/[^\u0590-\u05FFa-zA-Z\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function tokenSet(name: string): Set<string> {
  return new Set(normalizeHebrewName(name).split(" ").filter((t) => t.length > 1));
}

function scoreNames(a: string, b: string): number {
  const na = normalizeHebrewName(a);
  const nb = normalizeHebrewName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.92;
  const ta = tokenSet(a);
  const tb = tokenSet(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let hit = 0;
  for (const t of tb) if (ta.has(t)) hit += 1;
  if (hit === 0) return 0;
  return hit / Math.max(ta.size, tb.size);
}

/** Split OCR/pasted blob into candidate name lines. */
export function extractNameLines(text: string): string[] {
  const lines = text
    .split(/\r?\n|[|;•·]+/)
    .map((line) => line.replace(/^\s*[\d.)\-–]+\s*/, "").trim())
    .filter((line) => /[\u0590-\u05FF]{2,}/.test(line));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of lines) {
    const key = normalizeHebrewName(line);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

/**
 * For each roster student, pick the best OCR line (if any).
 * Score below 0.55 is treated as no match.
 */
export function matchRosterToText(
  roster: RosterName[],
  text: string,
  minScore = 0.55
): { matches: NameMatch[]; unmatchedLines: string[] } {
  const lines = extractNameLines(text);
  const usedLines = new Set<number>();
  const matches: NameMatch[] = [];

  const ranked = roster.map((student) => {
    let best = { score: 0, lineIdx: -1, line: null as string | null };
    lines.forEach((line, idx) => {
      const score = scoreNames(student.full_name, line);
      if (score > best.score) best = { score, lineIdx: idx, line };
    });
    return { student, ...best };
  });

  ranked.sort((a, b) => b.score - a.score);
  for (const row of ranked) {
    if (row.score < minScore || row.lineIdx < 0 || usedLines.has(row.lineIdx)) {
      matches.push({
        studentId: row.student.id,
        fullName: row.student.full_name,
        score: 0,
        matchedText: null,
      });
      continue;
    }
    usedLines.add(row.lineIdx);
    matches.push({
      studentId: row.student.id,
      fullName: row.student.full_name,
      score: row.score,
      matchedText: row.line,
    });
  }

  matches.sort((a, b) => a.fullName.localeCompare(b.fullName, "he"));
  const unmatchedLines = lines.filter((_, idx) => !usedLines.has(idx));
  return { matches, unmatchedLines };
}
