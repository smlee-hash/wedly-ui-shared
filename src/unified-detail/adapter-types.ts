// 통합 상세창 앱 어댑터 인터페이스 — Phase 1A 키스톤.
// 각 앱(ERP·하이브·일루아)이 이 인터페이스를 구현해 UnifiedDetailView에 주입한다.
// 앱마다 달라지는 API 경로/형태를 어댑터로 격리하고, 공용 UI는 어댑터 메서드만 호출한다.

import type React from "react";
import type { CustomerDetailLite, DomainRowLite } from "./lib/customer-detail";
import type { ColumnDef } from "../types/columns";
import type { UnifiedComment } from "../unified/history-core";
import type { MergedHistoryItem } from "../unified/unified-history";
import type { SelectDropdownColorFamily } from "@wedly/detail-modal-shared";
import type { ReportRegenStatus } from "./ReportRegenerateControl";
import type { DomainGroup } from "./lib/domain-config";
import type { UnifiedHistoryTabSource } from "./UnifiedHistoryTab";

// ── FileFieldDef — 파일 탭 칸 정의 (erp-files-adapter.ts 에서 원본 가져와 로컬 정의) ──
// 원본: src/app/(erp)/_shared/erp-files-adapter.ts
export type FileFieldDef = { key: string; label: string };

/** 기본정보 통합 파일 칸(2개+더보기)이 쓰는 경량 파일 표현 — 앱별 getAllFiles 가 반환 */
// at = 첨부(업로드) 시각 ISO. 있으면 "가장 최근 첨부"를 미리보기 앞에 보이게 정렬하는 데 쓴다(옛 파일엔 없음).
export type FileMetaLite = { name: string; url: string; category?: string; at?: string };

// ── FieldOptionsBundle — editors.tsx 가 ERP 옵션/색 모듈에서 쓰던 심볼 모음 ──
// editors.tsx 는 이 번들을 FieldOptionsContext(React Context)를 통해 주입받고,
// ERP 직접 import 없이 fo.getFieldOptions(...) 같은 형식으로 사용한다.
export type FieldOptionsBundle = {
  /** 편집 불가능한 타입 집합 (Set<string>) */
  READONLY_TYPES: Set<string>;
  /** 칸 키 기준 기본+커스텀 옵션 목록 반환 */
  getFieldOptions: (fieldKey: string) => string[];
  /** 커스텀 옵션 추가 */
  addCustomOption: (fieldKey: string, optionName: string) => void;
  /** 커스텀 옵션 삭제 */
  removeCustomOption: (fieldKey: string, optionName: string) => void;
  /** 옵션 색상 설정 */
  setOptionColor: (optionName: string, color: { bg: string; text: string }) => void;
  /** 옵션 최종 색상 클래스 반환 */
  getOptionColorClass: (optionName: string, statusColors?: Record<string, string>, badgeColors?: Record<string, string>) => string;
  /** 옵션 색칠용 톤별 팔레트 */
  OPTION_COLOR_FAMILIES: SelectDropdownColorFamily[];
  /** 사전 정의된 색상 팔레트 */
  OPTION_COLOR_PALETTE: Array<{ name: string; bg: string; text: string; hex: string }>;
  /** 상태/진행상태별 배지 색상 */
  STATUS_COLORS: Record<string, string>;
  /** 선택형 칸 옵션 배지 색상 */
  SELECT_BADGE_COLORS: Record<string, string>;
  /** person 타입 칸의 읽기전용 여부 판정 */
  isReadonlyPerson: (col: Pick<ColumnDef, "type" | "key">) => boolean;
};

// ── BasicRecord — 기본정보 공용 보관함 레코드 타입 (basic-store-cache.ts 에서 올린 것과 동일 구조) ──
// 컴포넌트가 basic-store-cache 를 직접 import 하지 않고 어댑터 타입에서 받게 한다.
export type BasicRecord = {
  fields: Record<string, {
    value: unknown;
    updatedAt: string;
    updatedByApp: string;
    updatedByUser: string;
  }>;
  log: Array<{
    fieldId: string;
    from: unknown;
    to: unknown;
    app: string;
    user: string;
    at: string;
  }>;
};

// 서버 wire DTO만 공유한다. 서버 저장 모듈은 클라이언트에서 불러오지 않는다.
export type AddressSourceTable = "PolicyFundEntry" | "TaxAmendmentEntry" | "LaborSubsidyEntry"
  | "FreeSubsidyEntry" | "CertEntry" | "PatentEntry";
