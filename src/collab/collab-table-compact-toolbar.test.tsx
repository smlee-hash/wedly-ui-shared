// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ColumnDef } from "../types/columns";
import { CollabTable, type CollabTableProps } from "./CollabTable";

// 표 위를 한 줄(검색 · 필터 …… 표 설정 · 새 업체)로 두고 건수·페이지·보기는 표 아래로 내린다(2027-01-02 사장님 지시).
// compactToolbar 를 넘기지 않는 앱(하이브·일루아)의 도구 줄은 예전 그대로여야 한다.

const COLUMNS = [{ key: "name", label: "상호", type: "title", defaultVisible: true }] as ColumnDef[];
const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ _id: `r${i}`, name: `업체${i}` }));

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let savedActEnv: boolean | undefined;

async function draw(extra: Partial<CollabTableProps> = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(
      <CollabTable
        storagePrefix="test:compact-toolbar"
        columns={COLUMNS}
        rows={rows(250)}
        loading={false}
        onRefresh={() => {}}
        isAdmin
        onOpenRow={() => {}}
        {...extra}
      />,
    );
  });
  return container;
}

/** 관리자 화면(새 업체·관리 항목이 켜진 화면)에 넘기는 값. */
const admin = (
  menus: Array<{ id: string; label: string }> = [],
  extra: Partial<NonNullable<CollabTableProps["adminToolbar"]>> = {},
): NonNullable<CollabTableProps["adminToolbar"]> => ({
  onCreateNew: () => {},
  settingsBaseMenus: menus.map((m) => ({ ...m, icon: "*", onClick: () => {} })),
  ...extra,
});
const compact = {
  filters: <button type="button">내 필터</button>,
  panel: <p data-testid="panel">기간 고르기</p>,
};

const findButton = (box: ParentNode, name: string) =>
  [...box.querySelectorAll("button")].find((b) => b.getAttribute("title") === name || b.textContent?.trim() === name);
