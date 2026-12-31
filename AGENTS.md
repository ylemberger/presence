# AGENTS.md — כללי פיתוח למערכת נוכחות סמינר

## עקרונות ליבה (אסור לשבור)

1. **תלמידות (`students`)** — ישות קבועה. לעולם לא למחוק פיזית. רק `is_active = false`. אין כפתור/פעולת מחיקה באפליקציה. ל-`authenticated` אין הרשאת `DELETE` על `students`.
2. **היסטוריה (`student_assignments`)** — כל שיבוץ עם `start_date`/`end_date`. העברה/קידום = סגירת שיבוץ ישן (יום לפני) + פתיחת חדש. כיתה/מסלול/התמחות תמיד לפי השיבוץ של השנה שנבחרה. חריג מפורש: «שבצי מתחילת השנה» מוחק רק את שיבוצי השנה הפעילה של אותה תלמידה וכותב שיבוץ אחד מתחילת השנה. פירוט: [`.cursor/rules/year-start-placement-rewrite.mdc`](.cursor/rules/year-start-placement-rewrite.mdc).
3. **שנים אקדמיות** — עצמאיות. החלפת שנה פעילה (`is_active`) לא משנה נתונים היסטוריים.
4. **קידום שנה** — א→ב (כיתה יג→יד), ב→ג (כולן לכיתה `שנה ג`), ג→ארכיון. בשכבה ג לא מציגים מסלול, התמחות או «חץ», ולא משייכים אוטומטית לשיעורי מסלול/התמחות. פירוט: [`.cursor/rules/year-promotion.mdc`](.cursor/rules/year-promotion.mdc).
5. **שיעורים** — `lessons` = תבנית, `lesson_occurrences` = מופע. ביטול רק ברמת מופע. מחיקה מרוכזת: [`.cursor/rules/bulk-lesson-delete.mdc`](.cursor/rules/bulk-lesson-delete.mdc).
6. **סנכרון מורות** — ממערכת השכר **קריאה בלבד** (ראי [`.cursor/rules/salary-system-read-only.mdc`](.cursor/rules/salary-system-read-only.mdc)). כתיבה רק ל-`teachers` / `teacher_source_records` בנוכחות. לא לדרוס `teachers.is_local = true` או שדות מקומיים.
   **כל שנה מחדש מהשכר** — לא מעתיקים מורות/שיבוצי שכר/שיבוצי הוראה מהשנה שעברה. קידום שנה מקדם רק תלמידות.

## מסד נתונים

- **סכימה מלאה:** [`supabase/setup_database.sql`](supabase/setup_database.sql) — קובץ יחיד לפרויקט חדש.
- **שינוי סכימה:** עדכן את `setup_database.sql` + הוסף patch ב-`supabase/patches/` למסד קיים (ראי [`supabase/README.md`](supabase/README.md)).
- **RLS:** כל הטבלאות — רק מי שב-`app_access_emails`. אין גישה לאנונימי. מייל מ-JWT בלבד.
- **כרטיס תלמידה לצופה אחת:** `h.babad` נשארת צופה, ויכולה לפתוח כרטיס בקריאה בלבד. שאר הצופות נשארות ברשימה. פירוט: [`.cursor/rules/viewer-student-card.mdc`](.cursor/rules/viewer-student-card.mdc).
- **טריגרים קיימים:** ביקורת נוכחות, מניעת חפיפת שיבוצים, שנה פעילה יחידה.
- **מחיקה:** ב-UI — בדיקת הפניות לפני מחיקה. CASCADE רק לפעולות על-שנה.

## נוכחות

