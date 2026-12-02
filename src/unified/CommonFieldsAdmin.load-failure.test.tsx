// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BasicColDef } from "../lib/basic-col-manager";
import { CommonFieldsAdmin } from "./CommonFieldsAdmin";

// 「공통 칸 관리」 — 직접 추가 칸 목록(loadDefs)을 못 불러왔을 때.
// saveDefs 는 전체 목록을 통째로 바꾸므로, 못 불러온 채 「추가」를 누르면 기존 칸 정의가 모두 지워진다.
// 못 불러온 동안은 칸 정의를 쓰는 모든 길(추가·표에서 불러오기·삭제·수정·공통↔커스텀 이동)을 막는다.
// 진짜 부품을 진짜 react-dom 으로 그리고, 앱이 주는 loadDefs/saveDefs 와 서버 저장소 두 곳만 가짜로 바꾼다.

vi.mock("../lib/common-fields-store", () => ({
  fetchCommonFieldsOverride: async () => ({ extra: [], excluded: [] }),
  refreshCommonFieldsOverride: async () => ({ extra: [], excluded: [] }),
  saveCommonFieldsOverride: async (next: unknown) => next,
}));
vi.mock("../lib/column-visibility-store", () => ({
  fetchHiddenBasicColumns: async () => [],
  saveHiddenBasicColumns: async (next: string[]) => next,
}));

const NOTICE = "칸 목록을 불러오지 못해 추가·수정을 잠시 막았습니다. 창을 닫았다가 다시 열어 주세요.";
const EXISTING: BasicColDef = { key: "custom_1", label: "기존 비고", type: "text", scope: "custom" };
const TABLE_COL = { key: "tbl_col", label: "표에 있는 칸", type: "text" };

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let savedActEnv: boolean | undefined;

beforeEach(() => {
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
  actEnv.IS_REACT_ACT_ENVIRONMENT = savedActEnv;
});

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

type Props = Parameters<typeof CommonFieldsAdmin>[0];

async function mountAdmin(props: Props) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(<CommonFieldsAdmin {...props} />);
  });
  await settle();
  return {
    container,
    async rerender(next: Props) {
      await act(async () => {
        root.render(<CommonFieldsAdmin {...next} />);
      });
      await settle();
    },
  };
}

const buttonByText = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === text);
/** 칸 줄의 「↑ 공통으로」 이동 단추 — 글자 앞에 화살표 표시가 붙어 있어 포함 여부로 찾는다. */
const moveToCommonButton = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes("공통으로"));
const nameInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[placeholder^="칸 이름"]');

