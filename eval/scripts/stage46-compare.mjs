import { existsSync, readFileSync } from "node:fs";

const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const sum = (list, fn) => list.reduce((s, x) => s + fn(x), 0);

const versions = [
  { tag: "v31", dir: "eval/runs/quiz45" },
  { tag: "v324", dir: "eval/runs/quiz45" },
  { tag: "v33", dir: "eval/runs/quiz46" },
];

const names = Array.from({ length: 6 }, (_, i) => ["1", "2", "repeat"].map((n) => `${i}-${n}`)).flat();

const loadGroup = (v, name) => {
  const file = `${v.dir}/${name}-${v.tag}.json`;
  return existsSync(file) ? read(file) : null;
};

const loadAudit = (v, name) => {
  const file = `${v.dir}/audit-${name}-${v.tag}.json`;
  return existsSync(file) ? read(file) : null;
};

const sets = names.map((name) => versions.map((v) => ({ v, name, g: loadGroup(v, name), a: loadAudit(v, name) })));

function summarize(label, indices, pairCheck) {
  console.log(`\n=== ${label} ===`);
  for (const idx of indices) {
    const v = versions[idx];
    const paired = sets.filter((pair) => pairCheck(pair) && pair[idx].g && pair[idx].a);
    const rows = paired.flatMap((pair) => {
      const { g, a } = pair[idx];
      return g.questions.map((q, j) => ({ ...a.rows[j], q, mode: g.mode, target: q.task.complexity }));
    });
    const practice = rows.filter((r) => r.mode === "practice");
    const single = rows.filter((r) => r.q.type === "single_choice");
    const cues = single.filter(({ q }) => {
      const lengths = q.options.map((o) => o.label.replace(/\s/g, "").length);
      const index = q.options.findIndex((o) => q.correctOptionIds.includes(o.id));
      const other = Math.max(...lengths.filter((_, j) => j !== index));
      return lengths[index] >= other * 1.6 && lengths[index] - other >= 10;
    });
    const allGroups = sets.map((pair) => pair[idx].g).filter(Boolean);
    const allCalls = allGroups.flatMap((g) => g.calls);
    console.log(v.tag, {
      completeGroups: `${allGroups.filter((g) => g.questions.length === g.count).length}/${allGroups.length}`,
      pairedGroups: paired.length,
      questions: rows.length,
      practiceQuestions: practice.length,
      calls: allCalls.length,
      ms: sum(allCalls, (c) => c.ms),
      tokens: sum(allCalls, (c) => (c.usage?.inputTokens ?? 0) + (c.usage?.outputTokens ?? 0)),
      practiceRepeats: practice.filter((r) => /^[HQ]\d+/.test(r.repeat)).length,
      historicalRepeats: practice.filter((r) => /^H\d+/.test(r.repeat)).length,
      absoluteTone: single.filter(
        ({ q }) =>
          q.options.filter(
            (o) =>
              !q.correctOptionIds.includes(o.id) &&
              /一定|永久|永远|必定|必然|只能|只要|只由|只取决于|不可能|无需任何|无论|绝不|总是|一律|任何情况下/.test(
                o.label,
              ),
          ).length >= 2,
      ).length,
      weakItems: rows.filter((r) => r.weak > 0).length,
      weakOptions: sum(rows, (r) => r.weak),
      wrongOptions: sum(rows, (r) => r.q.options.length - r.q.correctOptionIds.length),
      lengthCues: `${cues.length}/${single.length}`,
      difficultyMatch: `${rows.filter((r) => ["基础", "进阶", "挑战"][r.level - 1] === r.target).length}/${rows.length}`,
      tierStats: ["基础", "进阶", "挑战"].map((target) => {
        const part = rows.filter((r) => r.target === target);
        return {
          target,
          n: part.length,
          avgLevel: part.length ? Number((sum(part, (r) => r.level) / part.length).toFixed(2)) : null,
          dist: [1, 2, 3].map((lvl) => part.filter((r) => r.level === lvl).length),
        };
      }),
    });
  }
}

summarize(
  "Tri-way paired (v31 & v324 & v33 all complete + audited)",
  [0, 1, 2],
  (pair) => pair.every((x) => x.g && x.a && x.g.questions.length === x.g.count),
);

summarize(
  "Pairwise v324 vs v33 (both complete + audited)",
  [1, 2],
  (pair) =>
    [pair[1], pair[2]].every((x) => x.g && x.a && x.g.questions.length === x.g.count),
);
