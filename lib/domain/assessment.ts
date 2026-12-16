import { z } from "zod";
import type { SceneOutline } from "./schemas";

export const FINAL_COUNTS = [3, 4, 5] as const;
export const PRACTICE_COUNTS = [5, 6, 7, 8] as const;
export const PointSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(160),
  outlineId: z.string().min(1),
});
export type Point = z.infer<typeof PointSchema>;
export const AssessmentPlanSchema = z
  .object({
    points: z.array(PointSchema).min(1).max(35),
    slots: z.array(z.string()).min(3).max(5),
  })
  .superRefine(({ points, slots }, ctx) => {
    const ids = new Set(points.map((p) => p.id));
    if (ids.size !== points.length || slots.some((id) => !ids.has(id))) {
      ctx.addIssue({ code: "custom", message: "请选择本课有效的知识点" });
    }
  });
export const TaskSchema = z.object({
  point: PointSchema,
  action: z.string().min(1).max(40),
  complexity: z.enum(["基础", "进阶", "挑战"]),
  hint: z.string().max(200).optional(),
  reasons: z.array(z.string().max(200)).max(4).optional(),
});
export type QuestionTask = z.infer<typeof TaskSchema>;

/** 交叉选取不同课件的要点，优先覆盖更多教学页，去掉排版指令。 */
export function coursePoints(outlines: SceneOutline[]): Point[] {
  const topics = new Map<string, Point>();
  const pages = outlines.filter((o) => o.type !== "quiz");
  for (let i = 0; i < 5; i++) {
    for (const page of pages) {
      const name = page.keyPoints[i]?.trim();
      if (!name || /^(?:【|\[)(?:图表|表格|chart|table)|^完成.*练习/i.test(name)) continue;
      if (!topics.has(name)) topics.set(name, { id: page.id + ":" + i, name, outlineId: page.id });
    }
  }
  if (!topics.size && pages[0]) return [{ id: pages[0].id, name: pages[0].title, outlineId: pages[0].id }];
  return [...topics.values()];
}

/** 保留教师选过的考点，新增位置按顺序补齐。 */
export function makePlan(points: Point[], count = 4, previous: string[] = []) {
  return {
    points,
    slots: Array.from({ length: count }, (_, i) =>
      points.some((p) => p.id === previous[i]) ? previous[i] : points[i % points.length].id,
    ),
  };
}

/** 把课末分配或专项范围转换为一题一个主考点的任务。 */
export function planTasks(plan: z.infer<typeof AssessmentPlanSchema>): QuestionTask[] {
  const actions = [
    "概念辨析",
    "过程推演",
    "情境应用",
    "误区诊断",
    "条件判断",
    "反向推理",
    "边界分析",
    "综合应用",
  ];
  return plan.slots.map((id, i) => ({
    point: plan.points.find((p) => p.id === id)!,
    action: actions[i],
    complexity: i === 0 ? "基础" : i === plan.slots.length - 1 ? "挑战" : "进阶",
  }));
}
