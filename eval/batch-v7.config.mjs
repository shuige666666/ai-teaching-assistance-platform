import base from "../vitest.config.mjs";

const batchV7Config = {
  ...base,
  test: {
    include: ["eval/scripts/batch-generate-v7-courses.ts"],
    testTimeout: 3600000,
  },
};

export default batchV7Config;
