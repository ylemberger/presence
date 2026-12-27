import { notFound } from "next/navigation";
import Link from "@/components/ui/Link";
import { StatusPill } from "@/components/ui/PageHeader";
import { Section } from "@/components/ui/Section";
import { Table, TableRow, TableCell } from "@/components/ui/Table";
import { createClient, requireAuthenticatedUser } from "@/lib/supabase/server";
import { getActiveAcademicYear } from "@/lib/utils";
import { WeeklyTimetableGrid, type TimetableEntry } from "@/components/timetable/WeeklyTimetableGrid";
import { BILLING_TYPE_LABELS } from "@/lib/constants";
import { hebrewWeekdayLabels } from "@/lib/dates/hebrew";
import { Icon } from "@/components/ui/Icon";
import { TeacherEditForm } from "../TeacherEditForm";
import { salaryDisplayFields } from "@/lib/teachers/salary-display";
import { teacherIdsSharingName } from "@/lib/teachers/name-group";
import { fetchAssignmentsByLessons } from "@/lib/supabase/paged";
import { displayIdentityNumber, displayTeacherEmail, displayTeacherPhone } from "@/lib/teachers/contact";
import { isAfternoonLesson } from "@/lib/lessons/hours";

interface Props {
  params: { id: string };
}

export default async function TeacherDetailPage({ params }: Props) {
  const { accessRole } = await requireAuthenticatedUser();
  const viewOnly = accessRole !== "editor";

  const { id } = params;
  const supabase = await createClient();
  const activeYear = await getActiveAcademicYear();
  const days = hebrewWeekdayLabels();

  const { data: teacher } = await supabase.from("teachers").select("*").eq("id", id).single();
  if (!teacher) notFound();

  const { data: allTeachers } = await supabase
    .from("teachers")
    .select("id, full_name, identity_number, phone, email");
  const groupIds = [...teacherIdsSharingName(allTeachers ?? [], id)];
  const group = (allTeachers ?? []).filter((row) => groupIds.includes(row.id));
  const identities = [
    ...new Set(
      group
        .map((row) => row.identity_number)
        .filter((value): value is string => Boolean(value))
    ),
  ];

  const { data: sourceRows } = identities.length
    ? await supabase
        .from("teacher_source_records")
        .select("id, subject, payload, synced_at, teacher_identity_number")
        .in("teacher_identity_number", identities)
        .order("subject")
    : { data: [] as { id: string; subject: string; payload: unknown; synced_at: string }[] };

  const { data: taIdsRaw } = activeYear
    ? await supabase
        .from("teacher_teaching_assignments")
        .select("id")
        .in("teacher_id", groupIds)
        .eq("academic_year_id", activeYear.id)
    : { data: [] as { id: string }[] };
  const taIds = (taIdsRaw ?? []).map((r: { id: string }) => r.id);

  let lessonsRows: any[] = [];
  if (activeYear && taIds.length > 0) {
    const { data } = await supabase
      .from("lessons")
      .select(
        `
          id, subject, day_of_week, lesson_number, billing_type, for_psychology,
          class_id, track_id, specialization_id,
          classes(name), tracks(name), specializations(name)
        `
      )
      .eq("academic_year_id", activeYear.id)
      .in("teacher_teaching_assignment_id", taIds);
    lessonsRows = data ?? [];
  }

  const lessonIds = lessonsRows.map((l: any) => l.id);

  const slaRows = await fetchAssignmentsByLessons<{ lesson_id: string; student_id: string }>(
    supabase,
    lessonIds,
    "lesson_id, student_id",
    true
  );

  const studentCountByLesson = new Map<string, Set<string>>();
  for (const row of slaRows) {
    const key = row.lesson_id as string;
    const set = studentCountByLesson.get(key) ?? new Set<string>();
    set.add(row.student_id as string);
    studentCountByLesson.set(key, set);
  }

  const entries: TimetableEntry[] = lessonsRows.map((l: any) => {
    const cls = l.classes as unknown as { name: string } | null;
    const tr = l.tracks as unknown as { name: string } | null;
    const spec = l.specializations as unknown as { name: string } | null;

    let audienceLabel = "—";
    if (l.billing_type === "specialization") audienceLabel = spec?.name ?? "—";
    else audienceLabel = cls?.name ?? tr?.name ?? "—";

    return {
      lessonId: l.id,
      subject: l.subject,
      teacherName: teacher.full_name,
      teacherId: teacher.id,
      dayOfWeek: l.day_of_week,
      lessonNumber: l.lesson_number,
      billingType: l.billing_type,
      forPsychology: l.for_psychology,
      audienceLabel,
    };
  });

  const initial = teacher.full_name?.[0] ?? "?";
  const identityLabel =
    identities
      .map((value) => displayIdentityNumber(value))
      .filter((value): value is string => Boolean(value))
      .join(" · ") || "—";
  const displayPhone =
    group.map((row) => displayTeacherPhone(row.phone)).find((value) => Boolean(value)) ??
    displayTeacherPhone(teacher.phone);
  const displayEmail =
    group.map((row) => displayTeacherEmail(row.email)).find((value) => Boolean(value)) ??
    displayTeacherEmail(teacher.email);

  return (
    <div className="flex flex-col gap-gutter">
      {/* Teacher header card with avatar */}
      <section className="rounded-xl border border-outline-variant/30 border-t-4 border-t-secondary bg-surface-container-lowest p-6 shadow-tactile-md">
        <div className="flex flex-col items-start justify-between gap-4 md:flex-row md:items-center">
          <div className="flex items-center gap-6">
            <span
              aria-hidden
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-outline-variant bg-secondary-container font-title-lg text-title-lg font-bold text-primary"
            >
              {initial}
            </span>
            <div>
              <h2 className="mb-1 font-headline-lg text-headline-lg text-primary">
                {teacher.full_name}
              </h2>
              <div className="flex flex-wrap items-center gap-3 font-body-md text-body-md text-on-surface-variant">
                <span className="flex items-center gap-1">
                  <Icon name="badge" className="text-[18px]" />
                  ת&quot;ז: {identityLabel}
                </span>
                {teacher.is_local && <StatusPill tone="warn">מקומית</StatusPill>}
              </div>
            </div>
          </div>
          {!viewOnly && activeYear && (
            <Link
              href={`/timetable?teacherId=${teacher.id}`}
              className="inline-flex items-center gap-2 rounded-lg bg-secondary px-6 py-2.5 font-label-md text-label-md text-on-secondary shadow-tactile-sm transition-all hover:-translate-y-0.5 hover:bg-secondary-fixed-dim"
            >
              <Icon name="calendar_view_week" className="text-[18px]" />
              פתח מערכת שעות
            </Link>
          )}
        </div>
      </section>

      <Section icon="list_alt" title="שיבוצי שכר מיובאים">
        {(sourceRows ?? []).length === 0 ? (
          <p className="font-body-md text-body-md text-on-surface-variant">
            אין שיבוצי שכר מיובאים למורה זו.
          </p>
        ) : (
          <Table headers={["מקצוע בסיס", "מסלול בסיס", "שנה בסיס", "סמסטר בסיס", "מפגשים"]}>
            {(sourceRows ?? []).map((row) => {
              const f = salaryDisplayFields(row);
              return (
              <TableRow key={row.id}>
                <TableCell className="font-semibold text-primary">
                  {f.subject || "—"}
                </TableCell>
                <TableCell className="text-on-surface-variant">
                  {f.track || "—"}
                </TableCell>
                <TableCell className="text-on-surface-variant">
                  {f.year || "—"}
                </TableCell>
                <TableCell className="text-on-surface-variant">
                  {f.semester || "—"}
                </TableCell>
                <TableCell className="text-on-surface-variant">
                  {f.meetings ?? "—"}
                </TableCell>
              </TableRow>
              );
            })}
          </Table>
        )}
      </Section>

      <div className="grid grid-cols-1 gap-gutter xl:grid-cols-3">
        <Section icon="contact_phone" title="פרטי מורה">
          {viewOnly ? (
            <div className="flex flex-col gap-2 font-body-md text-body-md text-on-surface">
              <p dir="ltr" className="text-right">{displayPhone ?? "—"}</p>
              <p dir="ltr" className="text-right">{displayEmail ?? "—"}</p>
            </div>
          ) : (
            <TeacherEditForm
              teacherId={teacher.id}
              fullName={teacher.full_name}
              phone={displayPhone}
              email={displayEmail}
            />
          )}
        </Section>

        <div className="xl:col-span-2">
          <Section
            icon="calendar_view_week"
            title="מערכת שעות אישית (לפי השנה הפעילה)"
            bodyBleed
          >
            <div className="p-4">
              {entries.length === 0 ? (
                <div className="rounded-lg border border-dashed border-outline-variant/50 bg-surface-container-low/60 px-4 py-8 text-center">
                  <p className="font-body-md text-body-md text-on-surface-variant">
                    אין שיעורים לשנה הפעילה עבור מורה זו.
                  </p>
                </div>
              ) : (
                <WeeklyTimetableGrid entries={entries} />
              )}
            </div>
          </Section>
        </div>
      </div>

      <Section icon="menu_book" title="טבלת שיעורים">
        {lessonsRows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-outline-variant/50 bg-surface-container-low/60 px-4 py-8 text-center">
            <Icon name="menu_book" className="mb-2 block text-[36px] text-secondary" />
            <p className="font-body-md text-body-md text-on-surface-variant">
              עדיין אין שיעורים למורה זו.
            </p>
          </div>
        ) : (
          <Table
            headers={
              viewOnly
                ? ["מקצוע", "סוג", "קהל יעד", "יום×שעה"]
                : ["מקצוע", "סוג", "קהל יעד", "יום×שעה", "תלמידות פעילות", "פעולות"]
            }
          >
            {lessonsRows.map((l: any) => {
              const cls = l.classes as unknown as { name: string } | null;
              const tr = l.tracks as unknown as { name: string } | null;
              const spec = l.specializations as unknown as { name: string } | null;

              let audienceLabel = "—";
              if (l.billing_type === "specialization")
                audienceLabel = spec?.name ?? "—";
              else audienceLabel = cls?.name ?? tr?.name ?? "—";

              const studentCount = studentCountByLesson.get(l.id)?.size ?? 0;

              return (
                <TableRow key={l.id}>
                  <TableCell className="font-semibold text-primary">
                    {l.subject}
                  </TableCell>
                  <TableCell>
                    <StatusPill tone={l.for_psychology ? "info" : "muted"}>
                      {l.for_psychology
                        ? "פסיכולוגיה"
                        : BILLING_TYPE_LABELS[
                            l.billing_type as keyof typeof BILLING_TYPE_LABELS
                          ]}
                    </StatusPill>
                  </TableCell>
                  <TableCell className="text-on-surface-variant">
                    {audienceLabel}
                  </TableCell>
                  <TableCell className="text-on-surface-variant">
                    {days[l.day_of_week] ?? "—"} ·{" "}
                    {isAfternoonLesson(l.lesson_number) ? "אחרי צהריים" : l.lesson_number}
                  </TableCell>
                  {viewOnly ? null : (
                    <TableCell className="font-semibold text-primary">
                      {studentCount}
                    </TableCell>
                  )}
                  {viewOnly ? null : (
                  <TableCell>
                    <Link
                      href={`/timetable?teacherId=${teacher.id}&subject=${encodeURIComponent(l.subject)}`}
                      className="inline-flex items-center gap-1 font-label-md text-label-md text-secondary hover:underline"
                    >
                      <Icon name="filter_alt" className="text-[16px]" />
                      סנן
                    </Link>
                  </TableCell>
                  )}
                </TableRow>
              );
            })}
          </Table>
        )}
      </Section>
    </div>
  );
}

