import { randomUUID } from "node:crypto";
import { EditableQuizQuestionSchema, type EditableQuizQuestion } from "./quiz-edit";
import type { QuizContent } from "./schemas";

function stemSignature(question: EditableQuizQuestion) {
  return JSON.stringify({
    type: question.type,
    prompt: question.prompt,
    options: question.options,
    correctOptionIndexes: [...question.correctOptionIndexes].sort((a, b) => a - b),
  });
}

/** 把带引用 ID 的领域题目转换成便于人工和 Agent 校验的无 ID 结构。 */
export function toEditableQuizQuestions(content: QuizContent): EditableQuizQuestion[] {
  return content.questions.map((question) => {
    const reasons = question.task.reasons?.length === question.options.length ? question.task.reasons : undefined;
    return EditableQuizQuestionSchema.parse({
      type: question.type,
      prompt: question.prompt,
      options: question.options.map((option) => option.label),
      correctOptionIndexes: question.correctOptionIds.map((id) => question.options.findIndex((option) => option.id === id)),
      explanation: question.explanation,
      ...(question.task.hint ? { hint: question.task.hint } : {}),
      ...(reasons ? { reasons } : {}),
    });
  });
}

/** 校验无 ID 题目并由服务端统一创建最终问题、选项 ID；无题面变化时保留原题目版本。 */
export function buildQuizQuestions(questions: EditableQuizQuestion[], original: QuizContent): QuizContent["questions"];
export function buildQuizQuestions(questions: EditableQuizQuestion[]): Array<Omit<QuizContent["questions"][number], "itemId" | "task">>;
export function buildQuizQuestions(
  questions: EditableQuizQuestion[],
  original?: QuizContent,
): QuizContent["questions"] | Array<Omit<QuizContent["questions"][number], "itemId" | "task">> {
  const old = original && toEditableQuizQuestions(original);
  return questions.map((input, i) => {
    const question = EditableQuizQuestionSchema.parse(input);
    const previous = original?.questions[i];
    // 仅修改解析、提示或逐项理由不改变题目版本，保留未动题目的 ID 与作答引用。
    if (previous && old && stemSignature(old[i]) === stemSignature(question)) {
      return {
        ...previous,
        explanation: question.explanation,
        task: {
          ...previous.task,
          hint: question.hint,
          reasons: question.reasons,
        },
      };
    }
    const options = question.options.map((label) => ({ id: randomUUID(), label }));
    const base = {
      id: randomUUID(),
      type: question.type,
      prompt: question.prompt,
      options,
      correctOptionIds: question.correctOptionIndexes.map((index) => options[index].id),
      explanation: question.explanation,
    };
    if (!previous) return base;
    return {
      ...base,
      itemId: previous.itemId,
      task: {
        ...previous.task,
        hint: question.hint,
        reasons: question.reasons,
      },
    };
  });
}
