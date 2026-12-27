"use client";

// 「히스토리」 탭 하나 — 위에 분야 단추 줄, 아래에 공용 HistoryPanel 하나(NO.847).
// 저장은 분야마다 그대로 둔다. 쓰기·고치기·지우기는 묶음 연결부를 거쳐 그 기록의 분야 저장소에만 간다.
// 상세창에 붙이는 일은 따로 한다 — 이 부품은 단추 줄·딱지·기록할 곳 고르기만 맡는다.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HistoryPanel, type HistoryComposerActionsApi } from "../components/HistoryPanel";
import type { UnifiedComment } from "../unified/history-core";
import {
  ALL_DOMAIN_FILTER,
  AMBIGUOUS_MODIFY_TITLE,
  DOMAIN_DELETE_TITLE,
  ambiguousModifyMessage,
  countByDomain,
  defaultComposeDomain,
  domainDeleteMessage,
  filterByDomain,
  mergeDomainHistories,
  resolveOwnerDomain,
  type MergedHistoryItem,
} from "../unified/unified-history";
import { useHistoryTabDialog } from "./history-tab-dialog";
import {
  UNIFIED_NO_WRITABLE_MESSAGE,
  createUnifiedHistoryAdapter,
  type UnifiedHistorySource,
  type UnifiedHistoryState,
} from "./lib/unified-history-adapter";

export type UnifiedHistoryTabSource = UnifiedHistorySource & {
  /** 단추·딱지·안내에 쓰는 분야 이름 */
  label: string;
  /** 점 색 자리(0부터). 없으면 sources 순서 — 앱이 분야를 숨겨도 같은 분야는 같은 색이게 한다 */
  dotIndex?: number;
  /** 부모가 이미 가진 목록 — 읽기가 끝나기 전에 먼저 보여 준다 */
  seed?: UnifiedComment[];
  /**
   * 이 분야의 씨앗을 아직 모른다(기록이 없다는 뜻이 아니다). 참이면 다른 분야의 씨앗만 먼저 보여 주지 않고
   * 첫 읽기가 끝날 때까지 불러오는 중으로 둔다 — 다른 분야 씨앗이 빈 목록이면 「기록 없음」이 잠깐 뜨고,
   * 기록이 있으면 이 분야 글이 나중에 끼어들어 화면이 흔들리기 때문이다.
   */
  seedPending?: boolean;
  /** 떠날 때 치던 글을 이 분야로 보내는 통로 */
  sendDraftOnLeave?: (text: string) => void;
  /** 이 분야에 쓸 때만 입력칸 아래에 보이는 조각 */
  composerExtra?: ReactNode;
  /** 이 분야에 쓸 때만 「등록」 왼쪽에 보이는 앱 단추(예: ERP 「☎ 예약」) */
  composerActions?: (api: HistoryComposerActionsApi) => ReactNode;
  /** 이 분야에 저장한 뒤 부른다 */
  onSent?: (text: string) => void | Promise<void>;
  /**
   * 이 분야에 저장한 뒤 띄울 알림 글 — onSent 보다 먼저 부른다.
   * undefined 면 기본 「○○ 히스토리에 등록했습니다.」, null 이면 알림을 띄우지 않는다.
   */
  sentToast?: (text: string) => string | null | undefined;
  /** 이 분야 기록의 카톡 보고문(원래 기록 id 로) */
  buildKakaoReport?: (originalId: string) => Promise<string | null>;
};

