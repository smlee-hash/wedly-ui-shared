// 공용 히스토리(상담기록) 패널 — 하이브·ERP·일루아 공유.
// 소스 진실: 하이브 HistoryPanel (기능·마크업·CSS 100% 동일) +
//   이미지 붙여넣기(ERP 출처, enableImagePaste prop 으로 게이트).
// 외부 의존 없이 adapter/props 주입 방식.

"use client";

import { useState, useRef, useEffect, useId, useLayoutEffect, useCallback, useMemo, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { useAutoResizeTextarea } from "../hooks/useAutoResizeTextarea";
import { timeAgo as defaultTimeAgo } from "../lib/utils";
import { selfHostedFileUrl } from "../lib/self-hosted-file-url";
import { AlertTriangle, ChevronDown, Plus, RotateCw } from "lucide-react";
import { saveFailureMessage, loadFailureMessage } from "../lib/persist-failure";
import { readDraft, writeDraft, clearDraft, shouldRestoreDraft, isDraftExpired } from "../lib/history-draft";
import {
  parseCommentBody,
  parseCallLinkLine,
  CALL_LINK_LABEL,
  appendImageLines,
  historyThumbnailUrl,
  canEditOrDelete as coreCanEditOrDelete,
  commentAuthorName,
  hasRenderableRecap,
  kakaoReportFor,
  resolveKakaoSource,
  type CallLink,
  type UnifiedComment } from "../unified/history-core";
import { HistoryRecapCard } from "./HistoryRecapCard";
import { KakaoReportDialog } from "./KakaoReportDialog";
import { isNearBottom, shouldScrollToBottom } from "./history-scroll";
import { findScrollContainer, isListNearScrollerBottom, outerScrollDelta } from "./history-scroll-container";

/** 대표님용 글을 기다리는 최대 시간 — 서버 쪽 AI 제한(45초)보다 조금 길게. */
const KAKAO_AI_TIMEOUT_MS = 60_000;

/** 기록 한 줄의 단추 묶음: 평소엔 숨기고 그 기록에 마우스를 올리거나 초점이 오면 보인다(공유 단추·합치지 않은 화면의 수정·삭제·공유). */
const ACTION_REVEAL_GROUP = "inline-flex items-center gap-1 opacity-0 group-hover/comment:opacity-100 focus-within:opacity-100 transition";
/** 합친 히스토리의 수정·삭제 묶음: 시안대로 평소 흐리게(0.35) 늘 보이고, 올리거나 초점이 오면 선명하게 보인다. */
const DIM_ACTION_GROUP = "inline-flex items-center gap-1 opacity-[0.35] group-hover/comment:opacity-100 focus-within:opacity-100 transition";

/** 히스토리에 있던 계정을 ERP 고객 계정 금고로 옮긴 자리에 남긴 글자 — 노란 바탕으로 보인다. */
const VAULT_MOVED_MARK = "(금고로 옮김)";

function renderPlainLine(line: string): ReactNode {
  return line.split(VAULT_MOVED_MARK).flatMap((piece, i) =>
    i === 0 ? [piece] : [<span key={i} data-vault-moved className="rounded bg-wedly-bg-yellow px-1">{VAULT_MOVED_MARK}</span>, piece],
  );
}

/** 녹음·대화 기록 링크 한 개 — 본문 줄과 정리 카드 위쪽 링크 줄이 같은 모양을 쓴다(NO.811). */
function renderCallLink(link: CallLink, key: number) {
  return (
    <a key={key} href={selfHostedFileUrl(link.url)} target="_blank" rel="noopener noreferrer" className="font-medium text-wedly-accent-ink underline-offset-2 hover:underline">
      {CALL_LINK_LABEL[link.kind]}
    </a>
  );
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CommentCategory = string;
export type ActiveTab = "all" | CommentCategory;
export type HistoryCategoryDef = { id: string; label: string; color?: "blue" | "green" | "purple" | "orange" | "red" | "gold" | "gray"; panelId?: string };

// 색상별 활성 탭 스타일 매핑 — 어드민이 색만 고르면 자동 적용
export const CATEGORY_COLOR_CLASS: Record<NonNullable<HistoryCategoryDef["color"]>, string> = {
  gray: "bg-wedly-bg-gray text-wedly-navy border-wedly-bd",
  blue: "bg-wedly-bg-blue text-wedly-accent-ink border-wedly-bd-blue",
  green: "bg-wedly-bg-green text-wedly-green-ink border-wedly-bd-green",
  purple: "bg-wedly-bg-purple text-wedly-purple-ink border-[var(--wedly-purple)]/30",
  orange: "bg-wedly-bg-yellow text-wedly-t1 border-wedly-orange/30",
  red: "bg-wedly-bg-red text-wedly-red-ink border-wedly-bd-red",
  gold: "bg-wedly-bg-yellow text-wedly-t1 border-wedly-gold/30",
};

export const DEFAULT_HISTORY_CATEGORIES: HistoryCategoryDef[] = [
  { id: "policy", label: "정책자금",        color: "blue" },
  { id: "free",   label: "무상지원금",      color: "green" },
  { id: "cert",   label: "인증제도 및 특허", color: "purple" },
];

export const CATEGORY_TABS_FALLBACK: { id: ActiveTab; label: string; activeColor: string }[] = [
  { id: "all", label: "통합", activeColor: CATEGORY_COLOR_CLASS.gray },
  ...DEFAULT_HISTORY_CATEGORIES.map((c) => ({
    id: c.id as ActiveTab,
    label: c.label,
    activeColor: CATEGORY_COLOR_CLASS[c.color || "gray"],
  })),
];

export const CATEGORY_TAB_KEY = "wedly-hive-history-category-last";
/** 접을 수 있는 작성칸(collapsibleComposer)을 마지막에 펼쳐 두었나 — 「1」 펼침, 「0」 접힘, 없으면 접힘. */
export const COMPOSER_OPEN_KEY = "wedly-history-composer-open";
const readComposerOpen = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(COMPOSER_OPEN_KEY) === "1";
  } catch {
    return false; // 브라우저가 저장을 막으면 기억 없이 접힌 채 시작한다
  }
};

// ---------------------------------------------------------------------------
// Adapter types (R2)
// ---------------------------------------------------------------------------

export type HistoryFetchResult = {
  comments: UnifiedComment[];
  latestMemo?: string;
  memoCount?: number;
  /**
   * 담아 둔 글(쓰다 만 글)을 되살릴지 대조할 서버의 글 전부 — 화면이 분야 단추로 거른 `comments` 가 아니다.
   * 없으면 `comments` 로 대조한다. 거른 목록만 보면 다른 분야에 이미 들어간 글을 「서버에 없다」로 보고
   * 작성칸에 되살려 지금 분야로 또 올라간다(2026-12-07 리뷰).
   */
  draftCheckTexts?: string[];
  /**
   * 분야(draftScope)마다 서버에서 실제로 읽어 온 글 목록.
   * 이 값이 있으면 지금 `draftScope` 키가 들어 있을 때만 담아 둔 글을 대조한다 —
   * 통합 히스토리에서 한 분야 읽기만 실패했을 때 못 읽은 분야의 담아 둔 글을 「서버에 없다」로 잘못 판단해
   * 입력칸에 되살려 두 번 올리는 일을 막는다.
   */
  draftCheckTextsByScope?: Record<string, string[]>;
};

export type HistoryAdapter = {
  fetch: () => Promise<HistoryFetchResult>;
  create: (i: { text: string; category?: string }) => Promise<UnifiedComment[]>;
  edit: (i: { commentId: string; text: string }) => Promise<UnifiedComment[]>;
  remove: (i: { commentId: string }) => Promise<UnifiedComment[]>;
  uploadImage?: (file: File) => Promise<string>;
};

/**
 * 작성칸 「등록」 왼쪽 앱 단추 자리(composerActions)가 받는 것(노션 43a7b6a9 — ERP 「☎ 예약」).
 * - draft: 지금 입력칸 글
 * - busy: 보내는 중·쓰다 만 글 확인 중이라 「등록」을 못 하는 때
 * - submit: 「등록」과 같은 길로 보낸다. 저장되고 onSent 까지 끝나면 true, 보낼 글이 없거나 저장이 실패하면 false.
 */
export type HistoryComposerActionsApi = {
  draft: string;
  busy: boolean;
  submit: () => Promise<boolean>;
};

/** clipboard 를 못 쓸 때 — 화면 밖 textarea 로 복사한다. */
/**
 * clipboard 를 못 쓸 때 — 화면 밖 textarea 로 복사한다.
 *
 * ★`execCommand` 의 **돌려주는 값을 반드시 본다.** 실패해도 「복사됨」으로 바꾸면,
 *  사용자는 복사된 줄 알고 카톡에 붙여넣는데 **전에 복사해 둔 엉뚱한 글이 대표님 채팅방에 붙는다**
 *  (2026-08-29 적대적 리뷰). 이 파일의 링크 복사(fallbackShowUrl)는 원래부터 이렇게 하고 있었다.
 * @returns 성공했으면 true
 */
function fallbackCopy(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length); // iOS 사파리는 select() 만으로는 안 잡힌다
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// History Panel
// ---------------------------------------------------------------------------

