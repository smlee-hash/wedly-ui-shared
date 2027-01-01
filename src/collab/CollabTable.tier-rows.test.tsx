// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CollabTable, type CollabTableProps } from "./CollabTable";
import type { ColumnDef } from "../types/columns";

// 컨설턴트 앱 「차수 칸(표에 노출)」(노션 43d7b6a9): 한 회사가 차수별로 여러 줄이 되어도
// 건수·페이지·선택은 회사 단위로 세고, 칸 설정 창에 차수 칸 묶음이 나온다. 넘기지 않으면 지금과 똑같다.

let host: HTMLDivElement;
let root: Root;
const savedHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
const savedWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth");
beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // 가상 스크롤이 줄을 그리려면 보이는 높이가 있어야 한다.
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, value: 600 });
  Object.defineProperty(HTMLElement.prototype, "offsetWidth", { configurable: true, value: 900 });
});
afterAll(() => {
  if (savedHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", savedHeight);
  if (savedWidth) Object.defineProperty(HTMLElement.prototype, "offsetWidth", savedWidth);
});
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

const FEE = "tier:government-subsidy:계약:계약금";
const COLUMNS: ColumnDef[] = [
  { key: "name", label: "상호명", type: "title", defaultVisible: true },
  { key: FEE, label: "계약금", type: "number", defaultVisible: true },
];
const ROWS = [
  { _id: "A", _rowKey: "A::0", _tierLabel: "1차", name: "가나상사", [FEE]: 100 },
  { _id: "A", _rowKey: "A::1", _tierLabel: "2차", name: "가나상사", [FEE]: 200 },
  { _id: "B", _rowKey: "B::0", _tierLabel: null, name: "다라상사", [FEE]: 300 },
];

function render(extra: Partial<CollabTableProps> = {}) {
  act(() => {
    root.render(
      <CollabTable
        storagePrefix="tier-rows-test"
        columns={COLUMNS}
        rows={ROWS}
        rowIdKey="_id"
        loading={false}
        onRefresh={() => {}}
        isAdmin
        onOpenRow={() => {}}
        hiddenColumns={[]}
        {...extra}
      />,
    );
  });
}

const bodyRows = () => [...host.querySelectorAll("tbody tr")].filter((tr) => tr.querySelector("td[data-col]"));
const click = (el: Element | null | undefined) =>
  act(() => {
    el!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });

describe("CollabTable — 회사가 차수별로 여러 줄일 때", () => {
  it("한 회사의 두 차수 줄을 모두 그리고, 건수는 회사 수로 센다", () => {
    render({ rowGroupKey: "_id", titleSuffixKey: "_tierLabel" });
    expect(bodyRows()).toHaveLength(3);
    expect(host.textContent).toContain("2건");
    expect(host.textContent).not.toContain("3건");
  });

  it("상호명 뒤에 「 | 1차」처럼 차수를 붙이고, 차수가 하나뿐인 회사는 붙이지 않는다", () => {
    render({ rowGroupKey: "_id", titleSuffixKey: "_tierLabel" });
    const names = bodyRows().map((tr) => tr.querySelector('td[data-col="name"]')!.textContent);
    expect(names[0]).toContain("가나상사 | 1차");
    expect(names[1]).toContain("가나상사 | 2차");
    expect(names[2]).not.toContain("|");
  });

  it("한 줄의 칸을 눌러도 같은 회사의 다른 차수 줄은 편집 상태가 되지 않는다", () => {
    render({ rowGroupKey: "_id", onCellEdit: () => {} });
    click(bodyRows()[0].querySelector(`td[data-col="${FEE}"]`));
    expect(bodyRows()[0].querySelector(`td[data-col="${FEE}"] input`)).not.toBeNull();
    expect(bodyRows()[1].querySelector(`td[data-col="${FEE}"] input`)).toBeNull();
  });

  it("전체 선택은 회사 수로 켜지고, 한 번 더 누르면 모두 꺼진다", () => {
    render({ rowGroupKey: "_id" });
    const all = () => host.querySelector<HTMLInputElement>("thead input[type=checkbox]")!;
    click(all());
    expect(all().checked).toBe(true);
    click(all());
    expect(host.querySelectorAll("tbody input[type=checkbox]:checked")).toHaveLength(0);
  });

  it("체크한 회사를 일괄 작업에 넘길 때 같은 회사를 두 번 넘기지 않는다", () => {
    const onBulkEdit = vi.fn();
    render({
      rowGroupKey: "_id",
      adminToolbar: {
        settingsBaseMenus: [], cfActiveCount: 0, settingsMenuOrder: [], persistSettingsMenuOrder: () => {},
        settingsMenuLabelOverrides: {}, persistSettingsMenuLabel: () => {}, settingsMenuHidden: [],
        persistSettingsMenuHidden: () => {}, settingsMenuCustom: [], persistSettingsMenuCustom: () => {},
        isSafeMenuUrl: () => false, onToast: () => {}, onBulkEdit,
      } as unknown as CollabTableProps["adminToolbar"],
    });
    click(host.querySelector("tbody input[type=checkbox]"));
    const button = [...host.querySelectorAll("button")].find((b) => /일괄\s*수정|수정/.test(b.textContent ?? ""));
    click(button);
    expect(onBulkEdit).toHaveBeenCalledTimes(1);
    expect(onBulkEdit.mock.calls[0][0].map((r: { _id: string }) => r._id)).toEqual(["A"]);
  });

  it("연속 줄에서 비워 보이는 공통 칸은 눌러도 편집이 열리지 않아, 회사 값을 빈 값으로 덮지 않는다", () => {
    const onCellEdit = vi.fn();
    const columns: ColumnDef[] = [...COLUMNS, { key: "ceo", label: "대표자", type: "text", defaultVisible: true }];
    const rows = ROWS.map((r) => ({ ...r, ceo: "홍길동" }));
    render({ columns, rows, rowGroupKey: "_id", groupSharedKeys: ["ceo"], onCellEdit });
    const cell = (i: number) => bodyRows()[i].querySelector('td[data-col="ceo"]')!;
    expect(cell(1).textContent).not.toContain("홍길동");
    click(cell(1));
    expect(cell(1).querySelector("input")).toBeNull();
    expect(onCellEdit).not.toHaveBeenCalled();
    click(cell(0)); // 첫 줄은 그대로 고칠 수 있다
    expect(cell(0).querySelector("input")).not.toBeNull();
  });

  it("카드 보기에서도 제목 뒤에 차수를 붙인다", () => {
    render({ rowGroupKey: "_id", titleSuffixKey: "_tierLabel" });
    const card = [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "카드");
    click(card);
    const titles = [...host.querySelectorAll("span.font-semibold")].map((el) => el.textContent);
    expect(titles).toContain("가나상사 | 1차");
    expect(titles).toContain("가나상사 | 2차");
    expect(titles).toContain("다라상사");
  });

  it("묶음 열쇠를 넘기지 않으면 지금처럼 줄 수로 센다", () => {
    render();
    expect(host.textContent).toContain("3건");
    expect(host.textContent).not.toContain("| 1차");
  });
});

describe("CollabTable — 칸 설정 창의 「차수 칸 (표에 노출)」", () => {
  const openModal = () =>
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === "칸 설정"));
  const groups = [
    {
      areaKey: "government-subsidy",
      areaLabel: "정부지원금",
      kinds: [
        { kind: "계약", fields: [{ fieldKey: "계약금", label: "계약금", exposed: true }, { fieldKey: "계약일", label: "계약일", exposed: false }] },
        { kind: "환불", fields: [] },
      ],
    },
  ];

  it("분야를 펼쳐 칸을 켜면 분야·카드·칸 이름을 알린다", () => {
    const onToggle = vi.fn();
    render({ tierExpose: { groups, onToggle } });
    openModal();
    expect(host.textContent).toContain("차수 칸 (표에 노출)");
    const area = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("정부지원금"))!;
    expect(area.textContent).toContain("1개 켜짐");
    expect(area.getAttribute("aria-expanded")).toBe("false");
    click(area);
    expect(area.getAttribute("aria-expanded")).toBe("true");
    const label = [...host.querySelectorAll("label")].find((l) => l.textContent === "계약일")!;
    click(label.querySelector("input"));
    expect(onToggle).toHaveBeenCalledWith("government-subsidy", "계약", "계약일", true);
  });

  it("저장하는 동안(busyKey) 그 칸은 누를 수 없다", () => {
    render({ tierExpose: { groups, onToggle: () => {}, busyKey: "government-subsidy:계약:계약일" } });
    openModal();
    click([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("정부지원금")));
    const label = [...host.querySelectorAll("label")].find((l) => l.textContent === "계약일")!;
    expect(label.querySelector("input")!.disabled).toBe(true);
  });

  it("넘기지 않으면 묶음이 나오지 않는다", () => {
    render();
    openModal();
    expect(host.textContent).toContain("표시할 칸 선택");
    expect(host.textContent).not.toContain("차수 칸 (표에 노출)");
  });

  // 12/26 재검수: 켜 둔 차수 칸이 일반 칸 목록과 「차수 칸」 묶음 두 곳에 나왔다.
  const modal = () => host.querySelector(".animate-modal-in")!;
  const listLabels = () =>
    [...modal().querySelectorAll("div > input[type=checkbox]")].map((el) => el.nextElementSibling!.textContent);
  const chip = (label: string) =>
    [...modal().querySelectorAll("span.rounded-full")].find((el) => el.textContent?.startsWith(label));
  const omit = { groups, onToggle: () => {}, listOmitKeys: [FEE] };
  const saveButton = () => [...modal().querySelectorAll("button")].find((b) => b.textContent?.trim() === "저장");

  it("listOmitKeys 의 칸은 일반 칸 목록에서 빠지고, 표시 순서에는 남되 숨기기 단추가 없다", () => {
    render({ tierExpose: omit, requireSave: true });
    openModal();
    expect(listLabels()).toEqual(["상호명"]);
    expect(chip("계약금")!.querySelector('button[title="위로"]')).not.toBeNull();
    expect(chip("계약금")!.querySelector('button[title="숨기기"]')).toBeNull();
    expect(chip("상호명")!.querySelector('button[title="숨기기"]')).not.toBeNull();
  });

  it("칸 이름으로 찾아도 listOmitKeys 의 칸은 일반 칸 목록에 나오지 않는다(공통·그 외 구분 포함)", () => {
    render({ tierExpose: omit, columnGrouping: { commonColumnKeys: [FEE] } });
    openModal();
    expect(listLabels()).toEqual(["상호명"]);
    const search = modal().querySelector<HTMLInputElement>('input[placeholder="칸 이름 검색"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "계약금");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(search.value).toBe("계약금");
    expect(listLabels()).toEqual([]);
  });

  it("listOmitKeys 의 칸은 표 머리글 메뉴에도 「칸 숨기기」가 없다(숨기면 차수 칸 묶음의 켜짐과 어긋난다)", () => {
    const menuText = (label: string) => {
      const head = [...host.querySelectorAll("th")].find((th) => th.textContent?.startsWith(label))!;
      click([...head.querySelectorAll("button")].at(-1));
      const text = head.textContent ?? "";
      click([...head.querySelectorAll("button")][0]);
      return text;
    };
    render({ tierExpose: omit });
    expect(menuText("계약금")).toContain("이름 수정");
    expect(menuText("계약금")).not.toContain("숨기기");
    expect(menuText("상호명")).toContain("숨기기");
    render({ tierExpose: { ...omit, listOmitKeys: undefined } });
    expect(menuText("계약금")).toContain("숨기기");
  });

  it("창이 열린 동안 차수 칸이 꺼지면, 저장이 그 칸을 다시 켜지 않는다", () => {
    const onCommitColumns = vi.fn();
    const props = { tierExpose: omit, requireSave: true, onCommitColumns };
    render(props);
    openModal();
    render({ ...props, hiddenColumns: [FEE] });
    expect(chip("계약금")).toBeUndefined();
    click(saveButton());
    expect(onCommitColumns.mock.calls[0][0].visibleKeys).toEqual(["name"]);
  });

  it("창이 열린 동안 차수 칸이 켜지면, 저장이 그 칸을 숨기지 않는다", () => {
    const onCommitColumns = vi.fn();
    const props = { tierExpose: omit, requireSave: true, onCommitColumns };
    render({ ...props, hiddenColumns: [FEE] });
    openModal();
    render(props);
    expect(chip("계약금")).toBeDefined();
    click(saveButton());
    expect(onCommitColumns.mock.calls[0][0].visibleKeys).toEqual(["name", FEE]);
  });
});
