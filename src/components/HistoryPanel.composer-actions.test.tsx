// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryPanel, type HistoryAdapter, type HistoryComposerActionsApi } from "./HistoryPanel";
import type { UnifiedComment } from "../unified/history-core";

// 노션 43a7b6a9 재작업 — ERP 는 「등록」 옆에 「☎ 예약」 단추를 둔다. 공용 부품은 단추 자리(composerActions)만 연다.
//   - 안 넘기면 작성칸은 지금 그대로(하이브·컨설턴트 앱 화면이 안 바뀐다).
//   - 넘기면 「등록」 바로 왼쪽에 그리고, 지금 입력칸 글(draft)·보내는 중(busy)을 준다.
//   - submit 은 「등록」과 같은 길(adapter.create → onSent)로 보내고, 저장되면 true·저장 실패·빈 글이면 false.

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

function makeAdapter(create: HistoryAdapter["create"]): HistoryAdapter {
  return {
    fetch: async () => ({ comments: [] }),
    create,
    edit: async () => [],
    remove: async () => [],
  };
}

function saved(text: string): UnifiedComment {
  return { id: "c1", author: "김담당", text, createdAt: "2026-12-22T01:00:00.000Z", source: "erp" } as UnifiedComment;
}

async function render(extra: Partial<Parameters<typeof HistoryPanel>[0]> & { adapter: HistoryAdapter }) {
  await act(async () => {
    root.render(
      <HistoryPanel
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
const sendButton = () =>
  Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "등록") as HTMLButtonElement;

describe("작성칸 앱 단추 자리(composerActions)", () => {
  it("안 넘기면 단추 자리를 그리지 않는다", async () => {
    await render({ adapter: makeAdapter(async () => []) });
    expect(container.querySelector("[data-history-composer-actions]")).toBeNull();
    expect(sendButton()?.textContent).toBe("등록");
  });

  it("넘기면 「등록」 바로 왼쪽에 그리고 지금 입력칸 글을 준다", async () => {
    const seen: HistoryComposerActionsApi[] = [];
    await render({
      adapter: makeAdapter(async () => []),
      composerActions: (api) => {
        seen.push(api);
        return <button type="button">☎ 예약</button>;
      },
    });
    const slot = container.querySelector("[data-history-composer-actions]") as HTMLElement;
    expect(slot?.tagName).toBe("DIV");
    expect(slot.textContent).toBe("☎ 예약");
    expect(slot.nextElementSibling).toBe(sendButton());
    expect(seen.at(-1)?.draft).toBe("");
    expect(seen.at(-1)?.busy).toBe(false);
    await typeInto(textarea(), "1/5 오후 2시 통화");
    expect(seen.at(-1)?.draft).toBe("1/5 오후 2시 통화");
  });

  it("submit 은 「등록」과 같은 길로 저장하고 onSent 까지 끝난 뒤 true 를 돌려준다", async () => {
    const order: string[] = [];
    const create = vi.fn(async ({ text }: { text: string }) => {
      order.push(`create:${text}`);
      return [saved(text)];
    });
    let api: HistoryComposerActionsApi | null = null;
    await render({
      adapter: makeAdapter(create),
      onSent: async (text) => {
        order.push(`sent:${text}`);
      },
      composerActions: (next) => {
        api = next;
        return null;
      },
    });
    await typeInto(textarea(), "다음 주 통화 약속");
    let result: boolean | null = null;
    await act(async () => {
      result = await api!.submit();
    });
    expect(result).toBe(true);
    expect(order).toEqual(["create:다음 주 통화 약속", "sent:다음 주 통화 약속"]);
    expect(textarea().value).toBe("");
  });

  it("빈 글이면 저장하지 않고 false", async () => {
    const create = vi.fn(async () => []);
    let api: HistoryComposerActionsApi | null = null;
    await render({
      adapter: makeAdapter(create),
      composerActions: (next) => {
        api = next;
        return null;
      },
    });
    let result: boolean | null = null;
    await act(async () => {
      result = await api!.submit();
    });
    expect(result).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it("저장이 실패하면 false 이고 onSent 를 부르지 않으며 글은 입력칸에 남는다", async () => {
    const onSent = vi.fn();
    let api: HistoryComposerActionsApi | null = null;
    await render({
      adapter: makeAdapter(async () => {
        throw new Error("network");
      }),
      onSent,
      composerActions: (next) => {
        api = next;
        return null;
      },
    });
    await typeInto(textarea(), "남겨야 할 글");
    let result: boolean | null = null;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    await act(async () => {
      result = await api!.submit();
    });
    errorSpy.mockRestore();
    expect(result).toBe(false);
    expect(onSent).not.toHaveBeenCalled();
    expect(textarea().value).toBe("남겨야 할 글");
  });

  it("먼저 받은 submit 을 나중에 불러도 그때의 입력칸 글로 보낸다", async () => {
    const create = vi.fn(async ({ text }: { text: string }) => [saved(text)]);
    let first: HistoryComposerActionsApi | null = null;
    await render({
      adapter: makeAdapter(create),
      composerActions: (next) => {
        if (!first) first = next;
        return null;
      },
    });
    await typeInto(textarea(), "나중에 친 글");
    await act(async () => {
      await first!.submit();
    });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ text: "나중에 친 글" }));
  });
});
