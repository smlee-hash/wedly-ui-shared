// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readDraft, writeDraft } from "../lib/history-draft";
import type { UnifiedComment } from "../unified/history-core";
import HistoryPanel from "./HistoryPanel";
import type { HistoryPanelApi } from "./lib/comment-history-adapter";

// 목록이 메모 본문(_comments)을 싣지 않는 줄(2026-12-07)은 씨앗이 없다.
// 씨앗이 빈 목록으로 떨어지면 서버 읽기가 끝나기 전에 「아직 히스토리가 없습니다」가 잠깐 떴다가 기록이 나타난다 —
// 씨앗이 없으면 불러오는 중(빙글 표시)이 보여야 하고, 빈 배열일 때만(기록이 정말 없는 줄) 바로 빈 안내를 보인다.

const AT = "2026-12-02T00:00:00.000Z";
const SERVER: UnifiedComment[] = [{ id: "s1", name: "김담당", text: "서버에서 읽은 기록", createdAt: AT, source: "erp" }];
const EMPTY_TEXT = "아직 히스토리가 없습니다";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ name: "홍길동" }), { status: 200 })));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function render(
  rowData: Record<string, unknown> | null | undefined,
  addComment: HistoryPanelApi["addComment"] = async () => [],
) {
  const gate = deferred<UnifiedComment[]>();
  const nextGate = deferred<UnifiedComment[]>();
  let saved = false;
  // 저장 전 첫 읽기(이름 확인 뒤 다시 만드는 어댑터 포함)는 gate 로 늦게 풀고,
  // 저장이 끝난 뒤 버린 읽기를 다시 부르는 후속 읽기는 nextGate 로 분리한다.
  const api: HistoryPanelApi = {
    loadComments: vi.fn(() => (saved ? nextGate.promise : gate.promise)),
    addComment: vi.fn(async (pageId, body) => {
      const next = await addComment(pageId, body);
      saved = true;
      return next;
    }),
    uploadImage: vi.fn(async () => ({ url: "/x.png" })),
  };
  await act(async () => {
    root.render(<HistoryPanel pageId="row-1" rowData={rowData} api={api} />);
  });
  return { gate, nextGate, api };
}
/** 없으면 시험을 바로 실패시켜, 어디서 막혔는지 이름으로 알려 준다. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} 을(를) 화면에서 찾지 못했습니다`);
  return value;
}
const spinner = () => container.querySelector(".animate-spin");
const shown = () => container.textContent ?? "";

describe("unified-detail/HistoryPanel — 목록 줄의 메모 씨앗", () => {
  it.each([
    ["줄에 댓글 칸이 없으면", {}],
    ["댓글 칸이 글자 값이면", { _comments: "깨진 값" }],
    ["줄이 비어 있으면", null],
  ])("%s 씨앗이 없어 불러오는 중이 보이고 「기록 없음」은 뜨지 않으며, 읽기가 끝나면 기록이 보인다", async (_name, rowData) => {
    const { gate, api } = await render(rowData);

    expect(spinner()?.classList.contains("animate-spin")).toBe(true);
    expect(shown()).not.toContain(EMPTY_TEXT);
    expect(api.loadComments).toHaveBeenCalledWith("row-1");

    await act(async () => {
      gate.resolve(SERVER);
    });

    expect(spinner()).toBeNull();
    expect(shown()).toContain("서버에서 읽은 기록");
    expect(shown()).not.toContain(EMPTY_TEXT);
  });

  it("댓글 칸이 빈 배열이면 기록이 정말 없는 줄이라 불러오는 중 없이 바로 빈 안내를 보인다", async () => {
    await render({ _comments: [] });

    expect(spinner()).toBeNull();
    expect(shown()).toContain(EMPTY_TEXT);
  });

  it("댓글 칸이 배열이면 읽기가 끝나기 전에 그 기록이 바로 보인다(하이브·일루아는 지금도 싣는다)", async () => {
    await render({ _comments: [{ id: "c1", name: "이담당", text: "줄에 실려 온 기록", createdAt: AT }] });

    expect(spinner()).toBeNull();
    expect(shown()).toContain("줄에 실려 온 기록");
  });

  it("씨앗이 없는 줄의 첫 읽기가 거절되면 빙글 표시가 사라지고 「기록을 불러오지 못했어요」가 보이며 「기록 없음」은 뜨지 않는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { gate } = await render({});
    expect(spinner()?.classList.contains("animate-spin")).toBe(true);

    await act(async () => {
      gate.reject(new Error("읽기 실패"));
    });

    expect(spinner()).toBeNull();
    expect(shown()).toContain("기록을 불러오지 못했어요");
    expect(shown()).not.toContain(EMPTY_TEXT);
    errorSpy.mockRestore();
  });

  it("씨앗이 없는 줄에서 첫 읽기가 끝나기 전에 글을 등록하면 빙글 표시 없이 새 글이 바로 보이고, 늦게 도착한 옛 읽기 결과가 새 글을 지우지 않는다", async () => {
    const NEW: UnifiedComment = { id: "n1", name: "홍길동", text: "방금 등록한 기록", createdAt: AT, source: "erp" };
    const { gate, api } = await render({}, async () => [NEW]);
    expect(spinner()?.classList.contains("animate-spin")).toBe(true);

    const textarea = must(
      [...container.querySelectorAll("textarea")].find((t) => t.placeholder.includes("히스토리를 입력하세요")),
      "입력칸",
    );
    const setValue = must(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set, "textarea value 설정자");
    await act(async () => {
      setValue.call(textarea, "방금 등록한 기록");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const sendButton = must([...container.querySelectorAll("button")].find((b) => b.textContent === "등록"), "등록 단추");
    await act(async () => {
      sendButton.click();
    });

    expect(api.addComment).toHaveBeenCalledTimes(1);
    expect(spinner()).toBeNull();
    expect(shown()).toContain("방금 등록한 기록");

    // 등록보다 먼저 출발한 첫 읽기가 이제 옛 목록(빈 배열)으로 끝난다 — 새 글이 그대로 남아야 한다.
    await act(async () => {
      gate.resolve([]);
    });

    expect(spinner()).toBeNull();
    expect(shown()).toContain("방금 등록한 기록");
    expect(shown()).not.toContain(EMPTY_TEXT);
  });
});

// 담아 둔 글(치다 만 글)은 패널을 열기 전에 보낸 것이라 「서버 읽기」로만 대조한다.
// 저장 응답(수정·삭제·등록의 결과)은 분야 단추로 걸러진 목록일 수 있어 대조 기준이 못 되므로, 첫 읽기 전에 저장이 먼저 끝나도
// 그 순간 되살리기가 돌면 안 된다 — 늦게 끝난 첫 읽기 결과로 판정한다.
describe("unified-detail/HistoryPanel — 첫 읽기가 끝나기 전에 저장이 먼저 끝났을 때의 담아 둔 글", () => {
  const DRAFT = "치다 만 담아 둔 글 X";
  const MINE_ROW = { id: "c1", name: "홍길동", text: "원래 기록", createdAt: AT };
  const MINE_OLD: UnifiedComment = { id: "c1", name: "홍길동", text: "원래 기록", createdAt: AT, source: "erp" };
  const MINE_EDITED: UnifiedComment = { ...MINE_OLD, text: "고친 기록" };
  const SENT_X: UnifiedComment = { id: "c2", name: "홍길동", text: DRAFT, createdAt: "2026-12-02T00:00:01.000Z", source: "erp" };

  /** 작성칸 — 담아 둔 글을 확인하는 동안에는 안내문이 다르다. */
  const composer = () =>
    must(
      [...container.querySelectorAll("textarea")].find(
        (t) => t.placeholder.includes("히스토리를 입력하세요") || t.placeholder.includes("쓰다 만 글을 확인하는 중"),
      ),
      "작성칸",
    );
  const setValue = must(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set, "textarea value 설정자");

  /** 씨앗으로 보이는 첫 글을 「고친 기록」으로 수정해 저장한다. */
  async function editSeedRecord() {
    const editButton = must(container.querySelector('button[aria-label="히스토리 수정"]'), "수정 단추") as HTMLButtonElement;
    await act(async () => {
      editButton.click();
    });
    const editBox = must([...container.querySelectorAll("textarea")].find((t) => t.value === "원래 기록"), "수정 입력칸");
    await act(async () => {
      setValue.call(editBox, "고친 기록");
      editBox.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const saveButton = must([...container.querySelectorAll("button")].find((b) => b.textContent === "저장"), "저장 단추");
    await act(async () => {
      saveButton.click();
    });
  }

  it("(e) 첫 읽기 전에 수정이 먼저 끝나도 그 순간에는 담아 둔 글이 되살아나지 않고, 늦은 첫 읽기에 그 글이 있으면 되살리지 않고 지운다", async () => {
    writeDraft("row-1", DRAFT);
    const { gate } = await render({ _comments: [MINE_ROW] }, async () => [MINE_EDITED]);
    expect(composer().value).toBe("");

    await editSeedRecord();

    // 저장 응답은 화면에 보이지만, 담아 둔 글은 아직 서버 읽기로 대조하지 못했다 — 입력칸에 되살리지 않고 그대로 담아 둔다.
    expect(shown()).toContain("고친 기록");
    expect(composer().value).toBe("");
    expect(readDraft("row-1")?.text).toBe(DRAFT);

    // 늦게 끝난 첫 읽기에 그 글이 이미 들어 있다 — 떠날 때 보낸 것이 실제로 들어갔다.
    await act(async () => {
      gate.resolve([MINE_OLD, SENT_X]);
    });

    expect(composer().value).toBe("");
    expect(readDraft("row-1")).toBeNull();
    // 옛 읽기 결과로 화면 목록을 덮지 않는다.
    expect(shown()).toContain("고친 기록");
    expect(shown()).not.toContain("원래 기록");
    expect(shown()).not.toContain(DRAFT);
  });

  it("(f) 같은 상황에서 늦은 첫 읽기에 그 글이 없으면 입력칸에 되살아나고, 화면 목록은 저장 응답 그대로다", async () => {
    writeDraft("row-1", DRAFT);
    const { gate } = await render({ _comments: [MINE_ROW] }, async () => [MINE_EDITED]);

    await editSeedRecord();

    expect(shown()).toContain("고친 기록");
    expect(composer().value).toBe("");

    // 늦게 끝난 첫 읽기에 그 글이 없다 — 서버에 안 들어갔으니 되살린다.
    await act(async () => {
      gate.resolve([MINE_OLD]);
    });

    expect(composer().value).toBe(DRAFT);
    expect(shown()).toContain("고친 기록");
    expect(shown()).not.toContain("원래 기록");
  });
});