export type UnifiedHistoryTabProps = {
  /** 부르는 쪽이 useMemo 로 고정한다. 바뀌면 연결부를 새로 만든다. */
  sources: UnifiedHistoryTabSource[];
  /** 처음 눌려 있을 단추. 처음 그릴 때만 읽는다. */
  initialFilter?: string;
  /** 처음 직접 골라 둘 기록할 곳. 처음 그릴 때만 읽고, 쓸 수 있는 분야 키가 아니면 없는 셈 친다. */
  initialPicked?: string | null;
  /** 단추를 누르거나 기록할 곳을 고를 때마다, 그때 눌린 단추와 고른 곳(단추를 누르면 고른 곳은 null)을 알린다. */
  onViewChange?: (view: { filter: string; picked: string | null }) => void;
  /** 「전체」일 때 기록할 곳 기본값(마지막으로 본 분야) */
  contextDomain?: string | null;
  currentUserName: string;
  ownSource?: string;
  isAdmin?: boolean;
  timeFormatter?: (iso: string) => string;
  pollingIntervalMs?: number;
  enableImagePaste?: boolean;
  sourceBadge?: { label: string; isForeign: (source?: string) => boolean };
  confirmDialog?: (
    message: string,
    opts?: { title?: string; danger?: boolean; confirmLabel?: string },
  ) => Promise<boolean>;
  alertDialog?: (message: string, opts?: { title?: string }) => void;
  draftId?: string;
  buildKakaoReport?: (item: MergedHistoryItem) => Promise<string>;
  composerExtra?: ReactNode;
  /** 「등록」 왼쪽 앱 단추 — 기록할 곳 분야 것이 있으면 그것, 없으면 이것. */
  composerActions?: (api: HistoryComposerActionsApi) => ReactNode;
  /** 저장이 성공한 뒤, 저장된 분야와 함께 불린다. */
  onSent?: (text: string, domain: string) => void | Promise<void>;
  /** 쓸 수 없는 분야 단추일 때의 안내. 없으면 기본 문구. */
  foreignWriteHint?: (filterDomain: string, composeDomain: string) => ReactNode;
  /** 기록 본문 아래에 앱이 붙이는 줄(예: ERP 의 통화 정보·녹음 재생). 원래 기록 id 는 item.originalId 다. 없으면 안 그린다. */
  itemFooter?: (item: MergedHistoryItem) => ReactNode;
  /** 아래 작성칸을 접고 펼 수 있게 한다(HistoryPanel 의 collapsibleComposer 그대로). 없으면 늘 펼쳐져 있다. */
  collapsibleComposer?: boolean;
};

/** 분야 점 색 — 분야가 정한 자리(dotIndex)가 있으면 그 색, 없으면 sources 순서대로 돌려 쓴다. */
const DOT_CLASSES = [
  "bg-wedly-accent",
  "bg-wedly-green",
  "bg-wedly-purple",
  "bg-wedly-gold-ink",
  "bg-wedly-navy",
  "bg-wedly-teal",
  "bg-wedly-orange",
];
const dotClassOf = (sources: UnifiedHistoryTabSource[], index: number) =>
  DOT_CLASSES[(sources[index]?.dotIndex ?? index) % DOT_CLASSES.length];

const FILTER_BUTTON_BASE =
  "inline-flex h-[30px] items-center gap-1.5 rounded-full border px-[11px] text-[12px] font-semibold transition-colors";
const FILTER_BUTTON_PRESSED = " border-wedly-bd-blue bg-wedly-bg-blue text-wedly-accent-ink";
const FILTER_BUTTON_IDLE = " border-wedly-bd bg-white text-wedly-t2 hover:bg-wedly-bg-gray";

const TOAST_MS = 2200;
/**
 * 히스토리 목록이 줄어들 수 있는 가장 작은 높이 — 짧은 기록 5건 안팎이 보이는 높이(노션 43a7b6a9 「적어도 5줄」).
 * 화면이 낮으면 화면 높이의 40%, 그리고 창 머리·탭·필터·작성칸(누른 입력칸 포함)을 뺀 높이(100vh − 410px)까지만 잡아
 * 작성칸이 창 밖으로 밀리지 않게 한다. 모자란 자리는 작성칸 아래 앱 칸, 그다음 작성칸 전체가 스크롤로 낸다.
 */
export const HISTORY_LIST_MIN_HEIGHT = "min(320px, 40vh, calc(100vh - 410px))";
const EDIT_TOAST = "고친 내용을 저장했습니다.";
const DELETE_FALLBACK_MESSAGE = "이 기록을 지웁니다. 지운 기록은 되돌릴 수 없습니다.";
const KAKAO_UNAVAILABLE_MESSAGE = "이 기록은 카톡 보고문을 만들 수 없습니다.";

