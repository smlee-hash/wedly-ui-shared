import { afterEach, describe, expect, it, vi } from "vitest";
import type { UnifiedComment } from "../../unified/history-core";
import type {
  UnifiedDetailAdapter,
  UnifiedDetailApi,
  UnifiedHistoryGroupContext,
  UnifiedHistorySourceSpec,
} from "../adapter-types";
import type { UnifiedHistoryTabSource } from "../UnifiedHistoryTab";
import type { DbComment, HistoryPanelApi } from "./comment-history-adapter";
import type { DomainRowLite } from "./customer-detail";
import type { DomainGroup } from "./domain-config";
import {
  DEFAULT_UNIFIED_SOURCE_BADGE,
  buildDetailHistorySources,
  type DetailHistorySources,
  type DetailHistorySourcesInput,
  type OwnFieldMemory,
} from "./detail-history-sources";

// 상세창이 「히스토리」 탭에 넘길 분야별 연결부 목록(NO.847 S5b) — 화면 없이 도는 시험.

type SaveOwnField = UnifiedDetailApi["saveOwnField"];
type ConfigSourceFactory = (ctx: UnifiedHistoryGroupContext) => UnifiedHistorySourceSpec | null;

const AT = "2026-12-02T00:00:00.000Z";
const TAX: DomainGroup = { key: "tax-amendment", label: "경정청구", domains: ["tax-amendment"] };
const GOV: DomainGroup = { key: "government-subsidy", label: "정부지원금", domains: ["government-subsidy"] };
const CERT: DomainGroup = { key: "certification", label: "인증", domains: ["certification"] };
const CUSTOM: DomainGroup = { key: "custom-1", label: "사용자 정의", domains: ["custom-1"] };
const PATENT: DomainGroup = { key: "patent", label: "특허", domains: ["patent"] };

const OLD: UnifiedComment = { id: "old-1", name: "김담당", text: "행 칸에 있던 옛 기록", createdAt: AT };
const NEWER: UnifiedComment = { id: "new-1", name: "이담당", text: "보관함에 있는 기록", createdAt: AT };
const TAX_COMMENTS: DbComment[] = [
  { id: "c1", name: "김담당", text: "경정청구 첫 기록", createdAt: AT, category: "policy" },
  { id: "c2", name: "이담당", text: "경정청구 둘째 기록", createdAt: AT, source: "hive" },
];

const taxRows = (): DomainRowLite[] => [
  { domain: "tax-amendment", domainLabel: "경정청구", entryId: "tax-1", row: { _comments: TAX_COMMENTS } },
  { domain: "tax-amendment", domainLabel: "경정청구", entryId: "tax-2", row: { _comments: [] } },
];
const govRows = (): DomainRowLite[] => [
  { domain: "government-subsidy", domainLabel: "정부지원금", entryId: "gov-1", row: {} },
];

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** 분야 키가 아닌 칸·메서드는 쓰지 않는 가짜 어댑터 — ownDomain·api.saveOwnField·components 만 채운다. */
function makeAdapter(components: Record<string, unknown> = {}) {
  const saveOwnField = vi.fn<SaveOwnField>(async () => undefined);
  const adapter = { ownDomain: "tax-amendment", api: { saveOwnField }, components } as unknown as UnifiedDetailAdapter;
  return { adapter, saveOwnField };
}

/** 호출 기록을 남기는 가짜 히스토리 통로. */
function makeHistoryApi(withKakao = false) {
  const loadComments = vi.fn<HistoryPanelApi["loadComments"]>(async () => []);
  const addComment = vi.fn<HistoryPanelApi["addComment"]>(async () => []);
  const uploadImage = vi.fn<HistoryPanelApi["uploadImage"]>(async () => ({ url: "/uploads/x.png" }));
  const buildKakaoReport = vi.fn<NonNullable<HistoryPanelApi["buildKakaoReport"]>>(async () => "서버가 만든 보고문");
  const api: HistoryPanelApi = withKakao
    ? { loadComments, addComment, uploadImage, buildKakaoReport }
    : { loadComments, addComment, uploadImage };
  return { api, loadComments, addComment, uploadImage, buildKakaoReport };
}

/** 쓸 수 없는 가짜 분야 저장소 — 앱이 바꿔 끼우는 연결부 자리에 쓴다. */
function fakeListAdapter(): UnifiedHistorySourceSpec["adapter"] {
  return {
    fetch: async () => ({ comments: [] }),
    create: async () => [],
    edit: async () => [],
    remove: async () => [],
  };
}

function make(
  over: Partial<DetailHistorySourcesInput> = {},
  opts: { components?: Record<string, unknown>; kakao?: boolean } = {},
) {
  const fake = makeAdapter(opts.components);
  const history = makeHistoryApi(opts.kakao ?? false);
  const onSaved = vi.fn<() => void>();
  const input: DetailHistorySourcesInput = {
    groups: [TAX, GOV, CERT],
    customIds: new Set<string>(),
    rowsOf: (group) => (group.key === TAX.key ? taxRows() : group.key === GOV.key ? govRows() : []),
    allRows: [],
    primaryRow: { _id: "main-1", "15사업자번호": "" },
    entryId: "main-1",
    isAdmin: false,
    currentUserName: "홍길동",
    onSaved,
    adapter: fake.adapter,
    historyApi: history.api,
    config: {},
    ...over,
  };
  return { input, saveOwnField: fake.saveOwnField, onSaved, history };
}

