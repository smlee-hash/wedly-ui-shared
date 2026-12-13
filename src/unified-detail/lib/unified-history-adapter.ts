// 분야마다 따로 있는 히스토리 연결부 여러 개를 하나의 HistoryAdapter 로 묶는다. 화면 없음.
//
// 저장은 분야마다 그대로 두고, 읽을 때만 합쳐 보여 준다.
// 쓰기·고치기·지우기는 그 기록이 든 분야 저장소에만 보낸다.
import type { HistoryAdapter, HistoryFetchResult } from "../../components/HistoryPanel";
import type { UnifiedComment } from "../../unified/history-core";
import {
  ALL_DOMAIN_FILTER,
  ambiguousModifyMessage,
  filterByDomain,
  mergeDomainHistories,
  replaceDomainComments,
  resolveOwnerDomain,
  type DomainHistoryList,
  type MergedHistoryItem,
} from "../../unified/unified-history";
import { LIST_STORE_ITEM_MISSING_MESSAGE } from "./history-sources";

export const UNIFIED_NO_WRITABLE_MESSAGE = "이 앱에서는 히스토리를 쓸 수 없습니다.";
export const UNIFIED_NOT_MODIFIABLE_MESSAGE = "이 기록은 여기서 고칠 수 없습니다.";

/** 같은 id 가 둘일 때 어느 글인지 가리는 내용. */
export type ExpectedHistoryComment = Pick<UnifiedComment, "name" | "text" | "createdAt">;

export type UnifiedHistorySource = {
  /** 분야 키(DomainHistoryList.domain 과 같은 값) */
  key: string;
  adapter: {
    fetch: () => Promise<HistoryFetchResult>;
    create: (i: { text: string; category?: string }) => Promise<UnifiedComment[]>;
    edit: (i: { commentId: string; text: string; expected?: ExpectedHistoryComment }) => Promise<UnifiedComment[]>;
    remove: (i: { commentId: string; expected?: ExpectedHistoryComment }) => Promise<UnifiedComment[]>;
    uploadImage?: (file: File) => Promise<string>;
  };
  /** 이 앱·이 사람이 이 분야에 쓸 수 있나 */
  writable: boolean;
  /** true 면 fetch 때마다 다시 읽는다(경정청구). 아니면 처음 읽은 뒤로는 다시 안 읽는다. */
  poll?: boolean;
  /**
   * true 면 이 분야는 아직 저장할 항목이 없어 첫 글을 쓸 때 새 항목을 만든다(계약 줄 없는 업체의 정부지원금).
   * 메모 하나로 몰래 항목이 생기지 않게, 사람이 직접 고를 때만 기록할 곳이 된다.
   */
  createsOnFirstWrite?: boolean;
  /**
   * true 면 관리자가 이 분야의 남의 기록·다른 앱 기록도 고치고 지운다. 없으면 자기 기록만.
   * 분야마다 예전 패널이 관리자 권한을 넘겼는지를 그대로 옮긴다(정부지원금만 넘겼다 — NO.847 요청 21줄).
   */
  adminCanModify?: boolean;
};

export type UnifiedHistoryState = {
  /** 한 번이라도 읽기나 쓰기가 성공한 분야만, sources 순서 */
  lists: DomainHistoryList[];
  /** 거르지 않은 합친 목록 */
  merged: MergedHistoryItem[];
  loaded: string[];
  /** 마지막 읽기가 실패한 분야(이미 읽은 분야도 포함) */
  failed: string[];
};

export type UnifiedHistoryAdapterOptions = {
  sources: UnifiedHistorySource[];
  /** 지금 분야 단추 값(ALL_DOMAIN_FILTER 또는 분야 키) — 부를 때마다 새로 읽는다 */
  getFilter: () => string;
  /** 지금 「기록할 곳」 — 부를 때마다 새로 읽는다 */
  getComposeDomain: () => string | null;
  /** 안내 문구에 쓸 분야 이름(없으면 키 그대로) */
  labelOf?: (key: string) => string;
  onChange?: (state: UnifiedHistoryState) => void;
  /** 고치기·지우기가 성공한 뒤, 그 기록을 가진 분야와 함께 불린다 */
  onModified?: (kind: "edit" | "remove", domain: string) => void;
};

export type UnifiedHistoryAdapter = HistoryAdapter & {
  /** 늘 새 배열들 */
  state: () => UnifiedHistoryState;
  /** writable 인 분야 키, sources 순서 */
  writableDomains: () => string[];
  /** 합친 목록(거르지 않은 것)에서 id 로 찾는다 */
  findItem: (id: string) => MergedHistoryItem | undefined;
  /** 마지막으로 성공한 create 의 분야(처음엔 null) */
  lastWriteDomain: () => string | null;
};

