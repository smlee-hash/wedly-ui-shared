// @vitest-environment jsdom
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMPOSER_OPEN_KEY, HistoryPanel, type HistoryAdapter } from "./HistoryPanel";
import type { UnifiedComment } from "../unified/history-core";

// 노션 42f7b6a9(NO.911) — 업체 상세 「히스토리」 탭의 기록 입력 영역이 늘 펼쳐져 있어 지난 기록이 좁게 보인다.
//   - 앱이 켰을 때만(collapsibleComposer) 접고 펼 수 있다. 안 켜면 지금 화면 그대로다(하이브·일루아 등).
//   - 접으면 「기록 추가」 한 줄만 남고, 쓰던 글·붙여넣은 이미지·앱이 끼운 칸(통화 예약)의 상태는 그대로 남는다.
//   - 처음은 접힘, 그 뒤로는 마지막에 고른 상태를 이 브라우저가 기억한다.
// jsdom 은 레이아웃이 없어 실제 높이는 배포본 화면에서 잰다. 여기서는 보임·숨김과 상태 유지를 지킨다.

const saved: UnifiedComment[] = [
  { id: "c1", name: "김담당", text: "첫 통화", createdAt: "2026-12-01T01:00:00.000Z", source: "erp" } as UnifiedComment,
];

let root: Root;
let container: HTMLDivElement;
let fakeScrollHeight = 0;
let created: string[];
let adapter: HistoryAdapter;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  created = [];
  adapter = {
    fetch: async () => ({ comments: saved }),
    create: async ({ text }) => {
      created.push(text);
      return saved;
    },
    edit: async () => saved,
    remove: async () => saved,
  };
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  fakeScrollHeight = 0;
  Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => fakeScrollHeight,
  });
  // jsdom 에는 미리보기 주소 만들기가 없다.
  URL.createObjectURL = () => "blob:preview";
  URL.revokeObjectURL = () => {};
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
  vi.restoreAllMocks();
});

async function render(extra: Partial<Parameters<typeof HistoryPanel>[0]> = {}) {
  await act(async () => {
    root.render(
      <HistoryPanel
        adapter={adapter}
        currentUserName="김담당"
        ownSource="erp"
        confirmDialog={async () => true}
        alertDialog={() => {}}
        {...extra}
      />,
    );
  });
}

async function typeInto(el: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function pasteImage(el: HTMLTextAreaElement) {
  const file = new File(["x"], "캡처.png", { type: "image/png" });
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { items: [{ kind: "file", type: "image/png", getAsFile: () => file }] },
  });
  await act(async () => {
    el.dispatchEvent(event);
  });
}

const click = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};

const textarea = () => container.querySelector("textarea") as HTMLTextAreaElement;
const composer = () => container.querySelector("[data-history-composer]") as HTMLDivElement;
const openButton = () => container.querySelector("[data-history-composer-open]") as HTMLButtonElement | null;
const closeButton = () => container.querySelector("[data-history-composer-close]") as HTMLButtonElement | null;
const list = () => container.querySelector("div.overflow-y-auto.space-y-4") as HTMLDivElement;
const isHidden = () => composer().classList.contains("hidden");

describe("작성칸 접기 — 앱이 켜지 않았을 때", () => {
  it("접기 단추도 「기록 추가」 줄도 없고 작성칸이 늘 보인다", async () => {
    // 다른 화면에서 접어 둔 기억이 있어도 켜지 않은 앱에는 닿지 않는다.
    localStorage.setItem(COMPOSER_OPEN_KEY, "0");
    await render({ composerTop: <span>기록할 곳</span> });
    expect(openButton()).toBeNull();
    expect(closeButton()).toBeNull();
    expect(isHidden()).toBe(false);
    expect(composer().className).toBe("flex min-h-0 flex-col overflow-y-auto border-t border-wedly-bd/60 px-4 py-3");
    expect((container.querySelector("[data-history-composer-top]") as HTMLElement).className).toBe("mb-2 shrink-0");
  });
});