function sourceOf(result: DetailHistorySources, key: string): UnifiedHistoryTabSource {
  const found = result.sources.find((s) => s.key === key);
  if (!found) throw new Error(`분야 연결부 ${key} 를 찾지 못했습니다`);
  return found;
}
const keysOf = (result: DetailHistorySources) => result.sources.map((s) => s.key);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("buildDetailHistorySources — 순서·자기 분야", () => {
  it("결과는 groups 순서이고 label 은 group.label 이며, 사용자 정의 분야는 설정 연결부가 있어도 빠진다", () => {
    const customFactory = vi.fn<ConfigSourceFactory>(() => ({ adapter: fakeListAdapter(), writable: true }));
    const { input } = make({
      groups: [GOV, TAX, CUSTOM, CERT],
      customIds: new Set([CUSTOM.key]),
      config: { sources: { [CUSTOM.key]: customFactory } },
    });

    const result = buildDetailHistorySources(input);

    expect(keysOf(result)).toEqual(["government-subsidy", "tax-amendment", "certification"]);
    expect(result.sources.map((s) => s.label)).toEqual(["정부지원금", "경정청구", "인증"]);
    expect(customFactory).not.toHaveBeenCalled();
  });

  it("자기 분야는 첫 행으로 행 댓글 통로를 쓰고, poll·writable 이 참이며, 씨앗은 그 행 댓글을 바꾼 목록이다", async () => {
    const { input, history } = make({ groups: [TAX], config: { ownSource: "illua" } });

    const tax = sourceOf(buildDetailHistorySources(input), "tax-amendment");

    expect(tax.poll).toBe(true);
    expect(tax.writable).toBe(true);
    expect(tax.seed).toEqual([
      { id: "c1", name: "김담당", text: "경정청구 첫 기록", createdAt: AT, category: "policy", source: "erp" },
      { id: "c2", name: "이담당", text: "경정청구 둘째 기록", createdAt: AT, category: undefined, source: "hive" },
    ]);

    await tax.adapter.fetch();
    expect(history.loadComments).toHaveBeenCalledTimes(1);
    expect(history.loadComments).toHaveBeenCalledWith("tax-1");

    await tax.adapter.create({ text: "새 글" });
    expect(history.addComment).toHaveBeenCalledTimes(1);
    expect(history.addComment).toHaveBeenCalledWith("tax-1", {
      action: "append",
      comment: { name: "홍길동", text: "새 글", source: "illua", category: undefined },
    });
  });

  it("자기 분야 댓글 등록·수정·삭제가 성공하면 저장 뒤에 onSaved 를 부르고, 실패하면 부르지 않는다", async () => {
    const { input, history, onSaved } = make({ groups: [TAX] });
    const tax = sourceOf(buildDetailHistorySources(input), "tax-amendment");

    await tax.adapter.create({ text: "등록" });
    await tax.adapter.edit({ commentId: "c1", text: "수정" });
    await tax.adapter.remove({ commentId: "c1" });
    expect(onSaved).toHaveBeenCalledTimes(3);
    expect(history.addComment.mock.invocationCallOrder[0]).toBeLessThan(onSaved.mock.invocationCallOrder[0] ?? 0);

    onSaved.mockClear();
    history.addComment.mockRejectedValueOnce(new Error("저장 실패"));
    await expect(tax.adapter.create({ text: "실패 글" })).rejects.toThrow("저장 실패");
    expect(onSaved).toHaveBeenCalledTimes(0);
  });

  it("자기 분야에 행이 없으면 빠지고 다른 분야는 그대로 남는다", () => {
    const { input } = make({ rowsOf: () => [] });

    const result = buildDetailHistorySources(input);

    expect(keysOf(result)).toEqual(["government-subsidy", "certification"]);
  });

  // 목록이 메모 본문을 싣지 않게 되어(2026-12-07), 칸이 없는 줄은 「기록이 없다」가 아니라 「아직 모른다」다.
  // 빈 목록을 씨앗으로 주면 서버 읽기 전에 「기록 없음」이 잠깐 뜬다 — 씨앗 속성 자체를 두지 않고 모르는 상태임을 알린다.
  it.each([
    ["댓글 칸이 없으면", {}],
    ["댓글 칸이 글자 값이면", { _comments: "깨진 값" }],
    ["댓글 칸이 null 이면", { _comments: null }],
    ["댓글 칸이 객체면", { _comments: { id: "c1" } }],
  ])("자기 분야 행에 %s 씨앗을 주지 않고(seed 속성 자체가 없음) 씨앗을 모른다고 알린다", (_name, row) => {
    const { input } = make({
      groups: [TAX],
      rowsOf: () => [{ domain: "tax-amendment", domainLabel: "경정청구", entryId: "tax-1", row }],
    });

    const tax = sourceOf(buildDetailHistorySources(input), "tax-amendment");

    expect("seed" in tax).toBe(false);
    expect(tax.seedPending).toBe(true);
  });

  it("자기 분야 행의 댓글 칸이 빈 배열이면 씨앗은 빈 목록이다 — 기록이 정말 없는 줄이라 바로 보여 준다", () => {
    const { input } = make({
      groups: [TAX],
      rowsOf: () => [{ domain: "tax-amendment", domainLabel: "경정청구", entryId: "tax-1", row: { _comments: [] } }],
    });

    const tax = sourceOf(buildDetailHistorySources(input), "tax-amendment");

    expect(tax.seed).toEqual([]);
    expect(tax.seedPending).toBeUndefined();
  });

  it("자기 분야 행의 댓글 칸이 배열이면 씨앗이 있고 씨앗을 모른다는 표시는 없다", () => {
    const { input } = make({ groups: [TAX] });

    const tax = sourceOf(buildDetailHistorySources(input), "tax-amendment");

    expect(tax.seed).toHaveLength(2);
    expect(tax.seedPending).toBeUndefined();
  });
});