/** React 가 지켜보는 입력칸에 값을 넣는다(원래 setter 로 넣고 input 이벤트를 보낸다). */
async function typeInto(input: HTMLInputElement | null, value: string) {
  if (!input) throw new Error("입력칸을 찾지 못했습니다");
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(el: Element | undefined | null) {
  if (!el) throw new Error("누를 단추를 찾지 못했습니다");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

async function pressEnter(input: HTMLInputElement | null) {
  if (!input) throw new Error("입력칸을 찾지 못했습니다");
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();
}

const text = (container: HTMLElement) => container.textContent ?? "";

describe("CommonFieldsAdmin — 직접 추가 칸 목록을 못 불러왔을 때", () => {
  it("1 loadDefs 가 실패하면 안내 글이 보이고, 「추가」 단추는 막히며, 이름을 넣고 눌러도 saveDefs 를 부르지 않는다", async () => {
    const saveDefs = vi.fn(async () => ({ ok: true }));
    const { container } = await mountAdmin({
      loadDefs: async () => {
        throw new Error("network");
      },
      saveDefs,
    });

    expect(text(container)).toContain(NOTICE);
    const add = buttonByText(container, "추가");
    expect(add?.disabled).toBe(true);

    await typeInto(nameInput(container), "새 칸");
    expect(buttonByText(container, "추가")?.disabled).toBe(true);
    await click(buttonByText(container, "추가"));
    await pressEnter(nameInput(container));

    expect(saveDefs).not.toHaveBeenCalled();
  });

  it("2 loadDefs 가 배열이 아닌 값을 주어도 같은 길로 막는다", async () => {
    const saveDefs = vi.fn(async () => ({ ok: true }));
    const { container } = await mountAdmin({
      loadDefs: (async () => null) as unknown as () => Promise<BasicColDef[]>,
      saveDefs,
    });

    expect(text(container)).toContain(NOTICE);
    await typeInto(nameInput(container), "새 칸");
    await click(buttonByText(container, "추가"));
    await pressEnter(nameInput(container));

    expect(buttonByText(container, "추가")?.disabled).toBe(true);
    expect(saveDefs).not.toHaveBeenCalled();
  });

  it("3 못 불러온 동안은 「표에서 칸 불러오기」 후보를 눌러도 saveDefs 를 부르지 않는다", async () => {
    const saveDefs = vi.fn(async () => ({ ok: true }));
    const { container } = await mountAdmin({
      loadDefs: async () => {
        throw new Error("network");
      },
      saveDefs,
      ownColumns: [TABLE_COL],
    });

    await click(buttonByText(container, "＋ 표에서 칸 불러오기"));
    const candidate = Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").includes("표에 있는 칸"));
    expect(candidate?.tagName).toBe("BUTTON");
    expect(candidate?.disabled).toBe(true);
    await click(candidate);

    expect(saveDefs).not.toHaveBeenCalled();
  });

  it("4 이미 불러온 칸 목록은 나중 불러오기가 실패해도 지워지지 않고, 그 칸의 삭제·수정·이동은 막힌다", async () => {
    const saveDefs = vi.fn(async () => ({ ok: true }));
    const confirmSpy = vi.fn(() => true);
    vi.stubGlobal("confirm", confirmSpy);
    try {
      const loadOk = async () => [EXISTING];
      const loadFail = async (): Promise<BasicColDef[]> => {
        throw new Error("network");
      };
      const h = await mountAdmin({ loadDefs: loadOk, saveDefs, canManageCommon: true });
      expect(text(h.container)).toContain("기존 비고");
      expect(text(h.container)).not.toContain(NOTICE);
      expect(buttonByText(h.container, "삭제")?.disabled).toBe(false);

      // 같은 창이 다시 불러오다 실패 — 목록을 빈 목록으로 덮으면 안 된다.
      await h.rerender({ loadDefs: loadFail, saveDefs, canManageCommon: true });

      expect(text(h.container)).toContain(NOTICE);
      expect(text(h.container)).toContain("기존 비고");
      expect(buttonByText(h.container, "삭제")?.disabled).toBe(true);
      expect(h.container.querySelector<HTMLButtonElement>('button[aria-label="칸 수정"]')?.disabled).toBe(true);
      expect(moveToCommonButton(h.container)?.disabled).toBe(true);

      await click(buttonByText(h.container, "삭제"));
      await click(moveToCommonButton(h.container));
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(saveDefs).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("5 loadDefs 가 목록을 주면 안내가 없고, 「추가」를 누르면 기존 칸에 더해 통째로 저장한다", async () => {
    const saveDefs = vi.fn<NonNullable<Props["saveDefs"]>>(async () => ({ ok: true }));
    const { container } = await mountAdmin({ loadDefs: async () => [EXISTING], saveDefs });

    expect(text(container)).not.toContain(NOTICE);
    expect(buttonByText(container, "추가")?.disabled).toBe(true); // 이름이 비어 있을 때

    await typeInto(nameInput(container), "새 칸");
    expect(buttonByText(container, "추가")?.disabled).toBe(false);
    await click(buttonByText(container, "추가"));

    expect(saveDefs).toHaveBeenCalledTimes(1);
    const saved = saveDefs.mock.calls[0][0];
    expect(saved.map((d) => d.label)).toEqual(["기존 비고", "새 칸"]);
  });
});
