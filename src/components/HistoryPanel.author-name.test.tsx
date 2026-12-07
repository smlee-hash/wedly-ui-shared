// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HistoryPanel, type HistoryAdapter } from "./HistoryPanel";
import type { UnifiedComment } from "../unified/history-core";

// NO.847 — 기업인증 변경 기록은 작성자가 name 이 아니라 author 칸에만 있다.
// 합친 「히스토리」 탭은 그 글도 함께 그리므로, name 이 없다고 화면 전체가 깨지면 안 된다.

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;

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

const render = async (comments: unknown[]) => {
  const list = comments as UnifiedComment[];
  const adapter: HistoryAdapter = {
    fetch: vi.fn(async () => ({ comments: list })),
    create: vi.fn(async () => list),
    edit: vi.fn(async () => list),
    remove: vi.fn(async () => list),
  };
  await act(async () => {
    root.render(
      <HistoryPanel adapter={adapter} currentUserName="김담당" ownSource="erp" confirmDialog={async () => true} alertDialog={() => {}} />,
    );
  });
  await act(async () => {
    await Promise.resolve();
  });
};

const at = "2026-12-07T03:00:00.000Z";
const deleteButtons = () => container.querySelectorAll('[aria-label="히스토리 삭제"]').length;

describe("작성자 이름(name)이 없는 히스토리 글", () => {
  it("author 만 있으면 그 이름으로 그리고, 다른 글도 그대로 보인다", async () => {
    await render([
      { id: "log-1", author: "이기록", text: "[기업인증 계약] 1차 변경", createdAt: at, source: "erp", auditKind: "cert-change" },
      { id: "c-1", name: "박직원", text: "일반 메모", createdAt: at, source: "erp" },
    ]);
    expect(container.textContent).toContain("이기록");
    expect(container.textContent).toContain("[기업인증 계약] 1차 변경");
    expect(container.textContent).toContain("박직원");
    expect(container.textContent).toContain("일반 메모");
  });

  it("자동 기록은 같은 이름의 사람이 봐도 지우는 단추가 없다", async () => {
    await render([
      { id: "log-1", author: "김담당", text: "자동 기록", createdAt: at, source: "erp", auditKind: "cert-change" },
      { id: "c-1", name: "김담당", text: "내 메모", createdAt: at, source: "erp" },
    ]);
    expect(container.textContent).toContain("자동 기록");
    expect(deleteButtons()).toBe(1);
  });

  it("name 과 author 가 모두 없거나 빈칸이면 「이름 없음」으로 그린다", async () => {
    await render([
      { id: "x-1", text: "이름 없는 글", createdAt: at },
      { id: "x-2", name: "", author: "  ", text: "빈칸 이름 글", createdAt: at },
    ]);
    expect(container.textContent?.match(/이름 없음/g)).toHaveLength(2);
    expect(container.textContent).toContain("이름 없는 글");
    expect(container.textContent).toContain("빈칸 이름 글");
  });
});
