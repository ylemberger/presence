"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { ActionSubmitButton } from "@/components/ui/ActionSubmitButton";
import { Input, Select } from "@/components/ui/Input";
import { HebrewDateRangePicker } from "@/components/ui/HebrewDateRangePicker";
import { HebrewDateInput } from "@/components/ui/HebrewDateInput";
import { RANGE_TYPE_LABELS } from "@/lib/constants";
import { FIXED_GRADE_NAMES } from "@/lib/years/grades";
import type { Grade } from "@/types/database";
import { useAccess } from "@/components/auth/AccessProvider";

interface SettingsFormsProps {
  type: string;
  yearId?: string;
  grades?: Grade[];
  createAction: (formData: FormData) => Promise<{ error?: string; success?: boolean }>;
}

export function SettingsForms({ type, yearId, grades, createAction }: SettingsFormsProps) {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);
  if (!canWrite) return null;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setLoading(true);
    setSaved(false);
    setError(null);
    try {
      const formData = new FormData(form);
      if (yearId) formData.set("academic_year_id", yearId);
      const result = await createAction(formData);
      if (result?.error) {
        setError(result.error);
        return;
      }
      form.reset();
      setSaved(true);
      await router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "שמירה נכשלה");
    } finally {
      setLoading(false);
    }
  }

  const existingGradeNames = new Set((grades ?? []).map((g) => g.name));
  const missingGrades = FIXED_GRADE_NAMES.filter((n) => !existingGradeNames.has(n));

  return (
    <form onSubmit={handleSubmit} className="flex flex-wrap items-end gap-3">
      {type === "academic_year" && (
        <>
          <Input label="שם שנה" name="name" required placeholder='תשפ"ו' />
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_active" />
            שנה פעילה
          </label>
          <p className="basis-full text-body-sm text-on-surface-variant">
            מהשנה הקודמת מגיעים לשנה החדשה: שכבות, כיתות, מסלולים, התמחויות
            ומקצועות. טווחי פעילות ולוח חופשות הם לוח מוסדי אחד — לא מועתקים ולא
            משתנים בפתיחת שנה. שיעורים ושיבוצי מורות לא מועתקים.
          </p>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="promote_students" defaultChecked />
            קדם תלמידות מהשנה הקודמת (א→ב, ב→ג, ג יוצאות)
          </label>
          <p className="basis-full text-body-sm text-on-surface-variant">
            אם רק בודקים פתיחת שנה — בטלו את סימון הקידום. אחרי קידום אי אפשר
            למחוק את השנה (יש שיבוצי תלמידות), ושיבוצי השנה הקודמת כבר נסגרים.
          </p>
        </>
      )}

      {type === "grade" &&
        (missingGrades.length === 0 ? (
          <p className="text-body-sm text-on-surface-variant">
            כל השכבות א / ב / ג כבר קיימות.
          </p>
        ) : (
          <Select
            label="שכבה"
            name="name"
            required
            options={[
              { value: "", label: "בחרי א / ב / ג" },
              ...missingGrades.map((n) => ({ value: n, label: n })),
            ]}
          />
        ))}

      {(type === "track" || type === "specialization" || type === "subject") && (
        <Input
          label={
            type === "track" ? "שם מסלול" : type === "subject" ? "שם מקצוע" : "שם התמחות"
          }
          name="name"
          required
          placeholder={type === "subject" ? "למשל יסודות הבית" : undefined}
        />
      )}

      {type === "class" && (
        <>
          <Input label="שם כיתה" name="name" required placeholder="למשל 1 או א1" />
          <Select
            label="שכבה"
            name="grade_id"
            required
            options={[
              { value: "", label: "בחרי א / ב / ג" },
              ...(grades?.map((g) => ({ value: g.id, label: g.name })) ?? []),
            ]}
          />
        </>
      )}

      {type === "activity_range" && (
        <>
          <Input label="שם" name="name" required />
          <Select
            label="סוג"
            name="range_type"
            required
            options={Object.entries(RANGE_TYPE_LABELS).map(([v, l]) => ({
              value: v,
              label: l,
            }))}
          />
          <HebrewDateRangePicker
            startName="start_date"
            endName="end_date"
            required
            className="basis-full"
          />
        </>
      )}

      {type === "attendance_rule" && (
        <>
          <Input label="שם" name="name" required />
          <Input
            label="אחוז היעדרות מקסימלי"
            name="max_allowed_absence_percent"
            type="number"
            step="0.01"
            required
          />
        </>
      )}

      {type === "makeup_exam_date" && (
        <HebrewDateInput label="תאריך מבחן השלמה" name="exam_date" required />
      )}

      {type === "makeup_exam_price" && (
        <Input
          label="מחיר מבחן השלמה"
          name="amount"
          type="number"
          min={0}
          step="0.01"
          required
          placeholder="למשל 50"
        />
      )}

      {(type !== "grade" || missingGrades.length > 0) && (
        <ActionSubmitButton
          loading={loading}
          saved={saved}
          idleLabel="הוספה"
          loadingLabel="מוסיפה…"
          savedLabel="נשמר"
          idleIcon="add"
        />
      )}
      {error && (
        <p className="w-full rounded-lg bg-error-container/60 px-3 py-2 text-body-sm text-on-error-container">
          {error}
        </p>
      )}
    </form>
  );
}
