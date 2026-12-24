// 통합 상세창 앱 어댑터 인터페이스 — Phase 1A 키스톤.
// 각 앱(ERP·하이브·일루아)이 이 인터페이스를 구현해 UnifiedDetailView에 주입한다.
// 앱마다 달라지는 API 경로/형태를 어댑터로 격리하고, 공용 UI는 어댑터 메서드만 호출한다.

import type React from "react";
import type { CustomerDetailLite, DomainRowLite } from "./lib/customer-detail";
import type { ColumnDef } from "../types/columns";
import type { UnifiedComment } from "../unified/history-core";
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

export interface UnifiedDetailApi {
  // ── 앱마다 경로/형태가 다른 것 (반드시 주입) ──

  /** 분야 현황 행 목록 로드 — ERP: GET /api/customer-360/detail */
  loadDomainRows(key: string): Promise<CustomerDetailLite | null>;

  /** 분야 현황 동기 캐시 읽기 — 즉시표시용(없으면 null). ERP: customer-detail-cache.getCachedCustomerDetail */
  getCachedDomainRows(key: string): CustomerDetailLite | null;

  /** 자기 분야 칸 1개 저장 — ERP: PATCH /api/tax-amendment/{id} */
  saveOwnField(entryId: string, key: string, value: string | number | boolean | null): Promise<void>;
  /** 비주소입력을 수락한 행으로 관리자 확인 대상을 고정한다. 전송은 기존 칸별 큐에서 수행한다. */
  captureOwnFieldSave?(row: Record<string, unknown>): UnifiedDetailApi["saveOwnField"];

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

  /** 3앱 공용 기본정보 추가 칸(공통) 읽기 — ERP에서 추가한 공통 칸 정의를 같은 공용 보관함에서 읽는다.
   *  미제공/빈 배열이면 옵셔널 체이닝으로 무시. options: 드롭다운 칸의 선택지(셀 편집기 폴백). */
  loadCommonBasicFields?(domain?: string): Promise<Array<{ key: string; label: string; type: string; options?: string[] }>>;

  /** 기본정보 추가 칸 정의 전체(공통+커스텀, 범위·선택지 포함) 읽기 — "공통 컬럼 관리" 화면용.
   *  GET /api/basic-fields/{domain}. 미구현 앱은 미제공. */
  loadBasicFieldDefs?(
    domain: string,
  ): Promise<Array<{ key: string; label: string; type: string; scope?: "common" | "custom"; options?: string[] }>>;

  /** 기본정보 칸 정의 저장(공통/커스텀 분리는 서버가 scope 로 처리) — "공통 컬럼 관리" 화면용.
   *  PUT /api/basic-fields/{domain}. 저장 성공/실패를 정직하게 반환(조용한 실패 금지). */
  saveBasicFieldDefs?(
    domain: string,
    fields: Array<Record<string, unknown>>,
  ): Promise<{ ok: boolean; error?: string }>;

  /** 섹션 보관함 읽기 — GET /api/section-store/{bizno}/{section}?kind= */
  loadSectionStore(bizno: string, section: string, kind: string): Promise<unknown>;

  /** 섹션 보관함 저장 — PUT /api/section-store/{bizno}/{section}?kind= */
  saveSectionStore(bizno: string, section: string, kind: string, data: unknown): Promise<void>;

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
export type BasicRestoreOriginal = { value: string | number | boolean | null; present: boolean };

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
    retry: () => Promise<boolean>;
    revert?: () => void;
    onDiscard?: () => void;
    basicRestore?: { original?: BasicRestoreOriginal; apply: (original: BasicRestoreOriginal) => boolean; applyToTable?: (original: BasicRestoreOriginal) => void };
  }) => void;
  resolve: (id: string) => void;
  getBasicRecovery?: (id: string) => { original?: BasicRestoreOriginal; applyToTable?: (original: BasicRestoreOriginal) => void } | undefined;
  beginBasicEdit?: (id: string, onSuperseded: () => void) => { isCurrent: () => boolean; release: () => void };
  runBasicWrite?: <T>(id: string, task: () => Promise<T>) => Promise<T>;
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
   * 탭 자리(ERP 갈래와 같은 모양). { afterDomain } 이면 그 키의 분야 탭 바로 뒤 — 그 분야가 화면에 없으면(숨김) 분야 탭 맨 앞.
   * 그 밖에는(안 주거나 "afterDomains") 이 갈래는 늘 분야 탭들 뒤에 그린다.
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
};

export interface UnifiedDetailAdapter {
  appName: "ERP" | "HIVE" | "ILLUA";
  ownDomain: string;    // ERP: "tax-amendment"
  /** 자기 주력 분야 칸 정의 목록 — ERP: COLUMNS(tax-amendment). 기본정보 칸 구성·키 충돌검사에 사용. */
  ownColumns: ColumnDef[];
  configScope: string;  // ERP: "unified-collab" (탭/칸 설정 scope)
  domains: ColumnDef[] | unknown[]; // 보여줄 분야 탭 목록 — Phase 1A는 기존 DOMAIN_GROUPS 그대로
  /**
   * 이 앱에서 늘 숨기는 분야 탭 키(선택) — 하이브: 노무·기업인증·특허(NO.771, 서버도 그 분야 저장을 막는다).
   * 위쪽 탭·탭 편집·기본정보 「전체 영역 현황」 표 어디에도 나오지 않고, 「보임」·「초기화」로도 되살아나지 않는다.
   * 3앱 공통 순서·이름은 건드리지 않는다(순서를 바꿔도 그 분야는 제자리). 넘기지 않으면 동작이 예전과 같다.
   */
  lockedHiddenTabs?: readonly string[];
  api: UnifiedDetailApi;