export type AddressRevisionToken = Readonly<{ kind: "baseline" } | { kind: "revision"; uuid: string }>;
export type AddressEditObservationV1 = Readonly<{
  version: 1;
  generation: string;
  source: Readonly<{
    identity: Readonly<{ kind: "source"; table: AddressSourceTable; id: string }>;
    exists: boolean;
    token: AddressRevisionToken;
  }>;
  canonical: Readonly<{
    identity: Readonly<{ kind: "canonical"; key: string }>;
    exists: boolean;
    token: AddressRevisionToken;
  }>;
}>;
export type AddressEditContextV1 = Readonly<{
  version: 1;
  entryId: string;
  sourceFieldKey: string;
  bizno: string;
  observation: AddressEditObservationV1;
}>;
export type AddressEditPreparation = Readonly<{
  value: string | null;
  editContext: AddressEditContextV1;
}>;

/** 검증한 자기 저장 응답만 다음 별도 시도의 준비값으로 전달한다. */
export type AddressEditSaveResult = Readonly<
  { kind: "saved"; preparation: AddressEditPreparation } | { kind: "stopped" }
>;

/** 전송 실행 하나에 고정한 클라이언트 검사. 서버 관측이나 저장 본문에는 넣지 않는다. */
export type AddressSaveExecution = Readonly<{ shouldContinue: () => boolean }>;

/** 이번 주소 저장 응답 하나가 행과 회사 보관함을 함께 저장했다는 확인. */
export type AtomicAddressSaveReceipt = {
  kind: "atomic-address";
  version: 1;
  entryId: string;
  sourceFieldKey: string;
  bizno: string;
  fieldId: "사업장주소지";
  value: string;
  record: BasicRecord;
  /** 관측을 전달한 저장은 같은 generation의 source/canonical 확인을 각각 반환한다. */
  observation?: AddressEditObservationV1;
};

export interface UnifiedDetailApi {
  // ── 앱마다 경로/형태가 다른 것 (반드시 주입) ──

  /** 분야 현황 행 목록 로드 — ERP: GET /api/customer-360/detail */
  loadDomainRows(key: string): Promise<CustomerDetailLite | null>;

  /** 분야 현황 동기 캐시 읽기 — 즉시표시용(없으면 null). ERP: customer-detail-cache.getCachedCustomerDetail */
  getCachedDomainRows(key: string): CustomerDetailLite | null;

  /** 자기 분야 칸 1개 저장 — ERP: PATCH /api/tax-amendment/{id} */
  saveOwnField(entryId: string, key: string, value: string | number | boolean | null, editContext?: AddressEditContextV1, execution?: AddressSaveExecution): Promise<void | { atomicAddress: AtomicAddressSaveReceipt }>;
  /** 비주소입력을 수락한 행으로 관리자 확인 대상을 고정한다. 전송은 기존 칸별 큐에서 수행한다. */
  captureOwnFieldSave?(row: Record<string, unknown>): UnifiedDetailApi["saveOwnField"];

  /** 어댑터 자체 행만 false로 기존 저장을 선택한다. 생략하면 기존 loader의 주소 편집 기능을 유지한다. */
  supportsAddressEdit?(entryId: string): boolean;

  /** 기존 주소의 표시값과 source/canonical 관측을 같은 snapshot에서 준비한다. */
  loadAddressEdit?(entryId: string, key: string, expectedBizno: string): Promise<AddressEditPreparation>;

  /** 신규 행 등록 — ERP: POST /api/tax-amendment */
  createEntry(payload: Record<string, unknown>): Promise<{ id: string }>;

  /** 칸 설정 읽기 — ERP: GET /api/tax-amendment/config */
  loadColumnConfig(): Promise<unknown>;

  /** 칸 설정 저장 — ERP: PUT /api/tax-amendment/config */
  saveColumnConfig(cfg: unknown): Promise<void>;

  /** 차수 필드 목록 읽기 — ERP: GET /api/tax-amendment/tiered-fields/{kind} */
  loadTieredFields(kind: "contract" | "refund"): Promise<unknown>;

  /** 코멘트(히스토리) 목록 읽기 — ERP: GET /api/tax-amendment/{id}/comments */
  loadComments(entryId: string): Promise<UnifiedComment[]>;
  /**
   * 대표님께 보낼 카톡 보고문을 서버에서 만들어 온다(선택 — AI 통로가 있는 앱만).
   * ★안 실은 앱에서는 화면이 기계적으로 다듬은 글로 떨어진다.
   */
  buildKakaoReport?(entryId: string, commentId: string): Promise<string | null>;

  /** 코멘트 추가/수정/삭제 — POST 후 응답의 최신 목록 반환(1요청, 원본 동일) */
  addComment(entryId: string, body: unknown): Promise<UnifiedComment[]>;

  /** 담당자 목록 읽기 — ERP: GET /api/unified-collab/managers */
  loadManagers(): Promise<{ id: string; name: string }[]>;

