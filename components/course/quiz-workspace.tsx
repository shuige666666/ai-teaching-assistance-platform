"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, BookOpen, CheckCircle2, Flag, Lightbulb, RotateCcw } from "lucide-react";
import type { KcSnapshot, Point, PracticeScope } from "@/lib/domain/assessment";
import { PRACTICE_COUNTS } from "@/lib/domain/assessment";
import type { SafePracticeCatalog } from "@/lib/domain/learner-course";
import type { StudentSheet } from "@/lib/domain/quiz-session";

type Props = {
  courseId: string;
  catalog?: SafePracticeCatalog;
  finalCount?: number;
  initialScope?: PracticeScope | "empty-selected";
  scopeWarning?: string;
  initialSheetId?: string;
  onFinish?: () => void;
  onReview?: (outlineId: string, sheetId: string) => void;
};

type Item = StudentSheet["questions"][number];
type FailedSave = { answers: Record<string, string[]>; index: number; marked: number[]; submit: boolean };

/** 学习端只读取当前答卷允许展示的字段，save 请求保留 keepalive。 */
async function send(url: string, data: { kind: string } & Record<string, unknown>): Promise<StudentSheet> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    ...(data.kind === "save" ? { keepalive: true } : {}),
  });
  const body = (await response.json().catch(() => ({}))) as StudentSheet & { error?: string };
  if (!response.ok) throw new Error(body.error ?? "请求失败，请重试");
  return body;
}

function scopeLabel(scope: PracticeScope): string {
  if (scope.kind === "all") return "全课";
  if (scope.kind === "kcs") return `知识点×${scope.ids.length}`;
  return `考点×${scope.ids.length}`;
}

