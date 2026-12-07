// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedComment } from "../unified/history-core";
import HistoryPanel from "./HistoryPanel";
import type { HistoryPanelApi } from "./lib/comment-history-adapter";

// 패키지 전체 입구(../index)를 읽으면 이 저장소에 없는 `@wedly/detail-modal-shared` 까지 따라 읽혀 시험이 못 뜬다.
// 진짜 공용 히스토리 패널과 timeAgo 만 돌려주는 가짜 입구로 바꿔, 연결막(HistoryPanel)의 씨앗 판정만 본다.
vi.mock("../index", async () => {
  const { HistoryPanel: SharedHistoryPanel } = await import("../components/HistoryPanel");
  const { timeAgo } = await import("../lib/utils");
  return { HistoryPanel: SharedHistoryPanel, timeAgo };
});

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
  const api: HistoryPanelApi = {
    loadComments: vi.fn(() => gate.promise),
    addComment: vi.fn(addComment),
    uploadImage: vi.fn(async () => ({ url: "/x.png" })),
  };
  await act(async () => {
    root.render(<HistoryPanel pageId="row-1" rowData={rowData} api={api} />);
  });
  return { gate, api };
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

    expect(spinner()).not.toBeNull();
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
