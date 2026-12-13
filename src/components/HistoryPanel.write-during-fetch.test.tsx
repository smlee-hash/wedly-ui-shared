// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { UnifiedComment } from "../unified/history-core";
import { HistoryPanel, type HistoryAdapter, type HistoryFetchResult } from "./HistoryPanel";

// [반복 → 막는 장치] 자동 새로고침(pollingIntervalMs = 0)이 없는 히스토리 패널에서
// 읽기 도중 등록·수정·삭제가 끝나 앞선 읽기를 버렸을 때, 버린 읽기를 바로 한 번 더 돌려
// 메모 칸(latestMemo·memoCount)·건수(onCountChange)·오류 상자(selfLoadError)가 다음 동작까지 늦어지지 않게 막는다.

const AT = "2026-12-08T00:00:00.000Z";
const SEED_ITEM: UnifiedComment = { id: "c1", name: "홍길동", text: "기존 기록", createdAt: AT, source: "erp" };
const EDITED_ITEM: UnifiedComment = { ...SEED_ITEM, text: "수정한 기록" };
const NEW_ITEM: UnifiedComment = { id: "c2", name: "홍길동", text: "새로 등록한 기록", createdAt: "2026-12-08T00:01:00.000Z", source: "erp" };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} 을(를) 화면에서 찾지 못했습니다`);
  return value;
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  localStorage.clear();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const shown = () => container.textContent ?? "";
const setTextareaValue = async (el: HTMLTextAreaElement, value: string) => {
  const setter = must(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set, "textarea value 설정자");
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("HistoryPanel — 자동 새로고침 없이 읽기 도중 저장이 끝났을 때 버린 읽기 재조회", () => {
  it("읽기 도중 등록이 끝나 앞 읽기를 버리면 자동으로 다시 읽어 메모 칸과 건수를 바로 맞춘다", async () => {
    const firstRead = deferred<HistoryFetchResult>();
    const secondRead = deferred<HistoryFetchResult>();
    const fetch = vi
      .fn<HistoryAdapter["fetch"]>()
      .mockImplementationOnce(() => firstRead.promise)
      .mockImplementationOnce(() => secondRead.promise);
    const onCountChange = vi.fn();
    const adapter: HistoryAdapter = {
      fetch,
      create: vi.fn(async () => [NEW_ITEM]),
      edit: vi.fn(async () => [NEW_ITEM]),
      remove: vi.fn(async () => []),
    };

    await act(async () => {
      root.render(
        <HistoryPanel
          adapter={adapter}
          currentUserName="홍길동"
          pollingIntervalMs={0}
          onCountChange={onCountChange}
        />,
      );
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    const composer = must(container.querySelector("textarea"), "작성칸");
    await setTextareaValue(composer, NEW_ITEM.text);
    const sendButton = must([...container.querySelectorAll("button")].find((b) => b.textContent === "등록"), "등록 단추");
    await act(async () => {
      sendButton.click();
    });
    expect(shown()).toContain(NEW_ITEM.text);
    expect(shown()).not.toContain("외부 시스템 메모");

    // 저장 전에 출발한 첫 읽기가 옛 목록·옛 메모로 늦게 도착한다 — 화면 목록을 덮지 않고 새 읽기를 바로 출발시킨다.
    await act(async () => {
      firstRead.resolve({ comments: [], latestMemo: "옛 외부 메모", memoCount: 1 });
    });
    await flush();

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(shown()).toContain(NEW_ITEM.text);
    expect(shown()).not.toContain("옛 외부 메모");

    // 뒤따른 새 읽기가 끝나면 메모 칸·건수·목록이 자동 새로고침 없이 바로 맞는다.
    await act(async () => {
      secondRead.resolve({ comments: [SEED_ITEM, NEW_ITEM], latestMemo: "최신 외부 메모", memoCount: 3 });
    });
    await flush();

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(shown()).toContain("외부 시스템 메모 (총 3건) — 펼치기");
    expect(shown()).toContain("최신 외부 메모");
    expect(shown()).toContain(SEED_ITEM.text);
    expect(shown()).toContain(NEW_ITEM.text);
    expect(onCountChange).toHaveBeenLastCalledWith(2);
  });

  it("읽기 도중 수정이 끝나 앞 읽기를 버리면 다시 읽어 최신 메모와 건수를 반영한다", async () => {
    const firstRead = deferred<HistoryFetchResult>();
    const secondRead = deferred<HistoryFetchResult>();
    const fetch = vi
      .fn<HistoryAdapter["fetch"]>()
      .mockImplementationOnce(() => firstRead.promise)
      .mockImplementationOnce(() => secondRead.promise);
    const onCountChange = vi.fn();
    const adapter: HistoryAdapter = {
      fetch,
      create: vi.fn(async () => [EDITED_ITEM]),
      edit: vi.fn(async () => [EDITED_ITEM]),
      remove: vi.fn(async () => []),
    };

    await act(async () => {
      root.render(
        <HistoryPanel
          adapter={adapter}
          currentUserName="홍길동"
          ownSource="erp"
          seedComments={[SEED_ITEM]}
          pollingIntervalMs={0}
          onCountChange={onCountChange}
        />,
      );
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    const editBtn = must(container.querySelector('button[aria-label="히스토리 수정"]'), "수정 단추") as HTMLButtonElement;
    await act(async () => {
      editBtn.click();
    });
    const editBox = must([...container.querySelectorAll("textarea")].find((t) => t.value === SEED_ITEM.text), "수정 입력칸");
    await setTextareaValue(editBox, EDITED_ITEM.text);
    const saveBtn = must([...container.querySelectorAll("button")].find((b) => b.textContent === "저장"), "저장 단추");
    await act(async () => {
      saveBtn.click();
    });
    expect(shown()).toContain(EDITED_ITEM.text);

    await act(async () => {
      firstRead.resolve({ comments: [SEED_ITEM], latestMemo: "옛 메모", memoCount: 1 });
    });
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(shown()).toContain(EDITED_ITEM.text);
    expect(shown()).not.toContain("옛 메모");

    await act(async () => {
      secondRead.resolve({ comments: [EDITED_ITEM, NEW_ITEM], latestMemo: "수정 후 메모", memoCount: 4 });
    });
    await flush();
    expect(shown()).toContain("외부 시스템 메모 (총 4건) — 펼치기");
    expect(shown()).toContain("수정 후 메모");
    expect(onCountChange).toHaveBeenLastCalledWith(2);
  });

  it("읽기 도중 삭제가 끝나 앞 읽기를 버리면 다시 읽어 최신 메모와 건수를 반영한다", async () => {
    const firstRead = deferred<HistoryFetchResult>();
    const secondRead = deferred<HistoryFetchResult>();
    const fetch = vi
      .fn<HistoryAdapter["fetch"]>()
      .mockImplementationOnce(() => firstRead.promise)
      .mockImplementationOnce(() => secondRead.promise);
    const onCountChange = vi.fn();
    const adapter: HistoryAdapter = {
      fetch,
      create: vi.fn(async () => []),
      edit: vi.fn(async () => []),
      remove: vi.fn(async () => []),
    };

    await act(async () => {
      root.render(
        <HistoryPanel
          adapter={adapter}
          currentUserName="홍길동"
          ownSource="erp"
          seedComments={[SEED_ITEM]}
          confirmDialog={async () => true}
          pollingIntervalMs={0}
          onCountChange={onCountChange}
        />,
      );
    });

    const delBtn = must(container.querySelector('button[aria-label="히스토리 삭제"]'), "삭제 단추") as HTMLButtonElement;
    await act(async () => {
      delBtn.click();
    });
    expect(shown()).not.toContain(SEED_ITEM.text);

    await act(async () => {
      firstRead.resolve({ comments: [SEED_ITEM], latestMemo: "옛 메모", memoCount: 2 });
    });
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(shown()).not.toContain(SEED_ITEM.text);

    await act(async () => {
      secondRead.resolve({ comments: [], latestMemo: "삭제 후 메모", memoCount: 1 });
    });
    await flush();
    expect(shown()).toContain("외부 시스템 메모 (총 1건) — 펼치기");
    expect(shown()).toContain("삭제 후 메모");
    expect(onCountChange).toHaveBeenLastCalledWith(0);
  });

  it("읽기 도중 저장이 끝난 뒤 앞 읽기가 실패하면 옛 오류를 띄우지 않고 다시 읽는다 — 새 읽기도 실패하면 그때 오류 상자를 보인다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const firstRead = deferred<HistoryFetchResult>();
    const secondRead = deferred<HistoryFetchResult>();
    const fetch = vi
      .fn<HistoryAdapter["fetch"]>()
      .mockImplementationOnce(() => firstRead.promise)
      .mockImplementationOnce(() => secondRead.promise);
    const adapter: HistoryAdapter = {
      fetch,
      create: vi.fn(async () => [NEW_ITEM]),
      edit: vi.fn(async () => [NEW_ITEM]),
      remove: vi.fn(async () => []),
    };

    await act(async () => {
      root.render(<HistoryPanel adapter={adapter} currentUserName="홍길동" pollingIntervalMs={0} />);
    });

    const composer = must(container.querySelector("textarea"), "작성칸");
    await setTextareaValue(composer, NEW_ITEM.text);
    const sendButton = must([...container.querySelectorAll("button")].find((b) => b.textContent === "등록"), "등록 단추");
    await act(async () => {
      sendButton.click();
    });

    // 저장 전 출발한 읽기가 실패해도 옛 오류를 띄우지 않고 새 읽기를 출발시킨다.
    await act(async () => {
      firstRead.reject(new Error("옛 읽기 실패"));
    });
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(shown()).not.toContain("기록을 불러오지 못했어요");

    // 뒤따른 새 읽기도 실패하면 그때 오류 상자를 보여 준다(저장 성공으로 everLoaded 는 참이라 작성칸은 남는다).
    await act(async () => {
      secondRead.reject(new Error("새 읽기 실패"));
    });
    await flush();
    expect(shown()).toContain("기록을 불러오지 못했어요");
    expect(must(container.querySelector("textarea"), "작성칸").readOnly).toBe(false);
    errorSpy.mockRestore();
  });

  it("읽기 도중 저장 뒤 패널이 닫히거나 어댑터가 바뀌면 버린 읽기가 옛 어댑터를 다시 부르지 않는다", async () => {
    const firstRead = deferred<HistoryFetchResult>();
    const fetchA = vi.fn<HistoryAdapter["fetch"]>().mockImplementationOnce(() => firstRead.promise);
    const fetchB = vi.fn<HistoryAdapter["fetch"]>(async () => ({ comments: [SEED_ITEM] }));
    const adapterA: HistoryAdapter = {
      fetch: fetchA,
      create: vi.fn(async () => [NEW_ITEM]),
      edit: vi.fn(async () => [NEW_ITEM]),
      remove: vi.fn(async () => []),
    };
    const adapterB: HistoryAdapter = {
      fetch: fetchB,
      create: vi.fn(async () => [SEED_ITEM]),
      edit: vi.fn(async () => [SEED_ITEM]),
      remove: vi.fn(async () => []),
    };

    await act(async () => {
      root.render(<HistoryPanel adapter={adapterA} currentUserName="홍길동" pollingIntervalMs={0} />);
    });

    const composer = must(container.querySelector("textarea"), "작성칸");
    await setTextareaValue(composer, NEW_ITEM.text);
    const sendButton = must([...container.querySelectorAll("button")].find((b) => b.textContent === "등록"), "등록 단추");
    await act(async () => {
      sendButton.click();
    });

    // 다른 어댑터로 교체된 뒤 옛 읽기가 끝난다 — 옛 어댑터를 다시 부르면 안 된다.
    await act(async () => {
      root.render(<HistoryPanel adapter={adapterB} currentUserName="홍길동" pollingIntervalMs={0} />);
    });
    await act(async () => {
      firstRead.resolve({ comments: [], latestMemo: "옛 메모", memoCount: 1 });
    });
    await flush();

    expect(fetchA).toHaveBeenCalledTimes(1);
    expect(fetchB).toHaveBeenCalledTimes(1);
    expect(shown()).toContain(SEED_ITEM.text);
    expect(shown()).not.toContain("옛 메모");
  });
});
