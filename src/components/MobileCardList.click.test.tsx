// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MobileCardList } from "./MobileCardList";
import type { ColumnDef } from "../types/columns";

// 2026-12-14 휴대폰 카드 — 카드 아무 곳이나 누르면 상세가 열리지만, 카드 안의 전화 링크·히스토리 단추·
// 앱이 셀 안에 그린 링크를 누른 것은 상세 열기로 치지 않는다(전화를 걸었는데 상세 창이 같이 뜨던 겹침 방지).

const columns: ColumnDef[] = [
  { key: "name", label: "상호명", type: "text" },
  { key: "rep", label: "대표자명", type: "text" },
  { key: "phone", label: "연락처", type: "text" },
  { key: "status", label: "진행상태", type: "text" },
  { key: "site", label: "홈페이지", type: "text" },
  { key: "seen", label: "조회상태", type: "text" },
] as ColumnDef[];

const row = {
  _id: "r1",
  name: "예시상사",
  rep: "홍길동",
  phone: "010-1234-5678",
  status: "방문접수",
  site: "example.com",
  seen: "미조회",
};

let host: HTMLDivElement;
let root: Root;
const stopNavigation = (e: Event) => {
  e.preventDefault();
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  // jsdom 은 tel:·# 주소 이동을 못 하므로 기본 동작만 막는다(전파는 그대로).
  document.addEventListener("click", stopNavigation, true);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
  document.removeEventListener("click", stopNavigation, true);
});

function mount(openRow: (...args: unknown[]) => void) {
  act(() => {
    root.render(
      createElement(MobileCardList, {
        mobileViewMode: "card",
        pagedData: [row],
        sortedDataLength: 1,
        mobileCardFields: ["site", "seen"],
        allColumns: columns,
        openRow,
        getConditionalFormatClass: () => null,
        getColLabel: (c: ColumnDef) => c.label,
        statusKey: "status",
        getStatusClass: () => "",
        titleKey: "name",
        subtitleLeftKey: "rep",
        subtitleRightKey: "phone",
        error: null,
        searchQuery: "",
        renderFieldValue: (col: ColumnDef, v: unknown) =>
          col.key === "site" ? createElement("a", { href: "#site", "data-testid": "site-link" }, String(v)) : String(v),
      } as never),
    );
  });
}

function click(el: Element | null) {
  if (!el) throw new Error("누를 대상을 화면에서 찾지 못했습니다");
  act(() => {
    el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}

describe("휴대폰 카드 누르기", () => {
  it("상호·항목 값을 누르면 상세가 한 번 열린다", () => {
    const openRow = vi.fn();
    mount(openRow);
    click([...host.querySelectorAll("span")].find((s) => s.textContent === "예시상사") ?? null);
    click(host.querySelector('[data-card-field="seen"] dd'));
    expect(openRow).toHaveBeenCalledTimes(2);
    expect(openRow).toHaveBeenNthCalledWith(1, row);
    expect(openRow).toHaveBeenNthCalledWith(2, row);
  });

  it("전화 링크를 누르면 상세를 열지 않는다", () => {
    const openRow = vi.fn();
    mount(openRow);
    click(host.querySelector('a[href^="tel:"] span'));
    expect(openRow).not.toHaveBeenCalled();
  });

  it("앱이 셀 안에 그린 링크를 누르면 상세를 열지 않는다", () => {
    const openRow = vi.fn();
    mount(openRow);
    click(host.querySelector('[data-testid="site-link"]'));
    expect(openRow).not.toHaveBeenCalled();
  });

  it("히스토리 단추는 히스토리 쪽으로 한 번만 연다", () => {
    const openRow = vi.fn();
    mount(openRow);
    click(host.querySelector('button[aria-label^="히스토리"] svg'));
    expect(openRow).toHaveBeenCalledTimes(1);
    expect(openRow).toHaveBeenCalledWith(row, "history");
  });
});