describe("작성칸 접기 — 앱이 켰을 때", () => {
  it("처음에는 접혀 있고 「기록 추가」 한 줄만 보인다", async () => {
    await render({ collapsibleComposer: true, composerTop: <span>기록할 곳</span> });
    expect(isHidden()).toBe(true);
    expect(openButton()?.textContent).toContain("기록 추가");
    expect(openButton()?.getAttribute("aria-expanded")).toBe("false");
    expect(openButton()?.getAttribute("aria-controls")).toBe(composer().id);
    expect(composer().id).not.toBe("");
  });

  it("「기록 추가」를 누르면 전부 펼쳐지고 바로 쓸 수 있게 입력칸에 초점이 간다", async () => {
    await render({
      collapsibleComposer: true,
      composerTop: <span>기록할 곳</span>,
      composerExtra: <p>통화 예약 칸</p>,
    });
    await click(openButton()!);
    expect(isHidden()).toBe(false);
    expect(openButton()).toBeNull();
    expect(document.activeElement).toBe(textarea());
    expect(composer().textContent).toContain("기록할 곳");
    expect(composer().textContent).toContain("통화 예약 칸");
    expect(closeButton()?.textContent).toContain("접기");
    expect(closeButton()?.getAttribute("aria-expanded")).toBe("true");
  });

  it("「접기」를 누르면 다시 한 줄이 되고 초점은 「기록 추가」로 옮겨 간다", async () => {
    await render({ collapsibleComposer: true });
    await click(openButton()!);
    await click(closeButton()!);
    expect(isHidden()).toBe(true);
    expect(document.activeElement).toBe(openButton());
    // 누른 동안만 커지는 입력칸도 평소 높이로 돌아간다.
    expect(textarea().classList.contains("min-h-[96px]")).toBe(false);
  });

  it("「기록할 곳」 줄이 없어도 접을 수 있다", async () => {
    await render({ collapsibleComposer: true });
    await click(openButton()!);
    expect(container.querySelector("[data-history-composer-top]")).toBeNull();
    expect(closeButton()?.textContent).toBe("접기");
  });

  it("쓰던 글은 접었다 펴도 그대로고, 접힌 줄에 첫머리가 보인다", async () => {
    await render({ collapsibleComposer: true });
    await click(openButton()!);
    await typeInto(textarea(), "대표님과 통화함\n다음 주 다시 연락");
    await click(closeButton()!);
    expect(openButton()?.textContent).toContain("쓰던 글");
    expect(openButton()?.textContent).toContain("대표님과 통화함");
    await click(openButton()!);
    expect(textarea().value).toBe("대표님과 통화함\n다음 주 다시 연락");
  });

  it("붙여넣은 이미지도 접었다 펴면 그대로고, 접힌 줄에 장수가 보인다", async () => {
    await render({ collapsibleComposer: true, enableImagePaste: true });
    await click(openButton()!);
    await pasteImage(textarea());
    expect(composer().querySelectorAll('img[alt="붙여넣기 이미지"]')).toHaveLength(1);
    await click(closeButton()!);
    expect(openButton()?.textContent).toContain("이미지 1장");
    await click(openButton()!);
    expect(composer().querySelectorAll('img[alt="붙여넣기 이미지"]')).toHaveLength(1);
  });

  it("앱이 끼운 칸은 접어도 사라졌다 다시 만들어지지 않는다(통화 예약 상태 유지)", async () => {
    let mounts = 0;
    function CallSlot() {
      const [count, setCount] = useState(0);
      useEffect(() => {
        mounts += 1;
      }, []);
      return (
        <button type="button" data-slot="" onClick={() => setCount((n) => n + 1)}>
          예약 {count}
        </button>
      );
    }
    await render({ collapsibleComposer: true, composerExtra: <CallSlot /> });
    await click(openButton()!);
    await click(container.querySelector("[data-slot]")!);
    await click(closeButton()!);
    await click(openButton()!);
    expect(container.querySelector("[data-slot]")?.textContent).toBe("예약 1");
    expect(mounts).toBe(1);
  });

  it("펼쳐서 등록하면 저장되고 펼친 상태가 유지된다", async () => {
    await render({ collapsibleComposer: true });
    await click(openButton()!);
    await typeInto(textarea(), "계약 안내함");
    await click([...container.querySelectorAll("button")].find((b) => b.textContent === "등록")!);
    expect(created).toEqual(["계약 안내함"]);
    expect(textarea().value).toBe("");
    expect(isHidden()).toBe(false);
  });

  it("마지막에 고른 상태를 기억해 다음에 열 때 그대로 보인다", async () => {
    await render({ collapsibleComposer: true });
    await click(openButton()!);
    await act(async () => root.unmount());
    root = createRoot(container);
    await render({ collapsibleComposer: true });
    expect(isHidden()).toBe(false);
    // 기억해서 펼쳐진 것이지 사람이 누른 것이 아니다 — 창을 열 때 초점을 뺏지 않는다.
    expect(document.activeElement).not.toBe(textarea());

    await click(closeButton()!);
    await act(async () => root.unmount());
    root = createRoot(container);
    await render({ collapsibleComposer: true });
    expect(isHidden()).toBe(true);
  });

  it("브라우저가 저장을 막아도 접고 펼 수 있다", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation((key: string) => {
      if (key === COMPOSER_OPEN_KEY) throw new Error("막힘");
      return null;
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("막힘");
    });
    await render({ collapsibleComposer: true });
    expect(isHidden()).toBe(true);
    await click(openButton()!);
    expect(isHidden()).toBe(false);
    await click(closeButton()!);
    expect(isHidden()).toBe(true);
  });

  it("접힌 동안 바뀐 글의 높이를 펼칠 때 다시 잰다", async () => {
    await render({ collapsibleComposer: true });
    await click(openButton()!);
    fakeScrollHeight = 150;
    await typeInto(textarea(), "한 줄\n두 줄\n세 줄\n네 줄");
    expect(textarea().style.height).toBe("150px");
    // 숨은 칸은 잴 수 없다(높이 0) — 그사이 인라인 높이가 비워진다.
    fakeScrollHeight = 0;
    await click(closeButton()!);
    await typeInto(textarea(), "숨은 동안 되살린 글");
    expect(textarea().style.height).toBe("");
    fakeScrollHeight = 120;
    await click(openButton()!);
    expect(textarea().style.height).toBe("120px");
  });

  it("맨 아래를 보던 중이면 펼친 뒤에도 마지막 기록이 보이게 맨 아래로 간다", async () => {
    await render({ collapsibleComposer: true });
    let top = 0;
    Object.defineProperty(list(), "scrollHeight", { configurable: true, get: () => 900 });
    Object.defineProperty(list(), "clientHeight", { configurable: true, get: () => 400 });
    Object.defineProperty(list(), "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    top = 500;
    await act(async () => {
      list().dispatchEvent(new Event("scroll"));
    });
    await click(openButton()!);
    expect(top).toBe(900);
  });

  it("위로 올려 옛 기록을 읽는 중이면 접고 펴도 보던 자리를 지킨다", async () => {
    await render({ collapsibleComposer: true });
    let top = 0;
    Object.defineProperty(list(), "scrollHeight", { configurable: true, get: () => 2000 });
    Object.defineProperty(list(), "clientHeight", { configurable: true, get: () => 400 });
    Object.defineProperty(list(), "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    top = 300;
    await act(async () => {
      list().dispatchEvent(new Event("scroll"));
    });
    await click(openButton()!);
    expect(top).toBe(300);
    await click(closeButton()!);
    expect(top).toBe(300);
  });

  it("조금 올려 보다가 접어서 맨 아래까지 다 보이게 되면, 다시 펼쳐도 마지막 기록을 따라간다", async () => {
    await render({ collapsibleComposer: true });
    await click(openButton()!);
    let top = 0;
    let height = 350;
    Object.defineProperty(list(), "scrollHeight", { configurable: true, get: () => 900 });
    Object.defineProperty(list(), "clientHeight", { configurable: true, get: () => height });
    Object.defineProperty(list(), "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    top = 380; // 맨 아래(550)에서 170px 위 — 「올려 읽는 중」
    await act(async () => {
      list().dispatchEvent(new Event("scroll"));
    });
    height = 500; // 접으면 목록이 커져 끝(400)까지 20px 만 남는다 — 자리는 그대로라 브라우저는 scroll 을 알리지 않는다
    await click(closeButton()!);
    expect(top).toBe(380);
    height = 350;
    await click(openButton()!);
    expect(top).toBe(900);
  });

  it("보기 전용이거나 불러오지 못해 잠긴 때는 「기록 추가」를 보이지 않는다", async () => {
    await render({ collapsibleComposer: true, readOnly: true, readOnlyNotice: "보기만 됩니다" });
    expect(openButton()).toBeNull();
    expect(container.textContent).toContain("보기만 됩니다");
    await render({ collapsibleComposer: true, readOnly: false, loadError: "불러오지 못했습니다" });
    expect(openButton()).toBeNull();
  });
});

describe("같은 파일의 남은 결함", () => {
  it("올려 읽다가 화면이 잠시 숨어도(좁은 화면의 다른 탭), 돌아온 뒤 새로고침에 맨 아래로 끌려가지 않는다", async () => {
    let list1: UnifiedComment[] = [{ id: "a1", name: "김담당", text: "첫 글", createdAt: "2026-12-02T01:00:00.000Z", source: "erp" }];
    adapter = { ...adapter, fetch: async () => ({ comments: [...list1] }) };
    vi.useFakeTimers();
    try {
      await render({ pollingIntervalMs: 1000 });
      let top = 0;
      let hidden = false;
      Object.defineProperty(list(), "scrollHeight", { configurable: true, get: () => (hidden ? 0 : 2000) });
      Object.defineProperty(list(), "clientHeight", { configurable: true, get: () => (hidden ? 0 : 400) });
      // 숨은 칸은 자리를 0으로 답하고 바꾸는 말도 듣지 않는다 — 다시 보이면 브라우저가 옛 자리를 되돌린다.
      Object.defineProperty(list(), "scrollTop", { configurable: true, get: () => (hidden ? 0 : top), set: (v: number) => { if (!hidden) top = v; } });
      top = 300;
      await act(async () => {
        list().dispatchEvent(new Event("scroll"));
      });
      const poll = async (text: string) => {
        list1 = [...list1, { ...list1[0], id: `a${list1.length + 1}`, text }];
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1100);
        });
        expect(list().textContent).toContain(text);
      };
      hidden = true;
      await poll("숨은 동안 온 글");
      hidden = false;
      await poll("돌아온 뒤 온 글");
      expect(top).toBe(300);
    } finally {
      vi.useRealTimers();
    }
  });

  it("「등록」이 같은 순간 두 번 불려도 한 번만 저장한다", async () => {
    let submit: (() => Promise<boolean>) | null = null;
    await render({
      composerActions: (api) => {
        submit = api.submit;
        return <span>앱 단추</span>;
      },
    });
    await typeInto(textarea(), "두 번 누름");
    let results: boolean[] = [];
    await act(async () => {
      results = await Promise.all([submit!(), submit!()]);
    });
    expect(created).toEqual(["두 번 누름"]);
    expect(results).toEqual([true, false]);
    // 잠금이 남지 않아 다음 글은 저장된다.
    await typeInto(textarea(), "다음 글");
    await act(async () => {
      await submit!();
    });
    expect(created).toEqual(["두 번 누름", "다음 글"]);
  });

  it("저장이 실패해도 잠금이 풀려, 남은 글을 다시 등록할 수 있다", async () => {
    let submit: (() => Promise<boolean>) | null = null;
    const create = adapter.create;
    let failOnce = true;
    adapter = {
      ...adapter,
      create: async (...args) => {
        if (failOnce) {
          failOnce = false;
          throw new Error("끊김");
        }
        return create(...args);
      },
    };
    await render({
      composerActions: (api) => {
        submit = api.submit;
        return <span>앱 단추</span>;
      },
    });
    await typeInto(textarea(), "처음엔 실패할 글");
    let first = true;
    await act(async () => {
      first = await submit!();
    });
    expect(first).toBe(false);
    expect(created).toEqual([]);
    expect(textarea().value).toBe("처음엔 실패할 글");
    let second = false;
    await act(async () => {
      second = await submit!();
    });
    expect(second).toBe(true);
    expect(created).toEqual(["처음엔 실패할 글"]);
  });

  it("앱 단추가 아무것도 그리지 않으면 빈 자리를 남기지 않는다", async () => {
    await render({ composerActions: () => null });
    const slot = container.querySelector("[data-history-composer-actions]") as HTMLElement;
    expect(slot.classList.contains("empty:hidden")).toBe(true);
    // 이 클래스는 안이 정말 비어 있을 때만 듣는다 — 빈 글자·주석 한 칸이라도 있으면 자리가 남는다.
    expect(slot.matches(":empty")).toBe(true);
    await render({ composerActions: () => <span>앱 단추</span> });
    expect(slot.matches(":empty")).toBe(false);
  });

  it("고칠 수 있는 다른 앱 글의 딱지에는 「읽기 전용」이라고 적지 않는다", async () => {
    const foreign = { id: "h1", name: "박하이브", text: "하이브 글", createdAt: "2026-12-02T01:00:00.000Z", source: "hive" } as UnifiedComment;
    adapter = { ...adapter, fetch: async () => ({ comments: [foreign] }) };
    const sourceBadge = { label: "HIVE", isForeign: (s?: string) => s === "hive" };
    await render({ sourceBadge });
    const badge = () => [...container.querySelectorAll("span[title]")].find((s) => s.textContent === "HIVE") as HTMLElement;
    expect(badge().title).toBe("HIVE에서 작성된 기록입니다. 여기서는 읽기 전용입니다.");
    await render({ sourceBadge, isAdmin: true });
    expect(container.querySelector('[aria-label="히스토리 수정"]')?.textContent).toBe("수정");
    expect(badge().title).toBe("HIVE에서 작성된 기록입니다.");
  });
});
