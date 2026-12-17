"use client";

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import type { KnowledgeComponent, Point } from "@/lib/domain/assessment";
import type { EditableQuizQuestion, EditQuizQuestionItem } from "@/lib/domain/quiz-edit";
import { toEditableQuizQuestions } from "@/lib/domain/quiz-question-builder";
import type { Scene } from "@/lib/domain/schemas";

type QuizScene = Extract<Scene, { type: "quiz" }>;
export type RetiredQuestionItem = { id: string; prompt: string; pointName?: string; updatedAt: number };

type DraftRow = {
  key: string;
  sourceQuestionId?: string;
  pointId: string;
  question: EditableQuizQuestion;
};

export function QuizEditDialog({
  scene,
  onClose,
  onSave,
  onReplace,
  sources,
  kcs = [],
  points = [],
  retired = [],
}: {
  scene: QuizScene;
  sources?: { id: string; order: number; title: string }[];
  kcs?: KnowledgeComponent[];
  points?: Point[];
  retired?: RetiredQuestionItem[];
  onReplace: (index: number) => Promise<EditableQuizQuestion>;
  onClose: () => void;
  onSave: (questions: EditQuizQuestionItem[], withdrawn: string[]) => Promise<void>;
}) {
  const initialDrafts = useMemo(() => toEditableQuizQuestions(scene.content), [scene.content]);
  const initialBySourceId = useMemo(
    () => new Map(scene.content.questions.map((q, idx) => [q.id, initialDrafts[idx]])),
    [scene.content.questions, initialDrafts],
  );
  const originalById = useMemo(
    () => new Map(scene.content.questions.map((q) => [q.id, q])),
    [scene.content.questions],
  );
  const kcById = useMemo(() => new Map(kcs.map((k) => [k.id, k])), [kcs]);
  const pointById = useMemo(() => new Map(points.map((p) => [p.id, p])), [points]);

  const [items, setItems] = useState<DraftRow[]>(() =>
    scene.content.questions.map((q, idx) => ({
      key: q.id,
      sourceQuestionId: q.id,
      pointId: q.task.point.id,
      question: initialDrafts[idx],
    })),
  );
  const [withdrawn, setWithdrawn] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const hasDuplicatePrompts = useMemo(() => {
    const trimmed = items.map((item) => item.question.prompt.trim());
    return new Set(trimmed).size !== trimmed.length;
  }, [items]);

  const valid = useMemo(() => {
    if (items.length < 3 || items.length > 5 || hasDuplicatePrompts) return false;
    return items.every(({ sourceQuestionId, pointId, question }) => {
      if (!sourceQuestionId && !pointById.has(pointId)) return false;
      const answers = new Set(question.correctOptionIndexes);
      const reasonsValid = !question.reasons || (
        question.reasons.length === question.options.length &&
        question.reasons.every((r) => r.trim().length > 0)
      );
      return question.prompt.trim() && question.explanation.trim() && question.options.every((option) => option.trim())
        && new Set(question.options.map((option) => option.trim().toLocaleLowerCase())).size === question.options.length
        && [...answers].every((index) => index >= 0 && index < question.options.length)
        && (question.type === "single_choice" ? answers.size === 1 : answers.size >= 2)
        && reasonsValid;
    });
  }, [hasDuplicatePrompts, items, pointById]);

  function updateItem(index: number, update: (row: DraftRow) => DraftRow) {
    setItems((current) => current.map((row, rowIndex) => (rowIndex === index ? update(row) : row)));
  }

  function updateQuestion(index: number, update: (question: EditableQuizQuestion) => EditableQuizQuestion) {
    updateItem(index, (row) => ({ ...row, question: update(row.question) }));
  }

  function addQuestion() {
    if (items.length >= 5 || points.length === 0 || saving) return;
    const usedPointIds = new Set(items.map((item) => item.pointId));
    const defaultPoint = points.find((pt) => !usedPointIds.has(pt.id)) ?? points[0];
    const key = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `new-${crypto.randomUUID()}`
      : `new-${Date.now()}-${items.length}`;
    setItems((current) => [
      ...current,
      {
        key,
        pointId: defaultPoint.id,
        question: {
          type: "single_choice",
          prompt: "",
          options: ["", "", "", ""],
          correctOptionIndexes: [0],
          explanation: "",
        },
      },
    ]);
  }

  function removeQuestion(index: number) {
    if (items.length <= 3 || saving) return;
    setItems((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  function removeOption(questionIndex: number, optionIndex: number) {
    updateQuestion(questionIndex, (question) => ({
      ...question,
      options: question.options.filter((_, index) => index !== optionIndex),
      correctOptionIndexes: question.correctOptionIndexes.filter((index) => index !== optionIndex).map((index) => (index > optionIndex ? index - 1 : index)),
      ...(question.reasons ? { reasons: question.reasons.filter((_, index) => index !== optionIndex) } : {}),
    }));
  }

  function addOption(questionIndex: number) {
    updateQuestion(questionIndex, (question) => ({
      ...question,
      options: [...question.options, ""],
      ...(question.reasons ? { reasons: [...question.reasons, ""] } : {}),
    }));
  }

  function toggleAnswer(questionIndex: number, optionIndex: number) {
    updateQuestion(questionIndex, (question) => ({
      ...question,
      correctOptionIndexes: question.type === "single_choice"
        ? [optionIndex]
        : question.correctOptionIndexes.includes(optionIndex)
          ? question.correctOptionIndexes.filter((index) => index !== optionIndex)
          : [...question.correctOptionIndexes, optionIndex].sort((a, b) => a - b),
    }));
  }

  function toggleWithdrawn(id: string, checked: boolean) {
    setWithdrawn((prev) => (checked ? [...new Set([...prev, id])] : prev.filter((v) => v !== id)));
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || !confirmed || saving) return;
    setSaving(true);
    setError(undefined);
    try {
      const normalized: EditQuizQuestionItem[] = items.map(({ sourceQuestionId, pointId, question }) => {
        const cleanedHint = question.hint?.trim();
        const cleanedReasons = question.reasons?.map((r) => r.trim());
        const hasAllReasons = cleanedReasons && cleanedReasons.length === question.options.length && cleanedReasons.every(Boolean);
        return {
          ...(sourceQuestionId ? { sourceQuestionId } : {}),
          pointId,
          type: question.type,
          prompt: question.prompt.trim(),
          options: question.options.map((option) => option.trim()),
          correctOptionIndexes: question.correctOptionIndexes,
          explanation: question.explanation.trim(),
          ...(cleanedHint ? { hint: cleanedHint } : {}),
          ...(hasAllReasons ? { reasons: cleanedReasons } : {}),
        };
      });
      await onSave(normalized, withdrawn);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "题目保存失败，请重试");
      setSaving(false);
    }
  }

  const dialogNode = (
    <div className="scene-regeneration-backdrop" role="presentation">
      <section className="quiz-editor-dialog dialog" role="dialog" aria-modal="true" aria-labelledby="quiz-editor-title">
        <header className="dialog-head">
          <div>
            <p className="eyebrow">课程末测 · 教师预览</p>
            <h2 id="quiz-editor-title">预览与调整题目</h2>
          </div>
          <button className="icon-btn" type="button" aria-label="关闭题目编辑器" disabled={saving} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </header>
        <p className="quiz-editor-intro">
          支持在 3～5 题范围内增删或修改题目。手动编辑免费，AI 换题会调用模型；保存后同步更新末测题量与出题计划，历史答卷保留原题快照。
        </p>
        <form onSubmit={submit}>
          <div className="quiz-editor-list">
            {items.map((item, questionIndex) => {
              const { question, sourceQuestionId, pointId } = item;
              const originalQuestion = sourceQuestionId ? originalById.get(sourceQuestionId) : undefined;
              const savedIndex = sourceQuestionId ? scene.content.questions.findIndex((q) => q.id === sourceQuestionId) : -1;
              const task = originalQuestion?.task;
              const source = task ? sources?.find((page) => page.id === task.point.outlineId) : undefined;
              const unchanged = sourceQuestionId
                ? JSON.stringify(question) === JSON.stringify(initialBySourceId.get(sourceQuestionId))
                : false;
              return (
                <fieldset className="quiz-editor-card" key={item.key}>
                  <legend>第 {questionIndex + 1} 题</legend>
                  <div className="quiz-editor-card-head">
                    <label>
                      题型
                      <select
                        value={question.type}
                        disabled={saving}
                        onChange={(event) =>
                          updateQuestion(questionIndex, (current) => ({
                            ...current,
                            type: event.target.value as EditableQuizQuestion["type"],
                            correctOptionIndexes: [current.correctOptionIndexes[0] ?? 0],
                          }))
                        }
                      >
                        <option value="single_choice">单选题</option>
                        <option value="multiple_choice">多选题</option>
                      </select>
                    </label>
                    {originalQuestion && task ? (
                      <small>
                        {task.kc.name} › {task.point.name}
                      </small>
                    ) : (
                      <label>
                        关联考点
                        <select
                          value={pointId}
                          disabled={saving}
                          onChange={(event) =>
                            updateItem(questionIndex, (row) => ({ ...row, pointId: event.target.value }))
                          }
                        >
                          {points.map((pt) => (
                            <option key={pt.id} value={pt.id}>
                              {kcById.get(pt.kcId)?.name ?? "知识点"} › {pt.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <div className="quiz-editor-card-actions">
                      {originalQuestion && savedIndex >= 0 && (
                        <button
                          type="button"
                          className="btn btn--secondary"
                          disabled={saving}
                          onClick={async () => {
                            setSaving(true);
                            setError(undefined);
                            try {
                              const next = await onReplace(savedIndex);
                              updateQuestion(questionIndex, () => next);
                            } catch {
                              setError("生成替换题失败，原题已保留");
                            } finally {
                              setSaving(false);
                            }
                          }}
                        >
                          AI 换题
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm quiz-editor-remove"
                        disabled={saving || items.length <= 3}
                        title={items.length <= 3 ? "末测至少保留 3 道题" : "删除这道题"}
                        onClick={() => removeQuestion(questionIndex)}
                      >
                        删除此题
                      </button>
                    </div>
                  </div>
                  {originalQuestion && task && (
                    <details>
                      <summary>
                        命题依据 · {source ? `第 ${source.order} 页 · ${source.title}` : "来源页已变更"} · {task.action} · {task.complexity}
                      </summary>
                      {!unchanged && <p>题目已调整，请同步核对下方思考提示、逐项理由与解析。</p>}
                      {task.reasons?.map((reason, i) => (
                        <p key={i}>
                          {String.fromCharCode(65 + i)}　{reason}
                        </p>
                      ))}
                    </details>
                  )}
                  {originalQuestion && (
                    <label className="confirm-check">
                      <input
                        type="checkbox"
                        disabled={saving}
                        checked={withdrawn.includes(originalQuestion.id)}
                        onChange={(event) => toggleWithdrawn(originalQuestion.id, event.target.checked)}
                      />
                      原题有误，修正后从历史成绩中排除此题
                    </label>
                  )}
                  <label>
                    题干
                    <textarea
                      maxLength={300}
                      value={question.prompt}
                      disabled={saving}
                      onChange={(event) => updateQuestion(questionIndex, (current) => ({ ...current, prompt: event.target.value }))}
                    />
                  </label>
                  <div className="quiz-editor-options">
                    <span>
                      选项与正确答案 <small>{question.type === "multiple_choice" ? "至少勾选两项" : "勾选一项"}</small>
                    </span>
                    {question.options.map((option, optionIndex) => (
                      <div className="quiz-editor-option" key={optionIndex}>
                        <input
                          type={question.type === "multiple_choice" ? "checkbox" : "radio"}
                          name={`answer-${questionIndex}`}
                          aria-label={`第 ${questionIndex + 1} 题选项 ${optionIndex + 1} 为正确答案`}
                          checked={question.correctOptionIndexes.includes(optionIndex)}
                          disabled={saving}
                          onChange={() => toggleAnswer(questionIndex, optionIndex)}
                        />
                        <b>{String.fromCharCode(65 + optionIndex)}</b>
                        <input
                          type="text"
                          maxLength={180}
                          value={option}
                          aria-label={`第 ${questionIndex + 1} 题选项 ${optionIndex + 1}`}
                          disabled={saving}
                          onChange={(event) =>
                            updateQuestion(questionIndex, (current) => ({
                              ...current,
                              options: current.options.map((value, index) => (index === optionIndex ? event.target.value : value)),
                            }))
                          }
                        />
                        <button
                          type="button"
                          aria-label={`删除第 ${questionIndex + 1} 题选项 ${optionIndex + 1}`}
                          disabled={saving || question.options.length <= 2}
                          onClick={() => removeOption(questionIndex, optionIndex)}
                        >
                          −
                        </button>
                      </div>
                    ))}
                    {question.options.length < 4 ? (
                      <button className="quiz-editor-add-option" type="button" disabled={saving} onClick={() => addOption(questionIndex)}>
                        ＋ 添加选项
                      </button>
                    ) : null}
                  </div>
                  <label>
                    思考提示（可选）
                    <input
                      type="text"
                      maxLength={200}
                      value={question.hint ?? ""}
                      placeholder="不直接透露答案的引导思路"
                      disabled={saving}
                      onChange={(event) =>
                        updateQuestion(questionIndex, (current) => ({
                          ...current,
                          hint: event.target.value || undefined,
                        }))
                      }
                    />
                  </label>
                  <label>
                    答案解析
                    <textarea
                      maxLength={500}
                      value={question.explanation}
                      disabled={saving}
                      onChange={(event) => updateQuestion(questionIndex, (current) => ({ ...current, explanation: event.target.value }))}
                    />
                  </label>
                  {question.reasons && (
                    <div className="quiz-editor-options">
                      <span>逐项理由（须与选项一一对应）</span>
                      {question.options.map((_, optionIndex) => (
                        <input
                          key={optionIndex}
                          type="text"
                          maxLength={200}
                          aria-label={`第 ${questionIndex + 1} 题选项 ${optionIndex + 1} 理由`}
                          value={question.reasons?.[optionIndex] ?? ""}
                          disabled={saving}
                          onChange={(event) =>
                            updateQuestion(questionIndex, (current) => ({
                              ...current,
                              reasons: current.options.map((__, idx) => (idx === optionIndex ? event.target.value : (current.reasons?.[idx] ?? ""))),
                            }))
                          }
                        />
                      ))}
                    </div>
                  )}
                </fieldset>
              );
            })}
          </div>
          {items.length < 5 && points.length > 0 && (
            <button
              className="quiz-editor-add-question"
              type="button"
              disabled={saving}
              onClick={addQuestion}
            >
              ＋ 添加题目（当前 {items.length} / 5 题，最多 5 题）
            </button>
          )}
          {retired.length > 0 && (
            <details className="quiz-retired-history">
              <summary>历史旧题（已替换，可补做撤回 · {retired.length} 题）</summary>
              {retired.map((item) => (
                <label className="confirm-check" key={item.id}>
                  <input
                    type="checkbox"
                    disabled={saving}
                    checked={withdrawn.includes(item.id)}
                    onChange={(event) => toggleWithdrawn(item.id, event.target.checked)}
                  />
                  <span>
                    {item.pointName ? `【${item.pointName}】` : ""}
                    {item.prompt}
                  </span>
                </label>
              ))}
            </details>
          )}
          {hasDuplicatePrompts && <p className="notice notice--danger">同一测验的题干不能重复，请修改重复题干后再保存。</p>}
          <label className="confirm-check">
            <input type="checkbox" checked={confirmed} disabled={saving} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>
              <strong>确认更新，历史答卷将保留</strong>
            </span>
          </label>
          {error ? (
            <p className="notice notice--danger" role="alert">
              {error}
            </p>
          ) : null}
          <footer className="dialog-foot">
            <button className="btn btn--ghost" type="button" disabled={saving} onClick={onClose}>
              取消修改
            </button>
            <button className="btn btn--primary" type="submit" disabled={saving || !confirmed || !valid}>
              {saving ? "正在保存…" : "保存题目"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(dialogNode, document.body) : dialogNode;
}