/** 동기로 던지는 연결부도 거절된 약속으로 바꿔, 한 분야가 다른 분야 읽기를 막지 않게 한다. */
async function safely<T>(run: () => Promise<T>): Promise<T> {
  return run();
}

export function createUnifiedHistoryAdapter(opts: UnifiedHistoryAdapterOptions): UnifiedHistoryAdapter {
  const { getFilter, getComposeDomain, labelOf, onChange, onModified } = opts;
  // 받은 배열을 그대로 쥐지 않는다 — 밖에서 바꿔도 여기는 안 바뀐다.
  const sources = [...opts.sources];
  const byKey = new Map<string, UnifiedHistorySource>();
  for (const source of sources) {
    // 키가 겹치면 한 분야의 목록이 다른 분야 것을 덮으니 설정 실수를 바로 알린다.
    if (byKey.has(source.key)) throw new Error(`분야 키가 겹칩니다: ${source.key}`);
    byKey.set(source.key, source);
  }

  // 읽기나 쓰기가 한 번이라도 성공한 분야의 목록만 든다.
  let lists: DomainHistoryList[] = [];
  const failed = new Set<string>();
  let lastWrite: string | null = null;
  // 메모는 읽기에서만 온다. 메모를 준 가장 최근 확정 읽기 것을 쓴다.
  let memo: { domain: string; latestMemo: string; memoCount: number } | null = null;

  // 분야마다 시계 — issued 는 마지막으로 나눠 준 값, settled 는 확정된 값.
  const clocks = new Map<string, { issued: number; settled: number }>();
  const clockOf = (key: string) => {
    let clock = clocks.get(key);
    if (!clock) {
      clock = { issued: 0, settled: 0 };
      clocks.set(key, clock);
    }
    return clock;
  };

  const hasList = (key: string) => lists.some((list) => list.domain === key);
  const orderedLists = () => sources.flatMap(({ key }) => lists.filter((list) => list.domain === key));
  const failedKeys = () => sources.map((s) => s.key).filter((key) => failed.has(key));
  const writableDomains = () => sources.filter((s) => s.writable).map((s) => s.key);
  const mergedNow = () => mergeDomainHistories(orderedLists());
  const view = () => filterByDomain(mergedNow(), getFilter());

  const state = (): UnifiedHistoryState => {
    const ordered = orderedLists();
    return {
      // 목록 안의 글도 복사해 돌려준다 — 받은 쪽이 고쳐도 안쪽 목록은 그대로다.
      lists: ordered.map(({ domain, comments }) => ({ domain, comments: comments.map((c) => ({ ...c })) })),
      merged: mergeDomainHistories(ordered),
      loaded: ordered.map((list) => list.domain),
      failed: failedKeys(),
    };
  };

  // 바뀐 게 없는 읽기(같은 목록을 다시 읽음)는 알리지 않으려고 앞뒤를 견준다.
  const signature = () => JSON.stringify([orderedLists(), failedKeys()]);

  const findItem = (id: string) => mergedNow().find((item) => item.id === id);

  // 쓰기가 성공하면 그 분야 시계를 올려 확정한다 — 이보다 먼저 시작한 읽기는 버려진다.
  // 서버가 돌려준 최신 목록 전체를 알게 됐으므로 이전 읽기 실패 표시도 함께 지운다.
  const confirmWrite = (domain: string, comments: UnifiedComment[]) => {
    const clock = clockOf(domain);
    clock.settled = ++clock.issued;
    lists = replaceDomainComments(lists, domain, [...comments]);
    failed.delete(domain);
  };

  const readAll: UnifiedHistoryAdapter["fetch"] = async () => {
    // 못 읽은 분야와 다시 읽기로 한 분야만 읽는다.
    const targets = sources.filter((s) => s.poll || !hasList(s.key));
    // 시계는 읽기를 시작할 때 받는다.
    const reads = targets.map((source) => ({
      source,
      at: ++clockOf(source.key).issued,
      promise: safely(() => source.adapter.fetch()),
    }));
    const settled = await Promise.allSettled(reads.map((read) => read.promise));
    const outcomes = reads.map((read, i) => ({ ...read, outcome: settled[i] }));

    const before = signature();
    let firstError: { reason: unknown } | null = null;
    for (const { source, at, outcome } of outcomes) {
      const clock = clockOf(source.key);
      // 더 늦게 시작한 읽기나 쓰기가 이미 확정됐으면 이 결과는 버린다.
      if (at <= clock.settled) continue;
      if (outcome.status === "rejected") {
        failed.add(source.key);
        if (!firstError) firstError = { reason: outcome.reason };
        continue;
      }
      clock.settled = at;
      lists = replaceDomainComments(lists, source.key, [...outcome.value.comments]);
      failed.delete(source.key);
      const { latestMemo, memoCount } = outcome.value;
      if (latestMemo !== undefined) memo = { domain: source.key, latestMemo, memoCount: memoCount ?? 0 };
    }
    if (signature() !== before) onChange?.(state());

    // 읽은 분야가 하나도 없을 때만 불러오기 실패다. 하나라도 있으면 그것만 보여 준다.
    if (lists.length === 0 && firstError) throw firstError.reason;

    const filter = getFilter();
    const ordered = orderedLists();
    const merged = mergeDomainHistories(ordered);
    // 읽기가 성공한 분야만 키로 담는다 — 일부 분야 읽기만 실패했을 때 못 읽은 분야의 쓰다 만 글을
    // 「서버에 없다」로 잘못 판단해 입력칸에 되살려 두 번 올리는 일을 막는다.
    const draftCheckTextsByScope: Record<string, string[]> = {};
    for (const list of ordered) {
      draftCheckTextsByScope[list.domain] = list.comments.map((c) => c.text);
    }
    // 되살리기 대조는 분야 단추와 상관없이 읽은 분야의 글 전부로 한다 — 거른 목록만 주면 다른 분야에 이미 들어간 글을 또 되살린다.
    const result: HistoryFetchResult = {
      comments: filterByDomain(merged, filter),
      draftCheckTexts: merged.map((c) => c.text),
      draftCheckTextsByScope,
    };
    if (memo) {
      // 메모는 그 분야 것이라, 다른 분야 단추에서는 비워서 보여 준다.
      const shown = filter === ALL_DOMAIN_FILTER || filter === memo.domain;
      result.latestMemo = shown ? memo.latestMemo : "";
      result.memoCount = shown ? memo.memoCount : 0;
    }
    return result;
  };

  const create: UnifiedHistoryAdapter["create"] = async ({ text, category }) => {
    const domain = getComposeDomain();
    const source = domain === null ? undefined : byKey.get(domain);
    if (!source?.writable) throw new Error(UNIFIED_NO_WRITABLE_MESSAGE);
    const comments = await source.adapter.create(category === undefined ? { text } : { text, category });
    confirmWrite(source.key, comments);
    lastWrite = source.key;
    onChange?.(state());
    return view();
  };

  // 고치기·지우기 공통 — 그 기록이 든 분야 하나에만 보낸다.
  const modify = async (
    kind: "edit" | "remove",
    commentId: string,
    send: (adapter: UnifiedHistorySource["adapter"], id: string, expected: ExpectedHistoryComment) => Promise<UnifiedComment[]>,
  ) => {
    const item = findItem(commentId);
    if (!item) throw new Error(LIST_STORE_ITEM_MISSING_MESSAGE);
    const owner = resolveOwnerDomain(item, { filter: getFilter(), writable: writableDomains() });
    if (owner.kind === "none") throw new Error(UNIFIED_NOT_MODIFIABLE_MESSAGE);
    if (owner.kind === "ambiguous") {
      throw new Error(ambiguousModifyMessage(owner.domains, labelOf ?? ((key) => key)));
    }
    const source = byKey.get(owner.domain);
    // 고칠 분야는 쓰기 가능한 분야에서 고르므로 여기로 오지 않는다. 타입을 좁히려고 둔다.
    if (!source) throw new Error(UNIFIED_NOT_MODIFIABLE_MESSAGE);
    const expected = { name: item.name, text: item.text, createdAt: item.createdAt };
    const comments = await send(source.adapter, item.originalId, expected);
    confirmWrite(source.key, comments);
    onChange?.(state());
    onModified?.(kind, source.key);
    return view();
  };

  const adapter: UnifiedHistoryAdapter = {
    fetch: readAll,
    create,
    edit: ({ commentId, text }) =>
      modify("edit", commentId, (target, id, expected) => target.edit({ commentId: id, text, expected })),
    remove: ({ commentId }) =>
      modify("remove", commentId, (target, id, expected) => target.remove({ commentId: id, expected })),
    state,
    writableDomains,
    findItem,
    lastWriteDomain: () => lastWrite,
  };

  // 올리기가 있는 분야가 하나도 없으면 속성 자체를 두지 않는다 — 화면이 올리기 단추를 가리는 근거다.
  const uploaders: { key: string; upload: (file: File) => Promise<string> }[] = [];
  for (const source of sources) {
    const upload = source.adapter.uploadImage;
    if (upload) uploaders.push({ key: source.key, upload: (file) => upload.call(source.adapter, file) });
  }
  const firstUploader = uploaders[0];
  if (firstUploader) {
    adapter.uploadImage = (file) => {
      const domain = getComposeDomain();
      return (uploaders.find((u) => u.key === domain) ?? firstUploader).upload(file);
    };
  }

  return adapter;
}