export function HistoryPanel({
  onCountChange,
  focusCommentId,
  onFocusHandled,
  categories,
  onAddCategory,
  onDeleteCategory,
  hiddenFallbackIds,
  onHideFallback,
  onUnhideFallback,
  onRenameCategory,
  onReorderCategories,
  hideCategories,
  // R3 — new props
  adapter,
  currentUserName,
  isAdmin = false,
  ownSource = "hive",
  timeFormatter,
  pollingIntervalMs = 0,
  enableImagePaste = false,
  shareEnabled = false,
  sourceBadge = { label: "ERP", isForeign: (s) => !!s && s !== "hive" },
  confirmDialog,
  alertDialog,
  seedComments,
  readOnly = false,
  loadError = null,
  onRetryLoad,
  draftId,
  draftScope,
  sendOnLeave,
  buildKakaoReport,
  canBuildKakao,
  // Hive compat — pageId kept for share URL generation
  pageId,
  composerExtra,
  composerActions,
  onSent,
  itemBadges,
  itemFooter,
  canModifyItem,
  beforeModify,
  deleteConfirm,
  composerTop,
  emptyText,
  composerPlaceholder,
  readOnlyNotice,
  editResetKey,
  listMinHeight,
  collapsibleComposer = false,
}: {
  /** 공유 링크 URL 생성에 사용 (선택). shareEnabled=true 일 때만 필요. */
  pageId?: string;
  onCountChange?: (count: number) => void;
  focusCommentId?: string;
  onFocusHandled?: () => void;
  categories?: HistoryCategoryDef[];
  onAddCategory?: () => void;
  onDeleteCategory?: (categoryId: string) => void;
  hiddenFallbackIds?: string[];
  onHideFallback?: (categoryId: string) => void;
  onUnhideFallback?: (categoryId: string) => void;
  onRenameCategory?: (categoryId: string, newLabel: string) => void;
  onReorderCategories?: (nextOrder: string[]) => void;
  hideCategories?: boolean;
  // R3 additions
  adapter: HistoryAdapter;
  currentUserName: string;
  isAdmin?: boolean;
  ownSource?: string;
  timeFormatter?: (iso: string) => string;
  pollingIntervalMs?: number;
  enableImagePaste?: boolean;
  shareEnabled?: boolean;
  sourceBadge?: { label: string; isForeign: (source?: string) => boolean };
  confirmDialog?: (message: string, opts?: { title?: string; danger?: boolean; confirmLabel?: string }) => Promise<boolean>;
  alertDialog?: (message: string, opts?: { title?: string }) => void;
  seedComments?: UnifiedComment[];
  /** 보기전용(하이브 정부지원금 등): 작성칸·수정·삭제 차단. 기본 false. */
  readOnly?: boolean;
  /** 부모가 첫 불러오기에 실패했으면 그 안내 문구. 주면 입력이 잠기고 다시 시도 단추가 뜬다. */
  loadError?: string | null;
  /** 다시 시도 단추를 눌렀을 때 부모가 할 일. 없으면 부품이 스스로 다시 불러온다. */
  onRetryLoad?: () => void;
  /** 치던 글을 브라우저에 담아 둘 때 쓸 이름표. 없으면 담아 두기를 하지 않는다. */
  draftId?: string;
  /**
   * 같은 이름표 안에서 치던 글을 나눠 담는 칸(선택, 예: 기록할 분야). 주면 열쇠가 `이름표:칸` 이 된다.
   * 이름표는 그대로인데 칸만 바뀌면 치던 글을 새 칸으로 옮기고, 새 칸에 따로 담아 둔 글이 있거나 이름표가
   * 바뀌면 치던 글은 옛 열쇠에 남기고 새 열쇠의 글을 대조해 되살린다.
   */
  draftScope?: string;
  /** 화면을 떠날 때 치던 글을 살려 보내는 통로(선택). 성공 여부는 알 수 없다. */
  sendOnLeave?: (text: string) => void;
  /**
   * 카톡 보고문을 **서버에서** 만들어 오는 자리(선택).
   * 꽂아 주면 그 결과를 복사하고, 없거나 실패하면 기계적으로 다듬은 글(kakaoReportFor)로 떨어진다.
   * ★대표자께 보내는 글이라 말투를 다시 써야 한다 — 그 일은 AI 가 한다(ERP 가 꽂는다).
   */
  buildKakaoReport?: (c: UnifiedComment) => Promise<string>;
  /** 이 기록에 서버 보고문 통로가 있는지. 미지정이면 지금처럼 buildKakaoReport 유무만 본다. */
  canBuildKakao?: (c: UnifiedComment) => boolean;
  /**
   * 작성칸(글쓰기 상자) 아래에 앱이 끼워 넣는 칸. 예: ERP 의 「다음 통화 예약」 줄.
   * 안 넘기면 아무것도 그리지 않는다(다른 앱의 화면은 그대로).
   */
  composerExtra?: ReactNode;
  /**
   * 작성칸 「등록」 단추 왼쪽에 앱이 끼우는 단추 자리. 예: ERP 의 「☎ 예약」.
   * 안 넘기면 아무것도 그리지 않는다(다른 앱의 화면은 그대로). 받는 값은 HistoryComposerActionsApi.
   */
  composerActions?: (api: HistoryComposerActionsApi) => ReactNode;
  /**
   * 글이 실제로 저장된 **뒤** 한 번 불린다. 앱이 그 글과 함께 할 일(예: 통화 예약 만들기)을 할 자리.
   * 여기서 오류가 나도 히스토리 저장은 이미 끝난 것이므로 저장을 실패로 되돌리지 않는다.
   */
  onSent?: (text: string) => void | Promise<void>;
  /** 합친 히스토리용: 기록마다 이름 뒤에 다는 딱지(예: 분야). null·undefined 면 아무것도 더하지 않는다. */
  itemBadges?: (c: UnifiedComment) => ReactNode;
  /**
   * 합친 히스토리용: 기록 본문 바로 아래에 앱이 붙이는 줄(예: ERP 의 통화 정보·녹음 재생). 고치는 중에는 안 보인다.
   * 안 넘기거나 null·undefined 를 주면 아무것도 그리지 않는다(다른 앱의 화면은 그대로).
   */
  itemFooter?: (c: UnifiedComment) => ReactNode;
  /** 합친 히스토리용: 수정·삭제 단추를 더 좁힐 때만 쓴다. 지금 권한 판정을 넓히지는 못한다. */
  canModifyItem?: (c: UnifiedComment) => boolean;
  /** 합친 히스토리용: 수정·삭제 전에 앱이 확인할 자리. true 가 아니면(거짓·오류) 하지 않는다. */
  beforeModify?: (c: UnifiedComment, action: "edit" | "delete") => boolean | Promise<boolean>;
  /** 합친 히스토리용: 삭제 확인 창의 제목·글(·단추 글)을 기록마다 바꾼다. 없으면 지금 글 그대로. */
  deleteConfirm?: (c: UnifiedComment) => { title: string; message: string; confirmLabel?: string };
  /** 합친 히스토리용: 작성칸 맨 위에 끼우는 칸(예: 「기록할 곳」 고르기). 보기 전용·불러오기 실패 땐 안 보인다. */
  composerTop?: ReactNode;
  /** 합친 히스토리용: 목록이 비었을 때 보일 글. 없으면 「아직 히스토리가 없습니다」. */
  emptyText?: string;
  /** 합친 히스토리용: 작성칸 입력 안내문. 없으면 지금 안내문 그대로. */
  composerPlaceholder?: string;
  /** 합친 히스토리용: 보기 전용일 때 작성칸 자리에 보일 안내. 불러오기 실패로 잠긴 때는 안 보인다. */
  readOnlyNotice?: ReactNode;
  /** 합친 히스토리용: 이 값이 바뀌면 열린 고치기 칸을 저장하지 않고 닫는다. 없으면 지금 그대로. */
  editResetKey?: string | number;
  /**
   * 높이가 정해진 칸(합친 「히스토리」 탭)용: 목록이 이보다 작아지지 않게 하는 CSS 길이(예: `min(320px, 40vh)`).
   * 그만큼 모자라면 작성칸 아래 앱 칸(composerExtra)이 스스로 스크롤된다. 안 넘기면 지금 그대로.
   */
  listMinHeight?: string;
  /**
   * 작성칸(기록할 곳·입력칸·앱 칸)을 접고 펼 수 있게 한다(노션 42f7b6a9). 접으면 「기록 추가」 한 줄만 남고 목록이 그만큼 커진다.
   * 처음은 접힘이고 마지막에 고른 상태를 이 브라우저가 기억한다. 접어도 화면에서만 숨길 뿐이라 쓰던 글·이미지·앱 칸 상태가 남는다.
   * 안 넘기면 지금처럼 늘 펼쳐져 있다(다른 앱의 화면은 그대로).
   */
  collapsibleComposer?: boolean;
}) {
  // helper — relative time (R6)
  const tf = timeFormatter ?? defaultTimeAgo;

  // 카테고리 탭 줄 끝 "탭 편집" 작은 메뉴
  const [showCategoryEditMenu, setShowCategoryEditMenu] = useState(false);
  // 카테고리 수정 모드
  const [categoryRenameMode, setCategoryRenameMode] = useState(false);
  // 카테고리 숨김 관리 모달
  const [showCategoryHideManager, setShowCategoryHideManager] = useState(false);
  // 라벨 편집 중인 카테고리 id + draft
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [categoryDraft, setCategoryDraft] = useState("");
  // 드래그 상태
  const [draggingCategoryId, setDraggingCategoryId] = useState<string | null>(null);
  const categoryEditRootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showCategoryEditMenu) return;
    const handler = (e: MouseEvent) => {
      if (categoryEditRootRef.current && categoryEditRootRef.current.contains(e.target as Node)) return;
      setShowCategoryEditMenu(false);
    };
    const t = window.setTimeout(() => document.addEventListener("mousedown", handler), 0);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("mousedown", handler);
    };
  }, [showCategoryEditMenu]);

  // 수정 모드 상태
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  // 합친 히스토리용: editResetKey 가 바뀌면 열린 고치기 칸을 저장하지 않고 닫는다. 렌더 중에 맞춘다(파생 상태).
  const [seenEditResetKey, setSeenEditResetKey] = useState(editResetKey);
  if (seenEditResetKey !== editResetKey) {
    setSeenEditResetKey(editResetKey);
    setEditingCommentId(null);
    setEditDraft("");
  }
  // 기다리는 일(beforeModify·저장)이 끝났을 때 그사이 단추가 눌렸는지·지금 어느 칸이 열렸는지 보려고 ref 에도 둔다.
  // ref 는 효과 안에서만 맞춘다.
  const editResetKeyRef = useRef(editResetKey);
  const editingCommentIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    editResetKeyRef.current = editResetKey;
  }, [editResetKey]);
  useLayoutEffect(() => {
    editingCommentIdRef.current = editingCommentId;
  }, [editingCommentId]);
  // R4: seed from seedComments when provided (else empty until adapter.fetch)
  const [comments, setComments] = useState<UnifiedComment[]>(seedComments ?? []);
  const [latestMemo, setLatestMemo] = useState<string>("");
  const [memoCount, setMemoCount] = useState<number>(0);
  const [loading, setLoading] = useState(!seedComments);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  // ★불러오기 실패를 성공으로 위장하지 않는다 — 전에는 실패해도 조용히 빈 목록을 그렸다.
  const [selfLoadError, setSelfLoadError] = useState<string | null>(null);
  // 한 번이라도 제대로 불러온 적이 있나 — 자동 새로고침이 한 번 삐끗했다고 입력칸을 없애면
  // 치던 글이 통째로 날아간다(적대적 검토 지적). 첫 불러오기 실패만 잠근다.
  const [everLoaded, setEverLoaded] = useState(false);
  // 서버 읽기가 성공할 때마다 1씩 늘어난다(0 이면 아직 읽기 전) — 담아 둔 글 되살리기는 실제 서버 읽기를 기다리고,
  // 일부 분야 읽기 실패 뒤 다음 읽기에서 그 분야가 마침내 읽혔을 때도 다시 대조한다. 저장 응답(applySavedList)은 올리지 않는다.
  const [readVersion, setReadVersion] = useState(0);
  // ★담아 둔 글이 있으면 ① 의 대조가 끝날 때까지 작성칸을 잠근다(2026-12-07 리뷰). 씨앗 패널은 목록이 다 보여
  //  작성칸이 빈 채 열린 것처럼 보이는데, 그 사이 치면 ② 가 담아 둔 글을 덮어 쓰다 만 글을 잃는다.
  //  서버 그리기와 첫 그림을 맞추려고 처음엔 false 로 두고 그리기 직전(layout effect)에 잠근다.
  const [draftChecking, setDraftChecking] = useState(false);
  // 일부 분야 읽기 실패로 지금 기록할 분야의 담아 둔 글 대조가 보류됐나 —
  // 주기 읽기가 없는 소비자도 왜 잠겼는지 보고 다시 불러올 수 있게 한다.
  const [draftCheckDeferred, setDraftCheckDeferred] = useState(false);
  // 창을 닫지 않고 업체(draftId·pageId, 또는 새 adapter 와 함께 draftId 첫 배정/비움)가 바뀔 때
  // 옛 업체의 목록·메모·로딩·오류·읽기 완료 표시를 렌더 중에 바로 비운다(파생 상태).
  const [seenDraftId, setSeenDraftId] = useState<string | undefined>(draftId);
  const [seenPageId, setSeenPageId] = useState<string | undefined>(pageId);
  const [seenAdapter, setSeenAdapter] = useState<HistoryAdapter>(adapter);
  const [companySwitchSeq, setCompanySwitchSeq] = useState(0);
  const draftIdSwitched = Boolean(draftId && seenDraftId && draftId !== seenDraftId);
  const pageIdSwitched = Boolean(pageId && seenPageId && pageId !== seenPageId);
  const draftAssignedWithNewAdapter = Boolean(draftId && !seenDraftId && adapter !== seenAdapter);
  const draftClearedWithNewAdapter = Boolean(!draftId && seenDraftId && adapter !== seenAdapter);
  if (draftIdSwitched || pageIdSwitched || draftAssignedWithNewAdapter || draftClearedWithNewAdapter) {
    setSeenDraftId(draftId);
    setSeenPageId(pageId);
    setSeenAdapter(adapter);
    setComments(seedComments ?? []);
    setLatestMemo("");
    setMemoCount(0);
    setLoading(!seedComments);
    setSelfLoadError(null);
    setEverLoaded(false);
    setReadVersion(0);
    setDraftCheckDeferred(false);
    setEditingCommentId(null);
    setEditDraft("");
    setCompanySwitchSeq((n) => n + 1);
  } else {
    if (draftId && !seenDraftId) setSeenDraftId(draftId);
    if (pageId && !seenPageId) setSeenPageId(pageId);
    if (adapter !== seenAdapter) setSeenAdapter(adapter);
  }
  // 업체(draftId)가 바뀔 때마다 올리는 번호 — 이전 업체에서 출발한 늦은 저장 응답을 버리는 데 쓴다.
  const readEpochRef = useRef(0);
  // 등록 요청이 진행 중인 열쇠 — 전송 도중 기록할 곳을 바꿔도 전송 중인 글이 새 분야로 옮겨지거나 새 분야 글을 지우지 않게 한다.
  const sendingKeyRef = useRef<string | undefined>(undefined);
  /** 등록이 진행 중인가 — 같은 순간 두 번째 등록을 막는다. */
  const sendLockRef = useRef(false);
  // 등록·수정·삭제가 서버에 성공한 횟수 — 그보다 먼저 출발한 읽기 결과를 버리는 데 쓴다(fetchComments).
  const writeSeqRef = useRef(0);
  // 현재 살아 있는 최신 읽기 번호 — 더 새 읽기가 출발하거나 언마운트·어댑터 교체가 일어나면 옛 읽기는 상태와 재읽기를 건드리지 않는다.
  const fetchSeqRef = useRef(0);
  // 지금 진행 중인 읽기의 번호(없으면 0) — 자동 새로고침 주기보다 응답이 오래 걸려도 진행 중 읽기를 겹쳐 버리지 않는다.
  const inFlightFetchSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      fetchSeqRef.current += 1;
    };
  }, []);
  // 저장 응답은 서버가 돌려준 최신 목록 전체다. 첫 읽기가 끝나기 전에 쓴 글도 「불러오는 중」 뒤에 가리지 않고 바로 보인다.
  const applySavedList = useCallback((updated: UnifiedComment[]) => {
    writeSeqRef.current += 1;
    setComments(updated);
    setLoading(false);
    setEverLoaded(true);
    setSelfLoadError(null);
  }, []);
  /** 마지막으로 성공한 서버 읽기의 글 전부와 분야별 글 — 담아 둔 글 되살리기는 씨앗이 아니라 이것과 대조한다. */
  const lastReadTextsRef = useRef<string[]>([]);
  const lastReadTextsByScopeRef = useRef<Record<string, string[]> | null>(null);
  const lastReadAdapterRef = useRef<HistoryAdapter | null>(null);
  // ★부모가 준 목록이 실제로 바뀌면 따라간다(2026-08-26). 내용이 같으면 흔들지 않는다.
  //  전에는 첫 그림 때 한 번만 쓰여서, 저장 실패로 부모가 목록을 되돌려도 화면엔 글이 남았다.
  const seedSig = useMemo(
    () => (seedComments ? seedComments.map((c) => `${c.id} ${c.text}`).join("") : ""),
    [seedComments],
  );
  const seedSigRef = useRef(seedSig);
  useLayoutEffect(() => {
    seedSigRef.current = seedSig;
  }, [seedSig]);
  const lastSeedSigRef = useRef(seedSig);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  // 작성칸 접기 — 켜지 않은 앱은 composerCollapsed 가 늘 거짓이라 지금 화면 그대로다.
  const composerId = useId();
  const [composerOpen, setComposerOpen] = useState(readComposerOpen);
  const composerCollapsed = collapsibleComposer && !composerOpen;
  const composerOpenButtonRef = useRef<HTMLButtonElement>(null);
  /** 사람이 방금 접거나 폈나 — 기억해서 펼쳐진 채 열릴 때는 초점을 옮기지 않는다. */
  const composerToggledRef = useRef(false);
  // 접힌 동안은 입력칸을 잴 수 없어, 펼칠 때 높이를 다시 잰다.
  useAutoResizeTextarea(textareaRef, draft, undefined, composerCollapsed);
  useAutoResizeTextarea(editTextareaRef, editDraft);
  // 입력칸은 평소 2줄, 누르면 96px(노션 43a7b6a9). 초점이 빠지는 순간 바로 줄이면 누르던 단추(「등록」·통화 예약 칸·작성칸 아래 칸)가
  // mousedown 과 mouseup 사이에 위로 밀려 mouseup 이 단추 밖에 떨어지고 클릭이 사라진다(글이 저장되지 않는다).
  // 그래서 초점이 작성칸 안에서 옮겨 가면 그대로 두고, 누르는 중이면 그 클릭이 끝난 다음 차례에 초점 자리를 보고 줄인다.
  // 초점 받은 단추가 사라지는 것처럼 blur 없이 초점이 빠지는 경우도 있어, 커져 있는 동안은 클릭·고르기·키 입력이 끝날 때마다 다시 본다.
  const composerRef = useRef<HTMLDivElement>(null);
  const [inputTall, setInputTall] = useState(false);
  const pressingRef = useRef(false);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleInputHeight = useCallback(() => {
    settleTimerRef.current = null;
    pressingRef.current = false;
    const composer = composerRef.current;
    if (composer && composer.contains(document.activeElement)) return;
    setInputTall(false);
  }, []);
  const settleInputHeightLater = useCallback(
    (ms: number) => {
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      settleTimerRef.current = setTimeout(settleInputHeight, ms);
    },
    [settleInputHeight],
  );
  useEffect(() => {
    if (!inputTall) return;
    const onPointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
      pressingRef.current = true;
    };
    // click 은 pointerup 과 같은 차례에 뒤따른다 — 다음 차례에 봐야 클릭이 제자리에서 끝난다. click 이 안 오면(끌기) 조금 뒤에 본다.
    const onPointerUp = () => {
      if (pressingRef.current) settleInputHeightLater(400);
    };
    const onDone = () => settleInputHeightLater(0);
    const onKeyDown = () => {
      pressingRef.current = false;
    };
    // 고르기 칸 메뉴·우클릭 메뉴는 pointerup 을 삼킨다 — 고른 뒤(change)·메뉴(contextmenu)·키 입력 뒤(keyup)에도 본다.
    const listeners: [string, EventListener][] = [
      ["pointerdown", onPointerDown as EventListener],
      ["pointerup", onPointerUp],
      ["pointercancel", onPointerUp],
      ["click", onDone],
      ["change", onDone],
      ["contextmenu", onDone],
      ["keydown", onKeyDown],
      ["keyup", onDone],
    ];
    for (const [type, fn] of listeners) window.addEventListener(type, fn, true);
    return () => {
      for (const [type, fn] of listeners) window.removeEventListener(type, fn, true);
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
      pressingRef.current = false;
    };
  }, [inputTall, settleInputHeightLater]);
  const handleComposerBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const next = e.relatedTarget;
      if (next instanceof Node && e.currentTarget.contains(next)) return;
      // 누르는 중이면 클릭이 끝난 뒤 본다 — 끝 신호가 안 와도(OS 메뉴가 삼킴) 1초 뒤에는 본다.
      if (pressingRef.current) {
        settleInputHeightLater(1000);
        return;
      }
      setInputTall(false);
    },
    [settleInputHeightLater],
  );
  // 누른 단추가 화면에서 사라지므로 초점을 이어 준다 — 펼치면 입력칸, 접으면 「기록 추가」.
  useLayoutEffect(() => {
    if (!composerToggledRef.current) return;
    composerToggledRef.current = false;
    if (composerCollapsed) composerOpenButtonRef.current?.focus();
    else textareaRef.current?.focus();
  }, [composerCollapsed]);
  const bottomRef = useRef<HTMLDivElement>(null);

  // R9 — image paste state
  const [pastedImages, setPastedImages] = useState<{ file: File; preview: string }[]>([]);
  const [uploading, setUploading] = useState(false);

  const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  const MAX_IMAGE_SIZE = 10 * 1024 * 1024;

  const [activeCategory, setActiveCategory] = useState<ActiveTab>(() => {
    if (typeof window === "undefined") return "all";
    const saved = localStorage.getItem(CATEGORY_TAB_KEY);
    if (typeof saved === "string" && saved.length > 0 && saved.length <= 64) return saved;
    return "all";
  });
  useEffect(() => {
    try { localStorage.setItem(CATEGORY_TAB_KEY, activeCategory); } catch { /* ignore */ }
  }, [activeCategory]);

  // ─── dialog helpers (R10) ───
  const doConfirm = useCallback(async (msg: string, opts?: { title?: string; danger?: boolean; confirmLabel?: string }) => {
    if (confirmDialog) return confirmDialog(msg, opts);
    // 브라우저 기본 확인 창은 단추 글을 못 바꾼다 — confirmLabel 은 무시된다.
    return window.confirm(msg);
  }, [confirmDialog]);

  const doAlert = useCallback((msg: string, opts?: { title?: string }) => {
    if (alertDialog) alertDialog(msg, opts);
    else window.alert(msg);
  }, [alertDialog]);

  // 부모가 알려 준 실패가 우선(부모가 첫 불러오기를 맡은 구조), 없으면 부품이 스스로 겪은 실패.
  const shownLoadError = loadError ?? selfLoadError;
  // 못 불러온 상태에서 쓰면 "화면엔 있는데 서버엔 없는" 글이 생기고, 통째로 저장하는 구조라
  // 서버의 기존 기록을 덮을 위험이 있다. 그래서 못 불러오면 입력·수정·삭제를 모두 잠근다.
  //  ★단, 이미 제대로 불러온 적이 있으면(자동 새로고침이 잠깐 실패한 것) 잠그지 않는다.
  const lockedByLoadError = loadError !== null || (selfLoadError !== null && !everLoaded);
  const locked = readOnly || lockedByLoadError;
  // 작성칸이 잠겨 사라지면 입력칸도 blur 없이 사라진다 — 다시 열릴 때 초점 없이 96px 로 남지 않게 비운다.
  useEffect(() => {
    if (locked) setInputTall(false);
  }, [locked]);

  // ─── 히스토리 수정·삭제 동작 ───
  // R7: use canEditOrDelete from core
  const canEditOrDelete = useCallback((c: UnifiedComment) => {
    return coreCanEditOrDelete(c, { currentUserName, isAdmin, ownSource });
  }, [currentUserName, isAdmin, ownSource]);

  // 앱이 정한 사전 확인. true 가 아니면(거짓·오류) 막는다 — 오류 안내는 부르는 쪽이 이미 했다고 보고 여기선 알리지 않는다.
  const passBeforeModify = async (c: UnifiedComment, action: "edit" | "delete") => {
    if (!beforeModify) return true;
    try {
      return (await beforeModify(c, action)) === true;
    } catch {
      return false;
    }
  };
  const startEdit = async (c: UnifiedComment) => {
    const resetKeyAtStart = editResetKeyRef.current;
    // beforeModify 가 없으면 기다리지 않는다 — 지금처럼 클릭 즉시 수정 칸이 열리게.
    if (beforeModify && !(await passBeforeModify(c, "edit"))) return;
    // 기다리는 사이 단추가 눌렸으면(editResetKey 가 바뀌었으면) 칸을 열지 않는다.
    if (editResetKeyRef.current !== resetKeyAtStart) return;
    setEditingCommentId(c.id);
    setEditDraft(c.text);
  };
  const cancelEdit = () => {
    setEditingCommentId(null);
    setEditDraft("");
  };
  const saveEdit = async () => {
    if (!editingCommentId) return;
    const savedId = editingCommentId;
    const resetKeyAtStart = editResetKeyRef.current;
    const text = editDraft.trim();
    if (!text) { doAlert("내용을 입력해주세요"); return; }
    setEditSaving(true);
    try {
      // R4: use adapter.edit
      const updated = await adapter.edit({ commentId: savedId, text });
      applySavedList(updated);
      // 저장하는 사이 단추가 눌려 이 칸이 닫히고 다른 칸이 열렸으면 그 칸은 닫지 않는다.
      if (editingCommentIdRef.current === savedId && editResetKeyRef.current === resetKeyAtStart) cancelEdit();
    } catch (err) {
      // 수정 모드를 닫지 않는다 — 고치던 글이 사라지지 않게.
      doAlert(saveFailureMessage(err, "히스토리 수정"), { title: "저장 실패" });
    } finally {
      setEditSaving(false);
    }
  };
  const handleDeleteComment = async (c: UnifiedComment) => {
    // 사전 확인이 막으면 확인 창도 띄우지 않고 지우지도 않는다. 없으면 기다리지 않고 지금처럼 바로 확인 창.
    if (beforeModify && !(await passBeforeModify(c, "delete"))) return;
    const custom = deleteConfirm?.(c);
    const ok = custom
      ? await doConfirm(custom.message, {
          title: custom.title,
          danger: true,
          // 단추 글은 준 때만 넘긴다 — 안 주면 지금 쓰는 쪽이 받는 값과 똑같게.
          ...(custom.confirmLabel ? { confirmLabel: custom.confirmLabel } : {}),
        })
      : await doConfirm("이 히스토리를 삭제하시겠습니까? 되돌릴 수 없습니다.", { title: "히스토리 삭제", danger: true });
    if (!ok) return;
    try {
      // R4: use adapter.remove
      const updated = await adapter.remove({ commentId: c.id });
      applySavedList(updated);
      onCountChange?.(updated.length);
    } catch (err) {
      doAlert(saveFailureMessage(err, "히스토리 삭제"), { title: "삭제 실패" });
    }
  };

  // ─── 히스토리 공유 — 링크 복사 + 포커스 처리 ───
  const itemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const focusedRef = useRef(false);
  const [kakaoDialog, setKakaoDialog] = useState<{
    comment: UnifiedComment;
    loading: boolean;
    text: string;
    source: "ai" | "fallback" | "none";
  } | null>(null);

  // ★열 때마다 번호를 올린다 — 같은 기록을 닫았다 다시 열어도 지난 요청의 늦은 응답이 새 창을 덮지 못하게(적대적 리뷰).
  const kakaoSeqRef = useRef(0);
  const openKakao = useCallback(async (c: UnifiedComment) => {
    const 기계글 = kakaoReportFor(c);
    const hasBuilder = !!buildKakaoReport && (canBuildKakao ? canBuildKakao(c) : true);
    const seq = ++kakaoSeqRef.current;
    setKakaoDialog({
      comment: c,
      loading: hasBuilder,
      text: 기계글,
      source: resolveKakaoSource(hasBuilder, null),
    });
    if (!hasBuilder || !buildKakaoReport) return;
    // ★서버가 답을 안 주고 연결만 붙들면 창이 영원히 「다시 쓰는 중」이 된다 — 제한시간을 두고 기계글로 떨어진다.
    //  서버가 안 되면 기계글로 간다(창이 「AI 가 다시 쓰지 못했어요」로 밝힌다) — 단추가 아무 일도 안 하는 것보다 낫다.
    //  ★미리 만들기(마우스 올리면 호출)는 뺐다 — 원문을 고친 뒤에도 옛 글이 남는 구멍(리뷰 지적)이 있었고,
    //   지금은 서버가 기록 저장 시점에 미리 만들어 두므로 누르면 대개 캐시가 바로 온다(2026-09-02 사장님 지시).
    const aiText = await Promise.race([
      Promise.resolve()
        .then(() => buildKakaoReport(c))
        .then((t) => (typeof t === "string" && t.trim() ? t.trim() : null))
        .catch(() => null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), KAKAO_AI_TIMEOUT_MS)),
    ]);
    if (kakaoSeqRef.current !== seq) return; // 그 사이 닫혔거나 다른 창이 열렸다 — 버린다
    setKakaoDialog((cur) =>
      cur && cur.comment.id === c.id
        ? { comment: c, loading: false, text: aiText ?? 기계글, source: resolveKakaoSource(true, aiText) }
        : cur,
    );
  }, [buildKakaoReport, canBuildKakao]);
  const closeKakao = useCallback(() => {
    kakaoSeqRef.current += 1; // 닫은 뒤 도착하는 응답을 무효로
    setKakaoDialog(null);
  }, []);

  const copyText = useCallback(async (text: string): Promise<boolean> => {
    // ★복사가 **정말 됐을 때만** 성공으로 친다. 실패했는데 성공으로 보이면
    //  사용자가 카톡에 붙여넣을 때 전에 복사해 둔 엉뚱한 글이 대표님께 간다(적대적 리뷰).
    const 실패안내 = () =>
      doAlert("복사가 되지 않았습니다. 아래 글을 직접 복사해 주세요.\n\n" + text, { title: "복사 실패" });
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        if (fallbackCopy(text)) return true;
        실패안내();
        return false;
      }
    }
    if (fallbackCopy(text)) return true;
    실패안내();
    return false;
  }, [doAlert]);

  const handleShare = useCallback((commentId: string) => {
    if (typeof window === "undefined") return;
    if (!pageId) { doAlert("공유 링크를 만들 수 없습니다(식별자 없음)."); return; }
    const url = `${window.location.origin}/share/${encodeURIComponent(pageId)}?commentId=${encodeURIComponent(commentId)}&panel=history`;
    const onSuccess = () => {
      setCopiedId(commentId);
      setTimeout(() => setCopiedId((cur) => (cur === commentId ? null : cur)), 1800);
    };
    const fallbackShowUrl = () => {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const copied = document.execCommand("copy");
        document.body.removeChild(ta);
        if (copied) { onSuccess(); return; }
      } catch { /* 폴백 실패 → 알림창으로 안내 */ }
      doAlert(`자동 복사에 실패했습니다. 아래 주소를 길게 눌러 직접 복사하세요:\n\n${url}`, { title: "히스토리 링크" });
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).then(onSuccess).catch(fallbackShowUrl);
    } else {
      fallbackShowUrl();
    }
  }, [pageId, doAlert]);

  // R4: adapter.fetch instead of raw fetch
  const fetchComments = useCallback(async (opts?: { fromPoll?: boolean }) => {
    if (
      opts?.fromPoll &&
      inFlightFetchSeqRef.current !== 0 &&
      inFlightFetchSeqRef.current === fetchSeqRef.current
    ) {
      return;
    }
    const seq = ++fetchSeqRef.current;
    inFlightFetchSeqRef.current = seq;
    try {
      while (true) {
        // 읽기가 출발한 뒤 등록·수정·삭제가 끝났으면 이 읽기 결과는 그보다 옛것이다 — 방금 쓴 글을 지우지 않게 버리고,
        // 자동 새로고침이 없는 패널에서도 메모 칸·건수·오류 상자가 바로 맞도록 새 읽기를 한 번 더 돌린다.
        const writesAtStart = writeSeqRef.current;
        try {
          const r = await adapter.fetch();
          if (fetchSeqRef.current !== seq) return;
          // 담아 둔 글은 패널을 열기 전에 보낸 것이라, 이 패널에서 쓰기 전에 출발한 읽기로 대조해도 맞다 —
          // 그래서 대조 기준은 옛 읽기로도 채우고, 화면 목록만 아래에서 버린다.
          lastReadTextsRef.current = r.draftCheckTexts ?? r.comments.map((c) => c.text);
          lastReadTextsByScopeRef.current = r.draftCheckTextsByScope ?? null;
          lastReadAdapterRef.current = adapter;
          setReadVersion((v) => v + 1);
          if (writeSeqRef.current !== writesAtStart) {
            if (!mountedRef.current) return;
            continue;
          }
          setComments(r.comments);
          if (r.latestMemo !== undefined) setLatestMemo(r.latestMemo);
          if (r.memoCount !== undefined) setMemoCount(r.memoCount);
          onCountChange?.(r.comments.length);
          setSelfLoadError(null);
          setEverLoaded(true);
          return;
        } catch (err) {
          if (fetchSeqRef.current !== seq) return;
          // 실패한 읽기보다 뒤에 끝난 저장이 이미 서버 목록을 받아 왔다 — 옛 실패로 오류 상자를 띄우지 않고 다시 읽어 맞춘다.
          if (writeSeqRef.current !== writesAtStart) {
            if (!mountedRef.current) return;
            continue;
          }
          // ★전에는 여기서 기록만 남기고 빈 목록을 그대로 뒀다 — 사용자는 "기록 0건"으로 읽었다.
          console.error("Failed to fetch comments:", err);
          setSelfLoadError(loadFailureMessage(err));
          return;
        }
      }
    } finally {
      if (inFlightFetchSeqRef.current === seq) inFlightFetchSeqRef.current = 0;
      if (fetchSeqRef.current === seq) setLoading(false);
    }
  }, [adapter, onCountChange]);

  useEffect(() => {
    void companySwitchSeq;
    void fetchComments();
    // R5: gate polling on pollingIntervalMs > 0 and use prop value
    if (pollingIntervalMs > 0) {
      const intervalId = setInterval(() => {
        void fetchComments({ fromPoll: true });
      }, pollingIntervalMs);
      return () => {
        fetchSeqRef.current += 1;
        clearInterval(intervalId);
      };
    }
    return () => {
      fetchSeqRef.current += 1;
    };
  }, [fetchComments, pollingIntervalMs, companySwitchSeq]);

  useEffect(() => {
    if (!seedComments) {
      lastSeedSigRef.current = "";
      return;
    }
    if (lastSeedSigRef.current === seedSig) return;
    lastSeedSigRef.current = seedSig;
    setComments(seedComments);
    onCountChange?.(seedComments.length);
  }, [seedSig, seedComments, onCountChange]);

  // ─── 치던 글 지키기 (2026-08-26) ───────────────────────────────────────────
  // ★"보냈다"를 믿지 않는다 — 떠나는 순간 보낸 요청의 성공 여부는 알 수 없으므로,
  //   다시 열 때 **서버 목록과 대조해** 되살릴지 버릴지 판정한다.
  const draftRef = useRef(draft);
  draftRef.current = draft;
  /** 실제로 담아 두는 열쇠 — 칸(draftScope)을 주면 `이름표:칸`, 아니면 이름표 그대로. */
  const draftKey = !draftId ? undefined : draftScope ? `${draftId}:${draftScope}` : draftId;
  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  /** 담아 둔 글을 이미 대조한 열쇠 — 열쇠가 바뀌면 새 열쇠의 글은 다시 대조한다. */
  const restoredKeyRef = useRef<string | undefined>(undefined);
  /** 마지막으로 열쇠가 있던 때의 이름표·열쇠 — 쓸 곳이 잠깐 없어졌다 돌아와도 무엇에서 바뀌었는지 안다. */
  const lastKeyRef = useRef<{ id: string; key: string } | null>(null);
  /** 떠날 때 보내기를 이미 걸었나 — 브라우저가 떠남 신호를 두 번 줘도 한 번만 보낸다. */
  const sentOnLeaveRef = useRef(false);
  const lastSwitchSeqRef = useRef(0);
  // ★열쇠가 바뀔 때(2026-12-11 리뷰) — 전에는 되살리기가 마운트마다 한 번뿐이라, 칸을 바꾸면 새 열쇠에 담아 둔 글이
  //  되살아나지 않고 400ms 뒤 빈 값으로 지워졌고, 대조 전 옛 열쇠의 글을 부모가 지우기도 했다.
  //  같은 이름표에서 칸만 바뀌고 새 열쇠가 비어 있으면 치던 글을 새 열쇠로 옮긴다(쓰던 글의 기록할 곳을 바꾼 것).
  //  그 밖에는 치던 글을 옛 열쇠에 남기고 작성칸을 비운 뒤 ① 이 새 열쇠의 글을 대조해 되살린다 — 어느 글도 버리지 않는다.
  useLayoutEffect(() => {
    const switched = companySwitchSeq !== lastSwitchSeqRef.current;
    if (switched) {
      lastSwitchSeqRef.current = companySwitchSeq;
      readEpochRef.current += 1;
      fetchSeqRef.current += 1;
      lastReadTextsRef.current = [];
      lastReadTextsByScopeRef.current = null;
      lastReadAdapterRef.current = null;
      lastSeedSigRef.current = seedSigRef.current;
      focusedRef.current = false;
    }
    const last = lastKeyRef.current;
    const text = draftRef.current;
    if (!draftId || draftKey === undefined) {
      // 쓸 곳이 없어졌다(읽기 전용 등) — 치던 글은 마지막 열쇠에 담아 둔다.
      // 단, 보내던 중이던 열쇠거나 업체가 바뀐 경우엔 작성칸과 대조 표시를 비워 다른 업체·다음 열기로 새지 않게 한다.
      if (last && text.trim()) writeDraft(last.key, text);
      if (switched || (last && last.key === sendingKeyRef.current)) {
        if (text) setDraft("");
        restoredKeyRef.current = undefined;
      }
      if (switched) lastKeyRef.current = null;
      setDraftChecking(false);
      setDraftCheckDeferred(false);
      return;
    }
    lastKeyRef.current = { id: draftId, key: draftKey };
    if (!switched && (last === null || last.key === draftKey)) {
      const existing = readDraft(draftKey);
      const existingLive = existing !== null && !isDraftExpired(existing, Date.now());
      if (existing !== null && !existingLive) clearDraft(draftKey);
      if (restoredKeyRef.current !== draftKey && existingLive) {
        setDraftChecking(true);
        setDraftCheckDeferred(false);
      }
      return;
    }
    const incoming = readDraft(draftKey);
    const incomingLive = incoming !== null && !isDraftExpired(incoming, Date.now());
    if (incoming !== null && !incomingLive) clearDraft(draftKey);
    if (!switched && last !== null && last.id === draftId && last.key !== sendingKeyRef.current && text.trim() && !incomingLive) {
      writeDraft(draftKey, text);
      clearDraft(last.key);
      restoredKeyRef.current = draftKey;
      setDraftChecking(false);
      setDraftCheckDeferred(false);
      return;
    }
    if (last && text.trim()) writeDraft(last.key, text);
    if (text) setDraft("");
    restoredKeyRef.current = undefined;
    setDraftChecking(incomingLive);
    setDraftCheckDeferred(false);
  }, [draftId, draftKey, companySwitchSeq]);

  // ① 다시 열었을 때(또는 열쇠가 바뀌었을 때): 담아 둔 글이 서버에 없으면 입력칸에 되살린다.
  useEffect(() => {
    // ★씨앗(seedComments)을 받은 패널은 loading 이 처음부터 false 라서, 첫 서버 읽기 전에 씨앗만 보고 판단하면
    //  떠날 때 이미 보낸 글이 씨앗에 없어 「서버에 없다」로 보고 작성칸에 되살려 두 번 올라간다(2026-12-07 화면 검토 지적).
    //  첫 읽기가 성공할 때까지 기다린다 — 읽기가 계속 실패하면 담아 둔 글은 지우지 않고 그대로 둔다(되살리지도 않는다).
    //  저장 응답(applySavedList)은 분야 단추로 걸러진 목록일 수 있어 대조 기준이 못 된다 — 실제 서버 읽기(readVersion)를 기다린다.
    if (!draftKey || restoredKeyRef.current === draftKey || loading) return;
    const saved = readDraft(draftKey);
    if (!saved) {
      restoredKeyRef.current = draftKey;
      setDraftChecking(false);
      setDraftCheckDeferred(false);
      return;
    }
    if (isDraftExpired(saved, Date.now())) {
      clearDraft(draftKey);
      restoredKeyRef.current = draftKey;
      setDraftChecking(false);
      setDraftCheckDeferred(false);
      return;
    }
    if (readVersion === 0 || lastReadAdapterRef.current !== adapter) return;
    // ★못 불러온 상태의 빈 목록을 "서버에 없다"로 믿으면, 이미 등록된 글을 또 되살려
    //  사용자가 보내기를 누르는 순간 같은 글이 2건이 된다(적대적 검토 지적).
    if (shownLoadError) return;
    const byScope = lastReadTextsByScopeRef.current;
    let checkTexts: string[];
    if (draftScope && byScope !== null) {
      // 통합 히스토리에서 지금 기록할 분야 읽기가 아직 성공하지 않았으면 대조를 미룬다 —
      // 다른 분야 목록만 보고 「서버에 없다」로 잘못 판단해 이미 올라간 글을 되살리지 않게.
      if (!Object.prototype.hasOwnProperty.call(byScope, draftScope)) {
        setDraftCheckDeferred(true);
        return;
      }
      checkTexts = byScope[draftScope];
    } else {
      checkTexts = lastReadTextsRef.current;
    }
    restoredKeyRef.current = draftKey;
    setDraftChecking(false);
    setDraftCheckDeferred(false);
    // 화면 목록(comments)은 분야 단추로 걸러졌을 수 있다 — 서버에서 읽은 글 전부(또는 해당 분야 글)와 대조한다.
    if (!shouldRestoreDraft(saved.text, checkTexts)) {
      clearDraft(draftKey); // 떠날 때 보낸 것이 실제로 들어갔다 — 담아 둔 것을 버린다
      return;
    }
    setDraft((cur) => (cur.trim() ? cur : saved.text));
  }, [adapter, draftKey, draftScope, loading, readVersion, shownLoadError]);

  // ② 치는 동안 계속 담아 둔다(잠깐 쉬었다 담아 두어 글자마다 저장하지 않게).
  useEffect(() => {
    if (!draftKey) return;
    // 되살리기 판정 전에 빈 값으로 덮으면 담아 둔 글이 판정도 못 받고 지워진다.
    if (restoredKeyRef.current !== draftKey && !draft.trim()) return;
    sentOnLeaveRef.current = false; // 글이 바뀌었으니 떠날 때 다시 보낼 수 있다
    const t = window.setTimeout(() => writeDraft(draftKey, draft), 400);
    return () => window.clearTimeout(t);
  }, [draftKey, draft]);

  // ③ 화면을 벗어날 때.
  //    ★탭 전환·화면 잠금(hidden)에서는 **담아 두기만** 한다(적대적 검토 지적).
  //      여기서 보내면 다른 탭을 잠깐 본 것만으로 반쯤 친 글이 진짜 기록으로 등록되고,
  //      서버의 보호 규칙(화면이 못 본 글은 되살린다)이 그 반쪽 글을 영영 남긴다.
  //    ★진짜 떠날 때만 보내되 **딱 한 번**만 보낸다 — 브라우저가 떠남 신호를 두 번 주기 때문에
  //      막지 않으면 같은 글이 2건 등록된다.
  useEffect(() => {
    if (!draftKey) return;
    const stash = () => {
      const text = draftRef.current;
      if (text.trim()) writeDraft(draftKey, text);
    };
    /** 돌려주는 값: true 면 "떠나도 괜찮냐" 경고를 띄워야 한다. */
    const leave = (): boolean => {
      const text = draftRef.current;
      if (!text.trim()) return false;
      writeDraft(draftKey, text);           // ㉠ 먼저 확실히 담아 둔다
      if (!sendOnLeave) return true;        // ㉢ 보낼 통로가 없다 → 경고
      if (sentOnLeaveRef.current) return false; // 이미 보냈다
      try {
        sendOnLeave(text);                  // ㉡ 성공 여부는 알 수 없다 — 다시 열 때 대조해 판정
        sentOnLeaveRef.current = true;
        return false;
      } catch {
        return true;                        // 보내기 자체를 못 걸었다 → 경고
      }
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") stash();
    };
    const onPageHide = () => {
      leave();
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!leave()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [draftKey, sendOnLeave]);
  // 화면에서 사라질 때(상세창 닫기 등)도 담아 둔다 — 보내지는 않는다. 열쇠가 바뀔 때는 위 layout effect 가 맡으므로
  // 여기서는 사라질 때만 마지막 열쇠에 담는다(열쇠 바뀔 때마다 담으면 옮긴 글이 옛 열쇠에 다시 생긴다).
  useEffect(() => {
    const stashOnUnmount = () => {
      const key = draftKeyRef.current;
      const text = draftRef.current;
      if (key && text.trim()) writeDraft(key, text);
    };
    return stashOnUnmount;
  }, []);

  // ─── 맨 아래로 따라가기 (노션 3fe7b6a9) ───────────────────────────────────
  // ★전에는 목록(comments)이 바뀔 때마다 무조건 맨 아래로 내렸다. 5초 주기 갱신·부모 씨앗·수정·삭제도
  //  새 배열을 만들어서, 위로 올려 이전 내역을 읽는 중에도 5초 안에 맨 아래로 끌려갔다.
  //  이제는 ① 사용자가 맨 아래에 붙어 있을 때(stuck) ② 내려가라고 정해 둔 때(force: 처음 열기·
  //  내가 저장함·분류 탭을 직접 바꿈·다른 사업장으로 바뀜)만 내린다. 위로 올려 읽는 중이면 그대로 둔다.
  //  ★패널이 높이가 정해지지 않은 부모 안에 있으면 목록 상자는 스스로 스크롤되지 않고 **바깥 조상 칸**이 스크롤된다
  //  (이때 listRef.scrollTop 을 바꿔도 아무 일이 없다). 그 배치에서는 바깥 칸을 패널 끝(입력 칸 포함)까지 내리고,
  //  「맨 아래에 붙어 있나」도 바깥 칸의 scroll 로 판정한다. 목록 상자가 스스로 스크롤되는 배치는 전과 같다.
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stuckRef = useRef(true);
  const forceScrollRef = useRef(true);
  /** 목록이 같은 배열이어도 맨 아래로 내리는 효과를 다시 돌리는 신호(저장 뒤 같은 배열이 돌아오는 연결용). */
  const [scrollTick, setScrollTick] = useState(0);
  /** 방금 작성칸을 접거나 폈다 — 목록 높이가 바뀌었으니 맨 아래에 붙어 있는지 한 번 다시 잰다. */
  const composerResizedRef = useRef(false);
  useEffect(() => {
    void companySwitchSeq;
    forceScrollRef.current = true; // 다른 사업장 = 처음 여는 것과 같다(이 효과가 아래 효과보다 먼저 선언돼야 한다)
    stuckRef.current = true;
  }, [pageId, companySwitchSeq]);
  useEffect(() => {
    const el = listRef.current;
    if (loading || !el) return; // 불러오는 중에는 내리라는 요청(force)을 그대로 둔다
    const scroller = findScrollContainer(el);
    const outer = scroller && scroller !== el ? scroller : null; // 바깥 조상 칸이 스크롤되는 배치
    if (shouldScrollToBottom({ force: forceScrollRef.current, stuck: stuckRef.current })) {
      if (outer) {
        const panel = rootRef.current;
        if (panel) {
          const delta = outerScrollDelta(panel.getBoundingClientRect().bottom, outer.getBoundingClientRect().bottom);
          if (delta > 0) outer.scrollTop += delta;
        }
      } else {
        el.scrollTop = el.scrollHeight;
      }
      stuckRef.current = true;
    } else if (composerResizedRef.current && !outer) {
      // 작성칸을 접어 목록이 커지면 자리를 옮기지 않아도 맨 아래가 보일 수 있다 — 이때는 scroll 이 오지 않으므로 여기서 다시 잰다.
      // ★새 글이 올 때마다 재면 안 된다: 숨은 칸은 높이가 0이라 「맨 아래」로 나와, 다시 볼 때 읽던 자리에서 끌려간다.
      stuckRef.current = isNearBottom(el);
    }
    composerResizedRef.current = false;
    forceScrollRef.current = false;
    if (!outer) return;
    const handleOuterScroll = () => {
      stuckRef.current = isListNearScrollerBottom(el.getBoundingClientRect().bottom, outer.getBoundingClientRect().bottom);
    };
    outer.addEventListener("scroll", handleOuterScroll, { passive: true });
    return () => outer.removeEventListener("scroll", handleOuterScroll);
  }, [comments, loading, activeCategory, scrollTick]);
  const toggleComposer = (open: boolean) => {
    composerToggledRef.current = true;
    composerResizedRef.current = true;
    setComposerOpen(open);
    setInputTall(open); // 펼치면 바로 입력칸에 초점이 간다 — 커진 높이까지 한 번에 그려야 아래 스크롤이 맞는다
    setScrollTick((t) => t + 1); // 목록 높이가 바뀐다 — 맨 아래를 보던 중이면 마지막 기록이 가려지지 않게 다시 내린다
    try {
      localStorage.setItem(COMPOSER_OPEN_KEY, open ? "1" : "0");
    } catch {
      /* 저장이 막힌 브라우저 — 이번 창에서만 접고 편다 */
    }
  };
  const handleListScroll = useCallback(() => {
    const el = listRef.current;
    if (el) stuckRef.current = isNearBottom(el);
  }, []);

  // R9 — handlePaste (from ERP, gated by enableImagePaste)
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    if (!enableImagePaste) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.kind === "file" && ALLOWED_IMAGE_TYPES.includes(item.type)) {
        const file = item.getAsFile();
        if (file) {
          if (file.size > MAX_IMAGE_SIZE) {
            doAlert(`이미지 크기가 10MB를 초과합니다: ${(file.size / (1024 * 1024)).toFixed(1)}MB`, { title: "오류" });
            continue;
          }
          imageFiles.push(file);
        }
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      setPastedImages((prev) => [
        ...prev,
        ...imageFiles.map((file) => ({ file, preview: URL.createObjectURL(file) })),
      ]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enableImagePaste, doAlert]);

  const removePastedImage = (idx: number) => {
    setPastedImages((prev) => {
      URL.revokeObjectURL(prev[idx].preview);
      return prev.filter((_, i) => i !== idx);
    });
  };

  // 저장되고 onSent 까지 끝나면 true — 「등록」 옆 앱 단추(composerActions)가 submit 결과로 쓴다.
  const handleSend = async (): Promise<boolean> => {
    // R9: allow send when image present even if draft empty
    const hasText = draft.trim().length > 0;
    const hasImages = enableImagePaste && pastedImages.length > 0;
    if ((!hasText && !hasImages) || sending || uploading || locked || draftChecking) return false;
    // sending 은 다시 그린 뒤에야 바뀐다 — 같은 순간 두 번 불리면 둘 다 저장되므로 바로 잠근다.
    if (sendLockRef.current) return false;
    sendLockRef.current = true;
    const sendKey = draftKeyRef.current;
    const sendEpoch = readEpochRef.current;
    sendingKeyRef.current = sendKey;
    setSending(true);
    // ★올린 이미지 주소까지 합친 본문. 저장이 실패하면 이걸 통째로 입력칸에 되살린다
    //  (이미지는 이미 올라가 미리보기가 지워졌으므로, 본문만 되살리면 이미지 줄이 사라진다).
    let composed = "";
    try {
      const imageUrls: string[] = [];
      if (hasImages) {
        const toRevoke = pastedImages.map((p) => p.preview);
        try {
          if (!adapter.uploadImage) {
            doAlert("이미지 업로드가 지원되지 않습니다.", { title: "오류" });
            return false;
          }
          setUploading(true);
          for (const img of pastedImages) {
            imageUrls.push(await adapter.uploadImage(img.file));
          }
        } catch (err) {
          doAlert(err instanceof Error ? err.message : "이미지 업로드에 실패했습니다.", { title: "오류" });
          return false;
        } finally {
          // 성공·실패 무관하게 미리보기 정리(메모리 누수 방지) + 첨부 비우기
          toRevoke.forEach((u) => URL.revokeObjectURL(u));
          setPastedImages([]);
          setUploading(false);
        }
      }
      // R9: appendImageLines from core (이미지 줄이 있으면 본문과 합침)
      composed = imageUrls.length > 0 ? appendImageLines(draft, imageUrls) : draft.trim();
      if (!composed) return false;
      // 이미지가 붙었으면 입력칸도 합친 본문으로 맞춰 둔다 — 실패해도 이미지 줄이 남게.
      if (imageUrls.length > 0) {
        if (mountedRef.current && draftKeyRef.current === sendKey) setDraft(composed);
        else if (sendKey) writeDraft(sendKey, composed);
      }

      const submitCategory: CommentCategory = activeCategory === "all" ? "general" : activeCategory;
      // R4: use adapter.create
      // 저장을 기다리는 사이 목록이 먼저 바뀌는 연결(분야별 히스토리)도 있어, 내려가라는 요청은 저장 전에 세운다
      const prevForce = forceScrollRef.current;
      forceScrollRef.current = true;
      let updated: UnifiedComment[];
      try {
        updated = await adapter.create({ text: composed, category: submitCategory });
      } catch (err) {
        forceScrollRef.current = prevForce; // 저장이 실패하면 요청을 남기지 않는다
        throw err;
      }
      // 전송 시작 때 잡아 둔 열쇠만 비우고, 그사이 「기록할 곳」·업체가 바뀌었으면 새 작성칸은 건드리지 않는다.
      if (sendKey) clearDraft(sendKey);
      if (mountedRef.current && readEpochRef.current === sendEpoch) {
        forceScrollRef.current = true; // 내가 방금 쓴 기록은 위치와 상관없이 보여 준다
        applySavedList(updated);
        setScrollTick((t) => t + 1); // 돌아온 목록이 이미 화면의 그 배열이어도 맨 아래로 내리는 효과를 다시 돌린다
        onCountChange?.(updated.length);
      }
      if (mountedRef.current && draftKeyRef.current === sendKey) {
        setDraft("");
        textareaRef.current?.focus();
      }
      if (onSent) {
        try {
          await onSent(composed);
        } catch (err) {
          // 히스토리는 이미 저장됐다 — 뒤따르는 일(예: 통화 예약)이 실패해도 저장을 되돌리지 않는다.
          console.error("onSent failed after comment save:", err);
        }
      }
      return true;
    } catch (err) {
      // ★전에는 기록만 남기고 사용자에게 아무 안내가 없었다 — 저장된 줄 알고 창을 닫았다.
      console.error("Failed to send comment:", err);
      if (composed) {
        if (mountedRef.current && draftKeyRef.current === sendKey) setDraft(composed);
        else if (sendKey) writeDraft(sendKey, composed);
      }
      doAlert(saveFailureMessage(err, "히스토리"), { title: "저장 실패" });
      return false;
    } finally {
      if (sendingKeyRef.current === sendKey) sendingKeyRef.current = undefined;
      sendLockRef.current = false;
      setSending(false);
      setUploading(false);
    }
  };
  // 앱 단추가 창을 열어 두었다가 나중에 불러도 그때의 입력칸 글로 보내게, 늘 마지막 handleSend 를 부른다.
  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const submitComposer = useCallback(() => handleSendRef.current(), []);

  // 화면에 노출되는 모든 카테고리 id 집합
  const knownCategoryIds = useMemo(() => {
    const set = new Set<string>(["policy", "free", "cert"]);
    for (const c of categories || []) set.add(c.id);
    return set;
  }, [categories]);

  useEffect(() => {
    if (categories === undefined) return;
    if (activeCategory === "all" || activeCategory === "general") return;
    if (knownCategoryIds.has(activeCategory)) return;
    setActiveCategory("all");
  }, [activeCategory, knownCategoryIds, categories]);

  // 카테고리별 카운트 (탭 배지)
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { all: 0, general: 0 };
    for (const c of comments) {
      counts.all += 1;
      const cat = c.category;
      if (cat && knownCategoryIds.has(cat)) {
        counts[cat] = (counts[cat] ?? 0) + 1;
      } else {
        counts.general += 1;
      }
    }
    return counts;
  }, [comments, knownCategoryIds]);

  // Oldest first + 활성 탭 필터링
  const sorted = useMemo(() => {
    const filtered = activeCategory === "all"
      ? comments
      : activeCategory === "general"
        ? comments.filter((c) => !c.category || !knownCategoryIds.has(c.category))
        : comments.filter((c) => c.category === activeCategory);
    return [...filtered].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }, [comments, activeCategory, knownCategoryIds]);

  // 공유 링크로 진입 시
  useEffect(() => {
    if (!focusCommentId || focusedRef.current || loading) return;
    const target = comments.find((c) => c.id === focusCommentId);
    if (!target) return;

    focusedRef.current = true;
    const cat = target.category;
    if (cat && knownCategoryIds.has(cat)) {
      setActiveCategory(cat);
    } else {
      setActiveCategory("general");
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = itemRefs.current[target.id];
        if (el) {
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          setHighlightId(target.id);
          setTimeout(() => setHighlightId((cur) => (cur === target.id ? null : cur)), 2400);
        }
        onFocusHandled?.();
      });
    });
  }, [focusCommentId, comments, loading, onFocusHandled, knownCategoryIds]);

  const USER_COLORS = [
    "bg-wedly-accent",
    "bg-wedly-purple",
    "bg-wedly-green",
    "bg-wedly-orange",
    "bg-wedly-red",
    "bg-wedly-navy",
  ];
  const getUserColor = (name: string) => {
    let hash = 0;
    for (let i = 0; i < name.length; i++) hash = ((hash << 5) - hash + name.charCodeAt(i)) | 0;
    return USER_COLORS[Math.abs(hash) % USER_COLORS.length];
  };

  return (
    <div ref={rootRef} className="flex flex-col h-full">
      {/* Category tabs */}
      {!hideCategories && (
      <div className="border-b border-wedly-bd/60 flex-shrink-0 flex items-center">
        <div className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden pb-1 sm:pb-0">
        <div className="flex px-3 sm:px-6 min-w-max items-center">
        {(() => {
          const hiddenSet = new Set(hiddenFallbackIds || []);
          const userIdSet = new Set((categories || []).map((c) => c.id));
          const fallbackCats = CATEGORY_TABS_FALLBACK
            .filter((t) => t.id !== "all" && !hiddenSet.has(String(t.id)) && !userIdSet.has(String(t.id)))
            .map((t) => ({ id: t.id, label: t.label, removable: true, isFallback: true as const }));
          const userCats = (categories || []).map((c) => ({ id: c.id as ActiveTab, label: c.label, removable: true, isFallback: false as const }));
          const effectiveCats: { id: ActiveTab; label: string; removable: boolean; isFallback: boolean }[] = [
            { id: "all", label: "통합", removable: false, isFallback: false },
            ...fallbackCats,
            ...userCats,
          ];
          return effectiveCats.map((t) => {
            const isActive = activeCategory === t.id;
            const count = categoryCounts[t.id] || 0;
            const canEdit = isAdmin && categoryRenameMode && t.id !== "all";
            const isEditingLabel = editingCategoryId === t.id;
            const isDragging = draggingCategoryId === t.id;
            const commitRename = () => {
              const trimmed = categoryDraft.trim();
              if (trimmed && trimmed !== t.label && onRenameCategory) onRenameCategory(String(t.id), trimmed);
              setEditingCategoryId(null);
              setCategoryDraft("");
            };
            return (
              <div
                key={t.id}
                draggable={canEdit && !isEditingLabel}
                onDragStart={canEdit ? (e) => {
                  setDraggingCategoryId(String(t.id));
                  e.dataTransfer.effectAllowed = "move";
                  try { e.dataTransfer.setData("text/plain", String(t.id)); } catch { /* ignore */ }
                } : undefined}
                onDragOver={canEdit ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } : undefined}
                onDrop={canEdit && onReorderCategories ? (e) => {
                  e.preventDefault();
                  const from = draggingCategoryId;
                  setDraggingCategoryId(null);
                  if (!from || from === t.id) return;
                  const allIds = effectiveCats.filter((c) => c.id !== "all").map((c) => String(c.id));
                  const fromIdx = allIds.indexOf(from);
                  const toIdx = allIds.indexOf(String(t.id));
                  if (fromIdx < 0 || toIdx < 0) return;
                  const nextOrder = [...allIds];
                  nextOrder.splice(fromIdx, 1);
                  nextOrder.splice(toIdx, 0, from);
                  onReorderCategories(nextOrder);
                } : undefined}
                onDragEnd={() => setDraggingCategoryId(null)}
                className={cn(
                  "relative inline-flex items-center flex-shrink-0 my-1 mx-0.5",
                  isDragging && "opacity-40",
                  canEdit && !isEditingLabel && "cursor-grab active:cursor-grabbing"
                )}
              >
                {isEditingLabel ? (
                  <input
                    autoFocus
                    type="text"
                    value={categoryDraft}
                    maxLength={24}
                    onChange={(e) => setCategoryDraft(e.target.value)}
                    onBlur={commitRename}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") { e.preventDefault(); commitRename(); }
                      if (e.key === "Escape") { setEditingCategoryId(null); setCategoryDraft(""); }
                    }}
                    onClick={(e) => e.stopPropagation()}
                    className="px-3 py-2 text-[16px] sm:text-[13px] min-h-[40px] sm:min-h-[30px] font-semibold border border-wedly-accent rounded-full bg-white text-wedly-t1 outline-none focus:ring-2 focus:ring-wedly-accent/30 min-w-[80px]"
                  />
                ) : (
                  <button
                    onClick={() => {
                      if (canEdit) {
                        setEditingCategoryId(String(t.id));
                        setCategoryDraft(t.label);
                      } else {
                        // 다른 분류로 바꿀 때만 그 분류의 맨 아래로 — 이미 보던 탭을 다시 누르면 아무것도 안 바뀐다
                        if (t.id !== activeCategory) forceScrollRef.current = true;
                        setActiveCategory(t.id);
                      }
                    }}
                    className={cn(
                      "px-3 py-1.5 text-[13px] font-semibold rounded-full transition-colors whitespace-nowrap inline-flex items-center gap-1.5",
                      isActive
                        ? "bg-wedly-bg-blue text-wedly-accent-ink"
                        : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2",
                      canEdit && "ring-1 ring-wedly-accent/30"
                    )}
                    title={canEdit ? "클릭해서 이름 수정 · 잡고 끌어서 순서 변경" : undefined}
                  >
                    <span>{t.label}</span>
                    {count > 0 && (
                      <span className={cn(
                        "tabular-nums text-[10.5px] font-semibold rounded px-1",
                        isActive ? "bg-white/70" : "bg-wedly-bg-gray"
                      )}>{count}</span>
                    )}
                  </button>
                )}
              </div>
            );
          });
        })()}
        </div>
        </div>
        {isAdmin && onAddCategory && (
          <div ref={categoryEditRootRef} className="relative pr-3 sm:pr-6 my-1 flex-shrink-0">
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); setShowCategoryEditMenu((v) => !v); }}
              className={cn(
                "inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap",
                showCategoryEditMenu
                  ? "border-wedly-accent text-wedly-accent-ink bg-wedly-bg-blue/40"
                  : "border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1"
              )}
              title="탭 편집 (카테고리)"
              aria-label="탭 편집"
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                <path d="M11.5 2L14 4.5L5.5 13L2 14L3 10.5L11.5 2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
              탭 편집
              <svg width="8" height="8" viewBox="0 0 12 12" fill="none" className={cn("transition-transform", showCategoryEditMenu && "rotate-180")}>
                <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {showCategoryEditMenu && (
              <div className="absolute right-3 sm:right-6 top-full mt-1 z-50 bg-white border border-wedly-bd rounded-lg shadow-lg overflow-hidden min-w-[200px] py-1">
                <div className="px-3 py-1.5 text-[10px] font-semibold text-wedly-muted uppercase tracking-wider border-b border-wedly-bd/60">
                  카테고리 관리
                </div>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onAddCategory(); setShowCategoryEditMenu(false); }}
                  className="w-full px-3 py-1.5 text-[12px] text-left text-wedly-t2 hover:bg-wedly-bg-blue/40 hover:text-wedly-accent-ink transition flex items-center gap-2"
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                  새 카테고리 추가
                </button>
                {onRenameCategory && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setCategoryRenameMode((v) => !v); setShowCategoryEditMenu(false); }}
                    className={cn(
                      "w-full px-3 py-1.5 text-[12px] text-left transition flex items-center gap-2",
                      categoryRenameMode
                        ? "text-wedly-accent-ink bg-wedly-bg-blue/40 font-semibold"
                        : "text-wedly-t2 hover:bg-wedly-bg-blue/40 hover:text-wedly-accent-ink"
                    )}
                    title="사용자 정의 카테고리의 이름·순서 변경"
                  >
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                      <path d="M11.5 2L14 4.5L5.5 13L2 14L3 10.5L11.5 2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                    </svg>
                    {categoryRenameMode ? "카테고리 수정 종료" : "카테고리 수정 (이름·순서)"}
                  </button>
                )}
                {(onHideFallback || onUnhideFallback || onDeleteCategory) && (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); setShowCategoryHideManager(true); setShowCategoryEditMenu(false); }}
                    className="w-full px-3 py-1.5 text-[12px] text-left text-wedly-t2 hover:bg-wedly-bg-blue/40 hover:text-wedly-accent-ink transition flex items-center gap-2"
                    title="카테고리 보임/숨김 토글 + 영구 삭제"
                  >
                    <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                      <path d="M1 8s3-5 7-5 7 5 7 5-3 5-7 5-7-5-7-5z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                      <circle cx="8" cy="8" r="2" stroke="currentColor" strokeWidth="1.3" />
                    </svg>
                    카테고리 숨김 및 삭제
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* External memo */}
      {latestMemo && (
        <details className="border-b border-wedly-bd/60 bg-wedly-bg-yellow/30 group flex-shrink-0">
          <summary className="px-4 py-2 text-[11px] font-medium text-wedly-t2 cursor-pointer flex items-center justify-between">
            <span>외부 시스템 메모 (총 {memoCount}건) — 펼치기</span>
            <span className="text-wedly-t2 group-open:rotate-180 transition-transform">▾</span>
          </summary>
          <div className="px-4 pb-3 max-h-[140px] overflow-y-auto">
            <p className="text-[13px] text-wedly-t2 whitespace-pre-wrap leading-relaxed">
              {latestMemo}
            </p>
            <p className="text-[10px] text-wedly-t2 mt-1">
              * 가장 최근 메모만 표시됩니다.
            </p>
          </div>
        </details>
      )}

      {/* Comments list */}
      <div
        ref={listRef}
        onScroll={handleListScroll}
        className="flex-1 overflow-y-auto px-4 py-3 space-y-4 min-h-0"
        style={listMinHeight ? { minHeight: listMinHeight } : undefined}
      >
        {loading ? (
          <div className="flex items-center justify-center py-10">
            <div className="w-5 h-5 border-2 border-wedly-accent/30 border-t-wedly-accent rounded-full animate-spin" />
          </div>
        ) : sorted.length === 0 && shownLoadError ? (
          /* ★못 불러온 것을 "아직 없습니다"로 위장하지 않는다(2026-08-26 배포본 확인에서 발견).
             그 문구가 뜨면 사용자는 기록이 0건이라고 읽는다 — 아래 오류 상자만 남긴다. */
          null
        ) : sorted.length === 0 ? (
          <div className="text-center py-10">
            <div className="w-10 h-10 rounded-full bg-wedly-bg-gray flex items-center justify-center mx-auto mb-2">
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
                <path d="M2 3h12v8a1 1 0 01-1 1H5l-3 3V3z" stroke="currentColor" strokeWidth="1.5" className="text-wedly-muted" />
              </svg>
            </div>
            <p className="text-[13px] text-wedly-muted">{emptyText ?? "아직 히스토리가 없습니다"}</p>
          </div>
        ) : (
          sorted.map((c) => {
            const isHighlighted = highlightId === c.id;
            const isCopied = copiedId === c.id;
            // R9: parseCommentBody for rendering
            const bodyParts = parseCommentBody(c.text);
            // 합친 히스토리가 이름 뒤에 달 딱지(없으면 null)
            const extraBadges = itemBadges ? itemBadges(c) : null;
            // 본문 아래에 앱이 붙이는 줄(없으면 null) — 고치는 중에는 그리지 않는다.
            const footer = itemFooter && editingCommentId !== c.id ? itemFooter(c) : null;
            // R9 본문 조각 — 정리 카드의 「원본 펼침」과 기존 렌더가 **같은 것**을 쓰게 한 번만 만든다.
            const bodyNodes = bodyParts.map((part, pi) => {
              if (part.type === "image") {
                return (
                  <a key={pi} href={selfHostedFileUrl(part.url)} target="_blank" rel="noopener noreferrer" className="block my-1">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={historyThumbnailUrl(selfHostedFileUrl(part.url))} alt="첨부 이미지" className="max-w-full max-h-60 rounded-lg border border-wedly-bd hover:opacity-90 transition-opacity cursor-pointer" />
                  </a>
                );
              }
              const tail = pi < bodyParts.length - 1 ? "\n" : "";
              // 해피콜 통화 정리 글의 녹음·대화 기록 줄(NO.811) — 주소 글자 대신 새 창으로 여는 링크.
              const callLink = parseCallLinkLine(part.value);
              if (callLink) {
                return (
                  <span key={pi}>
                    {renderCallLink(callLink, pi)}
                    {tail}
                  </span>
                );
              }
              return <span key={pi}>{renderPlainLine(part.value)}{tail}</span>;
            });
            // 정리본 카드는 원본을 접어 두므로, 통화 링크만 따로 모아 카드 위쪽에 바로 보이게 한다(NO.811).
            const recapCallLinks = hasRenderableRecap(c)
              ? bodyParts.flatMap((part, pi) => {
                  if (part.type === "image") return [];
                  const callLink = parseCallLinkLine(part.value);
                  return callLink ? [renderCallLink(callLink, pi)] : [];
                })
              : [];
            // 합친 히스토리(itemBadges 가 있을 때)만 수정·삭제를 시안대로 흐리게 늘 보이게 한다.
            const integrated = itemBadges !== undefined;
            // 수정·삭제 단추 조각 — 합친 히스토리에서는 흐린 묶음, 그 밖에서는 공유와 같은 묶음에 들어간다.
            const canModifyHere = !locked && canEditOrDelete(c) && (canModifyItem ? canModifyItem(c) : true);
            const editDeleteButtons = canModifyHere && editingCommentId !== c.id ? (
              <>
                <button
                  onClick={() => startEdit(c)}
                  title="히스토리 수정"
                  aria-label="히스토리 수정"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] text-wedly-t2 hover:text-wedly-accent-ink hover:bg-wedly-bg-blue transition"
                >
                  <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                    <path d="M11.5 1.5l3 3-9 9H2.5v-3l9-9z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                  </svg>
                  <span>수정</span>
                </button>
                <button
                  onClick={() => handleDeleteComment(c)}
                  title="히스토리 삭제"
                  aria-label="히스토리 삭제"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] text-wedly-t2 hover:text-wedly-red-ink hover:bg-wedly-bg-red transition"
                >
                  <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                    <path d="M3 4h10M6 4V3a1 1 0 011-1h2a1 1 0 011 1v1M5 4l1 9a1 1 0 001 1h2a1 1 0 001-1l1-9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>삭제</span>
                </button>
              </>
            ) : null;
            // R3: shareEnabled gates share button
            const shareButton = shareEnabled ? (
              <button
                onClick={() => handleShare(c.id)}
                title="히스토리 링크 복사"
                aria-label="히스토리 링크 복사"
                className={cn(
                  "inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] transition",
                  isCopied
                    ? "bg-wedly-bg-green text-wedly-green-ink opacity-100"
                    : "text-wedly-t2 hover:text-wedly-accent-ink hover:bg-wedly-bg-blue"
                )}
              >
                {isCopied ? (
                  <>
                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                      <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>복사됨</span>
                  </>
                ) : (
                  <>
                    <svg width="11" height="11" viewBox="0 0 16 16" fill="none">
                      <path d="M6.5 9.5l3-3M5.5 7.5L4 9a2.12 2.12 0 003 3l1.5-1.5M10.5 8.5L12 7a2.12 2.12 0 00-3-3L7.5 5.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                    <span>공유</span>
                  </>
                )}
              </button>
            ) : null;
            return (
              <div
                key={c.id}
                ref={(el) => { itemRefs.current[c.id] = el; }}
                className={cn(
                  "group/comment relative scroll-mt-4 rounded-lg transition-shadow",
                  isHighlighted && "ring-2 ring-wedly-accent ring-offset-2 ring-offset-white"
                )}
              >
                <div className="flex items-center gap-2 mb-1">
                  <div className={cn(
                    "w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold text-white flex-shrink-0",
                    getUserColor(commentAuthorName(c))
                  )}>
                    {commentAuthorName(c).charAt(0)}
                  </div>
                  <span className="text-[12px] font-medium text-wedly-t1">{commentAuthorName(c)}</span>
                  {/* 합친 히스토리의 분야 딱지 — 이름 바로 뒤, 출처 딱지 앞. 없으면 묶음 요소도 안 그린다. */}
                  {extraBadges !== null && extraBadges !== undefined && (
                    <span className="inline-flex items-center gap-1" data-history-badges="">{extraBadges}</span>
                  )}
                  {/* R8: sourceBadge.isForeign + sourceBadge.label, same CSS classes */}
                  {sourceBadge.isForeign(c.source) && (
                    <span
                      className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-wedly-bg-gray text-wedly-t2 border border-wedly-bd"
                      // 관리자처럼 여기서도 고칠 수 있는 기록에는 「읽기 전용」이라고 적지 않는다.
                      title={`${sourceBadge.label}에서 작성된 기록입니다.${canModifyHere ? "" : " 여기서는 읽기 전용입니다."}`}
                    >
                      {sourceBadge.label}
                    </span>
                  )}
                  {/* R6: timeFormatter */}
                  <span className="text-[11px] text-wedly-muted tabular-nums">
                    {tf(c.createdAt)}
                  </span>
                  <div className="ml-auto inline-flex items-center gap-1.5">
                    <div className={integrated ? "inline-flex items-center gap-1" : ACTION_REVEAL_GROUP}>
                      {integrated ? (
                        <>
                          {editDeleteButtons !== null && (
                            <div className={DIM_ACTION_GROUP}>{editDeleteButtons}</div>
                          )}
                          {shareButton !== null && (
                            <div className={ACTION_REVEAL_GROUP}>{shareButton}</div>
                          )}
                        </>
                      ) : (
                        <>
                          {editDeleteButtons}
                          {shareButton}
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openKakao(c)}
                      title="대표님께 보낼 카톡 보고문을 보고 복사합니다"
                      aria-label="카톡 보고문 보기"
                      aria-haspopup="dialog"
                      className="inline-flex items-center gap-1 rounded-full border border-wedly-gold bg-wedly-bg-yellow px-2 py-[3px] text-[11px] font-semibold text-wedly-gold-ink transition duration-150 ease-out hover:-translate-y-px hover:shadow-sm focus-visible:outline-2 focus-visible:outline-wedly-accent"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden>
                        <path d="M12 3C6.5 3 2 6.6 2 11c0 2.8 1.9 5.3 4.7 6.7L5.6 21.3c-.1.3.3.6.5.4l4.6-3c.4 0 .9.1 1.3.1 5.5 0 10-3.6 10-8S17.5 3 12 3z" fill="currentColor" />
                      </svg>
                      <span>카톡 보고</span>
                    </button>
                  </div>
                </div>
                {editingCommentId === c.id ? (
                  <div className="ml-7 space-y-2">
                    <textarea
                      ref={editTextareaRef}
                      autoFocus
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") cancelEdit();
                        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void saveEdit();
                      }}
                      rows={3}
                      className="w-full px-3 py-2 text-[16px] sm:text-[13px] border border-wedly-accent rounded-lg bg-white text-wedly-t1 resize-none outline-none focus:ring-2 focus:ring-wedly-accent/30 min-h-[56px] max-h-[320px] leading-relaxed overflow-y-auto"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={cancelEdit}
                        disabled={editSaving}
                        className="px-3 py-2 text-[14px] sm:text-[12px] min-h-[40px] sm:min-h-[30px] font-medium text-wedly-t2 bg-white border border-wedly-bd rounded-lg hover:bg-wedly-bg-gray disabled:opacity-50"
                      >
                        취소
                      </button>
                      <button
                        onClick={() => void saveEdit()}
                        disabled={editSaving || !editDraft.trim()}
                        className="px-3 py-2 text-[14px] sm:text-[12px] min-h-[40px] sm:min-h-[30px] font-bold text-white bg-wedly-accent rounded-lg hover:brightness-110 disabled:opacity-50"
                      >
                        {editSaving ? "저장 중..." : "저장"}
                      </button>
                    </div>
                  </div>
                ) : hasRenderableRecap(c) ? (
                  /* 정리본이 있으면 카드로. 원본은 카드 안에서 펼쳐 본다. */
                  <HistoryRecapCard recap={c.recap!} callLinks={recapCallLinks.length > 0 ? recapCallLinks : undefined}>{bodyNodes}</HistoryRecapCard>
                ) : (
                  /* R9: render via parseCommentBody — image parts → <img>, text parts → span */
                  <div className="ml-7 text-[13px] text-wedly-t2 whitespace-pre-wrap leading-relaxed bg-wedly-bg-gray rounded-lg px-3 py-2">
                    {bodyNodes}
                  </div>
                )}
                {footer !== null && footer !== undefined && (
                  <div className="ml-7" data-history-footer="">{footer}</div>
                )}
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* ★못 불러왔을 때 — 옛 값으로 위장하지 않고 사실대로 알리고 입력을 잠근다.
          여기서 글을 쓰면 "화면엔 있는데 서버엔 없는" 어긋남이 생기고, 목록을 통째로
          저장하는 구조라 서버의 기존 기록을 덮을 위험이 있다. */}
      {shownLoadError && (
        <div className="mx-3 mb-2 flex items-start gap-2.5 rounded-xl border border-wedly-bd-red bg-wedly-bg-red px-3 py-2.5">
          <span className="mt-0.5 flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg bg-wedly-red">
            <AlertTriangle className="h-4 w-4 text-white" strokeWidth={2.2} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-wedly-red-ink break-keep">기록을 불러오지 못했어요</p>
            <p className="mt-0.5 text-[12px] leading-relaxed text-wedly-t2 break-keep">{shownLoadError}</p>
            {locked && (
              <p className="mt-1 text-[12px] leading-relaxed text-wedly-t2 break-keep">
                지금 쓰면 이미 있던 기록이 지워질 수 있어 입력을 잠갔습니다.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              if (onRetryLoad) {
                onRetryLoad();
                return;
              }
              setLoading(true);
              setSelfLoadError(null);
              fetchComments();
            }}
            className="flex flex-shrink-0 items-center gap-1 self-center rounded-lg border border-wedly-bd bg-white px-2.5 py-1.5 text-[12px] font-semibold text-wedly-t1 hover:bg-wedly-bg-gray"
          >
            <RotateCw className="h-3.5 w-3.5" />
            다시 시도
          </button>
        </div>
      )}

      {/* 접힌 작성칸 자리의 한 줄 — 쓰던 글·이미지가 있으면 남아 있다고 알린다(노션 42f7b6a9). */}
      {!locked && composerCollapsed && (
        <div className="shrink-0 border-t border-wedly-bd/60 px-4 py-2">
          <button
            ref={composerOpenButtonRef}
            type="button"
            aria-expanded={false}
            aria-controls={composerId}
            onClick={() => toggleComposer(true)}
            data-history-composer-open=""
            className="flex h-9 w-full items-center gap-1.5 rounded-lg border border-wedly-bd bg-white px-3 text-left text-[13px] font-medium text-wedly-t1 outline-none transition-colors hover:bg-wedly-bg-gray focus-visible:border-wedly-accent focus-visible:ring-2 focus-visible:ring-wedly-accent/20"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-wedly-accent" />
            <span className="shrink-0">기록 추가</span>
            {draft.trim() && (
              <span className="min-w-0 truncate text-[12px] font-normal text-wedly-t2">쓰던 글: {draft.trim()}</span>
            )}
            {pastedImages.length > 0 && (
              <span className="shrink-0 text-[12px] font-normal text-wedly-t2">이미지 {pastedImages.length}장</span>
            )}
          </button>
        </div>
      )}
      {/* Composer — readOnly(보기전용)이면 작성칸 숨김 (노션 3867b6a9·하이브 정부지원금) */}
      {/* 작성칸은 줄어들 수 있다(min-h-0) — 자리가 모자라면 아래 앱 칸(composerExtra)부터 스크롤되고 입력칸 줄은 그대로다(노션 43a7b6a9). */}
      {/* 그래도 모자라면(낮은 화면·긴 글·이미지) 작성칸 전체가 스크롤된다 — 「등록」 단추가 창 밖으로 잘리지 않게. */}
      {!locked && (
      <div
        ref={composerRef}
        id={collapsibleComposer ? composerId : undefined}
        // 접을 때는 지우지 않고 숨기기만 한다 — 쓰던 글·이미지와 앱 칸(통화 예약)의 상태가 남아야 한다.
        className={composerCollapsed ? "hidden" : "flex min-h-0 flex-col overflow-y-auto border-t border-wedly-bd/60 px-4 py-3"}
        data-history-composer=""
        onBlur={handleComposerBlur}
      >
        {/* 합친 히스토리의 「기록할 곳」 고르기 줄 — 작성칸 맨 위(붙여넣은 이미지·입력칸보다 위) */}
        {collapsibleComposer ? (
          <div className="mb-2 flex shrink-0 items-start justify-end gap-2">
            {composerTop !== null && composerTop !== undefined && (
              <div className="min-w-0 flex-1" data-history-composer-top="">{composerTop}</div>
            )}
            <button
              type="button"
              aria-expanded
              aria-controls={composerId}
              onClick={() => toggleComposer(false)}
              data-history-composer-close=""
              className="inline-flex h-[30px] shrink-0 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-wedly-t2 outline-none transition-colors hover:bg-wedly-bg-gray hover:text-wedly-t1 focus-visible:ring-2 focus-visible:ring-wedly-accent/20"
            >
              <ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />
              접기
            </button>
          </div>
        ) : composerTop !== null && composerTop !== undefined && (
          <div className="mb-2 shrink-0" data-history-composer-top="">{composerTop}</div>
        )}
        {draftChecking && draftCheckDeferred && !shownLoadError && (
          <div
            role="status"
            data-history-draft-deferred=""
            className="mb-2 flex shrink-0 items-center justify-between gap-2 rounded-lg border border-wedly-bd-red bg-wedly-bg-red px-2.5 py-2 text-[12px] text-wedly-red-ink"
          >
            <span className="break-keep leading-relaxed">
              이 분야 기록을 불러오지 못해 쓰다 만 글을 확인하지 못했습니다. 다시 불러온 뒤 입력할 수 있습니다.
            </span>
            <button
              type="button"
              data-history-draft-retry=""
              onClick={() => {
                setDraftCheckDeferred(false);
                if (onRetryLoad) {
                  onRetryLoad();
                  return;
                }
                void fetchComments();
              }}
              className="flex flex-shrink-0 items-center gap-1 rounded-lg border border-wedly-bd bg-white px-2.5 py-1 text-[12px] font-semibold text-wedly-t1 hover:bg-wedly-bg-gray"
            >
              <RotateCw className="h-3.5 w-3.5" />
              다시 시도
            </button>
          </div>
        )}
        {/* R9: image preview strip — only when enableImagePaste and images present */}
        {enableImagePaste && pastedImages.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-2 shrink-0">
            {pastedImages.map((img, i) => (
              <div key={i} className="relative group/img">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={img.preview} alt="붙여넣기 이미지" className="h-16 rounded-lg border border-wedly-bd object-cover" />
                <button
                  onClick={() => removePastedImage(i)}
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-wedly-red text-white rounded-full text-[10px] flex items-center justify-center opacity-0 group-hover/img:opacity-100 transition-opacity"
                >✕</button>
              </div>
            ))}
          </div>
        )}
        <div className="flex shrink-0 gap-2">
          <textarea
            ref={textareaRef}
            value={draft}
            // 담아 둔 글을 서버와 대조하는 동안은 치지 못하게 잠근다 — 그 전에 치면 담아 둔 글을 덮어 쓰다 만 글을 잃는다.
            readOnly={draftChecking}
            // readOnly 는 사람 입력만 막고 자동채움·확장 프로그램이 쏘는 input 신호는 그대로 온다 — 여기서도 막는다.
            onChange={(e) => {
              if (draftChecking) return;
              setDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              // 한글 등 IME 조합 중 Enter는 무시 — 조합이 안 끝난 상태로 등록하면
              // 마지막 글자(예: "히스토리"의 "리")가 따로 또 등록되는 중복 입력 버그 방지.
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            // R9: onPaste active only when enableImagePaste
            // 대조 중에 붙여넣으면 이미지·글이 담아 둔 글을 덮으므로 붙여넣기도 막는다.
            onPaste={draftChecking ? undefined : enableImagePaste ? handlePaste : undefined}
            // R9: placeholder appends image hint when enableImagePaste
            // 앱이 안내문을 주면 그 글이 먼저다
            // 대조 중에는 왜 못 치는지 알리는 안내를 먼저 보여 준다.
            placeholder={
              draftChecking
                ? draftCheckDeferred
                  ? "이 분야 기록을 불러오지 못해 쓰다 만 글을 확인하지 못했습니다."
                  : "쓰다 만 글을 확인하는 중입니다…"
                : composerPlaceholder ?? (enableImagePaste
                  ? "히스토리를 입력하세요... (Enter로 등록) · 이미지 Ctrl+V로 붙여넣기"
                  : "히스토리를 입력하세요... (Enter로 등록)")
            }
            rows={2}
            onFocus={() => setInputTall(true)}
            // 평소 2줄(글 높이는 useAutoResizeTextarea 가 맞춘다), 누르면 96px — 늘 96px 이면 목록 자리를 뺏는다(노션 43a7b6a9).
            className={cn(
              "flex-1 px-3 py-2 text-[16px] sm:text-[13px] border border-wedly-bd rounded-lg resize-none outline-none focus:ring-2 focus:ring-wedly-accent/20 focus:border-wedly-accent max-h-[min(320px,35vh)] leading-relaxed overflow-y-auto",
              inputTall && "min-h-[96px]",
            )}
          />
          {composerActions ? (
            // 앱 단추(예: ERP 「☎ 예약」) — 「등록」 왼쪽, 같은 아래 줄에 붙인다.
            // 앱이 아무것도 그리지 않으면 빈 자리(간격 8px)를 남기지 않는다.
            <div className="flex shrink-0 items-end gap-2 self-end empty:hidden" data-history-composer-actions="">
              {composerActions({
                draft,
                busy: sending || uploading || draftChecking,
                submit: submitComposer,
              })}
            </div>
          ) : null}
          <button
            // 누르는 순간 입력칸 초점을 빼앗지 않는다 — 초점이 빠져 입력칸이 줄면 단추가 위로 밀려 클릭이 빗나간다.
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleSend}
            // R9: allow send when image present even if draft empty
            // 대조가 끝나기 전에 등록하면 담아 둔 글을 덮거나 지우므로 등록도 막는다.
            disabled={(!draft.trim() && !(enableImagePaste && pastedImages.length > 0)) || sending || uploading || draftChecking}
            className="self-end px-3 py-2 text-[13px] font-medium text-white bg-wedly-accent rounded-lg hover:bg-wedly-accent/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            {uploading ? "업로드..." : sending ? "..." : "등록"}
          </button>
        </div>
        {composerExtra ? (
          // 스크롤 칸이 안쪽 초점 테두리를 자르지 않게 사방 2~4px 여유를 둔다(바깥 자리는 음수 여백으로 그대로).
          <div className="-mx-1 mt-1.5 min-h-0 overflow-y-auto px-1 pb-0.5 pt-0.5" data-history-composer-extra="">
            {composerExtra}
          </div>
        ) : null}
      </div>
      )}

      {/* 보기 전용 안내 — 작성칸 자리에. 불러오기 실패로 잠긴 때는 위 빨간 안내가 이미 있어 그리지 않는다. */}
      {readOnly && !lockedByLoadError && readOnlyNotice !== null && readOnlyNotice !== undefined && (
        <div className="border-t border-wedly-bd/60 px-4 py-3 text-[12px] text-wedly-t2 break-keep" data-history-readonly-notice="">
          {readOnlyNotice}
        </div>
      )}

      {/* 카테고리 숨김 관리 모달 — 보임/숨김 토글 표 */}
      {showCategoryHideManager && (() => {
        const fallback = CATEGORY_TABS_FALLBACK.filter((t) => t.id !== "all").map((t) => ({ id: String(t.id), label: t.label, isFallback: true }));
        const userCats = (categories || []).map((c) => ({ id: c.id, label: c.label, isFallback: false }));
        const allRows = [...fallback, ...userCats];
        const hiddenSet = new Set(hiddenFallbackIds || []);
        return (
          <div className="fixed inset-0 z-[120] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => setShowCategoryHideManager(false)} />
            <div className="relative w-full max-w-md bg-white rounded-2xl shadow-2xl border border-wedly-bd flex flex-col max-h-[80vh]">
              <div className="px-5 pt-5 pb-3 border-b border-wedly-bd/60">
                <h3 className="text-wedly-sub font-bold text-wedly-navy">카테고리 숨김 관리</h3>
                <p className="mt-1 text-[12px] text-wedly-muted">화면에서 일시적으로 가려 둘 카테고리를 켜고 끌 수 있어요. 삭제와 달리 다시 보이기 가능합니다.</p>
              </div>
              <div className="px-5 py-3 overflow-y-auto flex-1 space-y-1.5">
                {allRows.length === 0 && (
                  <div className="text-[12px] text-wedly-muted py-4 text-center">아직 카테고리가 없습니다.</div>
                )}
                {allRows.map((row) => {
                  const isHidden = hiddenSet.has(row.id);
                  return (
                    <div key={row.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-wedly-bd">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13px] font-medium text-wedly-t1 truncate">{row.label}</span>
                        {row.isFallback && <span className="text-[10px] text-wedly-t2 bg-wedly-bg-gray rounded px-1.5 py-0.5">기본</span>}
                        {isHidden && <span className="text-[10px] text-wedly-t1 bg-wedly-bg-yellow/40 border border-wedly-orange/30 rounded px-1.5 py-0.5">숨김</span>}
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            if (isHidden) onUnhideFallback?.(row.id);
                            else onHideFallback?.(row.id);
                          }}
                          className={cn(
                            "px-3 py-1 text-[12px] font-semibold rounded-md border transition-colors",
                            isHidden
                              ? "bg-wedly-accent text-white border-wedly-accent hover:brightness-110"
                              : "bg-white text-wedly-t2 border-wedly-bd hover:bg-wedly-bg-gray"
                          )}
                        >
                          {isHidden ? "다시 보이기" : "숨기기"}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const ok = await doConfirm(
                              `"${row.label}" 카테고리를 영구 삭제하시겠습니까? 옛 글은 통합 탭에서 계속 볼 수 있습니다. 되돌리기 어렵습니다.`,
                              { title: "카테고리 삭제", danger: true }
                            );
                            if (ok) {
                              if (row.isFallback) onHideFallback?.(row.id);
                              else onDeleteCategory?.(row.id);
                            }
                          }}
                          className="px-3 py-1 text-[12px] font-semibold rounded-md border border-wedly-bd-red bg-white text-wedly-red-ink hover:bg-wedly-bg-red/40 transition-colors"
                          title="카테고리 영구 삭제"
                        >
                          삭제
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <div className="px-5 py-3 bg-wedly-bg-gray/50 border-t border-wedly-bd/60 flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowCategoryHideManager(false)}
                  className="px-4 py-2 text-[13px] font-medium text-wedly-t2 bg-white border border-wedly-bd rounded-lg hover:bg-wedly-bg-gray transition-colors"
                >
                  닫기
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      <KakaoReportDialog
        open={!!kakaoDialog}
        loading={kakaoDialog?.loading ?? false}
        text={kakaoDialog?.text ?? ""}
        source={kakaoDialog?.source ?? "none"}
        subtitle={kakaoDialog ? `${commentAuthorName(kakaoDialog.comment)} · ${tf(kakaoDialog.comment.createdAt)} 기록에서`.trim() : undefined}
        onClose={closeKakao}
        onCopy={copyText}
      />
    </div>
  );
}
