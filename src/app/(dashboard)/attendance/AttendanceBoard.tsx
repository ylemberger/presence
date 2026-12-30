"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "@/components/ui/Link";
import { Button } from "@/components/ui/Button";
import { Combobox } from "@/components/ui/Combobox";
import { CheckingStatus } from "@/components/ui/CheckingStatus";
import { HebrewMonthCalendar } from "@/components/ui/HebrewMonthCalendar";
import {
  bulkAttendanceAction,
  cancelLessonMeetingsOnDateAction,
  cancelOccurrenceAction,
  copyPreviousAttendanceAction,
  restoreCancelledOccurrenceAction,
  restoreLessonMeetingsOnDateAction,
  resetLessonAttendanceAction,
  resetOccurrenceAttendanceAction,
  restoreOccurrencesAction,
  syncLessonStudentsAction,
  excludeStudentFromLessonAction,
  upsertAttendanceNoteAction,
  fillStudentAttendanceFromYearStartAction,
} from "../actions";
import type { AttendanceStatus } from "@/types/database";
import { cn } from "@/lib/cn";
import {
  addDays,
  buildHebrewMonth,
  expandIsoRange,
  formatGregorianDate,
  formatHebrewDate,
  formatSchoolHebrewDate,
  hebrewMonthFromIso,
  startOfWeekSunday,
} from "@/lib/dates/hebrew";
import { formatLessonHours } from "@/lib/lessons/hours";
import { teacherIdsSharingName } from "@/lib/teachers/name-group";
import { DAY_OF_WEEK_LABELS } from "@/lib/constants";
import { AbsenceNoteField } from "./AbsenceNoteField";
import {
  YearStartPlacementForm,
  type YearStartPlacement,
} from "@/components/students/YearStartPlacementForm";
import { Icon } from "@/components/ui/Icon";
import { PrintButton } from "@/components/ui/PrintButton";
import { compareByFamilyName } from "@/lib/students/sort";
import {
  AttendanceStatusPicker,
  type AttendancePickerPhase,
} from "./AttendanceStatusPicker";
import type { LessonPrintStudent } from "./AttendanceLessonRosterPrint";
import { AddOccurrenceDate } from "./AddOccurrenceDate";
import { MoveOccurrenceDate } from "./MoveOccurrenceDate";
import type { GapItem } from "./AttendanceGapModal";
import { HebrewDateInput } from "@/components/ui/HebrewDateInput";
import { useAccess } from "@/components/auth/AccessProvider";
import { Modal } from "@/components/ui/Modal";
import { usePendingRouter } from "@/lib/ui/nav-pending";

const AssignStudentToLesson = dynamic(
  () =>
    import("../lessons/AssignStudentToLesson").then((m) => m.AssignStudentToLesson),
  { ssr: false }
);
const ReassignOccurrenceLesson = dynamic(
  () => import("./ReassignOccurrenceLesson").then((m) => m.ReassignOccurrenceLesson),
  { ssr: false }
);
const AttendanceBlankSheet = dynamic(
  () => import("./AttendanceBlankSheet").then((m) => m.AttendanceBlankSheet),
  { ssr: false }
);
const AttendanceLessonRosterPrint = dynamic(
  () =>
    import("./AttendanceLessonRosterPrint").then((m) => m.AttendanceLessonRosterPrint),
  { ssr: false }
);
const AttendanceScanSheet = dynamic(
  () => import("./AttendanceScanSheet").then((m) => m.AttendanceScanSheet),
  { ssr: false }
);

export type AttendanceMode = "single" | "group";

export interface AttendanceStudent {
  id: string;
  full_name: string;
  absencePercent?: number;
  ruleLevel?: "ok" | "warning" | "blocked";
  presentStreak?: number;
}

export interface DayLessonRow {
  id: string;
  date: string;
  status?: string;
  subject: string;
  teacherName: string;
  teacherId?: string;
  lessonId: string;
  lessonNumber?: number;
  periodCount?: number;
  groupLabel?: string;
  studentCount: number;
  markedCount: number;
  linkedOccurrenceIds?: string[];
  linkedLessonIds?: string[];
}

interface Option {
  id: string;
  name: string;
}

export interface StudentInsight {
  absencePercent: number;
  ruleLevel: "ok" | "warning" | "blocked";
  presentStreak: number;
}

interface Props {
  yearId: string;
  monthFrom: string;
  monthTo: string;
  selectedDate: string;
  selectedOccurrenceId?: string;
  mode: AttendanceMode;
  classId?: string;
  trackId?: string;
  specializationId?: string;
  teacherId?: string;
  subject?: string;
  studentId?: string;
  lessonId?: string;
  classes: Array<Option & { grade_id?: string | null }>;
  grades?: Option[];
  tracks: Option[];
  specializations: Option[];
  studentPlacement?: YearStartPlacement | null;
  teachers: Option[];
  subjects: string[];
  lessons?: Array<{
    id: string;
    subject: string;
    subjectKey?: string;
    teacherId?: string;
    teacherName?: string;
    classId?: string | null;
    classIds?: string[];
    trackId?: string | null;
    trackIds?: string[];
    specializationId?: string | null;
    specializationIds?: string[];
    groupLabel?: string;
    day_of_week?: number;
    lesson_number?: number;
    period_count?: number;
    namedOnly?: boolean;
  }>;
  allStudents: AttendanceStudent[];
  monthOccurrences: Array<{ id: string; date: string }>;
  dayOccurrences: DayLessonRow[];
  selectedLessonOccurrences?: Array<{
    id: string;
    date: string;
    lessonNumber?: number | null;
    studentCount: number;
    markedCount: number;
    cancelled?: boolean;
    /** Marked meeting kept after weekday/hour edit — still on the old date. */
    offSchedule?: boolean;
    /** «הוספת תאריך ידני» / העברה לשיעור אחר */
    isManual?: boolean;
  }>;
  studentLessonIds?: string[];
  /** Meetings of the selected day that the filtered student is assigned to. */
  studentAssignedOccurrenceIds?: string[];
  prevWeekBlocked?: boolean;
  prevWeekIncomplete?: Array<{ id: string; date: string }>;
  lessonStudents: AttendanceStudent[];
  attendance: {
    student_id: string;
    lesson_occurrence_id: string;
    status: string;
    reason?: string | null;
  }[];
  noteBody?: string;
  noteOccurrenceId?: string | null;
  /** Note on the whole lesson template — shown on every meeting of this lesson. */
  lessonNoteBody?: string;
  completeDates?: string[];
  partialDates?: string[];
  holidayDates?: string[];
  cancelledDates?: string[];
  studyRanges?: Array<{ start_date: string; end_date: string }>;
  insightsByStudent?: Record<string, StudentInsight>;
  pastGaps?: GapItem[];
  occurrenceIdsWithNotes?: string[];
  /** Shared notes for every lesson on the selected date, keyed by lesson hour. */
  slotNotes?: Array<{ lessonNumber: number; body: string }>;
  /** Full lesson roster for «הדפסת רשימה» (all assigned students + partial notes). */
  lessonPrintRoster?: {
    subject: string;
    teacherName: string;
    groupLabel: string;
    students: LessonPrintStudent[];
  } | null;
}

type DraftKey = string;

type ExtraFilter =
  | "class"
  | "track"
  | "spec"
  | "teacher"
  | "subject"
  | "student"
  | "lesson"
  | "mode";

type UndoItem = {
  studentId: string;
  occurrenceId: string;
  previous: AttendanceStatus | null;
  previousReason: string | null;
  label: string;
};

function keyOf(studentId: string, occurrenceId: string): DraftKey {
  return `${studentId}::${occurrenceId}`;
}

function linkedOccurrenceIds(row: DayLessonRow | undefined, fallbackId?: string): string[] {
  if (row?.linkedOccurrenceIds?.length) return row.linkedOccurrenceIds;
  if (fallbackId) return [fallbackId];
  return row?.id ? [row.id] : [];
}

/** Save the open meeting only. Same-lesson hours are separate rows and are never filled together. */
function attendanceTargetIds(
  row: DayLessonRow | undefined,
  occurrenceId: string | undefined
): string[] {
  if (!occurrenceId) return [];
  const linked = [...new Set((row?.linkedOccurrenceIds ?? []).filter(Boolean))];
  const lessonIds = [
    ...new Set((row?.linkedLessonIds ?? (row?.lessonId ? [row.lessonId] : [])).filter(Boolean)),
  ];
  // Same lesson (one or many hours): always the open meeting alone — never a sibling hour.
  if (lessonIds.length <= 1) return [occurrenceId];
  // Visual merge of consecutive DIFFERENT lessons: one card still fills those meetings.
  if (linked.length > 1 && linked.includes(occurrenceId)) {
    return linked;
  }
  return [occurrenceId];
}

function lessonAttendanceTone(markedCount: number, studentCount: number) {
  const complete = studentCount > 0 && markedCount >= studentCount;
  const started = markedCount > 0;
  if (complete) {
    return {
      complete: true as const,
      started: true as const,
      card: "border-attendance-present/55 bg-attendance-present/20",
      meta: "text-attendance-present",
    };
  }
  if (started) {
    return {
      complete: false as const,
      started: true as const,
      card: "border-attendance-late/55 bg-attendance-late/20",
      meta: "text-attendance-late",
    };
  }
  return {
    complete: false as const,
    started: false as const,
    card: "border-outline-variant/50 bg-surface-container-lowest",
    meta: "text-on-surface-variant",
  };
}