  /** 탭 설정 읽기 — ERP: GET /api/detail-tab-config/{scope} */
  loadTabConfig(): Promise<unknown>;

  /** 탭 설정 저장 — ERP: PUT /api/detail-tab-config/{scope} */
  saveTabConfig(cfg: unknown): Promise<void>;

  /** 정산 필드 목록 읽기 — ERP: GET /api/unified-collab/section-settlement/{section}/fields */
  loadSettlementFields(section: string): Promise<unknown>;

  /** 정산 저장 — ERP: PUT via SectionSettlementTab → settlementApiBase */
  saveSettlement(section: string, payload: unknown): Promise<void>;

  // ── 3앱 공용(동일 경로) — 어댑터에 기본 구현 제공 ──

  /** 기본정보 보관함 읽기 — GET /api/basic-store/{bizno} */
  loadBasicStore(bizno: string): Promise<BasicRecord | null>;

  /** 기본정보 칸 1개 저장 — PUT /api/basic-store/{bizno} */
  saveBasicField(bizno: string, app: string, fieldId: string, value: unknown): Promise<BasicRecord | null>;

  /** 비주소 입력을 수락한 호출자의 저장 맥락을 비동기 대기 전에 고정한다. 자체 전송은 없으며, 미제공 앱은 기존 저장을 쓴다. */
  captureBasicFieldSave?(): UnifiedDetailApi["saveBasicField"];

  /** 섹션 보관함 읽기 — GET /api/section-store/{bizno}/{section}?kind= */
  loadSectionStore(bizno: string, section: string, kind: string): Promise<unknown>;

  /** 섹션 보관함 저장 — PUT /api/section-store/{bizno}/{section}?kind= */
  saveSectionStore(bizno: string, section: string, kind: string, data: unknown): Promise<void>;

  /** 3앱 공용 기본정보 추가 칸(공통+그 분야 커스텀) 읽기 — ERP: GET /api/basic-fields/{domain}.
   *  공통 칸은 전역(분야 무관)이라 어느 분야로 읽어도 같이 오고, 커스텀은 그 분야만 온다.
   *  미구현 앱(하이브·일루아 초기)은 미제공/빈 배열이면 옵셔널 체이닝으로 무시.
   *  options: 드롭다운 칸의 선택지(셀 편집기에 전달). */
  loadCommonBasicFields?(domain?: string): Promise<Array<{ key: string; label: string; type: string; options?: string[] }>>;

  /** 기본정보 추가 칸 정의 전체(공통+커스텀, 범위·선택지 포함) 읽기 — "공통 컬럼 관리" 화면용.
   *  ERP: GET /api/basic-fields/{domain}. 미구현 앱은 미제공. */
  loadBasicFieldDefs?(
    domain: string,
  ): Promise<Array<{ key: string; label: string; type: string; scope?: "common" | "custom"; options?: string[] }>>;

  /** 기본정보 칸 정의 저장(공통/커스텀 분리는 서버가 scope 로 처리) — "공통 컬럼 관리" 화면용.
   *  ERP: PUT /api/basic-fields/{domain}. 저장 성공/실패를 정직하게 반환(조용한 실패 금지). */
  saveBasicFieldDefs?(
    domain: string,
    fields: Array<Record<string, unknown>>,
  ): Promise<{ ok: boolean; error?: string }>;

  /** 현재 로그인 사용자 정보 — GET /api/auth/me */
  currentUser(): Promise<{ name: string; email?: string; role?: string } | null>;

  /** 이미지/파일 업로드 — POST /api/upload */
  uploadImage(file: File): Promise<{ url: string }>;
}


/**
 * 저장 실패를 앱의 '저장 실패 보관함'에 넘기는 통로(선택).
 *
 * 왜 필요한가: 이 공용 상세창은 저장이 실패하면 사용자가 방금 친 값을 화면에서 지우고
 * 경고창 하나를 띄웠다. 배포로 서버가 잠깐 끊긴 순간엔 그 값이 통째로 사라진다
 * (배포 중 입력 유실, 2026-08-06 요청). 앱이 이 통로를 넘겨 주면 값을 지우지 않고
 * 앱의 저장 실패 막대에 담아 '다시 저장'할 수 있게 한다.
 *
 * 안 넘기는 앱은 예전 그대로 동작한다(되돌리기 + 경고창).
 */
/** 앱 보관함의 구체 항목·편집 세대에 묶인 주소 소유권. Provider 구현은 앱이 맡는다. */
export type AddressUnsavedAttemptOwnership = Readonly<{
  isCurrent: () => boolean;
  beginRetry?: () => AddressUnsavedAttemptOwnership | null;
  report: (entry: Parameters<UnsavedBridge["report"]>[0]) => boolean;
  resolve: () => boolean;
}>;
export type AddressUnsavedEditOwnership = Readonly<{
  isCurrent: () => boolean;
  beginAttempt: () => AddressUnsavedAttemptOwnership | null;
  cancelUnused: () => boolean;
}>;

