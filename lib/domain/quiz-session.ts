import { z } from "zod";
import { PracticeScopeSchema, type KcSnapshot, type PracticeScope, type QuestionTask } from "./assessment";
import type { QuizContent } from "./schemas";

export type Question = QuizContent["questions"][number];
export type SheetUsage = {
  calls: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  tokens: number | null;
  ms: number;
  model: string;
  repairs: number;
  promptVersion: string;
};

export type Sheet = {
  id: string;
  courseId: string;
  sceneId?: string;
  revision: number;
  version: number;
  createdAt: number;
  updatedAt: number;
  submittedAt?: number;
  mode: "final" | "practice";
  scope: PracticeScope;
  kcSnapshot: KcSnapshot[];
  mapVersion: string;
  tasks: QuestionTask[];
  single: boolean;
  questions: Question[];
  answers: Record<string, string[]>;
  marked: number[];
  hints: string[];
  results: Record<string, boolean>;
  index: number;
  finished: boolean;
  generatingUntil?: number;
  requestedCount?: number;
  adjustedNote?: string;
  retryCount?: number;
  withdrawn?: string[];
  usage?: SheetUsage;
};

const actionBase = z.object({ id: z.uuid(), version: z.number().int().nonnegative() });
export const SessionAction = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("start"),
    requestId: z.uuid(),
    mode: z.enum(["final", "practice"]),
    count: z.number().int().min(5).max(8).default(6),
    scope: PracticeScopeSchema.default({ kind: "all" }),
    single: z.boolean().default(false),
  }).strict(),
  actionBase.extend({ kind: z.literal("generate") }).strict(),
  actionBase.extend({ kind: z.literal("hint") }).strict(),
  actionBase.extend({
    kind: z.literal("save"),
    index: z.number().int().min(0).max(7),
    marked: z.array(z.number().int().min(0).max(7)).max(8),
    answers: z.record(z.string(), z.array(z.string()).max(4)),
    submit: z.boolean(),
  }).strict(),
]);
export type Action = z.output<typeof SessionAction>;
export class SheetError extends Error {}

/** 末测封卷前不返回答案，练习仅解锁已提交题目的反馈。 */
export function studentSheet(s: Sheet) {
  return {
    id: s.id,
    courseId: s.courseId,
    mode: s.mode,
    scope: s.scope,
    kcSnapshot: s.kcSnapshot,
    mapVersion: s.mapVersion,
    index: s.index,
    count: s.tasks.length,
    finished: s.finished,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    submittedAt: s.submittedAt,
    version: s.version,
    marked: s.marked,
    hints: s.hints,
    answers: s.answers,
    withdrawn: s.withdrawn ?? [],
    results: Object.fromEntries(Object.entries(s.results).filter(([id]) => !s.withdrawn?.includes(id))),
    generatingUntil: s.generatingUntil,
    ...(s.requestedCount !== undefined ? { requestedCount: s.requestedCount } : {}),
    ...(s.adjustedNote ? { adjustedNote: s.adjustedNote } : {}),
    questions: s.questions.map((q) => {
      const revealed = !s.withdrawn?.includes(q.id) && (s.finished || Object.hasOwn(s.results, q.id));
      return {
        id: q.id,
        prompt: q.prompt,
        type: q.type,
        options: q.options,
        hint: s.hints.includes(q.id) ? q.task.hint : undefined,
        feedback: revealed
          ? {
              correct: q.correctOptionIds,
              explanation: q.explanation,
              reasons: q.task.reasons,
              kc: q.task.kc,
              point: q.task.point,
            }
          : undefined,
      };
    }),
  };
}
export type StudentSheet = ReturnType<typeof studentSheet>;

/** 选项合法性和集合判分由两种答卷共享。 */
export function grade(q: Question, selected: string[]) {
  if (
    (q.type === "single_choice" && selected.length > 1) ||
    new Set(selected).size !== selected.length ||
    selected.some((id) => !q.options.some((o) => o.id === id))
  ) {
    throw new SheetError("所选答案不属于当前题目");
  }
  return (
    selected.length === q.correctOptionIds.length && selected.every((id) => q.correctOptionIds.includes(id))
  );
}

/** 基于服务端快照更新答卷，返回本次新增的正式记录。 */
export function updateSheet(s: Sheet, action: Extract<Action, { kind: "save" | "hint" }>) {
  const added: Question[] = [];
  if (s.withdrawn?.length) throw new SheetError("旧题已撤回，请重新测验");
  if (s.finished || s.questions.length !== s.tasks.length) throw new SheetError("答卷尚未生成或已经提交");
  const practice = s.mode === "practice";
  const current = s.questions[s.index];
  if (action.kind === "hint") {
    if (!practice) throw new SheetError("课程测验不提供提示");
    if (!current?.task.hint) throw new SheetError("本题暂无提示");
    if (!s.hints.includes(current.id)) s.hints.push(current.id);
    return added;
  }
  if (!s.questions[action.index]) throw new SheetError("题号无效");
  if (!practice) {
    s.index = action.index;
    s.marked = action.marked.filter((i) => s.questions[i]);
  }
  for (const q of practice ? [current] : s.questions) {
    const ids = action.answers[q.id] ?? [];
    const correct = grade(q, ids);
    s.answers[q.id] = ids;
    if (!action.submit) continue;
    if (!ids.length) {
      if (practice) throw new SheetError("请选择答案");
      continue;
    }
    s.results[q.id] = correct;
    added.push(q);
  }
  if (action.submit) {
    if (practice && s.index < s.questions.length - 1) s.index += 1;
    else {
      s.finished = true;
      s.submittedAt = Date.now();
    }
  }
  return added;
}
