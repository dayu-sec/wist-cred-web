import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// 与 `vite.config.ts` 分开：dev 代理/版本注入只在跑页面时需要，测试只要 jsdom + React。
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./src/test/setup.ts"],
  },
});
