// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopTable } from "./DesktopTable";
import { nextSortConfig, normalizeSort, type SortConfig as CollabSortConfig } from "../collab/collab-table-core";
import type { ColumnDef } from "../types/columns";

// 열 머리글의 정렬 글자(예: 일루아 해피콜 탭의 「계약일」)를 키보드로도 쓸 수 있어야 한다(노션 NO.900).
//
// 결함: 정렬 글자가 `<span onClick>` 뿐이라 Tab 으로 초점이 가지 않고, Enter·스페이스로 정렬을 바꿀 수 없었다.
// 기대:
//   - 정렬 글자는 role=button·tabIndex=0 이라 Tab 으로 초점이 간다.
//   - Enter·스페이스는 마우스 클릭과 같은 handleSort(열 키) 를 한 번 부른다. 스페이스로 페이지가 스크롤되지 않는다(기본 동작 막힘).
//   - 키보드 초점일 때만(:focus-visible) 파란(wedly-accent) 2px 테두리가 1px 띄워져 보인다.
//   - 그 밖의 키(Tab·글자 등)는 건드리지 않는다.
//   - 키를 누르고 있어 브라우저가 repeat:true 신호를 계속 보내도 첫 신호만 정렬한다(정렬이 ↑→↓→해제로 돌지 않음). 기본 동작은 repeat 에서도 막는다.
//   - 정렬 중인 열의 th 에만 aria-sort(ascending·descending)가 붙고, 정렬 화살표 글자는 aria-hidden 이다(화면 낭독기가 화살표 글자를 읽지 않음).
//   - 정렬해 다시 그려져도 키보드 초점이 그 열의 정렬 글자에 그대로 남는다.
//
// jsdom 은 CSS 를 계산하지 않으므로 「테두리가 실제로 그려지는가」 는 클래스 문자열로 지킨다. 특히 Tailwind 4 에서
// `outline-none` 은 `--tw-outline-style: none` 을 심어 `focus-visible:outline-2`(outline-style: var(--tw-outline-style)) 를 죽이므로,
// outline-none 이 있으면 `focus-visible:outline-solid` 가 함께 있어야 한다(실제 Tailwind 4 컴파일 결과로 확인한 규칙).

const COLUMN: ColumnDef = { key: "contractDate", label: "계약일", type: "date", defaultVisible: true };
const OTHER_COLUMN: ColumnDef = { key: "memo", label: "메모", type: "text", defaultVisible: true };

type TableProps = React.ComponentProps<typeof DesktopTable>;

function baseProps(overrides: Partial<TableProps> = {}): TableProps {
  return {
    mobileViewMode: "table",
    pagedData: [],
    sortedDataLength: 0,
    activeColumns: [COLUMN, OTHER_COLUMN],
    colWidths: {},
    stickyOffsets: {},
    checkedIds: new Set<string>(),
    toggleAllChecks: () => {},
    sortConfig: null,
    handleSort: () => {},
    colMenuKey: null,
    setColMenuKey: () => {},
    colMenuRef: { current: null },
    renamingColKey: null,
    setRenamingColKey: () => {},
    renameValue: "",
    setRenameValue: () => {},
    saveColLabel: () => {},
    removeColFromTab: () => {},
    dragColKey: null,
    setDragColKey: () => {},
    dragOverColKey: null,
    setDragOverColKey: () => {},
    resizingRef: { current: null },
    reorderColumn: () => {},
    onResizeStart: () => {},
    onResizeDoubleClick: () => {},
    getColLabel: (col) => col.label,
    getColAccent: () => null,
    error: null,
    searchQuery: "",
    refreshData: () => {},
    renderRow: () => null,
    ...overrides,
  };
}

