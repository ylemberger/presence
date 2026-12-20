"use client";

import { DeleteButton } from "@/components/ui/DeleteButton";
import { deleteMakeupExamAction } from "../actions";

export function MakeupDeleteButton({
  examId,
  studentName,
  completed,
}: {
  examId: string;
  studentName: string;
  completed: boolean;
}) {
  const extra = completed
    ? " המבחן כבר סומן כהושלם, והרשומה תימחק בכל זאת."
    : "";
  return (
    <DeleteButton
      label="מחק"
      confirmMessage={`למחוק את מבחן ההשלמה של ${studentName}? השורה תרד מהרשימה.${extra} התלמידה, השיעור והנוכחות לא יימחקו.`}
      onDelete={() => deleteMakeupExamAction(examId)}
    />
  );
}
