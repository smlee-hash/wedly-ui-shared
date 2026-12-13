// 분야별 히스토리 연결부를 하나로 묶는 연결부(createUnifiedHistoryAdapter) 시험. 화면 없이 가짜 연결부만 쓴다.
import { describe, it, expect, vi } from "vitest";
import {
  createUnifiedHistoryAdapter,
  UNIFIED_NO_WRITABLE_MESSAGE,
  UNIFIED_NOT_MODIFIABLE_MESSAGE,
  type UnifiedHistoryAdapter,
  type UnifiedHistorySource,
  type UnifiedHistoryState,
} from "./unified-history-adapter";
import { LIST_STORE_ITEM_MISSING_MESSAGE } from "./history-sources";
import { ALL_DOMAIN_FILTER, ambiguousModifyMessage } from "../../unified/unified-history";
import type { HistoryFetchResult } from "../../components/HistoryPanel";
import type { UnifiedComment } from "../../unified/history-core";

type Adapter = UnifiedHistorySource["adapter"];
type UploadImage = NonNullable<Adapter["uploadImage"]>;

function item(id: string, text: string, createdAt: string, name = "김담당"): UnifiedComment {
  return { id, name, text, createdAt };
}

const ERP_ONLY = item("e1", "ERP 글", "2026-01-02T00:00:00.000Z");
const HIVE_ONLY = item("h1", "하이브 글", "2026-01-03T00:00:00.000Z", "이담당");
const SHARED = item("s1", "같은 글", "2026-01-01T00:00:00.000Z", "박담당");
const NEWER = item("n1", "새 글", "2026-01-05T00:00:00.000Z", "홍길동");
const LATER = item("p1", "나중에 생긴 글", "2026-01-04T00:00:00.000Z");

const LABELS: Record<string, string> = { erp: "ERP", hive: "하이브" };
const labelOf = (key: string) => LABELS[key];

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

/** 실패해야 하는 약속에서 오류를 꺼낸다. */
async function errorOf(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("실패해야 하는데 성공했다");
}

const ids = (list: { id: string }[]) => list.map((c) => c.id);

type FakeOptions = { writable?: boolean; poll?: boolean; upload?: boolean };

/** 호출을 적어 두고, 부를 때마다 끝을 손으로 정하는 약속을 하나씩 내주는 가짜 분야 연결부. */
function fakeDomain(key: string, options: FakeOptions = {}) {
  const reads: Deferred<HistoryFetchResult>[] = [];
  const creates: Deferred<UnifiedComment[]>[] = [];
  const edits: Deferred<UnifiedComment[]>[] = [];
  const removes: Deferred<UnifiedComment[]>[] = [];
  const queue = <T>(list: Deferred<T>[]) => {
    const d = deferred<T>();
    list.push(d);
    return d.promise;
  };
  const fetch = vi.fn<Adapter["fetch"]>(() => queue(reads));
  const create = vi.fn<Adapter["create"]>(() => queue(creates));
  const edit = vi.fn<Adapter["edit"]>(() => queue(edits));
  const remove = vi.fn<Adapter["remove"]>(() => queue(removes));
  const uploadImage = vi.fn<UploadImage>(() => Promise.resolve(`url:${key}`));
  const source: UnifiedHistorySource = {
    key,
    adapter: { fetch, create, edit, remove, ...(options.upload ? { uploadImage } : {}) },
    writable: options.writable ?? true,
    ...(options.poll === undefined ? {} : { poll: options.poll }),
  };
  return { key, source, fetch, create, edit, remove, uploadImage, reads, creates, edits, removes };
}

type FakeDomain = ReturnType<typeof fakeDomain>;

/** 묶음 연결부와, 화면이 정하는 값(분야 단추·기록할 곳)·onChange 기록. */
function build(fakes: FakeDomain[], over: { labelOf?: (key: string) => string } = {}) {
  const view: { filter: string; compose: string | null } = { filter: ALL_DOMAIN_FILTER, compose: null };
  const changes: UnifiedHistoryState[] = [];
  const adapter = createUnifiedHistoryAdapter({
    sources: fakes.map((f) => f.source),
    getFilter: () => view.filter,
    getComposeDomain: () => view.compose,
    onChange: (state) => {
      changes.push(state);
    },
    ...over,
  });
  return { adapter, view, changes };
}

/** 첫 읽기를 시작하고, 분야마다 준 목록으로 끝낸다. */
async function readFirst(adapter: UnifiedHistoryAdapter, answers: [FakeDomain, UnifiedComment[]][]) {
  const reading = adapter.fetch();
  for (const [fake, comments] of answers) fake.reads[0].resolve({ comments });
  return reading;
}

