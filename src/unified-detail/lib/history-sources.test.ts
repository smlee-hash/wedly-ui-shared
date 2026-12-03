import { describe, it, expect, vi } from "vitest";
import {
  createListStoreHistoryAdapter,
  createSectionStoreHistoryIO,
  createOwnFieldHistoryIO,
  parseHistoryValue,
  sectionStoreHistoryUrl,
  LIST_STORE_NOT_LOADED_MESSAGE,
  LIST_STORE_ITEM_MISSING_MESSAGE,
  type ListStoreIO,
  type ListStoreHistoryOptions,
} from "./history-sources";
import type { HistoryAdapter } from "../../components/HistoryPanel";
import type { UnifiedComment } from "../../unified/history-core";
import { failureReason, type PersistFailureKind } from "../../lib/persist-failure";

const NOW = "2026-12-02T00:00:00.000Z";

function item(
  id: string,
  text: string,
  name = "김담당",
  createdAt = "2026-01-01T00:00:00.000Z",
): UnifiedComment {
  return { id, name, text, createdAt };
}

const OLD = item("a", "옛 글");

/** 끝을 손으로 정하는 약속. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Deferred<T> = ReturnType<typeof deferred<T>>;

/** 차례를 기다리는 쓰기가 시작되도록 한 박자 넘긴다. */
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/** 호출을 적어 두는 가짜 저장소. */
function fakeIO(withLeave = true) {
  const loads: Deferred<UnifiedComment[]>[] = [];
  const persists: { next: UnifiedComment[]; done: Deferred<void> }[] = [];
  const leaves: UnifiedComment[][] = [];
  const io: ListStoreIO = {
    load: () => {
      const d = deferred<UnifiedComment[]>();
      loads.push(d);
      return d.promise;
    },
    persist: (next) => {
      const done = deferred<void>();
      persists.push({ next, done });
      return done.promise;
    },
  };
  if (withLeave) {
    io.sendOnLeave = (next) => {
      leaves.push(next);
    };
  }
  return { io, loads, persists, leaves };
}

function make(io: ListStoreIO, over: Partial<ListStoreHistoryOptions> = {}) {
  let n = 0;
  return createListStoreHistoryAdapter({
    io,
    ownSource: "erp",
    currentUserName: "홍길동",
    newId: () => `new${++n}`,
    now: () => new Date(NOW),
    ...over,
  });
}

