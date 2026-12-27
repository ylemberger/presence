# מסד נתונים (Supabase)

**שני קבצים בלבד לשימוש יומיומי:**

| קובץ | מתי להריץ |
|------|-----------|
| [`setup_database.sql`](setup_database.sql) | **פרויקט Supabase חדש** — פעם אחת. |
| [`RUN_ME.sql`](RUN_ME.sql) | **מסד קיים** — פעם אחת (או אחרי עדכון סכימה). כולל את כל השינויים החסרים + שדות תלמידה מורחבים. בטוח להרצה חוזרת. |

ריקון כל הנתונים (אופציונלי): [`reset_all_data.sql`](reset_all_data.sql).

### מה להריץ עכשיו (מסד קיים)

| מצב | מה להריץ |
|-----|----------|
| **טווח פעילות גמיש** | [`patches/021_flexible_activity_range.sql`](patches/021_flexible_activity_range.sql) |
| **מפגשים מרובים בשבוע** | [`patches/023_lesson_weekly_slots.sql`](patches/023_lesson_weekly_slots.sql) |
| **שיעורים 1–13 + פעם בשבועיים** | [`patches/024_lesson_number_13_and_fortnightly.sql`](patches/024_lesson_number_13_and_fortnightly.sql) |
| **שעת אחרי צהריים** | [`patches/029_afternoon_lesson.sql`](patches/029_afternoon_lesson.sql) |
| **הערה למופע אחד** | [`patches/030_occurrence_notes.sql`](patches/030_occurrence_notes.sql) |
| **הערה לכל השיעורים ביום ובשעה** | [`patches/035_slot_notes.sql`](patches/035_slot_notes.sql) — נפרדת מהערת המופע. לא מוחקת הערות. |
| **הערת היעדרות חופשית** | [`patches/036_absence_reason_text.sql`](patches/036_absence_reason_text.sql) — בנוסף למחלה / רשות / משפחתי / לא מוצדק. לא מוחק סימונים. |
| **ספירות נוכחות** | [`patches/037_attendance_counts_and_storage.sql`](patches/037_attendance_counts_and_storage.sql) — פונקציית ספירה ואינדקסים. לא נוגע במערכת השכר ולא מוחק נוכחות. |
| **תחזוקת סטטיסטיקות (keepalive)** | [`patches/038_maintain_presence_stats.sql`](patches/038_maintain_presence_stats.sql) — `ANALYZE` בלבד לcron. לא מוחק שורות. |
| **שיעור «תלמידות בשם»** | [`patches/039_lesson_audience_kind.sql`](patches/039_lesson_audience_kind.sql) — `audience_kind` + ניקוי שאריות אוטומטיות. לא מוחק נוכחות. |
| **RLS על כל הטבלאות + טבלאות עתידיות** | [`patches/040_rls_all_tables_and_future.sql`](patches/040_rls_all_tables_and_future.sql) — מפעיל RLS+FORCE, מדיניות לפי `app_access_emails`, וטריגר ל־`CREATE TABLE`. לא מוחק שורות. |
| **הערות להדפסת דוחות** | [`patches/041_report_print_notes.sql`](patches/041_report_print_notes.sql) — טבלת `report_print_notes`. לא מוחק נוכחות. |
| **תאריך ידני לשיעור** | [`patches/042_manual_occurrence.sql`](patches/042_manual_occurrence.sql) — `lesson_occurrences.is_manual` כדי ש־soft-sync לא ימחק תאריכים שנוספו ידנית. |
| **הרשאת עורכת** | [`patches/043_grant_access_shaindi_ylemberger.sql`](patches/043_grant_access_shaindi_ylemberger.sql) — `shaindi.s` ו־`y.lemberger` כ־`editor`. |
| **החזרת shaindi לצופה** | [`patches/045_revoke_editor_shaindi.sql`](patches/045_revoke_editor_shaindi.sql) — `shaindi.s` חזרה ל־`viewer` (בלי כתיבה). |
| **תאריכי ומחירי מבחני השלמה** | [`patches/046_makeup_exam_dates_and_prices.sql`](patches/046_makeup_exam_dates_and_prices.sql) — קטלוג בהגדרות + עמודות בחירה במבחני השלמה. לא מוחק רשומות קיימות. |
| **כרטיס תלמידה לצופה אחת** | [`patches/047_viewer_student_card.sql`](patches/047_viewer_student_card.sql) — `h.babad` נשארת צופה ויכולה לקרוא את נתוני הכרטיס. בלי כתיבה. לא מוחק שורות. |
| **קריאה מהירה של נוכחות** | [`patches/048_faster_attendance_reads.sql`](patches/048_faster_attendance_reads.sql) — שתי פונקציות קריאה בלבד שמקצרות את הטעינה. לא משנה ולא מוחק שורות. |
| **מפגש נוכחות לכל שעה** | [`patches/031_occurrence_per_hour.sql`](patches/031_occurrence_per_hour.sql) — שעה 3 למשך 3 יוצרת מפגשים 3, 4 ו־5. לא מוחק סימונים. |
| **אחרי צהריים — כמה שעות** | [`patches/034_afternoon_multi_hour.sql`](patches/034_afternoon_multi_hour.sql) — משך 3 באחה״צ = מפגשים 14, 15 ו־16. |
| **סנכרון למערכת מבחנים** | [`EXAM_SYNC.md`](EXAM_SYNC.md) — API קריאה בלבד `/api/sync/exam` + סוד משותף (בלי לחשוף מפתחות Supabase). |
| **חסימת מחיקת תלמידות מהאפליקציה** | [`patches/032_forbid_student_delete.sql`](patches/032_forbid_student_delete.sql) — מסיר `DELETE` מ-`authenticated` על `students`. |
| **אינדקסים לקריאת נוכחות (בלי מחיקה)** | [`patches/033_attendance_read_indexes.sql`](patches/033_attendance_read_indexes.sql) — `CREATE INDEX IF NOT EXISTS` + `ANALYZE`. לא מוחק שורות. |
| **טבלת הרשאות + RLS לפי מייל ב-JWT** | [`patches/028_app_access_emails.sql`](patches/028_app_access_emails.sql) — **חובה למסד קיים**. מחליף את 025–027. אחרי ההרצה הוסיפי עורכות מ-Vercel אם חסרות. |
| **שיעור 10** | [`patches/020_lesson_number_10.sql`](patches/020_lesson_number_10.sql) |
| **לוח חופשות/טווחים משותף** | [`patches/019_shared_activity_and_holiday_calendar.sql`](patches/019_shared_activity_and_holiday_calendar.sql) |
| **קיבוץ נוכחות ידני** | [`patches/015_attendance_pools.sql`](patches/015_attendance_pools.sql) |
| **מקצועות (הורה לשיעורים)** | [`patches/014_subjects.sql`](patches/014_subjects.sql) |
| **שכבות מרובות בשיעור** | [`patches/013_lesson_audience_grades.sql`](patches/013_lesson_audience_grades.sql) |
| **רק שדות תלמידה חדשים** | [`patches/010_student_roster_fields.sql`](patches/010_student_roster_fields.sql) |
| **ניקוי ניסוי: תלמידות + שיעורים** (בלי שנים/כיתות/מורות) | [`patches/016_wipe_experimental_lessons_and_students.sql`](patches/016_wipe_experimental_lessons_and_students.sql) |
| **מחיקת כל התלמידות** (בלי seed, בלי שיעורים) | [`patches/012_wipe_all_students.sql`](patches/012_wipe_all_students.sql) |
| **מחיקה + 35 לבדיקת קידום** | [`patches/011_wipe_and_seed_35_promo_test.sql`](patches/011_wipe_and_seed_35_promo_test.sql) |
| **לא בטוחה מה חסר** | כל [`RUN_ME.sql`](RUN_ME.sql) |
| **RLS קריאה בלבד במסד השכר** (פרויקט אחר) | [`salary_read_only_rls.sql`](salary_read_only_rls.sql) — לא על מסד הנוכחות |