/** 두 분야(erp·hive) 모두에 같은 기록 SHARED 가 든 상태. */
async function sharedSetup(options: { erp?: FakeOptions; hive?: FakeOptions; labelOf?: (key: string) => string } = {}) {
  const erp = fakeDomain("erp", options.erp);
  const hive = fakeDomain("hive", options.hive);
  const built = build([erp, hive], options.labelOf ? { labelOf: options.labelOf } : {});
  await readFirst(built.adapter, [[erp, [SHARED]], [hive, [SHARED]]]);
  return { erp, hive, ...built };
}

describe("createUnifiedHistoryAdapter", () => {
  it("1 첫 읽기: 모든 분야를 한 번씩 읽고 작성 시각 순으로 합친다. 두 분야의 같은 기록은 한 건", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter } = build([erp, hive]);

    const result = await readFirst(adapter, [
      [erp, [ERP_ONLY, SHARED]],
      [hive, [HIVE_ONLY, SHARED]],
    ]);

    expect(erp.fetch).toHaveBeenCalledTimes(1);
    expect(hive.fetch).toHaveBeenCalledTimes(1);
    expect(ids(result.comments)).toEqual(["s1", "e1", "h1"]);
    expect(adapter.state().merged.map((m) => m.domains)).toEqual([["erp", "hive"], ["erp"], ["hive"]]);
  });

  it("2 getFilter 가 분야 키면 그 분야 기록만 돌려주고, 값을 바꾸면 다음 fetch 에 바로 따른다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter, view } = build([erp, hive]);
    const all = await readFirst(adapter, [
      [erp, [ERP_ONLY, SHARED]],
      [hive, [HIVE_ONLY, SHARED]],
    ]);
    expect(ids(all.comments)).toEqual(["s1", "e1", "h1"]);

    view.filter = "hive";
    expect(ids((await adapter.fetch()).comments)).toEqual(["s1", "h1"]);

    view.filter = "erp";
    expect(ids((await adapter.fetch()).comments)).toEqual(["s1", "e1"]);
  });

  it("3 두 번째 fetch: poll 분야만 다시 부르고 poll 없는 분야는 다시 안 부른다", async () => {
    const erp = fakeDomain("erp", { poll: true });
    const hive = fakeDomain("hive");
    const { adapter } = build([erp, hive]);
    await readFirst(adapter, [
      [erp, [ERP_ONLY]],
      [hive, [HIVE_ONLY]],
    ]);

    const second = adapter.fetch();
    erp.reads[1].resolve({ comments: [ERP_ONLY, LATER] });
    const result = await second;

    expect(erp.fetch).toHaveBeenCalledTimes(2);
    expect(hive.fetch).toHaveBeenCalledTimes(1);
    expect(ids(result.comments)).toEqual(["e1", "h1", "p1"]);
  });

  it("4 한 분야 첫 읽기가 실패하면 나머지로 돌려주고 failed 에 담는다. 다음 fetch 에 그 분야를 다시 불러 성공하면 failed 에서 빠지고 loaded 에 든다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter } = build([erp, hive]);

    const reading = adapter.fetch();
    erp.reads[0].resolve({ comments: [ERP_ONLY] });
    hive.reads[0].reject(new Error("하이브 읽기 실패"));
    const first = await reading;

    expect(ids(first.comments)).toEqual(["e1"]);
    expect(adapter.state().failed).toEqual(["hive"]);
    expect(adapter.state().loaded).toEqual(["erp"]);

    const second = adapter.fetch();
    hive.reads[1].resolve({ comments: [HIVE_ONLY] });
    const result = await second;

    expect(erp.fetch).toHaveBeenCalledTimes(1);
    expect(hive.fetch).toHaveBeenCalledTimes(2);
    expect(ids(result.comments)).toEqual(["e1", "h1"]);
    expect(adapter.state().failed).toEqual([]);
    expect(adapter.state().loaded).toEqual(["erp", "hive"]);
  });

  it("5 모든 분야가 실패하면 sources 순서 첫 분야의 오류 객체를 그대로 던진다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter, changes } = build([erp, hive]);
    const erpError = new Error("ERP 읽기 실패");
    const hiveError = new Error("하이브 읽기 실패");

    const reading = adapter.fetch();
    // 뒤 분야가 먼저 실패해도 던지는 것은 sources 순서의 첫 분야 오류다.
    hive.reads[0].reject(hiveError);
    erp.reads[0].reject(erpError);

    expect(await errorOf(reading)).toBe(erpError);
    expect(adapter.state().loaded).toEqual([]);
    expect(adapter.state().failed).toEqual(["erp", "hive"]);
    expect(changes).toHaveLength(1);
    expect(changes[0].failed).toEqual(["erp", "hive"]);
  });

  it("6 이미 읽은 poll 분야의 다시 읽기가 실패하면 옛 목록을 두고 failed 에 담고 던지지 않는다", async () => {
    const erp = fakeDomain("erp", { poll: true });
    const hive = fakeDomain("hive", { poll: true });
    const { adapter } = build([erp, hive]);
    await readFirst(adapter, [
      [erp, [ERP_ONLY]],
      [hive, [HIVE_ONLY]],
    ]);

    const second = adapter.fetch();
    erp.reads[1].reject(new Error("ERP 다시 읽기 실패"));
    hive.reads[1].reject(new Error("하이브 다시 읽기 실패"));
    const result = await second;

    expect(ids(result.comments)).toEqual(["e1", "h1"]);
    expect(adapter.state().lists).toEqual([
      { domain: "erp", comments: [ERP_ONLY] },
      { domain: "hive", comments: [HIVE_ONLY] },
    ]);
    expect(adapter.state().loaded).toEqual(["erp", "hive"]);
    expect(adapter.state().failed).toEqual(["erp", "hive"]);

    // 다시 읽기가 성공하면 failed 에서 빠진다.
    const third = adapter.fetch();
    erp.reads[2].resolve({ comments: [ERP_ONLY, LATER] });
    hive.reads[2].resolve({ comments: [HIVE_ONLY] });
    expect(ids((await third).comments)).toEqual(["e1", "h1", "p1"]);
    expect(adapter.state().failed).toEqual([]);
  });

  it("7 쓰기가 끝나기 전에 시작한 읽기가 쓰기보다 늦게 끝나면 그 읽기 결과를 버린다(쓴 글이 남는다)", async () => {
    const erp = fakeDomain("erp", { poll: true });
    const { adapter, view } = build([erp]);
    view.compose = "erp";
    await readFirst(adapter, [[erp, [ERP_ONLY]]]);

    // 쓰기 전에 시작한 읽기 — 아직 끝나지 않았다.
    const lateRead = adapter.fetch();
    const writing = adapter.create({ text: "새 글" });
    erp.creates[0].resolve([ERP_ONLY, NEWER]);
    await writing;

    // 쓰기보다 늦게, 쓴 글이 없는 옛 목록으로 끝난다.
    erp.reads[1].resolve({ comments: [ERP_ONLY] });
    const result = await lateRead;

    expect(ids(result.comments)).toEqual(["e1", "n1"]);
    expect(adapter.state().lists).toEqual([{ domain: "erp", comments: [ERP_ONLY, NEWER] }]);

    // 쓰기가 끝난 뒤에 시작한 읽기는 다시 반영된다.
    const next = adapter.fetch();
    erp.reads[2].resolve({ comments: [ERP_ONLY, NEWER, LATER] });
    expect(ids((await next).comments)).toEqual(["e1", "p1", "n1"]);
  });

  it("8 create: 기록할 곳 분야에만 { text, category } 를 그대로 한 번 보내고, 결과를 반영해 거른 목록을 돌려준다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter, view } = build([erp, hive]);
    await readFirst(adapter, [
      [erp, [ERP_ONLY]],
      [hive, [HIVE_ONLY]],
    ]);
    view.compose = "hive";
    view.filter = "hive";
    expect(adapter.lastWriteDomain()).toBe(null);

    const creating = adapter.create({ text: "새 글", category: "c1" });
    hive.creates[0].resolve([HIVE_ONLY, NEWER]);
    const result = await creating;

    expect(hive.create).toHaveBeenCalledTimes(1);
    expect(hive.create).toHaveBeenCalledWith({ text: "새 글", category: "c1" });
    expect(erp.create).toHaveBeenCalledTimes(0);
    // 분야 단추가 하이브라서 하이브 기록만 돌아온다.
    expect(ids(result)).toEqual(["h1", "n1"]);
    expect(adapter.lastWriteDomain()).toBe("hive");
    expect(adapter.state().lists).toEqual([
      { domain: "erp", comments: [ERP_ONLY] },
      { domain: "hive", comments: [HIVE_ONLY, NEWER] },
    ]);

    // category 를 안 주면 칸 없이 보내고, 「전체」면 전체 목록이 돌아온다.
    view.compose = "erp";
    view.filter = ALL_DOMAIN_FILTER;
    const second = adapter.create({ text: "둘째 글" });
    erp.creates[0].resolve([ERP_ONLY, LATER]);
    const all = await second;
    const sent = erp.create.mock.calls[0][0];
    expect(sent).toEqual({ text: "둘째 글" });
    expect("category" in sent).toBe(false);
    expect(adapter.lastWriteDomain()).toBe("erp");
    expect(ids(all)).toEqual(["e1", "h1", "p1", "n1"]);
  });

  it("9 create: 기록할 곳이 없거나 모르는 키이거나 쓸 수 없는 분야면 어느 연결부도 부르지 않고 거절한다", async () => {
    expect(UNIFIED_NO_WRITABLE_MESSAGE).toBe("이 앱에서는 히스토리를 쓸 수 없습니다.");
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive", { writable: false });
    const { adapter, view } = build([erp, hive]);

    for (const compose of [null, "nope", "hive"]) {
      view.compose = compose;
      const error = await errorOf(adapter.create({ text: "x" }));
      expect(error.message).toBe(UNIFIED_NO_WRITABLE_MESSAGE);
    }

    expect(erp.create).toHaveBeenCalledTimes(0);
    expect(hive.create).toHaveBeenCalledTimes(0);
    expect(adapter.lastWriteDomain()).toBe(null);
  });

  it("10 edit: 한 분야에만 있는 기록은 그 분야에 { commentId: originalId, text, expected } 로 한 번만 보낸다(화면용 열쇠로 불러도 원래 id)", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter } = build([erp, hive]);
    await readFirst(adapter, [
      [erp, [ERP_ONLY]],
      [hive, [HIVE_ONLY]],
    ]);

    const editing = adapter.edit({ commentId: "e1", text: "고친 글" });
    erp.edits[0].resolve([{ ...ERP_ONLY, text: "고친 글" }]);
    const result = await editing;

    expect(erp.edit).toHaveBeenCalledTimes(1);
    expect(erp.edit).toHaveBeenCalledWith({
      commentId: "e1",
      text: "고친 글",
      expected: { name: "김담당", text: "ERP 글", createdAt: ERP_ONLY.createdAt },
    });
    expect(hive.edit).toHaveBeenCalledTimes(0);
    expect(result.map((c) => c.text)).toEqual(["고친 글", "하이브 글"]);
    // 고치기는 기록할 곳을 바꾸지 않는다.
    expect(adapter.lastWriteDomain()).toBe(null);

    // 화면용 열쇠로 불러도 분야 저장소에는 원래 id 를 보낸다.
    // (두 분야에 id 가 같고 내용이 다른 기록이 있으면 화면용 열쇠가 따로 만들어진다.)
    const erp2 = fakeDomain("erp");
    const hive2 = fakeDomain("hive");
    const second = build([erp2, hive2]);
    const erpX = item("x", "ERP 쪽 글", "2026-01-02T00:00:00.000Z");
    const hiveX = item("x", "하이브 쪽 글", "2026-01-03T00:00:00.000Z");
    await readFirst(second.adapter, [
      [erp2, [erpX]],
      [hive2, [hiveX]],
    ]);
    expect(second.adapter.state().merged.map((m) => m.id)).toEqual(["x::erp", "x::hive"]);

    const editingX = second.adapter.edit({ commentId: "x::hive", text: "고침" });
    hive2.edits[0].resolve([{ ...hiveX, text: "고침" }]);
    await editingX;

    expect(hive2.edit).toHaveBeenCalledWith({
      commentId: "x",
      text: "고침",
      expected: { name: "김담당", text: "하이브 쪽 글", createdAt: hiveX.createdAt },
    });
    expect(erp2.edit).toHaveBeenCalledTimes(0);
  });

  it("11 edit: 두 분야에 있는 기록을 분야 단추에서 고치면 그 분야만 부르고, 합친 목록에서 두 건으로 나뉜다", async () => {
    const { erp, hive, adapter, view } = await sharedSetup();
    view.filter = "hive";

    const editing = adapter.edit({ commentId: "s1", text: "고친 글" });
    hive.edits[0].resolve([{ ...SHARED, text: "고친 글" }]);
    const result = await editing;

    expect(hive.edit).toHaveBeenCalledTimes(1);
    expect(hive.edit).toHaveBeenCalledWith({
      commentId: "s1",
      text: "고친 글",
      expected: { name: "박담당", text: "같은 글", createdAt: SHARED.createdAt },
    });
    expect(erp.edit).toHaveBeenCalledTimes(0);
    // 하이브 단추에는 고친 글만 보인다.
    expect(result.map((c) => c.text)).toEqual(["고친 글"]);
    // ERP 쪽 기록은 그대로라 합친 목록에서 두 건이 된다.
    expect(adapter.state().merged.map((m) => [m.text, m.domains])).toEqual([
      ["같은 글", ["erp"]],
      ["고친 글", ["hive"]],
    ]);
  });

  it("12 edit·remove: 「전체」에서 두 분야(둘 다 쓰기 가능)에 있는 기록은 어느 연결부도 부르지 않고 고칠 곳을 고르라고 막는다", async () => {
    const { erp, hive, adapter } = await sharedSetup({ labelOf });
    const message = ambiguousModifyMessage(["erp", "hive"], labelOf);
    expect(message).toBe(
      "이 기록은 ERP·하이브 히스토리에 같이 저장돼 있습니다. 위 단추에서 고칠 곳을 먼저 골라 주세요. 고른 곳의 기록만 바뀝니다.",
    );

    expect((await errorOf(adapter.edit({ commentId: "s1", text: "x" }))).message).toBe(message);
    expect((await errorOf(adapter.remove({ commentId: "s1" }))).message).toBe(message);

    // 분야 이름 함수를 안 주면 키 그대로 쓴다.
    const plain = await sharedSetup();
    const plainMessage = ambiguousModifyMessage(["erp", "hive"], (key) => key);
    expect((await errorOf(plain.adapter.edit({ commentId: "s1", text: "x" }))).message).toBe(plainMessage);
    expect((await errorOf(plain.adapter.remove({ commentId: "s1" }))).message).toBe(plainMessage);

    for (const fake of [erp, hive, plain.erp, plain.hive]) {
      expect(fake.edit).toHaveBeenCalledTimes(0);
      expect(fake.remove).toHaveBeenCalledTimes(0);
    }
  });

  it("13 edit·remove: 쓰기 가능한 분야에 없는 기록은 어느 연결부도 부르지 않고 거절한다", async () => {
    expect(UNIFIED_NOT_MODIFIABLE_MESSAGE).toBe("이 기록은 여기서 고칠 수 없습니다.");

    // ERP 에만 있는 기록인데 ERP 는 쓸 수 없다.
    const erp = fakeDomain("erp", { writable: false });
    const hive = fakeDomain("hive");
    const { adapter } = build([erp, hive]);
    await readFirst(adapter, [
      [erp, [ERP_ONLY]],
      [hive, [HIVE_ONLY]],
    ]);
    expect((await errorOf(adapter.edit({ commentId: "e1", text: "x" }))).message).toBe(UNIFIED_NOT_MODIFIABLE_MESSAGE);
    expect((await errorOf(adapter.remove({ commentId: "e1" }))).message).toBe(UNIFIED_NOT_MODIFIABLE_MESSAGE);

    // 두 분야에 있어도 고른 분야 단추가 쓸 수 없는 분야면 같다.
    const shared = await sharedSetup({ erp: { writable: false } });
    shared.view.filter = "erp";
    expect((await errorOf(shared.adapter.edit({ commentId: "s1", text: "x" }))).message).toBe(
      UNIFIED_NOT_MODIFIABLE_MESSAGE,
    );
    expect((await errorOf(shared.adapter.remove({ commentId: "s1" }))).message).toBe(UNIFIED_NOT_MODIFIABLE_MESSAGE);

    for (const fake of [erp, hive, shared.erp, shared.hive]) {
      expect(fake.edit).toHaveBeenCalledTimes(0);
      expect(fake.remove).toHaveBeenCalledTimes(0);
    }
  });

  it("14 edit·remove: 없는 id 는 기록을 찾지 못했다는 안내로 거절한다", async () => {
    const { erp, hive, adapter } = await sharedSetup();

    const editError = await errorOf(adapter.edit({ commentId: "zzz", text: "x" }));
    const removeError = await errorOf(adapter.remove({ commentId: "zzz" }));

    expect(editError.message).toBe(LIST_STORE_ITEM_MISSING_MESSAGE);
    expect(removeError.message).toBe(LIST_STORE_ITEM_MISSING_MESSAGE);
    for (const fake of [erp, hive]) {
      expect(fake.edit).toHaveBeenCalledTimes(0);
      expect(fake.remove).toHaveBeenCalledTimes(0);
    }
  });

  it("15 remove: 두 분야에 있는 기록을 분야 단추에서 지우면 그 분야에서만 지우고, 합친 목록에 기록이 남고 domains 에서 그 분야만 빠진다", async () => {
    const { erp, hive, adapter, view } = await sharedSetup();
    view.filter = "erp";

    const removing = adapter.remove({ commentId: "s1" });
    erp.removes[0].resolve([]);
    const result = await removing;

    expect(erp.remove).toHaveBeenCalledTimes(1);
    expect(erp.remove).toHaveBeenCalledWith({
      commentId: "s1",
      expected: { name: "박담당", text: "같은 글", createdAt: SHARED.createdAt },
    });
    expect(hive.remove).toHaveBeenCalledTimes(0);
    // ERP 단추에는 더 없지만, 합친 목록에는 하이브 쪽 기록이 남는다.
    expect(result).toEqual([]);
    expect(adapter.state().merged.map((m) => [m.id, m.domains])).toEqual([["s1", ["hive"]]]);
    expect(adapter.findItem("s1")?.domains).toEqual(["hive"]);
  });

  it("16 onChange: 읽기를 반영할 때와 쓰기가 성공할 때 불리고, 쓰기가 실패하면 안 불리고 오류를 그대로 올린다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter, view, changes } = build([erp, hive]);
    await readFirst(adapter, [
      [erp, [ERP_ONLY]],
      [hive, [HIVE_ONLY]],
    ]);

    // 두 분야를 한꺼번에 읽어도 한 번만 부른다.
    expect(changes).toHaveLength(1);
    expect(changes[0].lists).toEqual([
      { domain: "erp", comments: [ERP_ONLY] },
      { domain: "hive", comments: [HIVE_ONLY] },
    ]);
    expect(changes[0].merged.map((m) => [m.id, m.domains])).toEqual([
      ["e1", ["erp"]],
      ["h1", ["hive"]],
    ]);
    expect(changes[0].loaded).toEqual(["erp", "hive"]);
    expect(changes[0].failed).toEqual([]);

    // 읽을 분야가 없어 바뀐 것이 없으면 안 부른다.
    await adapter.fetch();
    expect(changes).toHaveLength(1);

    // 쓰기 성공
    view.compose = "erp";
    const creating = adapter.create({ text: "새 글" });
    erp.creates[0].resolve([ERP_ONLY, NEWER]);
    await creating;
    expect(changes).toHaveLength(2);
    expect(changes[1].lists[0]).toEqual({ domain: "erp", comments: [ERP_ONLY, NEWER] });
    expect(changes[1].merged.map((m) => m.id)).toEqual(["e1", "h1", "n1"]);
    expect(changes[1].loaded).toEqual(["erp", "hive"]);

    // 쓰기 실패 — 아무것도 안 바뀌고 오류가 그대로 올라온다.
    const writeError = new Error("저장 실패");
    const failing = errorOf(adapter.create({ text: "실패할 글" }));
    erp.creates[1].reject(writeError);
    expect(await failing).toBe(writeError);
    expect(changes).toHaveLength(2);
    expect(adapter.state().lists[0]).toEqual({ domain: "erp", comments: [ERP_ONLY, NEWER] });
    expect(adapter.lastWriteDomain()).toBe("erp");
  });

  it("17 메모: 메모를 준 분야가 단추와 같거나 「전체」면 그 값, 다른 분야 단추면 빈 값, 메모를 준 분야가 없으면 칸이 없다", async () => {
    const erp = fakeDomain("erp", { poll: true });
    const hive = fakeDomain("hive");
    const { adapter, view } = build([erp, hive]);

    const reading = adapter.fetch();
    erp.reads[0].resolve({ comments: [ERP_ONLY], latestMemo: "외부 메모", memoCount: 3 });
    hive.reads[0].resolve({ comments: [HIVE_ONLY] });
    const all = await reading;
    expect(all.latestMemo).toBe("외부 메모");
    expect(all.memoCount).toBe(3);

    // 경정청구처럼 다시 읽는 분야의 읽기를 분야 단추를 바꿔 가며 끝낸다.
    const again = async (filter: string, memo: { latestMemo?: string; memoCount?: number }) => {
      view.filter = filter;
      const next = adapter.fetch();
      erp.reads[erp.reads.length - 1].resolve({ comments: [ERP_ONLY], ...memo });
      return next;
    };

    const sameDomain = await again("erp", { latestMemo: "외부 메모", memoCount: 3 });
    expect(sameDomain.latestMemo).toBe("외부 메모");
    expect(sameDomain.memoCount).toBe(3);

    const otherDomain = await again("hive", { latestMemo: "외부 메모", memoCount: 3 });
    expect(otherDomain.latestMemo).toBe("");
    expect(otherDomain.memoCount).toBe(0);

    // 메모 건수를 안 주면 0 이다.
    const noCount = await again(ALL_DOMAIN_FILTER, { latestMemo: "건수 없는 메모" });
    expect(noCount.latestMemo).toBe("건수 없는 메모");
    expect(noCount.memoCount).toBe(0);

    // 메모를 준 분야가 하나도 없으면 두 칸 모두 없다.
    const plain = fakeDomain("hive");
    const withoutMemo = build([plain]);
    const result = await readFirst(withoutMemo.adapter, [[plain, [HIVE_ONLY]]]);
    expect("latestMemo" in result).toBe(false);
    expect("memoCount" in result).toBe(false);
  });

  it("18 uploadImage: 기록할 곳 분야 것을 쓰고, 없으면 처음 있는 분야 것을 쓰고, 아무 분야에도 없으면 속성 자체가 없다", async () => {
    const file = { name: "a.png" } as File;

    // 기록할 곳 분야에 올리기가 있으면 그것을 쓴다.
    const erp = fakeDomain("erp", { upload: true });
    const hive = fakeDomain("hive", { upload: true });
    const both = build([erp, hive]);
    both.view.compose = "hive";
    expect(await both.adapter.uploadImage?.(file)).toBe("url:hive");
    expect(hive.uploadImage).toHaveBeenCalledWith(file);
    expect(erp.uploadImage).toHaveBeenCalledTimes(0);

    // 기록할 곳이 정해지지 않았으면 올리기가 있는 첫 분야 것을 쓴다.
    both.view.compose = null;
    expect(await both.adapter.uploadImage?.(file)).toBe("url:erp");

    // 기록할 곳 분야에 올리기가 없으면 다른 분야 것을 쓴다.
    const noUpload = fakeDomain("erp");
    const withUpload = fakeDomain("hive", { upload: true });
    const fallback = build([noUpload, withUpload]);
    fallback.view.compose = "erp";
    expect(await fallback.adapter.uploadImage?.(file)).toBe("url:hive");

    // 아무 분야에도 없으면 속성 자체를 두지 않는다.
    const none = build([fakeDomain("erp"), fakeDomain("hive")]);
    expect("uploadImage" in none.adapter).toBe(false);
    expect("uploadImage" in both.adapter).toBe(true);
  });

  it("19 같은 key 가 둘이면 만들 때 오류를 던진다", () => {
    expect(() => build([fakeDomain("erp"), fakeDomain("hive"), fakeDomain("erp")])).toThrow(
      new Error("분야 키가 겹칩니다: erp"),
    );
  });

  it("20 입력 배열을 Object.freeze 해도 동작하고, 돌려준 배열을 바꿔도 다음 결과가 안 바뀐다", async () => {
    const frozenList = (...comments: UnifiedComment[]) =>
      Object.freeze(comments.map((c) => Object.freeze({ ...c }))) as UnifiedComment[];
    const erp = fakeDomain("erp", { poll: true });
    const hive = fakeDomain("hive");
    const sources = Object.freeze([erp.source, hive.source]) as UnifiedHistorySource[];
    for (const source of sources) {
      Object.freeze(source.adapter);
      Object.freeze(source);
    }
    const adapter = createUnifiedHistoryAdapter({
      sources,
      getFilter: () => ALL_DOMAIN_FILTER,
      getComposeDomain: () => "erp",
    });

    // 읽기·쓰기·고치기·지우기가 얼린 입력으로도 돈다.
    const reading = adapter.fetch();
    erp.reads[0].resolve({ comments: frozenList(ERP_ONLY, SHARED) });
    hive.reads[0].resolve({ comments: frozenList(HIVE_ONLY, SHARED) });
    await reading;
    const creating = adapter.create({ text: "새 글" });
    erp.creates[0].resolve(frozenList(ERP_ONLY, SHARED, NEWER));
    await creating;
    const editing = adapter.edit({ commentId: "n1", text: "고친 글" });
    erp.edits[0].resolve(frozenList(ERP_ONLY, SHARED, { ...NEWER, text: "고친 글" }));
    await editing;
    const removing = adapter.remove({ commentId: "h1" });
    hive.removes[0].resolve(frozenList(SHARED));
    const afterRemove = await removing;
    expect(ids(afterRemove)).toEqual(["s1", "e1", "n1"]);

    // 돌려준 것을 마구 바꿔도 다음 결과는 그대로다.
    const snapshot: UnifiedHistoryState = JSON.parse(JSON.stringify(adapter.state()));
    const state = adapter.state();
    state.lists[0].comments[0].text = "바뀜";
    state.lists[0].comments.push(LATER);
    state.lists.pop();
    state.merged[0].domains.push("zz");
    state.merged.length = 0;
    state.loaded.push("zz");
    state.failed.push("zz");
    adapter.writableDomains().push("zz");
    afterRemove.length = 0;
    expect(adapter.state()).toEqual(snapshot);
    expect(adapter.writableDomains()).toEqual(["erp", "hive"]);

    const next = adapter.fetch();
    erp.reads[1].resolve({ comments: frozenList(ERP_ONLY, SHARED, { ...NEWER, text: "고친 글" }) });
    expect(ids((await next).comments)).toEqual(["s1", "e1", "n1"]);
  });

  it("21 draftCheckTexts: 분야 단추가 걸려 있어도 읽은 분야의 글 전부(작성 시각 순, 같은 기록은 한 건)를 담는다 — 보이는 목록은 그 분야만이다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter, view } = build([erp, hive]);
    const all = await readFirst(adapter, [
      [erp, [ERP_ONLY, SHARED]],
      [hive, [HIVE_ONLY, SHARED]],
    ]);
    // 「전체」일 때는 보이는 목록과 대조용 글이 같은 글이다.
    expect(all.draftCheckTexts).toEqual([SHARED.text, ERP_ONLY.text, HIVE_ONLY.text]);

    view.filter = "hive";
    const filtered = await adapter.fetch();
    expect(ids(filtered.comments)).toEqual(["s1", "h1"]);
    // erp 에만 있는 글(ERP_ONLY)도 대조용 글에 들어 있다.
    expect(filtered.draftCheckTexts).toEqual([SHARED.text, ERP_ONLY.text, HIVE_ONLY.text]);
  });

  it("22 draftCheckTextsByScope: 읽기가 성공한 분야만 키로 담고, 실패한 분야는 빠졌다가 다음 읽기에서 성공하면 들어간다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter } = build([erp, hive]);

    const first = adapter.fetch();
    erp.reads[0].resolve({ comments: [ERP_ONLY] });
    hive.reads[0].reject(new Error("하이브 읽기 실패"));
    const firstResult = await first;

    expect(firstResult.draftCheckTextsByScope).toEqual({ erp: [ERP_ONLY.text] });
    expect("hive" in (firstResult.draftCheckTextsByScope ?? {})).toBe(false);

    // 돌려준 배열을 바꿔도 안쪽 목록은 바뀌지 않는다.
    firstResult.draftCheckTextsByScope?.erp.push("오염");

    const retry = adapter.fetch();
    hive.reads[1].resolve({ comments: [HIVE_ONLY, SHARED] });
    const retryResult = await retry;

    expect(retryResult.draftCheckTextsByScope).toEqual({
      erp: [ERP_ONLY.text],
      hive: [HIVE_ONLY.text, SHARED.text],
    });
  });

  it("poll 이 아닌 분야의 첫 읽기가 실패한 뒤 글 등록으로 목록을 알게 되면 failed 집합에서 빠진다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const { adapter, view, changes } = build([erp, hive]);
    view.compose = "hive";

    const first = adapter.fetch();
    erp.reads[0].resolve({ comments: [ERP_ONLY] });
    hive.reads[0].reject(new Error("하이브 첫 읽기 실패"));
    await first;

    expect(adapter.state().failed).toEqual(["hive"]);
    expect(adapter.state().loaded).toEqual(["erp"]);

    const creating = adapter.create({ text: "새 글" });
    hive.creates[0].resolve([HIVE_ONLY, NEWER]);
    await creating;

    expect(adapter.state().failed).toEqual([]);
    expect(adapter.state().loaded).toEqual(["erp", "hive"]);
    expect(changes[changes.length - 1]?.failed).toEqual([]);
  });
});

