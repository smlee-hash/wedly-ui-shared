// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readDraft, writeDraft } from "../lib/history-draft";
import type { UnifiedComment } from "../unified/history-core";
import SectionHistoryPanel from "./SectionHistoryPanel";

// SectionHistoryPanel 이 storageId·initial 변경을 렌더 중에 바로 맞추어
// (1) 업체 전환 시 옛 업체 목록으로 새 업체 초안을 대조하지 않고
// (2) 불러오기 실패 뒤 다시 시도로 복구했을 때 이미 저장된 초안을 되살리지 않도록 막는다.

const AT = "2026-12-13T00:00:00.000Z";
const comment = (id: string, text: string): UnifiedComment => ({
  id,
  name: "김담당",
  text,
  createdAt: AT,
  source: "erp",
});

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
const textarea = () => must(container.querySelector("textarea"), "작성칸") as HTMLTextAreaElement;
const typeInto = async (el: HTMLTextAreaElement, value: string) => {
  const setter = must(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set, "textarea value 설정자");
  await act(async () => {
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("SectionHistoryPanel — 업체 전환·다시 시도 복구 시 옛 목록 대조 방지", () => {
  it("storageId 와 initial 이 함께 바뀔 때 옛 업체 목록으로 새 업체 초안을 지우지 않고 새 업체 초안을 되살린다", async () => {
    const sharedText = "동일한 초안 문구";
    writeDraft("biz-b:policy", sharedText);
    const onPersist = vi.fn(async () => {});

    // 업체 A 에는 우연히 같은 문구가 서버 목록에 이미 들어 있다.
    await act(async () => {
      root.render(
        <SectionHistoryPanel
          storageId="biz-a:policy"
          initial={[comment("a1", sharedText)]}
          onPersist={onPersist}
          ownSource="erp"
          currentUserName="김담당"
        />,
      );
    });
    await settle(0);
    await typeInto(textarea(), "A 업체 치던 글");

    // 업체 B 로 전환 — B 서버 목록에는 그 문구가 없다.
    await act(async () => {
      root.render(
        <SectionHistoryPanel
          storageId="biz-b:policy"
          initial={[comment("b1", "B 기존 기록")]}
          onPersist={onPersist}
          ownSource="erp"
          currentUserName="김담당"
        />,
      );
    });
    await settle(0);

    expect(readDraft("biz-a:policy")?.text).toBe("A 업체 치던 글");
    expect(readDraft("biz-b:policy")?.text).toBe(sharedText);
    expect(textarea().value).toBe(sharedText);
    expect(container.textContent).toContain("B 기존 기록");
    expect(container.textContent).not.toContain("A 업체 치던 글");
  });

  it("처음 불러오기에 실패했다가 다시 시도로 서버 목록을 받아 왔을 때 이미 저장된 초안을 작성칸에 되살리지 않는다", async () => {
    const alreadySaved = "떠날 때 이미 저장된 글";
    writeDraft("biz-retry:policy", alreadySaved);
    const onPersist = vi.fn(async () => {});
    const onRetryLoad = vi.fn();

    // 처음에는 loadError 상태 + 빈 initial 로 열린다.
    await act(async () => {
      root.render(
        <SectionHistoryPanel
          storageId="biz-retry:policy"
          initial={[]}
          onPersist={onPersist}
          ownSource="erp"
          currentUserName="김담당"
          loadError="네트워크 오류"
          onRetryLoad={onRetryLoad}
        />,
      );
    });
    await settle(0);
    expect(container.querySelector("textarea")).toBeNull();
    expect(readDraft("biz-retry:policy")?.text).toBe(alreadySaved);

    // 부모가 다시 시도에 성공해 loadError=null 과 서버 목록(이미 저장된 글 포함)을 함께 넘긴다.
    await act(async () => {
      root.render(
        <SectionHistoryPanel
          storageId="biz-retry:policy"
          initial={[comment("s1", alreadySaved)]}
          onPersist={onPersist}
          ownSource="erp"
          currentUserName="김담당"
          loadError={null}
          onRetryLoad={onRetryLoad}
        />,
      );
    });
    await settle(0);

    // 옛 빈 목록으로 대조해 작성칸에 되살리지 않고, 이미 저장된 초안을 정리한다.
    expect(textarea().value).toBe("");
    expect(readDraft("biz-retry:policy")).toBeNull();
    expect(container.textContent).toContain(alreadySaved);
  });
});
