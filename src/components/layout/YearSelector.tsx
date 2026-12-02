"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { AcademicYear } from "@/types/database";
import { setActiveYearAction } from "@/app/(dashboard)/actions";
import { Icon } from "@/components/ui/Icon";

interface YearSelectorProps {
  years: AcademicYear[];
  activeYearId?: string;
}

/**
 * Compact "בחירת שנה" pill that mirrors the Stitch top-app-bar button.
 * The native select overlay keeps accessibility while the label stays visual.
 */
export function YearSelector({ years, activeYearId }: YearSelectorProps) {
  const router = useRouter();
  const [picked, setPicked] = useState(activeYearId || "");
  const queuedYear = useRef<string | null>(null);
  const draining = useRef(false);

  useEffect(() => {
    if (draining.current || queuedYear.current) return;
    if (activeYearId) setPicked(activeYearId);
  }, [activeYearId]);

  if (years.length === 0) return null;

  const activeYear = years.find((y) => y.id === picked) ?? years.find((y) => y.id === activeYearId);

  async function drainYears() {
    if (draining.current) return;
    draining.current = true;
    try {
      while (queuedYear.current) {
        const id = queuedYear.current;
        queuedYear.current = null;
        try {
          await setActiveYearAction(id);
        } catch {
          // The next queued year still runs. The screen keeps the last choice.
        }
      }
      router.refresh();
    } finally {
      draining.current = false;
      if (queuedYear.current) void drainYears();
    }
  }

  function handleChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const nextId = e.target.value;
    if (!nextId || nextId === picked) return;
    setPicked(nextId);
    queuedYear.current = nextId;
    void drainYears();
  }

  return (
    <div className="relative print:hidden">
      <button
        type="button"
        aria-hidden
        tabIndex={-1}
        className="pointer-events-none inline-flex items-center gap-1.5 rounded-md bg-secondary px-4 py-2 text-label-md font-semibold text-primary shadow-tactile-sm transition-colors hover:bg-secondary-fixed-dim"
      >
        <Icon name="calendar_today" className="text-[18px]" />
        <span>{activeYear ? activeYear.name : "בחירת שנה"}</span>
        <Icon name="expand_more" className="text-[18px] opacity-80" />
      </button>
      <select
        aria-label="בחירת שנה אקדמית"
        value={picked || activeYearId || ""}
        onChange={handleChange}
        className="absolute inset-0 cursor-pointer opacity-0"
      >
        {years.map((y) => (
          <option key={y.id} value={y.id}>
            {y.name}
            {y.is_active ? " (פעילה)" : ""}
          </option>
        ))}
      </select>
    </div>
  );
}
