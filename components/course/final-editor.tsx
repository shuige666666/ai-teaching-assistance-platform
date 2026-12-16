import { useState } from "react";
import type { Course } from "@/lib/domain/schemas";
import { QuizEditDialog } from "./quiz-edit-dialog";

/** 教师在制作页审核真实答案，学习端只接收裁剪后的题面。 */
export function FinalEditor({ course }: { course: Course }) {
  const [open, setOpen] = useState(false);
  const scene = course.scenes.at(-1);
  if (course.schemaVersion !== 6 || scene?.type !== "quiz") return null;
  const url = `/api/courses/${course.id}/scenes/${scene.outlineId}/quiz`;
  return (
    <>
      <button className="btn btn--secondary" type="button" onClick={() => setOpen(true)}>
        预览与调题
      </button>
      {open && (
        <QuizEditDialog
          scene={scene}
          sources={course.outlines.map(({ id, order, title }) => ({ id, order, title }))}
          onClose={() => setOpen(false)}
          onReplace={async (index) => {
            const res = await fetch(url, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ index, revision: course.revision }),
            });
            if (!res.ok) throw new Error("换题未通过，请检查课程版本或重试");
            return (await res.json()).question;
          }}
          onSave={async (questions, withdrawQuestionIds) => {
            const res = await fetch(url, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                questions,
                withdrawQuestionIds,
                expectedRevision: course.revision,
                confirmQuizAttemptDeletion: true,
              }),
            });
            if (!res.ok)
              throw new Error(
                (await res.json()).error?.message ?? "请检查重复题目、课程版本或撤回题是否已修正",
              );
            window.location.reload();
          }}
        />
      )}
    </>
  );
}
