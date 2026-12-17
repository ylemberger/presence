"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/cn";
import { Icon } from "@/components/ui/Icon";
import { CheckingStatus } from "@/components/ui/CheckingStatus";
import {
  fieldClass,
  fieldSizeClass,
  labelSizeClass,
  type FieldSize,
} from "@/components/ui/Input";

const MAX_SUGGESTIONS = 80;
const SEARCH_DEBOUNCE_MS = 160;

export type ComboboxOption = {
  value: string;
  label: string;
  description?: string;
  keywords?: string;
  selectedLabel?: string;
};

interface ComboboxProps {
  label?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: ComboboxOption[];
  placeholder?: string;
  emptyLabel?: string;
  required?: boolean;
  maxSuggestions?: number;
  fieldSize?: FieldSize;
  loading?: boolean;
}

function searchableText(opt: ComboboxOption) {
  return [opt.label, opt.description, opt.keywords]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function optionMatches(opt: ComboboxOption, q: string) {
  if (!q) return true;
  const hay = searchableText(opt);
  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every((tok) => hay.includes(tok));
}

function optionLabel(opt: ComboboxOption) {
  return opt.selectedLabel ?? opt.label;
}

export function Combobox({
  label,
  name,
  value,
  defaultValue = "",
  onChange,
  options,
  placeholder = "הקלידי לחיפוש…",
  emptyLabel = "הכל",
  required = false,
  maxSuggestions = MAX_SUGGESTIONS,
  fieldSize = "md",
  loading = false,
}: ComboboxProps) {
  const autoId = useId();
  const listId = `${autoId}-list`;
  const inputId = `${autoId}-input`;
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [internal, setInternal] = useState(defaultValue);
  /** Chosen value shown immediately, until the parent props catch up after a fetch. */
  const [pending, setPending] = useState<string | null>(null);
  const [highlight, setHighlight] = useState(0);
  const [box, setBox] = useState<{ top: number; left: number; width: number } | null>(null);
  const labelMemory = useRef<Map<string, string>>(new Map());
  const selected = pending !== null ? pending : value !== undefined ? value : internal;
  const waitingForParent = pending !== null && pending !== (value ?? "");

  useEffect(() => {
    for (const opt of options) labelMemory.current.set(opt.value, optionLabel(opt));
  }, [options]);

  useEffect(() => {
    if (pending !== null && value === pending) setPending(null);
  }, [pending, value]);

  useEffect(() => {
    if (!query.trim()) {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(query), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  const matched = options.find((opt) => opt.value === selected);
  const selectedLabel = !selected
    ? emptyLabel
    : matched
      ? optionLabel(matched)
      : labelMemory.current.get(selected) ?? emptyLabel;

  const matches = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    if (!q) {
      return {
        shown: options.slice(0, maxSuggestions),
        extra: Math.max(0, options.length - maxSuggestions),
        total: options.length,
      };
    }
    const rows = options.filter((o) => optionMatches(o, q));
    return {
      shown: rows.slice(0, maxSuggestions),
      extra: Math.max(0, rows.length - maxSuggestions),
      total: rows.length,
    };
  }, [options, debouncedQuery, maxSuggestions]);

  const searching = open && query.trim().length > 0 && query.trim() !== debouncedQuery.trim();
  const busy = loading || waitingForParent;
  const showList = open;

  const updateBox = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const wantWide = options.some((o) => o.description);
    const width = wantWide
      ? Math.min(Math.max(r.width, 380), Math.max(window.innerWidth - 16, r.width))
      : r.width;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setBox({ top: r.bottom + 4, left, width });
  }, [options]);

  function commit(next: string) {
    if (value === undefined) setInternal(next);
    else setPending(next);
    const picked = options.find((opt) => opt.value === next);
    if (picked) labelMemory.current.set(next, optionLabel(picked));
    onChange?.(next);
    setQuery("");
    setDebouncedQuery("");
    setOpen(false);
  }

  function handleFocus() {
    setQuery("");
    setDebouncedQuery("");
    setOpen(true);
    setHighlight(0);
    updateBox();
  }

  function handleChange(raw: string) {
    setQuery(raw);
    setOpen(true);
    setHighlight(0);
    updateBox();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open && (e.key === "ArrowDown" || e.key === "Enter")) {
      setOpen(true);
      return;
    }
    if (e.key === "Escape") {
      setOpen(false);
      setQuery("");
      setDebouncedQuery("");
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((i) => Math.min(Math.max(matches.shown.length - 1, 0), i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = matches.shown[highlight];
      if (pick) commit(pick.value);
    }
  }

  useEffect(() => {
    function onDoc(ev: MouseEvent) {
      const target = ev.target as Node;
      if (rootRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
      setQuery("");
      setDebouncedQuery("");
    }
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  useEffect(() => {
    if (!showList) return;
    updateBox();
    window.addEventListener("resize", updateBox);
    window.addEventListener("scroll", updateBox, true);
    return () => {
      window.removeEventListener("resize", updateBox);
      window.removeEventListener("scroll", updateBox, true);
    };
  }, [showList, updateBox, query, searching, busy]);

  const statusCaption =
    fieldSize === "lg" ? "font-body-md text-body-md" : "font-caption text-caption";

  const list =
    showList && box
      ? createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            className="z-[200] max-h-72 overflow-y-auto overflow-x-hidden rounded-lg border border-outline-variant bg-surface-container-lowest py-1 shadow-tactile-lg"
            style={{
              position: "fixed",
              top: box.top,
              left: box.left,
              width: box.width,
            }}
          >
            {(searching || busy) && (
              <li className={cn("px-3 py-2", statusCaption)}>
                <CheckingStatus
                  loading={busy}
                  query={searching ? query : undefined}
                />
              </li>
            )}
            {searching ? (
              <li className={cn("px-3 py-2 text-on-surface-variant", statusCaption)}>
                בודקת התאמות למה שהקלדת…
              </li>
            ) : matches.shown.length === 0 ? (
              <li className={cn("px-3 py-2 text-on-surface-variant", statusCaption)}>
                {query.trim()
                  ? "אין התאמה — המשיכי לכתוב"
                  : options.length
                    ? emptyLabel || "הקלידי לחיפוש"
                    : busy
                      ? "הנתונים בדרך — הרשימה תתעדכן, ואפשר כבר לבחור"
                      : "אין אפשרויות לפי הסינון"}
              </li>
            ) : (
              matches.shown.map((opt, i) => (
                <li key={`${opt.value}::${opt.label}`} role="option" aria-selected={i === highlight}>
                  <button
                    type="button"
                    className={cn(
                      "w-full px-3 py-2.5 text-right transition-colors",
                      fieldSize === "lg"
                        ? "font-body-lg text-body-lg"
                        : "font-body-md text-body-md",
                      i === highlight
                        ? "bg-secondary-container/60 text-primary"
                        : "text-on-surface hover:bg-surface-container"
                    )}
                    onMouseEnter={() => setHighlight(i)}
                    // pointerdown: commit before Modal/backdrop can steal the click
                    // (list is portaled; preventDefault keeps input from blurring first).
                    onPointerDown={(ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();
                      commit(opt.value);
                    }}
                    onMouseDown={(ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();
                    }}
                    onClick={(ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();
                      commit(opt.value);
                    }}
                  >
                    <span className="block whitespace-normal">{opt.label}</span>
                    {opt.description ? (
                      <span
                        className={cn(
                          "mt-0.5 block whitespace-normal text-on-surface-variant",
                          fieldSize === "lg"
                            ? "font-body-md text-body-md"
                            : "font-caption text-caption"
                        )}
                      >
                        {opt.description}
                      </span>
                    ) : null}
                  </button>
                </li>
              ))
            )}
            {!searching && query.trim() && matches.total > 0 && (
              <li className={cn("px-3 py-1.5 text-on-surface-variant", statusCaption)}>
                {matches.total} התאמות ל«{query.trim()}»
              </li>
            )}
            {!searching && matches.extra > 0 && (
              <li
                className={cn(
                  "border-t border-outline-variant/40 px-3 py-1.5 text-on-surface-variant",
                  statusCaption
                )}
              >
                עוד {matches.extra} — המשיכי לכתוב לצמצום
              </li>
            )}
          </ul>,
          document.body
        )
      : null;

  return (
    <div ref={rootRef} className="relative flex flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className={cn("block text-on-surface", labelSizeClass[fieldSize])}>
          {label}
        </label>
      )}
      {name && <input type="hidden" name={name} value={selected} required={required} />}
      <div className="relative">
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          autoComplete="off"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-busy={busy || searching || undefined}
          className={cn(
            fieldClass,
            fieldSizeClass[fieldSize],
            "w-full pe-9",
            selected && !query && "font-medium",
            !selected && !open && "text-on-surface-variant",
            (busy || searching) && "border-primary"
          )}
          placeholder={placeholder}
          value={open ? query : selectedLabel}
          onFocus={handleFocus}
          onChange={(e) => handleChange(e.target.value)}
          onKeyDown={handleKeyDown}
        />
        {busy || searching ? (
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-primary">
            <Icon name="sync" className="animate-spin text-[16px]" />
          </span>
        ) : selected ? (
          <button
            type="button"
            className="absolute left-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-on-surface-variant hover:text-primary"
            aria-label="נקה"
            onClick={() => commit("")}
          >
            <Icon name="close" className="text-[16px]" />
          </button>
        ) : (
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-outline-variant">
            <Icon name="search" className="text-[16px]" />
          </span>
        )}
      </div>
      {busy && !open ? (
        <CheckingStatus loading className="font-caption text-caption" />
      ) : null}
      {list}
    </div>
  );
}
