"use client";

import { useEffect, useId, useState } from "react";
import {
  ABSENCE_NOTE_MAX,
  ABSENCE_REASONS,
  absenceReasonLabel,
  normalizeAbsenceReason,
} from "@/lib/attendance/reasons";

/** List of the four usual notes, plus free typing. Saves when a list item is chosen, on Enter, or on blur. */
export function AbsenceNoteField({
  value,
  onCommit,
}: {
  value: string | null;
  onCommit: (reason: string | null) => void;
}) {
  const listId = useId();
  const shown = absenceReasonLabel(value);
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(shown);
  }, [focused, shown]);

  function commit(raw: string) {
    const next = normalizeAbsenceReason(raw);
    setText(absenceReasonLabel(next));
    if (next === normalizeAbsenceReason(value)) return;
    onCommit(next);
  }

  return (
    <>
      <input
        list={listId}
        maxLength={ABSENCE_NOTE_MAX}
        value={text}
        placeholder="הערה — בחירה או כתיבה"
        aria-label="הערה לחיסור או איחור"
        className="min-w-[10rem] max-w-[16rem] rounded-md border border-outline-variant/60 bg-surface-container-lowest px-2 py-1 font-body-sm text-body-sm text-on-surface focus:border-secondary focus:outline-none focus:ring-1 focus:ring-secondary/30"
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          commit(e.currentTarget.value);
        }}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (ABSENCE_REASONS.some((r) => r.label === next)) commit(next);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            (e.currentTarget as HTMLInputElement).blur();
          }
        }}
      />
      <datalist id={listId}>
        {ABSENCE_REASONS.map((r) => (
          <option key={r.value} value={r.label} />
        ))}
      </datalist>
    </>
  );
}