/** 按真实作答给出反馈，未答题不视作错误证据。 */
function Feedback({
  q,
  s,
  onReview,
  onSelectScope,
}: {
  q: Item;
  s: StudentSheet;
  onReview?: Props["onReview"];
  onSelectScope?: (scope: PracticeScope) => void;
}) {
  const fb = q.feedback;
  if (!fb) return null;
  return (
    <div className="answer-review">
      <h3>{q.prompt}</h3>
      {q.options.map((opt, i) => {
        const selected = s.answers[q.id]?.includes(opt.id);
        const correct = fb.correct.includes(opt.id);
        return (
          <div key={opt.id} className={correct ? "review-right" : selected ? "review-wrong" : ""}>
            {String.fromCharCode(65 + i)}　{opt.label} {selected ? " · 你的选择" : ""}
            {correct ? " · 正确选项" : ""}
            {selected && !correct && fb.reasons?.[i] && <small>{fb.reasons[i]}</small>}
          </div>
        );
      })}
      <p>{fb.explanation}</p>
      {fb.point && (
        <div className="sheet-actions">
          {onSelectScope ? (
            <button
              type="button"
              className="btn btn--soft btn--sm"
              onClick={() => onSelectScope({ kind: "points", ids: [fb.point!.id] })}
            >
              练习这个考点
            </button>
          ) : (
            <Link
              className="btn btn--soft btn--sm"
              href={`/practice/${s.courseId}?focus=${encodeURIComponent(fb.point.id)}`}
            >
              练习这个考点
            </Link>
          )}
          {onReview ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onReview(fb.point!.outlineId, s.id)}
            >
              回看讲解
            </button>
          ) : (
            <Link
              className="btn btn--ghost btn--sm"
              href={`/classroom/${s.courseId}?page=${fb.point.outlineId}`}
            >
              回看讲解
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

/** 课末测验与课程练习共用一份服务端进度。 */
export function QuizWorkspace({
  courseId,
  catalog,
  finalCount,
  initialScope,
  scopeWarning,
  initialSheetId,
  onFinish,
  onReview,
}: Props) {
  const final = !!finalCount;
  const kcs: KcSnapshot[] = catalog?.kcs ?? [];
  const points: Point[] = catalog?.points ?? [];
  const url = `/api/courses/${courseId}/quiz-sessions`;

  const [history, setHistory] = useState<StudentSheet[]>([]);
  const [s, setSheet] = useState<StudentSheet>();
  const [draftAnswers, setDraftAnswers] = useState<Record<string, string[]>>({});
  const [count, setCount] = useState(6);
  const [single, setSingle] = useState(false);
  const [scope, setScope] = useState<"all" | "selected" | "wrong">(() =>
    initialScope === "empty-selected" || initialScope?.kind === "kcs" || initialScope?.kind === "points"
      ? "selected"
      : "all",
  );
  const [pointMode, setPointMode] = useState(
    () => Boolean(initialScope && initialScope !== "empty-selected" && initialScope.kind === "points"),
  );
  const [pickedKcs, setPickedKcs] = useState<string[]>(() =>
    initialScope && initialScope !== "empty-selected" && initialScope.kind === "kcs" ? initialScope.ids : [],
  );
  const [preferPoints, setPreferPoints] = useState<string[]>(() =>
    initialScope && initialScope !== "empty-selected" && initialScope.kind === "kcs"
      ? (initialScope.preferPointIds ?? [])
      : [],
  );
  const [pickedPoints, setPickedPoints] = useState<string[]>(() =>
    initialScope && initialScope !== "empty-selected" && initialScope.kind === "points" ? initialScope.ids : [],
  );
  const [deselectedWrongKcs, setDeselectedWrongKcs] = useState<string[]>([]);
  const [busy, setBusy] = useState("正在读取进度");
  const [savingDraft, setSavingDraft] = useState(false);
  const [error, setError] = useState("");
  const [check, setCheck] = useState(false);
  const [review, setReview] = useState<number>();
  const [unsaved, setUnsaved] = useState(false);
  const [lastFailedSave, setLastFailedSave] = useState<FailedSave | null>(null);

  const questionRef = useRef<HTMLHeadingElement>(null);
  const sheetRef = useRef<StudentSheet | undefined>(undefined);
  const draftAnswersRef = useRef<Record<string, string[]>>({});
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());
  const openedInitialRef = useRef<string | undefined>(undefined);

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const show = useCallback(
    (row: StudentSheet, preserveQuestionId?: string) => {
      clearDebounce();
      const preservedChoice = preserveQuestionId ? draftAnswersRef.current[preserveQuestionId] : undefined;
      const mergedAnswers =
        preserveQuestionId && preservedChoice !== undefined
          ? { ...row.answers, [preserveQuestionId]: preservedChoice }
          : row.answers;
      sheetRef.current = row;
      draftAnswersRef.current = mergedAnswers;
      setSheet(row);
      setDraftAnswers(mergedAnswers);
      setHistory((old) => [row, ...old.filter((r) => r.id !== row.id)]);
      setCheck(false);
      setReview(undefined);
      setUnsaved(false);
      setLastFailedSave(null);
    },
    [clearDebounce],
  );

  useEffect(() => {
    let active = true;
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error("无法读取答卷，请检查数据库迁移");
        const rows: StudentSheet[] = await r.json();
        if (!active) return;
        setHistory(rows);
        if (initialSheetId && openedInitialRef.current !== initialSheetId) {
          const target = rows.find((row) => row.id === initialSheetId);
          if (target) {
            openedInitialRef.current = initialSheetId;
            show(target);
          }
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "读取答卷失败");
      })
      .finally(() => {
        if (active) setBusy("");
      });
    return () => {
      active = false;
    };
  }, [url, initialSheetId, show]);

  useEffect(() => {
    return () => {
      clearDebounce();
    };
  }, [clearDebounce]);

  useEffect(() => {
    questionRef.current?.focus();
  }, [s?.index, check, review]);

  const records = history.filter((r) => r.mode === (final ? "final" : "practice"));
  const kcById = new Map(kcs.map((kc) => [kc.id, kc]));
  const pointById = new Map(points.map((pt) => [pt.id, pt]));

  const wrongPointsByKc = new Map<string, Map<string, string>>();
  for (const row of history) {
    for (const item of row.questions) {
      if (row.withdrawn.includes(item.id) || row.results[item.id] !== false || !item.feedback?.point) continue;
      const pt = pointById.get(item.feedback.point.id);
      if (!pt || !kcById.has(pt.kcId)) continue;
      const map = wrongPointsByKc.get(pt.kcId) ?? new Map<string, string>();
      map.set(pt.id, pt.name);
      wrongPointsByKc.set(pt.kcId, map);
    }
  }
  const wrongKcEntries = kcs
    .filter((kc) => wrongPointsByKc.has(kc.id))
    .map((kc) => {
      const ptMap = wrongPointsByKc.get(kc.id)!;
      return {
        kc,
        pointIds: [...ptMap.keys()],
        pointNames: [...ptMap.values()],
      };
    });
  const activeWrongKcs = wrongKcEntries.filter((entry) => !deselectedWrongKcs.includes(entry.kc.id));
  const wrongPreferPointIds = [...new Set(activeWrongKcs.flatMap((entry) => entry.pointIds))];

  const pending = records.find((r) => !r.finished && !r.withdrawn.length);
  const currentAnswers = s ? draftAnswers : {};
  const answered = s?.questions.filter((item) => currentAnswers[item.id]?.length).length ?? 0;
  const q = s?.questions[s.index];

  /** 仅在服务端确认后更新已保存状态；保存失败保留动作快照供原地重试。 */
  async function run(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "请求失败，请刷新重试");
    } finally {
      setBusy("");
    }
  }

  /** 每批保存后再请求下一批，失败题后台换角度重试，沿用同一份练习。 */
  async function fill(row: StudentSheet) {
    show(row);
    let rounds = 0;
    let retrying = false;
    while (row.questions.length < row.count) {
      if (rounds >= 24) throw new Error("自动补题次数已达上限，请刷新后重试");
      rounds += 1;
      setBusy(
        retrying
          ? `部分题目未通过复核，正在自动换角度重试 · 已完成 ${row.questions.length}/${row.count}`
          : `正在生成并复核 · 已完成 ${row.questions.length}/${row.count}`,
      );
      let next: StudentSheet;
      try {
        next = await send(url, { kind: "generate", id: row.id, version: row.version });
      } catch (e) {
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) {
          const latest = ((await res.json()) as StudentSheet[]).find((r) => r.id === row.id);
          if (latest) show(latest);
        }
        throw e;
      }
      if (
        next.version === row.version &&
        next.questions.length === row.questions.length &&
        next.count === row.count
      ) {
        show(next);
        throw new Error("生成状态未更新，请刷新查看");
      }
      retrying = next.questions.length === row.questions.length && next.count === row.count;
      row = next;
      show(row);
    }
  }

  function buildRequestScope(): PracticeScope {
    if (final || scope === "all") return { kind: "all" };
    if (scope === "wrong") {
      return {
        kind: "kcs",
        ids: activeWrongKcs.map((entry) => entry.kc.id),
        ...(wrongPreferPointIds.length ? { preferPointIds: wrongPreferPointIds } : {}),
      };
    }
    if (pointMode) return { kind: "points", ids: pickedPoints };
    const pickedKcSet = new Set(pickedKcs);
    const validPrefer = preferPoints.filter((id) => {
      const pt = pointById.get(id);
      return Boolean(pt && pickedKcSet.has(pt.kcId));
    });
    return {
      kind: "kcs",
      ids: pickedKcs,
      ...(validPrefer.length ? { preferPointIds: validPrefer } : {}),
    };
  }

  const selectedCount =
    scope === "all"
      ? 0
      : scope === "wrong"
        ? activeWrongKcs.length
        : pointMode
          ? pickedPoints.length
          : pickedKcs.length;

  function start() {
    const requestScope = buildRequestScope();
    void run("正在准备题目", async () => {
      const row = await send(url, {
        kind: "start",
        mode: final ? "final" : "practice",
        requestId: crypto.randomUUID(),
        scope: requestScope,
        count,
        single,
      });
      await fill(row);
    });
  }

  /** 串行执行草稿保存，避免与交卷或翻页写入同一版本产生乐观锁冲突。 */
  function enqueueDraftSave(payload: FailedSave) {
    const current = sheetRef.current;
    if (!current || current.finished) return Promise.resolve();
    const task = saveChainRef.current.then(async () => {
      const activeSheet = sheetRef.current;
      if (!activeSheet || activeSheet.id !== current.id || activeSheet.finished) return;
      setSavingDraft(true);
      setError("");
      try {
        const row = await send(url, {
          kind: "save",
          id: activeSheet.id,
          version: activeSheet.version,
          answers: payload.answers,
          index: payload.index,
          marked: payload.marked,
          submit: false,
        });
        const nextAnswers = { ...row.answers, ...draftAnswersRef.current };
        const merged = { ...row, answers: nextAnswers };
        sheetRef.current = merged;
        draftAnswersRef.current = nextAnswers;
        setSheet(merged);
        setDraftAnswers(nextAnswers);
        setHistory((old) => [merged, ...old.filter((r) => r.id !== merged.id)]);
        setUnsaved(Boolean(debounceTimerRef.current));
        setLastFailedSave(null);
      } catch (e) {
        setUnsaved(true);
        setLastFailedSave(payload);
        setError(e instanceof Error ? e.message : "自动保存失败，请重试");
      } finally {
        setSavingDraft(false);
      }
    });
    saveChainRef.current = task.catch(() => undefined);
    return task;
  }

  /** 提交、翻页、标记或重试保存，在等待已有草稿链后使用最新版本号提交。 */
  function commitSave(payload: FailedSave) {
    if (!sheetRef.current || busy) return;
    clearDebounce();
    const current = sheetRef.current;
    const prevIndex = current.index;
    const optimistic: StudentSheet = {
      ...current,
      index: payload.index,
      marked: payload.marked,
      answers: payload.answers,
    };
    sheetRef.current = optimistic;
    draftAnswersRef.current = payload.answers;
    setSheet(optimistic);
    setDraftAnswers(payload.answers);
    setUnsaved(true);

    void run(payload.submit ? "正在提交" : "保存中", async () => {
      await saveChainRef.current;
      const latest = sheetRef.current;
      if (!latest) return;
      try {
        const row = await send(url, {
          kind: "save",
          id: latest.id,
          version: latest.version,
          answers: draftAnswersRef.current,
          index: payload.index,
          marked: payload.marked,
          submit: payload.submit,
        });
        show(row);
        if (payload.submit && row.finished) onFinish?.();
        if (payload.submit && !final && !row.finished) setReview(prevIndex);
      } catch (e) {
        setLastFailedSave({
          answers: draftAnswersRef.current,
          index: payload.index,
          marked: payload.marked,
          submit: payload.submit,
        });
        throw e;
      }
    });
  }

  function handleOptionChange(questionItem: Item, optionId: string, currentlySelected: boolean) {
    if (!s) return;
    const prevList = draftAnswersRef.current[questionItem.id] ?? [];
    const nextList =
      questionItem.type === "single_choice"
        ? [optionId]
        : currentlySelected
          ? prevList.filter((id) => id !== optionId)
          : [...prevList, optionId];
    const nextAnswers = { ...draftAnswersRef.current, [questionItem.id]: nextList };
    draftAnswersRef.current = nextAnswers;
    setDraftAnswers(nextAnswers);

    if (final) {
      setUnsaved(true);
      clearDebounce();
      const targetIndex = s.index;
      const targetMarked = s.marked;
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        void enqueueDraftSave({
          answers: draftAnswersRef.current,
          index: targetIndex,
          marked: targetMarked,
          submit: false,
        });
      }, 400);
    }
  }

  function retryFailedSave() {
    if (!lastFailedSave || !sheetRef.current) return;
    commitSave(lastFailedSave);
  }

  function syncLatestProgress() {
    clearDebounce();
    void run("正在同步最新进度", async () => {
      const response = await fetch(url, { cache: "no-store" });
      if (!response.ok) throw new Error("无法读取答卷，请重试");
      const rows = (await response.json()) as StudentSheet[];
      setHistory(rows);
      const currentId = sheetRef.current?.id;
      const matched = currentId ? rows.find((row) => row.id === currentId) : undefined;
      if (matched) show(matched);
      else {
        sheetRef.current = undefined;
        draftAnswersRef.current = {};
        setSheet(undefined);
        setDraftAnswers({});
        setUnsaved(false);
        setLastFailedSave(null);
      }
    });
  }

  function selectPracticeScope(nextScope: PracticeScope) {
    clearDebounce();
    sheetRef.current = undefined;
    draftAnswersRef.current = {};
    setSheet(undefined);
    setDraftAnswers({});
    setUnsaved(false);
    setLastFailedSave(null);
    setError("");
    if (nextScope.kind === "all") {
      setScope("all");
      return;
    }
    setScope("selected");
    if (nextScope.kind === "kcs") {
      setPickedKcs(nextScope.ids);
      setPreferPoints(nextScope.preferPointIds ?? []);
      setPointMode(false);
      return;
    }
    setPickedPoints(nextScope.ids);
    setPreferPoints([]);
    setPointMode(true);
  }

  const primary = "btn btn--primary";
  const ghost = "btn btn--secondary";
  const recordList = (
    <aside className="sheet-aside">
      <h3>{final ? "测验记录" : "本课练习记录"}</h3>
      {!records.length && <p>还没有记录，开始后可随时回来继续。</p>}
      {records.map((r) => (
        <button key={r.id} type="button" disabled={!!busy} onClick={() => show(r)}>
          <strong>
            {r.withdrawn.length
              ? `已撤回 ${r.withdrawn.length} 题`
              : r.questions.length < r.count
                ? `待补题 · 已生成 ${r.questions.length}/${r.count}`
                : r.finished
                  ? `答对 ${Object.values(r.results).filter(Boolean).length}/${r.count - r.withdrawn.length}`
                  : `继续 · 已答 ${Object.values(r.answers).filter((a) => a.length).length}/${r.count}`}
          </strong>
          <small>
            {scopeLabel(r.scope)} · {new Date(r.updatedAt).toLocaleString("zh-CN")}
          </small>
        </button>
      ))}
    </aside>
  );

  const incomplete = s && s.questions.length < s.count;

  return (
    <div className="sheet-layout" data-testid="quiz-workspace">
      <section className="sheet-body">
        {scopeWarning && !s && (
          <div role="status" className="scope-warning">
            {scopeWarning}
          </div>
        )}
        {error && (
          <div role="alert" className="notice notice--danger">
            <span>{error}</span>
            <div className="sheet-actions">
              {lastFailedSave && (
                <button type="button" className={ghost} disabled={!!busy} onClick={retryFailedSave}>
                  重试保存
                </button>
              )}
              <button type="button" className="btn btn--ghost btn--sm" disabled={!!busy} onClick={syncLatestProgress}>
                刷新同步最新进度
              </button>
            </div>
          </div>
        )}
        {s && !incomplete && !s.withdrawn.length && s.adjustedNote && (
          <div role="status" className="notice notice--info">
            <span>{s.adjustedNote}</span>
          </div>
        )}
        {busy && (!s?.questions.length || incomplete) && (
          <p className="sheet-busy" role="status">
            <i className="spinner" />
            {busy}
          </p>
        )}
        {!s ? (
          <div className="quiz-card sheet-config">
            <p className="eyebrow">{final ? "课程末测" : "练习设置"}</p>
            {pending && (
              <div className="resume-line">
                <strong>有一组尚未完成</strong>
                <button disabled={!!busy} onClick={() => show(pending)} className={primary}>
                  继续{final ? "测验" : "练习"}
                  <ArrowRight />
                </button>
              </div>
            )}
            {final ? (
              <>
                <h2>检验这节课的理解</h2>
                <p>共 {finalCount} 道题。可以随时回看和修改，统一交卷后查看解析。</p>
              </>
            ) : (
              <>
                <h2>这次想练什么？</h2>
                <div className="sheet-actions">
                  {(["all", "selected", "wrong"] as const).map((v, i) => (
                    <button
                      type="button"
                      key={v}
                      className={scope === v ? "btn btn--soft" : ghost}
                      aria-pressed={scope === v}
                      onClick={() => setScope(v)}
                    >
                      {["全课综合", "指定知识点", "错题相关"][i]}
                    </button>
                  ))}
                </div>
                {scope === "selected" && (
                  <div className="kc-panel">
                    <div className="sheet-actions">
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => setPointMode((prev) => !prev)}
                      >
                        {pointMode ? "返回按知识点选择" : "按细分考点精细选择"}
                      </button>
                    </div>
                    {!pointMode ? (
                      <div className="point-options">
                        {kcs.map((kc) => {
                          const kcPoints = points.filter((p) => p.kcId === kc.id);
                          return (
                            <label key={kc.id}>
                              <input
                                type="checkbox"
                                checked={pickedKcs.includes(kc.id)}
                                onChange={(e) =>
                                  setPickedKcs((old) =>
                                    e.target.checked ? [...old, kc.id] : old.filter((id) => id !== kc.id),
                                  )
                                }
                              />
                              <span>
                                {kc.name}
                                <small>（{kcPoints.length} 个考点）</small>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="kc-group">
                        {kcs.map((kc) => {
                          const kcPoints = points.filter((p) => p.kcId === kc.id);
                          if (!kcPoints.length) return null;
                          return (
                            <div key={kc.id} className="kc-point-group">
                              <strong>{kc.name}</strong>
                              <div className="point-options">
                                {kcPoints.map((pt) => (
                                  <label key={pt.id}>
                                    <input
                                      type="checkbox"
                                      checked={pickedPoints.includes(pt.id)}
                                      onChange={(e) =>
                                        setPickedPoints((old) =>
                                          e.target.checked
                                            ? [...old, pt.id]
                                            : old.filter((id) => id !== pt.id),
                                        )
                                      }
                                    />
                                    {pt.name}
                                  </label>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
                {scope === "wrong" && (
                  <div className="kc-panel">
                    {wrongKcEntries.length ? (
                      <div className="point-options">
                        {wrongKcEntries.map((entry) => {
                          const checked = !deselectedWrongKcs.includes(entry.kc.id);
                          return (
                            <label key={entry.kc.id}>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setDeselectedWrongKcs((old) =>
                                    e.target.checked
                                      ? old.filter((id) => id !== entry.kc.id)
                                      : [...old, entry.kc.id],
                                  )
                                }
                              />
                              <span>
                                {entry.kc.name}
                                <small>（错题考点：{entry.pointNames.join("、")}）</small>
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    ) : (
                      <p>暂无可用错题，请选择全课综合或指定知识点。</p>
                    )}
                  </div>
                )}
                <h3>题目数量</h3>
                <div className="segmented">
                  {PRACTICE_COUNTS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={n === count}
                      className={n === count ? "is-active" : ""}
                      onClick={() => setCount(n)}
                    >
                      {n} 题
                    </button>
                  ))}
                </div>
                <label>
                  <input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} />
                  只练单选题
                </label>
                <small>逐题提交，答后查看解析。生成新题将使用当前配置的模型。</small>
              </>
            )}
            {selectedCount > count && (
              <p className="scope-warning" role="status">
                当前选中 {selectedCount} 个{pointMode && scope === "selected" ? "考点" : "知识点"}，已超过 {count}{" "}
                题上限，请手动取消部分勾选或增加题数。
              </p>
            )}
            <button
              className={pending ? ghost : primary}
              disabled={!!busy || (scope !== "all" && (selectedCount === 0 || selectedCount > count))}
              onClick={start}
            >
              {final ? (records.length ? "重新测验" : "开始测验") : `生成 ${count} 道练习题`}
              <ArrowRight />
            </button>
          </div>
        ) : s.withdrawn.length && !s.finished ? (
          <div className="quiz-card">教师已撤回这份答卷中的错题，请返回重新测验。</div>
        ) : incomplete ? (
          <div className="quiz-card sheet-config">
            <h2>
              已准备 {s.questions.length} / {s.count} 题
            </h2>
            {!busy && (
              <button className={primary} onClick={() => void run("继续生成", () => fill(s))}>
                继续补题
              </button>
            )}
          </div>
        ) : s.finished ? (
          <FinishedSummary
            sheet={s}
            final={final}
            onReview={onReview}
            onSelectScope={!final ? selectPracticeScope : undefined}
          />
        ) : check ? (
          <div className="quiz-card sheet-config">
            <h2>检查答卷</h2>
            <p>
              已答 {answered}/{s.count} 题，标记 {s.marked.length} 题。交卷后不能修改。
            </p>
            {s.questions.map((item, i) => (
              <button
                key={item.id}
                className={ghost}
                onClick={() => {
                  setCheck(false);
                  commitSave({ answers: currentAnswers, index: i, marked: s.marked, submit: false });
                }}
              >
                第 {i + 1} 题 · {currentAnswers[item.id]?.length ? "已答" : "未答"}
                {s.marked.includes(i) ? " · 待检查" : ""}
              </button>
            ))}
            <button
              className={primary}
              disabled={!!busy}
              onClick={() => commitSave({ answers: currentAnswers, index: s.index, marked: s.marked, submit: true })}
            >
              确认交卷{answered < s.count ? `（还有 ${s.count - answered} 题未答）` : ""}
            </button>
          </div>
        ) : review !== undefined ? (
          <div className="quiz-card sheet-config">
            <p className="eyebrow">{s.results[s.questions[review].id] ? "回答正确" : "再想一步"}</p>
            <Feedback
              q={s.questions[review]}
              s={s}
              onReview={onReview}
              onSelectScope={!final ? selectPracticeScope : undefined}
            />
            <button className={primary} onClick={() => setReview(undefined)}>
              下一题 <ArrowRight />
            </button>
          </div>
        ) : (
          q && (
            <div className="quiz-card">
              <div className="quiz-meta">
                <span className="quiz-number">
                  第 {s.index + 1} / {s.count} 题
                </span>
                <span className="quiz-type-label">
                  {q.type === "single_choice" ? "单选题" : "多选题 · 选全得分"}
                </span>
              </div>
              <h3 tabIndex={-1} ref={questionRef}>
                {q.prompt}
              </h3>
              <div className="quiz-options">
                {q.options.map((o, i) => {
                  const list = currentAnswers[q.id] ?? [];
                  const active = list.includes(o.id);
                  return (
                    <label key={o.id} className={`quiz-option${active ? " is-selected" : ""}`}>
                      <input
                        type={q.type === "single_choice" ? "radio" : "checkbox"}
                        disabled={!!busy}
                        name={q.id}
                        checked={active}
                        onChange={() => handleOptionChange(q, o.id, active)}
                      />
                      <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                      <span>{o.label}</span>
                    </label>
                  );
                })}
              </div>
              {q.hint && <p className="hint-line">{q.hint}</p>}
              <div className="sheet-actions sheet-controls">
                {final ? (
                  <>
                    <button
                      className={ghost}
                      disabled={!!busy || !s.index}
                      onClick={() =>
                        commitSave({ answers: currentAnswers, index: s.index - 1, marked: s.marked, submit: false })
                      }
                    >
                      <ArrowLeft />
                      上一题
                    </button>
                    <button
                      className="btn btn--ghost"
                      disabled={!!busy}
                      onClick={() =>
                        commitSave({
                          answers: currentAnswers,
                          index: s.index,
                          marked: s.marked.includes(s.index)
                            ? s.marked.filter((i) => i !== s.index)
                            : [...s.marked, s.index],
                          submit: false,
                        })
                      }
                    >
                      <Flag />
                      {s.marked.includes(s.index) ? "取消标记" : "标记"}
                    </button>
                    <button
                      className={primary}
                      disabled={!!busy}
                      onClick={() => {
                        if (s.index + 1 === s.count) {
                          setCheck(true);
                          if (unsaved || debounceTimerRef.current) {
                            clearDebounce();
                            void enqueueDraftSave({
                              answers: draftAnswersRef.current,
                              index: s.index,
                              marked: s.marked,
                              submit: false,
                            });
                          }
                        } else {
                          commitSave({
                            answers: currentAnswers,
                            index: s.index + 1,
                            marked: s.marked,
                            submit: false,
                          });
                        }
                      }}
                    >
                      {s.index + 1 === s.count ? "检查答卷" : "下一题"}
                      <ArrowRight />
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className={ghost}
                      disabled={!!busy || !!q.hint}
                      onClick={() =>
                        void run("读取提示", async () => {
                          const row = await send(url, { kind: "hint", id: s.id, version: s.version });
                          show(row, q.id);
                        })
                      }
                    >
                      <Lightbulb />
                      给我提示
                    </button>
                    <button
                      className={primary}
                      disabled={!!busy || !currentAnswers[q.id]?.length}
                      onClick={() =>
                        commitSave({ answers: currentAnswers, index: s.index, marked: s.marked, submit: true })
                      }
                    >
                      提交本题
                    </button>
                  </>
                )}
              </div>
            </div>
          )
        )}
        {s && (
          <button
            className="btn btn--ghost"
            disabled={!!busy || savingDraft || (final && unsaved)}
            onClick={() => {
              clearDebounce();
              sheetRef.current = undefined;
              draftAnswersRef.current = {};
              setSheet(undefined);
              setDraftAnswers({});
              setError("");
              setUnsaved(false);
              setLastFailedSave(null);
            }}
          >
            <RotateCcw />
            {final ? "返回测验记录" : "返回练习设置"}
          </button>
        )}
      </section>
      {s && !s.withdrawn.length && !incomplete && !s.finished ? (
        <aside className="sheet-aside">
          <h3>{final ? "答题卡" : "练习进度"}</h3>
          <p>
            已答 {answered} / {s.count}　{busy || (savingDraft ? "保存中" : !unsaved ? "已保存" : "未保存")}
          </p>
          <div className="meter">
            <i style={{ width: `${(100 * answered) / s.count}%` }} />
          </div>
          {s.questions.map((item, i) => (
            <button
              key={item.id}
              disabled={!!busy || (!final && i > s.index)}
              aria-current={i === s.index ? "step" : undefined}
              onClick={() => {
                if (final) {
                  setCheck(false);
                  commitSave({ answers: currentAnswers, index: i, marked: s.marked, submit: false });
                } else setReview(i < s.index ? i : undefined);
              }}
            >
              <span>
                {i + 1}　{currentAnswers[item.id]?.length ? "已答" : "未答"}
              </span>
              {s.marked.includes(i) ? (
                <Flag aria-label="待检查" />
              ) : currentAnswers[item.id]?.length ? (
                <CheckCircle2 />
              ) : null}
            </button>
          ))}
          {final && (
            <button
              disabled={!!busy}
              onClick={() => {
                setCheck(true);
                if (unsaved || debounceTimerRef.current) {
                  clearDebounce();
                  void enqueueDraftSave({
                    answers: draftAnswersRef.current,
                    index: s.index,
                    marked: s.marked,
                    submit: false,
                  });
                }
              }}
            >
              检查答卷
            </button>
          )}
        </aside>
      ) : (
        recordList
      )}
    </div>
  );
}

function FinishedSummary({
  sheet: s,
  final,
  onReview,
  onSelectScope,
}: {
  sheet: StudentSheet;
  final: boolean;
  onReview?: Props["onReview"];
  onSelectScope?: (scope: PracticeScope) => void;
}) {
  const validQuestions = s.questions.filter((q) => !s.withdrawn.includes(q.id));
  const validHintCount = s.hints.filter((id) => !s.withdrawn.includes(id)).length;
  const independentCorrect = validQuestions.filter((q) => s.results[q.id] && !s.hints.includes(q.id)).length;
  const unansweredCount = validQuestions.filter((q) => !s.answers[q.id]?.length).length;

  const kcMap = new Map<string, KcSnapshot>(s.kcSnapshot.map((k) => [k.id, k]));
  for (const q of validQuestions) {
    if (q.feedback?.kc && !kcMap.has(q.feedback.kc.id)) kcMap.set(q.feedback.kc.id, q.feedback.kc);
  }
  const kcGroups = [...kcMap.values()]
    .map((kc) => {
      const items = validQuestions.filter((q) => q.feedback?.kc.id === kc.id);
      return { kc, items };
    })
    .filter((entry) => entry.items.length > 0);

  const sortedQuestions = s.questions
    .map((item, origIndex) => ({ item, origIndex }))
    .filter(({ item }) => !s.withdrawn.includes(item.id))
    .sort((a, b) => {
      const rank = (item: Item) =>
        s.results[item.id] === false ? 0 : s.results[item.id] === undefined ? 1 : 2;
      return rank(a.item) - rank(b.item) || a.origIndex - b.origIndex;
    });

  return (
    <div className="quiz-card sheet-config">
      <p className="eyebrow">{final ? "测验结果" : "本轮小结"}</p>
      <h2>
        答对 {Object.values(s.results).filter(Boolean).length} / {s.count - s.withdrawn.length}
      </h2>
      {!!s.withdrawn.length && <p>教师已撤回 {s.withdrawn.length} 道题，本次成绩已排除这些题目。</p>}
      <p>
        未答 {unansweredCount} 题 · 使用提示 {validHintCount} 题 · 独立答对 {independentCorrect} 题
      </p>
      <NextPractice sheet={s} onSelectScope={onSelectScope} />
      {kcGroups.length > 0 && (
        <section className="kc-panel" aria-label="学习分析">
          <h3>按知识点回顾</h3>
          {kcGroups.map(({ kc, items }) => {
            const attempts = items.filter((item) => Object.hasOwn(s.results, item.id));
            const right = attempts.filter((item) => s.results[item.id]).length;
            const ptGroups = [
              ...new Map(
                items.filter((q) => q.feedback?.point).map((q) => [q.feedback!.point.id, q.feedback!.point]),
              ).values(),
            ];
            return (
              <details key={kc.id} className="kc-group">
                <summary>
                  <span>{kc.name}</span>
                  <small>
                    {attempts.length ? `答对 ${right}/${attempts.length}` : "未作答"}
                    {items.length > attempts.length && attempts.length > 0 ? ` · 未答 ${items.length - attempts.length}` : ""}
                  </small>
                </summary>
                <div className="kc-point-row">
                  {onSelectScope ? (
                    <button
                      type="button"
                      className="btn btn--soft btn--sm"
                      onClick={() => onSelectScope({ kind: "kcs", ids: [kc.id] })}
                    >
                      巩固此知识点
                    </button>
                  ) : (
                    <Link
                      className="btn btn--soft btn--sm"
                      href={`/practice/${s.courseId}?kc=${encodeURIComponent(kc.id)}`}
                    >
                      巩固此知识点
                    </Link>
                  )}
                </div>
                {ptGroups.map((pt) => {
                  const ptItems = items.filter((q) => q.feedback?.point.id === pt.id);
                  const ptAttempts = ptItems.filter((q) => Object.hasOwn(s.results, q.id));
                  const ptRight = ptAttempts.filter((q) => s.results[q.id]).length;
                  return (
                    <div key={pt.id} className="kc-point-row">
                      <span>
                        {pt.name} · {ptAttempts.length ? `答对 ${ptRight}/${ptAttempts.length}` : "未作答"}
                      </span>
                      {onSelectScope ? (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => onSelectScope({ kind: "points", ids: [pt.id] })}
                        >
                          专项练习
                        </button>
                      ) : (
                        <Link
                          className="btn btn--ghost btn--sm"
                          href={`/practice/${s.courseId}?focus=${encodeURIComponent(pt.id)}`}
                        >
                          专项练习
                        </Link>
                      )}
                    </div>
                  );
                })}
              </details>
            );
          })}
        </section>
      )}
      {s.questions.map((item, origIndex) => {
        if (s.withdrawn.includes(item.id)) {
          return <p key={item.id}>第 {origIndex + 1} 题 · 已撤回</p>;
        }
        return null;
      })}
      {sortedQuestions.map(({ item, origIndex }, reviewIndex) => {
        const defaultOpen = reviewIndex === 0 ? true : undefined;
        return (
          <details key={item.id} open={defaultOpen}>
            <summary>
              第 {origIndex + 1} 题 · {s.results[item.id] === undefined ? "未答" : s.results[item.id] ? "正确" : "答错"}
              {item.feedback?.point?.name ? `　${item.feedback.point.name}` : ""}
            </summary>
            <Feedback q={item} s={s} onReview={onReview} onSelectScope={onSelectScope} />
          </details>
        );
      })}
    </div>
  );
}

/** 仅预填范围，明确点击生成后才调用出题模型。 */
function NextPractice({
  sheet,
  onSelectScope,
}: {
  sheet: StudentSheet;
  onSelectScope?: (scope: PracticeScope) => void;
}) {
  const wrongItems = sheet.questions.filter(
    (q) => !sheet.withdrawn.includes(q.id) && sheet.results[q.id] === false && q.feedback?.kc,
  );
  const kcIds = [...new Set(wrongItems.map((q) => q.feedback!.kc.id))];
  const pointIds = [...new Set(wrongItems.flatMap((q) => (q.feedback?.point ? [q.feedback.point.id] : [])))];
  const label = kcIds.length ? "巩固错题知识点" : "再练一组新题";

  if (onSelectScope) {
    return (
      <button
        type="button"
        className="btn btn--primary"
        onClick={() =>
          onSelectScope(
            kcIds.length
              ? { kind: "kcs", ids: kcIds, ...(pointIds.length ? { preferPointIds: pointIds } : {}) }
              : { kind: "all" },
          )
        }
      >
        <BookOpen />
        {label}
      </button>
    );
  }

  const href = kcIds.length
    ? `/practice/${sheet.courseId}?kc=${encodeURIComponent(kcIds.join(","))}${
        pointIds.length ? `&prefer=${encodeURIComponent(pointIds.join(","))}` : ""
      }`
    : `/practice/${sheet.courseId}`;

  return (
    <Link className="btn btn--primary" href={href}>
      <BookOpen />
      {label}
    </Link>
  );
}
