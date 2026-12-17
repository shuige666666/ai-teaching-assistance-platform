import base from "../vitest.config.mjs";

const quiz46Config = {
  ...base,
  test: {
    include: ["eval/scripts/stage46-eval.ts"],
    testTimeout: 3600000,
  },
};

export default quiz46Config;
