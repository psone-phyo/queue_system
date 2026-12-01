import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    fileParallelism: false,
    hookTimeout: 60000,
    // Self-contained test environment so CI works without any .env file.
    // These are throwaway values; real secrets are never needed for tests
    // (Mongo is in-memory and Redis is mocked).
    env: {
      NODE_ENV: "test",
      CLIENT_URL: "http://localhost:5173",
      JWT_ACCESS_SECRET: "test-access-secret-test-access-secret-0123456789",
      JWT_REFRESH_SECRET: "test-refresh-secret-test-refresh-secret-0123456789",
    },
  },
});
