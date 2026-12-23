// 상세창이 「히스토리」 탭 하나에 넘길 분야별 연결부 목록을 만든다. 화면 없음.
// 저장 위치는 분야마다 지금 상세창 그대로 둔다 —
//   경정청구(자기 분야)는 행 댓글 통로, 다른 분야는 사업자번호가 있으면 분야 공용 보관함, 없으면 행의 히스토리 칸.
import { makePersistError } from "../../lib/persist-failure";
import type { UnifiedDetailAdapter, UnifiedHistoryConfig } from "../adapter-types";
import type { UnifiedHistoryTabSource } from "../UnifiedHistoryTab";
import {
  makeCommentHistoryAdapter,
  toUnifiedComments,
  type DbComment,
  type HistoryPanelApi,
} from "./comment-history-adapter";
import type { DomainRowLite } from "./customer-detail";
import { DOMAIN_GROUPS, type DomainGroup } from "./domain-config";
import {
  createListStoreHistoryAdapter,
  createOwnFieldHistoryIO,
  createSectionStoreHistoryIO,
  parseHistoryValue,
} from "./history-sources";
import { normalizeBizno } from "./secstore";

/** 다른 앱 글 딱지 기본값 — 앱이 config.sourceBadge 로 바꾸지 않으면 이것을 쓴다. */
export const DEFAULT_UNIFIED_SOURCE_BADGE = { label: "HIVE", isForeign: (s?: string) => s === "hive" };

/** 방금 저장한 칸 값 기억. older = 이 화면이 이미 넘어선 행 값(앞 저장이 늦게 반영된 행을 알아보는 데 쓴다). */
export type OwnFieldMemory = { base: unknown; written: string; older?: unknown[] };

const OLDER_LIMIT = 20;

/** 점 색 자리 — 보이는 순서가 아니라 공용 분야 순서다. 그래야 하이브처럼 분야를 숨긴 앱에서도 같은 분야가 같은 색이다. */
function withDotIndex(source: UnifiedHistoryTabSource): UnifiedHistoryTabSource {
  const dotIndex = DOMAIN_GROUPS.findIndex((group) => group.key === source.key);
  return dotIndex < 0 ? source : { ...source, dotIndex };
}

/** 지금 행 값이 이 화면이 이미 덮어쓴 옛 값(저장 시작 때 값·앞 저장 값)이면 true. */
function isSuperseded(hit: OwnFieldMemory, value: unknown): boolean {
  return Object.is(value, hit.base) || (hit.older?.some((v) => Object.is(v, value)) ?? false);
}

/** 새 저장의 older — 앞 기억을 이어 받되 base·중복은 빼고 가장 최근 것만 남긴다. */
function nextOlder(prev: OwnFieldMemory | undefined, base: unknown): unknown[] {
  if (!prev || !isSuperseded(prev, base)) return [];
  const all = [...(prev.older ?? []), prev.base, prev.written];
  const out: unknown[] = [];
  for (let i = all.length - 1; i >= 0 && out.length < OLDER_LIMIT; i--) {
    const v = all[i];
    if (!Object.is(v, base) && !out.some((o) => Object.is(o, v))) out.unshift(v);
  }
  return out;
}

export type DetailHistorySourcesInput = {
  /** 보여 줄 분야 묶음(화면 순서) */
  groups: DomainGroup[];
  /** 사용자 정의 분야 키 — 빼고 만든다 */
  customIds: ReadonlySet<string>;
  rowsOf: (group: DomainGroup) => DomainRowLite[];
  allRows: DomainRowLite[];
  primaryRow: Record<string, unknown>;
  /**
   * 지금 화면이 들고 있는 행을 돌려준다(없으면 primaryRow). 사업자번호 없는 분야는 행의 히스토리 칸에 저장하는데,
   * 연결부는 저장마다 다시 만들지 않아 만들 때 받은 행만 읽으면 그 뒤 다른 직원이 더한 글을 못 보고 덮어 지운다.
   * 읽을 때마다 이 함수로 지금 행을 본다. 사업자번호 판정에 쓰는 primaryRow 는 만들 때 값 그대로다.
   * 앱 연결부에는 primaryRow 와 함께 이 함수(getPrimaryRow)도 넘긴다 — 첫 기록이 계약 줄을 만들 때 지금 행을 쓰게.
   */
  getPrimaryRow?: () => Record<string, unknown>;
  entryId: string;
  isAdmin: boolean;
  currentUserName: string;
  onSaved: () => void;
  adapter: UnifiedDetailAdapter;
  historyApi: HistoryPanelApi;
  config: UnifiedHistoryConfig;
  /** ctx.rowsLoadFailed 로 그대로 넘긴다(없으면 false) */
  rowsLoadFailed?: boolean;
  /** 시험용 — 분야 공용 보관함 통로에 넘긴다 */
  fetchImpl?: typeof fetch;
  /**
   * 사업자번호 없는 분야가 방금 저장한 히스토리 칸 값을 기억해 두는 곳(열쇠 `entryId|칸이름`).
   * 연결부는 저장 뒤 다시 만들지 않아 처음 받은 행 사진을 계속 읽으므로, 이것이 없으면
   * 저장 뒤 탭을 나갔다 올 때 옛 값을 읽고 다음 저장이 방금 쓴 글을 덮어 지운다. 없으면 기억하지 않는다.
   */
  ownFieldCache?: Map<string, OwnFieldMemory>;
};

