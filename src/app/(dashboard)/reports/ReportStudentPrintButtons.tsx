import Link from "next/link";

export function ReportStudentPrintButtons({
  studentId,
  studentName,
}: {
  studentId: string;
  studentName: string;
}) {
  const cardHref = `/students/${studentId}?personalNote=0&autoprint=1`;
  const attendanceHref = `/reports?studentId=${studentId}&run=1&autoprint=1`;
  return (
    <div className="flex flex-col gap-0.5 print:hidden">
      <Link
        href={cardHref}
        className="whitespace-nowrap font-caption text-caption text-primary hover:underline"
        title={`הדפסת דוח רגיל · ${studentName}`}
      >
        דוח רגיל
      </Link>
      <Link
        href={attendanceHref}
        className="whitespace-nowrap font-caption text-caption text-primary hover:underline"
        title={`הדפסת דוח נוכחות · ${studentName}`}
      >
        דוח נוכחות
      </Link>
    </div>
  );
}
