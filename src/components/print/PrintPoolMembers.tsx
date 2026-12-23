export function PrintPoolMembers({
  members,
}: {
  members: Array<{ lessonId: string; subject: string; teacherName: string }>;
}) {
  if (members.length === 0) return null;
  return (
    <table className="print-pool-members mt-1 hidden w-full print:table">
      <tbody>
        {members.map((member) => (
          <tr key={member.lessonId} data-print-lesson={member.lessonId}>
            <td className="print-pool-subject">{member.subject}</td>
            <td className="print-pool-teacher">{member.teacherName || "—"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
