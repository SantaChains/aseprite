import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 60000,
    // Vitest 4: sequential execution in a single worker pool
    fileParallelism: false,
    maxWorkers: 1,
  },
});