export function AttendanceBoard({
  yearId,
  monthFrom,
  monthTo,
  selectedDate,
  selectedOccurrenceId,
  mode,
  classId,
  trackId,
  specializationId,
  teacherId,
  subject,
  studentId,
  lessonId,
  classes,
  grades = [],
  tracks,
  specializations,
  studentPlacement = null,
  teachers,
  subjects,
  lessons = [],
  allStudents,
  monthOccurrences,
  dayOccurrences: dayOccurrencesProp,
  selectedLessonOccurrences = [],
  studentLessonIds = [],
  studentAssignedOccurrenceIds = [],
  lessonStudents,
  attendance,
  noteBody = "",
  noteOccurrenceId = null,
  lessonNoteBody = "",
  completeDates = [],
  partialDates = [],
  holidayDates = [],
  cancelledDates = [],
  studyRanges = [],
  insightsByStudent = {},
  occurrenceIdsWithNotes = [],
  slotNotes = [],
  lessonPrintRoster = null,
}: Props) {
  const { canWrite } = useAccess();
  function templatePeriodCount(id: string | undefined) {
    if (!id) return 1;
    const count = lessons.find((row) => row.id === id)?.period_count ?? 1;
    return count >= 1 ? count : 1;
  }
  const { isPending, push, router } = usePendingRouter();
  const [printTarget, setPrintTarget] = useState<"blank" | "roster">("blank");
  const [draft, setDraft] = useState<Record<DraftKey, AttendanceStatus | null>>({});
  const [reasons, setReasons] = useState<Record<DraftKey, string | null>>({});
  const [cellPhase, setCellPhase] = useState<Record<DraftKey, AttendancePickerPhase>>({});
  const teacherScope = useMemo(() => {
    if (!teacherId) return null;
    return teacherIdsSharingName(
      teachers.map((teacher) => ({ id: teacher.id, full_name: teacher.name })),
      teacherId
    );
  }, [teacherId, teachers]);
  const forThisTeacher = useCallback(
    (rows: DayLessonRow[]) => {
      if (!teacherScope || lessonId) return rows;
      return rows.filter((row) => {
        if (!row.teacherId) return false;
        return teacherScope.has(row.teacherId);
      });
    },
    [teacherScope, lessonId]
  );
  const [dayOccurrences, setDayOccurrences] = useState(() => forThisTeacher(dayOccurrencesProp));
  const [savePending, setSavePending] = useState(false);
  const [hourChoice, setHourChoice] = useState<{
    studentId: string;
    studentName: string;
    status: "late" | "absent";
    selectedIds: string[];
  } | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [copying, setCopying] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  /** Sticky until dismissed — used when a mark did not land in the database. */
  const [saveFailure, setSaveFailure] = useState<string | null>(null);
  /** Optimistic hide after «הסר שיוך» until refresh drops her from props. */
  const [hiddenStudentIds, setHiddenStudentIds] = useState<string[]>([]);
  const [note, setNote] = useState(noteBody);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteModalOpen, setNoteModalOpen] = useState(false);
  const [lessonNote, setLessonNote] = useState(lessonNoteBody);
  const [lessonNoteSaving, setLessonNoteSaving] = useState(false);
  const [lessonNoteModalOpen, setLessonNoteModalOpen] = useState(false);
  const [slotNote, setSlotNote] = useState("");
  const [slotNoteSaving, setSlotNoteSaving] = useState(false);
  const [slotNoteModalOpen, setSlotNoteModalOpen] = useState(false);
  const [yearFillSaving, setYearFillSaving] = useState(false);
  const [yearFillMessage, setYearFillMessage] = useState<string | null>(null);
  const [yearFillMismatch, setYearFillMismatch] = useState<string | null>(null);
  const [occurrencesOpen, setOccurrencesOpen] = useState(true);
  const [dayPanelOpen, setDayPanelOpen] = useState(true);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [openFilters, setOpenFilters] = useState<ExtraFilter[]>(() => {
    const open: ExtraFilter[] = [];
    if (classId) open.push("class");
    if (trackId) open.push("track");
    if (specializationId) open.push("spec");
    if (teacherId) open.push("teacher");
    if (subject) open.push("subject");
    if (studentId) open.push("student", "lesson");
    if (mode === "single") open.push("mode");
    return open;
  });
  const [focusedIdx, setFocusedIdx] = useState(0);
  const [pinnedOccurrenceId, setPinnedOccurrenceId] = useState<string | undefined>(undefined);
  const [undo, setUndo] = useState<UndoItem | null>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const touchStartX = useRef<number | null>(null);
  const undoTimer = useRef<number | null>(null);
  const cellPhaseRef = useRef(cellPhase);
  cellPhaseRef.current = cellPhase;
  const saveGen = useRef<Record<DraftKey, number>>({});
  const writeQueue = useRef<
    Array<{
      k: DraftKey;
      gen: number;
      sid: string;
      ids: string[];
      status: AttendanceStatus;
      reason: string | null;
      previous: AttendanceStatus | null;
      previousReason: string | null;
      markComplete?: boolean;
    }>
  >([]);
  const writeTimer = useRef<number | null>(null);
  const flushingWrites = useRef(false);
  const dayOccurrencesRef = useRef(dayOccurrences);
  dayOccurrencesRef.current = dayOccurrences;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const reasonsRef = useRef(reasons);
  reasonsRef.current = reasons;
  const hydratedOccurrenceId = useRef<string | undefined>(undefined);

  useEffect(() => {
    setDayOccurrences(forThisTeacher(dayOccurrencesProp));
  }, [dayOccurrencesProp, forThisTeacher]);

  useEffect(() => {
    if (pinnedOccurrenceId && selectedOccurrenceId === pinnedOccurrenceId) {
      setPinnedOccurrenceId(undefined);
    }
  }, [selectedOccurrenceId, pinnedOccurrenceId]);

  // One meeting that day: open it without a second navigation that reloads the page.
  const soleDayOccurrenceId =
    !studentId && dayOccurrences.length === 1 ? dayOccurrences[0]?.id : undefined;
  const requestedOccurrenceId =
    pinnedOccurrenceId || selectedOccurrenceId || soleDayOccurrenceId;
  // Exact card first. Linked-includes is only for merged different-lesson blocks —
  // otherwise a sibling hour of the same lesson can steal the header/selection.
  const activeLesson = requestedOccurrenceId
    ? dayOccurrences.find((o) => o.id === requestedOccurrenceId) ||
      dayOccurrences.find((o) =>
        Boolean(o.linkedOccurrenceIds?.includes(requestedOccurrenceId))
      )
    : undefined;
  const activeOccurrenceId =
    requestedOccurrenceId && activeLesson ? requestedOccurrenceId : undefined;
  // Several hours of the same lesson on this date share one sheet.
  // A card that already merges different lessons stays a single meeting.
  const dayHourColumns = useMemo(() => {
    if (!activeLesson) return [] as DayLessonRow[];
    if ((activeLesson.linkedLessonIds?.length ?? 0) > 1) return [activeLesson];
    const siblings = dayOccurrences
      .filter(
        (o) =>
          o.lessonId === activeLesson.lessonId &&
          o.date === activeLesson.date &&
          o.status !== "cancelled"
      )
      .sort(
        (a, b) =>
          (a.lessonNumber || 0) - (b.lessonNumber || 0) || a.id.localeCompare(b.id)
      );
    return siblings.length > 0 ? siblings : [activeLesson];
  }, [activeLesson, dayOccurrences]);
  const multiHour =
    dayHourColumns.length > 1 && (activeLesson?.linkedLessonIds?.length ?? 0) <= 1;
  const hourColumnKey = dayHourColumns.map((o) => o.id).join("|");
  const studentLessonIdSet = useMemo(() => new Set(studentLessonIds), [studentLessonIds]);
  // Year sheet: student + specific lesson, or student + subject (meetings passed from the server).
  const studentLessonSheet = Boolean(
    studentId && (lessonId || (subject && selectedLessonOccurrences.length > 0))
  );

  // Roster leftovers are filtered on the server (lessonRosterKeepsLink).
  // Do not sync+refresh here — that reloaded the page mid-marking and felt like saves were lost.

  useEffect(() => {
    setNote(noteBody);
  }, [noteBody, noteOccurrenceId, activeOccurrenceId]);

  useEffect(() => {
    setLessonNote(lessonNoteBody);
  }, [lessonNoteBody, lessonId, activeLesson?.lessonId]);

  useEffect(() => {
    if (studentLessonSheet && studentId) {
      const nextDraft: Record<DraftKey, AttendanceStatus | null> = {};
      const nextReasons: Record<DraftKey, string | null> = {};
      const byOcc = new Map<string, { status: AttendanceStatus; reason: string | null }>();
      for (const a of attendance) {
        if (a.student_id !== studentId) continue;
        byOcc.set(a.lesson_occurrence_id, {
          status: a.status as AttendanceStatus,
          reason: (a.reason as string | null) ?? null,
        });
      }
      for (const o of selectedLessonOccurrences) {
        const k = keyOf(studentId, o.id);
        const row = byOcc.get(o.id);
        nextDraft[k] = row?.status ?? null;
        nextReasons[k] = row?.reason ?? null;
      }
      const sheetKey = `sheet:${studentId}:${lessonId ?? ""}:${subject ?? ""}:${selectedLessonOccurrences.length}`;
      const occurrenceChanged = hydratedOccurrenceId.current !== sheetKey;
      hydratedOccurrenceId.current = sheetKey;
      if (occurrenceChanged) {
        setDraft(nextDraft);
        setReasons(nextReasons);
        setCellPhase({});
        setMessage(null);
        return;
      }
      setDraft((prev) => {
        const merged = { ...nextDraft };
        for (const [k, local] of Object.entries(prev)) {
          const phase = cellPhaseRef.current[k];
          if (local != null || phase === "saving" || phase === "saved" || phase === "error") {
            merged[k] = local;
          }
        }
        return merged;
      });
      setReasons((prev) => {
        const merged = { ...nextReasons };
        for (const [k, local] of Object.entries(prev)) {
          const phase = cellPhaseRef.current[k];
          if (local != null || phase === "saving" || phase === "saved") {
            merged[k] = local;
          }
        }
        return merged;
      });
      return;
    }
    if (!activeOccurrenceId) {
      setDraft({});
      setReasons({});
      setCellPhase({});
      hydratedOccurrenceId.current = undefined;
      return;
    }
    const columnIds = multiHour
      ? hourColumnKey.split("|").filter(Boolean)
      : [activeOccurrenceId];
    const columnIdSet = new Set(columnIds);
    const byKey = new Map<string, { status: AttendanceStatus; reason: string | null }>();
    for (const a of attendance) {
      if (!columnIdSet.has(a.lesson_occurrence_id)) continue;
      byKey.set(keyOf(a.student_id, a.lesson_occurrence_id), {
        status: a.status as AttendanceStatus,
        reason: (a.reason as string | null) ?? null,
      });
    }
    const nextDraft: Record<DraftKey, AttendanceStatus | null> = {};
    const nextReasons: Record<DraftKey, string | null> = {};
    for (const student of lessonStudents) {
      for (const id of columnIds) {
        const k = keyOf(student.id, id);
        const row = byKey.get(k);
        nextDraft[k] = row?.status ?? null;
        nextReasons[k] = row?.reason ?? null;
      }
    }

    const hydrateKey = multiHour ? `multi:${hourColumnKey}` : activeOccurrenceId;
    const occurrenceChanged = hydratedOccurrenceId.current !== hydrateKey;
    hydratedOccurrenceId.current = hydrateKey;

    if (occurrenceChanged) {
      setDraft(nextDraft);
      setReasons(nextReasons);
      setCellPhase({});
      setMessage(null);
      const firstUnmarked = lessonStudents.findIndex(
        (s) => !byKey.has(keyOf(s.id, columnIds[0] ?? activeOccurrenceId))
      );
      setFocusedIdx(firstUnmarked >= 0 ? firstUnmarked : 0);
      return;
    }

    setDraft((prev) => {
      const merged = { ...nextDraft };
      for (const [k, local] of Object.entries(prev)) {
        const phase = cellPhaseRef.current[k];
        if (local != null || phase === "saving" || phase === "saved" || phase === "error") {
          merged[k] = local;
        }
      }
      return merged;
    });
    setReasons((prev) => {
      const merged = { ...nextReasons };
      for (const [k, local] of Object.entries(prev)) {
        const phase = cellPhaseRef.current[k];
        if (local != null || phase === "saving" || phase === "saved") {
          merged[k] = local;
        }
      }
      return merged;
    });
  }, [
    lessonStudents,
    attendance,
    activeOccurrenceId,
    multiHour,
    hourColumnKey,
    studentLessonSheet,
    studentId,
    lessonId,
    subject,
    selectedLessonOccurrences,
  ]);

  const scrollRowIntoView = useRef(false);
  useEffect(() => {
    const el = rowRefs.current[focusedIdx];
    if (!el) return;
    if (scrollRowIntoView.current) {
      scrollRowIntoView.current = false;
      el.scrollIntoView({ block: "nearest" });
    }
    el.focus({ preventScroll: true });
  }, [focusedIdx, activeOccurrenceId]);

  const countsByDate = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const o of monthOccurrences) {
      counts[o.date] = (counts[o.date] ?? 0) + 1;
    }
    return counts;
  }, [monthOccurrences]);

  const completeDateSet = useMemo(() => new Set(completeDates), [completeDates]);
  const weekWarning = useMemo(() => {
    const weekStart = startOfWeekSunday(selectedDate);
    const weekDays = expandIsoRange(weekStart, addDays(weekStart, 6));
    const thisWeekPartial = weekDays.filter((d) => partialDates.includes(d));
    return { thisWeekPartial };
  }, [selectedDate, partialDates]);

  const scopedLessons = useMemo(() => {
    const teacherIds = teacherId
      ? teacherIdsSharingName(
          teachers.map((teacher) => ({ id: teacher.id, full_name: teacher.name })),
          teacherId
        )
      : null;
    return lessons.filter((l) => {
      if (studentId && !studentLessonIdSet.has(l.id)) {
        const sameTeacher = Boolean(teacherIds && l.teacherId && teacherIds.has(l.teacherId));
        const sameLesson = Boolean(lessonId && l.id === lessonId);
        if (!sameTeacher && !sameLesson) return false;
      }
      if (teacherIds && (!l.teacherId || !teacherIds.has(l.teacherId))) return false;
      if (subject && l.subjectKey && l.subjectKey !== subject && !l.subject.startsWith(`${subject} ·`)) {
        return false;
      }
      const classIds = l.classIds?.length ? l.classIds : l.classId ? [l.classId] : [];
      const trackIds = l.trackIds?.length ? l.trackIds : l.trackId ? [l.trackId] : [];
      const specializationIds = l.specializationIds?.length
        ? l.specializationIds
        : l.specializationId
          ? [l.specializationId]
          : [];
      if (classId && !classIds.includes(classId)) return false;
      if (trackId && !trackIds.includes(trackId)) return false;
      if (specializationId && !specializationIds.includes(specializationId)) return false;
      return true;
    });
  }, [lessons, studentId, studentLessonIdSet, teacherId, teachers, subject, classId, trackId, specializationId]);

  const teacherLessonOptions = useMemo(() => {
    const lessonOpts = scopedLessons
      .filter((l) => (studentId ? true : Boolean(l.teacherId)))
      .slice()
      .sort((a, b) => {
        const byTeacher = compareByFamilyName(
          { name: a.teacherName ?? "" },
          { name: b.teacherName ?? "" }
        );
        if (byTeacher) return byTeacher;
        return a.subject.localeCompare(b.subject, "he");
      })
      .map((l) => {
        const teacher = (l.teacherName || "").trim() || "ללא מורה";
        const group = l.groupLabel || "ללא קבוצה";
        const day =
          l.day_of_week != null ? `יום ${DAY_OF_WEEK_LABELS[l.day_of_week] ?? ""}`.trim() : "";
        const hours = l.lesson_number
          ? formatLessonHours(l.lesson_number, l.period_count ?? 1)
          : "";
        const when = [day, hours].filter(Boolean).join(" · ");
        return {
          value: l.id,
          label: l.subject,
          description: [`מורה: ${teacher}`, `קבוצה: ${group}`, when].filter(Boolean).join(" · "),
          selectedLabel: `${l.subject} — ${group} · מורה ${teacher}`,
          keywords: [teacher, l.subject, group, day, hours].filter(Boolean).join(" "),
        };
      });
    const byTeacher = new Map<string, { name: string; count: number }>();
    for (const l of scopedLessons) {
      if (!l.teacherId) continue;
      const cur = byTeacher.get(l.teacherId);
      if (cur) cur.count += 1;
      else byTeacher.set(l.teacherId, { name: (l.teacherName || "").trim() || "ללא מורה", count: 1 });
    }
    const teacherOpts = [...byTeacher.entries()]
      .sort((a, b) => compareByFamilyName({ name: a[1].name }, { name: b[1].name }))
      .map(([id, t]) => ({
        value: `teacher:${id}`,
        label: t.name,
        description: `כל השיעורים של המורה · ${t.count} שיעורים — בחרי תאריך בלוח`,
        selectedLabel: `מורה: ${t.name} (כל השיעורים)`,
        keywords: t.name,
      }));
    return [...teacherOpts, ...lessonOpts];
  }, [scopedLessons]);

  function buildParams(patch: Record<string, string | undefined>) {
    const params = new URLSearchParams();
    params.set("date", "date" in patch ? patch.date ?? selectedDate : selectedDate);
    params.set("from", "from" in patch ? patch.from ?? monthFrom : monthFrom);
    params.set("to", "to" in patch ? patch.to ?? monthTo : monthTo);
    params.set("mode", "mode" in patch ? patch.mode ?? mode : mode);
    const current: Record<string, string | undefined> = {
      classId,
      trackId,
      specializationId,
      teacherId,
      subject,
      studentId,
      lessonId,
    };
    const filters: Record<string, string | undefined> = { ...current };
    for (const key of Object.keys(current)) {
      if (key in patch) filters[key] = patch[key] || undefined;
    }
    if ("occurrenceId" in patch) {
      filters.occurrenceId = patch.occurrenceId || undefined;
    }
    if (patch.editLesson) params.set("editLesson", patch.editLesson);
    for (const [k, v] of Object.entries(filters)) {
      if (v) params.set(k, v);
    }
    return params;
  }

  function navigate(params: URLSearchParams) {
    push(`/attendance?${params.toString()}`, { scroll: false });
  }

  function moveFocus(idx: number) {
    scrollRowIntoView.current = true;
    setFocusedIdx(idx);
  }

  function toggleFilter(key: ExtraFilter) {
    setOpenFilters((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  }

  function selectDate(iso: string) {
    setPinnedOccurrenceId(undefined);
    // Student/teacher filter + calendar: show every meeting that person has that day.
    const personDayView = Boolean(studentId || teacherId);
    // Always align the fetched month to the clicked day (past months were empty before).
    const seed = hebrewMonthFromIso(iso);
    const month = buildHebrewMonth(seed.year, seed.month);
    navigate(
      buildParams({
        date: iso,
        from: month.rangeStart,
        to: month.rangeEnd,
        occurrenceId: undefined,
        lessonId: personDayView ? undefined : lessonId,
      })
    );
  }

  function selectLesson(occurrenceId: string) {
    // Pin the exact card id so a slow refresh cannot open a later hour of the same lesson.
    setPinnedOccurrenceId(occurrenceId);
    // Person day view: open that meeting only — do not lock into a single-lesson year sheet.
    const personDayView = Boolean(studentId || teacherId);
    navigate(
      buildParams({
        occurrenceId,
        lessonId: personDayView ? undefined : lessonId,
      })
    );
  }

  function selectOccurrence(occurrenceId: string, date: string) {
    setPinnedOccurrenceId(occurrenceId);
    const seed = hebrewMonthFromIso(date);
    const month = buildHebrewMonth(seed.year, seed.month);
    navigate(
      buildParams({
        date,
        from: month.rangeStart,
        to: month.rangeEnd,
        occurrenceId,
        lessonId: lessonId ?? undefined,
      })
    );
  }

  function updateFilter(key: string, value: string | undefined) {
    navigate(buildParams({ [key]: value, occurrenceId: undefined }));
  }


  function bumpMarkedCount(occurrenceId: string, delta: number) {
    setDayOccurrences((prev) =>
      prev.map((o) => {
        if (o.id !== occurrenceId) return o;
        const markedCount = Math.max(0, Math.min(o.studentCount, o.markedCount + delta));
        const filled =
          o.status !== "cancelled" && o.studentCount > 0 && markedCount >= o.studentCount;
        return {
          ...o,
          markedCount,
          status: filled ? "completed" : o.status,
        };
      })
    );
  }

  function showUndo(item: UndoItem) {
    if (undoTimer.current) window.clearTimeout(undoTimer.current);
    setUndo(item);
    undoTimer.current = window.setTimeout(() => setUndo(null), 3500);
  }

  const reportSaveFailure = useCallback((items: Array<{
    k: DraftKey;
    gen: number;
    sid: string;
    ids: string[];
    previous: AttendanceStatus | null;
    previousReason: string | null;
  }>, text: string) => {
    const msg = text.startsWith("לא נשמר") ? text : `לא נשמר במסד. ${text}`;
    setSaveFailure(msg);
    setMessage(msg);
    try {
      window.alert(msg);
    } catch {
      // alert may be blocked; sticky banner still shows
    }
    for (const item of items) {
      if (saveGen.current[item.k] !== item.gen) continue;
      setCellPhase((prev) => ({ ...prev, [item.k]: "error" }));
      setDraft((prev) => ({ ...prev, [item.k]: item.previous }));
      setReasons((prev) => ({ ...prev, [item.k]: item.previousReason }));
      // Undo optimistic count bump when first mark failed.
      if (item.previous === null) {
        for (const occurrenceId of item.ids) bumpMarkedCount(occurrenceId, -1);
      }
    }
  }, []);

  const flushWrites = useCallback(async () => {
    if (flushingWrites.current) return;
    flushingWrites.current = true;
    try {
      while (writeQueue.current.length > 0) {
        const batch = writeQueue.current;
        writeQueue.current = [];
        const latest = new Map<DraftKey, (typeof batch)[number]>();
        for (const item of batch) latest.set(item.k, item);
        const items = [...latest.values()];
        const updates = items.flatMap((item) =>
          item.ids
            .filter(Boolean)
            .map((occurrenceId) => ({
              studentId: item.sid,
              occurrenceId,
              status: item.status,
              reason:
                item.status === "absent" || item.status === "late" ? item.reason : null,
            }))
        );

        if (updates.length === 0) {
          reportSaveFailure(items, "לא נמצא מפגש לשמירה. רענני את הדף ונסי שוב.");
          continue;
        }

        let result: { error?: string; success?: boolean; written?: number };
        try {
          result = await bulkAttendanceAction({
            updates,
            refresh: false,
            skipPreviousWeek: true,
            markComplete: items.some((item) => item.markComplete),
          });
        } catch {
          reportSaveFailure(items, "השמירה נכשלה (שגיאת רשת או שרת). נסי שוב.");
          break;
        }

        const failed = Boolean(result && "error" in result && result.error);
        const written = typeof result?.written === "number" ? result.written : null;
        const shortWrite =
          written != null && written > 0 && written < updates.length;
        const ok =
          Boolean(result && result.success === true && !failed) && !shortWrite;
        if (!ok) {
          reportSaveFailure(
            items,
            (result && "error" in result && result.error) ||
              (shortWrite
                ? `לא נשמר במסד במלואו (${written} מתוך ${updates.length}). נסי שוב.`
                : "השמירה לא אושרה על ידי השרת.")
          );
          continue;
        }

        for (const item of items) {
          if (saveGen.current[item.k] !== item.gen) continue;
          setCellPhase((prev) => ({ ...prev, [item.k]: "saved" }));
        }
        setSaveFailure(null);
      }
    } finally {
      flushingWrites.current = false;
      if (writeQueue.current.length > 0) void flushWrites();
      else setSavePending(false);
    }
  }, [reportSaveFailure]);

  const pickStatus = useCallback(
    (
      sid: string,
      occurrenceId: string,
      status: AttendanceStatus,
      reason?: string | null,
      opts?: { quiet?: boolean; markComplete?: boolean; onlyIds?: string[] }
    ) => {
      const k = keyOf(sid, occurrenceId);
      const previous = draftRef.current[k] ?? null;
      const previousReason = reasonsRef.current[k] ?? null;
      const studentName = lessonStudents.find((s) => s.id === sid)?.full_name ?? "";

      if (previous === status && cellPhaseRef.current[k] === "saved") return;

      saveGen.current[k] = (saveGen.current[k] ?? 0) + 1;
      const gen = saveGen.current[k];

      setDraft((prev) => ({ ...prev, [k]: status }));
      if (status === "present") {
        setReasons((prev) => ({ ...prev, [k]: null }));
      }
      setMessage(null);
      setSaveFailure(null);

      const block =
        dayOccurrencesRef.current.find((o) => o.id === occurrenceId) ||
        dayOccurrencesRef.current.find((o) => o.linkedOccurrenceIds?.includes(occurrenceId));
      const ids = opts?.onlyIds ?? attendanceTargetIds(block, occurrenceId);
      if (ids.length === 0) {
        reportSaveFailure(
          [{ k, gen, sid, ids: [], previous, previousReason }],
          "לא נמצא מפגש לשמירה. רענני את הדף."
        );
        return;
      }

      setCellPhase((prev) => ({ ...prev, [k]: "saving" }));
      if (previous === null) bumpMarkedCount(occurrenceId, 1);
      writeQueue.current = writeQueue.current.filter((item) => item.k !== k);
      writeQueue.current.push({
        k,
        gen,
        sid,
        ids,
        status,
        reason: status === "absent" || status === "late" ? reason ?? null : null,
        previous,
        previousReason,
        markComplete: opts?.markComplete,
      });
      setSavePending(true);
      if (writeTimer.current) window.clearTimeout(writeTimer.current);
      writeTimer.current = window.setTimeout(() => {
        writeTimer.current = null;
        void flushWrites();
      }, 40);

      if (opts?.quiet) return;

      showUndo({
        studentId: sid,
        occurrenceId,
        previous,
        previousReason,
        label: studentName,
      });

      const idx = lessonStudents.findIndex((s) => s.id === sid);
      if (idx >= 0 && idx < lessonStudents.length - 1) {
        moveFocus(idx + 1);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lessonStudents, flushWrites, reportSaveFailure]
  );

  useEffect(() => {
    return () => {
      if (writeTimer.current) window.clearTimeout(writeTimer.current);
      if (writeQueue.current.length > 0) void flushWrites();
    };
  }, [flushWrites]);

  // Warn before leaving while a mark is still waiting on the database.
  useEffect(() => {
    function onBeforeUnload(e: BeforeUnloadEvent) {
      if (!savePending && writeQueue.current.length === 0 && !flushingWrites.current) {
        return;
      }
      e.preventDefault();
      e.returnValue = "יש סימונים שעדיין נשמרים במסד. אל תסגרי לפני שהשמירה מסתיימת.";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [savePending]);

  async function undoLast() {
    if (!undo) return;
    const item = undo;
    setUndo(null);
    if (undoTimer.current) window.clearTimeout(undoTimer.current);

    if (item.previous === null) {
      // cannot delete via upsert easily — restore by not marking; re-set previous if any
      // For null previous we leave as-is unless user wants clear; skip delete for safety
      setMessage("לא ניתן לבטל סימון ראשון — שנו לסטטוס אחר");
      return;
    }

    await pickStatus(item.studentId, item.occurrenceId, item.previous, item.previousReason);
    setMessage(`בוטל עבור ${item.label}`);
  }

  /** Mark one student on every shown meeting she is assigned to on the selected day. */
  function markStudentWholeDay(status: AttendanceStatus) {
    if (!canWrite || !studentId || dayOccurrences.length === 0) return;
    const assigned = new Set(studentAssignedOccurrenceIds);
    const openCards = dayOccurrences
      .filter((o) => o.status !== "cancelled")
      .map((o) => ({ card: o, ids: [...new Set(linkedOccurrenceIds(o))] }));
    const shownCount = new Set(openCards.flatMap(({ ids }) => ids)).size;
    if (shownCount === 0) return;
    const targets = openCards
      .map(({ card, ids }) => ({
        card,
        all: ids,
        ids: ids.filter((id) => assigned.has(id)),
      }))
      .filter(({ ids }) => ids.length > 0);
    const occIds = [...new Set(targets.flatMap(({ ids }) => ids))];
    const studentName =
      allStudents.find((s) => s.id === studentId)?.full_name ?? "התלמידה";
    const statusLabel =
      status === "present" ? "נוכחת" : status === "absent" ? "נעדרה" : "איחור";
    const dayLabel = formatHebrewDate(selectedDate);
    if (occIds.length === 0) {
      const none = `${studentName} לא משויכת לאף אחד מהשיעורים המוצגים ב־${dayLabel}. לא סומן דבר.`;
      setMessage(none);
      window.alert(none);
      return;
    }
    const skipped = shownCount - occIds.length;
    const skippedNote =
      skipped > 0 ? `\n\n${skipped} שיעורים שהיא לא משויכת אליהם לא יסומנו.` : "";
    if (
      !confirm(
        `לסמן ${statusLabel} ל${studentName} בכל ${occIds.length} השיעורים שהיא משויכת אליהם ב־${dayLabel}?${skippedNote}\n\nלחצי «ביטול» אם צריך לסמן רק חלק מהיום (שיעור־שיעור).`
      )
    ) {
      return;
    }

    for (const { card, all, ids } of targets) {
      if (ids.length === all.length) {
        for (const occId of ids) {
          pickStatus(studentId, occId, status, null, { quiet: true, markComplete: true });
        }
      } else {
        // Merged card: save only the meetings she is assigned to.
        pickStatus(studentId, card.id, status, null, {
          quiet: true,
          markComplete: true,
          onlyIds: ids,
        });
      }
    }
    setMessage(`${statusLabel} ב־${occIds.length} שיעורים — השמירה ממשיכה`);
  }

  function markTargets(): string[] {
    if (!activeOccurrenceId) return [];
    if (multiHour) return dayHourColumns.map((o) => o.id);
    return attendanceTargetIds(activeLesson, activeOccurrenceId);
  }

  function markAll(status: AttendanceStatus) {
    const ids = markTargets();
    if (!canWrite || ids.length === 0) return;
    setMessage(null);
    for (const s of visibleLessonStudents) {
      for (const id of ids) {
        pickStatus(s.id, id, status, null, { quiet: true, markComplete: true });
      }
    }
  }

  function markRestAbsent() {
    const ids = markTargets();
    if (!canWrite || ids.length === 0) return;
    let queued = 0;
    for (const s of visibleLessonStudents) {
      for (const id of ids) {
        if (draftRef.current[keyOf(s.id, id)] != null) continue;
        pickStatus(s.id, id, "absent", null, { quiet: true, markComplete: true });
        queued += 1;
      }
    }
    setMessage(queued === 0 ? "כל התלמידות כבר סומנו" : `סומנו ${queued} חיסורים — השמירה ממשיכה`);
  }

  function applyCopiedRecords(
    occurrenceId: string,
    records: Array<{ student_id: string; status: AttendanceStatus; reason?: string | null }>
  ) {
    setDraft((prev) => {
      const next = { ...prev };
      for (const row of records) {
        next[keyOf(row.student_id, occurrenceId)] = row.status;
      }
      return next;
    });
    setReasons((prev) => {
      const next = { ...prev };
      for (const row of records) {
        next[keyOf(row.student_id, occurrenceId)] =
          row.status === "absent" || row.status === "late"
            ? ((row.reason as string | null) ?? null)
            : null;
      }
      return next;
    });
    setCellPhase((prev) => {
      const next = { ...prev };
      for (const row of records) {
        next[keyOf(row.student_id, occurrenceId)] = "saved";
      }
      return next;
    });
  }

  async function copyOccurrenceFromPrevious(occurrenceId: string) {
    setCopying(true);
    setMessage(null);
    const result = await copyPreviousAttendanceAction(occurrenceId, [occurrenceId]);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
    } else if (result && "copied" in result) {
      const copiedRecords =
        "records" in result && Array.isArray(result.records) ? result.records : [];
      if (copiedRecords.length > 0) applyCopiedRecords(occurrenceId, copiedRecords);
      const parts: string[] = [];
      if ("present" in result && result.present) parts.push(`${result.present} נוכחות`);
      if ("late" in result && result.late) parts.push(`${result.late} איחורים`);
      if ("absent" in result && result.absent) parts.push(`${result.absent} חיסורים`);
      const detail = parts.length ? ` (${parts.join(", ")})` : "";
      setMessage(`הועתקו ${result.copied} רישומים מהשיעור הקודם${detail}`);
    }
    setCopying(false);
  }

  async function copyPrevious() {
    if (!activeOccurrenceId) return;
    await copyOccurrenceFromPrevious(activeOccurrenceId);
  }

  async function cancelThisMeeting(occurrenceId: string, date: string, hourLabel?: string) {
    if (!canWrite || cancellingId) return;
    const label = hourLabel ? ` (${hourLabel})` : "";
    const ok = window.confirm(
      `לבטל רק את המפגש הזה${label} ב־${formatHebrewDate(date)}?\n\nשאר השיעורים ביום נשארים. התבנית נשארת לשאר הימים. סימוני הנוכחות נשארים, והמפגש לא ייספר. התלמידות לא נמחקות.`
    );
    if (!ok) return;
    setCancellingId(occurrenceId);
    setMessage(null);
    const result = await cancelOccurrenceAction(occurrenceId);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
      setCancellingId(null);
      return;
    }
    setDayOccurrences((prev) =>
      prev.map((o) => (o.id === occurrenceId ? { ...o, status: "cancelled" } : o))
    );
    setMessage("המפגש בוטל. הוא לא נספר בנוכחות. שאר היום נשאר.");
    setCancellingId(null);
    if (activeOccurrenceId === occurrenceId) {
      navigate(buildParams({ occurrenceId: undefined }));
    }
    router.refresh();
  }

  async function cancelShownDay(date: string) {
    if (!canWrite || cancellingId) return;
    const onDay =
      date === selectedDate
        ? dayOccurrences.filter((o) => o.status !== "cancelled")
        : [];
    const lessonIds = [
      ...new Set(
        (onDay.length > 0 ? onDay : dayOccurrences.filter((o) => o.date === date && o.status !== "cancelled"))
          .flatMap((o) => (o.linkedLessonIds?.length ? o.linkedLessonIds : [o.lessonId]))
          .filter(Boolean)
      ),
    ];
    const fallbackLessonId = lessonId || activeLesson?.lessonId;
    const ids = lessonIds.length > 0 ? lessonIds : fallbackLessonId ? [fallbackLessonId] : [];
    if (ids.length === 0) return;
    const meetingCount = onDay.reduce((n, o) => n + (o.linkedOccurrenceIds?.length || 1), 0);
    const ok = window.confirm(
      meetingCount > 0
        ? `לבטל את כל ${meetingCount} המפגשים של ${formatHebrewDate(date)}?\n\nהתבניות נשארות לשאר הימים. סימוני הנוכחות נשארים, והמפגשים האלה לא ייספרו. התלמידות לא נמחקות.`
        : `לבטל את כל המפגשים של השיעור ב־${formatHebrewDate(date)}?\n\nהתבנית נשארת לשאר הימים. סימוני הנוכחות נשארים, והמפגשים האלה לא ייספרו. התלמידות לא נמחקות.`
    );
    if (!ok) return;
    setCancellingId(date);
    setMessage(null);
    const result = await cancelLessonMeetingsOnDateAction(ids, date);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
      setCancellingId(null);
      return;
    }
    const cancelledCount = result && "cancelled" in result ? result.cancelled : meetingCount;
    setDayOccurrences((prev) =>
      prev.map((o) => (o.date === date ? { ...o, status: "cancelled" } : o))
    );
    setMessage(
      cancelledCount === 0
        ? "השיעורים ביום הזה כבר בוטלו."
        : `בוטלו ${cancelledCount} מפגשים ביום זה. הם לא נספרים בנוכחות.`
    );
    setCancellingId(null);
    navigate(buildParams({ occurrenceId: undefined }));
    router.refresh();
  }

  async function restoreCancelledOccurrence(occurrenceId: string, date: string) {
    if (!canWrite || cancellingId) return;
    setCancellingId(occurrenceId);
    setMessage(null);
    const result = await restoreCancelledOccurrenceAction(occurrenceId);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
    } else {
      setMessage("המופע חזר ללוח. אפשר למלא נוכחות.");
      selectOccurrence(occurrenceId, date);
      router.refresh();
    }
    setCancellingId(null);
  }

  async function restoreShownDay(date: string) {
    if (!canWrite || cancellingId) return;
    const onDay = dayOccurrences.filter(
      (o) => o.date === date && o.status === "cancelled"
    );
    const fromDay = onDay.flatMap((o) =>
      o.linkedLessonIds?.length ? o.linkedLessonIds : [o.lessonId]
    );
    // Same scope as «בטל את כל היום»: every lesson currently shown for this filter.
    const fromOpenDay = dayOccurrences
      .filter((o) => o.date === date)
      .flatMap((o) => (o.linkedLessonIds?.length ? o.linkedLessonIds : [o.lessonId]));
    const fromTeacher =
      teacherScope && teacherScope.size > 0
        ? lessons
            .filter((l) => l.teacherId && teacherScope.has(l.teacherId))
            .map((l) => l.id)
        : [];
    const fallbackLessonId = lessonId || activeLesson?.lessonId;
    const ids = [
      ...new Set(
        [...fromDay, ...fromOpenDay, ...fromTeacher, fallbackLessonId]
          .filter((id): id is string => Boolean(id))
      ),
    ];
    if (ids.length === 0) return;
    const meetingCount = onDay.reduce((n, o) => n + (o.linkedOccurrenceIds?.length || 1), 0);
    const ok = window.confirm(
      meetingCount > 0
        ? `להחזיר את כל ${meetingCount} המפגשים המבוטלים של ${formatHebrewDate(date)}?\n\nהסימונים הקיימים נשארים. אפשר שוב למלא נוכחות.`
        : `להחזיר את כל המפגשים המבוטלים של השיעורים המוצגים ב־${formatHebrewDate(date)}?\n\nהסימונים הקיימים נשארים.`
    );
    if (!ok) return;
    setCancellingId(`restore:${date}`);
    setMessage(null);
    const result = await restoreLessonMeetingsOnDateAction(ids, date);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
      setCancellingId(null);
      return;
    }
    const restoredCount = result && "restored" in result ? result.restored : meetingCount;
    setDayOccurrences((prev) =>
      prev.map((o) =>
        o.date === date && o.status === "cancelled" ? { ...o, status: "scheduled" } : o
      )
    );
    setMessage(
      restoredCount === 0
        ? "אין מפגשים מבוטלים להחזיר ביום הזה."
        : `הוחזרו ${restoredCount} מפגשים ביום זה. אפשר למלא נוכחות.`
    );
    setCancellingId(null);
    router.refresh();
  }

  async function reopenForEdits() {
    if (!activeLesson || reopening) return;
    const ids = attendanceTargetIds(activeLesson, activeOccurrenceId);
    setReopening(true);
    setMessage(null);
    const result = await restoreOccurrencesAction(ids);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
    } else {
      setDayOccurrences((prev) =>
        prev.map((o) =>
          ids.includes(o.id) || o.id === activeLesson.id ? { ...o, status: "scheduled" } : o
        )
      );
      setMessage("השיעור חזר לעריכה. הסימונים הקיימים נשמרו — אפשר להמשיך למלא.");
      router.refresh();
    }
    setReopening(false);
  }

  async function resetAttendance() {
    if (!canWrite || !activeLesson || resetting) return;
    const ids = attendanceTargetIds(activeLesson, activeOccurrenceId);
    if (ids.length === 0) return;
    const confirmed = window.confirm(
      "לאפס את הנוכחות של המפגש הזה בלבד? שאר המפגשים של השיעור לא משתנים. הסימונים של המפגש יימחקו, והמפגש יישאר בלוח."
    );
    if (!confirmed) return;
    setResetting(true);
    setMessage(null);
    const result = await resetOccurrenceAttendanceAction(ids);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
    } else {
      setDraft({});
      setReasons({});
      setCellPhase({});
      setUndo(null);
      setDayOccurrences((prev) =>
        prev.map((o) =>
          ids.includes(o.id) || o.id === activeLesson.id
            ? { ...o, status: "scheduled", markedCount: 0 }
            : o
        )
      );
      setMessage("הנוכחות של המפגש אופסה. המפגש נשאר בלוח ואפשר למלא אותו מחדש.");
      router.refresh();
    }
    setResetting(false);
  }

  async function resetWholeLesson() {
    if (!canWrite || !activeLesson || resetting) return;
    const confirmed = window.confirm(
      "יימחקו כל סימוני הנוכחות של השיעור, בכל המפגשים. המפגשים והתלמידות נשארים, והשיעור ייראה כאילו עוד לא מילאו נוכחות. להמשיך?"
    );
    if (!confirmed) return;
    setResetting(true);
    setMessage(null);
    try {
      const result = await resetLessonAttendanceAction(activeLesson.lessonId);
      if (result && "error" in result && result.error) {
        setMessage(result.error);
      } else {
        setDraft({});
        setReasons({});
        setCellPhase({});
        setUndo(null);
        setMessage("כל הנוכחות של השיעור אופסה. המפגשים נשארו ואפשר למלא מחדש.");
        router.refresh();
      }
    } catch {
      setMessage("לא ניתן לאפס את הנוכחות");
    }
    setResetting(false);
  }

  async function syncStudents() {
    if (!activeLesson) return;
    setSyncing(true);
    setMessage(null);
    const result = await syncLessonStudentsAction(activeLesson.lessonId, yearId);
    if (result && "error" in result && result.error) {
      setMessage(result.error);
    } else if (result && "success" in result) {
      const n = typeof result.assigned === "number" ? result.assigned : 0;
      const backfilled = typeof result.backfilled === "number" ? result.backfilled : 0;
      const closed = typeof result.closed === "number" ? result.closed : 0;
      if (n > 0 || backfilled > 0 || closed > 0) {
        setMessage(
          [
            n > 0 ? `שויכו ${n} תלמידות לשיעור` : null,
            backfilled > 0 ? `עודכן תוקף ל־${backfilled} שיוכים קיימים` : null,
            closed > 0 ? `הוסרו ${closed} שיוכים שלא מתאימים לקהל היעד` : null,
          ]
            .filter(Boolean)
            .join(" · ")
        );
      } else {
        setMessage("לא נמצאו תלמידות לפי כיתה/מסלול. אפשר לשייך תלמידה ידנית למטה.");
      }
      router.refresh();
    }
    setSyncing(false);
  }

  function reportNoteFailure(text: string) {
    setMessage(text);
    try {
      window.alert(text);
    } catch {
      // sticky banner still shows
    }
  }

  async function saveNote() {
    const targetOccurrenceId = activeOccurrenceId || noteOccurrenceId;
    if (!targetOccurrenceId) {
      reportNoteFailure("לא נמצא מפגש להערה. בחרי מפגש מהרשימה ונסי שוב.");
      return false;
    }
    setNoteSaving(true);
    const fd = new FormData();
    fd.set("academic_year_id", yearId);
    fd.set("body", note);
    fd.set("lesson_occurrence_id", targetOccurrenceId);
    let result: { error?: string; success?: boolean };
    try {
      result = await upsertAttendanceNoteAction(fd);
    } catch {
      setNoteSaving(false);
      reportNoteFailure("שמירת הערת המופע נכשלה (שגיאת רשת). נסי שוב.");
      return false;
    }
    setNoteSaving(false);
    if (result && "error" in result && result.error) {
      reportNoteFailure(result.error);
      return false;
    }
    setMessage(note.trim() ? "ההערה נשמרה למופע הזה" : "ההערה הוסרה מהמופע הזה");
    router.refresh();
    return true;
  }

  async function saveLessonNote() {
    const targetLessonId = activeLesson?.lessonId || lessonId;
    if (!targetLessonId) {
      reportNoteFailure("לא נמצא שיעור להערה. בחרי שיעור ונסי שוב.");
      return false;
    }
    setLessonNoteSaving(true);
    const fd = new FormData();
    fd.set("academic_year_id", yearId);
    fd.set("body", lessonNote);
    fd.set("lesson_id", targetLessonId);
    let result: { error?: string; success?: boolean };
    try {
      result = await upsertAttendanceNoteAction(fd);
    } catch {
      setLessonNoteSaving(false);
      reportNoteFailure("שמירת הערת השיעור נכשלה (שגיאת רשת). נסי שוב.");
      return false;
    }
    setLessonNoteSaving(false);
    if (result && "error" in result && result.error) {
      reportNoteFailure(result.error);
      return false;
    }
    setMessage(
      lessonNote.trim()
        ? "ההערה נשמרה לכל השיעור (כל המופעים)"
        : "הערת השיעור הכללית הוסרה"
    );
    router.refresh();
    return true;
  }

  const slotNoteByHour = useMemo(() => {
    const map = new Map<number, string>();
    for (const row of slotNotes) {
      if (row.body.trim()) map.set(row.lessonNumber, row.body.trim());
    }
    return map;
  }, [slotNotes]);

  const activeSlotHour = activeLesson?.lessonNumber ?? null;
  const activeSlotBody = activeSlotHour ? (slotNoteByHour.get(activeSlotHour) ?? "") : "";

  useEffect(() => {
    setSlotNote(activeSlotBody);
  }, [activeSlotBody, selectedDate, activeSlotHour]);

  useEffect(() => {
    setYearFillMessage(null);
    setYearFillMismatch(null);
  }, [studentId, teacherId, lessonId]);

  async function saveSlotNote() {
    if (!activeSlotHour) {
      reportNoteFailure("לא נמצאה שעה להערה. בחרי מפגש עם שעה ונסי שוב.");
      return false;
    }
    setSlotNoteSaving(true);
    const fd = new FormData();
    fd.set("academic_year_id", yearId);
    fd.set("body", slotNote);
    fd.set("slot_date", selectedDate);
    fd.set("slot_lesson_number", String(activeSlotHour));
    let result: { error?: string; success?: boolean };
    try {
      result = await upsertAttendanceNoteAction(fd);
    } catch {
      setSlotNoteSaving(false);
      reportNoteFailure("שמירת הערת היום והשעה נכשלה (שגיאת רשת). נסי שוב.");
      return false;
    }
    setSlotNoteSaving(false);
    if (result && "error" in result && result.error) {
      reportNoteFailure(result.error);
      return false;
    }
    setMessage(
      slotNote.trim()
        ? "ההערה נשמרה לכל השיעורים ביום ובשעה הזאת"
        : "הערת היום והשעה הוסרה"
    );
    router.refresh();
    return true;
  }

  async function fillAttendanceFromYearStart(force: boolean) {
    if (!canWrite || !studentId || (!teacherId && !lessonId) || yearFillSaving) return;
    const studentName =
      allStudents.find((s) => s.id === studentId)?.full_name ?? "התלמידה";
    const teacherName = teachers.find((t) => t.id === teacherId)?.name ?? "המורה";
    const scope = lessonId
      ? "השיעור שנבחר"
      : `כל שיעורי ${teacherName}`;
    if (!force) {
      const ok = confirm(
        `לשייך את ${studentName} ל${scope} מתחילת השנה, ולסמן נוכחת בכל מפגש עד היום שעדיין בלי סימון?\n\nסימון שכבר נשמר נשאר. שיעור שהשיוך הוסר ממנו לא נפתח מחדש.`
      );
      if (!ok) return;
    }
    setYearFillSaving(true);
    setYearFillMessage(null);
    if (!force) setYearFillMismatch(null);
    const result = await fillStudentAttendanceFromYearStartAction({
      studentId,
      teacherId,
      lessonId,
      force,
    });
    setYearFillSaving(false);
    if (result && "error" in result && result.error) {
      if ("code" in result && result.code === "mismatch") {
        setYearFillMismatch(result.error);
        setYearFillMessage(null);
        return;
      }
      setYearFillMismatch(null);
      setYearFillMessage(result.error);
      return;
    }
    setYearFillMismatch(null);
    if (result && "success" in result && "marked" in result) {
      const already = result.alreadyMarked ?? 0;
      const skipped = result.skippedExcluded ?? 0;
      const parts = [
        `שויכו או עודכנו ${result.linked ?? 0} שיעורים`,
        `סומנה נוכחת ב־${result.marked} מפגשים`,
        already > 0 ? `${already} מפגשים כבר היו מסומנים` : null,
        skipped > 0 ? `${skipped} שיעורים שהשיוך הוסר מהם דולגו` : null,
      ].filter(Boolean);
      setYearFillMessage(parts.join(" · "));
      router.refresh();
    }
  }

  async function setReason(sid: string, occurrenceId: string, reason: string | null) {
    const k = keyOf(sid, occurrenceId);
    const status = draft[k];
    if (status !== "absent") return;
    const nextReason = reason || null;
    const previous = reasonsRef.current[k] ?? null;
    setReasons((prev) => ({ ...prev, [k]: nextReason }));
    const ids = attendanceTargetIds(
      dayOccurrences.find((o) => o.id === occurrenceId || o.linkedOccurrenceIds?.includes(occurrenceId)),
      occurrenceId
    );
    const result = await bulkAttendanceAction({
      updates: ids.map((id) => ({
        studentId: sid,
        occurrenceId: id,
        status: "absent" as const,
        reason: nextReason,
      })),
      refresh: false,
      skipPreviousWeek: true,
    });
    if (result && "error" in result && result.error) {
      setReasons((prev) => ({ ...prev, [k]: previous }));
      setMessage(result.error);
    }
  }

  function openHourChoice(student: AttendanceStudent, status: "late" | "absent") {
    if (!multiHour || !activeOccurrenceId) {
      if (activeOccurrenceId) pickStatus(student.id, activeOccurrenceId, status);
      return;
    }
    setHourChoice({
      studentId: student.id,
      studentName: student.full_name,
      status,
      selectedIds: dayHourColumns.map((o) => o.id),
    });
  }

  function saveHourChoice(ids: string[]) {
    if (!hourChoice) return;
    if (ids.length === 0) {
      setMessage("בחרי לפחות שעה אחת");
      return;
    }
    for (const id of ids) {
      pickStatus(hourChoice.studentId, id, hourChoice.status, null, { quiet: true });
    }
    setHourChoice(null);
  }

  function onRowKeyDown(e: React.KeyboardEvent, idx: number) {
    if (!activeOccurrenceId) return;
    const student = visibleLessonStudents[idx];
    if (!student) return;
    const key = e.key.toLowerCase();

    if (key === "n" || key === "נ") {
      e.preventDefault();
      if (multiHour) {
        for (const col of dayHourColumns) {
          pickStatus(student.id, col.id, "present", null, { quiet: true });
        }
      } else {
        pickStatus(student.id, activeOccurrenceId, "present");
      }
    } else if (key === "a" || key === "ע") {
      e.preventDefault();
      openHourChoice(student, "late");
    } else if (key === "x" || key === "ן") {
      e.preventDefault();
      openHourChoice(student, "absent");
    } else if (key === "arrowdown" || (key === "tab" && !e.shiftKey)) {
      e.preventDefault();
      moveFocus(Math.min(visibleLessonStudents.length - 1, idx + 1));
    } else if (key === "arrowup" || (key === "tab" && e.shiftKey)) {
      e.preventDefault();
      moveFocus(Math.max(0, idx - 1));
    } else if (key === "enter") {
      e.preventDefault();
      const first = visibleLessonStudents.findIndex((s) =>
        multiHour
          ? dayHourColumns.some((o) => draft[keyOf(s.id, o.id)] == null)
          : draft[keyOf(s.id, activeOccurrenceId)] == null
      );
      if (first >= 0) moveFocus(first);
    }
  }

  function onTouchStart(e: React.TouchEvent) {
    touchStartX.current = e.touches[0]?.clientX ?? null;
  }

  function onTouchEnd(e: React.TouchEvent) {
    if (touchStartX.current == null || mode !== "single" || allStudents.length < 2) return;
    const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
    const delta = endX - touchStartX.current;
    touchStartX.current = null;
    if (Math.abs(delta) < 60) return;

    const ids = allStudents.map((s) => s.id);
    const cur = studentId ? ids.indexOf(studentId) : -1;
    if (cur < 0) return;
    // RTL: swipe right (positive delta) = previous, left = next
    const nextIdx = delta > 0 ? cur - 1 : cur + 1;
    if (nextIdx < 0 || nextIdx >= ids.length) return;
    updateFilter("studentId", ids[nextIdx]);
  }

  const visibleLessonStudents = useMemo(() => {
    if (hiddenStudentIds.length === 0) return lessonStudents;
    const hidden = new Set(hiddenStudentIds);
    return lessonStudents.filter((s) => !hidden.has(s.id));
  }, [lessonStudents, hiddenStudentIds]);

  useEffect(() => {
    if (hiddenStudentIds.length === 0) return;
    const stillListed = new Set(lessonStudents.map((s) => s.id));
    setHiddenStudentIds((prev) => prev.filter((id) => stillListed.has(id)));
  }, [lessonStudents, hiddenStudentIds.length]);

  const canMark = canWrite && Boolean(activeOccurrenceId) && visibleLessonStudents.length > 0;
  const markedInLesson = multiHour
    ? visibleLessonStudents.filter((s) =>
        dayHourColumns.every((o) => draft[keyOf(s.id, o.id)] != null)
      ).length
    : activeOccurrenceId
      ? Object.keys(draft).filter(
          (k) => k.endsWith(`::${activeOccurrenceId}`) && draft[k] !== null
        ).length
      : 0;
  const unmarkedCount = multiHour
    ? visibleLessonStudents.reduce(
        (n, s) => n + dayHourColumns.filter((o) => draft[keyOf(s.id, o.id)] == null).length,
        0
      )
    : Math.max(0, visibleLessonStudents.length - markedInLesson);

  const selectedLessonMeta = (lessonId || activeLesson?.lessonId)
    ? lessons.find((l) => l.id === (lessonId || activeLesson?.lessonId))
    : subject
      ? lessons.find(
          (l) =>
            l.subjectKey === subject ||
            l.subject === subject ||
            l.subject.startsWith(`${subject} ·`)
        )
      : undefined;
  const filterChips: { key: ExtraFilter; label: string; valueLabel?: string }[] = [
    { key: "class", label: "כיתה", valueLabel: classes.find((c) => c.id === classId)?.name },
    { key: "track", label: "מסלול", valueLabel: tracks.find((t) => t.id === trackId)?.name },
    {
      key: "spec",
      label: "התמחות",
      valueLabel: specializations.find((s) => s.id === specializationId)?.name,
    },
    { key: "subject", label: "מקצוע", valueLabel: subject },
    { key: "teacher", label: "מורה", valueLabel: teachers.find((t) => t.id === teacherId)?.name },
    {
      key: "student",
      label: "תלמידה",
      valueLabel: allStudents.find((s) => s.id === studentId)?.full_name,
    },
    {
      key: "lesson",
      label: "שיעור ביומן",
      valueLabel: selectedLessonMeta?.subject,
    },
    {
      key: "mode",
      label: "תצוגה",
      valueLabel: mode === "single" ? "תלמידה בודדת" : undefined,
    },
  ];

  const hasActiveFilter = Boolean(
    classId || trackId || specializationId || teacherId || subject || studentId || lessonId
  );

  function clearFilters() {
    const params = new URLSearchParams();
    params.set("date", selectedDate);
    params.set("from", monthFrom);
    params.set("to", monthTo);
    params.set("mode", mode);
    navigate(params);
  }

  return (
    <div className="flex flex-col gap-4" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div className="overflow-hidden rounded-xl border border-outline-variant/40 bg-surface-container-lowest shadow-tactile-sm print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant/25 bg-secondary-container/25 px-3 py-2">
          <p className="font-label-md text-label-md text-primary">
            {studentId && teacherId
              ? "מורה ותלמידה"
              : studentId
                ? "חיפוש לפי תלמידה"
                : teacherId && !lessonId
                  ? "חיפוש לפי מורה"
                  : "חיפוש מורה ושיעור"}
          </p>
          {hasActiveFilter ? (
            <Button type="button" size="sm" variant="secondary" onClick={clearFilters}>
              נקה סינון
            </Button>
          ) : null}
        </div>
        <div className="px-3 py-3">
          <Combobox
            label={
              studentId && teacherId
                ? "שיעור של המורה (אופציונלי)"
                : studentId
                  ? "שיעור של התלמידה, או מורה"
                  : "שם מורה, מקצוע או קבוצה"
            }
            value={
              lessonId
                ? lessonId
                : teacherId
                  ? `teacher:${teacherId}`
                  : ""
            }
            onChange={(v) => {
              if (!v) {
                navigate(
                  buildParams({
                    teacherId: studentId ? teacherId : undefined,
                    lessonId: undefined,
                    occurrenceId: undefined,
                  })
                );
                return;
              }
              if (v.startsWith("teacher:")) {
                navigate(
                  buildParams({
                    teacherId: v.slice("teacher:".length),
                    lessonId: undefined,
                    occurrenceId: undefined,
                  })
                );
                return;
              }
              const picked = lessons.find((l) => l.id === v);
              navigate(
                buildParams({
                  teacherId: picked?.teacherId || undefined,
                  lessonId: v || undefined,
                  occurrenceId: undefined,
                })
              );
            }}
            options={teacherLessonOptions}
            emptyLabel=""
            placeholder={
              teacherLessonOptions.length
                ? studentId
                  ? "אופציונלי: בחרי שיעור, או לחצי על תאריך בלוח…"
                  : "למשל: שם המורה (כל השיעורים) או שם המקצוע…"
                : studentId
                  ? "אין שיעורים משויכים לתלמידה"
                  : "אין שיעורים לפי הסינון"
            }
            fieldSize="md"
            loading={isPending}
          />

          <div className="mt-3">
            <p className="mb-1.5 font-caption text-caption text-on-surface-variant">סינון מדויק</p>
            <div className="flex flex-wrap gap-2">
              {filterChips.map((chip) => {
                const open = openFilters.includes(chip.key);
                const active = Boolean(chip.valueLabel);
                return (
                  <button
                    key={chip.key}
                    type="button"
                    aria-expanded={open}
                    onClick={() => toggleFilter(chip.key)}
                    className={cn(
                      "inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1 text-right font-label-md text-label-md transition-colors",
                      active
                        ? "border-primary bg-primary text-white"
                        : open
                          ? "border-secondary/50 bg-secondary-container text-primary"
                          : "border-outline-variant/70 bg-surface-container-lowest text-on-surface hover:border-secondary/40 hover:bg-secondary-container/50"
                    )}
                  >
                    <span className="truncate">
                      {active ? `${chip.label}: ${chip.valueLabel}` : chip.label}
                    </span>
                    <Icon
                      name="expand_more"
                      className={cn("shrink-0 text-[16px]", open && "rotate-180")}
                    />
                  </button>
                );
              })}
            </div>
          </div>

          {openFilters.length > 0 && (
            <div className="mt-3 grid gap-3 rounded-xl border border-outline-variant/30 bg-surface-container-low/50 p-3 sm:grid-cols-2">
              {openFilters.includes("mode") && (
                <div className="sm:col-span-2">
                  <p className="mb-2 font-label-md text-label-md text-on-surface">תצוגת היומן</p>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        ["group", "כל התלמידות"],
                        ["single", "תלמידה בודדת"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() =>
                          navigate(
                            buildParams({
                              mode: value,
                              occurrenceId: undefined,
                            })
                          )
                        }
                        className={cn(
                          "rounded-lg px-3 py-1.5 font-label-md text-label-md transition-colors",
                          mode === value
                            ? "bg-primary text-on-primary shadow-tactile-sm"
                            : "bg-surface-container-lowest text-on-surface-variant ring-1 ring-outline-variant/40 hover:bg-surface-container"
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {openFilters.includes("student") && (
                <Combobox
                  label="תלמידה"
                  value={studentId ?? ""}
                  onChange={(v) =>
                    navigate(
                      buildParams({
                        studentId: v || undefined,
                        lessonId: undefined,
                        occurrenceId: undefined,
                      })
                    )
                  }
                  options={allStudents.map((s) => ({ value: s.id, label: s.full_name }))}
                  emptyLabel="כל התלמידות"
                  placeholder="הקלידי שם תלמידה…"
                />
              )}
              {openFilters.includes("lesson") && (
                <Combobox
                  label="שיעור ביומן"
                  value={lessonId ?? ""}
                  onChange={(v) => updateFilter("lessonId", v || undefined)}
                  options={teacherLessonOptions}
                  emptyLabel={scopedLessons.length ? "כל השיעורים לפי הסינון" : "אין שיעורים לפי הסינון"}
                  placeholder="הקלידי שם שיעור…"
                  loading={isPending}
                />
              )}
              {openFilters.includes("class") && (
                <Combobox
                  label="כיתה"
                  value={classId ?? ""}
                  onChange={(v) => updateFilter("classId", v || undefined)}
                  options={classes.map((c) => ({ value: c.id, label: c.name }))}
                  emptyLabel="כל הכיתות"
                  placeholder="הקלידי שם כיתה…"
                />
              )}
              {openFilters.includes("track") && (
                <Combobox
                  label="מסלול"
                  value={trackId ?? ""}
                  onChange={(v) => updateFilter("trackId", v || undefined)}
                  options={tracks.map((t) => ({ value: t.id, label: t.name }))}
                  emptyLabel="כל המסלולים"
                  placeholder="הקלידי שם מסלול…"
                />
              )}
              {openFilters.includes("spec") && (
                <Combobox
                  label="התמחות"
                  value={specializationId ?? ""}
                  onChange={(v) => updateFilter("specializationId", v || undefined)}
                  options={specializations.map((s) => ({ value: s.id, label: s.name }))}
                  emptyLabel="כל ההתמחויות"
                  placeholder="הקלידי שם התמחות…"
                />
              )}
              {openFilters.includes("teacher") && (
                <Combobox
                  label="מורה"
                  value={teacherId ?? ""}
                  onChange={(v) => {
                    navigate(
                      buildParams({
                        teacherId: v || undefined,
                        lessonId: undefined,
                        occurrenceId: undefined,
                      })
                    );
                  }}
                  options={teachers.map((t) => ({ value: t.id, label: t.name }))}
                  emptyLabel="כל המורות"
                  placeholder="הקלידי שם מורה…"
                  maxSuggestions={40}
                />
              )}
              {openFilters.includes("subject") && (
                <Combobox
                  label="מקצוע"
                  value={subject ?? ""}
                  onChange={(v) => updateFilter("subject", v || undefined)}
                  options={subjects.map((s) => ({ value: s, label: s }))}
                  emptyLabel="כל המקצועות"
                  placeholder="הקלידי שם מקצוע…"
                />
              )}
            </div>
          )}
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="font-caption text-caption text-on-surface-variant/70">
              מקלדת: נ/N · ע/A · ן/X · ↑↓
            </p>
            {lessonPrintRoster && lessonPrintRoster.students.length > 0 ? (
              <PrintButton
                label="הדפסת הרשימה"
                documentTitle={`רשימה-${lessonPrintRoster.subject}`}
                onBeforePrint={() => setPrintTarget("roster")}
                className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant/70 bg-surface-container-lowest px-3 py-1.5 font-label-md text-label-md text-primary shadow-tactile-sm transition-colors hover:bg-secondary-container/50 print:hidden"
              />
            ) : null}
          </div>
        </div>
      </div>

      {canWrite && studentId && (teacherId || lessonId) ? (
        <div className="rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 print:hidden">
          <p className="font-label-md text-label-md text-primary">
            השלמת נוכחות מתחילת השנה
          </p>
          <p className="mt-1 font-body-sm text-body-sm text-on-surface-variant">
            {lessonId
              ? "משייכת את התלמידה לשיעור הזה מתחילת טווח הפעילות, ומסמנת נוכחת בכל מפגש עד היום שעדיין בלי סימון."
              : "משייכת את התלמידה לכל שיעורי המורה מתחילת טווח הפעילות, ומסמנת נוכחת בכל מפגש עד היום שעדיין בלי סימון."}{" "}
            סימון שכבר נשמר נשאר. שיעור שהשיוך הוסר ממנו לא נפתח.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={yearFillSaving}
              onClick={() => void fillAttendanceFromYearStart(false)}
            >
              {yearFillSaving ? "שומרת…" : "נוכחת על הכל ביחד"}
            </Button>
          </div>
          {yearFillMismatch ? (
            <div className="mt-2 rounded-xl border border-attendance-late/30 bg-attendance-late/10 px-3 py-2 font-body-sm text-body-sm text-attendance-late">
              <p className="mb-2">{yearFillMismatch}</p>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={yearFillSaving}
                onClick={() => void fillAttendanceFromYearStart(true)}
              >
                שמרי בכל זאת
              </Button>
            </div>
          ) : null}
          {yearFillMessage ? (
            <p
              className={cn(
                "mt-2 rounded-lg px-3 py-1.5 font-body-sm text-body-sm",
                yearFillMessage.includes("נכשל") ||
                  yearFillMessage.includes("לא נשמר") ||
                  yearFillMessage.includes("נסי שוב") ||
                  yearFillMessage.includes("אין ")
                  ? "bg-error-container/60 text-on-error-container"
                  : "bg-attendance-present/10 text-attendance-present"
              )}
            >
              {yearFillMessage}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="relative grid grid-cols-1 items-start gap-gutter print:hidden xl:grid-cols-12">
        {isPending ? (
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center pt-2" aria-live="polite">
            <CheckingStatus loading className="rounded-full bg-surface-container-lowest/90 px-3 py-1 font-caption text-caption shadow-tactile-sm" />
          </div>
        ) : null}
        <section className="order-2 rounded-xl border border-outline-variant/30 bg-surface-container-lowest p-3 shadow-tactile-md xl:order-1 xl:col-span-7">
          {studentLessonSheet && selectedLessonOccurrences.length === 0 ? (
            <p className="mb-3 rounded-md border border-outline-variant/40 bg-surface-container-low/40 px-3 py-2 font-body-sm text-body-sm text-on-surface-variant">
              אין מופעים משויכים לתלמידה בשיעור או במקצוע זה.
            </p>
          ) : null}
          {selectedLessonOccurrences.length > 0 && (lessonId || studentLessonSheet || activeLesson) ? (
            <div className="mb-3 overflow-hidden rounded-lg border border-outline-variant/40 bg-surface-container-low/40">
              <button
                type="button"
                aria-expanded={occurrencesOpen}
                onClick={() => setOccurrencesOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-right hover:bg-surface-container-low/80"
              >
                <span className="min-w-0 font-label-md text-label-md text-primary">
                  מופעים של{" "}
                  {selectedLessonMeta?.subject ?? activeLesson?.subject ?? subject ?? "השיעור"}
                  {selectedLessonMeta?.groupLabel
                    ? ` · ${selectedLessonMeta.groupLabel}`
                    : activeLesson?.groupLabel
                      ? ` · ${activeLesson.groupLabel}`
                      : ""}
                  {studentLessonSheet
                    ? ` · ${allStudents.find((s) => s.id === studentId)?.full_name ?? "התלמידה"}`
                    : ""}
                  <span className="ms-1 font-caption text-caption text-on-surface-variant">
                    ({selectedLessonOccurrences.length})
                  </span>
                </span>
                <Icon
                  name="expand_more"
                  className={cn("shrink-0 text-[20px] text-primary transition-transform", occurrencesOpen && "rotate-180")}
                />
              </button>
              {occurrencesOpen ? (
              <div className="border-t border-outline-variant/30 px-2 pb-2 pt-1.5">
              {studentLessonSheet ? (
                <p className="mb-2 font-caption text-caption text-on-surface-variant">
                  כל מפגש הוא שעה נפרדת. הסימון נשמר במסד לאותו מופע בלבד, רק לתלמידה זו.
                </p>
              ) : null}
              {canWrite && (lessonId || activeLesson?.lessonId) && (studentLessonSheet || !activeLesson) ? (
                <div className="mb-2 flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    title="עריכת תבנית השיעור: שם, מורה, קהל, יום ושעה. כמו בלשונית שיעורים. הסימונים נשארים."
                    onClick={() =>
                      navigate(
                        buildParams({ editLesson: lessonId || activeLesson?.lessonId })
                      )
                    }
                  >
                    <Icon name="edit" className="text-[16px]" />
                    עריכת השיעור
                  </Button>
                  {!studentLessonSheet ? (
                    <AddOccurrenceDate
                      lessonId={(lessonId || activeLesson?.lessonId)!}
                      defaultPeriodCount={templatePeriodCount(lessonId || activeLesson?.lessonId)}
                    />
                  ) : null}
                </div>
              ) : null}
              {studentLessonSheet && message ? (
                <p
                  className={cn(
                    "mb-2 rounded-lg px-3 py-1.5 font-body-sm text-body-sm",
                    message.includes("שגיא") ||
                      message.includes("אין הרשאה") ||
                      message.includes("נכשל") ||
                      message.includes("השלים")
                      ? "bg-error-container/60 text-on-error-container"
                      : "bg-attendance-present/10 text-attendance-present"
                  )}
                >
                  {message}
                </p>
              ) : null}
              <div
                className={cn(
                  "flex flex-col gap-1 overflow-y-auto",
                  studentLessonSheet ? "max-h-[70vh]" : "max-h-48"
                )}
              >
                {selectedLessonOccurrences.map((o) => {
                  const tone = lessonAttendanceTone(o.markedCount, o.studentCount);
                  const selected = o.id === activeOccurrenceId;
                  const cancelled = Boolean(o.cancelled);
                  const hourLabel = o.lessonNumber
                    ? formatLessonHours(o.lessonNumber, 1)
                    : "";
                  const k = studentId ? keyOf(studentId, o.id) : "";
                  return (
                    <div
                      key={o.id}
                      className={cn(
                        "flex flex-wrap items-center gap-1 rounded-md border px-1 py-0.5",
                        cancelled
                          ? "border-outline-variant/30 bg-surface-container-low/50 opacity-80"
                          : tone.card,
                        !cancelled && selected && "ring-2 ring-secondary/50"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (!cancelled) selectOccurrence(o.id, o.date);
                        }}
                        disabled={cancelled}
                        className="flex min-w-0 flex-1 items-center justify-between gap-2 px-1 py-1 text-right disabled:cursor-default"
                      >
                        <span className="font-body-sm text-body-sm text-on-surface">
                          {formatSchoolHebrewDate(o.date)}
                          <span className="ms-1 font-caption text-caption text-on-surface-variant">
                            ({formatGregorianDate(o.date)})
                          </span>
                          {hourLabel ? (
                            <span className="ms-1 font-label-md text-label-md text-primary">
                              {hourLabel}
                            </span>
                          ) : null}
                          {cancelled ? (
                            <span className="ms-1 font-caption text-caption text-on-surface-variant">
                              בוטל
                            </span>
                          ) : null}
                          {!cancelled && o.isManual ? (
                            <span className="ms-1 font-caption text-caption text-amber-800">
                              תאריך ידני
                            </span>
                          ) : null}
                          {!cancelled && !o.isManual && o.offSchedule ? (
                            <span className="ms-1 font-caption text-caption text-amber-800">
                              תאריך ישן (עם סימון)
                            </span>
                          ) : null}
                        </span>
                        {!studentLessonSheet ? (
                          <span className={cn("font-caption text-caption", cancelled ? "text-on-surface-variant" : tone.meta)}>
                            {cancelled ? "—" : `${o.markedCount}/${o.studentCount}${tone.complete ? " ✓" : ""}`}
                          </span>
                        ) : null}
                      </button>
                      {studentLessonSheet && studentId && !cancelled ? (
                        <div className="flex w-full flex-wrap items-center justify-end gap-2 px-1 pb-1 sm:w-auto">
                          <AttendanceStatusPicker
                            value={draft[k] ?? null}
                            phase={cellPhase[k] ?? "idle"}
                            onPick={(s) => pickStatus(studentId, o.id, s, reasons[k])}
                            compact
                          />
                          {draft[k] === "absent" || draft[k] === "late" ? (
                            <AbsenceNoteField
                              value={reasons[k] ?? null}
                              onCommit={(reason) => void setReason(studentId, o.id, reason)}
                            />
                          ) : null}
                          {canWrite ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              disabled={copying}
                              onClick={() => void copyOccurrenceFromPrevious(o.id)}
                            >
                              העתק קודם
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                      {canWrite && cancelled ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={Boolean(cancellingId)}
                            onClick={() => void restoreCancelledOccurrence(o.id, o.date)}
                          >
                            {cancellingId === o.id ? "…" : "החזר שיעור זה"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={Boolean(cancellingId)}
                            onClick={() => void restoreShownDay(o.date)}
                          >
                            {cancellingId === `restore:${o.date}` ? "…" : "החזר את כל היום"}
                          </Button>
                        </div>
                      ) : canWrite && !studentLessonSheet ? (
                        <div className="flex flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={Boolean(cancellingId)}
                            onClick={() => void cancelThisMeeting(o.id, o.date, hourLabel)}
                          >
                            {cancellingId === o.id ? "…" : "בטל שיעור זה"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="danger"
                            disabled={Boolean(cancellingId)}
                            onClick={() => void cancelShownDay(o.date)}
                          >
                            {cancellingId === o.date ? "…" : "בטל את כל היום"}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
              </div>
              ) : null}
            </div>
          ) : null}
          {!studentLessonSheet && (
          <>
          <div className="mb-2 overflow-hidden rounded-lg border border-outline-variant/30">
            <button
              type="button"
              aria-expanded={dayPanelOpen}
              onClick={() => setDayPanelOpen((v) => !v)}
              className="flex w-full flex-wrap items-center justify-between gap-2 bg-surface-container-low/40 px-2.5 py-2 text-right hover:bg-surface-container-low/70"
            >
              <span className="flex min-w-0 flex-wrap items-center gap-1.5 font-label-md text-label-md text-primary">
                <Icon name="today" className="text-[16px] text-secondary" />
                {formatHebrewDate(selectedDate)}
                <span className="font-caption text-caption text-on-surface-variant">
                  ({formatGregorianDate(selectedDate)})
                </span>
                {studentId ? (
                  <span className="font-caption text-caption text-on-surface-variant">
                    ·{" "}
                    {allStudents.find((s) => s.id === studentId)?.full_name ?? "התלמידה"}
                  </span>
                ) : null}
                {teacherId && !lessonId ? (
                  <span className="font-caption text-caption text-on-surface-variant">
                    · מורה {teachers.find((t) => t.id === teacherId)?.name ?? ""}
                  </span>
                ) : null}
                {completeDateSet.has(selectedDate) && dayOccurrences.length > 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-attendance-present/10 px-2 py-0.5 text-caption font-semibold text-attendance-present">
                    <Icon name="task_alt" className="text-[12px]" />
                    הושלם
                  </span>
                ) : null}
              </span>
              <Icon
                name="expand_more"
                className={cn("shrink-0 text-[20px] text-primary transition-transform", dayPanelOpen && "rotate-180")}
              />
            </button>
          {dayPanelOpen ? (
          <div className="border-t border-outline-variant/25 px-2.5 py-2">
          {weekWarning.thisWeekPartial.length > 0 && (
            <p className="mb-2 rounded-md bg-attendance-late/10 px-2 py-1 font-caption text-caption text-attendance-late">
              בשבוע זה יש שיעורים שסומנו רק חלקית.
            </p>
          )}

          {dayOccurrences.length === 0 ? (
            <p className="px-1 py-2 font-caption text-caption text-on-surface-variant">
              {cancelledDates.includes(selectedDate)
                ? lessonId
                  ? "ביטול לימודים — אין מפגשים אוטומטיים. אפשר «הוספת תאריך ידני» ולמלא נוכחות."
                  : "ביטול לימודים — השיעורים בוטלו ואין סימון נוכחות ביום זה."
                : holidayDates.includes(selectedDate)
                  ? lessonId
                    ? "יום חופשה — אין מפגשים אוטומטיים. אפשר «הוספת תאריך ידני» ולמלא נוכחות."
                    : "יום חופשה — אין לימודים אוטומטיים. מפגש שנוסף ידנית לשיעור יופיע כאן."
                  : studentId
                    ? "אין שיעורים לתלמידה ביום זה."
                    : teacherId && !lessonId
                      ? "אין שיעורים למורה ביום זה."
                      : "אין שיעורים ביום זה לפי הסינון."}
            </p>
          ) : (
            <>
              {canWrite &&
              dayOccurrences.some((o) => o.status === "cancelled") ? (
                <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-md border border-secondary/30 bg-secondary/5 px-2.5 py-2">
                  <span className="font-label-md text-label-md text-primary">
                    יש מפגשים מבוטלים ביום זה
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={Boolean(cancellingId)}
                    onClick={() => void restoreShownDay(selectedDate)}
                  >
                    <Icon name="undo" className="text-[16px]" />
                    {cancellingId === `restore:${selectedDate}`
                      ? "מחזירה…"
                      : "החזר את כל היום"}
                  </Button>
                </div>
              ) : null}
              {studentId && canWrite ? (
                <YearStartPlacementForm
                  key={studentId}
                  studentId={studentId}
                  yearId={yearId}
                  grades={grades}
                  classes={classes}
                  tracks={tracks}
                  specializations={specializations}
                  current={studentPlacement}
                />
              ) : null}
              {studentId && canWrite ? (
                <div className="mb-2 flex flex-wrap items-center gap-1.5 rounded-md border border-primary/20 bg-primary/5 px-2.5 py-2">
                  <span className="font-label-md text-label-md text-primary">
                    סימון לכל היום
                  </span>
                  <button
                    type="button"
                    onClick={() => markStudentWholeDay("present")}
                    className="rounded-md border border-attendance-present/40 bg-attendance-present/15 px-2.5 py-1 font-label-md text-label-md text-attendance-present transition-colors hover:bg-attendance-present/25"
                  >
                    נוכחת בכל השיעורים
                  </button>
                  <button
                    type="button"
                    onClick={() => markStudentWholeDay("absent")}
                    className="rounded-md border border-attendance-absent/40 bg-error-container/20 px-2.5 py-1 font-label-md text-label-md text-on-error-container transition-colors hover:bg-error-container/35 disabled:opacity-50"
                  >
                    נעדרה בכל השיעורים
                  </button>
                  <span className="font-caption text-caption text-on-surface-variant">
                    לערעור/יום מלא. לחצי על שיעור בודד לחצי יום.
                  </span>
                </div>
              ) : null}
              {studentId && message ? (
                <p
                  className={cn(
                    "mb-2 rounded-lg px-3 py-1.5 font-body-sm text-body-sm",
                    message.includes("שגיא") ||
                      message.includes("אין הרשאה") ||
                      message.includes("נכשל") ||
                      message.includes("לא ניתן")
                      ? "bg-error-container/60 text-on-error-container"
                      : "bg-attendance-present/10 text-attendance-present"
                  )}
                >
                  {message}
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {dayOccurrences.map((o) => {
                  const cancelled = o.status === "cancelled";
                  const selected =
                    o.id === activeOccurrenceId ||
                    Boolean(
                      activeOccurrenceId && o.linkedOccurrenceIds?.includes(activeOccurrenceId)
                    );
                  const tone = lessonAttendanceTone(o.markedCount, o.studentCount);
                  const hasNote = (o.linkedOccurrenceIds ?? [o.id]).some((id) =>
                    occurrenceIdsWithNotes.includes(id)
                  );
                  const studentMark = studentId
                    ? (draft[keyOf(studentId, o.id)] ??
                      attendance.find(
                        (a) =>
                          a.student_id === studentId &&
                          (a.lesson_occurrence_id === o.id ||
                            o.linkedOccurrenceIds?.includes(a.lesson_occurrence_id))
                      )?.status ??
                      null)
                    : null;
                  const studentMarkLabel =
                    studentMark === "present"
                      ? "נוכחת"
                      : studentMark === "absent"
                        ? "נעדרה"
                        : studentMark === "late"
                          ? "איחור"
                          : null;
                  return (
                    <div
                      key={o.id}
                      className={cn(
                        "relative flex min-w-0 flex-col gap-0.5 overflow-hidden rounded-md border px-2 py-1.5 text-right",
                        cancelled
                          ? "border-outline-variant/40 bg-surface-container-low/50 opacity-90"
                          : cn(tone.card, "hover:brightness-[0.98]"),
                        selected && "ring-2 ring-secondary/55"
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => selectLesson(o.id)}
                        className="flex min-w-0 flex-col gap-0.5 text-right"
                      >
                        <span
                          className={cn(
                            "truncate font-label-md text-label-md",
                            cancelled ? "text-on-surface-variant" : "text-primary"
                          )}
                        >
                          {o.subject}
                          {o.lessonNumber
                            ? ` · ${formatLessonHours(o.lessonNumber, o.periodCount ?? 1)}`
                            : ""}
                        </span>
                        <span className="line-clamp-2 font-caption text-caption text-on-surface-variant">
                          {o.teacherName || "ללא מורה"}
                          {o.groupLabel ? ` · ${o.groupLabel}` : ""}
                        </span>
                        <span
                          className={cn(
                            "font-caption text-caption",
                            cancelled ? "text-on-surface-variant" : tone.meta
                          )}
                        >
                          {cancelled
                            ? "בוטל"
                            : studentId && studentMarkLabel
                              ? studentMarkLabel
                              : `${o.markedCount}/${o.studentCount}${
                                  tone.complete ? " ✓" : tone.started ? " · חלקי" : ""
                                }`}
                          {!cancelled && hasNote ? (
                            <>
                              {" · "}
                              <span className="font-semibold text-attendance-late">הערה</span>
                            </>
                          ) : null}
                        </span>
                        {!cancelled &&
                        o.lessonNumber &&
                        slotNoteByHour.get(o.lessonNumber) ? (
                          <span className="line-clamp-2 font-caption text-caption text-primary">
                            {o.markedCount === 0 ? "אין נוכחות · " : "הערת שעה · "}
                            {slotNoteByHour.get(o.lessonNumber)}
                          </span>
                        ) : null}
                      </button>
                      {canWrite && cancelled ? (
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={Boolean(cancellingId)}
                            onClick={() => void restoreCancelledOccurrence(o.id, o.date)}
                          >
                            {cancellingId === o.id ? "…" : "החזר שיעור זה"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={Boolean(cancellingId)}
                            onClick={() => void restoreShownDay(o.date)}
                          >
                            {cancellingId === `restore:${o.date}` ? "…" : "החזר את כל היום"}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </>
          )}
          </div>
          ) : null}
          </div>
          </>
          )}
        </section>

        <div className="order-1 xl:sticky xl:top-14 xl:order-2 xl:col-span-5">
          <div className="overflow-hidden rounded-xl border border-outline-variant/30 bg-surface-container-lowest shadow-tactile-md">
            <button
              type="button"
              aria-expanded={calendarOpen}
              onClick={() => setCalendarOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-right hover:bg-surface-container-low/50"
            >
              <span className="min-w-0">
                <span className="block font-label-md text-label-md text-primary">לוח שנה</span>
                <span className="block font-caption text-caption text-on-surface-variant">
                  {formatHebrewDate(selectedDate)}
                  <span className="ms-1">({formatGregorianDate(selectedDate)})</span>
                </span>
              </span>
              <Icon
                name="expand_more"
                className={cn(
                  "shrink-0 text-[20px] text-primary transition-transform",
                  calendarOpen && "rotate-180"
                )}
              />
            </button>
            {calendarOpen ? (
              <div className="border-t border-outline-variant/25 p-2">
                <HebrewMonthCalendar
                  compact
                  initialMonthIso={monthFrom}
                  selectedDate={selectedDate}
                  countsByDate={countsByDate}
                  completeDates={completeDates}
                  partialDates={partialDates}
                  holidayDates={holidayDates}
                  cancelledDates={cancelledDates}
                  studyRanges={studyRanges}
                  onSelectDate={(iso) => {
                    selectDate(iso);
                    setCalendarOpen(false);
                  }}
                  onMonthRangeChange={(from, to) => {
                    const dateInMonth =
                      selectedDate >= from && selectedDate <= to ? selectedDate : from;
                    navigate(
                      buildParams({
                        from,
                        to,
                        date: dateInMonth,
                        occurrenceId: undefined,
                      })
                    );
                  }}
                />
              </div>
            ) : null}
          </div>
        </div>
      </div>

      <div className="print:hidden">
      {studentLessonSheet ? null : activeLesson ? (
        <div className="mt-2 rounded-xl border border-outline-variant/30 bg-surface-container-lowest shadow-tactile-md">
          <div className="border-b border-outline-variant/30 px-3 py-2.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <p className="font-caption text-caption text-on-surface-variant">מסמנים נוכחות עבור</p>
                <h3 className="truncate font-title-md text-title-md text-primary">
                  {activeLesson.subject}
                </h3>
                <p className="mt-0.5 font-body-sm text-body-sm text-on-surface-variant">
                  {activeLesson.groupLabel || "—"}
                  {" · "}
                  {activeLesson.teacherName || "ללא מורה"}
                  {" · "}
                  {formatHebrewDate(selectedDate)}
                  {multiHour
                    ? ` · ${dayHourColumns
                        .map((o) => formatLessonHours(o.lessonNumber || 1, 1))
                        .join(" · ")}`
                    : activeLesson.lessonNumber
                      ? ` · ${formatLessonHours(
                          activeLesson.lessonNumber,
                          (activeLesson.linkedLessonIds?.length ?? 0) > 1
                            ? (activeLesson.periodCount ?? 1)
                            : 1
                        )}`
                      : ""}
                </p>
                <div className="mt-1.5 max-w-[14rem]">
                  <HebrewDateInput
                    name="attendance_sheet_date"
                    value={selectedDate}
                    onChange={(iso) => {
                      if (iso) selectDate(iso);
                    }}
                  />
                </div>
                {lessonNote.trim() ? (
                  <p className="mt-2 rounded-md bg-secondary/10 px-2 py-1 font-body-sm text-body-sm text-primary">
                    הערה לשיעור (כל המופעים): {lessonNote.trim()}
                  </p>
                ) : null}
                {activeSlotBody ? (
                  <p
                    className={cn(
                      "mt-2 rounded-md px-2 py-1 font-body-sm text-body-sm",
                      markedInLesson === 0
                        ? "bg-attendance-late/15 text-attendance-late"
                        : "bg-secondary/10 text-primary"
                    )}
                  >
                    {markedInLesson === 0
                      ? "אין נוכחות — הערה לכל השיעורים ביום ובשעה הזאת: "
                      : "הערה לכל השיעורים ביום ובשעה הזאת: "}
                    {activeSlotBody}
                  </p>
                ) : null}
                {note.trim() ? (
                  <p className="mt-2 rounded-md bg-surface-container-high px-2 py-1 font-body-sm text-body-sm text-on-surface">
                    הערה למופע הזה: {note.trim()}
                  </p>
                ) : null}
              </div>
              <span className="shrink-0 rounded-lg bg-primary px-3 py-1.5 font-label-md text-label-md text-white shadow-tactile-sm">
                {savePending ? "שומרת… " : ""}
                {markedInLesson}/{visibleLessonStudents.length}
              </span>
            </div>

            <div className="mt-3 flex flex-col gap-2 print:hidden">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!activeOccurrenceId && !noteOccurrenceId}
                  onClick={() => setNoteModalOpen(true)}
                >
                  <Icon name="edit_note" className="text-[16px]" />
                  {note.trim() ? "הערת מופע ✓" : "הערת מופע"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={!activeLesson?.lessonId && !lessonId}
                  onClick={() => setLessonNoteModalOpen(true)}
                >
                  <Icon name="edit_note" className="text-[16px]" />
                  {lessonNote.trim() ? "הערה לשיעור ✓" : "הערה לשיעור"}
                </Button>
                {activeSlotHour ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setSlotNoteModalOpen(true)}
                  >
                    <Icon name="edit_note" className="text-[16px]" />
                    {activeSlotBody ? "הערת יום ושעה ✓" : "הערת יום ושעה"}
                  </Button>
                ) : null}
                <PrintButton
                  label="דף ריק"
                  documentTitle={`נוכחות-${activeLesson.subject}`}
                  disabled={lessonStudents.length === 0}
                  onBeforePrint={() => setPrintTarget("blank")}
                />
                {lessonPrintRoster && lessonPrintRoster.students.length > 0 ? (
                  <PrintButton
                    label="הדפסת הרשימה"
                    documentTitle={`רשימה-${lessonPrintRoster.subject}`}
                    onBeforePrint={() => setPrintTarget("roster")}
                  />
                ) : null}
                {canWrite && activeOccurrenceId && activeLesson.status !== "cancelled" ? (
                  <AttendanceScanSheet
                    occurrenceId={activeOccurrenceId}
                    students={visibleLessonStudents}
                    existingMarks={Object.fromEntries(
                      visibleLessonStudents.map((student) => [
                        student.id,
                        draft[keyOf(student.id, activeOccurrenceId)] ?? null,
                      ])
                    )}
                    onApplied={() => router.refresh()}
                  />
                ) : null}
                <AddOccurrenceDate
                  lessonId={activeLesson.lessonId}
                  defaultPeriodCount={templatePeriodCount(activeLesson.lessonId)}
                />
                {activeLesson.status !== "cancelled" ? (
                  <MoveOccurrenceDate
                    lessonId={activeLesson.lessonId}
                    fromDate={activeLesson.date}
                  />
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {canWrite && activeLesson.lessonId ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    title="עריכת תבנית השיעור: שם, מורה, קהל, יום ושעה. כמו בלשונית שיעורים. הסימונים נשארים."
                    onClick={() => navigate(buildParams({ editLesson: activeLesson.lessonId }))}
                  >
                    <Icon name="edit" className="text-[16px]" />
                    עריכת השיעור
                  </Button>
                ) : null}
                {canWrite && activeOccurrenceId && activeLesson.status !== "cancelled" && (
                  <ReassignOccurrenceLesson
                    occurrenceIds={attendanceTargetIds(activeLesson, activeOccurrenceId)}
                    currentLessonId={activeLesson.lessonId}
                    occurrenceDate={activeLesson.date}
                    lessons={lessons}
                    currentTeacherId={activeLesson.teacherId}
                  />
                )}
                {activeLesson.status === "completed" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={reopening || resetting}
                    onClick={() => void reopenForEdits()}
                  >
                    <Icon name="undo" className="text-[16px]" />
                    {reopening ? "מחזירה…" : "החזירי לעריכה"}
                  </Button>
                )}
                {canWrite &&
                  activeLesson.status !== "cancelled" &&
                  (activeLesson.status === "completed" || markedInLesson > 0) && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={resetting || reopening}
                    onClick={() => void resetAttendance()}
                  >
                    <Icon name="restart_alt" className="text-[16px]" />
                    {resetting ? "מאפסת…" : "אפסי מפגש זה"}
                  </Button>
                )}
                {canWrite && activeLesson.status !== "cancelled" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={resetting || reopening}
                    onClick={() => void resetWholeLesson()}
                  >
                    <Icon name="restart_alt" className="text-[16px]" />
                    {resetting ? "מאפסת…" : "אפסי את כל המפגשים"}
                  </Button>
                )}
                {canWrite && activeOccurrenceId && activeLesson.status !== "cancelled" && (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={Boolean(cancellingId)}
                      onClick={() =>
                        void cancelThisMeeting(
                          activeOccurrenceId,
                          selectedDate,
                          activeLesson.lessonNumber
                            ? formatLessonHours(activeLesson.lessonNumber, 1)
                            : undefined
                        )
                      }
                    >
                      <Icon name="event_busy" className="text-[16px]" />
                      {cancellingId === activeOccurrenceId ? "מעדכנת…" : "בטל שיעור זה"}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="danger"
                      disabled={Boolean(cancellingId)}
                      onClick={() => void cancelShownDay(selectedDate)}
                    >
                      <Icon name="event_busy" className="text-[16px]" />
                      {cancellingId === selectedDate ? "מעדכנת…" : "בטל את כל היום"}
                    </Button>
                  </>
                )}
                {canWrite && activeLesson.status === "cancelled" && (
                  <>
                    {activeOccurrenceId ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={Boolean(cancellingId)}
                        onClick={() => void restoreCancelledOccurrence(activeOccurrenceId, selectedDate)}
                      >
                        <Icon name="undo" className="text-[16px]" />
                        {cancellingId === activeOccurrenceId ? "מעדכנת…" : "החזר שיעור זה"}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={Boolean(cancellingId)}
                      onClick={() => void restoreShownDay(selectedDate)}
                    >
                      <Icon name="undo" className="text-[16px]" />
                      {cancellingId === `restore:${selectedDate}` ? "מעדכנת…" : "החזר את כל היום"}
                    </Button>
                  </>
                )}
              </div>
            </div>

            {activeLesson.status === "completed" && (
              <p className="mt-2 font-caption text-caption text-on-surface-variant">
                השיעור סומן כהושלם. «החזירי לעריכה» שומרת את הסימונים. «אפסי נוכחות» מוחקת את הסימונים ומשאירה את השיעור בלוח.
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-outline-variant/25 pt-2">
              <button
                type="button"
                disabled={!canMark}
                onClick={() => markAll("present")}
                className="rounded-md border border-outline px-2.5 py-1 font-label-md text-label-md text-primary transition-colors hover:bg-surface-container disabled:opacity-50"
              >
                הכל נוכח
              </button>
              <button
                type="button"
                disabled={!canMark}
                onClick={() => markAll("absent")}
                className="rounded-md border border-outline px-2.5 py-1 font-label-md text-label-md text-primary transition-colors hover:bg-surface-container disabled:opacity-50"
              >
                הכל נעדר
              </button>
              <button
                type="button"
                disabled={!canMark || unmarkedCount === 0}
                onClick={markRestAbsent}
                className="rounded-md border border-outline px-2.5 py-1 font-label-md text-label-md text-primary transition-colors hover:bg-surface-container disabled:opacity-50"
              >
                שאר חסר
              </button>
              <button
                type="button"
                disabled={!canMark || copying}
                onClick={copyPrevious}
                className="rounded-md border border-outline px-2.5 py-1 font-label-md text-label-md text-primary transition-colors hover:bg-surface-container disabled:opacity-50"
              >
                {copying ? "מעתיק…" : "העתק קודם"}
              </button>
            </div>
            </div>

            <div className="space-y-1 px-2 py-2">
            {saveFailure && (
              <div
                role="alert"
                className="mb-2 flex flex-wrap items-start justify-between gap-2 rounded-lg border border-error/40 bg-error-container/70 px-3 py-2 font-body-sm text-body-sm text-on-error-container"
              >
                <p className="min-w-0 flex-1 font-semibold">{saveFailure}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setSaveFailure(null)}
                >
                  סגרי
                </Button>
              </div>
            )}
            {message && !saveFailure && (
              <p
                className={cn(
                  "mb-2 rounded-lg px-3 py-1.5 font-body-sm text-body-sm",
                  message.includes("שגיא") ||
                    message.includes("אין הרשאה") ||
                    message.includes("נכשל") ||
                    message.includes("לא נשמר") ||
                    message.includes("השלים") ||
                    message.includes("חסרה") ||
                    message.includes("לא ניתן")
                    ? "bg-error-container/60 text-on-error-container"
                    : "bg-attendance-present/10 text-attendance-present"
                )}
              >
                {message}
              </p>
            )}

            {mode === "single" && !studentId && (
              <p className="mb-2 font-body-sm text-body-sm text-attendance-late">
                בחרי תלמידה בסינון.
              </p>
            )}

            {visibleLessonStudents.length === 0 && (
              <div className="rounded-lg border border-dashed border-outline-variant/50 bg-surface-container-low/60 px-3 py-4 text-center">
                <p className="font-body-sm text-body-sm text-on-surface-variant">
                  אין תלמידות משויכות לשיעור זה.
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="mt-2"
                  disabled={syncing}
                  onClick={syncStudents}
                >
                  <Icon name="group_add" className="text-[16px]" />
                  {syncing ? "משייכת…" : "שייך אוטומטית"}
                </Button>
                {activeLesson && (
                  <div className="mx-auto mt-3 max-w-md text-right">
                    <AssignStudentToLesson
                      lessonId={activeLesson.lessonId}
                      students={allStudents}
                      defaultStartDate={selectedDate}
                    />
                  </div>
                )}
              </div>
            )}

            {multiHour && visibleLessonStudents.length > 0 ? (
              <p className="mb-2 font-caption text-caption text-on-surface-variant">
                כל השעות של השיעור ביום הזה במסך אחד. לחיצה על שעה מסמנת נוכחת רק בה. איחור וחיסור נפתחים פעם אחת, ובוחרים לאיזה שעות.
              </p>
            ) : null}
            <div className="space-y-1">
              {visibleLessonStudents.map((student, idx) => {
                const k = keyOf(student.id, activeOccurrenceId!);
                const focused = focusedIdx === idx;
                const status = draft[k];
                const phase = cellPhase[k] ?? "idle";
                const hourMarks = multiHour
                  ? dayHourColumns.map((o) => ({
                      id: o.id,
                      label: formatLessonHours(o.lessonNumber || 1, 1),
                      status: draft[keyOf(student.id, o.id)] ?? null,
                    }))
                  : [];
                const summary: AttendanceStatus | null = multiHour
                  ? hourMarks.some((h) => h.status === "absent")
                    ? "absent"
                    : hourMarks.some((h) => h.status === "late")
                      ? "late"
                      : hourMarks.length > 0 && hourMarks.every((h) => h.status === "present")
                        ? "present"
                        : null
                  : (status ?? null);
                const pending = multiHour
                  ? hourMarks.some(
                      (h) => (cellPhase[keyOf(student.id, h.id)] ?? "idle") === "saving"
                    )
                  : phase === "saving";
                const confirmed = multiHour
                  ? hourMarks.every((h) => h.status) && !pending
                  : Boolean(status) && !pending && phase !== "error";
                const tightHours = dayHourColumns.length >= 6;
                const midHours = dayHourColumns.length >= 4;

                return (
                  <div
                    key={student.id}
                    ref={(el) => {
                      rowRefs.current[idx] = el;
                    }}
                    tabIndex={0}
                    onKeyDown={(e) => onRowKeyDown(e, idx)}
                    onFocus={() => setFocusedIdx(idx)}
                    className={cn(
                      "flex flex-wrap items-center gap-2 rounded-md border px-2 py-1 outline-none transition-colors",
                      summary === "present" &&
                        "border-outline-variant/50 border-s-4 border-s-attendance-present",
                      summary === "present" &&
                        (confirmed ? "bg-attendance-present/25" : "bg-attendance-present/15"),
                      summary === "late" &&
                        "border-outline-variant/50 border-s-4 border-s-attendance-late",
                      summary === "late" &&
                        (confirmed ? "bg-attendance-late/30" : "bg-attendance-late/15"),
                      summary === "absent" &&
                        "border-outline-variant/50 border-s-4 border-s-attendance-absent",
                      summary === "absent" &&
                        (confirmed ? "bg-error-container/35" : "bg-error-container/15"),
                      !summary &&
                        "border-outline-variant/40 bg-surface-container-lowest opacity-90 hover:border-secondary/40",
                      focused && "ring-2 ring-secondary/40"
                    )}
                  >
                    <span className="min-w-[7rem] flex-1 truncate font-label-md text-label-md text-on-surface">
                      {student.full_name}
                    </span>
                    <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
                      {canWrite && activeLesson ? (
                        <button
                          type="button"
                          className="shrink-0 font-caption text-caption text-error underline-offset-2 hover:underline"
                          title="הסר שיוך לשיעור זה"
                          onClick={async (e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            if (
                              !confirm(
                                "יוסר השיוך של התלמידה לשיעור הזה, וכל סימוני הנוכחות שלה בשיעור יימחקו (גם בעבר). היא לא תופיע ברשימות, בהדפסה ובדוחות של השיעור. להמשיך?"
                              )
                            ) {
                              return;
                            }
                            try {
                              const linkedLessons = [
                                ...new Set(
                                  (activeLesson.linkedLessonIds?.length
                                    ? activeLesson.linkedLessonIds
                                    : [activeLesson.lessonId]
                                  ).filter(Boolean)
                                ),
                              ];
                              const result = await excludeStudentFromLessonAction(
                                student.id,
                                activeLesson.lessonId,
                                activeLesson.date || selectedDate,
                                linkedLessons
                              );
                              if (result && "error" in result && result.error) {
                                setMessage(result.error);
                                return;
                              }
                              setHiddenStudentIds((prev) =>
                                prev.includes(student.id) ? prev : [...prev, student.id]
                              );
                              // Drop her marks from the open draft so the list looks clean before refresh.
                              setDraft((prev) => {
                                const next = { ...prev };
                                for (const key of Object.keys(next)) {
                                  if (key.startsWith(`${student.id}::`)) next[key as DraftKey] = null;
                                }
                                return next;
                              });
                              const n =
                                result && "deletedAttendance" in result
                                  ? Number(result.deletedAttendance ?? 0)
                                  : 0;
                              setMessage(
                                n > 0
                                  ? `השיוך הוסר מהשיעור · נמחקו ${n} סימוני נוכחות`
                                  : "השיוך הוסר מהשיעור · לא נמצאו סימונים למחיקה"
                              );
                              router.refresh();
                            } catch {
                              setMessage("הסרת השיוך נכשלה. נסי שוב.");
                            }
                          }}
                        >
                          הסר שיוך
                        </button>
                      ) : null}
                      {multiHour ? (
                        <>
                          <div className="flex min-w-0 flex-[2] gap-1">
                            {hourMarks.map((h) => (
                              <button
                                key={h.id}
                                type="button"
                                title={`נוכחת · ${h.label}`}
                                onClick={() =>
                                  pickStatus(student.id, h.id, "present", null, { quiet: true })
                                }
                                className={cn(
                                  "min-w-0 flex-1 rounded border text-center",
                                  tightHours
                                    ? "px-0.5 py-0.5 text-[10px] leading-tight"
                                    : midHours
                                      ? "px-1 py-0.5 text-[11px] leading-tight"
                                      : "px-1.5 py-1 font-caption text-caption",
                                  h.status === "present" &&
                                    "border-attendance-present bg-attendance-present/20 text-attendance-present",
                                  h.status === "late" &&
                                    "border-attendance-late bg-attendance-late/30 text-primary",
                                  h.status === "absent" &&
                                    "border-attendance-absent bg-error-container/40 text-on-error-container",
                                  !h.status &&
                                    "border-outline-variant bg-surface-container-lowest text-on-surface-variant"
                                )}
                              >
                                <span className="block truncate">{h.label}</span>
                                <span className="block truncate">
                                  {h.status === "present"
                                    ? "נוכח"
                                    : h.status === "late"
                                      ? "איחור"
                                      : h.status === "absent"
                                        ? "חיסור"
                                        : "—"}
                                </span>
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            onClick={() => openHourChoice(student, "late")}
                            className={cn(
                              "shrink-0 rounded border border-attendance-late bg-attendance-late/15 font-label-md text-primary",
                              tightHours ? "px-1 py-0.5 text-[11px]" : "px-2 py-1 text-caption"
                            )}
                          >
                            איחור
                          </button>
                          <button
                            type="button"
                            onClick={() => openHourChoice(student, "absent")}
                            className={cn(
                              "shrink-0 rounded border border-attendance-absent bg-error-container/25 font-label-md text-on-error-container",
                              tightHours ? "px-1 py-0.5 text-[11px]" : "px-2 py-1 text-caption"
                            )}
                          >
                            חיסור
                          </button>
                        </>
                      ) : (
                        <AttendanceStatusPicker
                          value={draft[k] ?? null}
                          phase={cellPhase[k] ?? "idle"}
                          onPick={(s) => pickStatus(student.id, activeOccurrenceId!, s, reasons[k])}
                        />
                      )}
                      {(multiHour
                        ? hourMarks.some((h) => h.status === "absent" || h.status === "late")
                        : draft[k] === "absent" || draft[k] === "late") && (
                        <AbsenceNoteField
                          value={
                            (multiHour
                              ? reasons[
                                  keyOf(
                                    student.id,
                                    hourMarks.find(
                                      (h) => h.status === "absent" || h.status === "late"
                                    )?.id ?? activeOccurrenceId!
                                  )
                                ]
                              : reasons[k]) ?? null
                          }
                          onCommit={(reason) => {
                            const ids = multiHour
                              ? hourMarks
                                  .filter((h) => h.status === "absent" || h.status === "late")
                                  .map((h) => h.id)
                              : [activeOccurrenceId!];
                            for (const id of ids) void setReason(student.id, id, reason);
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {activeLesson && visibleLessonStudents.length > 0 && (
              <div className="mt-2">
                <AssignStudentToLesson
                  lessonId={activeLesson.lessonId}
                  students={allStudents}
                  defaultStartDate={selectedDate}
                />
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2 border-t border-outline-variant/30 px-3 py-2">
            <button
              type="button"
              onClick={() => navigate(buildParams({ occurrenceId: undefined }))}
              className="rounded-lg border border-outline px-4 py-1.5 font-label-md text-label-md text-primary transition-colors hover:bg-surface-container"
            >
              סגור
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-1 flex h-8 w-28 items-center justify-center rounded-md border border-dashed border-outline-variant/60 bg-surface-container-lowest px-2 text-center font-caption text-caption text-on-surface-variant">
          בחרי שיעור
        </div>
      )}
      </div>

      {activeLesson && (
        <AttendanceBlankSheet
          subject={activeLesson.subject}
          teacherName={activeLesson.teacherName}
          groupLabel={activeLesson.groupLabel}
          date={selectedDate}
          students={lessonStudents}
          printActive={printTarget === "blank"}
        />
      )}
      {lessonPrintRoster && lessonPrintRoster.students.length > 0 ? (
        <AttendanceLessonRosterPrint
          subject={lessonPrintRoster.subject}
          teacherName={lessonPrintRoster.teacherName}
          groupLabel={lessonPrintRoster.groupLabel}
          students={lessonPrintRoster.students}
          printActive={printTarget === "roster"}
        />
      ) : null}

      {undo && (
        <div className="fixed bottom-8 left-8 z-50 flex items-center gap-4 rounded-lg bg-primary px-6 py-4 font-body-md text-body-md text-on-primary shadow-tactile-lg">
          <Icon name="check_circle" className="text-secondary-fixed" />
          <span>נשמר עבור {undo.label}</span>
          <button
            type="button"
            className="font-label-md text-label-md text-secondary-fixed hover:underline"
            onClick={undoLast}
          >
            בטל
          </button>
        </div>
      )}

      <Modal
        open={Boolean(hourChoice)}
        title={hourChoice?.status === "late" ? "איחור" : "חיסור"}
        description={
          hourChoice
            ? `${hourChoice.studentName} · ${formatHebrewDate(selectedDate)} · האם זה לכל המופעים?`
            : undefined
        }
        onClose={() => setHourChoice(null)}
      >
        {hourChoice ? (
          <div className="space-y-3">
            <p className="font-body-sm text-body-sm text-on-surface">
              {hourChoice.status === "late"
                ? "אם האיחור לא היה בכל השעות — הסירי וי מהשעות שלא."
                : "אם החיסור לא היה בכל השעות — הסירי וי מהשעות שלא."}
            </p>
            <ul className="space-y-1">
              {dayHourColumns.map((col) => {
                const checked = hourChoice.selectedIds.includes(col.id);
                const label = formatLessonHours(col.lessonNumber || 1, 1);
                return (
                  <li key={col.id}>
                    <label className="flex items-center gap-2 rounded-md border border-outline-variant/50 px-3 py-2 font-body-md text-body-md">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setHourChoice((prev) => {
                            if (!prev) return prev;
                            const selectedIds = checked
                              ? prev.selectedIds.filter((id) => id !== col.id)
                              : [...prev.selectedIds, col.id];
                            return { ...prev, selectedIds };
                          })
                        }
                      />
                      <span>{label}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setHourChoice(null)}>
                ביטול
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => saveHourChoice(hourChoice.selectedIds)}
              >
                שמרי רק את המסומנות
              </Button>
              <Button
                type="button"
                onClick={() => saveHourChoice(dayHourColumns.map((o) => o.id))}
              >
                כן, לכל המופעים
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>

      <Modal
        open={noteModalOpen && Boolean(activeOccurrenceId || noteOccurrenceId)}
        title="הערה למופע הזה"
        description={
          activeLesson
            ? `${activeLesson.subject} · ${formatHebrewDate(selectedDate)} · רק המפגש הזה`
            : "רק המפגש הזה"
        }
        onClose={() => setNoteModalOpen(false)}
      >
        <div className="space-y-3">
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={5}
            className="w-full rounded-lg border border-outline-variant/60 bg-surface-container-lowest px-3 py-2 font-body-sm text-body-sm text-on-surface focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/30"
            placeholder="נשמרת רק על המפגש הזה. הערה לשיעור הכללי והערת יום־ושעה נשארות בנפרד. מחקי את הטקסט ושמרי כדי להסיר."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setNoteModalOpen(false)}>
              סגור
            </Button>
            <Button
              type="button"
              disabled={noteSaving}
              onClick={async () => {
                const saved = await saveNote();
                if (saved) setNoteModalOpen(false);
              }}
            >
              {noteSaving ? "שומר…" : "שמור"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={lessonNoteModalOpen && Boolean(activeLesson?.lessonId || lessonId)}
        title="הערה לשיעור (כללי)"
        description={
          activeLesson
            ? `${activeLesson.subject} · תופיע בכל המופעים של השיעור הזה`
            : "תופיע בכל המופעים של השיעור"
        }
        onClose={() => setLessonNoteModalOpen(false)}
      >
        <div className="space-y-3">
          <textarea
            value={lessonNote}
            onChange={(e) => setLessonNote(e.target.value)}
            rows={5}
            className="w-full rounded-lg border border-outline-variant/60 bg-surface-container-lowest px-3 py-2 font-body-sm text-body-sm text-on-surface focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/30"
            placeholder="הערה כללית לכל השיעור — לא רק למופע של היום. מחקי את הטקסט ושמרי כדי להסיר."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLessonNoteModalOpen(false)}>
              סגור
            </Button>
            <Button
              type="button"
              disabled={lessonNoteSaving}
              onClick={async () => {
                const saved = await saveLessonNote();
                if (saved) setLessonNoteModalOpen(false);
              }}
            >
              {lessonNoteSaving ? "שומר…" : "שמור"}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        open={slotNoteModalOpen && Boolean(activeSlotHour)}
        title="הערה לכל השיעורים ביום ובשעה"
        description={
          activeLesson
            ? `${formatHebrewDate(selectedDate)} · ${formatLessonHours(activeSlotHour ?? 1, 1)} · כל השיעורים בשעה הזאת, בנפרד מהערת המופע ומהערת השיעור`
            : "כל השיעורים ביום ובשעה הזאת"
        }
        onClose={() => setSlotNoteModalOpen(false)}
      >
        <div className="space-y-3">
          <textarea
            value={slotNote}
            onChange={(e) => setSlotNote(e.target.value)}
            rows={5}
            className="w-full rounded-lg border border-outline-variant/60 bg-surface-container-lowest px-3 py-2 font-body-sm text-body-sm text-on-surface focus:border-secondary focus:outline-none focus:ring-2 focus:ring-secondary/30"
            placeholder="למשל: לא היה שיעור. תופיע בכל השיעורים ביום ובשעה הזאת, גם כשאין נוכחות. הערת השיעור הספציפי נשארת בנפרד. מחקי את הטקסט ושמרי כדי להסיר."
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setSlotNoteModalOpen(false)}>
              סגור
            </Button>
            <Button
              type="button"
              disabled={slotNoteSaving}
              onClick={async () => {
                const saved = await saveSlotNote();
                if (saved) setSlotNoteModalOpen(false);
              }}
            >
              {slotNoteSaving ? "שומר…" : "שמור"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
