// @vitest-environment jsdom
import { act } from "react";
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
    expect(el.classList.contains("focus:min-h-[96px]")).toBe(true);
    expect(el.classList.contains("max-h-[min(320px,35vh)]")).toBe(true);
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
    // 실제 브라우저: 누른 상태(focus:min-h-[96px])에서 height:auto 로 재면 scrollHeight 가 최소 높이(94)로 나온다.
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