קבצי אקסל לדמו (אחרי שיש קטלוג כמו בהנחיות): `demo-import/01-100-students-3-grades.xlsx`, `demo-import/02-35-students-grade-alef.xlsx`.

1. פתחי **Supabase → SQL Editor**.
2. הדביקי והריצי.
3. רענני את האפליקציה.

### למה לא 1000 קבצי patch?

תיקיית `patches/` היא ארכיון היסטורי למתכנתים. **אין צורך להריץ אותם אחד־אחד** — `RUN_ME.sql` מאגד את מה שצריך למסד קיים, ו־`setup_database.sql` הוא המקור לפרויקט חדש.

### לוגיקת תלמידות (אל תשברו)

| באקסל / במסך | איפה במסד |
|---------------|-----------|
| מי, שם פרטי, משפחה, מ.ז., ת.ל., כתובת, עיר, טלפונים, תיכון, תוכנית חץ | `students` (קבוע) |
| כיתה, מסלול, התמחות, פסיכולוגיה, התמחות נוספת | `student_assignments` **לפי שנה** (היסטוריה) |

`full_name` נשמר לחיפוש/תצוגה = שם פרטי + משפחה.

## טבלאות עיקריות

- **שנה:** `academic_years`, `grades`, `classes`, `tracks`, `specializations`
- **לוח מוסדי (כל השנים):** `activity_ranges`, `holiday_periods`
- **תלמידות:** `students`, `student_assignments`, `student_lesson_assignments`
- **מורות:** `teachers`, `teacher_teaching_assignments`, `teacher_source_records`
- **שיעורים:** `subjects`, `lessons`, `lesson_weekly_slots`, `lesson_audience`, `lesson_occurrences`
- **נוכחות:** `attendance`, `attendance_change_log`, `attendance_rules`, `attendance_notes`, `makeup_exams`
