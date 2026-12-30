// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryPanel, type HistoryAdapter } from "./HistoryPanel";

// 고객 계정 금고(노션 4457b6a9) — 히스토리에 있던 계정을 금고로 옮긴 자리의 「(금고로 옮김)」은 승인 시안대로 노란 바탕으로 보인다.

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const render = async (text: string) => {
  const comments = [{ id: "c1", name: "김담당", text, createdAt: "2026-10-12T05:20:00.000Z", source: "erp" as const }];
  const adapter: HistoryAdapter = {
    fetch: vi.fn(async () => ({ comments })),
    create: vi.fn(async () => comments),
    edit: vi.fn(async () => comments),
    remove: vi.fn(async () => comments),
  };
  await act(async () => {
    root.render(<HistoryPanel adapter={adapter} currentUserName="나" confirmDialog={async () => true} alertDialog={() => {}} />);
  });
  await act(async () => {
    await Promise.resolve();
  });
};
const marks = () => [...container.querySelectorAll("[data-vault-moved]")];

describe("히스토리 — 금고로 옮긴 자리", () => {
  it("「(금고로 옮김)」만 노란 바탕이고 앞뒤 글은 그대로다", async () => {
    await render("사업계획서 초안 보냄.\n고용24: (금고로 옮김) / 훈련기관: (금고로 옮김)\n다음 주 월요일 통화 예정");
    expect(marks().map((m) => m.textContent)).toEqual(["(금고로 옮김)", "(금고로 옮김)"]);
    expect(marks()[0].className).toContain("bg-wedly-bg-yellow");
    expect(container.textContent).toContain("고용24: (금고로 옮김) / 훈련기관: (금고로 옮김)\n다음 주 월요일 통화 예정");
  });

  it("그 표시가 없는 글에는 바탕을 넣지 않는다", async () => {
    await render("금고로 옮김 확인 요청");
    expect(marks()).toHaveLength(0);
    expect(container.textContent).toContain("금고로 옮김 확인 요청");
  });
});
