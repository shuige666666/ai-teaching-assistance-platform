import base from "../vitest.config.mjs";

// 真实模型评测单独运行，普通测试不会触发付费请求。
export default { ...base, test: { include: ["eval/scripts/quiz-live.ts"], testTimeout: 1800000 } };
