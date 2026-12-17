import { useState } from "react";
import { findQuizScene, getCourseAssessmentPlan } from "@/lib/domain/assessment";
import type { Course } from "@/lib/domain/schemas";
import { QuizEditDialog, type RetiredQuestionItem } from "./quiz-edit-dialog";

/** 教师在制作页审核真实答案，学习端只接收裁剪后的题面。 */
export function FinalEditor({
  course,
  onSaved,
}: {
  course: Course;
  onSaved?: (nextCourse: Course) => void;
}) {
  const [open, setOpen] = useState(false);
  const [retired, setRetired] = useState<RetiredQuestionItem[]>([]);
  const scene = findQuizScene(course);
  const plan = getCourseAssessmentPlan(course);
  if (!scene) return null;
  const url = `/api/courses/${course.id}/scenes/${scene.outlineId}/quiz`;

  async function openDialog() {
    setOpen(true);
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) {
        const payload = (await res.json()) as { retired?: RetiredQuestionItem[] };
        setRetired(payload.retired ?? []);
      }
    } catch {
      // 历史旧题仅作补充撤回入口，读取失败不阻塞编辑当前题目。
    }
  }

  return (
    <>
      <button className="btn btn--secondary" type="button" onClick={() => void openDialog()}>
        预览与调题
      </button>
      {open && (
        <QuizEditDialog
          scene={scene}
          kcs={plan?.kcs ?? []}
          points={plan?.points ?? []}
          retired={retired}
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
                confirmQuizUpdate: true,
              }),
            });
            const payload = await res.json();
            if (!res.ok) {
              throw new Error(
                payload.error?.message ?? "请检查重复题目、课程版本或撤回题是否已修正",
              );
            }
            setOpen(false);
            if (onSaved && payload.data?.course) onSaved(payload.data.course);
            else window.location.reload();
          }}
        />
      )}
    </>
  );
}
