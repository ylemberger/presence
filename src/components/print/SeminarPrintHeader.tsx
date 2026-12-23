import { SEMINAR_LOGO_DATA_URI } from "./seminar-logo";

/** Print-only seminar brand. Logo is inlined so NetFree cannot block /logo.png. */
export function SeminarPrintHeader({
  title,
  subtitle,
  note,
}: {
  title: string;
  subtitle?: string;
  /** Optional free-text note shown next to the logo (e.g. מחצית א). */
  note?: string | null;
}) {
  const noteText = (note ?? "").trim();
  return (
    <header className="seminar-print-header mb-2 hidden print:flex">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {/* Native img + data URI: no HTTP fetch during print. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={SEMINAR_LOGO_DATA_URI} alt="סמינר" className="seminar-print-logo" />
        <div className="min-w-0">
          <p className="text-[10px] font-semibold tracking-[0.12em] text-secondary">
            נוכחות סמינר
          </p>
          <p className="font-title-lg text-title-lg text-primary">{title}</p>
          {subtitle ? (
            <p className="mt-0.5 text-[11px] leading-snug text-on-surface-variant">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {noteText ? (
        <div className="seminar-print-note max-w-[55%] shrink-0 rounded border border-outline-variant/50 bg-surface-container-low px-3 py-2 text-right">
          <p className="text-[9px] font-semibold tracking-wide text-secondary">הערה</p>
          <p className="mt-0.5 whitespace-pre-wrap text-[11px] leading-snug text-on-surface">
            {noteText}
          </p>
        </div>
      ) : null}
    </header>
  );
}
