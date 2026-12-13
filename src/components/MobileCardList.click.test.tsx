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

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  host.remove();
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
          col.key === "site"
            ? createElement(
                "a",
                { href: "https://example.com/", "data-testid": "site-link" },
                createElement("svg", { "data-testid": "site-icon" }),
                createElement("span", { "data-testid": "site-text" }, String(v)),
              )
            : String(v),
      } as never),
    );
  });
}

/**
 * 누르고, 링크의 기본 동작(전화 걸기·주소 이동)이 막혔는지 돌려준다.
 * jsdom 은 tel:·다른 주소 이동을 못 하므로 누르는 동안만 링크 주소를 같은 쪽 「#」 으로 바꿔 둔다
 * — 기본 동작을 대신 막지 않으므로 부품이 preventDefault 를 부르면 그대로 드러난다.
 */
function click(el: Element | null): { defaultPrevented: boolean } {
  if (!el) throw new Error("누를 대상을 화면에서 찾지 못했습니다");
  const link = el.closest("a[href]");
  const href = link?.getAttribute("href") ?? null;
  if (link) link.setAttribute("href", "#");
  const ev = new MouseEvent("click", { bubbles: true, cancelable: true });
  act(() => {
    el.dispatchEvent(ev);
  });
  if (link && href !== null) link.setAttribute("href", href);
  return { defaultPrevented: ev.defaultPrevented };
}

describe("휴대폰 카드 누르기", () => {
  it("상호·항목 값을 누르면 상세가 한 번 열린다", () => {
    const openRow = vi.fn();
    mount(openRow);
    expect(click([...host.querySelectorAll("span")].find((s) => s.textContent === "예시상사") ?? null).defaultPrevented).toBe(false);
    expect(click(host.querySelector('[data-card-field="seen"] dd')).defaultPrevented).toBe(false);
    expect(openRow).toHaveBeenCalledTimes(2);
    expect(openRow).toHaveBeenNthCalledWith(1, row);
    expect(openRow).toHaveBeenNthCalledWith(2, row);
  });

  it("전화 링크를 누르면 상세를 열지 않는다", () => {
    const openRow = vi.fn();
    mount(openRow);
    // 전화 걸기(링크 기본 동작)는 막지 않는다
    expect(click(host.querySelector('a[href^="tel:"] span')).defaultPrevented).toBe(false);
    expect(host.querySelector('a[href^="tel:"]')?.getAttribute("href")).toBe("tel:01012345678");
    expect(openRow).not.toHaveBeenCalled();
  });

  it("앱이 셀 안에 그린 링크를 누르면 상세를 열지 않는다", () => {
    const openRow = vi.fn();
    mount(openRow);
    // 링크 자체·안쪽 글자·안쪽 그림 어디를 눌러도 상세는 열지 않고, 링크 이동은 막지 않는다
    for (const id of ["site-link", "site-text", "site-icon"]) {
      expect(click(host.querySelector(`[data-testid="${id}"]`)).defaultPrevented).toBe(false);
    }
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