/** 같은 칸의 진행 중 표·상세 저장이 함께 쓰는 실제 확정값. original 부재는 미확정이다. */
export type BasicRecovery = {
  /** 미완료 편집을 수락한 고객과 최신 입력. sessionStorage에는 저장하지 않는다. */
  lifetime?: { active: boolean }; confirmedIdentities?: string[];
  pendingRefresh?: () => void;
  originIdentity?: string;
  draft?: { value: string | number | boolean | null; present: boolean };
  identity?: string;
  sourceIdentity?: string;
  applyToDetail?: (original: { value: string | number | boolean | null; present: boolean }) => void;
  original?: { value: string | number | boolean | null; present: boolean };
  applyToTable?: (original: { value: string | number | boolean | null; present: boolean }) => void;
};

export type UnsavedBridge = {
  /** 이 화면의 이름 — 앱의 표와 같은 글자여야 같은 칸의 실패가 한 항목으로 묶인다. */
  scope: string;
  makeId: (scope: string, rowId: string, fieldKey: string) => string;
  report: (entry: {
    id: string;
    scope: string;
    rowId: string;
    fieldKey: string;
    rowLabel: string;
    fieldLabel: string;
    value: string | number | boolean | null;
    error: string;
    kind: string;
    /** 주소 시도는 직렬화한 고정 관측이 없으므로 새 세션 복원 대상에서 제외한다. */
    attemptId?: string;
    restorable?: boolean;
    retry: () => Promise<boolean>;
    revert?: () => void;
    /** 사용자가 현재 알림을 명시적으로 지운 뒤 한 번 호출한다. */
    onDiscard?: () => void;
    /** 교체·해결·종료 때 이 항목이 소유한 복구와 대기만 정리한다. */
    onCleanup?: () => void;
    basicRestore?: BasicRecovery & {
      apply: (original: { value: string | number | boolean | null; present: boolean }) => boolean;
    };
  }) => void;
  /** expectedAttemptId가 있으면 그 시도가 현재 항목일 때만 지운다. */
  resolve: (id: string, expectedAttemptId?: string) => void;
  /** 현재 실패 항목/편집의 공유 객체 자체를 반환한다. {}는 확정값을 아직 모르는 경우다. */
  getBasicRecovery?: (id: string) => BasicRecovery | undefined;
  /**
   * 상세에서 실패한 기본정보 값을 되돌릴 때 앱 표의 같은 칸도 확정값으로 되돌린다. 앱이 재조회 때 실패값을 표에
   * 다시 얹을 수 있어서다. 지금 화면이 준 이 통로가 실패 항목에 남은 옛 통로보다 먼저 쓰인다(옛 통로는 사라진 표를 가리킬 수 있다).
   */
  applyToTable?: (entryId: string, key: string, original: { value: string | number | boolean | null; present: boolean }) => void;
  /**
   * 상세의 기본정보 행 저장을 서버가 받은 순간 알린다. 같은 칸 저장 줄(runBasicWrite)을 함께 쓰는 앱 표가
   * 자기 묶음의 복원 기준을 서버가 실제로 가진 값으로 맞추게 한다 — 안 그러면 표의 뒤 입력이 실패했을 때
   * 상세가 저장한 값이 아니라 그 전 값으로 되돌린다.
   */
  noteBasicServerValue?: (id: string, original: { value: string | number | boolean | null; present: boolean }) => void;
  /** 표·상세의 비주소 최신 권한과 복원 객체를 잇는다. 기존 두 인수 host도 지원한다. */
  beginBasicEdit?: (id: string, onSuperseded: () => void, recovery?: BasicRecovery) => {
    isCurrent: () => boolean; release: () => void;
    /** 보내도 되는가(isCurrent)와 별개로, 같은 계정의 이 입력 실패를 막대에 남겨도 되는가. 없으면 isCurrent 를 따른다. */
    mayReport?: () => boolean;
  };
  /** 표·상세의 같은 칸 저장을 행과 추가 기록까지 한 줄로 끝낸다. */
  runBasicWrite?: <T>(id: string, task: () => Promise<T>) => Promise<T>;
  /** 이미 다른 시도로 교체/취소된 주소 retry를 거절하는 앱 보관함 조회. */
  getCurrentAttemptId?: (id: string) => string | undefined;
  /** 실제 주소 편집 시작에만 호출한다. 제공한 앱의 거절을 기존 저장으로 우회하지 않는다. */
  beginAddressEdit?: (id: string) => AddressUnsavedEditOwnership;
};

