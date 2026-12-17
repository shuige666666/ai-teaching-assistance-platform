import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Course, Scene, SceneOutline } from "./schemas";

export const FINAL_COUNTS = [3, 4, 5] as const;
export const PRACTICE_COUNTS = [5, 6, 7, 8] as const;

export const KcStatusSchema = z.enum(["confirmed", "provisional"]);
export type KcStatus = z.infer<typeof KcStatusSchema>;

export const KcSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(240).optional(),
  status: KcStatusSchema,
}).strict();
export type KnowledgeComponent = z.infer<typeof KcSchema>;

export const KcSnapshotSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  status: KcStatusSchema,
}).strict();
export type KcSnapshot = z.infer<typeof KcSnapshotSchema>;

export const PointSchema = z.object({
  id: z.string().min(1),
  kcId: z.string().min(1),
  name: z.string().trim().min(1).max(160),
  outlineId: z.string().min(1),
}).strict();
export type Point = z.infer<typeof PointSchema>;

export const AssessmentPlanSchema = z
  .object({
    mapVersion: z.string().min(1),
    kcs: z.array(KcSchema).min(1).max(12),
    points: z.array(PointSchema).min(1).max(35),
    slots: z.array(z.string().min(1)).min(3).max(5),
  })
  .strict()
  .superRefine(({ kcs, points, slots }, ctx) => {
    const kcIds = new Set(kcs.map((k) => k.id));
    if (kcIds.size !== kcs.length) {
      ctx.addIssue({ code: "custom", path: ["kcs"], message: "知识点 ID 必须唯一" });
    }
    const kcNames = new Set(kcs.map((k) => k.name.trim().toLocaleLowerCase("zh-CN")));
    if (kcNames.size !== kcs.length) {
      ctx.addIssue({ code: "custom", path: ["kcs"], message: "同一门课的知识点名称不能重复" });
    }
    const pointIds = new Set(points.map((p) => p.id));
    if (pointIds.size !== points.length) {
      ctx.addIssue({ code: "custom", path: ["points"], message: "考点 ID 必须唯一" });
    }
    const coveredKcs = new Set<string>();
    for (const point of points) {
      if (!kcIds.has(point.kcId)) {
        ctx.addIssue({ code: "custom", path: ["points"], message: "考点必须归属本课有效的知识点" });
      } else {
        coveredKcs.add(point.kcId);
      }
    }
    if (coveredKcs.size !== kcs.length) {
      ctx.addIssue({ code: "custom", path: ["kcs"], message: "每个知识点至少需要一个细分考点" });
    }
    if (slots.some((id) => !pointIds.has(id))) {
      ctx.addIssue({ code: "custom", path: ["slots"], message: "末测题位必须选择本课有效的考点" });
    }
  });
export type AssessmentPlan = z.infer<typeof AssessmentPlanSchema>;

export const TaskSchema = z
  .object({
    mapVersion: z.string().min(1),
    kc: KcSnapshotSchema,
    point: PointSchema,
    action: z.string().min(1).max(40),
    complexity: z.enum(["基础", "进阶", "挑战"]),
    hint: z.string().max(200).optional(),
    reasons: z.array(z.string().max(200)).max(4).optional(),
  })
  .strict()
  .superRefine((task, ctx) => {
    if (task.kc.id !== task.point.kcId) {
      ctx.addIssue({ code: "custom", path: ["kc"], message: "题目任务主知识点必须与考点归属一致" });
    }
  });
export type QuestionTask = z.infer<typeof TaskSchema>;

export const PracticeScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all") }).strict(),
  z.object({
    kind: z.literal("kcs"),
    ids: z.array(z.string().min(1)).min(1).max(12),
    preferPointIds: z.array(z.string().min(1)).max(35).optional(),
  }).strict(),
  z.object({
    kind: z.literal("points"),
    ids: z.array(z.string().min(1)).min(1).max(35),
  }).strict(),
]);
export type PracticeScope = z.infer<typeof PracticeScopeSchema>;