describe("buildDetailHistorySources — 다른 분야 저장", () => {
  it("사업자번호가 있으면 분야 공용 보관함을 fetchImpl 로 읽고, 값이 null 이면 행 칸 옛 목록으로 보인다(씨앗 없음·poll 거짓)", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ success: true, data: null }));
    const { input } = make({
      groups: [TAX, GOV],
      primaryRow: { _id: "main-1", "15사업자번호": "123-45-67890", "uc:government-subsidy:_history": JSON.stringify([OLD]) },
      fetchImpl,
    });

    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");

    expect(gov.seed).toBeUndefined();
    expect(gov.poll).toBe(false);
    expect(gov.writable).toBe(true);
    expect(typeof gov.sendDraftOnLeave).toBe("function");

    const first = await gov.adapter.fetch();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith("/api/section-store/1234567890/government-subsidy?kind=history", {
      cache: "no-store",
    });
    expect(first.comments).toEqual([OLD]);

    // 보관함에 저장된 값이 있으면 그 값이 보인다.
    fetchImpl.mockImplementationOnce(async () => jsonResponse({ success: true, data: [NEWER] }));
    const second = await gov.adapter.fetch();
    expect(second.comments).toEqual([NEWER]);
  });

  it("fetchImpl 을 안 주면 전역 fetch 로 읽는다", async () => {
    const globalFetch = vi.fn<typeof fetch>(async () => jsonResponse({ success: true, data: [NEWER] }));
    vi.stubGlobal("fetch", globalFetch);
    const { input } = make({ groups: [GOV], primaryRow: { _id: "main-1", "15사업자번호": "1234567890" } });

    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    const result = await gov.adapter.fetch();

    expect(globalFetch).toHaveBeenCalledTimes(1);
    expect(result.comments).toEqual([NEWER]);
  });

  it("사업자번호가 없으면 씨앗은 행 칸 목록이고, 저장하면 saveOwnField 가 1번 불린 뒤 onSaved 가 1번 불린다", async () => {
    const { input, saveOwnField, onSaved } = make({
      groups: [GOV],
      primaryRow: { _id: "main-1", "15사업자번호": "", "uc:government-subsidy:_history": JSON.stringify([OLD]) },
    });

    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");

    expect(gov.seed).toEqual([OLD]);
    expect(gov.poll).toBe(false);
    expect(gov.sendDraftOnLeave).toBeUndefined();

    await gov.adapter.fetch();
    await gov.adapter.create({ text: "새 글" });

    expect(saveOwnField).toHaveBeenCalledTimes(1);
    expect(saveOwnField.mock.calls[0]?.[0]).toBe("main-1");
    expect(saveOwnField.mock.calls[0]?.[1]).toBe("uc:government-subsidy:_history");
    const written = saveOwnField.mock.calls[0]?.[2];
    expect(typeof written).toBe("string");
    expect(JSON.parse(String(written))).toEqual([
      OLD,
      expect.objectContaining({ name: "홍길동", text: "새 글", source: "erp" }),
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    // 저장이 끝난 뒤에 알린다.
    expect(saveOwnField.mock.invocationCallOrder[0]).toBeLessThan(onSaved.mock.invocationCallOrder[0] ?? 0);
  });

  it("사업자번호가 없고 행 id 도 비어 있으면 저장은 「저장 대상을 찾지 못했습니다.」로 거절되고 saveOwnField 는 0번이다", async () => {
    const { input, saveOwnField, onSaved } = make({
      groups: [GOV],
      entryId: "",
      primaryRow: { "15사업자번호": "" },
    });

    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();

    const saving = gov.adapter.create({ text: "새 글" });
    await expect(saving).rejects.toThrow("저장 대상을 찾지 못했습니다.");
    await expect(saving).rejects.toMatchObject({ persistKind: "server" });
    expect(saveOwnField).toHaveBeenCalledTimes(0);
    expect(onSaved).toHaveBeenCalledTimes(0);
  });

  it("다른 분야에서 이미지를 올리면 historyApi.uploadImage 가 준 주소 글자를 돌려준다", async () => {
    const { input, history } = make({ groups: [GOV] });

    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    const upload = gov.adapter.uploadImage;
    if (!upload) throw new Error("uploadImage 연결이 없습니다");
    const file = { name: "a.png" } as File;

    const url = await upload(file);

    expect(url).toBe("/uploads/x.png");
    expect(history.uploadImage).toHaveBeenCalledTimes(1);
    expect(history.uploadImage).toHaveBeenCalledWith(file);
  });
});

