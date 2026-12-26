import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    include: ["tests/**/*.test.ts"],
    globalSetup: "tests/setup.ts",
    testTimeout: 20_000,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://jackfield:jackfield@localhost:5432/jackfield_test",
      REDIS_URL: process.env.TEST_REDIS_URL ?? "redis://localhost:6379/9",
      SIM_DELAY: "0",
      ANTHROPIC_API_KEY: "test", OPENAI_API_KEY: "test", GOOGLE_API_KEY: "test",
    },
  },
});
