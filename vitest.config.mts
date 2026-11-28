import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: {
    "@": fileURLToPath(new URL("./src", import.meta.url)),
    "server-only": fileURLToPath(new URL("./tests/server-only.ts", import.meta.url)),
  } },
  test: {
    environment: "node",
    include: ["tests/auth/**/*.test.ts", "tests/db/**/*.test.ts", "tests/api/**/*.test.ts", "tests/suggestions/**/*.test.ts", "tests/llm/**/*.test.ts", "tests/jobs/**/*.test.ts", "tests/scores/**/*.test.ts"],
    clearMocks: true,
    // Tests never call the real Claude API, even when a developer's shell has a key.
    env: { ANTHROPIC_API_KEY: "" },
  },
});
