"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Flag, Lightbulb, RotateCcw, BookOpen, ArrowLeft } from "lucide-react";
import type { Point } from "@/lib/domain/assessment";
import { PRACTICE_COUNTS } from "@/lib/domain/assessment";
import type { StudentSheet } from "@/lib/domain/quiz-session";

type Props = {
  courseId: string;
  points: Point[];
  focus?: string[];
  finalCount?: number;
  onFinish?: () => void;
  onReview?: (id: string) => void;
};
type Item = StudentSheet["questions"][number];

/** 学习端只读取当前答卷允许展示的字段。 */
async function send(url: string, data?: object): Promise<StudentSheet> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    keepalive: true,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? "请求失败，请重试");
  return body;
}

/** 按真实作答给出反馈，未答题不视作错误证据。 */
function Feedback({ q, s, onReview }: { q: Item; s: StudentSheet; onReview?: Props["onReview"] }) {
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
            {String.fromCharCode(65 + i)}　{opt.label} {selected ? " · 你的选择" : ""}{" "}
            {correct ? " · 正确选项" : ""}
            {selected && !correct && fb.reasons?.[i] && <small>{fb.reasons[i]}</small>}
          </div>
        );
      })}
      <p>{fb.explanation}</p>
      {fb.point && (
        <div className="sheet-actions">
          <Link
            className="btn btn--soft btn--sm"
            href={`/practice/${s.courseId}?focus=${encodeURIComponent(fb.point.id)}`}
          >
            练习这个知识点
          </Link>
          {onReview ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onReview(fb.point!.outlineId)}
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

/** 课末测验与课程练习共用一份服务端进度。播放重置不重新创建答卷。 */
export function QuizWorkspace({ courseId, points, focus = [], finalCount, onFinish, onReview }: Props) {
  const final = !!finalCount;
  const url = `/api/courses/${courseId}/quiz-sessions`;
  const [history, setHistory] = useState<StudentSheet[]>([]);
  const [s, setSheet] = useState<StudentSheet>();
  const [count, setCount] = useState(6);
  const [single, setSingle] = useState(false);
  const [scope, setScope] = useState<"all" | "selected" | "wrong">(focus.length ? "selected" : "all");
  const [picked, setPicked] = useState(focus);
  const [busy, setBusy] = useState("正在读取进度");
  const [error, setError] = useState("");
  const [check, setCheck] = useState(false);
  const [review, setReview] = useState<number>();
  const [unsaved, setUnsaved] = useState(false);
  const questionRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    fetch(url, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error("无法读取答卷，请检查数据库迁移");
        const rows: StudentSheet[] = await r.json();
        if (active) setHistory(rows);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setBusy("");
      });
    return () => {
      active = false;
    };
  }, [url]);
  useEffect(() => {
    questionRef.current?.focus();
  }, [s?.index, check, review]);
  const records = history.filter((r) => r.mode === (final ? "final" : "practice"));
  const wrong = [
    ...new Set(
      history.flatMap((r) =>
        r.questions.flatMap((q) =>
          r.results[q.id] === false && q.feedback?.point ? [q.feedback.point.id] : [],
        ),
      ),
    ),
  ].filter((id) => points.some((p) => p.id === id));
  const selected = scope === "all" ? [] : scope === "wrong" ? wrong : picked;
  const pending = records.find((r) => !r.finished && !r.withdrawn.length);
  const answered = s?.questions.filter((q) => s.answers[q.id]?.length).length ?? 0;
  const q = s?.questions[s.index];

  /** 仅在服务端确认后显示保存成功，单步失败可原地重试。 */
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
  function show(row: StudentSheet) {
    setSheet(row);
    setHistory((old) => [row, ...old.filter((r) => r.id !== row.id)]);
    setCheck(false);
    setReview(undefined);
    setUnsaved(false);
  }
  /** 每批保存后再请求下一批，重试沿用同一份练习。 */
  async function fill(row: StudentSheet) {
    show(row);
    while (row.questions.length < row.count) {
      setBusy(`正在生成并复核 · 已完成 ${row.questions.length}/${row.count}`);
      try {
        row = await send(url, { kind: "generate", id: row.id, version: row.version });
      } catch (e) {
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) {
          const latest = ((await res.json()) as StudentSheet[]).find((r) => r.id === row.id);
          if (latest) show(latest);
        }
        throw e;
      }
      show(row);
    }
  }
  function start() {
    void run("正在准备题目", async () => {
      const row = await send(url, {
        kind: "start",
        mode: final ? "final" : "practice",
        requestId: crypto.randomUUID(),
        points: selected,
        count,
        single,
      });
      await fill(row);
    });
  }
  function save(patch: Partial<StudentSheet>, submit = false) {
    if (!s || busy) return;
    const next = { ...s, ...patch };
    setSheet(next);
    setUnsaved(true);
    void run(submit ? "正在提交" : "保存中", async () => {
      const row = await send(url, {
        kind: "save",
        id: s.id,
        version: s.version,
        answers: next.answers,
        index: next.index,
        marked: next.marked,
        submit,
      });
      show(row);
      if (submit && row.finished) onFinish?.();
      if (submit && !final && !row.finished) setReview(s.index);
    });
  }
  const primary = "btn btn--primary";
  const ghost = "btn btn--secondary";
  const choices = points.filter((p) => selected.includes(p.id));
  const recordList = (
    <aside className="sheet-aside">
      <h3>{final ? "测验记录" : "本课练习记录"}</h3>
      {!records.length && <p>还没有记录，开始后可随时回来继续。</p>}
      {records.map((r) => (
        <button key={r.id} type="button" disabled={!!busy} onClick={() => show(r)}>
          <strong>
            {r.finished
              ? `答对 ${Object.values(r.results).filter(Boolean).length}/${r.count - r.withdrawn.length}`
              : `继续 · 已答 ${Object.values(r.answers).filter((a) => a.length).length}/${r.count}`}
          </strong>
          <small>{new Date(r.updatedAt).toLocaleString("zh-CN")}</small>
        </button>
      ))}
    </aside>
  );
  const incomplete = s && s.questions.length < s.count;
  return (
    <div className="sheet-layout" data-testid="quiz-workspace">
      <section className="sheet-body">
        {error && (
          <div role="alert" className="notice notice--danger">
            {error}
            {unsaved && (
              <button className={ghost} onClick={() => save({})}>
                重试保存
              </button>
            )}
          </div>
        )}
        {busy && !s?.questions.length && (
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
                  <div className="point-options">
                    {points.map((p) => (
                      <label key={p.id}>
                        <input
                          type="checkbox"
                          checked={picked.includes(p.id)}
                          onChange={(e) =>
                            setPicked(
                              e.target.checked ? [...picked, p.id] : picked.filter((id) => id !== p.id),
                            )
                          }
                        />
                        {p.name}
                      </label>
                    ))}
                  </div>
                )}
                {scope === "wrong" && (
                  <p>
                    {wrong.length
                      ? choices.map((p) => p.name).join("、")
                      : "暂无可用错题，请选择全课综合或指定知识点。"}
                  </p>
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
                  <input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} />{" "}
                  只练单选题
                </label>
                <small>逐题提交，答后查看解析。生成新题将使用当前配置的模型。</small>
              </>
            )}
            <button
              className={pending ? ghost : primary}
              disabled={!!busy || (scope !== "all" && (!choices.length || choices.length > count))}
              onClick={start}
            >
              {final ? (records.length ? "重新测验" : "开始测验") : `生成 ${count} 道练习题`}
              <ArrowRight />
            </button>
            {choices.length > count && <small>选择的知识点多于题数，请减少范围。</small>}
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
          <div className="quiz-card sheet-config">
            <p className="eyebrow">{final ? "测验结果" : "本轮小结"}</p>
            <h2>
              答对 {Object.values(s.results).filter(Boolean).length} / {s.count - s.withdrawn.length}
            </h2>
            {!!s.withdrawn.length && <p>教师已撤回 {s.withdrawn.length} 道题，本次成绩已排除这些题目。</p>}
            <p>
              未答 {s.questions.filter((x) => !s.withdrawn.includes(x.id) && !s.answers[x.id]?.length).length}{" "}
              题 · 使用提示 {s.hints.length} 题 · 独立答对{" "}
              {s.questions.filter((x) => s.results[x.id] && !s.hints.includes(x.id)).length} 题
            </p>
            <NextPractice sheet={s} />
            <section aria-label="学习分析">
              <h3>按考点回顾</h3>
              {[...new Set(s.questions.map((item) => item.feedback?.point?.name))].map((name) => {
                if (!name) return null;
                const group = s.questions.filter((item) => item.feedback?.point?.name === name);
                const attempts = group.filter((item) => Object.hasOwn(s.results, item.id));
                return <p key={name}>{name} · {attempts.length
                  ? `答对 ${attempts.filter((item) => s.results[item.id]).length}/${attempts.length}`
                  : "未作答"}{group.length > attempts.length && attempts.length > 0 && ` · 未答 ${group.length - attempts.length}`}</p>;
              })}
            </section>
            {s.questions.map((item, i) =>
              s.withdrawn.includes(item.id) ? (
                <p key={item.id}>第 {i + 1} 题 · 已撤回</p>
              ) : (
                <details key={item.id} open={!s.results[item.id]}>
                  <summary>
                    第 {i + 1} 题 ·{" "}
                    {s.results[item.id] === undefined ? "未答" : s.results[item.id] ? "正确" : "答错"}　
                    {item.feedback?.point?.name}
                  </summary>
                  <Feedback q={item} s={s} onReview={onReview} />
                </details>
              ),
            )}
          </div>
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
                  save({ index: i });
                }}
              >
                第 {i + 1} 题 · {s.answers[item.id]?.length ? "已答" : "未答"}{" "}
                {s.marked.includes(i) ? " · 待检查" : ""}
              </button>
            ))}
            <button className={primary} disabled={!!busy} onClick={() => save({}, true)}>
              确认交卷{answered < s.count ? `（还有 ${s.count - answered} 题未答）` : ""}
            </button>
          </div>
        ) : review !== undefined ? (
          <div className="quiz-card sheet-config">
            <p className="eyebrow">{s.results[s.questions[review].id] ? "回答正确" : "再想一步"}</p>
            <Feedback q={s.questions[review]} s={s} />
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
                  const list = s.answers[q.id] ?? [];
                  const active = list.includes(o.id);
                  return (
                    <label key={o.id} className={`quiz-option${active ? " is-selected" : ""}`}>
                      <input
                        type={q.type === "single_choice" ? "radio" : "checkbox"}
                        disabled={!!busy}
                        name={q.id}
                        checked={active}
                        onChange={() =>
                          save({
                            answers: {
                              ...s.answers,
                              [q.id]:
                                q.type === "single_choice"
                                  ? [o.id]
                                  : active
                                    ? list.filter((v) => v !== o.id)
                                    : [...list, o.id],
                            },
                          })
                        }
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
                      onClick={() => save({ index: s.index - 1 })}
                    >
                      <ArrowLeft />
                      上一题
                    </button>
                    <button
                      className="btn btn--ghost"
                      disabled={!!busy}
                      onClick={() =>
                        save({
                          marked: s.marked.includes(s.index)
                            ? s.marked.filter((i) => i !== s.index)
                            : [...s.marked, s.index],
                        })
                      }
                    >
                      <Flag />
                      {s.marked.includes(s.index) ? "取消标记" : "标记"}
                    </button>
                    <button
                      className={primary}
                      disabled={!!busy}
                      onClick={() =>
                        s.index + 1 === s.count ? setCheck(true) : save({ index: s.index + 1 })
                      }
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
                        void run("读取提示", async () =>
                          show(await send(url, { kind: "hint", id: s.id, version: s.version })),
                        )
                      }
                    >
                      <Lightbulb />
                      给我提示
                    </button>
                    <button
                      className={primary}
                      disabled={!!busy || !s.answers[q.id]?.length}
                      onClick={() => save({}, true)}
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
            disabled={!!busy || unsaved}
            onClick={() => {
              setSheet(undefined);
              setError("");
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
            已答 {answered} / {s.count}　{busy || (!unsaved ? "已保存" : "未保存")}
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
                  save({ index: i });
                } else setReview(i < s.index ? i : undefined);
              }}
            >
              <span>
                {i + 1}　{s.answers[item.id]?.length ? "已答" : "未答"}
              </span>
              {s.marked.includes(i) ? (
                <Flag aria-label="待检查" />
              ) : s.answers[item.id]?.length ? (
                <CheckCircle2 />
              ) : null}
            </button>
          ))}
          {final && (
            <button disabled={!!busy} onClick={() => setCheck(true)}>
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

/** 仅预填范围，明确点击生成后才调用出题模型。 */
function NextPractice({ sheet }: { sheet: StudentSheet }) {
  const ids = [
    ...new Set(
      sheet.questions.flatMap((q) =>
        sheet.results[q.id] === false && q.feedback?.point ? [q.feedback.point.id] : [],
      ),
    ),
  ];
  return (
    <a
      className="btn btn--primary"
      href={`/practice/${sheet.courseId}?focus=${encodeURIComponent(ids.join(","))}`}
    >
      <BookOpen />
      {ids.length ? "巩固错题考点" : "再练一组新题"}
    </a>
  );
}
