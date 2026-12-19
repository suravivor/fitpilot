import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "@cloudflare/next-on-pages": path.resolve(__dirname, "tests/stub-next-on-pages.ts") } },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
