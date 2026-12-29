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

export const YEAR_START_WARNING =
  "שיבוץ מתחילת השנה:\n\n" +
  "• כל שיבוצי התלמידה בשנה הפעילה יימחקו מהמסד, וייכתב שיבוץ אחד מתחילת השנה.\n" +
  "• כל השיוכים האוטומטיים שלה לשיעורים שלא מתאימים לשיבוץ הזה יימחקו לגמרי, כולל שיוכים ישנים שכבר נסגרו.\n" +
  "• סימוני הנוכחות שלה בשיעורים האלה יימחקו.\n\n" +
  "שיוך ידני נשאר. תלמידות אחרות ושנים אחרות לא יושפעו. להמשיך?";

export function validateYearStartPlacement(placement: YearStartPlacement): string | null {
  if (!placement.grade_id || !placement.class_id || !placement.track_id) {
    return "יש לבחור שכבה, כיתה ומסלול";
  }
  if (placement.secondary_specialization_id && !placement.specialization_id) {
    return "אי אפשר לבחור התמחות נוספת בלי התמחות ראשית";
  }
  if (
    placement.secondary_specialization_id &&
    placement.secondary_specialization_id === placement.specialization_id
  ) {
    return "התמחות נוספת חייבת להיות שונה מההתמחות הראשית";
  }
  return null;
}

export async function submitYearStartPlacement(
  studentId: string,
  yearId: string,
  placement: YearStartPlacement,
  requestedStart?: string
): Promise<{ error: string } | { message: string }> {
  try {
    const fd = new FormData();
    fd.set("student_id", studentId);
    fd.set("academic_year_id", yearId);
    fd.set("grade_id", placement.grade_id);
    fd.set("class_id", placement.class_id);
    fd.set("track_id", placement.track_id);
    fd.set("specialization_id", placement.specialization_id ?? "");
    fd.set("secondary_specialization_id", placement.secondary_specialization_id ?? "");
    if (placement.is_psychology) fd.set("is_psychology", "on");
    if (requestedStart) fd.set("start_date", requestedStart);
    const result = await rewriteStudentPlacementFromYearStartAction(fd);
    if ("error" in result && result.error) return { error: result.error };
    if (!("success" in result) || !result.success) return { error: "שינוי השיבוץ נכשל." };
    return {
      message: `השיבוץ נשמר מתחילת השנה. הוסרו ${result.removedLessonLinks} שיוכי שיעור ישנים ו־${result.deletedAttendance} סימוני נוכחות.`,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    return { error: /[\u0590-\u05FF]/.test(message) ? message : "שינוי השיבוץ נכשל. רענני ונסי שוב." };
  }
}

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
  const [open, setOpen] = useState(false);
  const [gradeId, setGradeId] = useState(current?.grade_id ?? "");
  const [classId, setClassId] = useState(current?.class_id ?? "");
  const [trackId, setTrackId] = useState(current?.track_id ?? "");
  const [specId, setSpecId] = useState(current?.specialization_id ?? "");
  const [secondarySpecId, setSecondarySpecId] = useState(current?.secondary_specialization_id ?? "");
  const [psychology, setPsychology] = useState(Boolean(current?.is_psychology));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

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
    setSaved(null);
    const placement: YearStartPlacement = {
      grade_id: gradeId,
      class_id: classId,
      track_id: trackId,
      specialization_id: specId || null,
      secondary_specialization_id: secondarySpecId || null,
      is_psychology: psychology,
    };
    const invalid = validateYearStartPlacement(placement);
    if (invalid) {
      setError(invalid);
      return;
    }
    if (!window.confirm(YEAR_START_WARNING)) return;
    setBusy(true);
    const result = await submitYearStartPlacement(studentId, yearId, placement);
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    setSaved(result.message);
    router.refresh();
  }

  return (
    <div className="mb-2 rounded-md border border-outline-variant/50 px-2.5 py-2 print:hidden">
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        {open ? "סגרי שיבוץ מתחילת השנה" : "שיבוץ מתחילת השנה"}
      </Button>
      {open ? (
        <div className="mt-3">
          <p className="mb-3 font-caption text-caption text-on-surface-variant">
            כותב שיבוץ אחד מתחילת השנה, ומוחק את שאר שיבוצי התלמידה ואת שיוכי השיעורים הישנים שלה בשנה הפעילה.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Combobox
              label="שכבה"
              required
              value={gradeId}
              onChange={(v) => {
                setSaved(null);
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
                setSaved(null);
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
                setSaved(null);
                setTrackId(v);
              }}
              options={tracks.map((t) => ({ value: t.id, label: t.name }))}
              emptyLabel="בחרי"
            />
            <Combobox
              label="התמחות"
              value={specId}
              onChange={(v) => {
                setSaved(null);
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
                setSaved(null);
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
                setSaved(null);
                setPsychology(e.target.checked);
              }}
              className="rounded border-outline-variant"
            />
            פסיכולוגיה
          </label>
          <Button type="button" className="mt-3 w-full" disabled={busy} onClick={() => void submit()}>
            {busy ? "מבצעת…" : "שבצי מתחילת השנה"}
          </Button>
          {saved && (
            <p className="mt-3 rounded-lg bg-attendance-present/10 px-3 py-2 font-body-sm text-body-sm text-attendance-present">
              {saved}
            </p>
          )}
          {error && (
            <p className="mt-3 rounded-lg bg-error-container/60 px-3 py-2 font-body-sm text-body-sm text-on-error-container">
              {error}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