/** 저장이 실패한 이유의 종류 — 앱 어댑터가 던지는 오류에 실어 보낸다. */
export function saveFailureKindOf(e: unknown): string {
  const k = (e as { saveFailureKind?: unknown })?.saveFailureKind;
  return typeof k === "string" ? k : "permanent";
}

/** 앱이 준 「추가 위쪽 탭」 내용이 받는 값. */
export interface ExtraTopTabProps {
  /** 상세창이 받은 row 그대로. */
  primaryRow: Record<string, unknown>;
  /** row._id 를 글자로(없으면 ""). */
  entryId: string;
  isAdmin: boolean;
}

/** 추가 탭 글자 앞 색점 — 분야 탭의 점과 같은 규칙으로 칠한다. */
export interface ExtraTopTabDot {
  /** 색을 정하는 글자(「완료」 초록 · 「진행」 파랑 …). 비면 회색. */
  status: string | null | undefined;
  /** 마우스를 올렸을 때 뜨는 글자. 안 주면 status 글자. */
  title?: string | null;
}

/** 위쪽 탭 줄에 앱이 더하는 탭 하나. */
export interface ExtraTopTab {
  /** 영문·숫자·- 만 쓰는 고유 이름(활성 값 `__extra__:<key>` 에 들어간다). */
  key: string;
  /** 탭에 뜨는 글자. */
  label: string;
  Component: React.ComponentType<ExtraTopTabProps>;
  /**
   * 탭 자리. 안 주면 분야 탭 앞(원래 자리), "afterDomains" 면 분야 탭들 뒤(「＋ 새 분야」 단추 앞),
   * { afterDomain } 이면 그 키의 분야 탭 바로 뒤 — 그 분야가 화면에 없으면(숨김) 분야 탭 맨 앞.
   */
  placement?: "afterDomains" | { afterDomain: string };
  /**
   * 탭 글자 앞 색점. 안 주면 점을 그리지 않는다(원래 모양).
   * 화면 조각 안에서 부르므로 훅을 써도 된다 — 업체가 바뀌면 새로 시작한다. 탭을 고르면 고른 상태로 계속 살아 있다.
   */
  useDot?: (props: ExtraTopTabProps) => ExtraTopTabDot;
}

/** 앱이 주는 분야 연결부 — 키·이름은 상세창이 분야 묶음에서 채운다. */
export type UnifiedHistorySourceSpec = Omit<UnifiedHistoryTabSource, "key" | "label">;

/** 앱의 연결부 함수가 받는 분야 정보. */
export type UnifiedHistoryGroupContext = {
  /** 이 분야 묶음(키·이름·영역) */
  group: DomainGroup;
  /** 이 묶음의 행(데이터 있는 것만, 영역 순서) */
  rows: DomainRowLite[];
  /** 이 회사의 모든 분야 행 */
  allRows: DomainRowLite[];
  /** 상세창 기준 행 */
  primaryRow: Record<string, unknown>;
  /** 쓰는 순간의 지금 행 — 연결부는 다시 안 만들어져 primaryRow 는 만들 때 값이다. */
  getPrimaryRow?: () => Record<string, unknown>;
  /** 기준 행 id */
  entryId: string;
  isAdmin: boolean;
  currentUserName: string;
  /** 저장 뒤 상세 다시 읽기 */
  onSaved: () => void;
  adapter: UnifiedDetailAdapter;
  /** 상세창이 분야 행을 못 불러왔으면 참 — 앱 연결부가 엉뚱한 곳에 쓰지 않게 막는 데 쓴다 */
  rowsLoadFailed: boolean;
};

/** 분야 묶음이 아닌 기록 하나(예: 분야 뒤 추가 탭의 저장 기록). */
export type UnifiedHistoryExtraSource = {
  /** 고유 키 — 분야 묶음 키와 겹치면 붙이지 않는다. */
  key: string;
  /** 단추·딱지에 쓰는 이름. */
  label: string;
  /** null 을 돌려주면 뺀다. */
  source: (ctx: Omit<UnifiedHistoryGroupContext, "group" | "rows">) => UnifiedHistorySourceSpec | null;
};

