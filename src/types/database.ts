export type AttendanceStatus = "present" | "absent" | "late";
export type OccurrenceStatus = "scheduled" | "completed" | "cancelled";
export type BillingType = "mandatory" | "specialization";
export type RangeType = "annual" | "semester_a" | "semester_b" | "course" | "flexible";
export type AssignmentType = "automatic" | "manual";
export type HolidayKind = "vacation" | "cancelled_studies";

export interface AcademicYear {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
}

export interface Grade {
  id: string;
  academic_year_id: string;
  name: string;
}

export interface Class {
  id: string;
  academic_year_id: string;
  grade_id: string;
  name: string;
}

export interface Track {
  id: string;
  academic_year_id: string;
  name: string;
}

export interface Specialization {
  id: string;
  academic_year_id: string;
  name: string;
}

export interface Subject {
  id: string;
  academic_year_id: string;
  name: string;
}

export interface ActivityRange {
  id: string;
  academic_year_id: string | null;
  name: string;
  start_date: string;
  end_date: string;
  range_type: RangeType;
}

export interface HolidayPeriod {
  id: string;
  academic_year_id: string | null;
  name: string;
  start_date: string;
  end_date: string;
  kind?: HolidayKind;
}

export interface AttendanceRule {
  id: string;
  name: string;
  max_allowed_absence_percent: number;
}

export type AccessRole = "editor" | "viewer" | "read_all";

export interface AppAccessEmail {
  email: string;
  role: AccessRole;
  created_at: string;
}

export interface Student {
  id: string;
  full_name: string;
  first_name: string;
  last_name: string;
  mi: string | null;
  identity_number: string;
  cohort_number: number;
  birth_date: string | null;
  birth_date_hebrew: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  father_phone: string | null;
  mother_phone: string | null;
  student_phone: string | null;
  high_school: string | null;
  chetz_program: boolean;
  is_active: boolean;
  personal_note: string | null;
  created_at: string;
}

export interface StudentAssignment {
  id: string;
  student_id: string;
  academic_year_id: string;
  grade_id: string;
  class_id: string;
  track_id: string;
  specialization_id: string | null;
  secondary_specialization_id: string | null;
  is_psychology: boolean;
  start_date: string;
  end_date: string | null;
  created_at: string;
}

export interface Teacher {
  id: string;
  full_name: string;
  identity_number: string;
  phone: string | null;
  email: string | null;
  is_local: boolean;
  created_at: string;
}

export interface TeacherSourceRecord {
  id: string;
  external_id: string;
  teacher_identity_number: string;
  full_name: string;
  subject: string;
  source_year: string;
  teacher_id: string | null;
  salary_subject: string | null;
  salary_track: string | null;
  salary_grade_year: string | null;
  salary_semester: string | null;
  salary_meetings: number | null;
  payload: Record<string, unknown> | null;
  synced_at: string;
}

export interface TeacherTeachingAssignment {
  id: string;
  teacher_id: string;
  academic_year_id: string;
  subject: string;
  billing_type: BillingType;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
  for_psychology: boolean;
  source_record_id: string | null;
}

export type LessonAudienceKind = "catalog" | "psychology" | "named";

export interface Lesson {
  id: string;
  academic_year_id: string;
  teacher_teaching_assignment_id: string;
  subject_id: string;
  subject: string;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
  billing_type: BillingType;
  for_psychology: boolean;
  audience_kind: LessonAudienceKind | null;
  day_of_week: number;
  lesson_number: number;
  period_count: number;
  repeat_every_weeks: 1 | 2;
  activity_range_id: string;
  attendance_rule_id: string;
  created_at: string;
}

export interface LessonWeeklySlot {
  id: string;
  lesson_id: string;
  day_of_week: number;
  lesson_number: number;
  period_count: number;
}

export interface LessonAudience {
  id: string;
  lesson_id: string;
  grade_id: string | null;
  class_id: string | null;
  track_id: string | null;
  specialization_id: string | null;
}

