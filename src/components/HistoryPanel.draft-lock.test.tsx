// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { draftKey } from "../lib/history-draft";
import type { UnifiedComment } from "../unified/history-core";
import { HistoryPanel, type HistoryAdapter, type HistoryFetchResult } from "./HistoryPanel";

// 담아 둔 글(쓰다 만 글)을 서버와 대조하는 동안 작성칸을 잠그는 장치(2026-12-07 리뷰).
// 일반 패널(씨앗 없음)에서 담아 둔 글이 없으면 잠기지 않아야 하고, 있으면 첫 읽기까지만 잠겨야 한다.

const DRAFT_ID = "hp-draft-lock";
const DRAFT_TEXT = "치다 만 글";
const DEFAULT_PLACEHOLDER = "히스토리를 입력하세요... (Enter로 등록)";
const iso = (i: number) => new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString();
const SERVER_ITEM: UnifiedComment = { id: "s1", name: "나", text: "서버에 있던 기록", createdAt: iso(1) };

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function makeServer(list: UnifiedComment[]) {
  const fetch = vi.fn<HistoryAdapter["fetch"]>(async () => ({ comments: [...list] }));
  const create = vi.fn(async () => [...list]);
  const adapter: HistoryAdapter = {
    fetch,
    create,
    edit: vi.fn(async () => [...list]),
    remove: vi.fn(async () => [...list]),
  };
  return { adapter, fetch, create };
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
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
const render = async (adapter: HistoryAdapter) => {
  await act(async () => {
    root.render(<HistoryPanel adapter={adapter} currentUserName="나" draftId={DRAFT_ID} />);
  });
};
const textarea = () => {
  const el = container.querySelector("textarea");
  if (!el) throw new Error("작성칸 입력칸을 화면에서 찾지 못했습니다");
  return el as HTMLTextAreaElement;
};
const sendButton = () => {
  const el = [...container.querySelectorAll("button")].find((b) => b.textContent === "등록");
  if (!el) throw new Error("등록 단추를 화면에서 찾지 못했습니다");
  return el as HTMLButtonElement;
};
const saveDraft = () =>
  localStorage.setItem(draftKey(DRAFT_ID), JSON.stringify({ text: DRAFT_TEXT, savedAt: new Date().toISOString() }));

describe("HistoryPanel — 담아 둔 글 대조 중 작성칸 잠금(씨앗 없는 일반 패널)", () => {
  it("담아 둔 글이 없으면 첫 읽기 전에도 작성칸이 잠기지 않고 안내문이 그대로다", async () => {
    const gate = deferred<HistoryFetchResult>();
    const s = makeServer([SERVER_ITEM]);
    s.fetch.mockImplementationOnce(() => gate.promise);
    await render(s.adapter);

    expect(textarea().readOnly).toBe(false);
    expect(textarea().placeholder).toBe(DEFAULT_PLACEHOLDER);

    await act(async () => {
      gate.resolve({ comments: [SERVER_ITEM] });
    });
    await settle(0);
    expect(textarea().readOnly).toBe(false);
    expect(textarea().placeholder).toBe(DEFAULT_PLACEHOLDER);
  });

  it("담아 둔 글이 있으면 첫 읽기가 끝날 때까지만 잠기고, 끝나면 서버에 없는 글을 되살리며 풀린다", async () => {
    saveDraft();
    const gate = deferred<HistoryFetchResult>();
    const s = makeServer([SERVER_ITEM]);
    s.fetch.mockImplementationOnce(() => gate.promise);
    await render(s.adapter);

    expect(textarea().readOnly).toBe(true);
    expect(textarea().placeholder).toBe("쓰다 만 글을 확인하는 중입니다…");
    expect(sendButton().disabled).toBe(true);

    await act(async () => {
      gate.resolve({ comments: [SERVER_ITEM] });
    });
    await settle(0);
    expect(textarea().readOnly).toBe(false);
    expect(textarea().placeholder).toBe(DEFAULT_PLACEHOLDER);
    expect(textarea().value).toBe(DRAFT_TEXT);
  });

  it("draftCheckTexts 를 주면 보이는 목록(comments)이 아니라 그것과 대조한다 — 거기에 같은 글이 있으면 되살리지 않고 담아 둔 글을 지운다", async () => {
    saveDraft();
    const s = makeServer([SERVER_ITEM]);
    s.fetch.mockImplementationOnce(async () => ({ comments: [SERVER_ITEM], draftCheckTexts: [SERVER_ITEM.text, DRAFT_TEXT] }));
    await render(s.adapter);
    await settle(0);

    expect(textarea().readOnly).toBe(false);
    expect(textarea().value).toBe("");
    expect(localStorage.getItem(draftKey(DRAFT_ID))).toBeNull();
  });
});