/** 「히스토리」 탭 하나로 합칠 때 앱이 바꿔 끼우는 설정. */
export type UnifiedHistoryConfig = {
  /** 분야 묶음 키별로 연결부를 바꿔 끼운다. null 을 돌려주면 그 분야는 통합 히스토리에서 뺀다. */
  sources?: Record<string, (ctx: UnifiedHistoryGroupContext) => UnifiedHistorySourceSpec | null>;
  /** 분야 묶음이 아닌 기록 — 분야들 뒤에 준 순서대로 붙는다. 안 주면 예전과 같다. */
  extraSources?: UnifiedHistoryExtraSource[];
  /** 이 앱에서는 보기만 하는 분야 묶음 키 — 연결부의 writable 을 거짓으로 덮는다. */
  readOnlyGroups?: string[];
  /** 새 글의 출처 값. 기본 "erp". */
  ownSource?: string;
  /** 다른 앱 글 딱지. 기본 { label: "HIVE", isForeign: (s) => s === "hive" }. */
  sourceBadge?: { label: string; isForeign: (source?: string) => boolean };
  /** 쓸 수 없는 분야 단추를 볼 때 안내(UnifiedHistoryTab 의 foreignWriteHint 와 같은 꼴). */
  foreignWriteHint?: (filterDomain: string, composeDomain: string) => React.ReactNode;
  /** 기록 본문 아래에 앱이 붙이는 줄(UnifiedHistoryTab 의 itemFooter 와 같은 꼴). 안 주면 예전과 같다. */
  itemFooter?: (item: MergedHistoryItem) => React.ReactNode;
  /** 아래 작성칸을 「기록 추가」 한 줄로 접고 펼 수 있게 한다. 안 주면 예전처럼 늘 펼쳐져 있다. */
  collapsibleComposer?: boolean;
};

export interface UnifiedDetailAdapter {
  appName: "ERP" | "HIVE" | "ILLUA";
  ownDomain: string;    // ERP: "tax-amendment"
  /** 자기 주력 분야 칸 정의 목록 — ERP: COLUMNS(tax-amendment). 기본정보 칸 구성·키 충돌검사에 사용. */
  ownColumns: ColumnDef[];
  /** 조건별 수식(차수카드) UI 켜기 — ERP만 true. 미설정(하이브·일루아)이면 조건 UI 안 보임. */
  enableConditionalFormula?: boolean;
  /** 조건부 수식 기준 칸(기본정보, 색 enrich)을 칸 "정의"에서 만든다. ERP만 제공. 미제공이면 행 기반 폴백. */
  conditionFieldOptionsFor?: (
    defs: Array<{ key: string; label: string; type?: string; scope?: "common" | "custom"; options?: string[] }>,
  ) => Array<{ key: string; label: string; options?: Array<{ value: string; badgeClass?: string }> }>;
  configScope: string;  // ERP: "unified-collab" (탭/칸 설정 scope)
  domains: ColumnDef[] | unknown[]; // 보여줄 분야 탭 목록 — Phase 1A는 기존 DOMAIN_GROUPS 그대로
  api: UnifiedDetailApi;

  /** 저장 실패를 앱 보관함에 넘기는 통로(선택) — 없으면 예전처럼 되돌리기+경고창. */
  unsaved?: UnsavedBridge;

  // ── ERP 전용 경로 — Phase 1B-1 이전 대상 ──

  /** 차수 필드 경로 생성 — ERP: /api/tax-amendment/tiered-fields/{kind} */
  ownTieredFieldsPath: (kind: "contract" | "refund") => string;

  /** 분야 정산 API 기본 경로 — ERP: /api/unified-collab/section-settlement */
  sectionSettlementBase: string;

  /**
   * 분야(그룹)별로 숨길 하위 탭(선택). 키 = 분야 그룹 키(DomainGroup.key, 예: "labor-subsidy"),
   * 값 = 그 분야에서 안 보여 줄 하위 탭 키 목록.
   * 예) `{ "labor-subsidy": ["contract"] }` → 노무 분야에서 「계약정보」 탭 단추만 사라진다.
   * 탭 단추만 가린다 — 이미 저장된 값·자료는 지우지 않는다(다시 켜면 그대로 보인다).
   * 숨긴 탭이 열려 있던 상태면 남은 첫 탭으로 옮겨 간다.
   * 미지정(또는 빈 값·목록에 없는 분야)이면 아무것도 안 바뀐다(하이브·일루아 불변).
   */
  hiddenSubTabsByGroup?: Record<string, ReadonlyArray<"contract" | "settlement" | "refund" | "meetings">>;

  // ── Phase 1B-1c: 필드 옵션 번들 ──

  /** editors.tsx 가 필요한 옵션/색/헬퍼 번들 — FieldOptionsContext 에 주입됨 */
  fieldOptions: FieldOptionsBundle;

  // ── Phase 1B-1c: 콘텐츠 패널 컴포넌트 ──