export interface LessonOccurrence {
  id: string;
  lesson_id: string;
  occurrence_date: string;
  /** Single hour of this meeting. A 3-hour lesson has three rows on the same date. */
  lesson_number: number;
  status: OccurrenceStatus;
  notes: string | null;
  gap_handling: "in_treatment" | "continued" | null;
  /** Added via «הוספת תאריך ידני» — soft-sync must keep these even without marks. */
  is_manual: boolean;
}

export interface AttendancePool {
  id: string;
  academic_year_id: string;
  name: string;
}

export interface AttendancePoolMember {
  pool_id: string;
  lesson_id: string;
}

export interface MakeupExam {
  id: string;
  academic_year_id: string;
  student_id: string;
  lesson_id: string;
  subject_id: string;
  required_exams: number;
  completed_exams: number;
  status: "open" | "done" | "blocked";
  notes: string | null;
  exam_date_id: string | null;
  exam_price_id: string | null;
  created_at: string;
}

export interface MakeupExamDate {
  id: string;
  academic_year_id: string;
  exam_date: string;
  created_at: string;
}

export interface MakeupExamPrice {
  id: string;
  academic_year_id: string;
  amount: number;
  created_at: string;
}

export type ReportPrintNoteKind = "general" | "half_a" | "half_b" | "student" | "custom";

export interface ReportPrintNote {
  id: string;
  label: string;
  body: string;
  kind: ReportPrintNoteKind;
  is_active: boolean;
  sort_order: number;
  created_at: string;
}

export interface AttendanceNote {
  id: string;
  academic_year_id: string;
  student_id: string | null;
  lesson_id: string | null;
  lesson_occurrence_id: string | null;
  /** Shared note for every lesson on this date and lesson hour. */
  slot_date?: string | null;
  slot_lesson_number?: number | null;
  body: string;
  updated_at: string;
}

export interface StudentLessonAssignment {
  id: string;
  student_id: string;
  lesson_id: string;
  assignment_type: AssignmentType;
  start_date: string;
  end_date: string | null;
}

export type AbsenceReason = "illness" | "permission" | "family" | "unexcused";

export interface Attendance {
  id: string;
  student_id: string;
  lesson_occurrence_id: string;
  status: AttendanceStatus;
  reason?: string | null;
}

export interface AttendanceChangeLog {
  id: string;
  attendance_id: string;
  changed_by: string | null;
  old_status: AttendanceStatus | null;
  new_status: AttendanceStatus;
  changed_at: string;
}