describe("buildDetailHistorySources — 읽기 전용·앱이 바꿔 끼우는 연결부", () => {
  it("readOnlyGroups 에 든 분야는 자기 분야·다른 분야·설정으로 만든 분야 모두 writable 이 거짓이고, 든 적 없는 분야는 참이다", () => {
    const { input } = make({
      groups: [TAX, GOV, CERT, PATENT],
      config: {
        readOnlyGroups: [TAX.key, GOV.key, CERT.key],
        sources: { [CERT.key]: () => ({ adapter: fakeListAdapter(), writable: true }) },
      },
    });

    const result = buildDetailHistorySources(input);

    expect(result.sources.map((s) => [s.key, s.writable])).toEqual([
      ["tax-amendment", false],
      ["government-subsidy", false],
      ["certification", false],
      ["patent", true],
    ]);
  });

  it("config.sources 의 함수가 분야 정보를 받고, 결과에 key·label 이 채워지며, null 이면 빠지고, 자기 분야 키에도 먼저 쓰인다", () => {
    const own = fakeListAdapter();
    const factory = vi.fn<ConfigSourceFactory>((ctx) => ({
      adapter: own,
      writable: ctx.group.key !== CERT.key,
      poll: true,
    }));
    const dropped = vi.fn<ConfigSourceFactory>(() => null);
    const { input, onSaved } = make({
      groups: [TAX, GOV, CERT, PATENT],
      allRows: [...taxRows(), ...govRows()],
      isAdmin: true,
      config: { sources: { [TAX.key]: factory, [GOV.key]: factory, [CERT.key]: factory, [PATENT.key]: dropped } },
    });

    const result = buildDetailHistorySources(input);

    expect(keysOf(result)).toEqual(["tax-amendment", "government-subsidy", "certification"]);
    expect(result.sources.map((s) => s.label)).toEqual(["경정청구", "정부지원금", "인증"]);
    // 자기 분야도 행 댓글 통로가 아니라 설정 연결부다.
    expect(sourceOf(result, "tax-amendment").adapter).toBe(own);
    // 쓸 수 없다고 답한 분야는 writable 이 거짓.
    expect(result.sources.map((s) => s.writable)).toEqual([true, true, false]);

    const govCall = factory.mock.calls.find(([ctx]) => ctx.group.key === GOV.key);
    const ctx = govCall?.[0];
    if (!ctx) throw new Error("정부지원금 분야 설정 함수가 불리지 않았습니다");
    expect(ctx.group).toBe(GOV);
    expect(ctx.rows).toEqual(govRows());
    expect(ctx.allRows).toBe(input.allRows);
    expect(ctx.primaryRow).toBe(input.primaryRow);
    expect(ctx.entryId).toBe("main-1");
    expect(ctx.isAdmin).toBe(true);
    expect(ctx.currentUserName).toBe("홍길동");
    expect(ctx.onSaved).toBe(onSaved);
    expect(ctx.adapter).toBe(input.adapter);
    // 상세창이 행을 못 불러왔다고 알리지 않으면 거짓이다.
    expect(ctx.rowsLoadFailed).toBe(false);
    expect(dropped).toHaveBeenCalledTimes(1);
  });

  it("rowsLoadFailed 를 주면 설정 함수가 받는 ctx.rowsLoadFailed 도 그 값이다", () => {
    const factory = vi.fn<ConfigSourceFactory>(() => ({ adapter: fakeListAdapter(), writable: true }));
    const { input } = make({ groups: [GOV], rowsLoadFailed: true, config: { sources: { [GOV.key]: factory } } });

    buildDetailHistorySources(input);

    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory.mock.calls[0]?.[0].rowsLoadFailed).toBe(true);
  });

  it("입력 getPrimaryRow 를 바꾸면 설정 함수가 받은 ctx.getPrimaryRow() 도 바뀐 지금 행을 돌려준다(primaryRow 는 만들 때 값)", () => {
    const factory = vi.fn<ConfigSourceFactory>(() => ({ adapter: fakeListAdapter(), writable: true }));
    const first = { _id: "main-1", "15사업자번호": "", "04연락처": "010-0000-0000" };
    let current: Record<string, unknown> = first;
    const { input } = make({
      groups: [GOV],
      primaryRow: first,
      getPrimaryRow: () => current,
      config: { sources: { [GOV.key]: factory } },
    });

    buildDetailHistorySources(input);
    const ctx = factory.mock.calls[0]?.[0];

    // 연결부는 다시 안 만들어지므로 primaryRow 는 만들 때 값 그대로다 — 쓰는 순간의 행은 getPrimaryRow 로 본다.
    current = { ...first, "04연락처": "010-9999-9999" };
    expect(ctx?.primaryRow).toBe(first);
    expect(ctx?.getPrimaryRow?.()["04연락처"]).toBe("010-9999-9999");
  });

  it("지금 행이 다른 업체(_id 다름)로 바뀌었으면 ctx.getPrimaryRow() 는 만들 때 행을 돌려준다 — 옛 연결부가 남의 행으로 쓰지 않게", () => {
    const factory = vi.fn<ConfigSourceFactory>(() => ({ adapter: fakeListAdapter(), writable: true }));
    const first = { _id: "main-1", "15사업자번호": "", "04연락처": "010-0000-0000" };
    let current: Record<string, unknown> = first;
    const { input } = make({
      groups: [GOV],
      primaryRow: first,
      getPrimaryRow: () => current,
      config: { sources: { [GOV.key]: factory } },
    });

    buildDetailHistorySources(input);
    const ctx = factory.mock.calls[0]?.[0];

    current = { _id: "main-2", "15사업자번호": "", "04연락처": "010-2222-2222" };
    expect(ctx?.getPrimaryRow?.()).toBe(first);
  });

  it("입력에 getPrimaryRow 가 없으면 ctx.getPrimaryRow() 는 primaryRow 를 돌려준다", () => {
    const factory = vi.fn<ConfigSourceFactory>(() => ({ adapter: fakeListAdapter(), writable: true }));
    const { input } = make({ groups: [GOV], config: { sources: { [GOV.key]: factory } } });

    buildDetailHistorySources(input);

    expect(factory.mock.calls[0]?.[0].getPrimaryRow?.()).toBe(input.primaryRow);
  });

  it("sectionPanels·sectionHistoryPanels 가 있는 분야는 설정 연결부가 없으면 빠지고, 있으면 그 결과가 쓰인다", () => {
    const Panel = () => null;
    const components = {
      sectionPanels: { [GOV.key]: Panel },
      sectionHistoryPanels: { [CERT.key]: Panel },
    };
    const groups = [TAX, GOV, CERT, PATENT];

    const without = make({ groups }, { components });
    expect(keysOf(buildDetailHistorySources(without.input))).toEqual(["tax-amendment", "patent"]);

    const spec = { adapter: fakeListAdapter(), writable: true };
    const withConfig = make(
      { groups, config: { sources: { [GOV.key]: () => spec, [CERT.key]: () => spec } } },
      { components },
    );
    const result = buildDetailHistorySources(withConfig.input);
    expect(keysOf(result)).toEqual(["tax-amendment", "government-subsidy", "certification", "patent"]);
    expect(sourceOf(result, "government-subsidy").adapter).toBe(spec.adapter);
    expect(sourceOf(result, "certification").adapter).toBe(spec.adapter);
  });

  it("부를 때마다 새 연결부를 만든다", () => {
    const { input } = make({ groups: [TAX, GOV] });

    const first = buildDetailHistorySources(input);
    const second = buildDetailHistorySources(input);

    expect(sourceOf(first, "tax-amendment").adapter).not.toBe(sourceOf(second, "tax-amendment").adapter);
    expect(sourceOf(first, "government-subsidy").adapter).not.toBe(sourceOf(second, "government-subsidy").adapter);
  });
});

describe("buildDetailHistorySources — 「사업자번호 없음 안내」 판정(ownFieldKeys)", () => {
  it("사업자번호가 없으면 행 칸에 저장하는 분야 키가 나오고, 자기 분야·설정 연결부로 만든 분야는 들지 않는다", () => {
    const { input } = make({
      groups: [TAX, GOV, CERT, PATENT],
      config: { sources: { [CERT.key]: () => ({ adapter: fakeListAdapter(), writable: true }) } },
    });

    expect(buildDetailHistorySources(input).ownFieldKeys).toEqual(["government-subsidy", "patent"]);
  });

  it("사업자번호가 있으면 비어 있다", () => {
    const { input } = make({ primaryRow: { _id: "main-1", "15사업자번호": "123-45-67890" } });

    expect(buildDetailHistorySources(input).ownFieldKeys).toEqual([]);
  });

  it("행 칸에 저장하는 분야가 하나도 없으면 비어 있다", () => {
    const { input } = make({
      groups: [TAX, CERT],
      config: { sources: { [CERT.key]: () => ({ adapter: fakeListAdapter(), writable: true }) } },
    });

    expect(buildDetailHistorySources(input).ownFieldKeys).toEqual([]);
  });
});