  /** ERP 전용 패널 컴포넌트 모음 */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  components: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    SettlementInfoTab: React.ComponentType<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    MeetingsTab: React.ComponentType<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ErpFilesPanel: React.ComponentType<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    SectionSettlementTab: React.ComponentType<any>;
    /** 분야 그룹별 커스텀 편집기. 키 = DomainGroup.key. 제공 시 기본 SectionDetailPanel 대신 렌더. 미제공이면 기존 동작(하이브·일루아 불변). */
    sectionPanels?: Record<string, React.ComponentType<SectionPanelProps>>;
    /** 분야 그룹별 "패널 위에 얹는 머리 조각" — 제공 시 그 그룹 패널(기본·커스텀 모두) 위에 렌더.
     *  미제공이면 기존 동작(하이브·일루아 불변). props 는 sectionPanels 와 동일(SectionPanelProps). */
    sectionPanelHeaders?: Record<string, React.ComponentType<SectionPanelProps>>;
    /** wide(3분할) 가운데 고정 조각 — 어느 분야 탭을 골라도 가운데엔 이것만 그린다(업무 현황).
     *  지정하면 모든 분야에서 본 패널이 오른쪽 「정보」 칸으로 간다. 미지정이면 기존 동작. */
    wideCenterPanel?: React.ComponentType<SectionPanelProps>;
    /** 접힌 업무 현황 손잡이에 붙는 작은 배지(예: 진행 중 업무 수). 앱이 자료를 알므로 앱이 준다. 미지정이면 배지 없음. */
    trackRailBadge?: React.ComponentType<{ primaryRow: Record<string, unknown> }>;
    /** wide(3분할) 전용 — 그 그룹의 본 패널(차수 카드 등)을 오른쪽 「정보」 칸으로 옮긴다.
     *  값이 "right" 인 그룹은 가운데에 머리 조각(진행 업무)만 남는다. 미지정 그룹·compact 불변. */
    widePanelPlacement?: Record<string, "right">;
    /** 분야 그룹별 "3분할 오른쪽 히스토리" — wide 에서 그 그룹이 활성일 때 오른쪽 패널에 렌더.
     *  커스텀 패널(sectionPanels)을 쓰는 그룹은 히스토리 저장소가 앱 고유라 껍데기가 못 그린다 —
     *  앱이 같은 저장소를 그리는 조각을 여기로 준다. 미제공이면 기존 동작(안내문). */
    sectionHistoryPanels?: Record<string, React.ComponentType<SectionPanelProps>>;
    /** ERP 전용: 기본정보 탭 "택스봇 자동 리포트" 칸 컨트롤. 제공 시 기본정보에 그 칸이 나타남(미제공이면 칸 없음 — 하이브·일루아 불변). props: { row, entryId, onSaved? }. */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    TaxbotReportControl?: React.ComponentType<any>;
    /** 넓은 3칸 화면(layout="wide", 신규 아님)의 위쪽 탭 줄에만 붙는 앱별 탭 — 탭을 눌렀을 때만 내용을 그린다.
     *  미지정이면 아무것도 안 바뀐다(하이브·일루아 불변). compact·신규 등록 화면에는 붙지 않는다. */
    extraTopTabs?: ExtraTopTab[];
    /** 기본정보 탭 맨 위(기본정보 입력 칸 바로 위)에 앱이 그리는 상단 추가 부품 — 받는 값은 열린 행이다.
     *  미제공이거나 신규 등록 화면이면 안 그린다(기존 동작 그대로). */
    BasicInfoTopExtra?: React.ComponentType<{ row: Record<string, unknown> }>;
    /** 기본정보 탭 맨 아래(「기본정보 변경 내역」 바로 위)에 앱이 그리는 추가 부품 — 받는 값은 열린 행이다.
     *  미제공이거나 신규 등록 화면이면 안 그린다(기존 동작 그대로). */
    BasicInfoExtra?: React.ComponentType<{ row: Record<string, unknown> }>;
    /** 분야별 히스토리를 「히스토리」 탭 하나로 합친다(NO.847). 미지정이면 기존 분야별 히스토리 그대로(일루아 불변). */
    unifiedHistory?: UnifiedHistoryConfig;
  };

  /** 자기 도메인(경정청구) 파일 탭 칸 정의 목록 */
  ownFileFields: FileFieldDef[];

  /** 자기 도메인 파일 탭 기본 카테고리 키 */
  ownFileCategoryKey: string;

  /**
   * 회사 전체 파일을 모아 반환 — 기본정보 "파일" 칸(2개 미리보기 + 더보기 팝업)이 사용.
   * 앱별 저장 방식 흡수: 하이브·일루아 = row["_files"] 묶음, ERP = ownFileFields 칸별 파일 합치기.
   * detail(같은 업체의 모든 줄)은 선택 인자 — 주면 앱이 모든 줄의 파일을 합쳐 세 앱이 같은 목록을 보인다(NO.611 §5).
   * 인자 적은 옛 구현도 호환된다.
   */
  getAllFiles: (row: Record<string, unknown>, detail?: CustomerDetailLite | null) => FileMetaLite[];

  /**
   * NO.104 재작업: 기본정보 파일 칸 인라인 다운로드 통로 (선택 — 미주입 시 버튼 없음).
   * apiPath    개별 다운로드 GET (?name=&url=&entryId=&fileName=) → 파일을 "저장"으로 반환
   * allApiPath 전체 다운로드 POST { label, files:[{fileName,url,entryId}] } → ZIP 반환
   * zipLabel   ZIP 파일명(업체명). 없거나 빈값이면 "첨부파일".
   */
  fileDownload?: {
    apiPath: string;
    allApiPath: string;
    zipLabel?: (row: Record<string, unknown>) => string;
  };

  /**
   * NO.611: 기본정보 「리포트」 칸 아래의 「리포트 최신 버전으로 재생성」 통로 (선택 — 미주입 시 단추 없음).
   * load   오늘 남은 횟수·진행 중 여부·최근 기록을 읽는다(처음 그릴 때와 진행 중 5초마다).
   * start  재생성을 시작한다. 실패는 throw 대신 { ok: false, message } 로 돌려준다(status 가 있으면 함께).
   */
  reportRegenerate?: {
    load: (row: Record<string, unknown>) => Promise<ReportRegenStatus>;
    start: (
      row: Record<string, unknown>,
    ) => Promise<{ ok: true; status: ReportRegenStatus } | { ok: false; message: string; status?: ReportRegenStatus }>;
  };

  /**
   * NO.818: 「리포트」 칸 아래 「기업인증 리포트 생성」 (선택 — 미주입 시 단추 없음).
   * generate  사업자번호로 기업인증 리포트 PDF 를 만들어 해당 고객 DB 상세창 첨부 파일에 바로 올린다.
   *           실패는 throw 대신 { ok: false, message }.
   *           지금 단추(전체판)는 opts 없이, 자금 제외 단추는 { edition: "cert-only" } 로 부른다.
   * supportsCertOnly  NO.945: true 면 옆에 「인증 리포트(자금 제외) 생성」 단추를 더 그린다
   *           (정책자금·무상지원금 쪽 없이 인증 내용만 담은 판). 없으면 지금 단추 하나만.
   */
  certReport?: {
    generate: (
      row: Record<string, unknown>,
      opts?: { edition?: CertReportEdition },
    ) => Promise<{ ok: true; fileName: string } | { ok: false; message: string }>;
    supportsCertOnly?: boolean;
  };
}

