import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: {
    "@": fileURLToPath(new URL("./src", import.meta.url)),
    "server-only": fileURLToPath(new URL("./tests/server-only.ts", import.meta.url)),
  } },
  test: {
    environment: "node",
    include: ["tests/auth/**/*.test.ts", "tests/db/**/*.test.ts", "tests/api/**/*.test.ts", "tests/suggestions/**/*.test.ts", "tests/llm/**/*.test.ts", "tests/jobs/**/*.test.ts", "tests/scores/**/*.test.ts", "tests/engine/**/*.test.ts", "tests/pulls/**/*.test.ts", "tests/ui/**/*.test.ts"],
    clearMocks: true,
    // Tests never call the real Claude API, engine, or PostHog, even when a developer's shell has keys.
    env: { ANTHROPIC_API_KEY: "", ENGINE_SECRET: "", NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN: "" },
  },
});
