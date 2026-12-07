// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { HistoryPanel, type HistoryAdapter } from "./HistoryPanel";

// NO.847 — 합친 「히스토리」 탭은 상세창 높이를 고정하고 넘치는 부분을 자른다.
// 입력칸이 늘 320px 까지 커지면 세로가 낮은 화면에서 「등록」 단추가 창 밖으로 잘린다 — 화면 높이에 맞춰 덜 커져야 한다.
it("작성칸은 화면이 낮으면 화면 높이의 35%까지만 커진다", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const adapter: HistoryAdapter = {
    fetch: async () => ({ comments: [] }),
    create: async () => [],
    edit: async () => [],
    remove: async () => [],
  };
  await act(async () => {
    root.render(<HistoryPanel adapter={adapter} currentUserName="김담당" ownSource="erp" confirmDialog={async () => true} alertDialog={() => {}} />);
  });
  const composer = container.querySelector("textarea");
  expect(composer?.classList.contains("max-h-[min(320px,35vh)]")).toBe(true);
  expect(composer?.classList.contains("overflow-y-auto")).toBe(true);
  await act(async () => root.unmount());
  container.remove();
});
