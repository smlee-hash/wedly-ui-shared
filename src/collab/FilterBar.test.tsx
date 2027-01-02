// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { FilterBar, type FilterField } from "./FilterBar";
import { EMPTY_OPTION_VALUE } from "./collab-filters";
import type { FilterItem } from "./filter-items";

// 「+ 필터」를 눌러 펼친 창의 두 선택 상자(칸·조건)는 이름표와 이어져 있어야 한다 —
// 안 이어져 있으면 화면 읽기 도구와 이름으로 찾는 시험이 두 상자를 이름 없이 본다(2026-12-07 화면 검토).

const FIELDS: FilterField[] = [
  { key: "company", label: "업체명", type: "text" },
  { key: "status", label: "상태", type: "select" },
];

/** 필터 목록을 스스로 들고 있는 껍데기 — 「+ 필터」가 새 줄을 더하면 그 줄의 펼침이 바로 열린다. */
function Harness() {
  const [items, setItems] = useState<FilterItem[]>([]);
  const [visible, setVisible] = useState(true);
  return (
    <FilterBar
      fields={FIELDS}
      items={items}
      onChange={setItems}
      visible={visible}
      onToggleVisible={() => setVisible((v) => !v)}
      onReset={() => setItems([])}
      getOptions={() => []}
    />
  );
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

/** 없으면 시험을 바로 실패시켜, 어디서 막혔는지 이름으로 알려 준다. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} 을(를) 화면에서 찾지 못했습니다`);
  return value;
}

describe("FilterBar — 「+ 필터」 펼침의 선택 상자 이름", () => {
  it("「칸」「조건」 이름표가 각각 서로 다른 선택 상자에 이어져 있다", async () => {
    await act(async () => {
      root.render(<Harness />);
    });
    // 「+ 필터」 단추 — 안쪽은 [더하기 그림] 필터 라서 글자는 「필터」 하나다(접기·삭제·초기화 단추는 글자 없이 이름표만 있다).
    const addButton = must(
      [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === "필터"),
      "「+ 필터」 단추",
    );
    await act(async () => {
      addButton.click();
    });

    const labels = [...container.querySelectorAll("label")];
    const fieldLabel = must(labels.find((l) => l.textContent === "칸"), "「칸」 이름표");
    const operatorLabel = must(labels.find((l) => l.textContent === "조건"), "「조건」 이름표");

    // 이름표가 가리키는 요소를 찾아, 선택 상자이고 서로 다른 요소인지 본다.
    expect(fieldLabel.htmlFor).not.toBe("");
    expect(operatorLabel.htmlFor).not.toBe("");
    expect(fieldLabel.htmlFor).not.toBe(operatorLabel.htmlFor);
    const fieldSelect = document.getElementById(fieldLabel.htmlFor);
    const operatorSelect = document.getElementById(operatorLabel.htmlFor);
    expect(fieldSelect).toBeInstanceOf(HTMLSelectElement);
    expect(operatorSelect).toBeInstanceOf(HTMLSelectElement);
    expect(fieldSelect).not.toBe(operatorSelect);

    // 이어진 상자가 맞는 상자인지 — 칸 상자에는 칸 이름들이, 조건 상자에는 조건 이름들이 들어 있다.
    expect([...(fieldSelect as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(["업체명", "상태"]);
    expect([...(operatorSelect as HTMLSelectElement).options].map((o) => o.textContent)).toContain("포함");
  });
});

describe("FilterBar — 칸별 빈 값 선택지 이름(emptyOptionLabel)", () => {
  function SelectHarness({
    fields,
    initialItems,
    onItemsChange,
    getOptionColorClass,
  }: {
    fields: FilterField[];
    initialItems: FilterItem[];
    onItemsChange: (next: FilterItem[]) => void;
    getOptionColorClass?: (opt: string) => string;
  }) {
    const [items, setItems] = useState<FilterItem[]>(initialItems);
    return (
      <FilterBar
        fields={fields}
        items={items}
        onChange={(next) => {
          setItems(next);
          onItemsChange(next);
        }}
        visible
        onToggleVisible={() => {}}
        onReset={() => setItems([])}
        getOptions={() => ["배보라", "손문기"]}
        getOptionColorClass={getOptionColorClass}
      />
    );
  }

  it("emptyOptionLabel 이 있으면 빈 값 선택지를 그 이름으로 표시하고, 저장 값·색상 조회는 (미입력)을 유지한다", async () => {
    let latest: FilterItem[] = [];
    const colorLookups: string[] = [];
    const fields: FilterField[] = [
      { key: "manager", label: "[정부지원금·계약] 고객사 관리 담당", type: "select", emptyOptionLabel: "담당 없음" },
    ];
    await act(async () => {
      root.render(
        <SelectHarness
          fields={fields}
          initialItems={[{ id: "f1", field: "manager", operator: "in", pinned: true }]}
          onItemsChange={(next) => { latest = next; }}
          getOptionColorClass={(opt) => {
            colorLookups.push(opt);
            return opt === EMPTY_OPTION_VALUE ? "bg-empty-marker" : "";
          }}
        />,
      );
    });

    const chip = must(
      [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("고객사 관리 담당")),
      "고객사 관리 담당 고정 필터 칩",
    );
    await act(async () => { chip.click(); });

    const optionLabels = [...container.querySelectorAll("label span")];
    expect(optionLabels.map((el) => el.textContent)).toEqual(["담당 없음", "배보라", "손문기"]);
    expect(optionLabels[0].getAttribute("title")).toBe("담당 없음");
    expect(optionLabels[0].className).toContain("bg-empty-marker");
    expect(colorLookups).toContain(EMPTY_OPTION_VALUE);

    const checkboxes = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(checkboxes).toHaveLength(3);
    await act(async () => { checkboxes[0].click(); });
    expect(latest[0]?.value).toEqual([EMPTY_OPTION_VALUE]);
    expect(checkboxes[0].checked).toBe(true);
  });

  it("emptyOptionLabel 을 생략하거나 빈 공백만 주면 기본값 (미입력)으로 표시하고, not_in 에서도 똑같이 적용한다", async () => {
    const fields: FilterField[] = [
      { key: "blank", label: "빈 공백", type: "select", emptyOptionLabel: "   " },
      { key: "custom", label: "제외 확인", type: "select", emptyOptionLabel: "담당 없음" },
    ];
    await act(async () => {
      root.render(
        <SelectHarness
          fields={fields}
          initialItems={[
            { id: "f1", field: "blank", operator: "in" },
            { id: "f2", field: "custom", operator: "not_in" },
          ]}
          onItemsChange={() => {}}
        />,
      );
    });

    const blankChip = must(
      [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("빈 공백")),
      "빈 공백 필터 칩",
    );
    await act(async () => { blankChip.click(); });
    expect([...container.querySelectorAll("label span")][0]?.textContent).toBe(EMPTY_OPTION_VALUE);

    const customChip = must(
      [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("제외 확인")),
      "제외 확인 필터 칩",
    );
    await act(async () => { customChip.click(); });
    const spans = [...container.querySelectorAll("label span")];
    expect(spans[0]?.textContent).toBe("담당 없음");
    expect(spans[0]?.getAttribute("title")).toBe("담당 없음");
  });
});

// 표 위 한 줄 배치(layout="split")와 고르기만 하면 걸리는 칸(standalone) — 2027-01-02 사장님 지시.
describe("FilterBar — 한 줄 배치와 standalone 칸", () => {
  const MINE: FilterField = { key: "mine", label: "내 담당만", type: "select", standalone: true };

  function LayoutHarness({
    layout,
    fields = FIELDS,
    initialItems = [],
    onItemsChange,
  }: {
    layout?: "inline" | "split";
    fields?: FilterField[];
    initialItems?: FilterItem[];
    onItemsChange?: (next: FilterItem[]) => void;
  }) {
    const [items, setItems] = useState<FilterItem[]>(initialItems);
    const [visible, setVisible] = useState(true);
    return (
      <FilterBar
        layout={layout}
        fields={fields}
        items={items}
        onChange={(next) => {
          setItems(next);
          onItemsChange?.(next);
        }}
        visible={visible}
        onToggleVisible={() => setVisible((v) => !v)}
        onReset={() => setItems([])}
        getOptions={() => []}
      />
    );
  }

  const draw = (node: Parameters<Root["render"]>[0]) => act(async () => root.render(node));
  const click = (el: HTMLElement) => act(async () => el.click());
  const buttonBy = (name: string) =>
    must(
      [...container.querySelectorAll("button")].find(
        (b) => b.getAttribute("aria-label") === name || b.textContent?.trim() === name,
      ),
      `「${name}」 단추`,
    );
  const selectBy = (name: string) => {
    const label = [...container.querySelectorAll("label")].find((l) => l.textContent === name);
    return label ? (document.getElementById(label.htmlFor) as HTMLSelectElement) : null;
  };
  const optionValues = () => [...must(selectBy("칸"), "「칸」 상자").options].map((o) => o.value);
  const choose = (select: HTMLSelectElement, value: string) =>
    act(async () => {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
  const chipRow = () => container.querySelector(".order-last");

  it("split: 필터가 없으면 「필터」 단추만 있고, 더하면 아래 줄에 칩이 생긴다", async () => {
    await draw(<LayoutHarness layout="split" />);
    expect([...container.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["필터"]);
    expect(chipRow()).toBeNull();
    await click(buttonBy("필터"));
    const row = must(chipRow(), "칩 줄");
    expect(row.classList.contains("basis-full")).toBe(true);
    expect([...row.querySelectorAll("button")].some((b) => b.textContent?.trim() === "업체명")).toBe(true);
  });

  it("split: 접으면 칩 대신 「필터 N개 적용 중」 단추가 나오고 누르면 다시 펼쳐진다", async () => {
    await draw(
      <LayoutHarness
        layout="split"
        initialItems={[{ id: "f1", field: "company", operator: "contains", value: "위들리" }]}
      />,
    );
    await click(buttonBy("필터 접기"));
    expect(chipRow()).toBeNull();
    expect(container.textContent).not.toContain("업체명");
    const badge = buttonBy("필터 1개 적용 중 — 펼치기");
    expect(badge.textContent).toBe("필터 1개 적용 중");
    await click(badge);
    expect(must(chipRow(), "칩 줄").textContent).toContain("업체명");
    expect(container.textContent).not.toContain("적용 중");
  });

  it("split: 값을 안 고른 칩만 있을 때 접으면 「0개 적용 중」이라고 하지 않는다", async () => {
    await draw(<LayoutHarness layout="split" initialItems={[{ id: "f1", field: "company", operator: "contains" }]} />);
    await click(buttonBy("필터 접기"));
    expect(container.textContent).not.toContain("적용 중");
    await click(buttonBy("접은 필터 1개 — 펼치기"));
    expect(must(chipRow(), "칩 줄").textContent).toContain("업체명");
  });

  it("split: 접은 채 「필터」를 누르면 펼쳐지며 새 칩이 보인다", async () => {
    await draw(
      <LayoutHarness layout="split" initialItems={[{ id: "f1", field: "status", operator: "in", value: ["진행"] }]} />,
    );
    await click(buttonBy("필터 접기"));
    await click(buttonBy("필터"));
    const row = must(chipRow(), "칩 줄");
    expect(row.textContent).toContain("상태");
    expect(row.textContent).toContain("업체명");
    expect(must(selectBy("칸"), "「칸」 상자").value).toBe("company");
  });

  it("standalone: 첫 칸은 아니고, 고르면 바로 걸리며 조건이 없고 한 번만 쓸 수 있다", async () => {
    let latest: FilterItem[] = [];
    await draw(
      <LayoutHarness layout="split" fields={[MINE, ...FIELDS]} onItemsChange={(next) => { latest = next; }} />,
    );
    await click(buttonBy("필터"));
    expect(latest.map((it) => it.field)).toEqual(["company"]);

    await choose(must(selectBy("칸"), "「칸」 상자"), "mine");
    expect(latest).toHaveLength(1);
    expect(latest[0]).toMatchObject({ field: "mine", operator: "is_not_empty" });
    expect(latest[0].value).toBeUndefined();
    expect(selectBy("칸")).toBeNull();

    await click(buttonBy("내 담당만"));
    expect(optionValues()).toEqual(["mine", "company", "status"]);
    expect(selectBy("조건")).toBeNull();
    await click(buttonBy("닫기"));

    await click(buttonBy("필터"));
    expect(optionValues()).toEqual(["company", "status"]);
  });

  it("standalone: 그런 칸만 있으면 아직 안 고른 것을 바로 걸고, 다 골랐으면 더하지 않는다", async () => {
    let latest: FilterItem[] = [];
    await draw(<LayoutHarness layout="split" fields={[MINE]} onItemsChange={(next) => { latest = next; }} />);
    await click(buttonBy("필터"));
    await click(buttonBy("필터"));
    expect(latest).toHaveLength(1);
    expect(latest[0]).toMatchObject({ field: "mine", operator: "is_not_empty" });
  });

  it("split: 비울 값이 없는 조건(오늘)만 있으면 눌러도 그대로인 「필터 초기화」를 두지 않는다", async () => {
    const day: FilterField = { key: "day", label: "등록일", type: "date" };
    const today: FilterItem = { id: "f1", field: "day", operator: "date_today" };
    const label = () => container.querySelector('button[aria-label="필터 초기화"]');
    await draw(<LayoutHarness key="a" layout="split" fields={[day, ...FIELDS]} initialItems={[today]} />);
    expect(label()).toBeNull();
    await draw(
      <LayoutHarness
        key="b"
        layout="split"
        fields={[day, ...FIELDS]}
        initialItems={[today, { id: "f2", field: "company", operator: "contains", value: "위들리" }]}
      />,
    );
    expect(label()?.getAttribute("title")).toBe("필터 초기화");
  });

  it("layout 을 생략하면 예전 한 묶음이고 「필터 초기화」는 필터가 없어도 보인다", async () => {
    await draw(<LayoutHarness />);
    expect(container.firstElementChild!.className).toBe(
      "flex flex-wrap items-center gap-2 border-l-2 border-wedly-bd-blue/50 pl-2.5",
    );
    expect(buttonBy("필터 초기화").title).toBe("필터 초기화");
    expect(chipRow()).toBeNull();
  });
});
