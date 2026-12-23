import type { HTMLAttributes, TdHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

export type TableHeader =
  | string
  | {
      label: string;
      key?: string;
      printAttr?: Record<string, string>;
    };

interface TableProps {
  headers: TableHeader[];
  children: React.ReactNode;
  className?: string;
  compact?: boolean;
}

function headerLabel(header: TableHeader): string {
  return typeof header === "string" ? header : header.label;
}

function headerKey(header: TableHeader, index: number): string {
  if (typeof header === "string") return `${header}-${index}`;
  return header.key ?? `${header.label}-${index}`;
}

export function Table({ headers, children, className, compact = false }: TableProps) {
  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl bg-surface-container-lowest shadow-tactile-md print:overflow-visible print:rounded-none print:shadow-none",
        className
      )}
    >
      <div className="overflow-x-auto print:overflow-visible">
        <table className={cn("w-full print:w-full", compact ? "text-caption" : "text-body-md")}>
          <thead>
            <tr className="border-b border-outline-variant/40 bg-surface-container-low">
              {headers.map((header, index) => (
                <th
                  key={headerKey(header, index)}
                  className={cn(
                    "text-right font-semibold tracking-wide text-on-surface-variant print:bg-surface-container-low",
                    compact ? "px-2 py-1 text-[11px]" : "px-3 py-2 text-caption"
                  )}
                  {...(typeof header === "string" ? undefined : header.printAttr)}
                >
                  {headerLabel(header)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant/25">{children}</tbody>
        </table>
      </div>
    </div>
  );
}

export function TableRow({
  children,
  className,
  ...rest
}: {
  children: React.ReactNode;
  className?: string;
} & HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr className={cn("transition-colors hover:bg-[var(--accent-soft)]", className)} {...rest}>
      {children}
    </tr>
  );
}

export function TableCell({
  children,
  className,
  dir,
  compact = false,
  ...rest
}: {
  children: React.ReactNode;
  className?: string;
  dir?: "ltr" | "rtl" | "auto";
  compact?: boolean;
} & TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn(
        "text-right text-on-surface",
        compact ? "px-2 py-0.5 leading-tight" : "px-3 py-2",
        className
      )}
      dir={dir}
      {...rest}
    >
      {children}
    </td>
  );
}