- סטטוסים: `present` / `absent` / `late` (עברית: נוכחת / נעדרה / איחור).
- **הערת היעדרות/איחור:** אותו שדה בחיסור ובאיחור — מחלה / רשות / משפחתי / לא מוצדק או טקסט חופשי (עד 200 תווים) ב-`attendance.reason`. פירוט: [`.cursor/rules/absence-note-free-text.mdc`](.cursor/rules/absence-note-free-text.mdc).
- **איחור:** כל שני איחורים = חיסור אחד. איחור בודד שנשאר בסוף נספר כנוכחות.
- **יחידת חישוב:** כל שיעור לבד, אלא אם קיבוץ ידני ב-`attendance_pools` (לא לפי שם מקצוע). אפשר לקבץ גם שיעורים של קהלים שונים, למשל פעילות של כל הסמינר עם פעילות של כיתה אחת. פירוט: [`.cursor/rules/pool-different-audiences.mdc`](.cursor/rules/pool-different-audiences.mdc).
- **קיבוץ בדוח ובכרטיס:** כל שיעור בקיבוץ בשורה נפרדת, ואחריהן שורת סיכום של הנוכחות המחוברת. פירוט: [`.cursor/rules/pool-report-rows.mdc`](.cursor/rules/pool-report-rows.mdc).
- **קיבוץ בהדפסה:** בדוח רגיל שיעור אחד עם הצירופים בפנים; בדוח מפורט כל תאריך עם מורה ושיעור. פירוט: [`.cursor/rules/report-print-pooled-lessons.mdc`](.cursor/rules/report-print-pooled-lessons.mdc).
- **אחוז קיבוץ:** בשיעור בודד מתוך קיבוץ אין אחוז ואין מבחן נפרדים. ההחלטה רק בשורת הסיכום. פירוט: [`.cursor/rules/pool-member-no-separate-percent.mdc`](.cursor/rules/pool-member-no-separate-percent.mdc).
- **משך:** `period_count` הוא מספר מפגשי נוכחות נפרדים באותו יום, שעה אחרי שעה. שעה 3 למשך 3 = מפגשים בשעות 3, 4 ו־5, לא מפגש אחד. «אחרי צהריים» גם כן: משך 3 = מפגשים 14, 15 ו־16. פירוט: [`.cursor/rules/lesson-hour-meetings.mdc`](.cursor/rules/lesson-hour-meetings.mdc).
- **עריכת שיעור עם נוכחות:** מותר לערוך שם, מורה, כלל נוכחות, **קהל יעד** (עם אזהרה; סימונים נשארים; שיוכים שלא מתאימים נסגרים), טווח ויום, ולהוסיף יום או שעות לאותו שיעור. אי אפשר לשנות שעת התחלה או להסיר מפגש שכבר סומן. שעה חדשה ביום שסומן מקבלת עותק של הסימון. טווח חדש חייב לכלול כל מפגש שסומן. איפוס מפורש («אפסי מפגש זה» / «אפסי נוכחות של כל המפגשים») מוחק סימונים בלי למחוק את השיעור. פירוט: [`.cursor/rules/lesson-edit-with-attendance.mdc`](.cursor/rules/lesson-edit-with-attendance.mdc).
- **ביטול / החזרת יום:** ליד «בטל שיעור זה» יש «בטל את כל היום»; ליד «החזר שיעור זה» יש «החזר את כל היום». סימונים נשארים. פירוט: [`.cursor/rules/restore-cancel-day.mdc`](.cursor/rules/restore-cancel-day.mdc).
- **שיוך לשיעור אחר:** מותר לשייך תלמידה לשיעור שאינו של הכיתה או ההתמחות שלה, אחרי אזהרה ו«שמרי בכל זאת». שיוך חופף לאותו שיעור לא נשמר שוב. «הסר שיוך» מוחק גם את סימוני הנוכחות שלה בשיעור (אחרי אזהרה). העברת שיבוץ מתאריך מסוים מוחקת סימונים בשיעורים אוטומטיים שנסגרו מתאריך זה ואילך. שיוך ידני לא נסגר בהעברה. שגיאות בעברית. פירוט: [`.cursor/rules/manual-lesson-assignment.mdc`](.cursor/rules/manual-lesson-assignment.mdc).
- **העברת מופע לשיעור אחר:** «עריכת שיעור» במסך הנוכחות מעבירה מופע אחד (לא את התבנית) לשיעור יעד. הסימונים נשארים ונספרים ליעד. מפגש ריק ביעד באותה שעה מוחלף; מפגש עם סימונים ביעד חוסם. המופע מסומן `is_manual`. פירוט: [`.cursor/rules/occurrence-reassign-lesson.mdc`](.cursor/rules/occurrence-reassign-lesson.mdc).
- **מופעים לפי שנת לימודים:** חיפוש שיעור מציג אלול–אב של השנה הנוכחית (חתוך לטווח הפעילות), לא שנה שעברה — ורק תאריכים שמתאימים ליום/שעה של השיעור (כמו בלוח). יצירה/עריכה/פיצול ממלאים מופעים מתחילת טווח הפעילות. אם הרשימה ריקה — מילוי חד־פעמי; אם יש מופעים לא תואמים — soft-sync עם שמירת סימונים ואז סינון לתצוגה. פירוט: [`.cursor/rules/lesson-occurrences-from-range-start.mdc`](.cursor/rules/lesson-occurrences-from-range-start.mdc).
- **הוספת תאריך ידני:** יוצרת מפגשים עם `is_manual = true`; soft-sync לא מוחק אותם גם בלי סימון. גם ביום חופשה/ביטול לימודים — מפגש ידני נשאר וניתן למלא נוכחות (האוטומטיים כן יורדים). אחרי הוספה נשארים בשיעור (`lessonId` + תאריך). פירוט: [`.cursor/rules/manual-occurrence-date.mdc`](.cursor/rules/manual-occurrence-date.mdc).
- **העברה ליום אחר עם הנוכחות:** «העבירי ליום אחר» במסך הנוכחות, ושינוי יום בעריכת שיעור, מעבירים את המפגשים עם הסימונים. פירוט: [`.cursor/rules/move-lesson-with-attendance.mdc`](.cursor/rules/move-lesson-with-attendance.mdc).
- **כמה שיעורים ביום ידני:** באותה חלונית אפשר לבחור כמה שיעורים יהיו רק באותו תאריך, בלי לשנות את שאר הימים. פירוט: [`.cursor/rules/manual-occurrence-count.mdc`](.cursor/rules/manual-occurrence-count.mdc).
- **סימון:** אין חלונית ואין באנר על שיעורים בלי נוכחות. אפשר לסמן את המופע הנוכחי בלי תזכורת על מופע קודם. לא חוסמים שמירה, ולא סורקים את כל השנה בשביל התראה בכל דף.
- **השלמה והערות:** מורה + תלמידה מציגות את כל שיעורי המורה, וכפתור מסמן נוכחת מתחילת השנה בלי לדרוס סימון ובלי לפתוח שיעור שהשיוך הוסר ממנו. שלוש הערות נפרדות: מופע, שיעור כללי (`lesson_id`), ויום+שעה. פירוט: [`.cursor/rules/attendance-backfill-and-slot-note.mdc`](.cursor/rules/attendance-backfill-and-slot-note.mdc).
- **סינון נוכחות לפי תלמידה:** מופיעים רק שיעורים שהשיוך שלה אליהם נשמר ברשימת הנוכחות. סימון יום מלא ו«הכל נוכח» לא נוגעים בשיעור של כיתה אחרת. פירוט: [`.cursor/rules/attendance-student-filter-own-lessons.mdc`](.cursor/rules/attendance-student-filter-own-lessons.mdc).
- מכנה לאחוז היעדרות: רק מופעים **שסומנו** (`present`/`absent`/`late`) בתוקף שיבוץ + שיוך שיעור. מופע בלי סימון לא נכנס לחישוב. פירוט: [`.cursor/rules/absence-percent-marked-only.mdc`](.cursor/rules/absence-percent-marked-only.mdc).
- מבחני השלמה לפי אחוז מוחלט: מעל 20%→מבחן 1, מעל 40%→שניים, מעל 60%→חסומה / פנייה להנהלה.
- **תאריך ומחיר במבחני השלמה:** בהגדרות ממלאים רשימת תאריכים ורשימת מחירים; במסך המבחנים בוחרים מהרשימות. פירוט: [`.cursor/rules/makeup-exam-date-price.mdc`](.cursor/rules/makeup-exam-date-price.mdc).
- **מסך מבחני השלמה:** רשימת כל הבנות עם מעל 60%, יצירה לפי שיעורי התלמידה, מחיקת מבחן, ייצוא אקסל לתשלומים. פירוט: [`.cursor/rules/makeup-screen.mdc`](.cursor/rules/makeup-screen.mdc).
- **סינון רשימת מבחני השלמה:** לפי השלמה, תלמידה ושיעור. פירוט: [`.cursor/rules/makeup-list-filters.mdc`](.cursor/rules/makeup-list-filters.mdc).
- **יצירה ומחיקה במבחני השלמה:** רק שיעורים בעייתיים, תאריך מההגדרות, ואימות שהמחיקה באמת ירדה. פירוט: [`.cursor/rules/makeup-create-delete-verify.mdc`](.cursor/rules/makeup-create-delete-verify.mdc).
- **יצירה לתלמידה ולכיתה:** נדרש מול הושלם, «עדכון» שומר שורה קיימת, יצירה לכל הכיתה ולכל מבחני התלמידה. פירוט: [`.cursor/rules/makeup-class-bulk-create.mdc`](.cursor/rules/makeup-class-bulk-create.mdc).
- **מהירות קריאה:** מבחני השלמה ודוחות לא טוענים את כל הנוכחות בלי סינון; הסיידבר לא מרנדר מראש את כל הדפים. פירוט: [`.cursor/rules/app-speed-reads.mdc`](.cursor/rules/app-speed-reads.mdc).
- **זירוז קריאה בלי לפגוע בנתונים:** בלי prefetch לדוחות, מבחני השלמה ושיעורים; דוח מסונן שולף רק את השיעורים שבסינון; שיבוצים בדפדוף; כיסוי שיוך גם ברשימת היום. פירוט: [`.cursor/rules/speed-read-scope.mdc`](.cursor/rules/speed-read-scope.mdc).
- **חיסכון בזמן השרת:** קישורים בלי טעינה מראש, פחות פניות למסד, ופונקציות קריאה בלבד עם חזרה לדרך הרגילה. פירוט: [`.cursor/rules/vercel-usage-reads.mdc`](.cursor/rules/vercel-usage-reads.mdc).
- **שיבוץ מתחילת השנה:** ליד ההעברה הרגילה אפשר לשבץ תלמידה מחדש מתחילת השנה. נמחקים רק שיבוצי השנה הפעילה שלה, אחרי אזהרה. פירוט: [`.cursor/rules/year-start-placement-rewrite.mdc`](.cursor/rules/year-start-placement-rewrite.mdc).
- **ניקוי שיוכים מתחילת השנה:** «שבצי מתחילת השנה» נמצא מתחת ל«בצע העברה» ומוחק גם שיוכי שיעור אוטומטיים ישנים שלא מתאימים. פירוט: [`.cursor/rules/year-start-placement-lesson-cleanup.mdc`](.cursor/rules/year-start-placement-lesson-cleanup.mdc).
- **חזרה לדוחות:** כרטיס תלמידה שנפתח מהדוחות חוזר לאותו דוח, ו«הדפסת דוח» נראה ככפתור. פירוט: [`.cursor/rules/report-back-and-print-button.mdc`](.cursor/rules/report-back-and-print-button.mdc).
- **הדפסה עם סינון משורה:** «הדפסה עם סינון» בשורת תלמידה פותח את חלונית ההדפסה למעלה עבור אותה תלמידה. פירוט: [`.cursor/rules/report-row-filtered-print.mdc`](.cursor/rules/report-row-filtered-print.mdc).
- **הדפסת דוחות:** שולי צד צרים. שם שיעור בלי יום/שעה, עם שם מורה. בכרטיס תלמידה אפשר לבחור אם להדפיס הערה אישית. פירוט: [`.cursor/rules/reports-print.mdc`](.cursor/rules/reports-print.mdc).
- **עיצוב הדפסה:** טבלה ברורה ברוחב הדף, קיבוץ עם צירופים מיושרים, שוליים צרים. פירוט: [`.cursor/rules/print-design.mdc`](.cursor/rules/print-design.mdc) ו-[`.cursor/skills/print-design/SKILL.md`](.cursor/skills/print-design/SKILL.md).
- **דוח רגיל מודפס:** לוגו גדול יותר, הערה בלי המילה «הערה», קיבוץ בלי שם מורה, אחוז וסטטוס כתא טבלה. דוח מפורט לפי שם שיעור ואז תאריך. פירוט: [`.cursor/rules/report-print-regular-layout.mdc`](.cursor/rules/report-print-regular-layout.mdc).
- **הסתרת שיעורים בהדפסה:** לפני הדפסת דוח אפשר להסיר שיעורים מהדף המודפס. במסך הם נשארים. פירוט: [`.cursor/rules/report-print-hide-lessons.mdc`](.cursor/rules/report-print-hide-lessons.mdc).
- **דוח מפורט והדפסה משורה:** דוח מפורט רק לחיסורים ואיחורים עם תאריכים, כפתור הסתר לשיעור/מקצוע נבחר, וכפתורי הדפסה בשורת תלמידה בלי הערה אישית. פירוט: [`.cursor/rules/report-print-detail-and-row-buttons.mdc`](.cursor/rules/report-print-detail-and-row-buttons.mdc).
- **שורה בדוח:** במקום «דוח נוכחות» יש «דוח מפורט», ולידו «הערה הדפסה» מההגדרות. פירוט: [`.cursor/rules/report-row-detail-and-print-note.mdc`](.cursor/rules/report-row-detail-and-print-note.mdc).
- **הסתרת פרטים בדוח:** בחירה אחת בחוץ חלה על כל התלמידות בסינון, ונשארת גם בהדפסה של כל תלמידה אחר כך. פירוט: [`.cursor/rules/report-shared-detail-hide.mdc`](.cursor/rules/report-shared-detail-hide.mdc).
- **דוח מפורט משורה:** אותו דוח מפורט שבתוך ההדפסה, רק לתלמידה של השורה, מהנתונים שכבר נטענו. פירוט: [`.cursor/rules/report-row-detail-same-as-inside.mdc`](.cursor/rules/report-row-detail-same-as-inside.mdc).
- **טבלת דוח מפורט:** ההדפסה היא טבלה של שיעור, מורה, תאריך וסטטוס, על עמודים רגילים. פירוט: [`.cursor/rules/report-detail-print-table.mdc`](.cursor/rules/report-detail-print-table.mdc).
- **דוח לתלמידה:** בראש ההדפסה לא מופיע כמה תלמידות יש. פירוט: [`.cursor/rules/report-student-print-no-count.mdc`](.cursor/rules/report-student-print-no-count.mdc).
- **הדפסה מהשורה:** נשארים בדוחות, בלי קפיצה לנוכחות. פירוט: [`.cursor/rules/report-print-stays-on-reports.mdc`](.cursor/rules/report-print-stays-on-reports.mdc).
- **מסגרת הדפסה:** כרטיס התלמידה להדפסה מהשורה נטען רק מאותו אתר. פירוט: [`.cursor/rules/report-print-same-origin-frame.mdc`](.cursor/rules/report-print-same-origin-frame.mdc).
- **הדפסת דוח רגיל מהשורה:** המסגרת נשארת על המסך עד שחלון ההדפסה נפתח. פירוט: [`.cursor/rules/report-row-print-visible-frame.mdc`](.cursor/rules/report-row-print-visible-frame.mdc).
- **הערה אישית בכרטיס:** בהדפסת כרטיס תלמידה ברירת המחדל בלי ההערה האישית, עם כפתור להדליק. פירוט: [`.cursor/rules/student-card-print-personal-note.mdc`](.cursor/rules/student-card-print-personal-note.mdc).
- **שיעורים חסומים בהדפסה:** בהדפסת הדוח של כל תלמידה מופיעה טבלה של השיעורים שבהם היא חסומה. פירוט: [`.cursor/rules/student-print-blocked-lessons.mdc`](.cursor/rules/student-print-blocked-lessons.mdc).
- **סינון לפי הערה ואחוז ידני:** ברשימת התלמידות אפשר לסנן לפי הערה אישית, ובכרטיס «סדר ל־» מקבל אחוז ידני עד 100. פירוט: [`.cursor/rules/students-note-filter-and-custom-attendance-target.mdc`](.cursor/rules/students-note-filter-and-custom-attendance-target.mdc).
- **מבחן של שיעור מוסתר:** שיעור שהוסתר מההדפסה מסתיר גם את דרישת מבחן ההשלמה שלו, כולל בקיבוץ. פירוט: [`.cursor/rules/print-hidden-lesson-hides-makeup.mdc`](.cursor/rules/print-hidden-lesson-hides-makeup.mdc).
- **סימון יום מלא לתלמידה:** רק בשיעורים שהיא משויכת אליהם, גם בסינון מורה + תלמידה, עם שאלה מתאימה. פירוט: [`.cursor/rules/attendance-whole-day-assigned-only.mdc`](.cursor/rules/attendance-whole-day-assigned-only.mdc).
- **דוח חסימה:** במבחני השלמה יש דוח מתעדכן של כל מי שנשארו לה השלמות מעל 20%, עם סינון וחלוקה. פירוט: [`.cursor/rules/makeup-blocking-report.mdc`](.cursor/rules/makeup-blocking-report.mdc).
- כל שינוי נרשם ב-`attendance_change_log` (טריגר DB).

