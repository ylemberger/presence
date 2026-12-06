"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Icon } from "@/components/ui/Icon";
import { bulkAttendanceAction } from "../actions";
import type { AttendanceStatus } from "@/types/database";
import { matchRosterToText } from "@/lib/attendance/match-roster-names";
import { cn } from "@/lib/cn";

type DraftStatus = AttendanceStatus | "skip";

type Props = {
  occurrenceId: string;
  students: Array<{ id: string; full_name: string }>;
  existingMarks: Record<string, AttendanceStatus | null | undefined>;
  onApplied?: () => void;
};

export function AttendanceScanSheet({
  occurrenceId,
  students,
  existingMarks,
  onApplied,
}: Props) {
  const [open, setOpen] = useState(false);
  const [rawText, setRawText] = useState("");
  const [busy, setBusy] = useState(false);
  const [ocrProgress, setOcrProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, DraftStatus>>({});
  const [unmatched, setUnmatched] = useState<string[]>([]);
  const [step, setStep] = useState<"input" | "review">("input");

  const roster = useMemo(
    () => students.map((s) => ({ id: s.id, full_name: s.full_name })),
    [students]
  );

  function reset() {
    setRawText("");
    setBusy(false);
    setOcrProgress(null);
    setError(null);
    setDraft({});
    setUnmatched([]);
    setStep("input");
  }

  function buildDraftFromText(text: string) {
    const { matches, unmatchedLines } = matchRosterToText(roster, text);
    const next: Record<string, DraftStatus> = {};
    for (const m of matches) {
      if (existingMarks[m.studentId]) {
        next[m.studentId] = "skip";
        continue;
      }
      next[m.studentId] = m.matchedText ? "present" : "skip";
    }
    setDraft(next);
    setUnmatched(unmatchedLines);
    setStep("review");
  }

  async function runOcr(file: File) {
    setBusy(true);
    setError(null);
    setOcrProgress("מזהה טקסט בעברית…");
    try {
      const { createWorker } = await import("tesseract.js");
      const worker = await createWorker("heb", 1, {
        logger: (m) => {
          if (m.status === "recognizing text" && typeof m.progress === "number") {
            setOcrProgress(`מזהה טקסט… ${Math.round(m.progress * 100)}%`);
          }
        },
      });
      const result = await worker.recognize(file);
      await worker.terminate();
      const text = result.data.text ?? "";
      setRawText(text);
      if (!text.trim()) {
        setError("לא זוהה טקסט בתמונה. נסי להדביק את השמות ידנית.");
        setStep("input");
        return;
      }
      buildDraftFromText(text);
    } catch {
      setError("זיהוי התמונה נכשל. אפשר להדביק את הטקסט ידנית.");
    } finally {
      setBusy(false);
      setOcrProgress(null);
    }
  }

  async function confirmDraft() {
    const updates = Object.entries(draft)
      .filter(([, status]) => status === "present" || status === "absent" || status === "late")
      .map(([studentId, status]) => ({
        studentId,
        occurrenceId,
        status: status as AttendanceStatus,
        reason: null as string | null,
      }));
    if (updates.length === 0) {
      setError("אין סימונים לאישור. בחרי לפחות תלמידה אחת.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await bulkAttendanceAction({ updates, refresh: true });
      if (result && "error" in result && result.error) {
        setError(result.error);
        return;
      }
      setOpen(false);
      reset();
      onApplied?.();
    } catch {
      setError("השמירה נכשלה. נסי שוב.");
    } finally {
      setBusy(false);
    }
  }

  const toSave = Object.values(draft).filter(
    (s) => s === "present" || s === "absent" || s === "late"
  ).length;

  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          reset();
          setOpen(true);
        }}
        disabled={students.length === 0}
        title="סריקת דף או הדבקת שמות — טיוטה לאישור לפני שמירה"
      >
        <Icon name="upload" className="text-[16px]" />
        סריקת רשימה
      </Button>

      <Modal
        open={open}
        onClose={() => {
          if (busy) return;
          setOpen(false);
          reset();
        }}
        title="סריקת רשימת נוכחות"
        className="max-w-2xl"
      >
        <div className="space-y-3 text-right" dir="rtl">
          <p className="font-body-sm text-body-sm text-on-surface-variant">
            הזיהוי רץ במחשב שלך בלבד (לא נשלח החוצה). אחרי ההתאמה מוצגת טיוטה — השמירה רק אחרי
            «אשרי סימונים».
          </p>

          {step === "input" ? (
            <>
              <label className="block">
                <span className="mb-1 block font-label-md text-label-md text-on-surface">
                  העלאת תמונה / צילום דף
                </span>
                <input
                  type="file"
                  accept="image/*"
                  disabled={busy}
                  className="block w-full text-sm"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void runOcr(file);
                    e.target.value = "";
                  }}
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-label-md text-label-md text-on-surface">
                  או הדביקי שמות (שורה לכל תלמידה)
                </span>
                <textarea
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  rows={8}
                  disabled={busy}
                  className="w-full rounded-lg border border-outline-variant/60 bg-surface-container-lowest px-3 py-2 font-body-sm text-body-sm"
                  placeholder={"כהן רחל\nלוי שרה\n…"}
                />
              </label>
              {ocrProgress ? (
                <p className="font-caption text-caption text-primary">{ocrProgress}</p>
              ) : null}
              {error ? (
                <p className="rounded-md bg-error-container/50 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
                  {error}
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setOpen(false);
                    reset();
                  }}
                >
                  ביטול
                </Button>
                <Button
                  type="button"
                  disabled={busy || !rawText.trim()}
                  onClick={() => buildDraftFromText(rawText)}
                >
                  התאימי לרשימה
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="font-body-sm text-body-sm text-on-surface-variant">
                נמצאו להתאמה. סימון קיים נשאר «דלגי». אפשר לשנות לפני אישור.
              </p>
              <ul className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-outline-variant/40 p-2">
                {roster.map((student) => {
                  const status = draft[student.id] ?? "skip";
                  const existing = existingMarks[student.id];
                  return (
                    <li
                      key={student.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-surface-container-low"
                    >
                      <span className="font-body-sm text-body-sm">
                        {student.full_name}
                        {existing ? (
                          <span className="ms-2 font-caption text-caption text-on-surface-variant">
                            (כבר מסומנת)
                          </span>
                        ) : null}
                      </span>
                      <select
                        value={status}
                        disabled={busy}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            [student.id]: e.target.value as DraftStatus,
                          }))
                        }
                        className={cn(
                          "rounded border border-outline-variant/60 bg-surface-container-lowest px-2 py-1 font-caption text-caption",
                          status === "present" && "text-attendance-present",
                          status === "absent" && "text-attendance-absent",
                          status === "late" && "text-attendance-late"
                        )}
                      >
                        <option value="skip">דלגי</option>
                        <option value="present">נוכחת</option>
                        <option value="absent">נעדרה</option>
                        <option value="late">איחור</option>
                      </select>
                    </li>
                  );
                })}
              </ul>
              {unmatched.length > 0 ? (
                <details className="rounded-md bg-surface-container-low px-3 py-2">
                  <summary className="cursor-pointer font-caption text-caption text-on-surface-variant">
                    שורות שלא הותאמו ({unmatched.length})
                  </summary>
                  <ul className="mt-1 list-disc pe-5 font-caption text-caption text-on-surface-variant">
                    {unmatched.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              {error ? (
                <p className="rounded-md bg-error-container/50 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
                  {error}
                </p>
              ) : null}
              <div className="flex flex-wrap justify-between gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => setStep("input")}
                >
                  חזרה
                </Button>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setOpen(false);
                      reset();
                    }}
                  >
                    ביטול
                  </Button>
                  <Button type="button" disabled={busy || toSave === 0} onClick={() => void confirmDraft()}>
                    {busy ? "שומרת…" : `אשרי סימונים (${toSave})`}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