const TASK_ACTIONS = [
  "概念辨析",
  "过程推演",
  "情境应用",
  "误区诊断",
  "条件判断",
  "反向推理",
  "边界分析",
  "综合应用",
] as const;

export function findQuizOutline(outlines: readonly SceneOutline[]): SceneOutline | undefined {
  return outlines.find((outline) => outline.type === "quiz");
}

export function findQuizScene(course: Pick<Course, "scenes">): Extract<Scene, { type: "quiz" }> | undefined {
  const scene = course.scenes.find((item) => item.type === "quiz");
  return scene?.type === "quiz" ? scene : undefined;
}

export function getCourseAssessmentPlan(course: Pick<Course, "outlines">): AssessmentPlan | undefined {
  return findQuizOutline(course.outlines)?.assessmentPlan;
}

export function isNoisePointName(name: string): boolean {
  const trimmed = name.trim();
  return !trimmed || /^(?:【|\[)(?:图表|表格|chart|table)|^完成.*练习/i.test(trimmed);
}

/** 保留合法已有题位，空位按轮流覆盖未覆盖 KC 再覆盖未覆盖考点补齐。 */
export function makePlanSlots(
  kcs: readonly KnowledgeComponent[],
  points: readonly Point[],
  count = 4,
  previous: readonly string[] = [],
): string[] {
  const pointById = new Map(points.map((point) => [point.id, point]));
  const slots: Array<string | undefined> = Array.from({ length: count }, (_, i) => {
    const id = previous[i];
    return id && pointById.has(id) ? id : undefined;
  });

  const usedPointCounts = new Map<string, number>();
  const usedKcCounts = new Map<string, number>();
  for (const id of slots) {
    if (!id) continue;
    const pt = pointById.get(id)!;
    usedPointCounts.set(id, (usedPointCounts.get(id) ?? 0) + 1);
    usedKcCounts.set(pt.kcId, (usedKcCounts.get(pt.kcId) ?? 0) + 1);
  }

  const pointsByKc = new Map<string, Point[]>();
  for (const kc of kcs) pointsByKc.set(kc.id, []);
  for (const pt of points) pointsByKc.get(pt.kcId)?.push(pt);

  for (let i = 0; i < count; i += 1) {
    if (slots[i]) continue;
    // 1. 优先选择尚未覆盖的 KC 下最少使用的考点
    let chosen: Point | undefined;
    const uncoveredKc = kcs.find((kc) => (usedKcCounts.get(kc.id) ?? 0) === 0 && (pointsByKc.get(kc.id)?.length ?? 0) > 0);
    if (uncoveredKc) {
      chosen = pointsByKc.get(uncoveredKc.id)![0];
    } else {
      // 2. 再选择尚未使用的考点，按 KC 使用次数最少优先
      const unusedPoints = points.filter((pt) => (usedPointCounts.get(pt.id) ?? 0) === 0);
      if (unusedPoints.length > 0) {
        chosen = unusedPoints.sort(
          (a, b) => (usedKcCounts.get(a.kcId) ?? 0) - (usedKcCounts.get(b.kcId) ?? 0),
        )[0];
      } else {
        // 3. 全部覆盖后，轮流选用总使用次数最少的考点
        chosen = [...points].sort(
          (a, b) =>
            (usedPointCounts.get(a.id) ?? 0) - (usedPointCounts.get(b.id) ?? 0) ||
            (usedKcCounts.get(a.kcId) ?? 0) - (usedKcCounts.get(b.kcId) ?? 0),
        )[0];
      }
    }
    slots[i] = chosen.id;
    usedPointCounts.set(chosen.id, (usedPointCounts.get(chosen.id) ?? 0) + 1);
    usedKcCounts.set(chosen.kcId, (usedKcCounts.get(chosen.kcId) ?? 0) + 1);
  }
  return slots as string[];
}

export function nextTaskAction(action: string, step = 1): string {
  const index = TASK_ACTIONS.indexOf(action as (typeof TASK_ACTIONS)[number]);
  const base = index >= 0 ? index : 0;
  return TASK_ACTIONS[(base + step) % TASK_ACTIONS.length];
}

export function pickSubstitutePoint(
  plan: AssessmentPlan,
  scope: PracticeScope,
  currentTask: QuestionTask,
  excludePointIds: ReadonlySet<string>,
): { kc: KcSnapshot; point: Point } | undefined {
  if (scope.kind === "points") return undefined;
  const kcSet = scope.kind === "kcs" ? new Set(scope.ids) : undefined;
  const candidates = plan.points.filter(
    (point) => !excludePointIds.has(point.id) && (!kcSet || kcSet.has(point.kcId)),
  );
  if (candidates.length === 0) return undefined;
  const finalSlotSet = new Set(plan.slots);
  const sorted = [...candidates].sort((a, b) => {
    const sameKcA = a.kcId === currentTask.kc.id ? 0 : 1;
    const sameKcB = b.kcId === currentTask.kc.id ? 0 : 1;
    if (sameKcA !== sameKcB) return sameKcA - sameKcB;
    const inFinalA = finalSlotSet.has(a.id) ? 1 : 0;
    const inFinalB = finalSlotSet.has(b.id) ? 1 : 0;
    return inFinalA - inFinalB;
  });
  const chosen = sorted[0];
  const kc = plan.kcs.find((item) => item.id === chosen.kcId);
  if (!kc) return undefined;
  return {
    kc: { id: kc.id, name: kc.name, status: kc.status },
    point: chosen,
  };
}

/** 把有序槽位列表转换为带 KC 快照、动作和预设复杂度的命题任务。 */
export function planTasksFromSlots(
  plan: Pick<AssessmentPlan, "mapVersion" | "kcs" | "points">,
  slotIds: readonly string[],
  options?: { actionOffset?: number },
): QuestionTask[] {
  const pointById = new Map(plan.points.map((p) => [p.id, p]));
  const kcById = new Map(plan.kcs.map((k) => [k.id, k]));
  const offset = options?.actionOffset ?? 0;
  return slotIds.map((id, i) => {
    const point = pointById.get(id);
    if (!point) throw new Error(`无效考点槽位：${id}`);
    const kc = kcById.get(point.kcId);
    if (!kc) throw new Error(`考点 ${id} 缺少对应知识点 ${point.kcId}`);
    return {
      mapVersion: plan.mapVersion,
      kc: { id: kc.id, name: kc.name, status: kc.status },
      point,
      action: TASK_ACTIONS[(i + offset) % TASK_ACTIONS.length],
      complexity: i === 0 ? "基础" : i === slotIds.length - 1 ? "挑战" : "进阶",
    };
  });
}

/** 为独立练习按选定范围（全课 / 指定知识点 / 只练考点）分配题目任务。 */
export function allocatePracticeTasks(
  plan: AssessmentPlan,
  scope: PracticeScope,
  count: number,
): QuestionTask[] {
  const pointById = new Map(plan.points.map((p) => [p.id, p]));
  const kcById = new Map(plan.kcs.map((k) => [k.id, k]));
  const finalSlotSet = new Set(plan.slots);
  const actionOffset = plan.slots.length;

  if (scope.kind === "points") {
    const uniqueIds = [...new Set(scope.ids)];
    if (uniqueIds.length !== scope.ids.length || uniqueIds.some((id) => !pointById.has(id))) {
      throw new Error("请重新选择本课有效的考点");
    }
    if (uniqueIds.length > count) {
      throw new Error("选择的考点数量不能超过题数");
    }
    const orderedIds = Array.from({ length: count }, (_, i) => uniqueIds[i % uniqueIds.length]);
    return planTasksFromSlots(plan, orderedIds, { actionOffset });
  }

  if (scope.kind === "kcs") {
    const uniqueKcIds = [...new Set(scope.ids)];
    if (uniqueKcIds.length !== scope.ids.length || uniqueKcIds.some((id) => !kcById.has(id))) {
      throw new Error("请重新选择本课有效的知识点");
    }
    if (uniqueKcIds.length > count) {
      throw new Error("选择的知识点数量不能超过题数");
    }
    const selectedKcSet = new Set(uniqueKcIds);
    const preferList = [...new Set(scope.preferPointIds ?? [])];
    for (const pointId of preferList) {
      const point = pointById.get(pointId);
      if (!point || !selectedKcSet.has(point.kcId)) {
        throw new Error("优先考点必须属于所选知识点");
      }
    }
    const preferRank = new Map(preferList.map((id, idx) => [id, idx]));
    const queues = uniqueKcIds.map((kcId) => {
      const pts = plan.points.filter((p) => p.kcId === kcId);
      pts.sort((a, b) => {
        const ra = preferRank.get(a.id);
        const rb = preferRank.get(b.id);
        if (ra !== undefined && rb !== undefined) return ra - rb;
        if (ra !== undefined) return -1;
        if (rb !== undefined) return 1;
        return Number(finalSlotSet.has(a.id)) - Number(finalSlotSet.has(b.id));
      });
      return { pts, cursor: 0 };
    });
    const slots: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const q = queues[i % queues.length];
      slots.push(q.pts[q.cursor % q.pts.length].id);
      q.cursor += 1;
    }
    return planTasksFromSlots(plan, slots, { actionOffset });
  }

  // kind === "all": 按清单顺序轮流覆盖 KC，再优先展开未在末测考过的考点
  const queues = plan.kcs
    .map((kc) => ({
      pts: plan.points
        .filter((p) => p.kcId === kc.id)
        .sort((a, b) => Number(finalSlotSet.has(a.id)) - Number(finalSlotSet.has(b.id))),
      cursor: 0,
    }))
    .filter((q) => q.pts.length > 0);
  const slots: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const q = queues[i % queues.length];
    slots.push(q.pts[q.cursor % q.pts.length].id);
    q.cursor += 1;
  }
  return planTasksFromSlots(plan, slots, { actionOffset });
}

