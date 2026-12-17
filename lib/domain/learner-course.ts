import type { Course, Scene, SceneOutline } from "./schemas";
import type { KcSnapshot, Point } from "./assessment";

export type SafePracticeCatalog = {
  mapVersion: string;
  kcs: KcSnapshot[];
  points: Point[];
};

export type LearnerQuizScene = Omit<Extract<Scene, { type: "quiz" }>, "content"> & {
  content: { type: "quiz"; questionCount: number };
};

export type LearnerScene = Exclude<Scene, { type: "quiz" }> | LearnerQuizScene;

export type LearnerOutline = Omit<SceneOutline, "misconceptions" | "assessmentFocus" | "assessmentPlan" | "keyPoints"> & {
  keyPoints?: string[];
  assessmentPlan?: { questionCount: number };
};

export type LearnerCourse = Omit<Course, "outlines" | "scenes"> & {
  outlines: LearnerOutline[];
  scenes: LearnerScene[];
};

/** 学生端仅下发安全可见的目录与测验题量，移除标准答案、解析、干扰项理由、误区与命题说明。 */
export function learnerCourse(course: Course): LearnerCourse {
  return {
    ...course,
    outlines: course.outlines.map((outline) => {
      const { misconceptions, assessmentFocus, assessmentPlan, keyPoints, ...rest } = outline;
      void misconceptions;
      void assessmentFocus;
      if (outline.type === "quiz") {
        return {
          ...rest,
          ...(assessmentPlan ? { assessmentPlan: { questionCount: assessmentPlan.slots.length } } : {}),
        };
      }
      return { ...rest, keyPoints };
    }),
    scenes: course.scenes.map((scene) =>
      scene.type === "quiz"
        ? {
            ...scene,
            summary: "课程测验",
            content: { type: "quiz", questionCount: scene.content.questions.length },
          }
        : scene,
    ),
  };
}