/** 한 번 읽기까지 끝낸 연결부. */
async function loadedAdapter(
  list: UnifiedComment[] = [OLD],
  over: Partial<ListStoreHistoryOptions> = {},
) {
  const fake = fakeIO();
  const adapter = make(fake.io, over);
  const reading = adapter.fetch();
  fake.loads[0].resolve(list);
  await reading;
  return { adapter, ...fake };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** 실패해야 하는 약속에서 오류를 꺼낸다. */
async function errorOf(p: Promise<unknown>): Promise<Error & { persistKind?: PersistFailureKind }> {
  try {
    await p;
  } catch (e) {
    return e as Error & { persistKind?: PersistFailureKind };
  }
  throw new Error("실패해야 하는데 성공했다");
}

describe("createListStoreHistoryAdapter", () => {
  it("1 읽기 전에는 쓰기·떠날 때 보내기를 거절하고 저장하지 않는다", async () => {
    expect(LIST_STORE_NOT_LOADED_MESSAGE).toBe(
      "히스토리를 아직 불러오지 못해 저장하지 않았습니다. 다시 불러온 뒤 시도해 주세요.",
    );
    const { io, persists, leaves } = fakeIO();
    const adapter = make(io);

    await expect(adapter.create({ text: "x" })).rejects.toThrow(LIST_STORE_NOT_LOADED_MESSAGE);
    await expect(adapter.edit({ commentId: "a", text: "x" })).rejects.toThrow(
      LIST_STORE_NOT_LOADED_MESSAGE,
    );
    await expect(adapter.remove({ commentId: "a" })).rejects.toThrow(LIST_STORE_NOT_LOADED_MESSAGE);
    expect(() => adapter.sendDraftOnLeave!("x")).toThrow(LIST_STORE_NOT_LOADED_MESSAGE);
    expect(persists).toHaveLength(0);
    expect(leaves).toHaveLength(0);
    expect(adapter.isLoaded()).toBe(false);
  });

  it("2 읽은 뒤 새 글은 옛 목록 뒤에 붙고, 분류는 주어졌을 때만 칸이 생긴다", async () => {
    const { adapter, persists } = await loadedAdapter();

    const first = adapter.create({ text: "새 글" });
    await tick();
    expect(persists[0].next).toEqual([
      OLD,
      { id: "new1", name: "홍길동", text: "새 글", createdAt: NOW, source: "erp" },
    ]);
    expect("category" in persists[0].next[1]).toBe(false);
    // 저장이 끝나기 전에는 목록을 바꾸지 않는다.
    expect(adapter.current()).toEqual([OLD]);
    persists[0].done.resolve();
    const result = await first;
    expect(result).toEqual(persists[0].next);
    expect(result).not.toBe(persists[0].next);
    expect(adapter.current()).toEqual(result);
    expect(adapter.current()).not.toBe(adapter.current());

    const second = adapter.create({ text: "분류 글", category: "call" });
    await tick();
    expect(persists[1].next[2].category).toBe("call");
    persists[1].done.resolve();
    await second;
  });

  it("2-1 newId·now 를 안 주면 기본값으로 만든다", async () => {
    const { adapter, persists } = await loadedAdapter([], { newId: undefined, now: undefined });
    const writing = adapter.create({ text: "x" });
    await tick();
    expect(persists[0].next[0].id).toMatch(/^c_\d+_\d+$/);
    expect(Number.isNaN(Date.parse(persists[0].next[0].createdAt))).toBe(false);
    persists[0].done.resolve();
    await writing;
  });

  it("3 작성자 이름이 비면 「나」로 적는다", async () => {
    const { adapter, persists } = await loadedAdapter([], { currentUserName: "" });
    const writing = adapter.create({ text: "x" });
    await tick();
    expect(persists[0].next[0].name).toBe("나");
    persists[0].done.resolve();
    await writing;
  });

  it("4 저장이 실패하면 같은 오류를 던지고 목록은 그대로다", async () => {
    const { adapter, persists } = await loadedAdapter();
    const failure = new Error("저장 실패");
    const writing = adapter.create({ text: "x" });
    await tick();
    persists[0].done.reject(failure);
    await expect(writing).rejects.toBe(failure);
    expect(adapter.current()).toEqual([OLD]);
  });

  it("5 고치기는 같은 id 가 둘이어도 한 건만 바꾸고, 못 찾으면 저장하지 않는다", async () => {
    expect(LIST_STORE_ITEM_MISSING_MESSAGE).toBe(
      "이 기록을 찾지 못했습니다. 다른 사람이 먼저 고쳤거나 지웠을 수 있습니다. 다시 불러온 뒤 시도해 주세요.",
    );
    const first = item("dup", "첫째", "김담당", "2026-01-01T00:00:00.000Z");
    const second = item("dup", "둘째", "이담당", "2026-01-02T00:00:00.000Z");

    const picked = await loadedAdapter([first, second]);
    const byContent = picked.adapter.edit({
      commentId: "dup",
      text: "고침",
      expected: { name: second.name, text: second.text, createdAt: second.createdAt },
    });
    await tick();
    expect(picked.persists[0].next).toEqual([first, { ...second, text: "고침" }]);
    picked.persists[0].done.resolve();
    await byContent;

    const plain = await loadedAdapter([first, second]);
    const byId = plain.adapter.edit({ commentId: "dup", text: "고침" });
    await tick();
    expect(plain.persists[0].next).toEqual([{ ...first, text: "고침" }, second]);
    plain.persists[0].done.resolve();
    await byId;

    await expect(plain.adapter.edit({ commentId: "없음", text: "x" })).rejects.toThrow(
      LIST_STORE_ITEM_MISSING_MESSAGE,
    );
    expect(plain.persists).toHaveLength(1);
  });

  it("6 지우기는 같은 id 가 둘이어도 한 건만 빼고, 내용이 안 맞으면 저장하지 않는다", async () => {
    const first = item("dup", "첫째");
    const second = item("dup", "둘째");
    const { adapter, persists } = await loadedAdapter([first, second]);

    for (const expected of [
      { name: "다른 사람", text: first.text, createdAt: first.createdAt },
      { name: first.name, text: "다른 글", createdAt: first.createdAt },
      { name: first.name, text: first.text, createdAt: NOW },
    ]) {
      await expect(adapter.remove({ commentId: "dup", expected })).rejects.toThrow(
        LIST_STORE_ITEM_MISSING_MESSAGE,
      );
    }
    expect(persists).toHaveLength(0);

    const removing = adapter.remove({ commentId: "dup" });
    await tick();
    expect(persists[0].next).toEqual([second]);
    persists[0].done.resolve();
    await expect(removing).resolves.toEqual([second]);
  });

  it("7 연달아 쓰면 앞 저장이 끝난 뒤 다음 저장이 시작되고 두 글이 모두 남는다", async () => {
    const { adapter, persists } = await loadedAdapter();
    const one = adapter.create({ text: "하나" });
    const two = adapter.create({ text: "둘" });
    await tick();
    expect(persists).toHaveLength(1);
    persists[0].done.resolve();
    await one;
    await tick();
    expect(persists).toHaveLength(2);
    expect(persists[1].next.map((c) => c.text)).toEqual(["옛 글", "하나", "둘"]);
    persists[1].done.resolve();
    await two;
    expect(adapter.current().map((c) => c.text)).toEqual(["옛 글", "하나", "둘"]);
  });

  it("8 앞 저장이 실패해도 다음 저장은 실패 전 목록으로 돈다", async () => {
    const { adapter, persists } = await loadedAdapter();
    const failure = new Error("저장 실패");
    const one = adapter.create({ text: "하나" });
    const two = adapter.create({ text: "둘" });
    await tick();
    persists[0].done.reject(failure);
    await expect(one).rejects.toBe(failure);
    await tick();
    expect(persists).toHaveLength(2);
    expect(persists[1].next.map((c) => c.text)).toEqual(["옛 글", "둘"]);
    persists[1].done.resolve();
    await two;
  });

  it("9 늦게 도착한 옛 읽기는 방금 쓴 글을 지우지 않는다", async () => {
    const { adapter, loads, persists } = await loadedAdapter();
    const late = adapter.fetch();
    const writing = adapter.create({ text: "새 글" });
    await tick();
    persists[0].done.resolve();
    await writing;
    loads[1].resolve([OLD]);

    const result = await late;
    expect(result.comments.map((c) => c.text)).toEqual(["옛 글", "새 글"]);
    expect(adapter.current().map((c) => c.text)).toEqual(["옛 글", "새 글"]);

    // 저장 뒤에 시작한 읽기는 그대로 받아들인다.
    const fresh = adapter.fetch();
    loads[2].resolve([OLD]);
    await expect(fresh).resolves.toEqual({ comments: [OLD] });
  });

  it("10 읽기가 실패하면 같은 오류를 던지고 확정 목록은 건드리지 않는다", async () => {
    const { io, loads } = fakeIO();
    const adapter = make(io);
    const failure = new Error("읽기 실패");

    const first = adapter.fetch();
    loads[0].reject(failure);
    await expect(first).rejects.toBe(failure);
    expect(adapter.isLoaded()).toBe(false);

    const second = adapter.fetch();
    loads[1].resolve([OLD]);
    await second;
    const third = adapter.fetch();
    loads[2].reject(failure);
    await expect(third).rejects.toBe(failure);
    expect(adapter.isLoaded()).toBe(true);
    expect(adapter.current()).toEqual([OLD]);
  });

  it("11 떠날 때 보내기는 확정 목록에 새 글을 붙여 넘기고, 저장소에 없으면 속성도 없다", async () => {
    const { adapter, io, leaves, persists } = await loadedAdapter();
    adapter.sendDraftOnLeave!("치던 글");
    expect(leaves).toEqual([
      [OLD, { id: "new1", name: "홍길동", text: "치던 글", createdAt: NOW, source: "erp" }],
    ]);
    expect(adapter.current()).toEqual([OLD]);
    expect(persists).toHaveLength(0);

    const failure = new Error("너무 큼");
    io.sendOnLeave = () => {
      throw failure;
    };
    expect(() => adapter.sendDraftOnLeave!("x")).toThrow(failure);

    const without = make(fakeIO(false).io);
    expect(without.sendDraftOnLeave).toBeUndefined();
    expect("sendDraftOnLeave" in without).toBe(false);
  });

  it("11-1 이미지 올리기는 받은 것을 그대로 두고, 없으면 속성도 없다", () => {
    const upload = async () => "https://example.com/a.png";
    const adapter = make(fakeIO().io, { uploadImage: upload });
    const asHistoryAdapter: HistoryAdapter = adapter;
    expect(asHistoryAdapter.uploadImage).toBe(upload);
    expect("uploadImage" in make(fakeIO().io)).toBe(false);
  });

  it("12 얼린 입력으로도 동작하고 원본은 그대로다", async () => {
    const original = [item("a", "원본"), item("b", "둘")];
    const frozen = Object.freeze(
      original.map((c) => Object.freeze({ ...c })),
    ) as unknown as UnifiedComment[];
    const { adapter, persists, leaves } = await loadedAdapter(frozen);
    expect(adapter.current()).not.toBe(frozen);

    const steps = [
      () => adapter.create({ text: "새 글" }),
      () => adapter.edit({ commentId: "a", text: "고침" }),
      () => adapter.remove({ commentId: "b" }),
    ];
    for (let i = 0; i < steps.length; i++) {
      const writing = steps[i]();
      await tick();
      persists[i].done.resolve();
      await writing;
    }
    adapter.sendDraftOnLeave!("치던 글");

    expect(leaves).toHaveLength(1);
    expect(adapter.current().map((c) => c.text)).toEqual(["고침", "새 글"]);
    expect(frozen).toEqual(original);
  });

  it("18 저장이 끝나기 전에 떠나면 보내는 목록이 [확정 목록…, 저장 중인 새 글, 초안] 차례다", async () => {
    const { adapter, persists, leaves } = await loadedAdapter();

    const writing = adapter.create({ text: "저장 중인 새 글" });
    await tick();
    expect(persists).toHaveLength(1);

    adapter.sendDraftOnLeave!("초안");
    expect(leaves).toHaveLength(1);
    expect(leaves[0].map((c) => ({ id: c.id, text: c.text }))).toEqual([
      { id: "a", text: "옛 글" },
      { id: "new1", text: "저장 중인 새 글" },
      { id: "new2", text: "초안" },
    ]);
    // 저장이 아직 안 끝났으니 확정 목록은 그대로다.
    expect(adapter.current().map((c) => c.id)).toEqual(["a"]);

    persists[0].done.resolve();
    await writing;
  });

  it("19 저장이 실패한 뒤 떠나면 실패한 글은 빠지고 [확정 목록…, 초안] 만 보낸다", async () => {
    const { adapter, persists, leaves } = await loadedAdapter();

    const writing = adapter.create({ text: "실패할 새 글" });
    await tick();
    const failure = errorOf(writing);
    persists[0].done.reject(new Error("저장 실패"));
    await failure;

    adapter.sendDraftOnLeave!("초안");
    expect(leaves).toHaveLength(1);
    expect(leaves[0].map((c) => ({ id: c.id, text: c.text }))).toEqual([
      { id: "a", text: "옛 글" },
      { id: "new2", text: "초안" },
    ]);
  });

  it("20 저장이 성공한 뒤 떠나면 [확정 목록…, 방금 저장한 글, 초안] 을 보낸다", async () => {
    const { adapter, persists, leaves } = await loadedAdapter();

    const writing = adapter.create({ text: "방금 저장한 글" });
    await tick();
    persists[0].done.resolve();
    await writing;

    adapter.sendDraftOnLeave!("초안");
    expect(leaves).toHaveLength(1);
    expect(leaves[0].map((c) => ({ id: c.id, text: c.text }))).toEqual([
      { id: "a", text: "옛 글" },
      { id: "new1", text: "방금 저장한 글" },
      { id: "new2", text: "초안" },
    ]);
  });

  it("21 loadNow 가 있으면 저장 바탕은 마지막으로 읽은 목록이 아니라 저장 직전 loadNow 값이다", async () => {
    const fake = fakeIO();
    let latest: UnifiedComment[] = [OLD];
    fake.io.loadNow = () => latest;
    const adapter = make(fake.io);
    const reading = adapter.fetch();
    fake.loads[0].resolve([OLD]);
    await reading;

    // 읽은 뒤 다른 사람의 글이 더해졌다 — 마지막 읽기(cache)에는 없다.
    const other = item("b", "다른 직원의 글");
    latest = [OLD, other];
    const writing = adapter.create({ text: "새 글" });
    await tick();

    expect(fake.persists[0].next.map((c) => c.text)).toEqual(["옛 글", "다른 직원의 글", "새 글"]);
    fake.persists[0].done.resolve();
    await writing;
    // 저장이 끝나면 저장한 목록이 확정 목록이 된다(읽기가 아니라 쓰기로도 확정).
    expect(adapter.current().map((c) => c.text)).toEqual(["옛 글", "다른 직원의 글", "새 글"]);
  });

  it("21-1 loadNow 가 있으면 고치기·지우기도 저장 직전 loadNow 값 위에서 하고, 읽기 전 저장 거절은 그대로다", async () => {
    const notLoaded = fakeIO();
    notLoaded.io.loadNow = () => [OLD];
    const before = make(notLoaded.io);
    await expect(before.create({ text: "x" })).rejects.toThrow(LIST_STORE_NOT_LOADED_MESSAGE);
    expect(notLoaded.persists).toHaveLength(0);

    const fake = fakeIO();
    const other = item("b", "다른 직원의 글");
    fake.io.loadNow = () => [OLD, other];
    const adapter = make(fake.io);
    const reading = adapter.fetch();
    fake.loads[0].resolve([OLD]); // 마지막 읽기에는 다른 직원의 글이 없다
    await reading;

    // 마지막 읽기에 없던 글도 loadNow 에 있으면 고치고 지울 수 있다.
    const editing = adapter.edit({ commentId: "b", text: "고친 글" });
    await tick();
    expect(fake.persists[0].next.map((c) => c.text)).toEqual(["옛 글", "고친 글"]);
    fake.persists[0].done.resolve();
    await editing;

    const removing = adapter.remove({ commentId: "b" });
    await tick();
    expect(fake.persists[1].next.map((c) => c.text)).toEqual(["옛 글"]);
    fake.persists[1].done.resolve();
    await removing;
  });

  it("21-2 loadNow 가 없으면 지금처럼 마지막으로 읽은 목록이 바탕이다", async () => {
    const { adapter, persists } = await loadedAdapter([OLD]);

    const writing = adapter.create({ text: "새 글" });
    await tick();

    expect(persists[0].next.map((c) => c.text)).toEqual(["옛 글", "새 글"]);
    persists[0].done.resolve();
    await writing;
  });
});

describe("createSectionStoreHistoryIO", () => {
  it("13 읽기: 주소를 인코딩하고, 값이 없으면 옛 목록, 실패는 종류를 붙여 던진다", async () => {
    const url = "/api/section-store/1%2F%EA%B0%80/%EB%82%98%2F2?kind=history";
    expect(sectionStoreHistoryUrl("1/가", "나/2")).toBe(url);

    const fallbackList = [item("f", "행의 옛 글")];
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse({ success: true, data: [OLD] }),
    );
    const io = createSectionStoreHistoryIO({
      bizno: "1/가",
      sectionKey: "나/2",
      fallback: () => fallbackList,
      fetchImpl,
    });

    await expect(io.load()).resolves.toEqual([OLD]);
    expect(fetchImpl).toHaveBeenCalledWith(url, { cache: "no-store" });

    fetchImpl.mockImplementationOnce(async () => jsonResponse({ success: true, data: null }));
    const fromFallback = await io.load();
    expect(fromFallback).toEqual(fallbackList);
    expect(fromFallback).not.toBe(fallbackList);

    fetchImpl.mockImplementationOnce(async () => jsonResponse({ success: false }, 401));
    const auth = await errorOf(io.load());
    expect(auth.persistKind).toBe("auth");
    expect(auth.message).toBe(failureReason("auth"));

    fetchImpl.mockImplementationOnce(async () => jsonResponse({ success: false }));
    expect((await errorOf(io.load())).persistKind).toBe("server");

    fetchImpl.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    const network = await errorOf(io.load());
    expect(network.persistKind).toBe("network");
    expect(network.message).toBe(failureReason("network"));
  });

  it("14 저장: PUT 으로 목록을 통째 보내고 성공했을 때만 onSaved 를 한 번 부른다", async () => {
    const onSaved = vi.fn();
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(async () =>
      jsonResponse({ success: true }),
    );
    const io = createSectionStoreHistoryIO({
      bizno: "123",
      sectionKey: "cert",
      fallback: () => [],
      onSaved,
      fetchImpl,
    });

    await io.persist([OLD]);
    expect(fetchImpl).toHaveBeenCalledWith(sectionStoreHistoryUrl("123", "cert"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: [OLD] }),
    });
    expect(onSaved).toHaveBeenCalledTimes(1);

    onSaved.mockClear();
    fetchImpl.mockImplementationOnce(async () => jsonResponse({ success: false }, 500));
    expect((await errorOf(io.persist([OLD]))).persistKind).toBe("server");
    fetchImpl.mockImplementationOnce(async () => jsonResponse({ success: false }, 405));
    expect((await errorOf(io.persist([OLD]))).persistKind).toBe("auth");
    fetchImpl.mockImplementationOnce(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect((await errorOf(io.persist([OLD]))).persistKind).toBe("network");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("15 떠날 때 보내기: 60000 바이트를 넘으면 던지고, 작으면 keepalive 로 보내며 실패는 삼킨다", async () => {
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(() =>
      Promise.reject(new TypeError("Failed to fetch")),
    );
    const io = createSectionStoreHistoryIO({
      bizno: "123",
      sectionKey: "cert",
      fallback: () => [],
      fetchImpl,
    });

    // 글자 수가 아니라 바이트로 잰다(한글 한 글자 = 3바이트).
    let thrown: unknown;
    try {
      io.sendOnLeave!([item("big", "가".repeat(20000))]);
    } catch (e) {
      thrown = e;
    }
    expect((thrown as { persistKind?: unknown }).persistKind).toBe("network");
    expect(fetchImpl).not.toHaveBeenCalled();

    expect(io.sendOnLeave!([OLD])).toBeUndefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(sectionStoreHistoryUrl("123", "cert"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ value: [OLD] }),
      keepalive: true,
    });
    await tick();

    // 경계: 딱 60000 바이트는 보내고 한 바이트 더 크면 보내지 않는다.
    const base = new TextEncoder().encode(JSON.stringify({ value: [item("a", "")] })).length;
    fetchImpl.mockClear();
    io.sendOnLeave!([item("a", "x".repeat(60000 - base))]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(() => io.sendOnLeave!([item("a", "x".repeat(60000 - base + 1))])).toThrow(
      failureReason("network"),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    fetchImpl.mockImplementationOnce(() => {
      throw new TypeError("바로 던짐");
    });
    expect(io.sendOnLeave!([OLD])).toBeUndefined();
    await tick();
  });
});

describe("행 칸 저장", () => {
  it("16 칸 값을 목록으로 읽고, 저장은 JSON 문자열로 쓴다", async () => {
    const list = [OLD];
    expect(parseHistoryValue(list)).toEqual(list);
    expect(parseHistoryValue(list)).not.toBe(list);
    expect(parseHistoryValue(JSON.stringify(list))).toEqual(list);
    expect(parseHistoryValue("")).toEqual([]);
    expect(parseHistoryValue("   ")).toEqual([]);
    expect(parseHistoryValue("[깨진")).toEqual([]);
    expect(parseHistoryValue('{"a":1}')).toEqual([]);
    expect(parseHistoryValue({ a: 1 })).toEqual([]);
    expect(parseHistoryValue(5)).toEqual([]);
    expect(parseHistoryValue(null)).toEqual([]);
    expect(parseHistoryValue(undefined)).toEqual([]);

    const write = vi.fn<(json: string) => Promise<void>>(async () => {});
    const io = createOwnFieldHistoryIO({ read: () => JSON.stringify(list), write });
    await expect(io.load()).resolves.toEqual(list);
    await io.persist(list);
    expect(write).toHaveBeenCalledWith(JSON.stringify(list));
    expect("sendOnLeave" in io).toBe(false);
    // 손에 있는 최신 값을 통신 없이 바로 읽는 길 — 읽을 때마다 지금 칸 값을 본다.
    expect(io.loadNow?.()).toEqual(list);
    expect(io.loadNow?.()).not.toBe(list);

    const failure = new Error("칸 저장 실패");
    write.mockImplementationOnce(async () => {
      throw failure;
    });
    await expect(io.persist(list)).rejects.toBe(failure);
  });
});

describe("행 칸 저장 — 읽는 값이 바뀌는 경우", () => {
  it("22 칸 값이 바뀌면 loadNow 와 load 가 바뀐 값을 읽고, 연결부는 저장 때 바뀐 값 위에 덧붙인다", async () => {
    let cell: unknown = JSON.stringify([OLD]);
    const written: string[] = [];
    const adapter = make(
      createOwnFieldHistoryIO({
        read: () => cell,
        write: async (json) => {
          written.push(json);
        },
      }),
    );
    await adapter.fetch();

    const other = item("b", "다른 직원의 글");
    cell = JSON.stringify([OLD, other]);
    await adapter.create({ text: "새 글" });

    expect((JSON.parse(written[0]) as UnifiedComment[]).map((c) => c.text)).toEqual(["옛 글", "다른 직원의 글", "새 글"]);
  });

  it("22-1 분야 공용 보관함 저장소에는 loadNow 가 없다(서버 목록이 바탕이다)", () => {
    const io = createSectionStoreHistoryIO({ bizno: "123", sectionKey: "cert", fallback: () => [] });
    expect("loadNow" in io).toBe(false);
  });
});

describe("연결부 + 분야 공용 보관함", () => {
  it("17 이어 붙여 읽고 쓰면 서버 목록에 새 글이 더해진다", async () => {
    let stored: UnifiedComment[] = [OLD];
    const fetchImpl = vi.fn(async (_input: string, init?: RequestInit) => {
      if (init?.method === "PUT") stored = JSON.parse(init.body as string).value;
      return jsonResponse({ success: true, data: stored });
    });
    const adapter = make(
      createSectionStoreHistoryIO({
        bizno: "123",
        sectionKey: "cert",
        fallback: () => [],
        fetchImpl,
      }),
    );

    await expect(adapter.fetch()).resolves.toEqual({ comments: [OLD] });
    await adapter.create({ text: "새 글" });
    expect(stored.map((c) => c.text)).toEqual(["옛 글", "새 글"]);
    expect(adapter.current()).toEqual(stored);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