/** 일부 분야 읽기가 실패했을 때 목록 위에 띄우는 안내 — 못 읽은 분야가 「기록 없음」으로 보이지 않게 한다. */
const partialLoadFailedMessage = (labels: string[]) =>
  `${labels.join("·")} 히스토리를 불러오지 못했습니다. 지금 보이는 목록에 그 분야 기록이 빠져 있을 수 있습니다.`;
/** 못 읽은 분야 단추를 눌렀을 때 빈 목록 자리에 보이는 문구. */
const domainLoadFailedEmptyText = (label: string) => `${label} 히스토리를 불러오지 못했습니다.`;

const labelFor = (sources: UnifiedHistoryTabSource[], key: string) =>
  sources.find((source) => source.key === key)?.label ?? key;

/** 첫 글이 새 항목을 만드는 쓸 수 있는 분야 키, sources 순서. 연결부와 화면이 같이 써야 보이는 곳과 저장되는 곳이 같다. */
const creatingKeysOf = (sources: UnifiedHistoryTabSource[]) =>
  sources.filter((source) => source.writable && source.createsOnFirstWrite === true).map((source) => source.key);

/** 「~로/으로」 — 받침 없음·ㄹ 받침·한글이 아닌 끝글자는 「로」, 그 밖의 받침은 「으로」. */
function roSuffix(word: string): string {
  const code = word.charCodeAt(word.length - 1);
  if (!(code >= 0xac00 && code <= 0xd7a3)) return "로";
  const jong = (code - 0xac00) % 28;
  return jong === 0 || jong === 8 ? "로" : "으로";
}

