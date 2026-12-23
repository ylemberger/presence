import { SEMINAR_LOGO_DATA_URI } from "@/components/print/seminar-logo";

interface FilterItem {
  label: string;
  value: string;
  printKey?: string;
}

interface ReportPrintHeaderProps {
  title: string;
  yearName: string;
  printedHebrew: string;
  printedGregorian: string;
  filters: FilterItem[];
  note?: string | null;
}

export function ReportPrintHeader({
  title,
  yearName,
  printedHebrew,
  printedGregorian,
  filters,
  note,
}: ReportPrintHeaderProps) {
  const noteText = (note ?? "").trim();
  return (
    <header className="mb-3 hidden print:mb-2 print:block">
      <div className="flex items-start justify-between gap-3 border-b-[3px] border-primary pb-2">
        <div className="flex min-w-0 items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={SEMINAR_LOGO_DATA_URI}
            alt="סמינר"
            className="h-[2.75rem] w-auto max-w-[2.75rem] object-contain"
          />
          <div className="min-w-0">
            <p className="text-[10px] font-semibold tracking-[0.08em] text-secondary">
              מערכת ניהול נוכחות
            </p>
            <p className="mt-0.5 font-title-lg text-title-lg text-primary">נוכחות סמינר</p>
            <p className="mt-0.5 text-[11px] text-on-surface-variant">
              {yearName}
              <span className="mx-1 text-outline">·</span>
              הודפס: {printedHebrew}
              <span className="mx-1 text-outline">·</span>
              {printedGregorian}
            </p>
          </div>
        </div>
        <div
          data-print-section="report-note"
          className="max-w-[55%] shrink-0 rounded border border-outline-variant/50 bg-surface-container-low px-3 py-2 text-right"
        >
          <p className="text-[9px] font-semibold tracking-wide text-secondary">הערה</p>
          <p
            data-report-print-note
            className="mt-0.5 whitespace-pre-wrap text-[11px] leading-snug text-on-surface"
          >
            {noteText}
          </p>
        </div>
      </div>
      <div className="mt-3 border-b border-secondary pb-2">
        <h1 className="font-title-lg text-title-lg text-primary">{title}</h1>
        {filters.length > 0 && (
          <dl
            data-print-section="filters"
            className="mt-2 grid grid-cols-2 gap-x-8 gap-y-1 text-caption sm:grid-cols-3 print:mt-1 print:gap-x-4 print:gap-y-0.5 print:text-[10px]"
          >
            {filters.map((item) => (
              <div
                key={item.label}
                className="flex gap-2"
                data-print-filter={item.printKey}
              >
                <dt className="shrink-0 text-on-surface-variant">{item.label}:</dt>
                <dd className="font-semibold text-on-surface">{item.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </header>
  );
}

interface ReportPrintFooterProps {
  studentCount: number;
}

export function ReportPrintFooter({ studentCount }: ReportPrintFooterProps) {
  return (
    <footer className="mt-6 hidden break-inside-avoid print:block">
      <p className="text-caption text-on-surface-variant">
        {studentCount.toLocaleString("he-IL")} תלמידות בדוח · כל שני איחורים = חיסור אחד · מעל
        20%/40%/60% → מבחני בקיאות לפי הכלל
      </p>
      <div className="mt-10 grid grid-cols-2 gap-16 text-body-md text-on-surface">
        <p>חתימת רכזת: ________________________</p>
        <p>חתימת מורה: ________________________</p>
      </div>
    </footer>
  );
}
