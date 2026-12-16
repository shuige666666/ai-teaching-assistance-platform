import { FINAL_COUNTS, makePlan } from "@/lib/domain/assessment";
import type { SceneOutline } from "@/lib/domain/schemas";

/** 大纲审核时逐题分配目标，独立于模型的自由文本。 */
export function AssessmentSettings({
  outline,
  disabled,
  change,
}: {
  outline: SceneOutline;
  disabled: boolean;
  change: (patch: Partial<SceneOutline>) => void;
}) {
  const plan = outline.assessmentPlan;
  if (!plan) return null;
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
            onClick={() => change({ assessmentPlan: makePlan(plan.points, n, plan.slots) })}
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
                assessmentPlan: { ...plan, slots: plan.slots.map((v, j) => (j === i ? e.target.value : v)) },
              })
            }
          >
            {plan.points.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      ))}
      <small>
        本次覆盖 {new Set(plan.slots).size} / {plan.points.length} 个知识点，其他考点可以单独练习。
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
          defaultValue={outline.misconceptions?.join("；")}
          onChange={(e) =>
            change({
              misconceptions: e.target.value
                .split(/[;；]/)
                .map((v) => v.trim())
                .filter(Boolean)
                .slice(0, 3),
            })
          }
        />
      </label>
    </fieldset>
  );
}
