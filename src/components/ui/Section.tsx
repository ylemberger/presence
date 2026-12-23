"use client";

import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/Icon";

interface SectionProps {
  /** Optional icon name from `Icon`. Rendered in secondary color next to the title. */
  icon?: string;
  /** Section title (font-title-lg, primary color). */
  title?: string;
  /** Small subtitle rendered under the title. */
  subtitle?: string;
  /** Actions rendered on the far side of the header (buttons, search, etc.). */
  actions?: React.ReactNode;
  /**
   * Visual accent — matches Stitch bento sections:
   * - "featured": top border in secondary/gold (for forms, "add new" panels).
   * - "danger": top border in error (for critical/threshold cards).
   * - "info": top border in secondary-container (for KPI-like cards).
   * - "none" (default): plain card with subtle border and shadow.
   */
  accent?: "featured" | "danger" | "info" | "none";
  titleClassName?: string;
  /** Removes the default outer padding of the body area (useful for tables). */
  bodyBleed?: boolean;
  className?: string;
  headerClassName?: string;
  /** Header is a toggle; body shows only when open. */
  collapsible?: boolean;
  /** Initial open state when `collapsible` is true. Default: false. */
  defaultOpen?: boolean;
  children: React.ReactNode;
}

const accentClass: Record<NonNullable<SectionProps["accent"]>, string> = {
  featured: "border-t-4 border-t-secondary",
  danger: "border-t-4 border-t-error",
  info: "border-t-4 border-t-secondary-container",
  none: "",
};

/**
 * Bento-style content panel used across Stitch mockups.
 * Provides a consistent card + header + body layout.
 */
export function Section({
  icon,
  title,
  subtitle,
  actions,
  accent = "none",
  bodyBleed,
  className,
  headerClassName,
  titleClassName,
  collapsible = false,
  defaultOpen = false,
  children,
}: SectionProps) {
  const [open, setOpen] = useState(collapsible ? defaultOpen : true);
  const hasHeader = Boolean(title || actions);
  const showBody = !collapsible || open;

  function toggle() {
    if (!collapsible) return;
    setOpen((v) => !v);
  }

  function onHeaderKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!collapsible) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      toggle();
    }
  }

  function stopActions(e: MouseEvent | KeyboardEvent) {
    e.stopPropagation();
  }

  return (
    <section
      className={cn(
        "overflow-hidden rounded-xl border border-outline-variant/30 bg-surface-container-lowest shadow-tactile-md print:overflow-visible print:rounded-none print:border-0 print:shadow-none",
        accentClass[accent],
        className
      )}
    >
      {hasHeader && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant/30 bg-surface-container-low/60 px-6 py-4 print:border-0 print:bg-transparent print:px-0 print:py-1",
            collapsible && "cursor-pointer select-none hover:bg-surface-container-low",
            headerClassName
          )}
          role={collapsible ? "button" : undefined}
          tabIndex={collapsible ? 0 : undefined}
          aria-expanded={collapsible ? open : undefined}
          onClick={collapsible ? toggle : undefined}
          onKeyDown={collapsible ? onHeaderKeyDown : undefined}
        >
          <div className="min-w-0 flex-1">
            {title && (
              <h3
                className={cn(
                  "flex items-center gap-2 font-title-lg text-title-lg text-primary",
                  titleClassName
                )}
              >
                {icon && <Icon name={icon} className="text-secondary" />}
                <span className="min-w-0 flex-1 truncate">{title}</span>
                {collapsible ? (
                  <Icon
                    name="expand_more"
                    className={cn(
                      "shrink-0 text-[22px] text-primary transition-transform",
                      open && "rotate-180"
                    )}
                  />
                ) : null}
              </h3>
            )}
            {subtitle ? (
              <p className="mt-1 font-caption text-caption text-on-surface-variant">
                {subtitle}
              </p>
            ) : null}
          </div>
          {actions && showBody ? (
            <div
              className="flex flex-wrap items-center gap-2"
              onClick={stopActions}
              onKeyDown={stopActions}
            >
              {actions}
            </div>
          ) : null}
        </div>
      )}
      {showBody ? (
        <div className={cn(bodyBleed ? "" : "p-6 print:p-0")}>{children}</div>
      ) : null}
    </section>
  );
}