export type DetailHistorySources = {
  /** 분야 묶음 순서대로의 연결부 */
  sources: UnifiedHistoryTabSource[];
  /**
   * 사업자번호가 없어 행의 히스토리 칸에 저장하는 분야 키.
   * 앞의 「이 화면에만 저장」 안내를 띄울지 정하는 데 쓴다 — 비어 있으면 띄울 까닭이 없다.
   * (연결부 목록만으로는 앱 설정으로 만든 연결부와 가를 수 없어 만들 때 함께 적어 둔다.)
   */
  ownFieldKeys: string[];
};

/**
 * 분야 묶음마다 아래 첫 번째로 맞는 규칙 하나로 연결부를 만든다. 부를 때마다 새 연결부를 만든다 —
 * 언제 다시 부를지는 부르는 쪽이 정한다.
 */
export function buildDetailHistorySources(input: DetailHistorySourcesInput): DetailHistorySources {
  const {
    groups,
    customIds,
    rowsOf,
    allRows,
    primaryRow,
    getPrimaryRow,
    entryId,
    isAdmin,
    currentUserName,
    onSaved,
    adapter,
    historyApi,
    config,
    rowsLoadFailed = false,
    fetchImpl,
    ownFieldCache,
  } = input;
  // 사업자번호 없는 분야가 읽는 「지금 행」 — 연결부를 다시 만들지 않아도 같은 업체의 최신 행을 본다.
  // _id 가 같은 행만 믿고(_id 가 비면 같은 업체로 볼 수 없다), 다른 업체로 넘어간 뒤에는 마지막으로 본 같은 업체 행을 쓴다.
  const primaryId = String(primaryRow["_id"] ?? "").trim();
  let lastSameRow = primaryRow;
  const currentRow = (): Record<string, unknown> => {
    if (!getPrimaryRow || primaryId === "") return primaryRow;
    const latest = getPrimaryRow();
    if (String(latest["_id"] ?? "").trim() !== primaryId) return lastSameRow;
    lastSameRow = latest;
    return latest;
  };
  const readOnlyKeys = new Set(config.readOnlyGroups ?? []);
  const ownSource = config.ownSource ?? "erp";
  const bizno = normalizeBizno(primaryRow["15사업자번호"]);
  const sources: UnifiedHistoryTabSource[] = [];
  const ownFieldKeys: string[] = [];

  for (const group of groups) {
    // 1 사용자 정의 분야는 뺀다.
    if (customIds.has(group.key)) continue;
    const readOnly = readOnlyKeys.has(group.key);

    // 2 앱이 준 연결부가 먼저다(자기 분야·커스텀 패널 분야도). null 이면 통합 히스토리에서 뺀다.
    const fromApp = config.sources?.[group.key];
    if (fromApp) {
      const spec = fromApp({
        group,
        rows: rowsOf(group),
        allRows,
        primaryRow,
        getPrimaryRow: currentRow,
        entryId,
        isAdmin,
        currentUserName,
        onSaved,
        adapter,
        rowsLoadFailed,
      });
      if (spec === null) continue;
      sources.push({ ...spec, key: group.key, label: group.label, writable: spec.writable && !readOnly });
      continue;
    }

    // 3 앱 고유 패널 분야는 히스토리 저장소도 앱 고유라 여기서 못 만든다 — 앱이 2번으로 줘야 한다.
    if (adapter.components.sectionPanels?.[group.key] || adapter.components.sectionHistoryPanels?.[group.key]) continue;

    // 4 자기 분야(경정청구)는 행 댓글 통로. 행이 없으면 뺀다.
    if (group.key === adapter.ownDomain) {
      const first = rowsOf(group)[0];
      if (!first) continue;
      const rawComments = first.row._comments;
      // 줄이 메모 본문을 안 싣는 앱(ERP 목록, 2026-12-07)은 칸이 배열이 아니다 — 「기록이 없다」가 아니라 「아직 모른다」이므로
      // 빈 목록 씨앗 대신 씨앗 속성 자체를 두지 않는다(「기록 없음」이 잠깐 뜨는 것을 막는다). 빈 배열([])은 정말 없는 줄이라 씨앗으로 쓴다.
      // seedPending 은 다른 분야 씨앗만 먼저 그려졌다가 이 분야 글이 나중에 끼어드는 흔들림을 막는 표시다(UnifiedHistoryTab).
      const hasSeed = Array.isArray(rawComments);
      // 카톡 보고문은 통로가 있을 때만 단다 — 없으면 속성 자체를 두지 않는다.
      const buildReport = historyApi.buildKakaoReport;
      sources.push({
        key: group.key,
        label: group.label,
        adapter: makeCommentHistoryAdapter(first.entryId, currentUserName, historyApi, ownSource, onSaved),
        writable: !readOnly,
        poll: true,
        ...(hasSeed ? { seed: toUnifiedComments(rawComments as DbComment[]) } : { seedPending: true }),
        ...(buildReport
          ? { buildKakaoReport: (originalId: string) => buildReport.call(historyApi, first.entryId, originalId) }
          : {}),
      });
      continue;
    }

    // 5 그 밖은 행이 없어도 만든다. 사업자번호가 있으면 분야 공용 보관함, 없으면 행의 히스토리 칸.
    const field = `uc:${group.key}:_history`;
    const cacheKey = `${entryId ?? ""}|${field}`;
    // 행이 아직 새로 안 왔으면(저장할 때 본 행 값이거나 이 화면이 이미 넘어선 옛 값) 방금 저장한 값을, 그 밖의 새 행이면 행 값을 믿고 기억을 버린다.
    const readOwn = (): unknown => {
      const now = currentRow()[field];
      const hit = ownFieldCache?.get(cacheKey);
      if (hit && isSuperseded(hit, now)) return hit.written;
      if (hit) ownFieldCache?.delete(cacheKey);
      return now;
    };
    const fallback = parseHistoryValue(bizno ? primaryRow[field] : readOwn());
    const io = bizno
      ? createSectionStoreHistoryIO({
          bizno,
          sectionKey: group.key,
          fallback: () => fallback,
          onSaved,
          ...(fetchImpl ? { fetchImpl } : {}),
        })
      : createOwnFieldHistoryIO({
          read: readOwn,
          write: async (json) => {
            if (!entryId) throw makePersistError("server", "저장 대상을 찾지 못했습니다.");
            // 기억의 base 는 저장하기 전에 본 행 값이다 — 저장하는 동안 행이나 업체가 바뀌어도 흔들리지 않게 먼저 잡는다.
            const prev = ownFieldCache?.get(cacheKey);
            const base = currentRow()[field];
            const older = nextOlder(prev, base);
            await adapter.api.saveOwnField(entryId, field, json);
            // 저장이 성공한 뒤에만 기억한다 — 실패하면 기억하지 않는다.
            ownFieldCache?.set(cacheKey, { base, written: json, ...(older.length ? { older } : {}) });
            onSaved();
          },
        });
    const list = createListStoreHistoryAdapter({
      io,
      ownSource,
      currentUserName,
      uploadImage: (file) => historyApi.uploadImage(file).then((r) => r.url),
    });
    sources.push({
      key: group.key,
      label: group.label,
      adapter: list,
      writable: !readOnly,
      poll: false,
      // 씨앗은 사업자번호가 없을 때만 — 보관함이 있는 분야는 읽기가 끝난 뒤에 보여 준다.
      ...(bizno ? {} : { seed: fallback }),
      ...(list.sendDraftOnLeave ? { sendDraftOnLeave: list.sendDraftOnLeave } : {}),
    });
    if (!bizno) ownFieldKeys.push(group.key);
  }

  // 6 분야 묶음이 아닌 기록(앱이 준 추가 탭의 기록)은 분야들 뒤에 붙인다. 이미 있는 분야 키와 겹치면 분야가 이긴다.
  for (const extra of config.extraSources ?? []) {
    if (groups.some((g) => g.key === extra.key) || sources.some((s) => s.key === extra.key)) continue;
    const spec = extra.source({
      allRows,
      primaryRow,
      getPrimaryRow: currentRow,
      entryId,
      isAdmin,
      currentUserName,
      onSaved,
      adapter,
      rowsLoadFailed,
    });
    if (spec === null) continue;
    sources.push({ ...spec, key: extra.key, label: extra.label, writable: spec.writable && !readOnlyKeys.has(extra.key) });
  }

  return { sources: sources.map(withDotIndex), ownFieldKeys };
}
