import { defineConfig } from "vitest/config";

/** The Worker and the command as they're built, with a browser. Slower: `npm run test:built`. */
export default defineConfig({
  test: {
    include: ["test/built/**/*.test.ts", "test/worker/**/*.test.ts"],
    globalSetup: "test/support/build.ts",
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // Each starts servers and a browser
    maxWorkers: 2,
  },
});
