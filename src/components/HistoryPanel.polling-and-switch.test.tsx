// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readDraft, writeDraft } from "../lib/history-draft";
import type { UnifiedComment } from "../unified/history-core";
import { HistoryPanel, type HistoryAdapter, type HistoryFetchResult } from "./HistoryPanel";

// 공용 히스토리 패널의 느린 폴링 정체 방지·일부 분야 실패 대조 보류 재시도·업체 전환 상태 초기화 회귀 시험.

const AT = "2026-12-13T00:00:00.000Z";
const ITEM_A: UnifiedComment = { id: "a1", name: "김담당", text: "A 업체 기록", createdAt: AT, source: "erp" };
const ITEM_B: UnifiedComment = { id: "b1", name: "이담당", text: "B 업체 기록", createdAt: "2026-12-13T00:01:00.000Z", source: "erp" };
const ITEM_A2: UnifiedComment = { id: "a2", name: "김담당", text: "A 업체 추가 기록", createdAt: "2026-12-13T00:02:00.000Z", source: "erp" };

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

const settle = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const shown = () => container.textContent ?? "";
const textarea = () => must(container.querySelector("textarea"), "작성칸") as HTMLTextAreaElement;
const typeInto = async (el: HTMLTextAreaElement, value: string) => {
  const setter = must(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set, "textarea value 설정자");
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const clickButton = async (el: Element | null | undefined, what: string) => {
  const target = must(el, what) as HTMLElement;
  await act(async () => {
    target.click();
  });
  await settle(0);
};
const makeAdapter = (fetchImpl: HistoryAdapter["fetch"], createImpl?: HistoryAdapter["create"]): HistoryAdapter => ({
  fetch: fetchImpl,
  create: createImpl ?? vi.fn(async () => []),
  edit: vi.fn(async () => []),
  remove: vi.fn(async () => []),
});

describe("HistoryPanel — 자동 새로고침 주기보다 조회 응답이 오래 걸릴 때 정체 방지", () => {
  it("조회가 폴링 주기보다 계속 오래 걸려도 진행 중 폴링이 겹쳐 앞 결과를 버리지 않고 목록·메모·쓰다 만 글 대조를 반영한다", async () => {
    writeDraft("slow-co", "쓰다 만 느린 글");
    const first = deferred<HistoryFetchResult>();
    const second = deferred<HistoryFetchResult>();
    const fetch = vi
      .fn<HistoryAdapter["fetch"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    const onCountChange = vi.fn();
    const adapter = makeAdapter(fetch);

    await act(async () => {
      root.render(
        <HistoryPanel
          adapter={adapter}
          currentUserName="김담당"
          draftId="slow-co"
          pollingIntervalMs={5000}
          onCountChange={onCountChange}
        />,
      );
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(textarea().readOnly).toBe(true);

    // 5초·10초 폴링 주기가 두 번 지나도 앞 조회가 아직 진행 중이면 겹쳐 출발시키지 않는다.
    await settle(5000);
    await settle(5000);
    expect(fetch).toHaveBeenCalledTimes(1);

    // 11초 시점에 첫 조회가 끝나면 버려지지 않고 목록·메모·쓰다 만 글 대조가 모두 반영된다.
    await act(async () => {
      first.resolve({ comments: [ITEM_A], latestMemo: "외부 메모 1", memoCount: 2 });
    });
    await settle(0);

    expect(shown()).toContain(ITEM_A.text);
    expect(shown()).toContain("외부 시스템 메모 (총 2건)");
    expect(shown()).toContain("외부 메모 1");
    expect(onCountChange).toHaveBeenLastCalledWith(1);
    expect(textarea().readOnly).toBe(false);
    expect(textarea().value).toBe("쓰다 만 느린 글");

    // 앞 조회가 끝난 뒤 다음 폴링 주기가 오면 새 조회가 정상적으로 출발하고, 그 조회도 느려도 버려지지 않는다.
    await settle(5000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await settle(5000);
    expect(fetch).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.resolve({ comments: [ITEM_A, ITEM_A2], latestMemo: "외부 메모 2", memoCount: 3 });
    });
    await settle(0);

    expect(shown()).toContain(ITEM_A2.text);
    expect(shown()).toContain("외부 시스템 메모 (총 3건)");
    expect(shown()).toContain("외부 메모 2");
    expect(onCountChange).toHaveBeenLastCalledWith(2);
  });

  it("느린 조회가 진행 중이어도 사용자가 「다시 시도」를 누르면 새 조회가 앞 조회를 대체한다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const first = deferred<HistoryFetchResult>();
    const slowPoll = deferred<HistoryFetchResult>();
    const manualRetry = deferred<HistoryFetchResult>();
    const fetch = vi
      .fn<HistoryAdapter["fetch"]>()
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => slowPoll.promise)
      .mockImplementationOnce(() => manualRetry.promise);
    const adapter = makeAdapter(fetch);

    await act(async () => {
      root.render(<HistoryPanel adapter={adapter} currentUserName="김담당" pollingIntervalMs={5000} />);
    });
    await act(async () => {
      first.reject(new Error("일시 오류"));
    });
    await settle(0);
    expect(shown()).toContain("기록을 불러오지 못했어요");

    // 5초 뒤 폴링 재시도가 느리게 걸린 상태
    await settle(5000);
    expect(fetch).toHaveBeenCalledTimes(2);

    // 사용자가 직접 「다시 시도」를 누르면 진행 중 폴링을 기다리지 않고 바로 새 조회를 보낸다.
    const retryBtn = [...container.querySelectorAll("button")].find((b) => b.textContent?.includes("다시 시도"));
    await clickButton(retryBtn, "다시 시도 단추");
    expect(fetch).toHaveBeenCalledTimes(3);

    // 뒤늦게 끝난 옛 폴링 결과는 버려지고, 수동 재시도 결과가 반영된다.
    await act(async () => {
      slowPoll.resolve({ comments: [ITEM_A] });
    });
    await settle(0);
    expect(shown()).not.toContain(ITEM_A.text);

    await act(async () => {
      manualRetry.resolve({ comments: [ITEM_B] });
    });
    await settle(0);
    expect(shown()).toContain(ITEM_B.text);
    expect(shown()).not.toContain("기록을 불러오지 못했어요");
    errorSpy.mockRestore();
  });
});

describe("HistoryPanel — 일부 분야 읽기 실패로 담아 둔 글 대조가 보류됐을 때 안내·다시 시도", () => {
  it("자동 새로고침이 없어도 대조 보류 안내와 다시 시도 단추가 보이고, 다시 시도해 해당 분야가 읽히면 대조 후 잠금이 풀린다", async () => {
    writeDraft("co-1:gov", "정부지원금 초안");
    const fetch = vi
      .fn<HistoryAdapter["fetch"]>()
      // 1회: tax 만 읽히고 gov 는 빠짐(일부 분야 실패)
      .mockResolvedValueOnce({
        comments: [ITEM_A],
        draftCheckTexts: [ITEM_A.text],
        draftCheckTextsByScope: { tax: [ITEM_A.text] },
      })
      // 2회(첫 다시 시도): 여전히 gov 실패
      .mockResolvedValueOnce({
        comments: [ITEM_A],
        draftCheckTexts: [ITEM_A.text],
        draftCheckTextsByScope: { tax: [ITEM_A.text] },
      })
      // 3회(둘째 다시 시도): gov 도 성공(서버에 초안 없음)
      .mockResolvedValueOnce({
        comments: [ITEM_A, ITEM_B],
        draftCheckTexts: [ITEM_A.text, ITEM_B.text],
        draftCheckTextsByScope: { tax: [ITEM_A.text], gov: [ITEM_B.text] },
      });
    const adapter = makeAdapter(fetch);

    await act(async () => {
      root.render(
        <HistoryPanel
          adapter={adapter}
          currentUserName="김담당"
          draftId="co-1"
          draftScope="gov"
          pollingIntervalMs={0}
        />,
      );
    });
    await settle(0);

    // 확인 중으로만 멈추지 않고 실패 안내와 다시 시도 단추가 보인다.
    expect(textarea().readOnly).toBe(true);
    expect(textarea().placeholder).not.toContain("확인하는 중입니다");
    const deferredBox = must(container.querySelector("[data-history-draft-deferred]"), "대조 보류 안내");
    expect(deferredBox.textContent).toContain("불러오지 못해");
    const retryBtn = must(container.querySelector("[data-history-draft-retry]"), "대조 다시 시도 단추");

    // 1차 다시 시도도 gov 가 빠져 있으면 안내와 단추가 다시 보인다.
    await clickButton(retryBtn, "대조 다시 시도 단추");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(textarea().readOnly).toBe(true);
    expect(must(container.querySelector("[data-history-draft-deferred]"), "대조 보류 안내").textContent).toContain("불러오지 못해");

    // 2차 다시 시도에서 gov 가 읽히면 초안을 되살리고 잠금과 안내를 모두 푼다.
    await clickButton(container.querySelector("[data-history-draft-retry]"), "대조 다시 시도 단추");
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(textarea().readOnly).toBe(false);
    expect(textarea().value).toBe("정부지원금 초안");
    expect(container.querySelector("[data-history-draft-deferred]")).toBeNull();
  });
});

describe("HistoryPanel — 창을 닫지 않는 업체 전환 및 draftId 비움·첫 배정", () => {
  it("씨앗 없는 경로에서 업체(draftId)가 바뀌고 새 업체 첫 읽기가 실패하면 옛 업체 목록·메모가 남지 않고 입력이 잠긴다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const adapterA = makeAdapter(vi.fn(async () => ({ comments: [ITEM_A], latestMemo: "A 외부 메모", memoCount: 2 })));
    const bGate = deferred<HistoryFetchResult>();
    const adapterB = makeAdapter(vi.fn(() => bGate.promise));

    await act(async () => {
      root.render(<HistoryPanel adapter={adapterA} currentUserName="김담당" draftId="company-a" />);
    });
    await settle(0);
    expect(shown()).toContain(ITEM_A.text);
    expect(shown()).toContain("A 외부 메모");

    // B 업체로 전환(씨앗 없음) — B 읽기 전부터 A 목록·메모가 비워지고 로딩 상태가 된다.
    await act(async () => {
      root.render(<HistoryPanel adapter={adapterB} currentUserName="김담당" draftId="company-b" />);
    });
    expect(shown()).not.toContain(ITEM_A.text);
    expect(shown()).not.toContain("A 외부 메모");
    expect(must(container.querySelector(".animate-spin"), "로딩 표시").classList.contains("animate-spin")).toBe(true);

    // B 첫 읽기가 실패하면 A 목록이 남지 않고 오류 안내 + 입력 잠금이 적용된다.
    await act(async () => {
      bGate.reject(new Error("B 업체 읽기 실패"));
    });
    await settle(0);
    expect(shown()).not.toContain(ITEM_A.text);
    expect(shown()).toContain("기록을 불러오지 못했어요");
    expect(container.querySelector("textarea")).toBeNull();
    errorSpy.mockRestore();
  });

  it("읽기 전용(draftId=undefined) 업체 A에서 쓰기 가능(draftId 지정) 업체 B로 바뀌면 A 목록·읽기 상태를 초기화하고 B 읽기를 기다려 대조한다", async () => {
    const sharedText = "우연히 같은 초안";
    writeDraft("company-b", sharedText);
    const adapterA = makeAdapter(
      vi.fn(async () => ({ comments: [{ ...ITEM_A, text: sharedText }], latestMemo: "A 메모", memoCount: 1 })),
    );
    const bGate = deferred<HistoryFetchResult>();
    const adapterB = makeAdapter(vi.fn(() => bGate.promise));

    await act(async () => {
      root.render(<HistoryPanel adapter={adapterA} currentUserName="김담당" readOnly />);
    });
    await settle(0);
    expect(shown()).toContain(sharedText);
    expect(shown()).toContain("A 메모");

    // 업체 B(새 adapter + draftId 첫 배정)로 전환 — A 목록은 비워지고 B 초안은 A 목록으로 지워지지 않는다.
    await act(async () => {
      root.render(<HistoryPanel adapter={adapterB} currentUserName="김담당" draftId="company-b" />);
    });
    expect(shown()).not.toContain("A 메모");
    expect(textarea().readOnly).toBe(true);
    expect(readDraft("company-b")?.text).toBe(sharedText);

    await act(async () => {
      bGate.resolve({ comments: [ITEM_B] });
    });
    await settle(0);
    expect(shown()).toContain(ITEM_B.text);
    expect(textarea().readOnly).toBe(false);
    expect(textarea().value).toBe(sharedText);
  });

  it("같은 업체에서 adapter 변경 없이 draftId 가 undefined → 값으로 배정되면 기존 목록과 읽기를 유지한다", async () => {
    const fetch = vi.fn<HistoryAdapter["fetch"]>(async () => ({ comments: [ITEM_A] }));
    const adapter = makeAdapter(fetch);

    await act(async () => {
      root.render(<HistoryPanel adapter={adapter} currentUserName="김담당" readOnly />);
    });
    await settle(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(shown()).toContain(ITEM_A.text);

    await act(async () => {
      root.render(<HistoryPanel adapter={adapter} currentUserName="김담당" draftId="same-co" />);
    });
    await settle(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(shown()).toContain(ITEM_A.text);
  });

  it("업체 A(draftId 있음) → 읽기 전용 업체 B(draftId=undefined·새 adapter) → 업체 A(새 adapter) 왕복에서도 목록과 초안이 섞이지 않는다", async () => {
    const adapterA1 = makeAdapter(vi.fn(async () => ({ comments: [ITEM_A] })));
    const adapterB = makeAdapter(vi.fn(async () => ({ comments: [ITEM_B] })));
    const adapterA2 = makeAdapter(vi.fn(async () => ({ comments: [ITEM_A2] })));

    await act(async () => {
      root.render(<HistoryPanel adapter={adapterA1} currentUserName="김담당" draftId="company-a" />);
    });
    await settle(0);
    await typeInto(textarea(), "A에서 치던 글");
    await settle(0);

    // 읽기 전용 업체 B 로 전환 — A 글은 A 열쇠에 보관되고 화면은 B 목록으로 바뀐다.
    await act(async () => {
      root.render(<HistoryPanel adapter={adapterB} currentUserName="김담당" readOnly />);
    });
    await settle(0);
    expect(readDraft("company-a")?.text).toBe("A에서 치던 글");
    expect(shown()).toContain(ITEM_B.text);
    expect(shown()).not.toContain(ITEM_A.text);

    // 다시 업체 A 로 돌아오면 A 초안이 되살아나고 B 목록은 사라진다.
    await act(async () => {
      root.render(<HistoryPanel adapter={adapterA2} currentUserName="김담당" draftId="company-a" />);
    });
    await settle(0);
    expect(shown()).toContain(ITEM_A2.text);
    expect(shown()).not.toContain(ITEM_B.text);
    expect(textarea().value).toBe("A에서 치던 글");
  });

  it("첫 읽기 전에 draftId 가 비워지면 작성칸 대조 잠금이 즉시 풀린다", async () => {
    writeDraft("temp-co", "잠겨 있던 초안");
    const gate = deferred<HistoryFetchResult>();
    const adapter = makeAdapter(vi.fn(() => gate.promise));

    await act(async () => {
      root.render(<HistoryPanel adapter={adapter} currentUserName="김담당" draftId="temp-co" />);
    });
    expect(textarea().readOnly).toBe(true);
    expect(textarea().placeholder).toBe("쓰다 만 글을 확인하는 중입니다…");

    // 첫 읽기가 끝나기 전에 draftId 를 비운다 → 잠금이 남아 있지 않아야 한다.
    await act(async () => {
      root.render(<HistoryPanel adapter={adapter} currentUserName="김담당" draftId={undefined} />);
    });
    expect(textarea().readOnly).toBe(false);
    expect(textarea().placeholder).toContain("히스토리를 입력하세요");
    expect(readDraft("temp-co")?.text).toBe("잠겨 있던 초안");
  });

  it("넓은 상세창처럼 창을 닫지 않고 업체끼리 바꿔도 앞 업체 초안은 앞 업체 열쇠에 남고 다음 업체 초안이 되살아난다", async () => {
    writeDraft("no-biz-b", "B 업체 미리 담아 둔 글");
    const adapterA = makeAdapter(vi.fn(async () => ({ comments: [ITEM_A] })));
    const adapterB = makeAdapter(vi.fn(async () => ({ comments: [ITEM_B] })));

    await act(async () => {
      root.render(<HistoryPanel pageId="no-biz-a" draftId="no-biz-a" adapter={adapterA} currentUserName="김담당" />);
    });
    await settle(0);
    await typeInto(textarea(), "A 업체 치던 글");

    await act(async () => {
      root.render(<HistoryPanel pageId="no-biz-b" draftId="no-biz-b" adapter={adapterB} currentUserName="김담당" />);
    });
    await settle(0);

    expect(readDraft("no-biz-a")?.text).toBe("A 업체 치던 글");
    expect(textarea().value).toBe("B 업체 미리 담아 둔 글");
    expect(shown()).toContain(ITEM_B.text);
    expect(shown()).not.toContain(ITEM_A.text);
  });
});