/** 없으면 바로 실패시켜 무엇이 없는지 이름으로 알려 준다. */
function buttonOf(box: ParentNode, name: string) {
  const found = findButton(box, name);
  if (!found) throw new Error(`「${name}」 단추를 화면에서 찾지 못했습니다`);
  return found;
}
const click = (button: HTMLElement) => act(async () => button.click());
const pressEscape = () =>
  act(async () => {
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
const before = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const texts = (box: ParentNode) => [...box.querySelectorAll("button")].map((b) => b.textContent?.trim());

/** 업체 검색 입력칸이 든 도구 줄. */
const toolbar = (box: HTMLElement) => box.querySelector('input[aria-label="업체 검색"]')!.parentElement!.parentElement!;
const settingsButton = (box: HTMLElement) =>
  [...box.querySelectorAll("button")].find((b) => b.textContent?.trim() === "표 설정")!;
/** 「표 설정」 메뉴 — 닫혀 있으면 null. */
const menu = (box: HTMLElement) =>
  settingsButton(box).getAttribute("aria-expanded") === "true"
    ? (settingsButton(box).nextElementSibling as HTMLElement)
    : null;
async function openMenu(box: HTMLElement) {
  await click(settingsButton(box));
  return menu(box)!;
}
const cover = (box: HTMLElement) => box.querySelector<HTMLElement>(".fixed.inset-0");
const panelOf = (box: HTMLElement) => box.querySelector('[data-testid="panel"]')!;
const sizeSelect = (box: HTMLElement) => box.querySelector<HTMLSelectElement>('select[aria-label="한 번에 볼 개수"]');

beforeEach(() => {
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
  actEnv.IS_REACT_ACT_ENVIRONMENT = savedActEnv;
});

describe("한 줄 도구 줄(compactToolbar)", () => {
  it("도구 줄에는 검색·필터·표 설정·새 업체만 있고 나머지 단추는 메뉴를 열기 전에는 없다", async () => {
    const box = await draw({ compactToolbar: compact, adminToolbar: admin() });
    expect(toolbar(box).querySelectorAll("input, select")).toHaveLength(1);
    expect(texts(toolbar(box))).toEqual(["내 필터", "표 설정", "새 업체"]);
    for (const name of ["정렬", "표 최대화", "⛶ 표 최대화", "칸 설정", "관리 도구"]) {
      expect(findButton(box, name), name).toBeUndefined();
    }
    expect(box.textContent).not.toContain("관리 도구");
  });

  it("표 설정 메뉴는 칸 설정·정렬·표 최대화·관리 항목 차례이고 칸 설정 항목은 한 번만 나온다", async () => {
    // 앱이 자기 id 로 「칸 표시 설정」을 넘긴 화면.
    const box = await draw({
      compactToolbar: compact,
      adminToolbar: admin(
        [
          { id: "my-columns", label: "칸 표시 설정" },
          { id: "excel-download", label: "엑셀 다운로드" },
        ],
        { columnSettingsMenuId: "my-columns" },
      ),
    });
    const opened = await openMenu(box);
    expect(texts(opened)).toEqual(["칸 설정", "정렬", "표 최대화", "편집", "*엑셀 다운로드"]);
    expect(opened.textContent).toContain("관리 도구");
    expect(opened.textContent).not.toContain("칸 표시 설정");

    // 앱이 넘기지 않아 표가 스스로 더한 「칸 표시 설정」도 빠진다.
    const other = await draw({
      compactToolbar: compact,
      adminToolbar: admin([{ id: "excel-download", label: "엑셀 다운로드" }]),
    });
    const otherMenu = await openMenu(other);
    expect(texts(otherMenu)).toEqual(["칸 설정", "정렬", "표 최대화", "편집", "*엑셀 다운로드"]);

    await click(buttonOf(otherMenu, "칸 설정"));
    expect(menu(other)).toBeNull();
    expect(other.textContent).toContain("표시할 칸 선택");
  });

  it("관리자가 아니면 메뉴의 새로고침이 onRefresh 를 부르고 정렬과 관리 도구는 없다", async () => {
    const onRefresh = vi.fn();
    const box = await draw({ compactToolbar: compact, isAdmin: false, onRefresh });
    const opened = await openMenu(box);
    expect(findButton(opened, "정렬")).toBeUndefined();
    expect(opened.textContent).not.toContain("관리 도구");
    await click(buttonOf(opened, "새로고침"));
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(menu(box)).toBeNull();
  });

  it("정렬은 같은 메뉴 안에서 펼쳐지고 기준을 더하면 적용 개수가 보인다", async () => {
    const box = await draw({ compactToolbar: compact, adminToolbar: admin() });
    const opened = await openMenu(box);
    expect(findButton(opened, "+ 기준 추가")).toBeUndefined();
    await click(buttonOf(opened, "정렬"));
    expect(menu(box)).toBe(opened);
    await click(buttonOf(opened, "+ 기준 추가"));
    expect(menu(box)).toBe(opened);
    expect(opened.textContent).toContain("1개 적용 중");
    expect(settingsButton(box).getAttribute("title")).toBe("표 설정 — 정렬 1개 적용 중");
  });

  it("표를 최대화해도 필터와 펼친 내용이 남고 메뉴 밖의 「최대화 해제」로 돌아온다", async () => {
    const box = await draw({ compactToolbar: compact, adminToolbar: admin() });
    await click(buttonOf(await openMenu(box), "표 최대화"));
    expect(menu(box)).toBeNull();
    expect(cover(box)!.contains(buttonOf(box, "내 필터"))).toBe(true);
    expect(cover(box)!.contains(panelOf(box))).toBe(true);
    const restore = buttonOf(toolbar(box), "최대화 해제 (Esc)");
    expect(restore.textContent).toContain("최대화 해제");
    await click(restore);
    expect(cover(box)).toBeNull();
    expect(findButton(box, "최대화 해제 (Esc)")).toBeUndefined();
  });

  it("최대화한 채 메뉴를 연 Esc 는 메뉴만 닫고, 한 번 더 누르면 최대화가 풀린다", async () => {
    const box = await draw({ compactToolbar: compact, adminToolbar: admin() });
    await click(buttonOf(await openMenu(box), "표 최대화"));
    await openMenu(box);
    await pressEscape();
    expect(menu(box)).toBeNull();
    expect(cover(box)?.contains(toolbar(box))).toBe(true);
    await pressEscape();
    expect(cover(box)).toBeNull();
  });

  it("메뉴에서 항목 이름을 고치다 누른 Esc 는 그 칸만 취소하고 메뉴와 최대화는 남는다", async () => {
    const noop = () => {};
    const box = await draw({
      compactToolbar: compact,
      adminToolbar: admin([{ id: "excel", label: "엑셀 다운로드" }], {
        settingsMenuOrder: [], persistSettingsMenuOrder: noop,
        settingsMenuLabelOverrides: {}, persistSettingsMenuLabel: noop,
        settingsMenuHidden: [], persistSettingsMenuHidden: noop,
        settingsMenuCustom: [], persistSettingsMenuCustom: noop,
        isSafeMenuUrl: () => false, onToast: noop,
      }),
    });
    await click(buttonOf(await openMenu(box), "표 최대화"));
    await click(buttonOf(await openMenu(box), "편집"));
    await click(buttonOf(menu(box)!, "제목 수정"));
    const input = menu(box)!.querySelector("input")!;
    // Next 앱은 React 가 document 에 붙는다 — 최대화 해제처럼 React 와 같은 자리에 나중에 걸린 처리도 받지 못해야 한다.
    const sameTarget = vi.fn();
    box.addEventListener("keydown", sameTarget);
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(menu(box)!.querySelector("input")).toBeNull();
    expect(cover(box)?.contains(toolbar(box))).toBe(true);
    expect(sameTarget).not.toHaveBeenCalled();
  });

  it("화면이 낮아도 탭 줄이 납작해지지 않게 감싸고, 예전 배치는 감싸지 않는다", async () => {
    const tabs = [{ id: "all", label: "모두 보기" }] as CollabTableProps["tabs"];
    const tabRow = (box: HTMLElement) => buttonOf(box, "모두 보기").closest(".overflow-x-auto")!;
    const compactBox = await draw({ compactToolbar: compact, tabs });
    expect(tabRow(compactBox).parentElement!.className).toBe("shrink-0");
    const oldBox = await draw({ tabs });
    expect(tabRow(oldBox).parentElement!.className).not.toContain("shrink-0");
  });

  it("펼친 내용은 도구 줄 아래, 표 위에 놓인다", async () => {
    const box = await draw({ compactToolbar: compact });
    expect(toolbar(box).contains(panelOf(box))).toBe(false);
    expect(before(toolbar(box), panelOf(box))).toBe(true);
    expect(before(panelOf(box), box.querySelector("table")!)).toBe(true);
  });

  it("표 아래 줄에서 건수·개수·페이지·보기를 다룬다", async () => {
    const box = await draw({ compactToolbar: compact });
    const footer = () => sizeSelect(box)!.parentElement!;
    expect(before(box.querySelector("table")!, footer())).toBe(true);
    expect(footer().textContent).toContain("250건");
    expect(footer().textContent).toContain("1 / 3");
    // 휴대폰 320px 에서 보기 단추가 화면 밖으로 잘리지 않게 다음 줄로 내려간다.
    expect(footer().classList.contains("flex-wrap")).toBe(true);

    await act(async () => {
      sizeSelect(box)!.value = "50";
      sizeSelect(box)!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(footer().textContent).toContain("1 / 5");

    await click(buttonOf(footer(), "다음 페이지"));
    expect(footer().textContent).toContain("2 / 5");
    expect(footer().textContent).toContain("51–100 / 250건");

    const pressed = () => ["카드", "표"].map((name) => buttonOf(footer(), name).getAttribute("aria-pressed"));
    expect(pressed()).toEqual(["false", "true"]);
    await click(buttonOf(footer(), "카드"));
    expect(pressed()).toEqual(["true", "false"]);
    await click(buttonOf(footer(), "표"));
    expect(pressed()).toEqual(["false", "true"]);
  });

  it("보일 업체가 없어도 필터와 표 설정은 남는다", async () => {
    const box = await draw({ compactToolbar: compact, rows: [] });
    expect(toolbar(box).contains(buttonOf(box, "내 필터"))).toBe(true);
    expect(toolbar(box).contains(settingsButton(box))).toBe(true);
  });
});

describe("compactToolbar 를 넘기지 않은 화면", () => {
  it("도구 줄이 예전과 같다 — 묶음 네 개, 표 설정 단추와 아래 줄은 없다", async () => {
    // 통합 DB·하이브처럼 칸 설정을 서버에 두는 화면 기준.
    const box = await draw({ hiddenColumns: [], onToggleColumnVisibility: () => {} });
    const oldToolbar = buttonOf(box, "카드").parentElement!.parentElement!.parentElement!;
    const groups = [...oldToolbar.children];
    expect(groups).toHaveLength(4); // 보기 · 표시 · 페이지 · 정렬/최대화
    expect(groups[3].className).toBe("ml-auto flex items-center gap-2 flex-shrink-0 md:pl-3 md:border-l md:border-wedly-bd");
    expect(oldToolbar.nextElementSibling?.contains(box.querySelector("table"))).toBe(true);
    expect(box.firstElementChild!.hasAttribute("class")).toBe(false);
    expect(findButton(box, "표 설정")).toBeUndefined();
    expect(sizeSelect(box)).toBeNull();
  });
});