export interface Database {
  public: {
    Tables: {
      academic_years: { Row: AcademicYear; Insert: Omit<AcademicYear, "id" | "created_at"> & { id?: string; created_at?: string }; Update: Partial<AcademicYear> };
      grades: { Row: Grade; Insert: Omit<Grade, "id"> & { id?: string }; Update: Partial<Grade> };
      classes: { Row: Class; Insert: Omit<Class, "id"> & { id?: string }; Update: Partial<Class> };
      tracks: { Row: Track; Insert: Omit<Track, "id"> & { id?: string }; Update: Partial<Track> };
      specializations: { Row: Specialization; Insert: Omit<Specialization, "id"> & { id?: string }; Update: Partial<Specialization> };
      subjects: { Row: Subject; Insert: Omit<Subject, "id"> & { id?: string }; Update: Partial<Subject> };
      activity_ranges: { Row: ActivityRange; Insert: Omit<ActivityRange, "id"> & { id?: string }; Update: Partial<ActivityRange> };
      holiday_periods: { Row: HolidayPeriod; Insert: Omit<HolidayPeriod, "id"> & { id?: string }; Update: Partial<HolidayPeriod> };
      attendance_rules: { Row: AttendanceRule; Insert: Omit<AttendanceRule, "id"> & { id?: string }; Update: Partial<AttendanceRule> };
      students: { Row: Student; Insert: Omit<Student, "id" | "created_at"> & { id?: string; created_at?: string }; Update: Partial<Student> };
      student_assignments: { Row: StudentAssignment; Insert: Omit<StudentAssignment, "id" | "created_at"> & { id?: string; created_at?: string }; Update: Partial<StudentAssignment> };
      teachers: { Row: Teacher; Insert: Omit<Teacher, "id" | "created_at"> & { id?: string; created_at?: string }; Update: Partial<Teacher> };
      teacher_source_records: { Row: TeacherSourceRecord; Insert: Omit<TeacherSourceRecord, "id" | "synced_at"> & { id?: string; synced_at?: string }; Update: Partial<TeacherSourceRecord> };
      teacher_teaching_assignments: { Row: TeacherTeachingAssignment; Insert: Omit<TeacherTeachingAssignment, "id"> & { id?: string }; Update: Partial<TeacherTeachingAssignment> };
      lessons: { Row: Lesson; Insert: Omit<Lesson, "id" | "created_at"> & { id?: string; created_at?: string }; Update: Partial<Lesson> };
      lesson_weekly_slots: {
        Row: LessonWeeklySlot;
        Insert: Omit<LessonWeeklySlot, "id"> & { id?: string };
        Update: Partial<LessonWeeklySlot>;
      };
      lesson_audience: { Row: LessonAudience; Insert: Omit<LessonAudience, "id"> & { id?: string }; Update: Partial<LessonAudience> };
      lesson_occurrences: { Row: LessonOccurrence; Insert: Omit<LessonOccurrence, "id"> & { id?: string; gap_handling?: LessonOccurrence["gap_handling"]; is_manual?: boolean }; Update: Partial<LessonOccurrence> };
      student_lesson_assignments: { Row: StudentLessonAssignment; Insert: Omit<StudentLessonAssignment, "id"> & { id?: string }; Update: Partial<StudentLessonAssignment> };
      attendance: { Row: Attendance; Insert: Omit<Attendance, "id"> & { id?: string }; Update: Partial<Attendance> };
      attendance_change_log: { Row: AttendanceChangeLog; Insert: Omit<AttendanceChangeLog, "id" | "changed_at"> & { id?: string; changed_at?: string }; Update: Partial<AttendanceChangeLog> };
      makeup_exams: { Row: MakeupExam; Insert: Omit<MakeupExam, "id" | "created_at" | "exam_date_id" | "exam_price_id"> & { id?: string; created_at?: string; exam_date_id?: string | null; exam_price_id?: string | null }; Update: Partial<MakeupExam> };
      makeup_exam_dates: {
        Row: MakeupExamDate;
        Insert: Omit<MakeupExamDate, "id" | "created_at"> & { id?: string; created_at?: string };
        Update: Partial<MakeupExamDate>;
      };
      makeup_exam_prices: {
        Row: MakeupExamPrice;
        Insert: Omit<MakeupExamPrice, "id" | "created_at"> & { id?: string; created_at?: string };
        Update: Partial<MakeupExamPrice>;
      };
      report_print_notes: {
        Row: ReportPrintNote;
        Insert: Omit<ReportPrintNote, "id" | "created_at"> & { id?: string; created_at?: string };
        Update: Partial<ReportPrintNote>;
      };
      attendance_notes: { Row: AttendanceNote; Insert: Omit<AttendanceNote, "id" | "updated_at"> & { id?: string; updated_at?: string }; Update: Partial<AttendanceNote> };
      attendance_pools: { Row: AttendancePool; Insert: Omit<AttendancePool, "id"> & { id?: string }; Update: Partial<AttendancePool> };
      attendance_pool_members: { Row: AttendancePoolMember; Insert: AttendancePoolMember; Update: Partial<AttendancePoolMember> };
      student_lesson_exclusions: {
        Row: { student_id: string; lesson_id: string; created_at: string };
        Insert: { student_id: string; lesson_id: string; created_at?: string };
        Update: Partial<{ student_id: string; lesson_id: string; created_at: string }>;
      };
    };
  };
}