function Dot({ colorClass }: { colorClass: string }) {
  return <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${colorClass}`} />;
}

export function UnifiedHistoryTab({
  sources,
  initialFilter,
  initialPicked,
  onViewChange,
  contextDomain = null,
  currentUserName,
  ownSource,
  isAdmin,
  timeFormatter,
  pollingIntervalMs,
  enableImagePaste,
  sourceBadge,
  confirmDialog,
  alertDialog,
  draftId,
  buildKakaoReport,
  composerExtra,
  composerActions,
  onSent,
  foreignWriteHint,
  itemFooter,
  collapsibleComposer,
}: UnifiedHistoryTabProps) {
  // 앱이 확인·안내 창을 안 주면 탭 안 WEDLY 창을 쓴다 — 브라우저 기본 창은 제목이 없다. 앱 창이 있으면 그것만 부른다.
  const tabDialog = useHistoryTabDialog();
  const shownConfirmDialog = confirmDialog ?? tabDialog.confirm;
  const shownAlertDialog = alertDialog ?? tabDialog.alert;

  // 지금 눌린 단추와 사람이 직접 고른 기록할 곳. 처음 눌림은 처음 그릴 때만 읽는다.
  const [filter, setFilter] = useState<string>(() =>
    initialFilter !== undefined &&
    (initialFilter === ALL_DOMAIN_FILTER || sources.some((source) => source.key === initialFilter))
      ? initialFilter
      : ALL_DOMAIN_FILTER,
  );
  const [picked, setPicked] = useState<string | null>(() =>
    initialPicked !== undefined &&
    initialPicked !== null &&
    sources.some((source) => source.key === initialPicked && source.writable)
      ? initialPicked
      : null,
  );
  // 단추를 누를 때마다 1 늘어난다 — 공용 패널이 열려 있던 고치기 칸을 닫는 신호(같은 단추를 다시 눌러도 닫는다).
  const [buttonPressCount, setButtonPressCount] = useState(0);
  // 연결부는 부를 때마다 지금 값을 읽어야 해서 ref 에도 둔다. ref 는 처리기·효과 안에서만 바꾼다.
  const filterRef = useRef(filter);
  const pickedRef = useRef<string | null>(picked);
  const contextRef = useRef<string | null>(contextDomain);
  useLayoutEffect(() => {
    contextRef.current = contextDomain;
  }, [contextDomain]);

  // 연결부가 알려 준 상태. 어느 sources 의 것인지 함께 담아, sources 가 바뀌면 옛 것은 없는 셈 친다.
  const [pack, setPack] = useState<{ owner: UnifiedHistoryTabSource[]; state: UnifiedHistoryState } | null>(null);
  const uState = pack !== null && pack.owner === sources ? pack.state : null;

  // ── 쓰기·고치기·지우기 뒤 알림 — 새 알림이 오면 앞 타이머를 지우고 다시 센다 ──
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    },
    [],
  );
  const showToast = useCallback((text: string) => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    setToast(text);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, TOAST_MS);
  }, []);

  const adapter = useMemo(() => {
    const writableKeys = sources.filter((source) => source.writable).map((source) => source.key);
    const creatingKeys = creatingKeysOf(sources);
    // 눌려 있던 분야가 sources 에서 없어졌으면 「전체」로 본다.
    const currentFilter = () => {
      const value = filterRef.current;
      return value === ALL_DOMAIN_FILTER || sources.some((source) => source.key === value) ? value : ALL_DOMAIN_FILTER;
    };
    return createUnifiedHistoryAdapter({
      sources,
      getFilter: currentFilter,
      getComposeDomain: () =>
        defaultComposeDomain({
          picked: pickedRef.current,
          filter: currentFilter(),
          contextDomain: contextRef.current,
          writable: writableKeys,
          creating: creatingKeys,
        }),
      labelOf: (key) => labelFor(sources, key),
      onChange: (state) => setPack({ owner: sources, state }),
      onModified: (kind, domain) =>
        showToast(kind === "edit" ? EDIT_TOAST : `${labelFor(sources, domain)} 히스토리에서 지웠습니다.`),
    });
  }, [sources, showToast]);

  const activeFilter =
    filter === ALL_DOMAIN_FILTER || sources.some((source) => source.key === filter) ? filter : ALL_DOMAIN_FILTER;
  const labelOf = useCallback((key: string) => labelFor(sources, key), [sources]);
  const writable = useMemo(
    () => sources.filter((source) => source.writable).map((source) => source.key),
    [sources],
  );
  const creating = useMemo(() => creatingKeysOf(sources), [sources]);

  // 보여 줄 합친 목록 — 한 분야라도 읽었으면 연결부의 것, 아직이면 부모가 준 씨앗(없으면 null).
  // 모든 분야 읽기가 실패해 읽은 분야가 없을 때는 씨앗을 그대로 둔다.
  const base = useMemo<MergedHistoryItem[] | null>(() => {
    if (uState !== null && uState.loaded.length > 0) return uState.merged;
    if (sources.some((source) => source.seedPending === true)) return null; // 씨앗을 모르는 분야가 있으면 일부 씨앗만 보이지 않게
    const seeded = sources.flatMap((source) =>
      source.seed !== undefined ? [{ domain: source.key, comments: source.seed }] : [],
    );
    return seeded.length > 0 ? mergeDomainHistories(seeded) : null;
  }, [uState, sources]);
  const seedComments = useMemo(
    () => (base === null ? undefined : filterByDomain(base, activeFilter)),
    [base, activeFilter],
  );
  const byId = useMemo(
    () => new Map((base ?? []).map((item): [string, MergedHistoryItem] => [item.id, item])),
    [base],
  );
  const counts = useMemo(
    () =>
      countByDomain(
        base ?? [],
        sources.map((source) => source.key),
      ),
    [base, sources],
  );

  const chooseFilter = (value: string) => {
    filterRef.current = value;
    pickedRef.current = null;
    setFilter(value);
    setPicked(null);
    setButtonPressCount((count) => count + 1);
    onViewChange?.({ filter: value, picked: null });
  };
  const choosePicked = (value: string) => {
    pickedRef.current = value;
    setPicked(value);
    onViewChange?.({ filter: activeFilter, picked: value });
  };

  // ── 분야 딱지 ──
  const itemBadges = (c: UnifiedComment): ReactNode => {
    const item = byId.get(c.id);
    if (!item || item.domains.length === 0) return null;
    const badges = sources.flatMap((source, index) =>
      item.domains.includes(source.key)
        ? [
            <span
              key={source.key}
              className="inline-flex items-center gap-[5px] rounded-full border border-wedly-bd bg-white px-[7px] py-px text-[10.5px] font-medium text-wedly-t1"
              data-history-domain={source.key}
            >
              <Dot colorClass={dotClassOf(sources, index)} />
              {source.label}
            </span>,
          ]
        : [],
    );
    return badges.length > 0 ? badges : null;
  };

  // ── 본문 아래 앱 줄 — 합친 항목(원래 기록 id·분야 포함)을 넘긴다. 아직 모르는 기록이면 그리지 않는다 ──
  const panelItemFooter = itemFooter
    ? (c: UnifiedComment): ReactNode => {
        const item = byId.get(c.id) ?? adapter.findItem(c.id);
        return item ? itemFooter(item) : null;
      }
    : undefined;

  // ── 고치기·지우기 — 그 기록이 든 분야 하나로만 보낸다 ──
  const ownerOf = (c: UnifiedComment) => {
    const item = byId.get(c.id);
    return item ? { item, owner: resolveOwnerDomain(item, { filter: activeFilter, writable }) } : null;
  };
  // 첫 읽기 전에는 묶음 연결부가 그 기록을 아직 몰라서 고치거나 지울 수 없다.
  // 이 앱에서 내가 쓴 기록이 아니면 관리자 권한으로만 고치는데, 그 기록을 가진 분야가 허락할 때만이다.
  // 두 분야로 정해지지 않은 기록은 허락한 분야가 하나라도 있으면 단추를 두고, 누르면 분야를 먼저 고르게 한다.
  const canModifyItem = (c: UnifiedComment) => {
    if (uState === null) return false;
    const found = ownerOf(c);
    if (found === null || found.owner.kind === "none") return false;
    const foreign = !!(c.source && ownSource && c.source !== ownSource);
    if (!foreign && !!currentUserName && c.name === currentUserName) return true;
    const domains = found.owner.kind === "domain" ? [found.owner.domain] : found.owner.domains;
    return domains.some((key) => sources.find((source) => source.key === key)?.adminCanModify === true);
  };
  const beforeModify = (c: UnifiedComment) => {
    const found = ownerOf(c);
    if (found === null) return false;
    if (found.owner.kind === "domain") return true;
    if (found.owner.kind === "ambiguous") {
      shownAlertDialog(ambiguousModifyMessage(found.owner.domains, labelOf), { title: AMBIGUOUS_MODIFY_TITLE });
    }
    return false;
  };
  const deleteConfirm = (c: UnifiedComment) => {
    const found = ownerOf(c);
    if (found !== null && found.owner.kind === "domain") {
      return {
        title: DOMAIN_DELETE_TITLE,
        message: domainDeleteMessage(found.item, found.owner.domain, labelOf),
        confirmLabel: "지우기",
      };
    }
    // 오지 않는 길 — 그래도 지우기 전에는 묻는다.
    return { title: DOMAIN_DELETE_TITLE, message: DELETE_FALLBACK_MESSAGE, confirmLabel: "지우기" };
  };

  // ── 기록할 곳 ──
  // 연결부와 같은 creating 을 넘긴다 — 보이는 기록할 곳과 실제로 저장되는 곳이 늘 같아야 한다.
  const compose = defaultComposeDomain({ picked, filter: activeFilter, contextDomain, writable, creating });
  const composeCreates = compose !== null && creating.includes(compose);
  let hint: ReactNode = null;
  if (compose !== null && activeFilter !== ALL_DOMAIN_FILTER && !writable.includes(activeFilter)) {
    hint = foreignWriteHint
      ? foreignWriteHint(activeFilter, compose)
      : `${labelOf(activeFilter)} 히스토리는 여기서 쓸 수 없어 ${labelOf(compose)}${roSuffix(labelOf(compose))} 남깁니다.`;
  }
  const composerTop =
    compose === null ? undefined : (
      <div className="flex flex-wrap items-center gap-2" data-history-compose="">
        <span className="text-[11.5px] font-semibold text-wedly-t2">기록할 곳</span>
        <span className="relative inline-flex items-center">
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-[11px] h-1.5 w-1.5 rounded-full ${dotClassOf(
              sources,
              sources.findIndex((source) => source.key === compose),
            )}`}
          />
          <select
            aria-label="기록할 곳"
            value={compose}
            onChange={(e) => choosePicked(e.target.value)}
            className="h-[30px] cursor-pointer appearance-none rounded-full border border-wedly-bd-blue bg-white pl-6 pr-7 text-[12px] font-semibold text-wedly-accent-ink"
          >
            {sources
              .filter((source) => source.writable)
              .map((source) => (
                <option key={source.key} value={source.key}>
                  {source.label}
                </option>
              ))}
          </select>
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            className="pointer-events-none absolute right-2.5 text-wedly-accent-ink"
          >
            <path
              d="M3 4.5 6 7.5 9 4.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        {hint !== null && hint !== undefined && (
          <span className="break-keep text-[11px] text-wedly-muted" data-history-compose-hint="">
            {hint}
          </span>
        )}
        {/* 직접 고른 곳이 첫 글로 새 항목을 만드는 분야면 미리 알린다. */}
        {composeCreates && (
          <span className="break-keep text-[11px] text-wedly-muted" data-history-compose-create="">
            {`첫 메모를 남기면 ${labelOf(compose)} 항목이 자동으로 만들어집니다.`}
          </span>
        )}
      </div>
    );
  const composerPlaceholder =
    compose === null
      ? undefined
      : `${labelOf(compose)} 히스토리를 입력하세요... (Enter로 등록)${enableImagePaste ? " · 이미지 Ctrl+V로 붙여넣기" : ""}`;
  // 기본으로 고를 곳이 없어도 만드는 분야가 있으면, 그 단추로 직접 고르면 쓸 수 있다고 알린다.
  const readOnlyNotice =
    compose !== null
      ? undefined
      : creating.length > 0
        ? `${creating.map((key) => labelOf(key)).join("·")} 단추를 누르면 히스토리를 남길 수 있습니다. 첫 메모를 남기면 그 항목이 자동으로 만들어집니다.`
        : UNIFIED_NO_WRITABLE_MESSAGE;
  // 못 읽은 분야(마지막 읽기가 실패했고 읽어 둔 목록도 없는 분야). 이 분야는 비어 있는 것이 아니라 모르는 것이다.
  // 모든 분야가 못 읽혔으면 공용 패널이 스스로 불러오기 실패를 띄우므로 여기서는 읽은 분야가 있을 때만 알린다.
  const failedKeys = uState !== null && uState.loaded.length > 0 ? uState.failed : [];
  const unreadKeys = failedKeys.filter((key) => uState !== null && !uState.loaded.includes(key));
  const failedLabels = sources.filter((source) => failedKeys.includes(source.key)).map((source) => source.label);
  const emptyText =
    activeFilter === ALL_DOMAIN_FILTER
      ? "히스토리가 아직 없습니다."
      : unreadKeys.includes(activeFilter)
        ? domainLoadFailedEmptyText(labelOf(activeFilter))
        : `${labelOf(activeFilter)} 히스토리가 아직 없습니다.`;
  const sendOnLeave =
    compose === null ? undefined : sources.find((source) => source.key === compose)?.sendDraftOnLeave;
  // 치던 글을 담아 두는 열쇠는 부모가 준 번호에 기록할 곳 분야(칸)를 묶는다. 업체 번호만 쓰면 정부지원금용으로 치던 글이
  // 다음에 경정청구가 기록할 곳으로 열렸을 때 되살아나, 떠날 때 엉뚱한 분야로 보내진다. 쓸 곳이 없으면(읽기 전용) 담아 둘 글도 없다.
  // 기록할 곳을 바꿀 때 치던 글을 옮길지·새 분야 글을 되살릴지는 공용 패널이 칸 바뀜으로 판단한다.
  const panelDraftId = compose === null ? undefined : draftId;
  const panelDraftScope = compose ?? undefined;
  // 입력칸 아래 조각 — 기록할 곳 분야 것이 있으면 그것, 없으면 앱 전체 것. 그래야 분야 고유 조각이 다른 분야에 안 붙는다.
  const shownComposerExtra =
    (compose === null ? undefined : sources.find((source) => source.key === compose)?.composerExtra) ?? composerExtra;
  // 「등록」 왼쪽 앱 단추도 같은 규칙 — 분야 고유 단추가 다른 분야에 안 붙는다.
  const shownComposerActions =
    (compose === null ? undefined : sources.find((source) => source.key === compose)?.composerActions) ?? composerActions;

  const handleSent = async (text: string) => {
    const domain = adapter.lastWriteDomain();
    // 저장이 성공한 뒤에는 늘 있다. 타입을 좁히려고 둔다.
    if (domain === null) return;
    const source = sources.find((item) => item.key === domain);
    const sentToast = source?.sentToast?.(text);
    if (sentToast !== null) showToast(sentToast ?? `${labelOf(domain)} 히스토리에 등록했습니다.`);
    // 그 분야의 뒤처리가 실패해도 앱 전체 뒤처리는 부르고, 첫 실패를 던진다 — HistoryPanel 이 「저장은 됐고 뒤따르는 일만 실패」로 기록한다.
    let failure: { error: unknown } | null = null;
    const sourceOnSent = source?.onSent;
    if (sourceOnSent) {
      try {
        await sourceOnSent(text);
      } catch (error) {
        failure = { error };
      }
    }
    try {
      await onSent?.(text, domain);
    } catch (error) {
      if (failure === null) failure = { error };
    }
    if (failure !== null) throw failure.error;
  };

  // ── 카톡 보고 — 분야 정보가 든 합친 항목으로 만든다 ──
  // 기록의 분야 중 앞에서부터 처음으로 보고문 함수가 있는 분야 것을 쓰고, 없으면 앱 전체 함수를 쓴다.
  const kakao = useMemo(() => {
    const report = buildKakaoReport;
    if (!report && !sources.some((source) => source.buildKakaoReport !== undefined)) return undefined;
    // 이 기록에서 부를 함수. 항목을 못 찾았거나 부를 함수가 없으면 null.
    const routeOf = (c: UnifiedComment): (() => Promise<string>) | null => {
      const item = byId.get(c.id) ?? adapter.findItem(c.id);
      if (!item) return null;
      for (const domain of item.domains) {
        const build = sources.find((source) => source.key === domain)?.buildKakaoReport;
        if (build) return () => build(item.originalId).then((t) => t ?? "");
      }
      return report ? () => report(item) : null;
    };
    return {
      // 못 만들면 거절 — HistoryPanel 이 기계로 다듬은 글로 떨어진다.
      build: (c: UnifiedComment): Promise<string> => {
        const run = routeOf(c);
        return run ? run() : Promise.reject(new Error(KAKAO_UNAVAILABLE_MESSAGE));
      },
      // 서버 보고문 통로가 있는 기록인지 — 없으면 창이 「AI 가 다시 쓰지 못해」 없이 기계 글만 바로 보여 준다.
      can: (c: UnifiedComment): boolean => routeOf(c) !== null,
    };
  }, [buildKakaoReport, sources, byId, adapter]);

  const total = base === null ? 0 : base.length;
  // 씨앗도 읽은 결과도 아직 없으면(base 가 null) 건수를 모르는 것이다 — 「0」 으로 보이거나 0건처럼 흐려지지 않게 한다.
  const countsKnown = base !== null;

  return (
    <div className="relative flex h-full min-h-0 flex-col" data-unified-history-tab="">
      <div
        role="group"
        aria-label="분야 골라 보기"
        className="shrink-0 flex flex-wrap gap-1.5 border-b border-wedly-bd/60 px-4 py-2.5"
        data-history-filters=""
      >
        <button
          type="button"
          aria-pressed={activeFilter === ALL_DOMAIN_FILTER}
          data-history-filter={ALL_DOMAIN_FILTER}
          onClick={() => chooseFilter(ALL_DOMAIN_FILTER)}
          className={FILTER_BUTTON_BASE + (activeFilter === ALL_DOMAIN_FILTER ? FILTER_BUTTON_PRESSED : FILTER_BUTTON_IDLE)}
        >
          전체
          {/* 모를 때는 자리만 두고 가린다(invisible) — 단추 폭이 흔들리지 않게 */}
          <span
            className={
              (activeFilter === ALL_DOMAIN_FILTER ? "tabular-nums text-wedly-accent-ink" : "tabular-nums text-wedly-muted") +
              (countsKnown ? "" : " invisible")
            }
            data-count-pending={countsKnown ? undefined : ""}
          >
            {total}
          </span>
        </button>
        {sources.map((source, index) => {
          const pressed = activeFilter === source.key;
          const count = counts[source.key];
          return (
            <button
              key={source.key}
              type="button"
              aria-pressed={pressed}
              data-history-filter={source.key}
              onClick={() => chooseFilter(source.key)}
              className={
                FILTER_BUTTON_BASE +
                (pressed ? FILTER_BUTTON_PRESSED : FILTER_BUTTON_IDLE) +
                (countsKnown && count === 0 ? " opacity-60" : "")
              }
            >
              <Dot colorClass={dotClassOf(sources, index)} />
              {source.label}
              <span
                className={
                  (pressed ? "tabular-nums text-wedly-accent-ink" : "tabular-nums text-wedly-muted") +
                  (countsKnown ? "" : " invisible")
                }
                data-count-pending={countsKnown ? undefined : ""}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {failedLabels.length > 0 && (
        <p
          role="status"
          data-history-load-failed={failedKeys.join(" ")}
          className="mx-3 mt-2 shrink-0 break-keep rounded-lg border border-wedly-bd-red bg-wedly-bg-red px-3 py-2 text-[12px] leading-relaxed text-wedly-red-ink"
        >
          {partialLoadFailedMessage(failedLabels)}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        <HistoryPanel
          adapter={adapter}
          currentUserName={currentUserName}
          isAdmin={isAdmin}
          ownSource={ownSource}
          timeFormatter={timeFormatter}
          pollingIntervalMs={pollingIntervalMs}
          enableImagePaste={enableImagePaste}
          sourceBadge={sourceBadge}
          confirmDialog={shownConfirmDialog}
          alertDialog={shownAlertDialog}
          draftId={panelDraftId}
          draftScope={panelDraftScope}
          composerExtra={shownComposerExtra}
          composerActions={shownComposerActions}
          listMinHeight={HISTORY_LIST_MIN_HEIGHT}
          collapsibleComposer={collapsibleComposer}
          hideCategories
          // 단추를 눌러도 패널을 다시 만들지 않는다 — 치던 글·스크롤이 남게 목록만 씨앗으로 바꾼다.
          seedComments={seedComments}
          itemBadges={itemBadges}
          itemFooter={panelItemFooter}
          canModifyItem={canModifyItem}
          beforeModify={beforeModify}
          deleteConfirm={deleteConfirm}
          composerTop={composerTop}
          editResetKey={buttonPressCount}
          composerPlaceholder={composerPlaceholder}
          emptyText={emptyText}
          readOnly={compose === null}
          readOnlyNotice={readOnlyNotice}
          sendOnLeave={sendOnLeave}
          buildKakaoReport={kakao?.build}
          canBuildKakao={kakao?.can}
          onSent={handleSent}
        />
      </div>

      {toast !== null && (
        <div
          role="status"
          data-history-toast=""
          className="pointer-events-none absolute inset-x-3.5 bottom-[150px] z-[5] rounded-[10px] bg-wedly-navy px-3 py-2 text-[12px] text-white shadow-md"
        >
          {toast}
        </div>
      )}

      {/* 탭 안 확인·안내 창 — 알림보다 뒤에 둬서 늘 맨 위에 뜬다. */}
      {tabDialog.element}
    </div>
  );
}