/** NO.945: 기업인증 리포트 판 — full 은 정책자금·무상지원금 쪽까지 담은 지금 판, cert-only 는 자금 제외판. */
export type CertReportEdition = "full" | "cert-only";

/** 어댑터가 분야 그룹별로 주입하는 커스텀 편집기 패널의 props (components.sectionPanels 값). */
export type SectionPanelProps = {
  /** 이 그룹에 속한 분야 행들(정책·정부·무상 등). 각 행에 domain·entryId·row 가 있다. */
  rows: DomainRowLite[];
  /** 경정청구(앵커) 행 전체 — 새 계약 생성 시 고객 식별값 prefill 용. */
  primaryRow: Record<string, unknown>;
  isAdmin: boolean;
  onSaved?: () => void;
  adapter: UnifiedDetailAdapter;
  /** 조건부 수식 기준 칸(기본정보). 미설정이면 패널이 자체 계산. */
  conditionFieldOptions?: Array<{ key: string; label: string; options?: Array<{ value: string; badgeClass?: string }> }>;
  /** wide(3분할)에서 숨길 하위 탭 키 — 히스토리를 오른쪽 패널로 옮길 때 등. 미전달이면 불변. */
  hiddenSubTabs?: string[];
  /** true 면 패널 자체 하위 탭 줄을 그리지 않는다 — 오른쪽 한 줄로 끌어올렸을 때. 미전달이면 불변. */
  hideSubTabBar?: boolean;
  /** 현재 선택된 하위 탭. hideSubTabBar 일 때 UnifiedDetailView 탭 줄과 내용을 맞추려면 필요. 미전달이면 패널 내부 초기값. */
  subTab?: string;
  /** 하위 탭 변경 알림. 바깥 탭 줄과 패널 안 상태를 맞출 때. 미전달이면 불변. */
  onSubTabChange?: (t: string) => void;
  /** 업무 현황 조각의 처음 탭 키(NO.732 알림의 「사업계획서 탭 열기」). 첫 값만 정하고 이후엔 단추대로. 미전달이면 불변. */
  initialTrackTab?: string;
};