describe("buildDetailHistorySources — 카톡 보고문", () => {
  it("historyApi.buildKakaoReport 가 있으면 자기 분야 연결부가 첫 행 id 와 기록 id 로 그 통로를 1번 불러 값을 돌려준다", async () => {
    const { input, history } = make({ groups: [TAX] }, { kakao: true });

    const tax = sourceOf(buildDetailHistorySources(input), "tax-amendment");
    const report = tax.buildKakaoReport;
    if (!report) throw new Error("자기 분야 buildKakaoReport 가 없습니다");
    const text = await report("c1");

    expect(text).toBe("서버가 만든 보고문");
    expect(history.buildKakaoReport).toHaveBeenCalledTimes(1);
    expect(history.buildKakaoReport).toHaveBeenCalledWith("tax-1", "c1");
  });

  it("historyApi.buildKakaoReport 가 없으면 자기 분야 연결부에도 그 속성이 없다", () => {
    const { input } = make({ groups: [TAX] });

    const tax = sourceOf(buildDetailHistorySources(input), "tax-amendment");

    expect(tax.buildKakaoReport).toBeUndefined();
    expect(Object.keys(tax)).not.toContain("buildKakaoReport");
  });

  it("다른 분야(보관함·행 칸) 연결부에는 통로가 있어도 buildKakaoReport 가 없다", () => {
    const groups = [TAX, GOV, CERT];
    const withBizno = make({ groups, primaryRow: { _id: "main-1", "15사업자번호": "123-45-67890" } }, { kakao: true });
    const withoutBizno = make({ groups }, { kakao: true });

    for (const result of [buildDetailHistorySources(withBizno.input), buildDetailHistorySources(withoutBizno.input)]) {
      expect(Object.keys(sourceOf(result, "government-subsidy"))).not.toContain("buildKakaoReport");
      expect(Object.keys(sourceOf(result, "certification"))).not.toContain("buildKakaoReport");
      expect(typeof sourceOf(result, "tax-amendment").buildKakaoReport).toBe("function");
    }
  });
});

describe("buildDetailHistorySources — 사업자번호 없는 분야의 방금 저장한 글 기억(ownFieldCache)", () => {
  const FIELD = "uc:government-subsidy:_history";
  const CACHE_KEY = `main-1|${FIELD}`;
  const hist = (text: string): UnifiedComment => ({ id: `h-${text}`, name: "김담당", text, createdAt: AT });
  const textsOf = (list: UnifiedComment[]) => list.map((c) => c.text);
  const savedTexts = (saveOwnField: ReturnType<typeof makeAdapter>["saveOwnField"], call: number) =>
    textsOf(JSON.parse(String(saveOwnField.mock.calls[call]?.[2])) as UnifiedComment[]);
  const rowOf = (...texts: string[]) => ({
    _id: "main-1",
    "15사업자번호": "",
    [FIELD]: JSON.stringify(texts.map(hist)),
  });

  it("저장한 뒤 같은 연결부로 다시 읽어도 방금 쓴 글이 있고, 이어 쓴 글이 앞 글을 덮어 지우지 않는다", async () => {
    const ownFieldCache = new Map<string, { base: unknown; written: string }>();
    const { input, saveOwnField } = make({ groups: [GOV], primaryRow: rowOf("가", "나"), ownFieldCache });

    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나"]);

    await gov.adapter.create({ text: "다" });
    expect(savedTexts(saveOwnField, 0)).toEqual(["가", "나", "다"]);

    // 탭을 나갔다 다시 연 것과 같다 — 행 사진은 그대로(옛 값)다.
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나", "다"]);

    await gov.adapter.create({ text: "라" });
    expect(savedTexts(saveOwnField, 1)).toEqual(["가", "나", "다", "라"]);
  });

  it("같은 옛 행·같은 기억으로 연결부를 다시 만들어도 읽기와 씨앗에 방금 쓴 글이 있다", async () => {
    const ownFieldCache = new Map<string, { base: unknown; written: string }>();
    const primaryRow = rowOf("가", "나");
    const first = make({ groups: [GOV], primaryRow, ownFieldCache });
    const gov = sourceOf(buildDetailHistorySources(first.input), "government-subsidy");
    await gov.adapter.fetch();
    await gov.adapter.create({ text: "다" });

    const second = make({ groups: [GOV], primaryRow, ownFieldCache });
    const again = sourceOf(buildDetailHistorySources(second.input), "government-subsidy");

    expect(textsOf(again.seed ?? [])).toEqual(["가", "나", "다"]);
    expect(textsOf((await again.adapter.fetch()).comments)).toEqual(["가", "나", "다"]);
    await again.adapter.create({ text: "라" });
    expect(savedTexts(second.saveOwnField, 0)).toEqual(["가", "나", "다", "라"]);
  });

  it("행의 그 칸이 새 값으로 바뀐 행으로 다시 만들면 행 값을 읽고 기억은 지워진다", async () => {
    const ownFieldCache = new Map<string, { base: unknown; written: string }>();
    const first = make({ groups: [GOV], primaryRow: rowOf("가", "나"), ownFieldCache });
    const gov = sourceOf(buildDetailHistorySources(first.input), "government-subsidy");
    await gov.adapter.fetch();
    await gov.adapter.create({ text: "다" });
    expect(ownFieldCache.has(CACHE_KEY)).toBe(true);

    const second = make({ groups: [GOV], primaryRow: rowOf("가", "나", "다", "엑스"), ownFieldCache });
    const fresh = sourceOf(buildDetailHistorySources(second.input), "government-subsidy");

    expect(ownFieldCache.has(CACHE_KEY)).toBe(false);
    expect(textsOf(fresh.seed ?? [])).toEqual(["가", "나", "다", "엑스"]);
    expect(textsOf((await fresh.adapter.fetch()).comments)).toEqual(["가", "나", "다", "엑스"]);
  });

  it("saveOwnField 가 실패하면 아무것도 기억하지 않고 행 값 그대로 읽는다", async () => {
    const ownFieldCache = new Map<string, { base: unknown; written: string }>();
    const { input, saveOwnField, onSaved } = make({ groups: [GOV], primaryRow: rowOf("가", "나"), ownFieldCache });
    saveOwnField.mockRejectedValueOnce(new Error("서버 오류"));

    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();

    await expect(gov.adapter.create({ text: "다" })).rejects.toThrow("서버 오류");
    expect(ownFieldCache.size).toBe(0);
    expect(onSaved).toHaveBeenCalledTimes(0);
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나"]);
  });
});