  /** 저장 실패를 앱 보관함에 넘기는 통로(선택) — 없으면 예전처럼 되돌리기+경고창. */
  unsaved?: UnsavedBridge;

  // ── ERP 전용 경로 — Phase 1B-1 이전 대상 ──

  /** 차수 필드 경로 생성 — ERP: /api/tax-amendment/tiered-fields/{kind} */
  ownTieredFieldsPath: (kind: "contract" | "refund") => string;

  /** 분야 정산 API 기본 경로 — ERP: /api/unified-collab/section-settlement */
  sectionSettlementBase: string;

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
    /** 분야 그룹별 커스텀 편집기. 키 = DomainGroup.key. 제공 시 기본 SectionDetailPanel 대신 렌더(미제공이면 기존 동작). */
    sectionPanels?: Record<string, React.ComponentType<SectionPanelProps>>;
    /** 상세창 탭 바 바로 아래에 좌우 끝까지 고정으로 그리는 풀폭 바(스크롤·탭 전환 무관 상단 고정). 미제공이거나 신규 등록이면 안 그림. */
    ModalSubHeader?: React.ComponentType<{ row: Record<string, unknown> }>;
    /** 기본정보 탭 맨 위(기본정보 입력 칸 바로 위)에 앱이 그리는 상단 추가 부품 — 받는 값은 열린 행. 미제공이거나 신규 등록이면 안 그림. */
    BasicInfoTopExtra?: React.ComponentType<{ row: Record<string, unknown> }>;
    /** 기본정보 탭 맨 아래(「기본정보 변경 내역」 바로 위)에 앱이 그리는 추가 부품 — 받는 값은 열린 행. 미제공이면 안 그림(하이브: 담당 팀장 변경 기록 NO.663). */
    BasicInfoExtra?: React.ComponentType<{ row: Record<string, unknown> }>;
    /** 분야별 히스토리를 「히스토리」 탭 하나로 합친다(NO.847). 미지정이면 기존 분야별 히스토리 그대로(일루아 불변). */
    unifiedHistory?: UnifiedHistoryConfig;
    /** 위쪽 탭 줄의 분야 탭들 뒤(「＋ 새 분야」 앞)에 붙는 앱별 탭 — 탭을 눌렀을 때만 내용을 그린다.
     *  켜진 동안 본문은 그 내용만이다(ModalSubHeader·분야 본문 없음). 미지정이면 아무것도 안 바뀐다. 신규 등록 화면에는 붙지 않는다. */
    extraTopTabs?: ExtraTopTab[];
  };

  /** 자기 도메인(경정청구) 파일 탭 칸 정의 목록 */
  ownFileFields: FileFieldDef[];

  /** 자기 도메인 파일 탭 기본 카테고리 키 */
  ownFileCategoryKey: string;

  /**
   * (선택) 표 컬럼에 file타입 칸이 없는 앱(일루아)이 기본정보에 파일칸을 항상 띄우게 하는 합성 칸 선언.
   * 선언하면 UnifiedDetailView 가 기본정보에 아직 file타입 필드가 없을 때 합성 "리포트" 파일칸을 보충한다.
   * ERP·하이브는 실제 file타입 칸을 보유 → 미선언(undefined)으로 두면 동작 무변화.
   */
  basicReportField?: { key: string; label?: string };

  /**
   * 회사 전체 파일을 모아 반환 — 기본정보 "파일" 칸(2개 미리보기 + 더보기 팝업)이 사용.
   * 앱별 저장 방식 흡수: 하이브·일루아 = row["_files"] 묶음, ERP = ownFileFields 칸별 파일 합치기.
   * detail(분야행 전체)은 선택 인자 — 일루아처럼 파일이 분야별 행에 흩어진 앱이 전 분야 _files 를 합산할 때 사용.
   * ERP·하이브 구현은 detail 을 무시(인자 적은 함수도 호환).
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
   * 기본정보 파일 칸에서 파일을 열 때 호출(선택). 앱이 만료된 노션 임시링크를 자동 갱신해 안전하게 연다.
   * 없으면 BasicFilesField 가 기본 동작(주소를 새 창으로 직접 열기). ERP·일루아는 미주입 → 기존 동작 유지.
   */
  onOpenFile?: (file: FileMetaLite, entryId: string) => void;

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
  /** 앵커 행 전체 — 새 계약 생성 시 고객 식별값 prefill 용. */
  primaryRow: Record<string, unknown>;
  isAdmin: boolean;
  onSaved?: () => void;
  adapter: UnifiedDetailAdapter;
  /** 현재 선택된 하위 탭. 바깥이 탭 줄을 그릴 때 패널 내용을 맞추려면 필요. 미전달이면 패널 내부 초기값. */
  subTab?: string;
  /** 하위 탭 변경 알림. 바깥 탭 줄과 패널 안 상태를 맞출 때. 미전달이면 불변. */
  onSubTabChange?: (t: string) => void;
  /** 숨길 하위 탭 키 — 통합 히스토리 탭을 켰을 때. 미전달이면 불변. */
  hiddenSubTabs?: string[];
};
