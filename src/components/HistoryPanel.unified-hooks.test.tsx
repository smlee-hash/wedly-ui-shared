// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { HistoryPanel, type HistoryAdapter } from "./HistoryPanel";
import type { UnifiedComment } from "../unified/history-core";

// 「합친 히스토리」가 HistoryPanel 에 끼워 쓰는 선택 속성 여덟 개와 삭제 확인 단추 글(NO.847 S2).
// 진짜 HistoryPanel 을 jsdom 에 그린다. 확인·알림 창은 가짜 함수로 받아 브라우저 창을 띄우지 않는다.
// 새 속성을 안 넘기는 지금 쓰임이 그대로인지(보호선)도 함께 확인한다.

type Props = Partial<ComponentProps<typeof HistoryPanel>>;
type ConfirmDialog = NonNullable<Props["confirmDialog"]>;
type AlertDialog = NonNullable<Props["alertDialog"]>;
type BeforeModify = NonNullable<Props["beforeModify"]>;
type DeleteConfirm = NonNullable<Props["deleteConfirm"]>;
type CanModifyItem = NonNullable<Props["canModifyItem"]>;
type ItemBadges = NonNullable<Props["itemBadges"]>;

const iso = (i: number) => new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString();
/** 내 기록(현재 사용자 "나", 같은 앱 출처) — 고치고 지울 수 있다. */
const MINE: UnifiedComment = { id: "m1", name: "나", text: "내가 쓴 기록", createdAt: iso(1), source: "hive" };
/** 동료 기록 — 관리자가 아니면 고치고 지울 수 없다. */
const OTHER: UnifiedComment = { id: "o1", name: "배보라", text: "동료가 쓴 기록", createdAt: iso(2), source: "hive" };
/** 다른 앱(erp)에서 온 기록 — 출처 딱지가 붙는다. */
const FOREIGN: UnifiedComment = { id: "f1", name: "배보라", text: "다른 앱에서 온 기록", createdAt: iso(3), source: "erp" };

/** 서버 흉내 — 목록을 그대로 돌려주고, 삭제는 그 기록만 빼서 돌려준다. */
function makeServer(initial: UnifiedComment[]) {
  const fetch = vi.fn(async () => ({ comments: [...initial] }));
  const create = vi.fn(async () => [...initial]);
  const edit = vi.fn(async () => [...initial]);
  const remove = vi.fn(async ({ commentId }: { commentId: string }) => initial.filter((c) => c.id !== commentId));
  const adapter: HistoryAdapter = { fetch, create, edit, remove };
  return { adapter, fetch, remove };
}

let container: HTMLDivElement;
let root: Root;
let confirmDialog: Mock<ConfirmDialog>;
let alertDialog: Mock<AlertDialog>;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  confirmDialog = vi.fn<ConfirmDialog>(async () => true);
  alertDialog = vi.fn<AlertDialog>();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const settle = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const render = async (adapter: HistoryAdapter, props: Props = {}) => {
  await act(async () => {
    root.render(
      <HistoryPanel
        adapter={adapter}
        currentUserName="나"
        confirmDialog={confirmDialog}
        alertDialog={alertDialog}
        {...props}
      />,
    );
  });
  await settle(0);
};

