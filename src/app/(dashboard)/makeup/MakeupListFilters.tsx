"use client";

import { Combobox } from "@/components/ui/Combobox";
import { Select } from "@/components/ui/Input";
import { usePendingRouter } from "@/lib/ui/nav-pending";
import type { MakeupFilterStatus } from "./MakeupFilters";

export function MakeupListFilters({
  students,
  lessons,
  defaults,
}: {
  students: { id: string; full_name: string }[];
  lessons: { id: string; label: string }[];
  defaults: {
    classId?: string;
    trackId?: string;
    specializationId?: string;
    teacherId?: string;
    subject?: string;
    studentId?: string;
    lessonId?: string;
    status?: MakeupFilterStatus;
    chetz?: string;
  };
}) {
  const { push } = usePendingRouter();

  function apply(patch: Partial<typeof defaults>) {
    const next = { ...defaults, ...patch };
    const params = new URLSearchParams();
    for (const key of [
      "classId",
      "trackId",
      "specializationId",
      "teacherId",
      "subject",
      "studentId",
      "lessonId",
      "status",
      "chetz",
    ] as const) {
      const value = next[key];
      if (value && value !== "all") params.set(key, value);
    }
    params.set("run", "1");
    push(`/makeup?${params.toString()}`, { scroll: false });
  }

  return (
    <div className="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-3 print:hidden">
      <Select
        label="השלמה"
        value={defaults.status ?? "all"}
        onChange={(e) => apply({ status: e.target.value as MakeupFilterStatus })}
        options={[
          { value: "all", label: "הכל" },
          { value: "open", label: "לא השלימה" },
          { value: "done", label: "השלימה" },
          { value: "blocked", label: "חסום" },
        ]}
      />
      <Combobox
        label="תלמידה"
        value={defaults.studentId ?? ""}
        onChange={(v) => apply({ studentId: v || undefined })}
        options={students.map((s) => ({ value: s.id, label: s.full_name }))}
        emptyLabel="כל התלמידות"
      />
      <Combobox
        label="שיעור"
        value={defaults.lessonId ?? ""}
        onChange={(v) => apply({ lessonId: v || undefined })}
        options={lessons.map((l) => ({ value: l.id, label: l.label }))}
        emptyLabel="כל השיעורים"
        maxSuggestions={Math.max(80, lessons.length)}
      />
    </div>
  );
}
