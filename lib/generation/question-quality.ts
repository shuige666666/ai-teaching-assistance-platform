import type { QuestionTask } from "@/lib/domain/assessment";

/** 有历史时换设问方向，补题时换任务，避免反复复制讲稿示例。 */
export function designTask(task: QuestionTask, hasHistory: boolean, retry: boolean) {
  if (task.complexity === "基础") {
    return (hasHistory ? "换一个观测，从结果识别先决条件。" : "给一条具体记录，从观测识别所在阶段或对应概念。") +
      "严格使用短选项单选题。先从课内选出四个真实存在的同类概念、动作或相邻阶段，再给足恰好指向一个选项的观测。" +
      "每项只写一个短语或数值，中文不超过12字。禁止四句长解释、虚构过程、题干照抄答案。每项理由指出什么不同条件下才会选它。";
  }
  if (/URL|网址|域名/i.test(task.point.name) && task.action === "反向推理") {
    return "比较两份不同的延迟日志，区分解析前后故障及验证办法。用中文名称代指地址，严禁写出网址。";
  }
  if (/URL|网址|域名/i.test(task.point.name)) {
    return "用流程日志中缺失的步骤考查该环节。已知协议、主机名和路径三个字段，问哪个字段交给下一步及原因。所有字段只写中文名称，不给具体值、示例地址或链接。";
  }
  if (!hasHistory && !retry) return undefined;
  const alternatives: Record<string,string> = {
    过程推演: "给出执行后的状态，反推上一步发生了什么。禁止复用课件示例的操作序列。",
    情境应用: "给出已经发生的结果，找出能改变结果的最小改动及原因。不要再问原操作的结果。",
    误区诊断: "提供一段具体错误解释，找出最先出错的环节。",
    条件判断: "只改变一个前提，判断原结论的适用边界。",
    反向推理: "比较两种都能解释现象的假设，选能区分二者的观测。",
  };
  return retry ? "改为核对两名学习者的解释，判断谁遗漏了哪一条必要条件，并在题设中给足规则。" : alternatives[task.action];
}

/** 用语气排除两个以上错误项时，要求改为同条件下的相邻误区。 */
export function toneCue(labels: string[], correct: number[]) {
  const absolute = /一定|永久|永远|必定|必然|只能|只要|只由|只取决于|不可能|无需任何|无论|绝不|总是|一律|任何情况下/;
  return correct.every(i => !absolute.test(labels[i])) &&
    labels.filter(label => absolute.test(label)).length >= 2;
}

/** 将标签转换成可核对的作答要求，换题和跨批补题沿用原任务。 */
export function reasoningTarget(task: QuestionTask) {
  switch (task.complexity) {
    case "基础":
      return "只用一个概念或一步判断，识别例子或必要条件。不要多步运算。";
    case "进阶":
      return "必须先据条件确定中间状态，再据此判断后果。解析点明中间状态。";
    case "挑战":
      return "给出两个可比较的条件或方案，改变一个关键条件，要求先推演原结果，再推演变化并定位差异原因。缺少任一推演不能作答。解析对照两条路径。";
  }
}

export const qualityRules = `
先为题干补足限定，避免泛问“下列哪项可能正确”。每组选项使用同一种断言强度，不允许正确项带“可能”而其他项用“一定、必须、永远、只由、永久”等绝对词。
基础题：给具体观测或明确条件，再让四项只填同一空位，均为同类的短术语、相邻动作或状态，不在选项解释原因。每项都必须能在一个相近但不同的条件下成立，理由要说清把哪个条件搞混了。不要用常识可排除的荒唐因果。
进阶题：错误项来自不同中间状态。挑战题：设两步串联变化，再问改变一个输入后两个方案各自的结果。四个选项尽量采用相同结构的结果对，三种错法分别只算对前者、只算对后者、误用同一规则。不能只靠识别术语作答。
逐题遵循 reasoningTarget，考点由 name 决定，不能用相邻考点替代。难度来自必要的推理，不靠题长、多选或生僻知识。必须能仅凭讲稿和题设解出，遇到未教的规则就在题设中给出。涉及网络时只用“协议、主机名、路径”等文字，不写完整网址、www、链接或标签。
对照历史题和本批其他题，先确定“已知条件→所用规则→待求量”。同一考点可以改成从结果反推条件、找最早错误步骤、比较两种方案或选择最小修改。只换人名、数字、选项顺序、正反措辞仍属重复。遇到已用过的任务，换待求量及解法。
每题四个句式、精度和长度相近的平行选项，把共享的条件放在题干。正确项不要单独附带解释。每个干扰项对应一种不同且合理的错法，如漏掉一步、把相邻规则用错、混淆必要和充分条件。数值项由真实错误计算得到。逐项理由写明错在哪里。不要靠“总是、完全、必然、永远”等措辞或无关概念凑错项。
`;

export const qualityReview = `
在 answers 外另返回 issues 数组，每题一个字符串，无问题填空串。仅标记有明确证据的问题：
若与历史或本批前题的求解路径和待求量一致，仅换数字、措辞或背景，标记“重复：对应题号和相同路径”。同考点不同推理不算重复。
若至少两个干扰项无需学过就能从措辞或无关性排除，标记“干扰：具体问题”。若挑战题直接背一句定义即可作答，标记“难度：缺少对照推演”。请独立解题，历史题只用于比对，不作为依据。`;

/** 识别仅替换数字及符号的同模板题，短题交给盲审判断。 */
export function sameTemplate(prompt: string, history: Iterable<string>) {
  const key = (s: string) => s.toLowerCase().replace(/\d+(?:\.\d+)?/g, "#").replace(/[\s，。！？、；：,.?!;:]/g, "");
  const target = key(prompt);
  return target.length >= 16 && Array.from(history).some((old) => key(old) === target);
}

/** 只有明显的单选长度暗示才触发一次润色，避免惩罚数值题。 */
export function lengthCue(labels: string[], correct: number[]) {
  if (correct.length !== 1) return false;
  const lengths = labels.map((label) => label.replace(/\s/g, "").length);
  const best = lengths[correct[0]];
  const other = Math.max(...lengths.filter((_, i) => i !== correct[0]));
  return best >= other * 1.6 && best - other >= 10;
}
