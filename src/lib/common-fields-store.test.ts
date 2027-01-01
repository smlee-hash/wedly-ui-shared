import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// 저장·불러오기 실패가 「설정이 비어 있다」로 둔갑하면, 다음 저장이 3앱 공용 설정을 통째로 덮는다.
type Store = typeof import("./common-fields-store");
let store: Store;
const SAVED = { extra: ["연락처2"], excluded: ["이메일"] };
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
const fetchMock = vi.fn();

beforeEach(async () => {
  vi.resetModules();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  store = await import("./common-fields-store");
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("공통 칸 설정 — 실패를 빈 설정으로 바꾸지 않는다", () => {
  it.each([
    ["권한 없음(403)", reply(403, { success: false, error: "막힘" })],
    ["서버 오류(500)", reply(500, null)],
    ["success:false", reply(200, { success: false })],
  ])("저장 실패 — %s 이면 실패로 알리고 앞 값을 지킨다", async (_name, res) => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: SAVED }));
    await store.fetchCommonFieldsOverride();
    fetchMock.mockResolvedValueOnce(res);
    await expect(store.saveCommonFieldsOverride({ extra: [], excluded: [] })).rejects.toThrow();
    expect(store.getCachedCommonOverride()).toEqual(SAVED);
  });

  it("저장 중 연결이 끊겨도 실패로 알리고 앞 값을 지킨다", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: SAVED }));
    await store.fetchCommonFieldsOverride();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(store.saveCommonFieldsOverride({ extra: [], excluded: [] })).rejects.toThrow();
    expect(store.getCachedCommonOverride()).toEqual(SAVED);
  });

  it("저장에 성공하면 서버 값을 기억한다", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: SAVED }));
    await expect(store.saveCommonFieldsOverride(SAVED)).resolves.toEqual(SAVED);
    expect(store.getCachedCommonOverride()).toEqual(SAVED);
  });

  it("불러오기 실패는 기억하지 않아 다음에 다시 읽는다", async () => {
    fetchMock.mockResolvedValueOnce(reply(500, null));
    await expect(store.fetchCommonFieldsOverride()).resolves.toEqual({ extra: [], excluded: [] });
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: SAVED }));
    await expect(store.fetchCommonFieldsOverride()).resolves.toEqual(SAVED);
  });

  it("새로 읽기에 실패하면 앞 값을 지킨다", async () => {
    fetchMock.mockResolvedValueOnce(reply(200, { success: true, data: SAVED }));
    await store.fetchCommonFieldsOverride();
    fetchMock.mockResolvedValueOnce(reply(500, null));
    await expect(store.refreshCommonFieldsOverride()).resolves.toEqual(SAVED);
  });
});
