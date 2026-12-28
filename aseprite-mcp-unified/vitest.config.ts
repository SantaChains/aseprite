import { defineConfig } from "vitest/config";

// Split test tiers so pure unit tests run in parallel (measured ~10s vs ~31s
// serial, 25/25 pass; all bind ephemeral port:0), while real-Aseprite e2e suites
// keep single-worker sequential execution to avoid GUI/bridge port contention.
export default defineConfig({
  test: {
    environment: "node",
    testTimeout: 60000,
    hookTimeout: 60000,
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["test/unit/**/*.test.ts"],
          fileParallelism: true,
          maxWorkers: 4,
        },
      },
      {
        extends: true,
        test: {
          name: "e2e",
          include: ["test/e2e/**/*.test.ts"],
          fileParallelism: false,
          maxWorkers: 1,
        },
      },
    ],
  },
});
