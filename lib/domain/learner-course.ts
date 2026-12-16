import type { Course } from "./schemas";

/** 新版学生端按答卷读取试题，避免在首屏和课程刷新数据中附带标准答案。 */
export function learnerCourse(course: Course): Course {
  if (course.schemaVersion !== 6) return course;
  return {
    ...course,
    scenes: course.scenes.map((s) =>
      s.type === "quiz" ? { ...s, summary: "课程测验", content: { type: "quiz", questions: [] } } : s,
    ),
  };
}
