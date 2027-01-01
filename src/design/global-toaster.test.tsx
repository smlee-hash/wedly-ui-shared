// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WedlyDesignProvider } from "./provider";
import { toast } from "./toast";

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => toast.dismiss());
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const place = () => document.querySelector<HTMLElement>('[role="region"][aria-label="알림"]')!;
const closers = (name: string) => document.querySelectorAll(`button[aria-label="${name}"]`).length;
async function show(ui: ReactNode, ...titles: string[]) {
  await act(async () => {
    root.render(ui);
    await vi.dynamicImportSettled();
  });
  // 알림 부품은 늦게 불러오는 조각이다 — 바쁜 기계에서도 자리가 생긴 뒤에 알림을 보낸다.
  await vi.waitFor(async () => {
    await act(async () => {});
    expect(place()?.getAttribute("aria-label")).toBe("알림");
  }, { timeout: 10_000 });
  for (const title of titles) await act(async () => void toast(title, { duration: Infinity }));
}

it("자리를 정하지 않은 앱은 지금처럼 오른쪽 아래에 세 개까지 쌓이고 「알림 닫기」가 있다", async () => {
  await show(<WedlyDesignProvider><p>업무 화면</p></WedlyDesignProvider>, "첫 알림", "둘째 알림", "셋째 알림", "넷째 알림");
  expect(place().className).toContain("items-end");
  await vi.waitFor(() => expect(place().textContent).not.toContain("첫 알림"));
  expect(place().textContent).toContain("둘째 알림");
  expect(closers("알림 닫기")).toBe(3);
}, 20_000);

it("앱이 정한 자리·개수·닫기 이름을 그대로 쓴다", async () => {
  await show(
    <WedlyDesignProvider toaster={{ position: "bottom-center", limit: 1, closeLabel: "닫기" }}><p>업무 화면</p></WedlyDesignProvider>,
    "첫 알림", "둘째 알림",
  );
  expect(place().className).toContain("items-center");
  expect(closers("알림 닫기")).toBe(0);
  await vi.waitFor(() => expect(place().textContent).not.toContain("첫 알림"));
  expect(place().textContent).toContain("둘째 알림");
  expect(closers("닫기")).toBe(1);
}, 20_000);
