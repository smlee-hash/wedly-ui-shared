// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TabRowScroller } from "./tab-row-scroller";

let host: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const row = () => host.querySelector<HTMLDivElement>("[data-row]")!;
const left = () => host.querySelector<HTMLButtonElement>('button[aria-label="왼쪽 탭 더 보기"]');
const right = () => host.querySelector<HTMLButtonElement>('button[aria-label="오른쪽 탭 더 보기"]');

/** jsdom 은 폭을 재지 않으므로 줄 폭·글 폭·밀린 거리를 손으로 주고 스크롤 신호로 다시 재게 한다. */
function resize(values: { client: number; scroll: number; left?: number }) {
  const el = row();
  Object.defineProperty(el, "clientWidth", { configurable: true, value: values.client });
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: values.scroll });
  el.scrollLeft = values.left ?? 0;
  act(() => { el.dispatchEvent(new Event("scroll", { bubbles: true })); });
}
function show(values: { client: number; scroll: number; left?: number }, arrows?: boolean) {
  act(() => {
    root.render(
      <TabRowScroller arrows={arrows} className="flex gap-1" data-row="">
        <button type="button">기본정보</button>
        <button type="button">기장</button>
      </TabRowScroller>,
    );
  });
  resize(values);
}
function press(button: HTMLButtonElement | null) {
  const scrollBy = vi.fn();
  row().scrollBy = scrollBy as unknown as typeof Element.prototype.scrollBy;
  act(() => button!.click());
  return scrollBy;
}

describe("TabRowScroller — 탭 줄이 넘칠 때만 끝에 화살표", () => {
  it("다 들어가면 화살표가 없고 탭은 줄의 바로 아래 자식 그대로다", () => {
    show({ client: 650, scroll: 650 });
    expect(left()).toBeNull();
    expect(right()).toBeNull();
    expect([...row().children].map((el) => el.textContent)).toEqual(["기본정보", "기장"]);
    expect(row().className).toContain("flex gap-1");
  });

  it("오른쪽이 넘치면 오른쪽 화살표만 보이고, 누르면 오른쪽으로 민다", () => {
    show({ client: 578, scroll: 689 });
    expect(left()).toBeNull();
    const scrollBy = press(right());
    expect(scrollBy).toHaveBeenCalledTimes(1);
    expect(scrollBy.mock.calls[0][0].left).toBeGreaterThan(0);
  });

  it("끝까지 밀면 왼쪽 화살표만, 가운데면 둘 다 보인다", () => {
    show({ client: 578, scroll: 689, left: 111 });
    expect(right()).toBeNull();
    expect(press(left()).mock.calls[0][0].left).toBeLessThan(0);
    resize({ client: 578, scroll: 689, left: 50 });
    expect([...host.querySelectorAll("button[aria-label]")].map((b) => b.getAttribute("aria-label"))).toEqual(["왼쪽 탭 더 보기", "오른쪽 탭 더 보기"]);
  });

  it("탭 편집 중(arrows=false)에는 넘쳐도 화살표를 띄우지 않는다 — 끝에서 「＋ 새 분야」를 잘못 누르지 않게", () => {
    show({ client: 578, scroll: 689, left: 50 }, false);
    expect(left()).toBeNull();
    expect(right()).toBeNull();
  });

  it("1px 의 반올림 차이로는 화살표를 띄우지 않는다", () => {
    show({ client: 650, scroll: 651 });
    expect(right()).toBeNull();
  });
});