describe("buildDetailHistorySources — 지금 행(getPrimaryRow)", () => {
  const FIELD = "uc:government-subsidy:_history";
  const CACHE_KEY = `main-1|${FIELD}`;
  const hist = (text: string): UnifiedComment => ({ id: `h-${text}`, name: "김담당", text, createdAt: AT });
  const textsOf = (list: UnifiedComment[]) => list.map((c) => c.text);
  const savedTexts = (saveOwnField: ReturnType<typeof makeAdapter>["saveOwnField"], call: number) =>
    textsOf(JSON.parse(String(saveOwnField.mock.calls[call]?.[2])) as UnifiedComment[]);
  const rowOf = (bizno: string, ...texts: string[]) => ({
    _id: "main-1",
    "15사업자번호": bizno,
    [FIELD]: JSON.stringify(texts.map(hist)),
  });

  it("행이 바뀌어도 연결부는 다시 안 만든 채, 사업자번호 없는 분야의 읽기와 저장 바탕이 새 행 값을 따른다", async () => {
    let current = rowOf("", "가");
    const { input, saveOwnField } = make({ groups: [GOV], primaryRow: current, getPrimaryRow: () => current });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    expect(textsOf(gov.seed ?? [])).toEqual(["가"]);

    // 다른 직원이 「나」를 더한 새 행이 왔다 — 연결부는 그대로.
    current = rowOf("", "가", "나");
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나"]);

    // 읽은 뒤 또 바뀌어도 저장 직전의 지금 행 위에 쓴다.
    current = rowOf("", "가", "나", "다");
    await gov.adapter.create({ text: "라" });
    expect(savedTexts(saveOwnField, 0)).toEqual(["가", "나", "다", "라"]);
  });

  it("보내는 도중 다른 업체 행(_id 다름)으로 바뀌어도 옛 연결부는 그 업체 히스토리를 바탕으로 쓰지 않는다", async () => {
    let current: Record<string, unknown> = rowOf("", "가", "나");
    const { input, saveOwnField } = make({ groups: [GOV], primaryRow: current, getPrimaryRow: () => current });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();

    current = { _id: "main-2", "15사업자번호": "", [FIELD]: JSON.stringify([hist("남의 글")]) };
    await gov.adapter.create({ text: "다" });

    expect(saveOwnField.mock.calls[0]?.[0]).toBe("main-1");
    expect(savedTexts(saveOwnField, 0)).toEqual(["가", "나", "다"]);
  });

  it("같은 업체 행이 바뀐(같은 _id, 다른 직원 메모) 뒤 다른 업체로 넘어가면 처음 행이 아니라 마지막으로 본 같은 업체 행 위에 쓴다", async () => {
    let current: Record<string, unknown> = rowOf("", "가");
    const { input, saveOwnField } = make({ groups: [GOV], primaryRow: current, getPrimaryRow: () => current });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");

    // 다른 직원이 「나」를 더한 같은 업체의 새 행이 와서 한 번 읽혔다.
    current = rowOf("", "가", "나");
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나"]);

    // 그 뒤 다른 업체로 넘어갔다 — 처음 행(["가"])으로 쓰면 「나」가 지워진다.
    current = { _id: "main-2", "15사업자번호": "", [FIELD]: JSON.stringify([hist("남의 글")]) };
    await gov.adapter.create({ text: "다" });

    expect(saveOwnField.mock.calls[0]?.[0]).toBe("main-1");
    expect(savedTexts(saveOwnField, 0)).toEqual(["가", "나", "다"]);
  });

  it("지금 행이 한 번도 읽히지 않은 채 다른 업체로 넘어가도, 마지막으로 본 같은 업체 행은 ctx.getPrimaryRow() 가 이미 돌려준 행이다", () => {
    const factory = vi.fn<ConfigSourceFactory>(() => ({ adapter: fakeListAdapter(), writable: true }));
    const first = { _id: "main-1", "15사업자번호": "", "04연락처": "010-0000-0000" };
    let current: Record<string, unknown> = first;
    const { input } = make({
      groups: [GOV],
      primaryRow: first,
      getPrimaryRow: () => current,
      config: { sources: { [GOV.key]: factory } },
    });
    buildDetailHistorySources(input);
    const ctx = factory.mock.calls[0]?.[0];

    // 같은 업체의 새 행이 와서 한 번 읽혔다 → 이어 다른 업체로 넘어갔다.
    const second = { ...first, "04연락처": "010-9999-9999" };
    current = second;
    expect(ctx?.getPrimaryRow?.()).toBe(second);
    current = { _id: "main-2", "15사업자번호": "", "04연락처": "010-2222-2222" };

    expect(ctx?.getPrimaryRow?.()).toBe(second);
  });

  it("만들 때 행과 바뀐 행 모두 _id 가 비어 있으면 같은 업체로 볼 수 없어 ctx.getPrimaryRow() 는 만들 때 행을 돌려준다", () => {
    const factory = vi.fn<ConfigSourceFactory>(() => ({ adapter: fakeListAdapter(), writable: true }));
    const first = { "15사업자번호": "", "04연락처": "010-0000-0000" };
    let current: Record<string, unknown> = first;
    const { input } = make({
      groups: [GOV],
      primaryRow: first,
      getPrimaryRow: () => current,
      config: { sources: { [GOV.key]: factory } },
    });
    buildDetailHistorySources(input);
    const ctx = factory.mock.calls[0]?.[0];

    current = { "15사업자번호": "", "04연락처": "010-2222-2222" };
    expect(ctx?.getPrimaryRow?.()).toBe(first);
    current = { _id: "  ", "15사업자번호": "", "04연락처": "010-3333-3333" };
    expect(ctx?.getPrimaryRow?.()).toBe(first);
  });

  it("저장을 기다리는 동안 다른 업체 행으로 바뀌어도 기억에 적는 base 는 저장 전에 본 같은 업체 행의 칸 값이다", async () => {
    const ownFieldCache = new Map<string, { base: unknown; written: string }>();
    const first = rowOf("", "가");
    const second = rowOf("", "가", "나");
    let current: Record<string, unknown> = second;
    const { input, saveOwnField } = make({
      groups: [GOV],
      primaryRow: first,
      getPrimaryRow: () => current,
      ownFieldCache,
    });
    let release: () => void = () => undefined;
    saveOwnField.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = () => resolve();
        }),
    );
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();

    const pending = gov.adapter.create({ text: "다" });
    await vi.waitFor(() => expect(saveOwnField).toHaveBeenCalledTimes(1));
    current = { _id: "main-2", "15사업자번호": "", [FIELD]: JSON.stringify([hist("남의 글")]) };
    release();
    await pending;

    expect(ownFieldCache.get(CACHE_KEY)?.base).toBe(second[FIELD]);
  });

  it("앞 저장이 반영된 행이 다음 저장 도중 도착해도 방금 쓴 글을 지우지 않는다", async () => {
    const ownFieldCache = new Map<string, OwnFieldMemory>();
    let current: Record<string, unknown> = rowOf("", "가");
    const { input, saveOwnField } = make({
      groups: [GOV],
      primaryRow: current,
      getPrimaryRow: () => current,
      ownFieldCache,
    });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();
    await gov.adapter.create({ text: "나" });
    let release: () => void = () => undefined;
    saveOwnField.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = () => resolve();
        }),
    );
    const pending = gov.adapter.create({ text: "다" });
    await vi.waitFor(() => expect(saveOwnField).toHaveBeenCalledTimes(2));
    current = { ...current, [FIELD]: String(saveOwnField.mock.calls[0]?.[2]) }; // 저장 1 이 반영된 행
    release();
    await pending;
    await gov.adapter.create({ text: "라" });
    expect(savedTexts(saveOwnField, 2)).toEqual(["가", "나", "다", "라"]);
  });

  it("앞 저장이 반영된 행이 다음 저장이 끝난 뒤 도착해도 방금 쓴 글을 지우지 않는다", async () => {
    const ownFieldCache = new Map<string, OwnFieldMemory>();
    let current: Record<string, unknown> = rowOf("", "가");
    const { input, saveOwnField } = make({
      groups: [GOV],
      primaryRow: current,
      getPrimaryRow: () => current,
      ownFieldCache,
    });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();
    await gov.adapter.create({ text: "나" });
    let release: () => void = () => undefined;
    saveOwnField.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = () => resolve();
        }),
    );
    const pending = gov.adapter.create({ text: "다" });
    await vi.waitFor(() => expect(saveOwnField).toHaveBeenCalledTimes(2));
    release();
    await pending;
    current = { ...current, [FIELD]: String(saveOwnField.mock.calls[0]?.[2]) }; // 저장 1 이 반영된 행
    await gov.adapter.create({ text: "라" });
    expect(savedTexts(saveOwnField, 2)).toEqual(["가", "나", "다", "라"]);
  });

  it("다른 직원 글이 든 새 행은 여전히 이긴다 — 앞 저장 반영 행이 아닌 다른 값이면 기억을 버리고 행 값을 읽는다", async () => {
    const ownFieldCache = new Map<string, OwnFieldMemory>();
    let current: Record<string, unknown> = rowOf("", "가");
    const { input, saveOwnField } = make({
      groups: [GOV],
      primaryRow: current,
      getPrimaryRow: () => current,
      ownFieldCache,
    });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();
    await gov.adapter.create({ text: "나" });
    let release: () => void = () => undefined;
    saveOwnField.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = () => resolve();
        }),
    );
    const pending = gov.adapter.create({ text: "다" });
    await vi.waitFor(() => expect(saveOwnField).toHaveBeenCalledTimes(2));
    release();
    await pending;
    expect(ownFieldCache.has(CACHE_KEY)).toBe(true);

    // 저장 1 반영 값도 지금 값도 아닌 다른 직원 글이 든 새 행 — 기억이 아니라 행을 믿는다.
    current = rowOf("", "가", "남의 글");
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "남의 글"]);
    expect(ownFieldCache.has(CACHE_KEY)).toBe(false);
  });

  it("저장을 기다리는 동안 같은 업체 행이 새 값으로 바뀌어도 기억에 적는 base 는 저장을 시작할 때 행의 칸 값이다", async () => {
    const ownFieldCache = new Map<string, { base: unknown; written: string }>();
    const first = rowOf("", "가");
    const second = rowOf("", "가", "나");
    let current: Record<string, unknown> = second;
    const { input, saveOwnField } = make({
      groups: [GOV],
      primaryRow: first,
      getPrimaryRow: () => current,
      ownFieldCache,
    });
    let release: () => void = () => undefined;
    saveOwnField.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = () => resolve();
        }),
    );
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();

    const pending = gov.adapter.create({ text: "다" });
    await vi.waitFor(() => expect(saveOwnField).toHaveBeenCalledTimes(1));
    // 저장이 반영된 같은 업체의 새 행이 저장이 끝나기 전에 먼저 왔다.
    current = rowOf("", "가", "나", "다");
    release();
    await pending;

    // 저장 뒤에 다시 읽은 새 행 값을 base 로 적으면 그 새 행이 옛 값으로 덮인다 — 시작할 때 값이어야 새 행이 이긴다.
    expect(ownFieldCache.get(CACHE_KEY)?.base).toBe(second[FIELD]);
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나", "다"]);
    expect(ownFieldCache.has(CACHE_KEY)).toBe(false);
  });

  it("getPrimaryRow 를 안 주면 만들 때 받은 행을 읽는다(기존 호출 그대로)", async () => {
    const { input, saveOwnField } = make({ groups: [GOV], primaryRow: rowOf("", "가", "나") });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");

    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나"]);
    await gov.adapter.create({ text: "다" });
    expect(savedTexts(saveOwnField, 0)).toEqual(["가", "나", "다"]);
  });

  it("저장 뒤 행이 그대로면 방금 쓴 글을 계속 읽고(ownFieldCache), 행이 새 값으로 바뀌면 행 값을 읽고 기억을 버린다", async () => {
    const ownFieldCache = new Map<string, { base: unknown; written: string }>();
    let current = rowOf("", "가", "나");
    const { input, saveOwnField } = make({
      groups: [GOV],
      primaryRow: current,
      getPrimaryRow: () => current,
      ownFieldCache,
    });
    const gov = sourceOf(buildDetailHistorySources(input), "government-subsidy");
    await gov.adapter.fetch();
    await gov.adapter.create({ text: "다" });
    expect(ownFieldCache.get(CACHE_KEY)?.base).toBe(current[FIELD]);

    // 상위 화면이 아직 저장 전 행 그대로 — 방금 쓴 글을 계속 읽고 이어 쓴 글이 앞 글을 지우지 않는다.
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나", "다"]);
    await gov.adapter.create({ text: "라" });
    expect(savedTexts(saveOwnField, 1)).toEqual(["가", "나", "다", "라"]);

    // 저장이 반영된 새 행이 오면 그 값을 읽고 기억은 지운다.
    current = rowOf("", "가", "나", "다", "라", "마");
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["가", "나", "다", "라", "마"]);
    expect(ownFieldCache.has(CACHE_KEY)).toBe(false);
  });

  it("사업자번호 판정과 보관함 옛 목록은 만들 때 받은 primaryRow 그대로다(getPrimaryRow 는 쓰지 않는다)", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => jsonResponse({ success: true, data: null }));
    const current = rowOf("", "새 행 글");
    const { input } = make({
      groups: [GOV],
      primaryRow: rowOf("123-45-67890", "만들 때 글"),
      getPrimaryRow: () => current,
      fetchImpl,
    });
    const result = buildDetailHistorySources(input);
    const gov = sourceOf(result, "government-subsidy");

    expect(result.ownFieldKeys).toEqual([]);
    expect(gov.seed).toBeUndefined();
    expect(textsOf((await gov.adapter.fetch()).comments)).toEqual(["만들 때 글"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe("DEFAULT_UNIFIED_SOURCE_BADGE", () => {
  it("다른 앱 글 딱지는 「HIVE」 이고 출처가 「hive」 일 때만 다른 앱 글이다", () => {
    expect(DEFAULT_UNIFIED_SOURCE_BADGE.label).toBe("HIVE");
    expect(DEFAULT_UNIFIED_SOURCE_BADGE.isForeign("hive")).toBe(true);
    expect(DEFAULT_UNIFIED_SOURCE_BADGE.isForeign("erp")).toBe(false);
    expect(DEFAULT_UNIFIED_SOURCE_BADGE.isForeign(undefined)).toBe(false);
  });
});

describe("buildDetailHistorySources — 점 색 자리", () => {
  it("노무를 숨긴 앱에서도 기업인증·특허 점 색 자리는 공용 분야 순서 그대로다", () => {
    const { input } = make({
      groups: [TAX, GOV, { key: "cert", label: "기업인증", domains: ["cert"] }, PATENT],
    });
    expect(buildDetailHistorySources(input).sources.map((s) => [s.key, s.dotIndex])).toEqual([
      ["tax-amendment", 0],
      ["government-subsidy", 1],
      ["cert", 3],
      ["patent", 4],
    ]);
  });

  it("공용 분야가 아니면 점 색 자리를 정하지 않는다(보이는 순서 색)", () => {
    const { input } = make({ groups: [TAX, CERT] });
    expect(sourceOf(buildDetailHistorySources(input), CERT.key).dotIndex).toBeUndefined();
  });
});

describe("buildDetailHistorySources — 분야 묶음이 아닌 기록(extraSources)", () => {
  const spec = (writable = false): UnifiedHistorySourceSpec => ({ adapter: fakeListAdapter(), writable, poll: false });

  it("분야들 뒤에 준 순서대로 붙고, 지금 행을 읽는 정보를 받는다", () => {
    const seen: string[] = [];
    const { input } = make({
      groups: [TAX, GOV],
      config: {
        extraSources: [
          { key: "bookkeeping", label: "기장", source: (ctx) => { seen.push(`${ctx.entryId}|${ctx.currentUserName}|${ctx.rowsLoadFailed}|${String(ctx.getPrimaryRow?.()["_id"])}`); return spec(); } },
          { key: "extra-2", label: "둘째", source: () => spec(true) },
        ],
      },
    });
    const result = buildDetailHistorySources(input);
    expect(keysOf(result)).toEqual(["tax-amendment", "government-subsidy", "bookkeeping", "extra-2"]);
    expect(sourceOf(result, "bookkeeping")).toMatchObject({ label: "기장", writable: false });
    expect(sourceOf(result, "extra-2").writable).toBe(true);
    expect(seen).toEqual(["main-1|홍길동|false|main-1"]);
  });

  it("null 이면 빠지고, 분야 키와 겹치면 분야가 이기며, readOnlyGroups 에 들면 쓸 수 없다", () => {
    const { input } = make({
      groups: [TAX, GOV],
      config: {
        readOnlyGroups: ["extra-2"],
        extraSources: [
          { key: "none", label: "없음", source: () => null },
          { key: "government-subsidy", label: "겹침", source: () => spec(true) },
          { key: "extra-2", label: "둘째", source: () => spec(true) },
        ],
      },
    });
    const result = buildDetailHistorySources(input);
    expect(keysOf(result)).toEqual(["tax-amendment", "government-subsidy", "extra-2"]);
    expect(sourceOf(result, "government-subsidy").label).toBe("정부지원금");
    expect(sourceOf(result, "extra-2").writable).toBe(false);
  });

  it("안 주면 예전과 같다", () => {
    const { input } = make({ groups: [TAX, GOV] });
    expect(keysOf(buildDetailHistorySources(input))).toEqual(["tax-amendment", "government-subsidy"]);
  });
});
