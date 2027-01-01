// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 못 불러온 설정 위에서 칸을 옮기면 3앱 공용 설정에 그 한 칸만 남는다 — 못 읽었으면 잠근다.
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let container: HTMLElement;
let root: Root;
let common: () => unknown;
let hiddenReply: () => unknown;
const puts: unknown[] = [];

beforeEach(async () => {
  env.IS_REACT_ACT_ENVIRONMENT = true;
  puts.length = 0;
  common = () => reply(200, { success: true, data: { extra: ["연락처2"], excluded: [] } });
  hiddenReply = () => reply(200, { success: true, data: { hidden: [] } });
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      puts.push(JSON.parse(String(init.body)));
      return reply(500, null);
    }
    return url.includes("common-fields") ? common() : hiddenReply();
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

const settle = () =>
  act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
  });
const button = (text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.includes(text));
const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? "";

async function mount(props: Record<string, unknown> = {}) {
  const { CommonFieldsAdmin } = await import("./CommonFieldsAdmin");
  await act(async () => {
    root.render(<CommonFieldsAdmin canManageCommon {...props} />);
  });
  await settle();
}

describe("공통 칸 관리 — 못 불러오면 잠근다", () => {
  it.each([
    ["공통 설정", () => { common = () => reply(500, null); }],
    ["숨김 설정", () => { hiddenReply = () => reply(500, null); }],
  ])("%s을 못 읽으면 칸 단추 대신 안내와 다시 불러오기를 보인다", async (_name, breakIt) => {
    breakIt();
    await mount();
    expect(alertText()).toContain("불러오지 못했습니다");
    expect(button("커스텀으로")).toBeUndefined();
    common = () => reply(200, { success: true, data: { extra: [], excluded: [] } });
    hiddenReply = () => reply(200, { success: true, data: { hidden: [] } });
    await act(async () => {
      button("다시 불러오기")!.click();
    });
    await settle();
    expect(button("커스텀으로")).toBeTruthy();
    expect(alertText()).toBe("");
  });

  it("직접 추가 칸 목록을 못 읽어도 잠근다", async () => {
    const loadDefs = async () => {
      throw new Error("x");
    };
    await mount({ loadDefs, saveDefs: async () => ({ ok: true }) });
    expect(alertText()).toContain("불러오지 못했습니다");
    expect(button("커스텀으로")).toBeUndefined();
  });

  it("부르는 쪽이 다시 그려도(새 loadDefs) 설정을 또 읽지 않는다", async () => {
    const loadDefs = vi.fn(async () => []);
    const props = () => ({ loadDefs: () => loadDefs(), saveDefs: async () => ({ ok: true }) });
    await mount(props());
    await mount(props());
    expect(loadDefs).toHaveBeenCalledTimes(1);
  });

  it("저장에 실패하면 안내하고, 다시 눌러도 앞 설정을 지킨 채 보낸다", async () => {
    await mount();
    await act(async () => {
      button("커스텀으로")!.click();
    });
    await settle();
    expect(alertText()).toContain("저장에 실패했습니다");
    await act(async () => {
      button("커스텀으로")!.click();
    });
    await settle();
    expect(puts).toHaveLength(2);
    expect((puts[1] as { extra: string[] }).extra).toEqual(["연락처2"]);
  });

  it("숨기기 저장에 실패하면 안내하고 눈 단추를 되돌린다", async () => {
    await mount();
    const eye = () => container.querySelector<HTMLButtonElement>('button[aria-label="이 앱에서 숨김"]:not([disabled])')!;
    await act(async () => {
      eye().click();
    });
    await settle();
    expect(puts).toHaveLength(1);
    expect(alertText()).toContain("저장에 실패했습니다");
    expect(eye().getAttribute("aria-pressed")).toBe("false");
  });
});
