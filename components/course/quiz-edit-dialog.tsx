"use client";

import { useMemo, useState } from "react";
import { X } from "lucide-react";
import type { EditableQuizQuestion } from "@/lib/domain/quiz-edit";
import { toEditableQuizQuestions } from "@/lib/domain/quiz-question-builder";
import type { Scene } from "@/lib/domain/schemas";

type QuizScene = Extract<Scene, { type: "quiz" }>;
export type RetiredQuestionItem = { id: string; prompt: string; pointName?: string; updatedAt: number };

export function QuizEditDialog({
  scene,
  onClose,
  onSave,
  onReplace,
  sources,
  retired = [],
}: {
  scene: QuizScene;
  sources?: { id: string; order: number; title: string }[];
  retired?: RetiredQuestionItem[];
  onReplace: (index: number) => Promise<EditableQuizQuestion>;
  onClose: () => void;
  onSave: (questions: EditableQuizQuestion[], withdrawn: string[]) => Promise<void>;
}) {
  const initialDrafts = useMemo(() => toEditableQuizQuestions(scene.content), [scene.content]);
  const [questions, setQuestions] = useState<EditableQuizQuestion[]>(() => initialDrafts);
  const [withdrawn, setWithdrawn] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  const hasDuplicatePrompts = useMemo(() => {
    const trimmed = questions.map((q) => q.prompt.trim());
    return new Set(trimmed).size !== trimmed.length;
  }, [questions]);

  const valid = useMemo(() => {
    if (hasDuplicatePrompts) return false;
    return questions.every((question) => {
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
  }, [hasDuplicatePrompts, questions]);

  function updateQuestion(index: number, update: (question: EditableQuizQuestion) => EditableQuizQuestion) {
    setQuestions((current) => current.map((question, questionIndex) => (questionIndex === index ? update(question) : question)));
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
      const normalized: EditableQuizQuestion[] = questions.map((question) => {
        const cleanedHint = question.hint?.trim();
        const cleanedReasons = question.reasons?.map((r) => r.trim());
        const hasAllReasons = cleanedReasons && cleanedReasons.length === question.options.length && cleanedReasons.every(Boolean);
        return {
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

  return (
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
        <p className="quiz-editor-intro">手动编辑免费，AI 换题会调用模型。保存后只对新答卷生效，历史答卷保留原题快照。</p>
        <form onSubmit={submit}>
          <div className="quiz-editor-list">
            {questions.map((question, questionIndex) => {
              const originalQuestion = scene.content.questions[questionIndex];
              const task = originalQuestion.task;
              const source = sources?.find((page) => page.id === task.point.outlineId);
              const unchanged = JSON.stringify(question) === JSON.stringify(initialDrafts[questionIndex]);
              return (
                <fieldset className="quiz-editor-card" key={originalQuestion.id}>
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
                    <small>
                      {task.kc.name} › {task.point.name}
                    </small>
                    <button
                      type="button"
                      className="btn btn--secondary"
                      disabled={saving}
                      onClick={async () => {
                        setSaving(true);
                        setError(undefined);
                        try {
                          const next = await onReplace(questionIndex);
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
                  </div>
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
                  <label className="confirm-check">
                    <input
                      type="checkbox"
                      disabled={saving}
                      checked={withdrawn.includes(originalQuestion.id)}
                      onChange={(event) => toggleWithdrawn(originalQuestion.id, event.target.checked)}
                    />
                    原题有误，修正后从历史成绩中排除此题
                  </label>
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
}
