"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Combobox } from "@/components/ui/Combobox";
import { Button } from "@/components/ui/Button";
import { rewriteStudentPlacementFromYearStartAction } from "@/app/(dashboard)/actions";
import { useAccess } from "@/components/auth/AccessProvider";
import { filterFixedGrades } from "@/lib/years/grades";

type Named = { id: string; name: string };
type ClassOption = Named & { grade_id?: string | null };

export type YearStartPlacement = {
  grade_id: string;
  class_id: string;
  track_id: string;
  specialization_id: string | null;
  secondary_specialization_id: string | null;
  is_psychology: boolean;
};

export function YearStartPlacementForm({
  studentId,
  yearId,
  grades,
  classes,
  tracks,
  specializations,
  current,
}: {
  studentId: string;
  yearId: string;
  grades: Named[];
  classes: ClassOption[];
  tracks: Named[];
  specializations: Named[];
  current?: YearStartPlacement | null;
}) {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [gradeId, setGradeId] = useState(current?.grade_id ?? "");
  const [classId, setClassId] = useState(current?.class_id ?? "");
  const [trackId, setTrackId] = useState(current?.track_id ?? "");
  const [specId, setSpecId] = useState(current?.specialization_id ?? "");
  const [secondarySpecId, setSecondarySpecId] = useState(current?.secondary_specialization_id ?? "");
  const [psychology, setPsychology] = useState(Boolean(current?.is_psychology));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    setGradeId(current?.grade_id ?? "");
    setClassId(current?.class_id ?? "");
    setTrackId(current?.track_id ?? "");
    setSpecId(current?.specialization_id ?? "");
    setSecondarySpecId(current?.secondary_specialization_id ?? "");
    setPsychology(Boolean(current?.is_psychology));
  }, [
    current?.grade_id,
    current?.class_id,
    current?.track_id,
    current?.specialization_id,
    current?.secondary_specialization_id,
    current?.is_psychology,
  ]);

  const gradeOptions = useMemo(() => filterFixedGrades(grades), [grades]);
  const gradeNameById = useMemo(() => new Map(gradeOptions.map((g) => [g.id, g.name])), [gradeOptions]);
  const classOptions = useMemo(() => {
    const list = gradeId ? classes.filter((c) => !c.grade_id || c.grade_id === gradeId) : classes;
    return [...list]
      .sort((a, b) => a.name.localeCompare(b.name, "he"))
      .map((c) => ({
        value: c.id,
        label: gradeId || !c.grade_id ? c.name : `${gradeNameById.get(c.grade_id) ?? "?"} · ${c.name}`,
      }));
  }, [classes, gradeId, gradeNameById]);

  if (!canWrite) return null;

  async function submit() {
    setError(null);
    setSaved(false);
    if (!gradeId || !classId || !trackId) {
      setError("יש לבחור שכבה, כיתה ומסלול");
      return;
    }
    if (secondarySpecId && !specId) {
      setError("אי אפשר לבחור התמחות נוספת בלי התמחות ראשית");
      return;
    }
    const ok = window.confirm(
      "שיבוץ מתחילת השנה: כל שיבוצי התלמידה בשנה הפעילה יימחקו מהמסד, וייכתב שיבוץ אחד מתחילת השנה. שיעורים אוטומטיים שלא מתאימים ייסגרו, וסימוני הנוכחות שלה בשיעורים האלה מתחילת השנה יימחקו. שיוך ידני נשאר. תלמידות אחרות ושנים אחרות לא יושפעו. להמשיך?"
    );
    if (!ok) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.set("student_id", studentId);
      fd.set("academic_year_id", yearId);
      fd.set("grade_id", gradeId);
      fd.set("class_id", classId);
      fd.set("track_id", trackId);
      fd.set("specialization_id", specId);
      fd.set("secondary_specialization_id", secondarySpecId);
      if (psychology) fd.set("is_psychology", "on");
      const result = await rewriteStudentPlacementFromYearStartAction(fd);
      if (result && "error" in result && result.error) {
        setError(result.error);
        return;
      }
      setSaved(true);
      router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      setError(/[\u0590-\u05FF]/.test(message) ? message : "שינוי השיבוץ נכשל. לא נשמר.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 border-t border-outline-variant/50 pt-4">
      <p className="mb-3 font-label-md text-label-md text-primary">שיבוץ מתחילת השנה</p>
      <p className="mb-3 font-caption text-caption text-on-surface-variant">
        כותב שיבוץ אחד מתחילת השנה, ומוחק את שאר שיבוצי התלמידה בשנה הפעילה. ההעברה הרגילה לפי תאריך נשארת.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Combobox
          label="שכבה"
          required
          value={gradeId}
          onChange={(v) => {
            setSaved(false);
            setGradeId(v);
            setClassId("");
          }}
          options={gradeOptions.map((g) => ({ value: g.id, label: g.name }))}
          emptyLabel="בחרי"
        />
        <Combobox
          label="כיתה"
          required
          value={classId}
          onChange={(v) => {
            setSaved(false);
            setClassId(v);
            const selected = classes.find((c) => c.id === v);
            if (selected?.grade_id) setGradeId(selected.grade_id);
          }}
          options={classOptions}
          emptyLabel={classOptions.length ? "בחרי" : "אין כיתות בהגדרות"}
        />
        <Combobox
          label="מסלול"
          required
          value={trackId}
          onChange={(v) => {
            setSaved(false);
            setTrackId(v);
          }}
          options={tracks.map((t) => ({ value: t.id, label: t.name }))}
          emptyLabel="בחרי"
        />
        <Combobox
          label="התמחות"
          value={specId}
          onChange={(v) => {
            setSaved(false);
            setSpecId(v);
            if (!v) setSecondarySpecId("");
          }}
          options={specializations.map((s) => ({ value: s.id, label: s.name }))}
          emptyLabel={specializations.length ? "ללא" : "אין התמחויות בהגדרות"}
        />
        <Combobox
          label="התמחות נוספת"
          value={secondarySpecId}
          onChange={(v) => {
            setSaved(false);
            setSecondarySpecId(v);
          }}
          options={specializations.map((s) => ({ value: s.id, label: s.name }))}
          emptyLabel="ללא"
        />
      </div>
      <label className="mt-3 flex items-center gap-2 font-label-md text-label-md text-on-surface">
        <input
          type="checkbox"
          checked={psychology}
          onChange={(e) => {
            setSaved(false);
            setPsychology(e.target.checked);
          }}
          className="rounded border-outline-variant"
        />
        פסיכולוגיה
      </label>
      <Button type="button" className="mt-3 w-full" disabled={busy} onClick={() => void submit()}>
        {busy ? "מבצעת…" : saved ? "נשמר" : "שבצי מתחילת השנה"}
      </Button>
      {error && (
        <p className="mt-3 rounded-lg bg-error-container/60 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
          {error}
        </p>
      )}
    </div>
  );
}
