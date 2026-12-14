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
