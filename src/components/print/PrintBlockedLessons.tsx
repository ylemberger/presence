import { PrintPoolMembers } from "@/components/print/PrintPoolMembers";

export type PrintBlockedLesson = {
  id: string;
  subject: string;
  teacherName: string;
  absencePercent: number;
  poolMembers?: Array<{ lessonId: string; subject: string; teacherName: string }>;
};

/** Print-only list of the lessons where one student is blocked (over 60% absence). */
export function PrintBlockedLessons({ lessons }: { lessons: PrintBlockedLesson[] }) {
  if (lessons.length === 0) return null;
  return (
    <section className="print-blocked-lessons hidden print:block">
      <h3 className="print-blocked-title">שיעורים שבהם התלמידה חסומה</h3>
      <table className="print-blocked-table">
        <thead>
          <tr>
            <th>שיעור</th>
            <th>מורה</th>
            <th>אחוז היעדרות</th>
            <th>מה נדרש</th>
          </tr>
        </thead>
        <tbody>
          {lessons.map((lesson) => {
            const members = lesson.poolMembers ?? [];
            return (
              <tr key={lesson.id} data-print-lesson={lesson.id} data-print-detail-lesson={lesson.id}>
                <td className="font-semibold">
                  <div>{lesson.subject}</div>
                  {members.length > 0 ? <PrintPoolMembers members={members} /> : null}
                </td>
                <td className="report-teacher-name">
                  {members.length > 0 ? "" : lesson.teacherName || "—"}
                </td>
                <td className="print-num text-attendance-absent">{lesson.absencePercent}%</td>
                <td className="print-makeup">מעל 60% — לא יכולה להשלים, יש לפנות להנהלה</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