describe("createUnifiedHistoryAdapter — onModified(고친 뒤 알림)", () => {
  it("고치기·지우기가 성공하면 (종류, 기록을 가진 분야)로 한 번씩 불리고, 실패하면 안 불린다", async () => {
    const erp = fakeDomain("erp");
    const hive = fakeDomain("hive");
    const modified: [string, string][] = [];
    const adapter = createUnifiedHistoryAdapter({
      sources: [erp.source, hive.source],
      getFilter: () => ALL_DOMAIN_FILTER,
      getComposeDomain: () => null,
      onModified: (kind, domain) => {
        modified.push([kind, domain]);
      },
    });
    await readFirst(adapter, [
      [erp, [ERP_ONLY]],
      [hive, [HIVE_ONLY]],
    ]);

    const editing = adapter.edit({ commentId: "h1", text: "고친 글" });
    hive.edits[0].resolve([{ ...HIVE_ONLY, text: "고친 글" }]);
    await editing;
    expect(modified).toEqual([["edit", "hive"]]);

    const removing = adapter.remove({ commentId: "e1" });
    erp.removes[0].resolve([]);
    await removing;
    expect(modified).toEqual([
      ["edit", "hive"],
      ["remove", "erp"],
    ]);

    // 실패 — 알림을 부르지 않고 오류를 그대로 올린다.
    const failing = adapter.edit({ commentId: "h1", text: "또 고친 글" });
    hive.edits[1].reject(new Error("저장 실패"));
    expect((await errorOf(failing)).message).toBe("저장 실패");
    expect(modified).toHaveLength(2);
  });
});