/** 当大纲模型缺少有效分组时，按教学页构建带 provisional 标识的兜底清单。 */
export function buildFallbackPlan(
  outlines: readonly SceneOutline[],
  count = 4,
  idGen: () => string = randomUUID,
): AssessmentPlan {
  const pages = outlines.filter((o) => o.type !== "quiz");
  const kcs: KnowledgeComponent[] = [];
  const points: Point[] = [];
  const seenPointNames = new Set<string>();

  for (const page of pages.slice(0, 12)) {
    const kcId = idGen();
    const pagePoints: Point[] = [];
    for (const raw of page.keyPoints) {
      const name = raw.trim();
      if (isNoisePointName(name)) continue;
      const key = name.toLocaleLowerCase("zh-CN");
      if (seenPointNames.has(key)) continue;
      seenPointNames.add(key);
      if (points.length + pagePoints.length >= 35) break;
      pagePoints.push({ id: idGen(), kcId, name, outlineId: page.id });
    }
    if (pagePoints.length === 0 && points.length < 35) {
      const fallbackName = page.title.trim();
      const key = fallbackName.toLocaleLowerCase("zh-CN");
      if (!seenPointNames.has(key)) {
        seenPointNames.add(key);
        pagePoints.push({ id: idGen(), kcId, name: fallbackName, outlineId: page.id });
      }
    }
    if (pagePoints.length > 0) {
      kcs.push({
        id: kcId,
        name: `第 ${page.order} 页 · 待整理`,
        status: "provisional",
      });
      points.push(...pagePoints);
    }
  }

  if (kcs.length === 0 && pages[0]) {
    const kcId = idGen();
    kcs.push({ id: kcId, name: "本课知识点 · 待整理", status: "provisional" });
    points.push({ id: idGen(), kcId, name: pages[0].title.trim() || "核心概念", outlineId: pages[0].id });
  }

  return AssessmentPlanSchema.parse({
    mapVersion: idGen(),
    kcs,
    points,
    slots: makePlanSlots(kcs, points, count),
  });
}

