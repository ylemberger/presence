-- ============================================================
-- תיקון מפגשים שנעלמו אחרי «עריכת שיעור» (העברת מופע למקצוע אחר)
-- ============================================================
-- מה קרה: ההעברה לפעמים העבירה את המפגש לשיעור היעד במסד,
-- אבל במסך הוא נעלם (לא is_manual / לא מוצג ביום הלא-קבוע של היעד).
-- הסימונים עדיין במסד על אותו מפגש.
--
-- מה הרצה הזו עושה:
-- 1) כל מפגש שיש עליו נוכחות → מסומן is_manual=true כדי שיופיע ויישאר.
-- 2) אם scrub של יום חופש ביטל מפגש עם סימונים → פותחים אותו מחדש.
-- לא מוחק תלמידות, לא מוחק סימונים, בטוח להריץ שוב.
--
-- אחרי ההרצה: חפשי בשיעור היעד (המקצוע שהמורה באמת לימדה) לפי התאריך.
-- דורש גם 042 אם עדיין לא הורץ.

alter table lesson_occurrences
  add column if not exists is_manual boolean not null default false;

-- 1) מפגשים עם סימוני נוכחות — להציג ולהגן מפני soft-sync
update lesson_occurrences o
set is_manual = true
where coalesce(o.is_manual, false) = false
  and exists (
    select 1 from attendance a where a.lesson_occurrence_id = o.id
  );

-- 2) מפגש עם סימונים שבוטל ביום חופש — להחזיר ללוח
update lesson_occurrences o
set
  status = 'scheduled',
  is_manual = true,
  gap_handling = null
where o.status = 'cancelled'
  and exists (
    select 1 from attendance a where a.lesson_occurrence_id = o.id
  )
  and exists (
    select 1
    from holiday_periods h
    where o.occurrence_date between h.start_date and h.end_date
  );

-- סיכום מספרי בלבד (בלי שמות):
select
  (select count(*) from lesson_occurrences where is_manual) as manual_meetings,
  (select count(*) from lesson_occurrences o
     where o.is_manual
       and exists (select 1 from attendance a where a.lesson_occurrence_id = o.id)
  ) as manual_with_marks;
