import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: { "@raycast/api": path.resolve(__dirname, "tests", "raycastApi.tsx") },
  },
  test: { include: ["tests/**/*.test.{ts,tsx}"], environment: "node" },
});