function canonicalMapSignature(plan: Pick<AssessmentPlan, "kcs" | "points">): string {
  return JSON.stringify({
    kcs: plan.kcs.map((k) => ({ id: k.id, name: k.name.trim(), description: k.description?.trim() ?? "", status: k.status })),
    points: plan.points.map((p) => ({ id: p.id, kcId: p.kcId, name: p.name.trim(), outlineId: p.outlineId })),
  });
}

/**
 * 校验教师提交的知识点与考点编辑稿，将 tmp: 前缀临时 ID 替换为服务端 UUID，
 * 拒绝伪造未知 ID；仅当结构或文本发生变化时刷新 mapVersion。
 */
export function resolveEditedAssessmentPlan(
  input: AssessmentPlan,
  previous: AssessmentPlan,
  validTeachingOutlineIds: ReadonlySet<string>,
  idGen: () => string = randomUUID,
): AssessmentPlan {
  const prevKcIds = new Set(previous.kcs.map((k) => k.id));
  const prevPointIds = new Set(previous.points.map((p) => p.id));

  const kcIdMap = new Map<string, string>();
  for (const kc of input.kcs) {
    if (prevKcIds.has(kc.id)) {
      kcIdMap.set(kc.id, kc.id);
    } else if (kc.id.startsWith("tmp:") && !kcIdMap.has(kc.id)) {
      kcIdMap.set(kc.id, idGen());
    } else {
      throw new Error(`无效或未知的知识点标识：${kc.id}`);
    }
  }

  const pointIdMap = new Map<string, string>();
  for (const pt of input.points) {
    if (prevPointIds.has(pt.id)) {
      pointIdMap.set(pt.id, pt.id);
    } else if (pt.id.startsWith("tmp:") && !pointIdMap.has(pt.id)) {
      pointIdMap.set(pt.id, idGen());
    } else {
      throw new Error(`无效或未知的考点标识：${pt.id}`);
    }
    if (!validTeachingOutlineIds.has(pt.outlineId)) {
      throw new Error(`考点“${pt.name}”引用了无效的教学页来源`);
    }
  }

  const resolvedKcs: KnowledgeComponent[] = input.kcs.map((kc) => ({
    id: kcIdMap.get(kc.id)!,
    name: kc.name.trim(),
    ...(kc.description?.trim() ? { description: kc.description.trim() } : {}),
    status: kc.status,
  }));
  const resolvedPoints: Point[] = input.points.map((pt) => {
    const resolvedKcId = kcIdMap.get(pt.kcId);
    if (!resolvedKcId) throw new Error(`考点“${pt.name}”归属的知识点不存在`);
    return {
      id: pointIdMap.get(pt.id)!,
      kcId: resolvedKcId,
      name: pt.name.trim(),
      outlineId: pt.outlineId,
    };
  });
  const resolvedSlots = input.slots.map((id) => {
    const resolved = pointIdMap.get(id);
    if (!resolved) throw new Error(`末测题位引用了无效的考点：${id}`);
    return resolved;
  });

  const unchanged = canonicalMapSignature({ kcs: resolvedKcs, points: resolvedPoints }) === canonicalMapSignature(previous);
  return AssessmentPlanSchema.parse({
    mapVersion: unchanged ? previous.mapVersion : idGen(),
    kcs: resolvedKcs,
    points: resolvedPoints,
    slots: resolvedSlots,
  });
}
