"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useAccess } from "@/components/auth/AccessProvider";
import { Button } from "@/components/ui/Button";
import { deleteMakeupExamAction } from "../actions";

export function MakeupDeleteButton({
  examId,
  studentName,
  completed,
}: {
  examId: string;
  studentName: string;
  completed: boolean;
}) {
  const { canWrite } = useAccess();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  if (!canWrite) return null;

  const extra = completed
    ? " המבחן כבר סומן כהושלם, והרשומה תימחק בכל זאת."
    : "";

  async function handleDelete() {
    if (
      !confirm(
        `למחוק את מבחן ההשלמה של ${studentName}? השורה תרד מהרשימה.${extra} התלמידה, השיעור והנוכחות לא יימחקו.`
      )
    ) {
      return;
    }
    setLoading(true);
    setError(null);
    setDeleted(false);
    try {
      const result = await deleteMakeupExamAction(examId);
      if (result?.error) {
        setError(result.error);
        alert(result.error);
        return;
      }
      setDeleted(true);
      await router.refresh();
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      const hebrew = /[\u0590-\u05FF]/.test(message) ? message : "המחיקה נכשלה. השורה לא ירדה.";
      setError(hebrew);
      alert(hebrew);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div>
      <Button variant="danger" size="sm" onClick={handleDelete} disabled={loading}>
        {loading ? "מוחקת…" : deleted ? "נמחק" : "מחק"}
      </Button>
      {deleted ? (
        <p className="mt-1 font-caption text-caption text-attendance-present">המבחן נמחק והשורה ירדה.</p>
      ) : null}
      {error ? (
        <p className="mt-1 font-caption text-caption text-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
