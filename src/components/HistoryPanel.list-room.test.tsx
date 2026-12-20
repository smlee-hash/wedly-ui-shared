// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HistoryPanel, type HistoryAdapter } from "./HistoryPanel";

// 노션 43a7b6a9 — 상세창 「히스토리」 칸은 높이가 정해져 있다. 작성칸(입력칸 96px 고정 + 앱이 끼운 통화 예약 칸)이
// 줄어들지 않아 목록이 1줄 남짓으로 눌렸다.
//   - 입력칸은 평소 2줄, 누르면(초점) 96px, 글이 길면 글 높이만큼 커진다(위 한도는 그대로).
//   - 앱이 끼운 칸(composerExtra)은 자리가 모자라면 스스로 스크롤되어 목록 자리를 뺏지 않는다.
//   - 목록 최소 높이는 높이가 정해진 칸에서 쓰는 앱만 넘긴다(listMinHeight). 안 넘기면 지금 그대로.
// jsdom 은 레이아웃이 없어 실제 높이는 배포본 화면에서 잰다. 여기서는 그 높이를 만드는 규칙(클래스·style)을 지킨다.

const adapter: HistoryAdapter = {
  fetch: async () => ({ comments: [] }),
  create: async () => [],
  edit: async () => [],
  remove: async () => [],
};

let root: Root;
let container: HTMLDivElement;
let fakeScrollHeight = 0;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  fakeScrollHeight = 0;
  Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
    configurable: true,
    get: () => fakeScrollHeight,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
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

const textarea = () => container.querySelector("textarea") as HTMLTextAreaElement;
const list = () => container.querySelector("div.overflow-y-auto.space-y-4") as HTMLDivElement;

