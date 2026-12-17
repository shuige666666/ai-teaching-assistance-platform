"use client";

import { useState } from "react";
import { FINAL_COUNTS, makePlanSlots } from "@/lib/domain/assessment";
import type { SceneOutline } from "@/lib/domain/schemas";

/** 大纲审核时逐题按 KC 分组分配细分考点，独立于教学页讲稿文本。 */
export function AssessmentSettings({
  outline,
  teachingOutlines,
  disabled,
  change,
}: {
  outline: SceneOutline;
  teachingOutlines: readonly SceneOutline[];
  disabled: boolean;
  change: (patch: Partial<SceneOutline>) => void;
}) {
  const plan = outline.assessmentPlan;
  const [misconceptionsDraft, setMisconceptionsDraft] = useState(
    () => outline.misconceptions?.join("；") ?? "",
  );
  if (!plan || !("kcs" in plan) || !Array.isArray(plan.slots)) return null;

  const pageOrderById = new Map(teachingOutlines.map((page) => [page.id, page.order]));
  const coveredPointIds = new Set(plan.slots);
  const coveredKcIds = new Set(
    plan.slots
      .map((id) => plan.points.find((pt) => pt.id === id)?.kcId)
      .filter((id): id is string => Boolean(id)),
  );
  const uncoveredKcs = plan.kcs.filter((kc) => !coveredKcIds.has(kc.id));
  const rawMisconceptionItems = misconceptionsDraft
    .split(/[;；]/)
    .map((v) => v.trim())
    .filter(Boolean);

  return (
    <fieldset disabled={disabled} className="assessment-settings">
      <legend>课程末测 · 统一交卷</legend>
      <div className="segmented">
        {FINAL_COUNTS.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={plan.slots.length === n}
            className={plan.slots.length === n ? "is-active" : ""}
            onClick={() =>
              change({
                assessmentPlan: {
                  ...plan,
                  slots: makePlanSlots(plan.kcs, plan.points, n, plan.slots),
                },
              })
            }
          >
            {n} 题
          </button>
        ))}
      </div>
      {plan.slots.map((id, i) => (
        <label className="field" key={i}>
          第 {i + 1} 题
          <select
            value={id}
            onChange={(e) =>
              change({
                assessmentPlan: {
                  ...plan,
                  slots: plan.slots.map((v, j) => (j === i ? e.target.value : v)),
                },
              })
            }
          >
            {plan.kcs.map((kc) => {
              const kcPoints = plan.points.filter((p) => p.kcId === kc.id);
              if (!kcPoints.length) return null;
              return (
                <optgroup key={kc.id} label={kc.name}>
                  {kcPoints.map((p) => {
                    const order = pageOrderById.get(p.outlineId);
                    return (
                      <option key={p.id} value={p.id}>
                        {p.name}{order ? ` · 第 ${order} 页` : ""}
                      </option>
                    );
                  })}
                </optgroup>
              );
            })}
          </select>
        </label>
      ))}
      <small>
        本次覆盖 {coveredKcIds.size} / {plan.kcs.length} 个知识点 · {coveredPointIds.size} / {plan.points.length} 个考点。
        {uncoveredKcs.length > 0 && ` 未覆盖知识点：${uncoveredKcs.map((k) => k.name).join("、")}（可在独立练习巩固）。`}
      </small>
      <label className="field">
        考查重点
        <input
          maxLength={300}
          value={outline.assessmentFocus ?? ""}
          onChange={(e) => change({ assessmentFocus: e.target.value || undefined })}
        />
      </label>
      <label className="field">
        常见误区（用中文分号隔开，最多 3 项）
        <input
          value={misconceptionsDraft}
          onChange={(e) => {
            const raw = e.target.value;
            setMisconceptionsDraft(raw);
            change({
              misconceptions: raw
                .split(/[;；]/)
                .map((v) => v.trim())
                .filter(Boolean)
                .slice(0, 3),
            });
          }}
        />
        {rawMisconceptionItems.length > 3 && (
          <small className="kc-inline-warn">超出 3 项的部分在保存时将被忽略。</small>
        )}
      </label>
    </fieldset>
  );
}
