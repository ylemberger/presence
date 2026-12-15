"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { ActionSubmitButton } from "@/components/ui/ActionSubmitButton";
import { Input, Select } from "@/components/ui/Input";
import { StatusPill } from "@/components/ui/PageHeader";
import type { ReportPrintNote } from "@/types/database";

const KIND_OPTIONS = [
  { value: "general", label: "כללי" },
  { value: "half_a", label: "מחצית א" },
  { value: "half_b", label: "מחצית ב" },
  { value: "student", label: "לתלמידה" },
  { value: "custom", label: "מותאם" },
] as const;

const KIND_LABEL = Object.fromEntries(KIND_OPTIONS.map((k) => [k.value, k.label]));

export function ReportPrintNotesPanel({
  notes,
  createAction,
  updateAction,
  deleteAction,
  canWrite,
}: {
  notes: ReportPrintNote[];
  createAction: (formData: FormData) => Promise<{ error?: string; success?: boolean }>;
  updateAction: (
    id: string,
    formData: FormData
  ) => Promise<{ error?: string; success?: boolean }>;
  deleteAction: (id: string) => Promise<{ error?: string; success?: boolean }>;
  canWrite: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState(false);

  async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canWrite) return;
    const form = e.currentTarget;
    setLoading(true);
    setSaved(false);
    setError(null);
    try {
      const result = await createAction(new FormData(form));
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

  return (
    <div className="flex flex-col gap-4">
      <p className="font-caption text-caption text-on-surface-variant">
        הערות שמופיעות בהדפסת כרטיס תלמידה ודוחות, ליד הלוגו. אפשר כמה הערות (למשל מחצית א /
        מחצית ב) ולבחור איזו להדפיס בכל פעם.
      </p>

      {canWrite ? (
        <form onSubmit={handleCreate} className="flex flex-col gap-3 rounded-lg border border-outline-variant/30 bg-surface-container-low/50 p-4">
          <div className="flex flex-wrap items-end gap-3">
            <Input label="שם הערה" name="label" required placeholder='למשל: מחצית א תשפ"ו' />
            <Select
              label="סוג"
              name="kind"
              defaultValue="half_a"
              options={KIND_OPTIONS.map((k) => ({ value: k.value, label: k.label }))}
            />
            <Input label="סדר" name="sort_order" type="number" defaultValue={0} />
          </div>
          <label className="flex flex-col gap-1 text-caption text-on-surface-variant">
            תוכן ההערה (יופיע בהדפסה)
            <textarea
              name="body"
              required
              rows={3}
              className="rounded-md border border-outline-variant/40 bg-surface-container-lowest px-3 py-2 text-body-md text-on-surface"
              placeholder="לכבוד התלמידה ומשפחתה…"
            />
          </label>
          {error ? <p className="text-body-sm text-attendance-absent">{error}</p> : null}
          <div className="flex items-center gap-3">
            <ActionSubmitButton loading={loading} saved={saved} idleLabel="הוסיפי הערה" />
          </div>
        </form>
      ) : null}

      {notes.length === 0 ? (
        <p className="font-body-md text-body-md text-on-surface-variant">עדיין אין הערות להדפסה.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {notes.map((note) => (
            <ReportPrintNoteRow
              key={note.id}
              note={note}
              canWrite={canWrite}
              updateAction={updateAction}
              deleteAction={deleteAction}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function ReportPrintNoteRow({
  note,
  canWrite,
  updateAction,
  deleteAction,
}: {
  note: ReportPrintNote;
  canWrite: boolean;
  updateAction: (
    id: string,
    formData: FormData
  ) => Promise<{ error?: string; success?: boolean }>;
  deleteAction: (id: string) => Promise<{ error?: string; success?: boolean }>;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleUpdate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const result = await updateAction(note.id, new FormData(e.currentTarget));
      if (result?.error) {
        setError(result.error);
        return;
      }
      setEditing(false);
      await router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "עדכון נכשל");
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`למחוק את ההערה «${note.label}»?`)) return;
    setLoading(true);
    setError(null);
    try {
      const result = await deleteAction(note.id);
      if (result?.error) {
        setError(result.error);
        return;
      }
      await router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "מחיקה נכשלה");
    } finally {
      setLoading(false);
    }
  }

  if (editing && canWrite) {
    return (
      <li className="rounded-lg border border-outline-variant/30 bg-surface-container-lowest p-4">
        <form onSubmit={handleUpdate} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Input label="שם הערה" name="label" required defaultValue={note.label} />
            <Select
              label="סוג"
              name="kind"
              defaultValue={note.kind}
              options={KIND_OPTIONS.map((k) => ({ value: k.value, label: k.label }))}
            />
            <Input
              label="סדר"
              name="sort_order"
              type="number"
              defaultValue={note.sort_order}
            />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_active" defaultChecked={note.is_active} />
              פעילה לבחירה בהדפסה
            </label>
          </div>
          <textarea
            name="body"
            required
            rows={3}
            defaultValue={note.body}
            className="rounded-md border border-outline-variant/40 bg-surface-container-lowest px-3 py-2 text-body-md text-on-surface"
          />
          {error ? <p className="text-body-sm text-attendance-absent">{error}</p> : null}
          <div className="flex gap-2">
            <ActionSubmitButton loading={loading} saved={false} idleLabel="שמרי" />
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              ביטול
            </Button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="rounded-lg border border-outline-variant/30 bg-surface-container-lowest p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-label-md text-label-md text-primary">{note.label}</p>
            <StatusPill tone={note.is_active ? "ok" : "warn"}>
              {note.is_active ? "פעילה" : "לא פעילה"}
            </StatusPill>
            <span className="text-caption text-on-surface-variant">
              {KIND_LABEL[note.kind] ?? note.kind}
            </span>
          </div>
          <p className="mt-1 whitespace-pre-wrap text-body-sm text-on-surface-variant">
            {note.body}
          </p>
        </div>
        {canWrite ? (
          <div className="flex gap-2">
            <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
              עריכה
            </Button>
            <Button type="button" variant="ghost" onClick={handleDelete} disabled={loading}>
              מחיקה
            </Button>
          </div>
        ) : null}
      </div>
      {error ? <p className="mt-2 text-body-sm text-attendance-absent">{error}</p> : null}
    </li>
  );
}
