import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom 不实现 <dialog> 的 showModal()/close()（ConfirmDialog 用原生 dialog）。
// 只在缺失时补上，浏览器 / 未来 jsdom 有实现时不会覆盖。
if (typeof HTMLDialogElement !== "undefined") {
  if (typeof HTMLDialogElement.prototype.showModal !== "function") {
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.open = true;
    };
  }
  if (typeof HTMLDialogElement.prototype.close !== "function") {
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.open = false;
    };
  }
}

// Testing Library 自动清理只在启用 vitest globals 时生效；这里显式收掉上一条用例的 DOM。
afterEach(() => {
  cleanup();
});