/** 없으면 시험을 바로 실패시켜, 어디서 막혔는지 이름으로 알려 준다. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} 을(를) 화면에서 찾지 못했습니다`);
  return value;
}
const q = (selector: string) => container.querySelector(selector);
const qAll = (selector: string, scope: ParentNode = container) => [...scope.querySelectorAll(selector)];
const items = () => qAll("div").filter((d) => d.className.includes("group/comment"));
const itemOf = (text: string) => must(items().find((i) => i.textContent?.includes(text)), `기록「${text}」`);
const nameSpanOf = (item: Element, name: string) =>
  must(qAll("span", item).find((s) => s.className.includes("font-medium") && s.textContent === name), `이름 ${name}`);
const sourceBadgeOf = (item: Element) =>
  must(qAll("span[title]", item).find((s) => s.getAttribute("title")?.includes("에서 작성된 기록입니다")), "출처 딱지");
const EDIT = 'button[aria-label="히스토리 수정"]';
const DELETE = 'button[aria-label="히스토리 삭제"]';
const click = async (el: Element | null | undefined, what: string) => {
  const target = must(el, what) as HTMLElement;
  await act(async () => {
    target.click();
  });
  await settle(0);
};
const composerTextarea = () => must(q("textarea"), "작성칸 입력칸") as HTMLTextAreaElement;

describe("HistoryPanel — 합친 히스토리용 선택 속성", () => {
  it("itemBadges 결과가 각 기록의 이름 바로 뒤, 출처 딱지보다 앞에 보인다", async () => {
    const s = makeServer([OTHER, FOREIGN]);
    const itemBadges: ItemBadges = (c) => <span>분야:{c.id}</span>;
    await render(s.adapter, { itemBadges });

    for (const c of [OTHER, FOREIGN]) {
      const item = itemOf(c.text);
      const wrap = must(item.querySelector("[data-history-badges]"), `${c.id} 의 딱지 묶음`);
      expect(nameSpanOf(item, c.name).nextElementSibling).toBe(wrap);
      expect(wrap.textContent).toBe(`분야:${c.id}`);
      expect(wrap.className).toBe("inline-flex items-center gap-1");
    }

    // 출처 딱지가 있는 기록은 문서 순서가 이름 → 분야 딱지 → 출처 딱지다.
    const foreignItem = itemOf(FOREIGN.text);
    const wrap = must(foreignItem.querySelector("[data-history-badges]"), "딱지 묶음");
    const source = sourceBadgeOf(foreignItem);
    expect(wrap.compareDocumentPosition(source)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(wrap.nextElementSibling).toBe(source);
  });

  it("itemBadges 가 null·undefined 를 주는 기록에는 data-history-badges 요소가 없다", async () => {
    const s = makeServer([MINE, OTHER, FOREIGN]);
    const itemBadges: ItemBadges = (c) => {
      if (c.id === MINE.id) return null;
      if (c.id === OTHER.id) return undefined;
      return <span>영업</span>;
    };
    await render(s.adapter, { itemBadges });

    expect(itemOf(MINE.text).querySelector("[data-history-badges]")).toBeNull();
    expect(itemOf(OTHER.text).querySelector("[data-history-badges]")).toBeNull();
    expect(must(itemOf(FOREIGN.text).querySelector("[data-history-badges]"), "딱지 묶음").textContent).toBe("영업");
    expect(qAll("[data-history-badges]")).toHaveLength(1);
  });

  it("canModifyItem 이 거짓인 내 기록에는 수정·삭제 단추가 없고, 참이면 있다", async () => {
    const s = makeServer([MINE]);
    const canModifyItem = vi.fn<CanModifyItem>(() => false);
    await render(s.adapter, { canModifyItem });

    expect(canModifyItem).toHaveBeenCalledWith(MINE);
    expect(qAll(EDIT)).toHaveLength(0);
    expect(qAll(DELETE)).toHaveLength(0);

    await render(s.adapter, { canModifyItem: () => true });
    expect(qAll(EDIT)).toHaveLength(1);
    expect(qAll(DELETE)).toHaveLength(1);
  });

  it("canModifyItem 이 참이어도 남의 기록(canEditOrDelete 거짓)에는 단추가 없다", async () => {
    const s = makeServer([MINE, OTHER, FOREIGN]);
    await render(s.adapter, { canModifyItem: () => true });

    expect(qAll(EDIT, itemOf(MINE.text))).toHaveLength(1);
    expect(qAll(DELETE, itemOf(MINE.text))).toHaveLength(1);
    for (const c of [OTHER, FOREIGN]) {
      expect(qAll(EDIT, itemOf(c.text))).toHaveLength(0);
      expect(qAll(DELETE, itemOf(c.text))).toHaveLength(0);
    }
  });

  it("beforeModify 가 false 를 주면 수정 칸이 열리지 않고, edit 와 그 기록으로 한 번 불렸다", async () => {
    const s = makeServer([MINE]);
    const beforeModify = vi.fn<BeforeModify>(() => false);
    await render(s.adapter, { beforeModify });

    await click(itemOf(MINE.text).querySelector(EDIT), "수정 단추");

    expect(qAll("textarea")).toHaveLength(1); // 작성칸 입력칸뿐 — 수정 칸은 없다
    expect(beforeModify.mock.calls).toEqual([[MINE, "edit"]]);
  });

  it("beforeModify 가 던지면 수정 칸이 열리지 않고 알림 창도 띄우지 않는다", async () => {
    const s = makeServer([MINE]);
    const beforeModify = vi.fn<BeforeModify>(async () => {
      throw new Error("지금은 고칠 수 없음");
    });
    await render(s.adapter, { beforeModify });

    await click(itemOf(MINE.text).querySelector(EDIT), "수정 단추");

    expect(qAll("textarea")).toHaveLength(1);
    expect(beforeModify.mock.calls).toEqual([[MINE, "edit"]]);
    expect(alertDialog).toHaveBeenCalledTimes(0);
  });

  it("beforeModify 가 true 면 수정 칸이 열린다", async () => {
    const s = makeServer([MINE]);
    const beforeModify = vi.fn<BeforeModify>(async () => true);
    await render(s.adapter, { beforeModify });

    await click(itemOf(MINE.text).querySelector(EDIT), "수정 단추");

    const textareas = qAll("textarea") as HTMLTextAreaElement[];
    expect(textareas).toHaveLength(2);
    expect(textareas.map((t) => t.value)).toContain(MINE.text);
    expect(beforeModify.mock.calls).toEqual([[MINE, "edit"]]);
  });

  const blockers: Array<[string, BeforeModify]> = [
    ["false 를 주면", async () => false],
    [
      "던지면",
      async () => {
        throw new Error("지금은 지울 수 없음");
      },
    ],
  ];
  for (const [label, impl] of blockers) {
    it(`beforeModify 가 ${label} 삭제에서 confirmDialog·adapter.remove 가 0번이다`, async () => {
      const s = makeServer([MINE]);
      const beforeModify = vi.fn<BeforeModify>(impl);
      await render(s.adapter, { beforeModify });

      await click(itemOf(MINE.text).querySelector(DELETE), "삭제 단추");

      expect(beforeModify.mock.calls).toEqual([[MINE, "delete"]]);
      expect(confirmDialog).toHaveBeenCalledTimes(0);
      expect(s.remove).toHaveBeenCalledTimes(0);
      expect(alertDialog).toHaveBeenCalledTimes(0);
    });
  }

  it("beforeModify 가 true 면 삭제 확인 뒤 adapter.remove 가 { commentId } 로 1번 불린다", async () => {
    const s = makeServer([MINE]);
    const beforeModify = vi.fn<BeforeModify>(() => true);
    await render(s.adapter, { beforeModify });

    await click(itemOf(MINE.text).querySelector(DELETE), "삭제 단추");

    expect(beforeModify.mock.calls).toEqual([[MINE, "delete"]]);
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(s.remove.mock.calls).toEqual([[{ commentId: "m1" }]]);
  });

  it("deleteConfirm 을 주면 confirmDialog 가 그 글·제목·danger true 로 불린다", async () => {
    const s = makeServer([MINE]);
    const deleteConfirm = vi.fn<DeleteConfirm>((c) => ({ title: `삭제: ${c.id}`, message: `「${c.text}」 를 지울까요?` }));
    await render(s.adapter, { deleteConfirm });

    await click(itemOf(MINE.text).querySelector(DELETE), "삭제 단추");

    expect(deleteConfirm).toHaveBeenCalledWith(MINE);
    expect(confirmDialog.mock.calls).toEqual([["「내가 쓴 기록」 를 지울까요?", { title: "삭제: m1", danger: true }]]);
  });

  it("deleteConfirm 을 안 주면 confirmDialog 가 지금 글·제목으로 불린다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter);

    await click(itemOf(MINE.text).querySelector(DELETE), "삭제 단추");

    expect(confirmDialog.mock.calls).toEqual([
      ["이 히스토리를 삭제하시겠습니까? 되돌릴 수 없습니다.", { title: "히스토리 삭제", danger: true }],
    ]);
    expect(s.remove.mock.calls).toEqual([[{ commentId: "m1" }]]);
  });

  it("confirmDialog 를 안 넘기면 브라우저 확인 창에 글만 넘기고 confirmLabel 은 무시한다", async () => {
    const s = makeServer([MINE]);
    const browserConfirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      await render(s.adapter, {
        confirmDialog: undefined,
        deleteConfirm: () => ({ title: "삭제", message: "지울까요?", confirmLabel: "지우기" }),
      });

      await click(itemOf(MINE.text).querySelector(DELETE), "삭제 단추");

      expect(browserConfirm.mock.calls).toEqual([["지울까요?"]]);
      expect(s.remove).toHaveBeenCalledTimes(0);
    } finally {
      browserConfirm.mockRestore();
    }
  });

  it("composerTop 이 입력칸보다 앞에 보이고, readOnly 면 보이지 않는다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter, { composerTop: <span>기록할 곳: 영업</span> });

    const wrap = must(q("[data-history-composer-top]"), "작성칸 위 자리");
    expect(wrap.className).toBe("mb-2");
    expect(wrap.textContent).toBe("기록할 곳: 영업");
    expect(wrap.compareDocumentPosition(composerTextarea())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(wrap.parentElement?.firstElementChild).toBe(wrap); // 작성칸 상자 맨 위

    await render(s.adapter, { composerTop: <span>기록할 곳: 영업</span>, readOnly: true });
    expect(q("[data-history-composer-top]")).toBeNull();
    expect(q("textarea")).toBeNull();
  });

  it("불러오기 실패로 잠긴 때도 composerTop 은 보이지 않는다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter, { composerTop: <span>기록할 곳: 영업</span>, loadError: "서버가 응답하지 않습니다" });

    expect(q("[data-history-composer-top]")).toBeNull();
    expect(q("textarea")).toBeNull();
  });

  it("emptyText 를 주면 빈 목록에 그 글이 보이고, 안 주면 「아직 히스토리가 없습니다」 가 보인다", async () => {
    const s = makeServer([]);
    await render(s.adapter, { emptyText: "이 분야에는 아직 기록이 없습니다" });
    expect(container.textContent).toContain("이 분야에는 아직 기록이 없습니다");
    expect(container.textContent).not.toContain("아직 히스토리가 없습니다");

    await render(s.adapter);
    expect(container.textContent).toContain("아직 히스토리가 없습니다");
    expect(container.textContent).not.toContain("이 분야에는 아직 기록이 없습니다");
  });

  it("새 속성을 하나도 안 주면 머리줄·단추·빈 글·입력칸 안내문이 지금과 같다", async () => {
    const s = makeServer([MINE, OTHER, FOREIGN]);
    await render(s.adapter);

    // 새 자리 표시가 하나도 없다
    expect(q("[data-history-badges]")).toBeNull();
    expect(q("[data-history-composer-top]")).toBeNull();
    expect(q("[data-history-readonly-notice]")).toBeNull();

    // 머리줄: 이름 바로 뒤는 시간(출처 딱지가 없을 때) 또는 출처 딱지
    expect(nameSpanOf(itemOf(MINE.text), "나").nextElementSibling?.className).toContain("tabular-nums");
    expect(nameSpanOf(itemOf(FOREIGN.text), "배보라").nextElementSibling).toBe(sourceBadgeOf(itemOf(FOREIGN.text)));

    // 단추: 내 기록에만 수정·삭제
    expect(qAll(EDIT, itemOf(MINE.text))).toHaveLength(1);
    expect(qAll(DELETE, itemOf(MINE.text))).toHaveLength(1);
    expect(qAll(EDIT)).toHaveLength(1);
    expect(qAll(DELETE)).toHaveLength(1);

    // 입력칸 안내문(이미지 붙여넣기 꺼짐·켜짐)
    expect(composerTextarea().placeholder).toBe("히스토리를 입력하세요... (Enter로 등록)");
    await render(s.adapter, { enableImagePaste: true });
    expect(composerTextarea().placeholder).toBe("히스토리를 입력하세요... (Enter로 등록) · 이미지 Ctrl+V로 붙여넣기");

    // 빈 목록 글
    await render(makeServer([]).adapter);
    expect(container.textContent).toContain("아직 히스토리가 없습니다");
  });

  it("composerPlaceholder 를 주면 textarea placeholder 가 그 값이다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter, { composerPlaceholder: "영업 기록을 적어 주세요" });
    expect(composerTextarea().placeholder).toBe("영업 기록을 적어 주세요");

    // 이미지 붙여넣기가 켜져 있어도 준 값이 우선이다
    await render(s.adapter, { composerPlaceholder: "영업 기록을 적어 주세요", enableImagePaste: true });
    expect(composerTextarea().placeholder).toBe("영업 기록을 적어 주세요");
  });

  it("readOnly + readOnlyNotice 면 그 안내가 보이고 textarea 는 없다. readOnlyNotice 가 없으면 안내 요소도 없다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter, { readOnly: true, readOnlyNotice: <b>보기 전용입니다</b> });

    const notice = must(q("[data-history-readonly-notice]"), "보기 전용 안내");
    expect(notice.className).toBe("border-t border-wedly-bd/60 px-4 py-3 text-[12px] text-wedly-t2 break-keep");
    expect(notice.textContent).toBe("보기 전용입니다");
    expect(q("textarea")).toBeNull();

    // 안내를 안 주면 지금처럼 아무것도 없다
    await render(s.adapter, { readOnly: true });
    expect(q("[data-history-readonly-notice]")).toBeNull();
    expect(q("textarea")).toBeNull();

    // readOnly 가 아니면 안내는 없고 작성칸이 있다
    await render(s.adapter, { readOnlyNotice: <b>보기 전용입니다</b> });
    expect(q("[data-history-readonly-notice]")).toBeNull();
    expect(composerTextarea().tagName).toBe("TEXTAREA");
  });

  it("부모가 알려 준 불러오기 실패로 잠긴 때는 readOnlyNotice 를 줘도 안내 요소가 없다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter, {
      readOnly: true,
      loadError: "서버가 응답하지 않습니다",
      readOnlyNotice: <b>보기 전용입니다</b>,
    });

    expect(q("[data-history-readonly-notice]")).toBeNull();
    expect(container.textContent).toContain("기록을 불러오지 못했어요");
    expect(q("textarea")).toBeNull();
  });

  it("부품이 스스로 겪은 첫 불러오기 실패로 잠긴 때도 readOnlyNotice 를 줘도 안내 요소가 없다", async () => {
    const failingFetch = vi.fn<HistoryAdapter["fetch"]>(async () => {
      throw new Error("네트워크가 끊겼습니다");
    });
    const adapter: HistoryAdapter = { ...makeServer([]).adapter, fetch: failingFetch };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await render(adapter, { readOnly: true, readOnlyNotice: <b>보기 전용입니다</b> });

      expect(failingFetch).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain("기록을 불러오지 못했어요");
      expect(q("[data-history-readonly-notice]")).toBeNull();
      expect(q("textarea")).toBeNull();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("deleteConfirm 이 confirmLabel 「지우기」 를 주면 confirmDialog 의 opts 에 confirmLabel 이 들어 있다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter, {
      deleteConfirm: () => ({ title: "분야 기록 삭제", message: "이 기록을 지울까요?", confirmLabel: "지우기" }),
    });

    await click(itemOf(MINE.text).querySelector(DELETE), "삭제 단추");

    expect(confirmDialog.mock.calls).toEqual([
      ["이 기록을 지울까요?", { title: "분야 기록 삭제", danger: true, confirmLabel: "지우기" }],
    ]);
  });

  it("deleteConfirm 이 confirmLabel 을 안 주면 confirmDialog 의 opts 에 confirmLabel 키가 없다", async () => {
    const s = makeServer([MINE]);
    await render(s.adapter, {
      deleteConfirm: () => ({ title: "분야 기록 삭제", message: "이 기록을 지울까요?" }),
    });

    await click(itemOf(MINE.text).querySelector(DELETE), "삭제 단추");

    const opts = must(confirmDialog.mock.calls[0]?.[1], "confirmDialog 의 opts");
    expect(Object.keys(opts).sort()).toEqual(["danger", "title"]);
    expect(opts).toEqual({ title: "분야 기록 삭제", danger: true });
  });
});

// ── 카톡 보고문을 기록별로 판정하는 속성(NO.847 S5b) ──
// 통로(buildKakaoReport)가 있어도 어떤 기록은 서버 보고문을 못 만든다 — 그 기록만 기계로 다듬은 글을 바로 보인다.

type BuildKakaoReport = NonNullable<Props["buildKakaoReport"]>;
type CanBuildKakao = NonNullable<Props["canBuildKakao"]>;

const KAKAO = 'button[aria-label="카톡 보고문 보기"]';
const AI_FAILED_NOTICE = "AI 가 다시 쓰지 못해";
const reportBox = () => must(q('textarea[aria-label="보고문"]'), "카톡 보고문 글상자") as HTMLTextAreaElement;

describe("HistoryPanel — 카톡 보고문 기록별 판정(canBuildKakao)", () => {
  it("canBuildKakao 가 거짓인 기록은 buildKakaoReport 를 부르지 않고 기계로 다듬은 글이 바로 보이며 「AI 가 다시 쓰지 못해」 안내가 없다", async () => {
    const s = makeServer([MINE, OTHER]);
    const buildKakaoReport = vi.fn<BuildKakaoReport>(async () => "서버가 만든 보고문");
    const canBuildKakao = vi.fn<CanBuildKakao>((c) => c.id === OTHER.id);
    await render(s.adapter, { buildKakaoReport, canBuildKakao });

    await click(itemOf(MINE.text).querySelector(KAKAO), "내 기록의 카톡 단추");

    expect(canBuildKakao).toHaveBeenCalledWith(MINE);
    expect(buildKakaoReport).toHaveBeenCalledTimes(0);
    // 만드는 중 화면이 아니라 바로 기계로 다듬은 글이다.
    expect(reportBox().value).toContain(MINE.text);
    expect(container.textContent).not.toContain(AI_FAILED_NOTICE);
    expect(container.textContent).toContain("기록을 그대로 정리했어요.");
  });

  it("canBuildKakao 가 참인 기록은 buildKakaoReport 가 그 기록으로 1번 불리고 돌려준 글이 보인다", async () => {
    const s = makeServer([MINE, OTHER]);
    const buildKakaoReport = vi.fn<BuildKakaoReport>(async () => "서버가 만든 보고문");
    const canBuildKakao = vi.fn<CanBuildKakao>((c) => c.id === OTHER.id);
    await render(s.adapter, { buildKakaoReport, canBuildKakao });

    await click(itemOf(OTHER.text).querySelector(KAKAO), "동료 기록의 카톡 단추");

    expect(buildKakaoReport).toHaveBeenCalledTimes(1);
    expect(buildKakaoReport).toHaveBeenCalledWith(OTHER);
    expect(reportBox().value).toBe("서버가 만든 보고문");
    expect(container.textContent).not.toContain(AI_FAILED_NOTICE);
  });

  it("canBuildKakao 를 안 주면 지금처럼 buildKakaoReport 가 1번 불리고, 실패하면 「AI 가 다시 쓰지 못해」 안내가 뜬다", async () => {
    const s = makeServer([MINE]);
    const buildKakaoReport = vi.fn<BuildKakaoReport>(async () => {
      throw new Error("서버가 못 만듦");
    });
    await render(s.adapter, { buildKakaoReport });

    await click(itemOf(MINE.text).querySelector(KAKAO), "내 기록의 카톡 단추");

    expect(buildKakaoReport).toHaveBeenCalledTimes(1);
    expect(buildKakaoReport).toHaveBeenCalledWith(MINE);
    expect(reportBox().value).toContain(MINE.text);
    expect(container.textContent).toContain(AI_FAILED_NOTICE);
  });
});
