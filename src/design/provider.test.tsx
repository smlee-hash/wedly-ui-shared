// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { WedlyDesignProvider } from "./provider";

vi.mock("./global-toaster", () => {
  throw new Error("알림 조각을 받지 못했습니다");
});

afterEach(() => vi.restoreAllMocks());

it("알림 조각을 못 받아도 화면은 그대로 남는다", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(<WedlyDesignProvider><p>업무 화면</p></WedlyDesignProvider>);
    await vi.dynamicImportSettled();
  });
  expect(host.textContent).toBe("업무 화면");
  act(() => root.unmount());
});
