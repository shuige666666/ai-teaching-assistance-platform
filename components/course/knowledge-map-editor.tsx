"use client";

import { Plus, Trash2 } from "lucide-react";
import type { AssessmentPlan, KnowledgeComponent, Point } from "@/lib/domain/assessment";
import type { SceneOutline } from "@/lib/domain/schemas";

export function KnowledgeMapEditor({
  plan,
  teachingOutlines,
  disabled,
  changedKeyPointPages,
  onChange,
}: {
  plan: AssessmentPlan;
  teachingOutlines: readonly SceneOutline[];
  disabled: boolean;
  changedKeyPointPages: ReadonlySet<string>;
  onChange: (nextPlan: AssessmentPlan) => void;
}) {
  const slotSet = new Set(plan.slots);
  const coveredKcIds = new Set(
    plan.slots
      .map((pointId) => plan.points.find((pt) => pt.id === pointId)?.kcId)
      .filter((id): id is string => Boolean(id)),
  );
  const provisionalCount = plan.kcs.filter((kc) => kc.status === "provisional").length;
  const pageById = new Map(teachingOutlines.map((outline) => [outline.id, outline]));
  const hasEmptyKc = plan.kcs.some((kc) => !plan.points.some((pt) => pt.kcId === kc.id));

  function updateKc(kcId: string, patch: Partial<KnowledgeComponent>) {
    onChange({
      ...plan,
      kcs: plan.kcs.map((kc) => (kc.id === kcId ? { ...kc, ...patch } : kc)),
    });
  }

  function addKc() {
    if (plan.kcs.length >= 12 || plan.points.length >= 35 || !teachingOutlines[0]) return;
    const kcId = `tmp:kc-${crypto.randomUUID()}`;
    const pointId = `tmp:pt-${crypto.randomUUID()}`;
    const index = plan.kcs.length + 1;
    onChange({
      ...plan,
      kcs: [...plan.kcs, { id: kcId, name: `新知识点 ${index}`, status: "confirmed" }],
      points: [
        ...plan.points,
        { id: pointId, kcId, name: `新考点 ${index}`, outlineId: teachingOutlines[0].id },
      ],
    });
  }

  function deleteKc(kcId: string) {
    if (plan.kcs.length <= 1 || plan.points.some((pt) => pt.kcId === kcId)) return;
    onChange({
      ...plan,
      kcs: plan.kcs.filter((kc) => kc.id !== kcId),
    });
  }

  function addPoint(kcId: string) {
    if (plan.points.length >= 35 || !teachingOutlines[0]) return;
    const index = plan.points.length + 1;
    onChange({
      ...plan,
      points: [
        ...plan.points,
        { id: `tmp:pt-${crypto.randomUUID()}`, kcId, name: `新增考点 ${index}`, outlineId: teachingOutlines[0].id },
      ],
    });
  }

  function updatePoint(pointId: string, patch: Partial<Point>) {
    onChange({
      ...plan,
      points: plan.points.map((pt) => (pt.id === pointId ? { ...pt, ...patch } : pt)),
    });
  }

  function deletePoint(pointId: string) {
    if (plan.points.length <= 1 || slotSet.has(pointId)) return;
    onChange({
      ...plan,
      points: plan.points.filter((pt) => pt.id !== pointId),
    });
  }

  return (
    <details className="kc-panel" open={provisionalCount > 0 || changedKeyPointPages.size > 0}>
      <summary className="kc-panel__summary">
        <span>
          本课知识点 · {plan.kcs.length} 个知识点 · {plan.points.length} 个考点 · 末测覆盖 {coveredKcIds.size}/{plan.kcs.length}
        </span>
        {provisionalCount > 0 && <span className="kc-badge kc-badge--provisional">{provisionalCount} 组待整理</span>}
      </summary>
      <div className="kc-panel__body">
        <p className="kc-panel__hint">
          知识点用于学生练习范围和掌握度分析，细分考点用于按题出题。调整后请点“保存人工修改”或“确认并生成”。
        </p>
        {provisionalCount > 0 && (
          <p className="kc-panel__warning">
            存在 {provisionalCount} 个临时分组（provisional）：请确认或合并后点击“标为已确认”；未整理的临时组仅支持普通教学，不会进入知识追踪模型。
          </p>
        )}
        {changedKeyPointPages.size > 0 && (
          <p className="kc-panel__notice">
            已修改教学页要点，请核对下方关联考点是否需要同步调整。
          </p>
        )}
        {hasEmptyKc && (
          <p className="kc-panel__warning">
            存在未分配考点的空知识点，保存前请为其添加至少一个考点或删除该空知识点。
          </p>
        )}

        <div className="kc-groups">
          {plan.kcs.map((kc) => {
            const kcPoints = plan.points.filter((pt) => pt.kcId === kc.id);
            const assignedCount = kcPoints.filter((pt) => slotSet.has(pt.id)).length;
            return (
              <fieldset key={kc.id} disabled={disabled} className="kc-group">
                <div className="kc-group__head">
                  <input
                    aria-label={`知识点名称：${kc.name}`}
                    value={kc.name}
                    maxLength={80}
                    onChange={(e) => updateKc(kc.id, { name: e.target.value })}
                  />
                  {kc.status === "provisional" && (
                    <button
                      type="button"
                      className="btn btn--soft btn--sm"
                      onClick={() => updateKc(kc.id, { status: "confirmed" })}
                    >
                      标为已确认
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    disabled={disabled || kcPoints.length > 0 || plan.kcs.length <= 1}
                    title={kcPoints.length > 0 ? "请先移走或删除该知识点下的考点" : "删除空知识点"}
                    onClick={() => deleteKc(kc.id)}
                  >
                    <Trash2 aria-hidden="true" />
                    删除
                  </button>
                </div>
                <div className="kc-group__meta">
                  <input
                    aria-label={`知识点说明：${kc.name}`}
                    placeholder="可选简短边界说明（供教师与出题使用，不对学生答前展示）"
                    value={kc.description ?? ""}
                    maxLength={240}
                    onChange={(e) => updateKc(kc.id, { description: e.target.value || undefined })}
                  />
                  <small>
                    {kcPoints.length} 个考点 · 末测 {assignedCount} 题
                    {kc.status === "provisional" ? " · 临时组" : ""}
                  </small>
                </div>

                <div className="kc-points">
                  {kcPoints.map((pt) => {
                    const inSlot = slotSet.has(pt.id);
                    const sourcePage = pageById.get(pt.outlineId);
                    const sourceChanged = changedKeyPointPages.has(pt.outlineId);
                    return (
                      <div key={pt.id} className={`kc-point-row${sourceChanged ? " is-source-changed" : ""}`}>
                        <input
                          aria-label={`考点名称：${pt.name}`}
                          value={pt.name}
                          maxLength={160}
                          onChange={(e) => updatePoint(pt.id, { name: e.target.value })}
                        />
                        <select
                          aria-label={`考点所属知识点：${pt.name}`}
                          value={pt.kcId}
                          onChange={(e) => updatePoint(pt.id, { kcId: e.target.value })}
                        >
                          {plan.kcs.map((targetKc) => (
                            <option key={targetKc.id} value={targetKc.id}>
                              {targetKc.name}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label={`考点来源页面：${pt.name}`}
                          value={pt.outlineId}
                          title={sourcePage ? `第 ${sourcePage.order} 页 · ${sourcePage.title}` : undefined}
                          onChange={(e) => updatePoint(pt.id, { outlineId: e.target.value })}
                        >
                          {teachingOutlines.map((page) => (
                            <option key={page.id} value={page.id}>
                              第 {String(page.order).padStart(2, "0")} 页 · {page.title}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={disabled || inSlot || plan.points.length <= 1}
                          title={inSlot ? "已被末测题位使用，请先在下方末测设置中更换题位" : "删除考点"}
                          onClick={() => deletePoint(pt.id)}
                        >
                          删除
                        </button>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="btn btn--secondary btn--sm"
                  disabled={disabled || plan.points.length >= 35}
                  onClick={() => addPoint(kc.id)}
                >
                  <Plus aria-hidden="true" />
                  新增考点
                </button>
              </fieldset>
            );
          })}
        </div>

        <button
          type="button"
          className="btn btn--secondary btn--sm"
          disabled={disabled || plan.kcs.length >= 12 || plan.points.length >= 35}
          onClick={addKc}
        >
          <Plus aria-hidden="true" />
          新建知识点
        </button>
      </div>
    </details>
  );
}
