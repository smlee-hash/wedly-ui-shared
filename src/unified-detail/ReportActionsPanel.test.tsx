// @vitest-environment jsdom
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BasicFilesField from "./BasicFilesField";
import ReportActionsPanel from "./ReportActionsPanel";
import type { ReportRegenStatus } from "./ReportRegenerateControl";
import type { UnifiedDetailAdapter } from "./adapter-types";

(globalThis as { React?: unknown }).React = React;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROW = { _id: "row-1", "02상호명": "가상 주식회사" };
const idleStatus = (): ReportRegenStatus => ({
  limit: 2,
  used: 0,
  remaining: 2,
  running: null,
  last: null,
  logs: [],
  disabledReason: null,
});

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
const flush = async () => {
  for (let i = 0; i < 3; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};

async function mount(node: React.ReactElement) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => { root.render(node); });
  await flush();
  return container;
}

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => { root.unmount(); });
    container.remove();
  }
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("ReportActionsPanel — 리포트 생성 버튼 묶음·위계", () => {
  it("재생성·기업인증 생성 버튼이 한 줄 묶음 안에 나란히 있고 「기록 보기」가 두 버튼 사이에 끼지 않는다", async () => {
    const container = await mount(
      <ReportActionsPanel
        row={ROW}
        reportRegenerate={{ load: vi.fn(async () => idleStatus()), start: vi.fn() }}
        certReport={{ generate: vi.fn(async () => ({ ok: true as const, fileName: "cert.pdf" })) }}
      />,
    );

    const buttons = Array.from(container.querySelectorAll("button"));
    const regen = buttons.find((b) => b.textContent?.trim() === "리포트 최신 버전으로 재생성");
    const cert = buttons.find((b) => b.textContent?.trim() === "기업인증 리포트 생성");
    const logs = buttons.find((b) => b.textContent?.trim() === "기록 보기");

    expect(regen?.tagName).toBe("BUTTON");
    expect(cert?.tagName).toBe("BUTTON");
    expect(logs?.tagName).toBe("BUTTON");
    // 두 생성 버튼은 같은 버튼 묶음 컨테이너의 직계 자식이다.
    expect(regen!.parentElement).toBe(cert!.parentElement);
    // 기록 보기는 두 버튼 뒤에 나온다(사이에 끼지 않음).
    expect(cert!.compareDocumentPosition(logs!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(container.textContent).toContain("오늘 남은 횟수 2/2");
  });
});

describe("ReportActionsPanel — 자금 제외 단추(NO.945)", () => {
  it("certReport.supportsCertOnly 면 같은 묶음에 「인증 리포트(자금 제외) 생성」이 지금 단추 바로 뒤에 붙고, 없으면 붙지 않는다", async () => {
    const generate = vi.fn(async () => ({ ok: true as const, fileName: "cert.pdf" }));
    const withFlag = await mount(
      <ReportActionsPanel
        row={ROW}
        reportRegenerate={{ load: vi.fn(async () => idleStatus()), start: vi.fn() }}
        certReport={{ generate, supportsCertOnly: true }}
      />,
    );
    const all = Array.from(withFlag.querySelectorAll("button"));
    const labels = all.map((b) => b.textContent?.trim());
    const fullAt = labels.indexOf("기업인증 리포트 생성");
    expect(fullAt).toBeGreaterThan(-1);
    expect(labels[fullAt + 1]).toBe("인증 리포트(자금 제외) 생성");
    expect(all[fullAt].parentElement).toBe(all[fullAt + 1].parentElement);

    const plain = await mount(<ReportActionsPanel row={ROW} certReport={{ generate }} />);
    expect(plain.textContent).not.toContain("자금 제외");
  });
});

describe("BasicFilesField — reportMode 빈 상태·팝업 Escape 격리", () => {
  const makeAdapter = (files: Array<{ name: string; url: string; at?: string }>): UnifiedDetailAdapter => ({
    getAllFiles: () => files,
    ownFileFields: [],
    components: {
      ErpFilesPanel: () => React.createElement("div", { "data-probe": "panel" }, "파일 패널"),
    },
  } as unknown as UnifiedDetailAdapter);

  it("reportMode 에서 파일이 없으면 차분한 빈 안내와 보조 「파일 추가」를 보여 준다", async () => {
    const container = await mount(
      <BasicFilesField
        row={ROW}
        adapter={makeAdapter([])}
        entryId="row-1"
        saveOwnField={async () => {}}
        reportMode
      />,
    );

    expect(container.textContent).toContain("첨부된 리포트가 없습니다");
    const addBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === "파일 추가");
    expect(addBtn?.tagName).toBe("BUTTON");
    // 큰 강조 테두리 버튼(border-wedly-accent)이 아닌 조용한 보조 텍스트 버튼이다.
    expect(addBtn!.className).not.toContain("border-wedly-accent");
  });

  it("첨부 팝업에서 Escape 를 누르면 팝업만 닫히고 부모 창으로 퍼지지 않는다", async () => {
    const parentEsc = vi.fn();
    window.addEventListener("keydown", parentEsc);
    try {
      const container = await mount(
        <BasicFilesField
          row={ROW}
          adapter={makeAdapter([])}
          entryId="row-1"
          saveOwnField={async () => {}}
          reportMode
        />,
      );

      const addBtn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === "파일 추가");
      await act(async () => { addBtn!.click(); });
      expect(document.body.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true");

      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });

      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(parentEsc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", parentEsc);
    }
  });
});