describe("입력칸 높이", () => {
  it("평소 2줄이고, 누르면 96px 까지 커진다(고정 96px 은 없다)", async () => {
    await render();
    const el = textarea();
    expect(el.rows).toBe(2);
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
    expect(el.classList.contains("max-h-[min(320px,35vh)]")).toBe(true);
    await act(async () => el.focus());
    expect(el.classList.contains("min-h-[96px]")).toBe(true);
    // 작성칸 밖으로 초점이 빠지면 다시 2줄
    await act(async () => el.blur());
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  // 두 리뷰가 찾은 막는 결함: 누른 입력칸에 글을 쓰고 「등록」을 마우스로 누르면 mousedown 에 초점이 빠져 입력칸이 2줄로 줄고,
  // 단추가 38px 위로 밀려 mouseup 이 단추 밖에 떨어진다 — click 이 사라져 글이 저장되지 않았다.
  it("「등록」 단추는 눌러도 입력칸 초점을 빼앗지 않는다", async () => {
    await render();
    // 빈 칸이면 단추가 꺼져 있어 누를 일이 없다 — 글을 쓴 상태에서 본다.
    await typeInto(textarea(), "통화 완료");
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "등록")!;
    const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    await act(async () => {
      button.dispatchEvent(down);
    });
    expect(down.defaultPrevented).toBe(true);
  });

  it("누르는 중에는 줄이지 않고, 클릭이 끝난 다음 차례에 초점이 밖이면 줄인다", async () => {
    await render({ composerExtra: <input type="checkbox" aria-label="통화 예약" /> });
    const el = textarea();
    await act(async () => el.focus());
    const checkbox = container.querySelector('input[aria-label="통화 예약"]') as HTMLInputElement;
    // 통화 예약 칸을 누르는 중 — Safari 처럼 체크칸이 초점을 받지 않아 초점이 body 로 빠져도 그대로 둔다.
    await act(async () => {
      checkbox.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      el.blur();
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(true);
    await act(async () => {
      checkbox.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
      checkbox.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    // 클릭 처리 중에는 아직 그대로(단추가 제자리에서 클릭을 받는다)
    expect(el.classList.contains("min-h-[96px]")).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  it("초점 받은 단추가 눌린 뒤 사라져도(blur 없음) 클릭이 끝나면 줄인다", async () => {
    function VanishingButton() {
      const [shown, setShown] = useState(true);
      return shown ? <button type="button" onClick={() => setShown(false)}>예약 지우기</button> : <span>지움</span>;
    }
    await render({ composerExtra: <VanishingButton /> });
    const el = textarea();
    await act(async () => el.focus());
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "예약 지우기")!;
    await act(async () => {
      button.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      button.focus();
      button.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, button: 0 }));
      button.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  it("키보드로 누른 단추가 사라져도 키를 뗀 뒤 줄인다", async () => {
    function VanishingButton() {
      const [shown, setShown] = useState(true);
      return shown ? <button type="button" onClick={() => setShown(false)}>예약 지우기</button> : <span>지움</span>;
    }
    await render({ composerExtra: <VanishingButton /> });
    const el = textarea();
    await act(async () => el.focus());
    const button = [...container.querySelectorAll("button")].find((b) => b.textContent === "예약 지우기")!;
    await act(async () => {
      button.focus();
      button.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter" }));
      button.click();
      button.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, key: "Enter" }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  it("고르기 칸 메뉴처럼 pointerup 이 안 와도 고른 뒤(change) 줄인다", async () => {
    await render({ composerTop: <select aria-label="기록할 곳"><option>정부지원금</option><option>경정청구</option></select> });
    const el = textarea();
    const select = container.querySelector('select[aria-label="기록할 곳"]') as HTMLSelectElement;
    await act(async () => el.focus());
    // Safari: 고르기 칸은 눌러도 초점을 받지 않아 body 로 빠지고, OS 메뉴가 pointerup 을 삼킨다.
    await act(async () => {
      select.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      el.blur();
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(true);
    await act(async () => {
      select.value = "경정청구";
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  it("끝 신호가 하나도 안 와도 1초 뒤에는 줄인다", async () => {
    await render();
    const el = textarea();
    await act(async () => el.focus());
    await act(async () => {
      el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 }));
      el.blur();
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  it("우클릭은 누름으로 세지 않는다 — 메뉴를 닫고 Tab 으로 나가면 바로 줄인다", async () => {
    await render();
    const el = textarea();
    await act(async () => el.focus());
    await act(async () => {
      el.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 2 }));
      el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 }));
      el.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Tab" }));
      el.blur();
    });
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  it("작성칸이 잠겼다 풀리면 96px 가 남지 않는다", async () => {
    await render();
    await act(async () => textarea().focus());
    expect(textarea().classList.contains("min-h-[96px]")).toBe(true);
    await render({ readOnly: true });
    expect(container.querySelector("textarea")).toBeNull();
    await render({ readOnly: false });
    expect(textarea().classList.contains("min-h-[96px]")).toBe(false);
  });

  it("커져 있는 동안만 창에 귀를 달고, 줄거나 사라지면 뗀다", async () => {
    const added: string[] = [];
    const removed: string[] = [];
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, fn: EventListener, opts?: boolean | AddEventListenerOptions) => {
      added.push(type);
      add(type, fn, opts);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((type: string, fn: EventListener, opts?: boolean | EventListenerOptions) => {
      removed.push(type);
      remove(type, fn, opts);
    }) as typeof window.removeEventListener;
    try {
      await render();
      await act(async () => textarea().focus());
      expect(added.filter((t) => t === "pointerdown")).toHaveLength(1);
      await act(async () => root.unmount());
      expect(removed.filter((t) => t === "pointerdown")).toHaveLength(1);
      expect(removed.filter((t) => t === "keyup")).toHaveLength(1);
    } finally {
      window.addEventListener = add;
      window.removeEventListener = remove;
      root = createRoot(container);
    }
  });

  it("초점이 작성칸 안 다른 칸으로 옮겨 가면 96px 그대로, 작성칸 밖으로 나가면 2줄", async () => {
    await render({ composerTop: <select aria-label="기록할 곳"><option>정부지원금</option></select> });
    const el = textarea();
    const select = container.querySelector('select[aria-label="기록할 곳"]') as HTMLSelectElement;
    await act(async () => el.focus());
    await act(async () => select.focus());
    expect(el.classList.contains("min-h-[96px]")).toBe(true);
    await act(async () => select.blur());
    expect(el.classList.contains("min-h-[96px]")).toBe(false);
  });

  it("글이 길어지면 글 높이만큼 커지고, 비우면 다시 2줄 높이로 돌아간다", async () => {
    await render();
    fakeScrollHeight = 150;
    await typeInto(textarea(), "첫 줄\n둘째 줄\n셋째 줄\n넷째 줄\n다섯째 줄");
    expect(textarea().style.height).toBe("150px");

    // 빈 칸의 글 높이는 2줄(rows=2) 높이다 — 고정 96px 이 없으니 그대로 2줄로 줄어든다.
    fakeScrollHeight = 58;
    await typeInto(textarea(), "");
    expect(textarea().style.height).toBe("58px");
  });

  it("누른 채 글을 쳐도 높이가 96px 쪽으로 굳지 않는다 — 초점을 빼면 다시 2줄", async () => {
    await render();
    const el = textarea();
    // 실제 브라우저: 누른 상태(min-h-[96px])에서 height:auto 로 재면 scrollHeight 가 최소 높이(94)로 나온다.
    // 재는 동안 최소 높이를 끄면(인라인 min-height 0) 글 높이(58)가 나온다.
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return this.style.minHeight === "0px" ? 58 : 94;
      },
    });
    await typeInto(el, "한");
    expect(el.style.height).toBe("58px");
    // 잰 뒤에는 CSS 최소 높이(누른 동안 96px)가 다시 걸리게 인라인 값을 남기지 않는다.
    expect(el.style.minHeight).toBe("");
  });

  it("숨은 칸(잴 수 없어 높이 0)에서는 인라인 높이를 비워 0px 로 찌그러지지 않는다", async () => {
    await render();
    fakeScrollHeight = 150;
    await typeInto(textarea(), "첫 줄\n둘째 줄\n셋째 줄");
    expect(textarea().style.height).toBe("150px");
    fakeScrollHeight = 0;
    await typeInto(textarea(), "숨은 동안 되살린 글");
    expect(textarea().style.height).toBe("");
  });
});

describe("작성칸이 목록 자리를 뺏지 않기", () => {
  it("앱이 끼운 칸은 자리가 모자라면 스스로 스크롤된다", async () => {
    await render({ composerExtra: <p>통화 예약 칸</p> });
    const extra = container.querySelector("[data-history-composer-extra]") as HTMLDivElement;
    expect(extra?.textContent).toBe("통화 예약 칸");
    expect(extra.classList.contains("min-h-0")).toBe(true);
    expect(extra.classList.contains("overflow-y-auto")).toBe(true);
    const composer = container.querySelector("[data-history-composer]") as HTMLDivElement;
    expect(composer.contains(extra)).toBe(true);
    expect(composer.classList.contains("min-h-0")).toBe(true);
    expect(composer.classList.contains("flex-col")).toBe(true);
    // 앱 칸을 다 줄여도 모자라면(낮은 화면·긴 글·이미지) 작성칸 전체가 스크롤된다 — 「등록」이 창 밖으로 잘리지 않게.
    expect(composer.classList.contains("overflow-y-auto")).toBe(true);
    // 입력칸 줄은 줄어들지 않는다 — 줄어드는 것은 앱이 끼운 칸뿐이다.
    expect((textarea().parentElement as HTMLDivElement).classList.contains("shrink-0")).toBe(true);
  });

  it("목록 최소 높이를 넘기면 목록에 걸고, 안 넘기면 걸지 않는다", async () => {
    await render({ listMinHeight: "min(320px, 40vh)" });
    expect(list().style.minHeight).toBe("min(320px, 40vh)");

    await render({});
    expect(list().style.minHeight).toBe("");
  });
});
