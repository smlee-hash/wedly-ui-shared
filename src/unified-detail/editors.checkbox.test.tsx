// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CollabTable } from "../collab/CollabTable";
import type { ColumnDef } from "../types/columns";
import { EditableFieldRow, formatFieldValue } from "./editors";
import { FieldOptionsProvider } from "./field-options-context";
import type { FieldOptionsBundle } from "./adapter-types";

// 노션 43d7b6a9: 표에서는 체크박스인 칸이 상세창에서 「false」 글자로 보였다.
// 저장값이 글자 "false" 인 줄에서도 표와 상세창이 같은 모양으로 보이고, 한 번 누르면 체크(true)로 저장돼야 한다.

const COL: ColumnDef = { key: "custom_1", label: "인증 계약", type: "checkbox", defaultVisible: true };
const FIELD_OPTIONS: FieldOptionsBundle = {
  READONLY_TYPES: new Set<string>(),
  getFieldOptions: () => [],
  addCustomOption: () => {},
  removeCustomOption: () => {},
  setOptionColor: () => {},
  getOptionColorClass: () => "",
  OPTION_COLOR_FAMILIES: [],
  OPTION_COLOR_PALETTE: [],
  STATUS_COLORS: {},
  SELECT_BADGE_COLORS: {},
  isReadonlyPerson: () => false,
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
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

function renderDetail(value: unknown, onUpdate = vi.fn()) {
  act(() => {
    root.render(
      <FieldOptionsProvider value={FIELD_OPTIONS}>
        <EditableFieldRow col={COL} value={value} onUpdate={onUpdate} />
      </FieldOptionsProvider>,
    );
  });
  const box = host.querySelector<HTMLButtonElement>('button[role="checkbox"]');
  expect(box).not.toBeNull();
  return { box: box!, onUpdate };
}

function renderTable(value: string | boolean | null, onCellEdit = vi.fn()) {
  act(() => {
    root.render(
      <CollabTable
        storagePrefix="checkbox-test"
        columns={[{ key: "name", label: "상호명", type: "title", defaultVisible: true }, COL]}
        rows={[{ _id: "1", name: "가나상사", custom_1: value }]}
        rowIdKey="_id"
        loading={false}
        onRefresh={() => {}}
        isAdmin={false}
        onOpenRow={() => {}}
        onCellEdit={onCellEdit}
        editConfig={{ getOptions: () => [] }}
        renderFieldValue={(_col, v) => <span>{String(v)}</span>}
      />,
    );
  });
  // 휴대폰 카드에도 같은 값이 그려지므로 표의 칸(td)만 고른다.
  const button = host.querySelector<HTMLButtonElement>('td[data-col="custom_1"] button');
  expect(button).not.toBeNull();
  return { button: button!, onCellEdit };
}

describe("상세창 체크박스 칸", () => {
  it.each([
    [true, true],
    ["true", true],
    [false, false],
    ["false", false],
    ["", false],
    [null, false],
  ])("저장값 %j → 체크 %j, 글자 true/false 는 보이지 않는다", (value, checked) => {
    const { box } = renderDetail(value);
    expect(box.getAttribute("aria-checked")).toBe(String(checked));
    expect(box.querySelector("svg") !== null).toBe(checked);
    expect(host.textContent).toBe("인증 계약");
  });

  it.each([
    [true, false],
    ["true", false],
    [false, true],
    ["false", true],
    [null, true],
  ])("저장값 %j 에서 한 번 누르면 %j 로 저장한다", (value, saved) => {
    const { box, onUpdate } = renderDetail(value);
    act(() => box.click());
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onUpdate).toHaveBeenCalledWith("custom_1", saved);
  });

  it("읽기 표시도 글자 \"false\" 를 체크로 보지 않는다", () => {
    expect(formatFieldValue(COL, "true")).toBe("✓");
    expect(formatFieldValue(COL, "false")).toBe("—");
  });
});

describe("표 체크박스 칸", () => {
  // 표는 화면에 보이는 줄만 그린다. jsdom 은 높이가 늘 0 이라 줄이 하나도 안 나오므로 시험 동안만 크기를 준다.
  const SIZE = { offsetHeight: 600, offsetWidth: 1200 } as const;
  const originals = new Map<string, PropertyDescriptor>();
  beforeAll(() => {
    for (const [key, px] of Object.entries(SIZE)) {
      originals.set(key, Object.getOwnPropertyDescriptor(HTMLElement.prototype, key)!);
      Object.defineProperty(HTMLElement.prototype, key, { configurable: true, get: () => px });
    }
  });
  afterAll(() => {
    for (const [key, descriptor] of originals) Object.defineProperty(HTMLElement.prototype, key, descriptor);
  });

  it.each([
    [true, false],
    ["true", false],
    [false, true],
    ["false", true],
    [null, true],
  ])("저장값 %j 에서 한 번 누르면 상세창과 같은 %j 로 저장한다", (value, saved) => {
    const { button, onCellEdit } = renderTable(value);
    act(() => button.click());
    expect(onCellEdit).toHaveBeenCalledTimes(1);
    expect(onCellEdit.mock.calls[0].slice(1)).toEqual(["custom_1", saved]);
  });
});