## קוד

- ממשק: **עברית + RTL** (`dir="rtl"`, `lang="he"`).
- Server Actions ב-`src/app/(dashboard)/actions.ts` לכתיבה.
- טיפוסים ב-`src/types/database.ts` — עדכן יחד עם מיגרציה.
- רכיבי UI משותפים ב-`src/components/ui/`.
- **יציבות UI:** שינוי עיצוב/חלון לא ישבור זרימות קיימות (יצירה/עריכה/סגירה). פירוט: [`.cursor/rules/ui-stability.mdc`](.cursor/rules/ui-stability.mdc).
- **כמה חלונות:** אפשר להשאיר כמה מסכים פתוחים יחד בלשוניות. פירוט: [`.cursor/rules/workspace-windows.mdc`](.cursor/rules/workspace-windows.mdc).
- **לא להסיר קיים:** אופציה/כלל חדשים מתווספים ליד הישנים, לא במקומם. כפתור שעבד חייב להישאר אחרי תוספת. פירוט: [`.cursor/rules/dont-remove-existing-actions.mdc`](.cursor/rules/dont-remove-existing-actions.mdc).
- **מהירות בלי לפספס שמירה:** מקצרים קריאה (רשימות, סינון). כתיבה למסד נשארת מלאה — `await`, בדיקת `error`, ספירת שורות. פירוט: [`.cursor/rules/speed-without-skipping-saves.mdc`](.cursor/rules/speed-without-skipping-saves.mdc) ו-[`.cursor/rules/complete-db-writes.mdc`](.cursor/rules/complete-db-writes.mdc).

## לפני שינוי

1. האם זה משפיע על נתונים היסטוריים? אם כן — אל תדרוס, הוסף רשומה חדשה.
2. האם נדרש שינוי סכימה? אם כן — עדכן `setup_database.sql` + patch ב-`supabase/patches/`, ואל תערוך ידנית טבלאות בפרודקשן.
3. האם יש RLS/policy? שמור על `app_access_emails` + JWT email בלבד. אין גישה לאנונימי.

## פריסה

- **העלאה לגיטאב:** אחרי כל שינוי שהושלם ונבדק מעלים ל־GitHub בלי לשאול. פירוט: [`.cursor/rules/auto-push-github.mdc`](.cursor/rules/auto-push-github.mdc).

- `.env.local` (נוכחות): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
- `.env.local` (שכר, קריאה בלבד): `SALARY_SUPABASE_URL`, `SALARY_SUPABASE_ANON_KEY` — מ-Supabase של השכר → Settings → API (anon, בלי `NEXT_PUBLIC_`).
- הרץ `setup_database.sql` ב-Supabase SQL Editor לפני שימוש ראשון.
