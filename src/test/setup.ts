import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// Testing Library 自动清理只在启用 vitest globals 时生效；这里显式收掉上一条用例的 DOM。
afterEach(() => {
  cleanup();
});
