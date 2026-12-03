// @vitest-environment jsdom
import { act, useEffect, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { dialogBoxOffset, useHistoryTabDialog } from "./history-tab-dialog";

// 탭 안 WEDLY 창 훅(NO.847 S9) — 작은 시험용 부품에 훅을 붙여 진짜 DOM 에서 확인한다.

type DialogApi = ReturnType<typeof useHistoryTabDialog>;
type ConfirmOpts = Parameters<DialogApi["confirm"]>[1];
type AlertOpts = Parameters<DialogApi["alert"]>[1];
type ParentKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => void;
type DocumentKeyDown = (e: KeyboardEvent) => void;
/** 아직 답이 안 왔으면 null. */
type Answer = { value: boolean | null };

const DELETE_MESSAGE = "「정부지원금」 히스토리에서 지웁니다. 지운 기록은 되돌릴 수 없습니다.";

function Harness({ onApi, onParentKeyDown }: { onApi: (api: DialogApi) => void; onParentKeyDown?: ParentKeyDown }) {
  const api = useHistoryTabDialog();
  // 그릴 때마다 받은 값을 남겨, 함수 참조가 그대로인지 본다.
  useEffect(() => {
    onApi(api);
  });
  return (
    <div className="relative" onKeyDown={onParentKeyDown}>
      {api.element}
    </div>
  );
}

let container: HTMLDivElement;
let root: Root;
const apis: DialogApi[] = [];
const record = (api: DialogApi) => {
  apis.push(api);
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  apis.length = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

/** 없으면 시험을 바로 실패시켜, 어디서 막혔는지 이름으로 알려 준다. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} 을(를) 화면에서 찾지 못했습니다`);
  return value;
}
const latest = () => must(apis[apis.length - 1], "훅이 돌려준 값");
const mount = async (onParentKeyDown?: ParentKeyDown) => {
  await act(async () => {
    root.render(<Harness onApi={record} onParentKeyDown={onParentKeyDown} />);
  });
};
/** confirm 을 부르고, 답이 오면 Answer 에 남긴다. */
const ask = async (message: string, opts?: ConfirmOpts): Promise<Answer> => {
  const answer: Answer = { value: null };
  await act(async () => {
    void latest()
      .confirm(message, opts)
      .then((value) => {
        answer.value = value;
      });
  });
  return answer;
};
const notify = async (message: string, opts?: AlertOpts) => {
  await act(async () => {
    latest().alert(message, opts);
  });
};

const q = (selector: string) => container.querySelector(selector);
const overlay = () => must(q("[data-history-dialog]"), "덮개") as HTMLElement;
const box = () => must(q('[role="dialog"]'), "창 상자") as HTMLElement;
const dialogCount = () => container.querySelectorAll('[role="dialog"]').length;
const textById = (id: string | null, what: string) =>
  must(id === null ? null : document.getElementById(id), what).textContent;
/** 열린 창의 제목·안내 글·단추 글. */
const shown = () => {
  const b = box();
  return {
    title: textById(b.getAttribute("aria-labelledby"), "제목"),
    message: textById(b.getAttribute("aria-describedby"), "안내 글"),
    buttons: [...b.querySelectorAll("button")].map((button) => button.textContent),
  };
};
const buttonOf = (label: string) =>
  must([...box().querySelectorAll("button")].find((button) => button.textContent === label), `「${label}」 단추`);

const click = async (el: Element) => {
  await act(async () => {
    (el as HTMLElement).click();
  });
};
const mouseDown = async (el: Element) => {
  await act(async () => {
    el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  });
};
const press = async (el: Element, key: string) => {
  await act(async () => {
    el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
};

describe("useHistoryTabDialog — 확인 창(confirm)", () => {
  it("열린 창이 없으면 element 는 null 이고 화면에 아무것도 없다", async () => {
    await mount();

    expect(latest().element).toBeNull();
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("opts 를 주면 그 제목·확인 단추 글과 안내 글이, 취소 단추와 함께 보인다", async () => {
    await mount();

    await ask(DELETE_MESSAGE, { title: "이 기록을 지울까요?", danger: true, confirmLabel: "지우기" });

    expect(shown()).toEqual({
      title: "이 기록을 지울까요?",
      message: DELETE_MESSAGE,
      buttons: ["취소", "지우기"],
    });
  });

  it("opts 를 안 주면 제목도 확인 단추 글도 「확인」이다", async () => {
    await mount();

    await ask("계속할까요?");

    expect(shown()).toEqual({ title: "확인", message: "계속할까요?", buttons: ["취소", "확인"] });
  });

  it("확인 단추를 누르면 true 로 끝나고 창이 사라진다", async () => {
    await mount();
    const answer = await ask("지울까요?", { confirmLabel: "지우기" });
    expect(answer.value).toBeNull();

    await click(buttonOf("지우기"));

    expect(answer.value).toBe(true);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("취소 단추를 누르면 false 로 끝나고 창이 사라진다", async () => {
    await mount();
    const answer = await ask("지울까요?");

    await click(buttonOf("취소"));

    expect(answer.value).toBe(false);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("덮개(상자 바깥)를 누르면 false 로 끝나고 창이 사라진다", async () => {
    await mount();
    const answer = await ask("지울까요?");

    await click(overlay());

    expect(answer.value).toBe(false);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("Escape 키를 누르면 false 로 끝나고 창이 사라진다", async () => {
    await mount();
    const answer = await ask("지울까요?");

    await press(must(document.activeElement, "초점 칸"), "Escape");

    expect(answer.value).toBe(false);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("초점이 상자 안 글로 옮겨 가 있어도 Escape 로 닫힌다 — 상자가 초점을 받을 수 있다", async () => {
    await mount();
    const answer = await ask("지울까요?");
    expect(box().tabIndex).toBe(-1);

    await press(must(q("[role='dialog'] p"), "안내 글 칸"), "Escape");

    expect(answer.value).toBe(false);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("Escape 말고 다른 키는 창을 닫지 않는다", async () => {
    await mount();
    const answer = await ask("지울까요?");

    await press(must(document.activeElement, "초점 칸"), "a");

    expect(answer.value).toBeNull();
    expect(dialogCount()).toBe(1);
  });

  it("상자 안(제목·안내 글·빈 곳)을 눌러도 닫히지 않고 답도 안 나온다", async () => {
    await mount();
    const answer = await ask("지울까요?", { title: "이 기록을 지울까요?" });

    await click(box());
    await click(must(q("[role='dialog'] p"), "안내 글 칸"));
    await click(must(document.getElementById(must(box().getAttribute("aria-labelledby"), "aria-labelledby")), "제목 칸"));

    expect(answer.value).toBeNull();
    expect(dialogCount()).toBe(1);
  });

  it("상자 안에서 누른 채 끌어 덮개 위에서 놓아도(글 고르기) 닫히지 않는다 — 덮개에서 시작한 누름만 닫는다", async () => {
    await mount();
    const answer = await ask("지울까요?");

    await mouseDown(box());
    await click(overlay());
    expect(answer.value).toBeNull();
    expect(dialogCount()).toBe(1);

    await mouseDown(overlay());
    await click(overlay());
    expect(answer.value).toBe(false);
    expect(q("[data-history-dialog]")).toBeNull();
  });
});

describe("useHistoryTabDialog — 창 모양·초점", () => {
  it("덮개·상자·제목·안내 글·단추 줄에 시안의 클래스가 붙는다", async () => {
    await mount();
    await ask("지울까요?", { title: "제목", danger: true, confirmLabel: "지우기" });

    const classesOf = (el: Element) => [...el.classList];
    const b = box();
    const title = must(document.getElementById(must(b.getAttribute("aria-labelledby"), "aria-labelledby")), "제목 칸");
    const message = must(document.getElementById(must(b.getAttribute("aria-describedby"), "aria-describedby")), "안내 글 칸");
    const row = must(b.querySelector("button")?.parentElement, "단추 줄");

    expect(overlay().getAttribute("data-history-dialog")).toBe("");
    expect(classesOf(overlay())).toEqual(
      expect.arrayContaining(["absolute", "inset-0", "flex", "items-center", "justify-center", "p-4", "bg-wedly-navy/25", "z-[130]"]),
    );
    expect(classesOf(b)).toEqual(
      expect.arrayContaining(["w-full", "max-w-[320px]", "rounded-[14px]", "bg-white", "p-4", "shadow-xl", "animate-modal-in"]),
    );
    expect(classesOf(title)).toEqual(expect.arrayContaining(["font-bold", "text-[13px]", "text-wedly-t1"]));
    expect(classesOf(message)).toEqual(
      expect.arrayContaining(["mt-1.5", "text-[12px]", "text-wedly-t2", "whitespace-pre-line", "break-keep", "select-text"]),
    );
    expect(classesOf(row)).toEqual(expect.arrayContaining(["mt-3", "flex", "justify-end", "gap-1.5"]));
  });

  it("상자는 role=dialog·aria-modal 이고 제목·안내 글을 가리키며, 단추는 모두 type=button 이다", async () => {
    await mount();
    await ask("지울까요?", { title: "이 기록을 지울까요?" });

    const b = box();
    expect(b.getAttribute("aria-modal")).toBe("true");
    expect(b.getAttribute("aria-labelledby")).not.toBe(b.getAttribute("aria-describedby"));
    expect(shown().title).toBe("이 기록을 지울까요?");
    expect(shown().message).toBe("지울까요?");
    expect([...b.querySelectorAll("button")].map((button) => button.getAttribute("type"))).toEqual(["button", "button"]);
  });

  it("안내 글의 줄바꿈은 그대로 보이게 whitespace-pre-line 이고 글자는 한 글자도 바뀌지 않는다", async () => {
    await mount();
    await ask("첫 줄\n둘째 줄");

    expect(shown().message).toBe("첫 줄\n둘째 줄");
  });

  it("danger 면 확인 단추는 bg-wedly-red, 아니면 bg-wedly-accent 이고 취소 단추는 테두리 단추다", async () => {
    await mount();

    await ask("지울까요?", { danger: true, confirmLabel: "지우기" });
    const dangerConfirm = [...buttonOf("지우기").classList];
    const cancelOfDanger = [...buttonOf("취소").classList];
    await click(buttonOf("취소"));

    await ask("계속할까요?");
    const plainConfirm = [...buttonOf("확인").classList];

    expect(dangerConfirm).toEqual(
      expect.arrayContaining(["bg-wedly-red", "text-white", "hover:brightness-110", "rounded-lg", "px-3", "py-[7px]", "text-[12px]", "font-semibold"]),
    );
    expect(dangerConfirm.includes("bg-wedly-accent")).toBe(false);
    expect(plainConfirm).toEqual(expect.arrayContaining(["bg-wedly-accent", "text-white", "hover:brightness-110"]));
    expect(plainConfirm.includes("bg-wedly-red")).toBe(false);
    expect(cancelOfDanger).toEqual(
      expect.arrayContaining(["border", "border-wedly-bd", "bg-white", "text-wedly-t1", "hover:bg-wedly-bg-gray", "rounded-lg", "px-3", "py-[7px]"]),
    );
  });

  it("창이 열리면 danger confirm 은 「취소」 단추에, 그 밖의 confirm 은 확인 단추에 초점이 간다", async () => {
    await mount();

    await ask("지울까요?", { danger: true, confirmLabel: "지우기" });
    expect(document.activeElement).toBe(buttonOf("취소"));
    await click(buttonOf("취소"));

    await ask("계속할까요?");
    expect(document.activeElement).toBe(buttonOf("확인"));
  });

  it("danger 가 아닌데 확인 단추 글을 바꿔도 초점은 확인 단추에 간다", async () => {
    await mount();

    await ask("보낼까요?", { confirmLabel: "보내기" });

    expect(document.activeElement).toBe(buttonOf("보내기"));
  });
});

describe("useHistoryTabDialog — 안내 창(alert)", () => {
  it("제목을 안 주면 「알림」, 단추는 「확인」 하나이며, 누르면 닫힌다", async () => {
    await mount();

    await notify("저장했습니다.");

    expect(shown()).toEqual({ title: "알림", message: "저장했습니다.", buttons: ["확인"] });
    expect(buttonOf("확인").classList.contains("bg-wedly-accent")).toBe(true);
    expect(document.activeElement).toBe(buttonOf("확인"));

    await click(buttonOf("확인"));
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("제목을 주면 그 제목이 보인다", async () => {
    await mount();

    await notify("위 단추에서 고칠 곳을 먼저 골라 주세요.", { title: "두 곳에 함께 있는 기록입니다" });

    expect(shown().title).toBe("두 곳에 함께 있는 기록입니다");
    expect(shown().buttons).toEqual(["확인"]);
  });

  it("덮개를 누르거나 Escape 를 눌러도 닫힌다", async () => {
    await mount();

    await notify("첫째");
    await click(overlay());
    expect(q("[data-history-dialog]")).toBeNull();

    await notify("둘째");
    await press(must(document.activeElement, "초점 칸"), "Escape");
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("상자 안을 눌러도 닫히지 않는다", async () => {
    await mount();
    await notify("저장했습니다.");

    await click(box());

    expect(dialogCount()).toBe(1);
  });
});

describe("useHistoryTabDialog — 줄 세우기·정리", () => {
  it("창이 열린 채 두 번째 요청이 오면 첫 창이 닫힌 뒤에 두 번째 창이 뜬다", async () => {
    await mount();
    const first = await ask("첫째 글", { title: "첫째", danger: true, confirmLabel: "지우기" });
    const second = await ask("둘째 글", { title: "둘째" });

    // 한 번에 창 하나 — 둘째는 줄 서서 기다린다.
    expect(dialogCount()).toBe(1);
    expect(shown().title).toBe("첫째");
    expect(second.value).toBeNull();

    await click(buttonOf("지우기"));
    expect(first.value).toBe(true);
    expect(dialogCount()).toBe(1);
    expect(shown()).toEqual({ title: "둘째", message: "둘째 글", buttons: ["취소", "확인"] });
    // 다음 창이 뜰 때도 그 창의 규칙대로 초점이 간다.
    expect(document.activeElement).toBe(buttonOf("확인"));
    expect(second.value).toBeNull();

    await click(buttonOf("취소"));
    expect(second.value).toBe(false);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("confirm·alert 가 섞여도 들어온 순서대로 하나씩 뜬다", async () => {
    await mount();
    const first = await ask("첫째 글", { title: "첫째" });
    await notify("둘째 글", { title: "둘째" });
    const third = await ask("셋째 글", { title: "셋째" });

    const order: (string | null)[] = [];
    for (let step = 0; step < 3; step += 1) {
      order.push(shown().title);
      await click(buttonOf("확인"));
    }

    expect(order).toEqual(["첫째", "둘째", "셋째"]);
    expect([first.value, third.value]).toEqual([true, true]);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("줄 선 창이 있어도 앞 창을 덮개·Escape 로 닫으면 다음 창이 뜬다", async () => {
    await mount();
    const first = await ask("첫째 글", { title: "첫째" });
    const second = await ask("둘째 글", { title: "둘째" });

    await press(must(document.activeElement, "초점 칸"), "Escape");
    expect(first.value).toBe(false);
    expect(shown().title).toBe("둘째");

    await click(overlay());
    expect(second.value).toBe(false);
    expect(q("[data-history-dialog]")).toBeNull();
  });

  it("부품이 사라지면 답 안 한 confirm 이 줄 선 것까지 모두 false 로 끝난다", async () => {
    await mount();
    const open = await ask("열린 글", { title: "열린" });
    const waiting = await ask("기다리는 글", { title: "기다리는" });
    expect([open.value, waiting.value]).toEqual([null, null]);

    await act(async () => root.unmount());

    expect([open.value, waiting.value]).toEqual([false, false]);
  });

  it("부품이 사라진 뒤에 들어온 confirm 도 멈춰 있지 않고 바로 false 로 끝난다", async () => {
    await mount();
    const { confirm } = latest();
    await act(async () => root.unmount());

    const answer: Answer = { value: null };
    await act(async () => {
      void confirm("늦은 글").then((value) => {
        answer.value = value;
      });
    });

    expect(answer.value).toBe(false);
  });

  it("이미 답한 confirm 은 부품이 사라져도 처음 답 그대로다", async () => {
    await mount();
    const answer = await ask("지울까요?");
    await click(buttonOf("확인"));

    await act(async () => root.unmount());

    expect(answer.value).toBe(true);
  });

  it("confirm·alert 는 창이 열리고 닫혀 다시 그려져도 같은 참조다", async () => {
    await mount();
    const first = latest();

    await ask("지울까요?");
    await click(buttonOf("취소"));

    expect(latest()).not.toBe(first);
    expect(latest().confirm).toBe(first.confirm);
    expect(latest().alert).toBe(first.alert);
  });
});

describe("useHistoryTabDialog — 브라우저 기본 창·Escape 퍼짐", () => {
  it("창이 열린 동안에도 닫은 뒤에도 window.confirm·window.alert 를 한 번도 부르지 않는다", async () => {
    const windowConfirm = vi.spyOn(window, "confirm").mockImplementation(() => true);
    const windowAlert = vi.spyOn(window, "alert").mockImplementation(() => {});
    await mount();

    await ask("지울까요?", { danger: true });
    await click(buttonOf("취소"));
    await ask("계속할까요?");
    await click(buttonOf("확인"));
    await notify("저장했습니다.");
    await click(buttonOf("확인"));

    expect(windowConfirm).toHaveBeenCalledTimes(0);
    expect(windowAlert).toHaveBeenCalledTimes(0);
  });

  it("Escape 는 상자 밖 부모의 keydown 처리기에도, 문서 쪽 처리기에도 가지 않는다", async () => {
    const parentKeyDown = vi.fn<ParentKeyDown>();
    const documentKeyDown = vi.fn<DocumentKeyDown>();
    document.addEventListener("keydown", documentKeyDown);
    try {
      await mount(parentKeyDown);
      const answer = await ask("지울까요?");

      await press(must(document.activeElement, "초점 칸"), "Escape");

      expect(answer.value).toBe(false);
      expect(parentKeyDown).toHaveBeenCalledTimes(0);
      expect(documentKeyDown).toHaveBeenCalledTimes(0);
    } finally {
      document.removeEventListener("keydown", documentKeyDown);
    }
  });

  it("열린 창이 없을 때의 Escape 는 막지 않아 부모·문서 처리기까지 간다", async () => {
    const parentKeyDown = vi.fn<ParentKeyDown>();
    const documentKeyDown = vi.fn<DocumentKeyDown>();
    document.addEventListener("keydown", documentKeyDown);
    try {
      await mount(parentKeyDown);

      await press(container.firstElementChild ?? container, "Escape");

      expect(parentKeyDown).toHaveBeenCalledTimes(1);
      expect(documentKeyDown).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener("keydown", documentKeyDown);
    }
  });
});

describe("dialogBoxOffset — 상자 자리 계산(NO.847 S9b)", () => {
  // 덮개는 6000px 로 길고 위로 3000px 지나가 있으며, 화면 0~800 만 보인다.
  const scrolled = { overlayTop: -3000, overlayHeight: 6000, boxHeight: 150, visibleTop: 0, visibleBottom: 800 };

  it("덮개 전체가 보이면 null — 위아래 끝이 딱 맞아도 null", () => {
    const whole = { overlayTop: 100, overlayHeight: 500, boxHeight: 150 };

    expect(dialogBoxOffset({ ...whole, visibleTop: 0, visibleBottom: 800 })).toBeNull();
    expect(dialogBoxOffset({ ...whole, visibleTop: 100, visibleBottom: 600 })).toBeNull();
  });

  it("보이는 띠 높이가 0 이하이면 null", () => {
    expect(dialogBoxOffset({ ...scrolled, visibleTop: 400, visibleBottom: 400 })).toBeNull();
    expect(dialogBoxOffset({ ...scrolled, visibleTop: 500, visibleBottom: 400 })).toBeNull();
  });

  it("덮개의 중간만 보이면 보이는 띠 가운데에 오는 거리를 돌려준다", () => {
    expect(dialogBoxOffset(scrolled)).toBe(3325);
  });

  it("띠가 덮개 아래 끝에 걸리면 아래 여백 16px 을 남기는 자리에서 멈춘다", () => {
    expect(dialogBoxOffset({ ...scrolled, overlayTop: -5900 })).toBe(6000 - 150 - 16);
  });

  it("띠가 덮개 위 끝에 걸리면 위 여백 16 에서 멈춘다", () => {
    expect(dialogBoxOffset({ ...scrolled, overlayTop: 700 })).toBe(16);
  });

  it("상자가 덮개보다 크면 16", () => {
    expect(dialogBoxOffset({ ...scrolled, overlayTop: -50, overlayHeight: 100 })).toBe(16);
  });

  it("소수가 나오면 반올림한 정수를 돌려준다", () => {
    expect(dialogBoxOffset({ ...scrolled, overlayTop: -3000.7 })).toBe(3326);
    expect(dialogBoxOffset({ ...scrolled, overlayTop: -3000.2 })).toBe(3325);
  });
});

describe("useHistoryTabDialog — 상자를 지금 보이는 곳에(NO.847 S9b)", () => {
  /** jsdom 은 배치를 계산하지 않아 가짜 값을 준다. 값을 바꾸면 다음에 잴 때 반영된다. */
  type Layout = {
    scrollerTop: number;
    scrollerHeight: number;
    overlayTop: number;
    overlayHeight: number;
    boxHeight: number;
  };
  // 좁은 상세창: 바깥 칸은 화면 100~700 이고, 탭(덮개)은 6000px 로 늘어 위로 2900px 지나가 있다.
  // 이때 상자 위 끝은 덮개에서 3225px, marginTop 은 여백 16 을 뺀 3209px.
  const narrowLayout = (): Layout => ({
    scrollerTop: 100,
    scrollerHeight: 600,
    overlayTop: -2900,
    overlayHeight: 6000,
    boxHeight: 150,
  });
  const rectOf = (top: number, height: number): DOMRect => ({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 320,
    width: 320,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
  const fakeRects = (layout: Layout) => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute("data-scroller")) return rectOf(layout.scrollerTop, layout.scrollerHeight);
      if (this.hasAttribute("data-history-dialog")) return rectOf(layout.overlayTop, layout.overlayHeight);
      if (this.getAttribute("role") === "dialog") return rectOf(0, layout.boxHeight);
      return rectOf(0, 0);
    });
  };
  const runFramesNow = () =>
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      callback(0);
      return 1;
    });
  const mountInScroller = async () => {
    await act(async () => {
      root.render(
        <div data-scroller="" style={{ overflowY: "auto" }}>
          <Harness onApi={record} />
        </div>,
      );
    });
  };
  const scroller = () => must(q("[data-scroller]"), "바깥 스크롤 칸");
  const fire = async (target: EventTarget, type: "scroll" | "resize") => {
    await act(async () => {
      target.dispatchEvent(new Event(type));
    });
  };
  const alignment = () => ["items-center", "items-start"].filter((name) => overlay().classList.contains(name));
  const captureOf = (options: unknown) =>
    options === true || (typeof options === "object" && options !== null && "capture" in options && options.capture === true);
  const listenerCalls = (calls: readonly (readonly unknown[])[], type: string) =>
    calls.filter(([name]) => name === type).map(([, listener, options]) => ({ listener, options }));
  /** 창을 열었다가 end 로 끝내고, 그 사이 붙이고 뗀 scroll·resize 듣기를 모아 준다. */
  const listenersAround = async (end: () => Promise<void>) => {
    const documentAdd = vi.spyOn(document, "addEventListener");
    const documentRemove = vi.spyOn(document, "removeEventListener");
    const windowAdd = vi.spyOn(window, "addEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    await mount();
    await ask("지울까요?");
    await end();
    return {
      scrollAdded: listenerCalls(documentAdd.mock.calls, "scroll"),
      scrollRemoved: listenerCalls(documentRemove.mock.calls, "scroll"),
      resizeAdded: listenerCalls(windowAdd.mock.calls, "resize"),
      resizeRemoved: listenerCalls(windowRemove.mock.calls, "resize"),
    };
  };
  const expectAllRemoved = (seen: Awaited<ReturnType<typeof listenersAround>>) => {
    expect(seen.scrollAdded.map((call) => call.options)).toEqual([{ capture: true, passive: true }]);
    expect(seen.scrollRemoved.map((call) => captureOf(call.options))).toEqual([true]);
    expect(seen.scrollRemoved[0]?.listener).toBe(seen.scrollAdded[0]?.listener);
    expect(seen.resizeAdded.map((call) => captureOf(call.options))).toEqual([false]);
    expect(seen.resizeRemoved.map((call) => captureOf(call.options))).toEqual([false]);
    expect(seen.resizeRemoved[0]?.listener).toBe(seen.resizeAdded[0]?.listener);
  };

  beforeEach(() => {
    vi.stubGlobal("innerHeight", 800);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("바깥이 스크롤되는 긴 탭에서는 덮개를 위 정렬로 바꾸고 상자를 보이는 곳 가운데로 내린다", async () => {
    fakeRects(narrowLayout());
    await mountInScroller();

    await ask("지울까요?");

    expect(alignment()).toEqual(["items-start"]);
    expect(box().style.marginTop).toBe("3209px");
  });

  it("바깥 칸이 화면보다 크면 보이는 띠는 화면(0~innerHeight)까지만이다", async () => {
    fakeRects({ ...narrowLayout(), scrollerTop: -50, scrollerHeight: 2000, overlayTop: -1900 });
    await mountInScroller();

    await ask("지울까요?");

    expect(box().style.marginTop).toBe("2209px");
  });

  it("덮개 전체가 보이면(넓은 상세창) 가운데 정렬 그대로이고 상자에 style 을 주지 않는다", async () => {
    fakeRects({ ...narrowLayout(), overlayTop: 100, overlayHeight: 600 });
    await mountInScroller();

    await ask("지울까요?");

    expect(alignment()).toEqual(["items-center"]);
    expect(box().getAttribute("style")).toBeNull();
  });

  it("열린 동안 scroll·resize 가 오면 상자 자리를 다시 잰다", async () => {
    runFramesNow();
    const layout = narrowLayout();
    fakeRects(layout);
    await mountInScroller();
    await ask("지울까요?");

    layout.scrollerTop = 300;
    layout.scrollerHeight = 400;
    await fire(document, "scroll");
    expect(box().style.marginTop).toBe("3309px");

    vi.stubGlobal("innerHeight", 500);
    await fire(window, "resize");
    expect(box().style.marginTop).toBe("3209px");
  });

  it("바깥 칸에서 난(위로 번지지 않는) scroll 도 잡고, 덮개가 다 보이게 되면 가운데 정렬로 돌아온다", async () => {
    runFramesNow();
    const layout = narrowLayout();
    fakeRects(layout);
    await mountInScroller();
    await ask("지울까요?");

    layout.overlayTop = 100;
    layout.overlayHeight = 600;
    await fire(scroller(), "scroll");

    expect(alignment()).toEqual(["items-center"]);
    expect(box().style.marginTop).toBe("");
  });

  it("한 프레임에 scroll·resize 가 여러 번 와도 한 번만 예약하고, 그 프레임 뒤에는 다시 예약한다", async () => {
    const frames: FrameRequestCallback[] = [];
    const requestFrame = vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
    const layout = narrowLayout();
    fakeRects(layout);
    await mountInScroller();
    await ask("지울까요?");

    layout.scrollerTop = 300;
    layout.scrollerHeight = 400;
    await fire(document, "scroll");
    await fire(document, "scroll");
    await fire(window, "resize");
    expect(requestFrame).toHaveBeenCalledTimes(1);
    expect(box().style.marginTop).toBe("3209px");

    await act(async () => {
      must(frames[0], "예약한 프레임")(0);
    });
    expect(box().style.marginTop).toBe("3309px");

    await fire(document, "scroll");
    expect(requestFrame).toHaveBeenCalledTimes(2);
  });

  it("프레임을 예약해 둔 채 창을 닫으면 그 프레임을 취소한다", async () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(() => 7);
    const cancelFrame = vi.spyOn(window, "cancelAnimationFrame");
    await mount();
    await ask("지울까요?");
    await fire(document, "scroll");

    await click(buttonOf("취소"));

    expect(cancelFrame.mock.calls).toEqual([[7]]);
  });

  it("창을 닫으면 document 의 scroll 듣기와 window 의 resize 듣기가 같은 함수·같은 capture 로 빠진다", async () => {
    const seen = await listenersAround(() => click(buttonOf("취소")));

    expectAllRemoved(seen);
  });

  it("창이 열린 채 부품이 사라져도 scroll·resize 듣기가 빠진다", async () => {
    const seen = await listenersAround(async () => {
      await act(async () => root.unmount());
    });

    expectAllRemoved(seen);
  });

  it("배치를 잴 수 없는 기본 jsdom 에서는 상자에 style 이 없고 덮개는 가운데 정렬이다", async () => {
    await mount();

    await ask("지울까요?");

    expect(box().getAttribute("style")).toBeNull();
    expect(alignment()).toEqual(["items-center"]);
  });
});