/** 실제 CollabTable 처럼 정렬 상태를 들고 handleSort 로 asc → desc → 해제를 돈다. */
function SortHarness({ onSort }: { onSort: (key: string) => void }) {
  const [sort, setSort] = useState<CollabSortConfig>(null);
  const current = (() => {
    const rules = normalizeSort(sort);
    return rules.length > 0 ? rules[0] : null;
  })();
  return (
    <DesktopTable
      {...baseProps({
        sortConfig: current,
        handleSort: (key) => {
          onSort(key);
          setSort((prev) => nextSortConfig(prev, key));
        },
      })}
    />
  );
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  delete (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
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

const renderTable = async (node: React.ReactElement) => {
  await act(async () => {
    root.render(node);
  });
};

/** 열 이름 글자(span.truncate)의 부모 = 정렬 글자(span). */
const sortLabel = (label: string): HTMLElement => {
  const text = [...container.querySelectorAll("span.truncate")].find((s) => s.textContent === label);
  if (!text?.parentElement) throw new Error(`정렬 글자를 찾지 못함: ${label}`);
  return text.parentElement;
};

/** 키보드 신호를 보내고, 브라우저가 기본 동작(스페이스 스크롤 등)을 막았는지 돌려준다. */
const press = async (el: HTMLElement, key: string, init: KeyboardEventInit = {}): Promise<KeyboardEvent> => {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  await act(async () => {
    el.dispatchEvent(event);
  });
  return event;
};

describe("열 머리글 정렬 글자 — 키보드 접근", () => {
  it("버튼 역할·Tab 초점(tabIndex=0)이 있다", async () => {
    await renderTable(<DesktopTable {...baseProps()} />);
    const el = sortLabel("계약일");
    expect(el.getAttribute("role")).toBe("button");
    expect(el.tabIndex).toBe(0);
    // 다른 열의 정렬 글자도 같다.
    const other = sortLabel("메모");
    expect(other.getAttribute("role")).toBe("button");
    expect(other.tabIndex).toBe(0);
  });

  it("Enter 는 마우스 클릭과 같은 handleSort(열 키)를 한 번 부르고 기본 동작을 막는다", async () => {
    const handleSort = vi.fn();
    await renderTable(<DesktopTable {...baseProps({ handleSort })} />);
    const event = await press(sortLabel("계약일"), "Enter");
    expect(handleSort).toHaveBeenCalledTimes(1);
    expect(handleSort).toHaveBeenCalledWith("contractDate");
    expect(event.defaultPrevented).toBe(true);
  });

  it("스페이스는 handleSort 를 부르고 기본 동작(페이지 스크롤)을 막는다", async () => {
    const handleSort = vi.fn();
    await renderTable(<DesktopTable {...baseProps({ handleSort })} />);
    const event = await press(sortLabel("계약일"), " ");
    expect(handleSort).toHaveBeenCalledTimes(1);
    expect(handleSort).toHaveBeenCalledWith("contractDate");
    expect(event.defaultPrevented).toBe(true);
  });

  it("마우스 클릭도 그대로 handleSort 를 부른다(기존 동작 유지)", async () => {
    const handleSort = vi.fn();
    await renderTable(<DesktopTable {...baseProps({ handleSort })} />);
    await act(async () => {
      sortLabel("메모").click();
    });
    expect(handleSort).toHaveBeenCalledTimes(1);
    expect(handleSort).toHaveBeenCalledWith("memo");
  });

  it("Tab·글자·방향키 등 다른 키는 정렬을 바꾸지 않고 기본 동작도 막지 않는다", async () => {
    const handleSort = vi.fn();
    await renderTable(<DesktopTable {...baseProps({ handleSort })} />);
    for (const key of ["Tab", "a", "ArrowDown", "Escape", "Shift"]) {
      const event = await press(sortLabel("계약일"), key);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(handleSort).not.toHaveBeenCalled();
  });

  it("키를 누르고 있어 repeat:true 신호가 와도 handleSort 를 부르지 않고 기본 동작(스크롤)은 막는다", async () => {
    const handleSort = vi.fn();
    await renderTable(<DesktopTable {...baseProps({ handleSort })} />);
    for (const key of ["Enter", " "]) {
      const event = await press(sortLabel("계약일"), key, { repeat: true });
      expect(event.defaultPrevented).toBe(true);
    }
    expect(handleSort).not.toHaveBeenCalled();
    // 첫 신호(repeat:false)는 그대로 한 번 정렬한다.
    await press(sortLabel("계약일"), "Enter", { repeat: false });
    expect(handleSort).toHaveBeenCalledTimes(1);
    expect(handleSort).toHaveBeenCalledWith("contractDate");
  });

  it("누르고 있어도 정렬이 돌지 않는다(첫 신호 ↑ 뒤 repeat 신호는 ↑ 그대로)", async () => {
    const onSort = vi.fn();
    await renderTable(<SortHarness onSort={onSort} />);
    await press(sortLabel("계약일"), "Enter");
    for (let i = 0; i < 5; i += 1) await press(sortLabel("계약일"), "Enter", { repeat: true });
    expect(sortLabel("계약일").textContent).toBe("계약일↑");
    expect(onSort).toHaveBeenCalledTimes(1);
  });

  it("키 신호가 th·표를 감싼 위쪽 React keydown 처리기에 올라가지 않는다(stopPropagation)", async () => {
    // React 는 이벤트를 맨 위 뿌리(container)에서 받아 나눠 주므로, th 에 직접 단 브라우저 처리기는 stopPropagation 으로 막을 수 없다.
    // stopPropagation 이 막는 것은 위쪽 React 처리기(표를 감싼 단축키·열 끌기 처리 등)다 — 표를 감싼 React onKeyDown 으로 잰다.
    const atWrapper = vi.fn();
    await renderTable(
      <div onKeyDown={atWrapper}>
        <DesktopTable {...baseProps()} />
      </div>,
    );
    await press(sortLabel("계약일"), "Enter");
    await press(sortLabel("계약일"), " ");
    await press(sortLabel("계약일"), "Enter", { repeat: true });
    await press(sortLabel("계약일"), " ", { repeat: true });
    expect(atWrapper).not.toHaveBeenCalled();
    // 다른 키(Tab)는 그대로 올라간다 — 이 처리기가 실제로 keydown 을 받는다는 증거.
    await press(sortLabel("계약일"), "Tab");
    expect(atWrapper).toHaveBeenCalledTimes(1);
    expect((atWrapper.mock.calls[0][0] as { key: string }).key).toBe("Tab");
  });

  it("키 신호가 바깥으로 번지지 않는다(열 끌기·표 단축키 등을 일으키지 않음)", async () => {
    const outside = vi.fn();
    document.body.addEventListener("keydown", outside);
    const setDragColKey = vi.fn();
    const reorderColumn = vi.fn();
    try {
      await renderTable(<DesktopTable {...baseProps({ setDragColKey, reorderColumn })} />);
      await press(sortLabel("계약일"), "Enter");
      await press(sortLabel("계약일"), " ");
      // Tab 은 그대로 번진다(브라우저 초점 이동을 건드리지 않음).
      await press(sortLabel("계약일"), "Tab");
    } finally {
      document.body.removeEventListener("keydown", outside);
    }
    expect(outside).toHaveBeenCalledTimes(1);
    expect((outside.mock.calls[0][0] as KeyboardEvent).key).toBe("Tab");
    expect(setDragColKey).not.toHaveBeenCalled();
    expect(reorderColumn).not.toHaveBeenCalled();
  });

  it("정렬 중인 열의 th 에만 aria-sort 가 붙고(asc→ascending, desc→descending) 화살표 글자는 aria-hidden 이다", async () => {
    const th = (label: string) => {
      const el = sortLabel(label).closest("th");
      if (!el) throw new Error(`th 를 찾지 못함: ${label}`);
      return el;
    };
    const arrow = (label: string) => sortLabel(label).querySelector("span.text-wedly-accent");

    // 정렬 없음 — 어느 th 에도 aria-sort 속성이 없고 화살표도 없다.
    await renderTable(<DesktopTable {...baseProps({ sortConfig: null })} />);
    expect(th("계약일").hasAttribute("aria-sort")).toBe(false);
    expect(th("메모").hasAttribute("aria-sort")).toBe(false);
    expect(arrow("계약일")).toBeNull();

    await renderTable(<DesktopTable {...baseProps({ sortConfig: { key: "contractDate", direction: "asc" } })} />);
    expect(th("계약일").getAttribute("aria-sort")).toBe("ascending");
    expect(th("메모").hasAttribute("aria-sort")).toBe(false);
    expect(arrow("계약일")?.textContent).toBe("↑");
    expect(arrow("계약일")?.getAttribute("aria-hidden")).toBe("true");
    expect(arrow("메모")).toBeNull();

    await renderTable(<DesktopTable {...baseProps({ sortConfig: { key: "contractDate", direction: "desc" } })} />);
    expect(th("계약일").getAttribute("aria-sort")).toBe("descending");
    expect(th("메모").hasAttribute("aria-sort")).toBe(false);
    expect(arrow("계약일")?.textContent).toBe("↓");
    expect(arrow("계약일")?.getAttribute("aria-hidden")).toBe("true");

    // 정렬 열이 다른 열로 옮겨 가면 속성도 따라간다.
    await renderTable(<DesktopTable {...baseProps({ sortConfig: { key: "memo", direction: "asc" } })} />);
    expect(th("계약일").hasAttribute("aria-sort")).toBe(false);
    expect(th("메모").getAttribute("aria-sort")).toBe("ascending");
  });

  it("정렬해 다시 그려져도 키보드 초점이 그 열의 정렬 글자에 그대로 남는다", async () => {
    const handleSort = vi.fn();
    await renderTable(<DesktopTable {...baseProps({ handleSort, sortConfig: null })} />);
    const label = sortLabel("계약일"); // 정렬 전에 요소 참조를 잡아 둔다.
    await act(async () => {
      label.focus();
    });
    expect(document.activeElement).toBe(label);

    await press(label, "Enter");
    expect(handleSort).toHaveBeenCalledWith("contractDate");

    // 부모가 정렬 상태를 바꿔 다시 그린다(asc → desc → 해제). 매번 같은 요소가 초점을 쥐고 있어야 한다.
    for (const sortConfig of [
      { key: "contractDate", direction: "asc" as const },
      { key: "contractDate", direction: "desc" as const },
      null,
    ]) {
      await renderTable(<DesktopTable {...baseProps({ handleSort, sortConfig })} />);
      expect(sortLabel("계약일")).toBe(label);
      expect(document.activeElement).toBe(label);
    }
  });

  it("Enter·스페이스로 ↑ → ↓ → 해제가 순서대로 바뀐다(↑↓ 표시 변화)", async () => {
    const onSort = vi.fn();
    await renderTable(<SortHarness onSort={onSort} />);
    const text = () => sortLabel("계약일").textContent;
    expect(text()).toBe("계약일");
    await press(sortLabel("계약일"), "Enter");
    expect(text()).toBe("계약일↑");
    await press(sortLabel("계약일"), " ");
    expect(text()).toBe("계약일↓");
    await press(sortLabel("계약일"), "Enter");
    expect(text()).toBe("계약일");
    expect(onSort).toHaveBeenCalledTimes(3);
  });

  it("키보드 초점일 때만(:focus-visible) 파란 2px 테두리가 1px 띄워 보인다", async () => {
    await renderTable(<DesktopTable {...baseProps()} />);
    const classes = sortLabel("계약일").className.split(/\s+/);
    // 키보드 초점 전용 변형으로만 붙는다 — 변형 없는 outline-2 등이 있으면 마우스 클릭에도 보인다.
    expect(classes).toContain("focus-visible:outline-2");
    expect(classes).toContain("focus-visible:outline-offset-1");
    expect(classes).toContain("focus-visible:outline-wedly-accent");
    for (const bare of ["outline-2", "outline-wedly-accent", "outline-offset-1", "focus:outline-2", "focus:outline-wedly-accent"]) {
      expect(classes).not.toContain(bare);
    }
    // 브라우저 기본 초점 테두리는 끄되(outline-none), Tailwind 4 에서 focus-visible:outline-2 가 죽지 않도록 solid 를 같이 건다.
    expect(classes).toContain("outline-none");
    expect(classes).toContain("focus-visible:outline-solid");
    expect(classes).toContain("rounded-sm");
  });

  it("기존 모양은 그대로다(손가락 커서·마우스 올림 글자색·말줄임)", async () => {
    await renderTable(<DesktopTable {...baseProps()} />);
    const classes = sortLabel("계약일").className.split(/\s+/);
    for (const kept of ["inline-flex", "items-center", "gap-1", "cursor-pointer", "hover:text-wedly-t2", "transition-colors", "flex-1", "min-w-0"]) {
      expect(classes).toContain(kept);
    }
  });
});
