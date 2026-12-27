"use client";

import { basicRecoveryIdentity, matchesBasicRecoveryIdentity, beginRecoveryLifetime, endRecoveryLifetime, flushBasicRefresh, acknowledgeBasicRecovery } from "./lib/basic-recovery";

import { useEffect, useLayoutEffect, useState, useCallback, useRef, useMemo, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { type RowData, type UnifiedComment, SectionAdminMenu, DEFAULT_COLUMN_TYPE_OPTIONS, EditableTitle, DraggableFieldsSection, fetchCommonFieldsOverride, refreshCommonFieldsOverride, getCachedCommonOverride, resolveCommonFieldId, type CommonFieldOverride, fetchHiddenBasicColumns, isBasicColumnHidden, subscribeHiddenBasicColumns, timeAgo } from "../index";
import { type ColumnDef } from "../types/columns";
import {
  customerKeyFromTaxRow,
  resolveBasicFieldValue,
  type CustomerDetailLite,
  type DomainRowLite,
} from "./lib/customer-detail";
import {
  checkApiResult,
  makePersistError,
  failureReason,
  saveFailureMessage,
} from "../lib/persist-failure";
import { DetailLoadStateProvider } from "./detail-load-state";
import { DOMAIN_GROUPS, type DomainGroup } from "./lib/domain-config";
import { dotStatusOf, getStatusDotClass } from "./lib/status-dot";
import { normalizeBizno } from "./lib/secstore";
import { pickHistoryTargetGroup } from "./lib/history-target";
import { ALL_DOMAIN_FILTER } from "../unified/unified-history";
import { getAuthUserName } from "./lib/comment-history-adapter";
import {
  buildDetailHistorySources,
  DEFAULT_UNIFIED_SOURCE_BADGE,
  type DetailHistorySources,
  type OwnFieldMemory,
} from "./lib/detail-history-sources";
import { UnifiedHistoryTab } from "./UnifiedHistoryTab";
import HistoryPanel, { type HistoryPanelApi } from "./HistoryPanel";
import { FieldOptionsProvider } from "./field-options-context";
import SectionHistoryPanel from "./SectionHistoryPanel";
import { EditableFieldRow, BasicScopeBadge, type FieldEditCapture } from "./editors";
import BasicFilesField from "./BasicFilesField";
import { isReportRegenerateColumn } from "./ReportRegenerateControl";
import ReportActionsPanel from "./ReportActionsPanel";
import NewEntryReportUpload, { type DraftFile } from "./NewEntryReportUpload";
import { CommonFieldsLauncher } from "./CommonFieldsLauncher";
import { UNIFIED_TYPE_OPTIONS } from "./lib/column-type-options";
import { useFieldOrder } from "./lib/use-field-order";
import {
  BASIC_FIELD_SPECS,
  ERP_APP_BASIC_FIELDS,
  buildBasicSection,
  ensureBasicTeamFields,
  type ColumnLite,
} from "./lib/unified-sections";
import { basicFieldOptionsFromRow, isCommonBasicLabel } from "../unified/sections";
import { applyTabConfig } from "./lib/unified-tab-config";
import type { AddressEditContextV1, AddressEditObservationV1, AddressEditPreparation, AddressEditSaveResult, AddressRevisionToken, AddressSaveExecution, AddressSourceTable, AddressUnsavedAttemptOwnership, AddressUnsavedEditOwnership, AtomicAddressSaveReceipt, BasicRecord, BasicRecovery, UnifiedDetailApi, UnsavedBridge } from "./adapter-types";
import { saveFailureKindOf } from "./adapter-types";
import type { ExtraTopTab, ExtraTopTabProps, UnifiedDetailAdapter } from "./adapter-types";
import { TabRowScroller } from "./tab-row-scroller";
import { modalBoxClass, narrowPaneTabs } from "./three-pane-layout";
import { ThreePaneShell } from "./ThreePaneShell";

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────
type TopTab = "__basic__" | string; // "__basic__" = 기본정보, else = DomainGroup.key
type SubTab = "history" | "contract" | "settlement" | "refund" | "meetings" | "files"; // 경정청구 분야 하위 탭
/** 상세창 공용 하위 탭 키인지. 커스텀 패널이 돌려주는 값을 그대로 믿지 않으려고 쓴다. */
function isSubTabKey(v: string): v is SubTab {
  return v === "history" || v === "contract" || v === "settlement" || v === "refund" || v === "meetings" || v === "files";
}
// 앱이 더한 「추가 위쪽 탭」의 활성 값 — 분야 키·"__basic__" 과 겹치지 않게 접두를 붙인다(TopTab 이 string 이라 형식은 그대로).
const EXTRA_TOP_TAB_PREFIX = "__extra__:";
function extraTopTabValue(key: string): TopTab {
  return `${EXTRA_TOP_TAB_PREFIX}${key}`;
}
/** 추가 탭이 바로 뒤에 붙을 분야 키 — 자리를 분야로 정하지 않았으면 null. */
function extraTopTabDomain(tab: ExtraTopTab): string | null {
  return typeof tab.placement === "object" ? tab.placement.afterDomain : null;
}
/** 활성 값이 추가 위쪽 탭이면 그 탭의 key, 아니면 null. */
function extraTopTabKeyOf(tab: TopTab): string | null {
  return tab.startsWith(EXTRA_TOP_TAB_PREFIX) ? tab.slice(EXTRA_TOP_TAB_PREFIX.length) : null;
}
// 분야별 히스토리를 하나로 합친 「히스토리」·「파일」 위 탭의 활성 값 — 분야 키·"__basic__"·"__extra__:" 와 겹치지 않게 접두를 붙인다.
const UNIFIED_TAB_PREFIX = "__unified__:";
const UNIFIED_HISTORY_TAB = "__unified__:history";
const UNIFIED_FILES_TAB = "__unified__:files";
// 합친 탭이 켜지면 분야 안의 히스토리·파일 하위 탭은 숨긴다(같은 내용이 두 곳에 나오지 않게).
const UNIFIED_HIDDEN_SUB_TABS = ["history", "files"];

/**
 * 이 분야(그룹)에서 숨길 하위 탭 키 — 어댑터 `hiddenSubTabsByGroup` 옵트인.
 * 미지정·빈 값·목록에 없는 분야면 [] (아무것도 안 바뀐다). 숨김은 탭 단추만 가리며 값은 지우지 않는다.
 */
export function groupHiddenSubTabs(
  adapter: Pick<UnifiedDetailAdapter, "hiddenSubTabsByGroup">,
  groupKey: string | null | undefined,
): string[] {
  if (!groupKey) return [];
  const hidden = adapter.hiddenSubTabsByGroup?.[groupKey];
  return hidden && hidden.length > 0 ? [...hidden] : [];
}

/**
 * 3분할 오른쪽 줄 하위 탭 목록에서 숨길 키를 뺀다. 숨길 것이 없으면 받은 목록 그대로(같은 참조)를 돌려준다.
 */
export function filterRightSubTabs<T extends { key: string }>(
  tabs: ReadonlyArray<T>,
  hidden: ReadonlyArray<string>,
): ReadonlyArray<T> {
  return hidden.length > 0 ? tabs.filter((t) => !hidden.includes(t.key)) : tabs;
}

// saveOwnField 콜백 타입 — 내부 컴포넌트들이 공유
type SaveOwnFieldFn = UnifiedDetailApi["saveOwnField"];

const ADDRESS_FIELD_ID = "사업장주소지";
const ADDRESS_FIELD_KEYS = BASIC_FIELD_SPECS.find((spec) => spec.label === ADDRESS_FIELD_ID)?.keys ?? [];
function addressFieldFromRecord(record: unknown): BasicRecord["fields"][string] | null {
  if (!record || typeof record !== "object" || Array.isArray(record)) return null;
  const { fields, log } = record as Partial<BasicRecord>;
  if (!fields || typeof fields !== "object" || Array.isArray(fields) || !Array.isArray(log)
    || !Object.prototype.hasOwnProperty.call(fields, ADDRESS_FIELD_ID)) return null;
  const field = fields[ADDRESS_FIELD_ID];
  return field && typeof field === "object" && !Array.isArray(field) && typeof field.value === "string"
    && typeof field.updatedAt === "string" && typeof field.updatedByApp === "string"
    && typeof field.updatedByUser === "string" ? field : null;
}
function mergeAddressRecord(previous: BasicRecord | null, record: BasicRecord): BasicRecord {
  const seen = new Set<string>();
  const addressLog = record.log.filter((entry) => entry && entry.fieldId === ADDRESS_FIELD_ID
    && typeof entry.app === "string" && typeof entry.user === "string" && typeof entry.at === "string");
  const log = [...addressLog, ...previous?.log ?? []].filter((entry) => {
    if (entry.fieldId !== ADDRESS_FIELD_ID) return true;
    const id = JSON.stringify([entry.fieldId, entry.from, entry.to, entry.app, entry.user, entry.at]);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  return { fields: { ...previous?.fields, [ADDRESS_FIELD_ID]: { ...record.fields[ADDRESS_FIELD_ID] } }, log };
}
function preserveAddressRecord(previous: BasicRecord | null, record: BasicRecord): BasicRecord {
  const fields = { ...record.fields };
  delete fields[ADDRESS_FIELD_ID];
  if (previous?.fields[ADDRESS_FIELD_ID]) fields[ADDRESS_FIELD_ID] = previous.fields[ADDRESS_FIELD_ID];
  return { fields, log: [
    ...previous?.log.filter((entry) => entry.fieldId === ADDRESS_FIELD_ID) ?? [],
    ...record.log.filter((entry) => entry.fieldId !== ADDRESS_FIELD_ID),
  ] };
}
function matchesAddressReceipt(receipt: unknown, target: {
  entryId: string; key: string; fieldId: string; bizno: string; value: string;
}): receipt is AtomicAddressSaveReceipt {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return false;
  const r = receipt as Partial<AtomicAddressSaveReceipt>;
  return r.kind === "atomic-address" && r.version === 1 && r.entryId === target.entryId
    && ADDRESS_FIELD_KEYS.includes(target.key) && target.fieldId === ADDRESS_FIELD_ID
    && typeof r.sourceFieldKey === "string" && (ADDRESS_FIELD_KEYS.includes(r.sourceFieldKey) || r.sourceFieldKey === "businessAddress")
    && !!target.bizno && r.bizno === target.bizno && r.fieldId === ADDRESS_FIELD_ID
    && r.value === target.value && addressFieldFromRecord(r.record)?.value === target.value;
}

// 주소 capability의 wire 경계만 검사한다. 현재 권한과 CAS는 매 저장마다 서버가 확인한다.
const ADDRESS_SOURCE_TABLES: readonly AddressSourceTable[] = [
  "TaxAmendmentEntry", "PolicyFundEntry", "LaborSubsidyEntry",
  "FreeSubsidyEntry", "CertEntry", "PatentEntry",
];
const ADDRESS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$(?![\s\S])/i;
function addressObject(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    && Reflect.ownKeys(value).length === keys.length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}
function cloneAddressToken(value: unknown): AddressRevisionToken | null {
  if (addressObject(value, ["kind"]) && value.kind === "baseline") return Object.freeze({ kind: "baseline" });
  if (addressObject(value, ["kind", "uuid"]) && value.kind === "revision"
    && typeof value.uuid === "string" && ADDRESS_UUID.test(value.uuid)) {
    return Object.freeze({ kind: "revision", uuid: value.uuid.toLowerCase() });
  }
  return null;
}
function cloneAddressObservation(value: unknown): AddressEditObservationV1 | null {
  if (!addressObject(value, ["version", "generation", "source", "canonical"])
    || value.version !== 1 || typeof value.generation !== "string" || !ADDRESS_UUID.test(value.generation)
    || !addressObject(value.source, ["identity", "exists", "token"])
    || !addressObject(value.canonical, ["identity", "exists", "token"])) return null;
  const { source, canonical } = value;
  if (!addressObject(source.identity, ["kind", "table", "id"])
    || source.identity.kind !== "source" || typeof source.identity.table !== "string"
    || !ADDRESS_SOURCE_TABLES.includes(source.identity.table as AddressSourceTable)
    || typeof source.identity.id !== "string" || !source.identity.id.trim() || source.identity.id.includes("\u0000")
    || !addressObject(canonical.identity, ["kind", "key"]) || canonical.identity.kind !== "canonical"
    || typeof canonical.identity.key !== "string" || !/^secstore:[0-9]{8,13}:basic$(?![\s\S])/.test(canonical.identity.key)
    || typeof source.exists !== "boolean" || typeof canonical.exists !== "boolean") return null;
  const sourceToken = cloneAddressToken(source.token);
  const canonicalToken = cloneAddressToken(canonical.token);
  if (!sourceToken || !canonicalToken) return null;
  return Object.freeze({
    version: 1, generation: value.generation.toLowerCase(),
    source: Object.freeze({
      identity: Object.freeze({ kind: "source", table: source.identity.table as AddressSourceTable, id: source.identity.id }),
      exists: source.exists, token: sourceToken,
    }),
    canonical: Object.freeze({
      identity: Object.freeze({ kind: "canonical", key: canonical.identity.key }),
      exists: canonical.exists, token: canonicalToken,
    }),
  });
}
function cloneAddressPreparation(value: unknown, target: {
  entryId: string; key: string; bizno: string;
}): AddressEditPreparation | null {
  if (!addressObject(value, ["value", "editContext"]) || (value.value !== null && typeof value.value !== "string")
    || !addressObject(value.editContext, ["version", "entryId", "sourceFieldKey", "bizno", "observation"])) return null;
  const context = value.editContext;
  const observation = cloneAddressObservation(context.observation);
  if (context.version !== 1 || !target.entryId.trim() || target.entryId.includes("\u0000")
    || context.entryId !== target.entryId || context.sourceFieldKey !== target.key
    || !ADDRESS_FIELD_KEYS.includes(target.key) || !/^[0-9]{8,13}$(?![\s\S])/.test(target.bizno)
    || context.bizno !== target.bizno || !observation || !observation.source.exists
    || observation.source.identity.id !== target.entryId
    || observation.canonical.identity.key !== `secstore:${target.bizno}:basic`) return null;
  return Object.freeze({ value: value.value as string | null, editContext: Object.freeze({
    version: 1, entryId: target.entryId, sourceFieldKey: target.key, bizno: target.bizno, observation,
  }) });
}
type AddressCaptureOwnership = Readonly<{
  bridge: UnsavedBridge | undefined; id: string | undefined; edit: AddressUnsavedEditOwnership | null;
}>;
function addressOwnershipCurrent(handle: { isCurrent: () => boolean }): boolean {
  try { return handle.isCurrent() === true; } catch { return false; }
}
// 원본 핸들의 메서드까지 지금 고정한다. 이후 props나 핸들 객체 변경으로 시도를 재배정하지 않는다.
function freezeAddressAttemptOwnership(value: unknown): AddressUnsavedAttemptOwnership | null {
  if (!value || typeof value !== "object" || !("isCurrent" in value) || !("report" in value) || !("resolve" in value)) return null;
  const { isCurrent, report, resolve } = value;
  const beginRetry = "beginRetry" in value ? value.beginRetry : undefined;
  if (typeof isCurrent !== "function" || typeof report !== "function" || typeof resolve !== "function"
    || (beginRetry !== undefined && typeof beginRetry !== "function")) return null;
  const handle: AddressUnsavedAttemptOwnership = Object.freeze({
    isCurrent: () => isCurrent.call(value) === true,
    report: (entry: Parameters<UnsavedBridge["report"]>[0]) => report.call(value, entry) === true,
    resolve: () => resolve.call(value) === true,
    ...(beginRetry ? { beginRetry: () => freezeAddressAttemptOwnership(beginRetry.call(value)) } : {}),
  });
  return addressOwnershipCurrent(handle) ? handle : null;
}
function freezeAddressEditOwnership(value: unknown): AddressUnsavedEditOwnership | null {
  if (!value || typeof value !== "object" || !("isCurrent" in value) || !("beginAttempt" in value) || !("cancelUnused" in value)) return null;
  const { isCurrent, beginAttempt, cancelUnused } = value;
  if (typeof isCurrent !== "function" || typeof beginAttempt !== "function" || typeof cancelUnused !== "function") return null;
  return Object.freeze({
    isCurrent: () => isCurrent.call(value) === true,
    beginAttempt: () => freezeAddressAttemptOwnership(beginAttempt.call(value)),
    cancelUnused: () => cancelUnused.call(value) === true,
  });
}
function matchesPreparedAddressReceipt(receipt: unknown, target: {
  entryId: string; key: string; fieldId: string; bizno: string; value: string; context: AddressEditContextV1;
}): receipt is AtomicAddressSaveReceipt {
  if (!matchesAddressReceipt(receipt, target)) return false;
  const actual = cloneAddressObservation(receipt.observation);
  const expected = target.context.observation;
  const nativeKey = target.context.sourceFieldKey === "52사업장주소지"
    ? ({ PolicyFundEntry: "27주소지", LaborSubsidyEntry: "사업장 주소지", FreeSubsidyEntry: "businessAddress" } as Partial<Record<AddressSourceTable, string>>)[expected.source.identity.table] ?? target.context.sourceFieldKey
    : target.context.sourceFieldKey;
  return receipt.sourceFieldKey === nativeKey && !!actual
    && actual.generation === expected.generation && actual.source.exists && actual.canonical.exists
    && actual.source.identity.table === expected.source.identity.table && actual.source.identity.id === expected.source.identity.id
    && actual.canonical.identity.key === expected.canonical.identity.key
    && (["source", "canonical"] as const).every((part) => {
      const before = expected[part], after = actual[part];
      if (before.token.kind === "revision" && after.token.kind !== "revision") return false;
      return before.exists === after.exists || (after.token.kind === "revision"
        && (before.token.kind !== "revision" || before.token.uuid !== after.token.uuid));
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// 기본정보 비주소 칸 — 입력 의도 소유권 · 칸별 저장 순서 · 새 row 병합
//   · 의도(intent): 칸마다 "가장 최근 입력"을 하나 두고, 끝나지 않은 칸은 새 row 가 덮지 못한다.
//     주소의 generation 과 별개다(주소 칸은 이 경로를 쓰지 않는다).
//   · 순서: 같은 회사(entryId)·같은 칸의 저장은 행 저장 → 공용 보관함 기록까지 한 줄로 끝낸 뒤 다음 입력을 보낸다.
//     다른 칸은 병렬. 줄은 모듈 전체에서 하나라 닫았다 다시 연 상세창도 옛 요청을 앞지르지 못한다.
// ─────────────────────────────────────────────────────────────────────────────
type BasicFieldValue = string | number | boolean | null;
type BasicFieldOriginal = { value: BasicFieldValue; present: boolean };
type BasicFieldEdit = {
  /** 가장 최근 입력을 가리키는 표. 더 오래된 입력의 성공·실패·재시도·되돌리기는 화면에 닿지 않는다. */
  latest: object;
  /** 저장 중이거나 실패 보관함에 담긴 동안 true — 이 동안 새 row 가 이 칸을 덮지 않는다. */
  open: boolean;
  /** 표·상세가 공유하는 복원 객체. 실제 ACK만 original을 갱신한다. */
  recovery: BasicRecovery;
};

// 화면을 닫아도 앱 막대에 남은 실패는 복구할 수 있다. 새 입력은 같은 회사·칸의 옛 복구를 영구 취소한다.
// 진행 중인 입력·현재 실패만 남기고 성공·영구 실패·되돌림이 끝나면 지운다. owner는 UI 수명만 관리한다.
// edit 는 닫았다 다시 연 창이 아직 끝나지 않은 앞 입력의 묶음(확정값·되돌림 기준)을 이어받는 데 쓴다.
type BasicFieldIntent = { valid: boolean; identity: string; edit?: BasicFieldEdit; cancel?: () => void };
const basicFieldIntents = new Map<string, BasicFieldIntent>();
// 진행 중 객체에만 고객 식별을 붙인다. 같은 행 번호가 다른 고객을 가리키면 복원값을 넘기지 않는다.
const basicFieldTails = new Map<string, Promise<void>>();
// start 는 행 저장까지 끝낸 뒤 결과(value)와 "그 뒤에 남은 일"(stored: 공용 보관함 기록)을 돌려준다.
// 호출자는 value 만 기다리고, 다음 입력은 stored 까지 끝난 뒤에 출발한다. 끝난 꼬리는 지운다.
function runBasicFieldSequence<T>(
  entryId: string, fieldKey: string, start: () => Promise<{ value: T; stored: Promise<void> }>,
  host?: (task: () => Promise<void>) => Promise<void>,
): Promise<T> {
  let resolveRow!: (value: T) => void;
  let rejectRow!: (error: unknown) => void;
  const rowDone = new Promise<T>((resolve, reject) => { resolveRow = resolve; rejectRow = reject; });
  // host는 행과 공용 기록 전체를 기다린다. 최초 호출자만 행 결과를 먼저 받는다.
  const task = async () => {
    try {
      const done = await start();
      resolveRow(done.value);
      await done.stored;
    } catch (error) { rejectRow(error); throw error; }
  };
  if (host) {
    try { void host(task).catch(rejectRow); } catch (error) { rejectRow(error); }
    return rowDone;
  }
  const id = JSON.stringify([entryId, fieldKey]);
  const previous = basicFieldTails.get(id);
  const step = previous ? previous.then(task) : task();
  const tail: Promise<void> = step.then(() => {}, () => {}).then(() => {
    if (basicFieldTails.get(id) === tail) basicFieldTails.delete(id);
  });
  basicFieldTails.set(id, tail);
  return rowDone;
}

// 경정청구 패널이 지키는 칸 하나 — 끝나지 않은 저장(입력 순서)과 첫 저장 직전 값(성공한 저장이 있으면 그 값).
type FieldHold = { pending: Array<{ value: unknown }>; base: unknown };

// 행 값은 JSON 이라 글자·숫자·불리언·null·배열·일반 객체만 구조로 비교한다(그 밖의 객체는 같은 참조일 때만 같다고 본다).
function sameFieldValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const proto = Object.getPrototypeOf(a);
  if (proto !== Object.getPrototypeOf(b) || (proto !== Object.prototype && proto !== Array.prototype && proto !== null)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every((key) => Object.prototype.hasOwnProperty.call(right, key) && sameFieldValue(left[key], right[key]));
}

// 같은 회사의 새 row: 이전 전달값 → 새 전달값에서 실제 달라진 칸만 현재 입력에 반영한다.
// false·null·삭제도 실제 값이라 truthiness 로 거르지 않는다. keep(저장 중인 칸)은 현재 입력을 지킨다.
function mergeIncomingRow(
  current: Record<string, unknown>, previous: Record<string, unknown>,
  incoming: Record<string, unknown>, keep: ReadonlySet<string>,
): Record<string, unknown> {
  let next = current;
  for (const key of new Set([...Object.keys(previous), ...Object.keys(incoming)])) {
    if (keep.has(key) || sameFieldValue(previous[key], incoming[key])) continue;
    if (next === current) next = { ...current };
    if (Object.prototype.hasOwnProperty.call(incoming, key)) next[key] = incoming[key];
    else delete next[key];
  }
  return next;
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: 그룹에 속한 영역 행 목록 (데이터 있는 것만)
// ─────────────────────────────────────────────────────────────────────────────
function rowsOfGroup(detail: CustomerDetailLite | null, group: DomainGroup): DomainRowLite[] {
  if (!detail || !Array.isArray(detail.domainRows)) return [];
  return group.domains
    .map((d) => detail.domainRows.find((r) => r.domain === d))
    .filter((r): r is DomainRowLite => Boolean(r));
}

// 합친 그룹의 대표 값 — 데이터 있는 첫 영역 기준
function firstNonEmpty(rows: DomainRowLite[], pick: (r: DomainRowLite) => string | null | undefined): string | null {
  for (const r of rows) {
    const v = pick(r);
    if (v && String(v).trim()) return String(v).trim();
  }
  return null;
}

// 핵심 날짜(최선) — 행 값 중 날짜로 보이는 칸 하나를 고른다(없으면 등록일시, 그것도 없으면 null)
const KEY_DATE_HINT = /(날짜|일자|일시|계약일|접수일|완료일|신청일|등록일|date)/i;
function pickKeyDate(row: Record<string, unknown> | undefined | null): string | null {
  if (!row) return null;
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith("_")) continue;
    if (typeof v === "string" && v.trim() && KEY_DATE_HINT.test(k)) return v;
  }
  const ct = row["_createdTime"];
  return typeof ct === "string" && ct ? ct : null;
}

// 날짜 문자열 보기 좋게
function fmtDate(s: string | null): string {
  if (!s) return "—";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}.${m[2]}.${m[3]}`;
  return s.slice(0, 10);
}

// wide 헤더 칩 — 비어 있지 않은 글자·숫자만. 객체·불리언은 칩으로 못 그린다("[object Object]" 방지).
function formatHeaderChip(value: unknown): string | null {
  const one = (v: unknown): string | null => {
    if (typeof v === "string") return v.trim() || null;
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    return null;
  };
  if (Array.isArray(value)) {
    const parts = value.map(one).filter((s): s is string => Boolean(s));
    return parts.length > 0 ? parts.join(", ") : null;
  }
  return one(value);
}

function WideEmptyNote({ text }: { text: string }) {
  return (
    <div className="flex flex-1 items-center justify-center px-3 text-center text-[12px] text-wedly-muted">
      {text}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// StatusDot — 상태별 색점 (하이브 UnifiedView.tsx StatusDot 과 동일)
// ─────────────────────────────────────────────────────────────────────────────
// title 을 주면 마우스를 올렸을 때 그 글자(진행상태)를 보여 준다 — 점 색 글자(dotStatus)와 따로(42c7 12/15).
function StatusDot({ status, title }: { status: string | null | undefined; title?: string | null }) {
  const cls = getStatusDotClass(status ?? null);
  return <span className={`w-2 h-2 rounded-full inline-block flex-shrink-0 ${cls}`} title={(title === undefined ? status : title) ?? undefined} />;
}

/** 추가 위쪽 탭의 색점 — 앱이 준 훅을 이 조각 안에서 부른다(탭마다·업체마다 따로). */
function ExtraTopTabDotView({ useDot, ...props }: ExtraTopTabProps & { useDot: NonNullable<ExtraTopTab["useDot"]> }) {
  return <StatusDot {...useDot(props)} />;
}

// ─────────────────────────────────────────────────────────────────────────────
// Loading spinner
// ─────────────────────────────────────────────────────────────────────────────
function Spinner() {
  return (
    <div className="flex items-center justify-center py-16 gap-2 text-[13px] text-wedly-muted">
      <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeOpacity="0.25" />
        <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>
      불러오는 중...
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TaxAmendmentPanel — 경정청구 편집 패널 (하이브 순서: 히스토리·정산정보·미팅정보·파일 + 기본정보편집)
// ─────────────────────────────────────────────────────────────────────────────
function TaxAmendmentPanel({
  domainRow,
  subTab,
  onSubTabChange,
  onSaved,
  isAdmin = false,
  saveOwnField,
  loadColumnConfig,
  saveColumnConfig,
  loadTabConfig,
  saveTabConfig,
  historyApi,
  ownTieredFieldsPath,
  adapter,
  hiddenSubTabs,
  hideSubTabBar,
}: {
  domainRow: DomainRowLite;
  subTab: SubTab;
  onSubTabChange: (t: SubTab) => void;
  onSaved?: () => void;
  isAdmin?: boolean;
  saveOwnField: SaveOwnFieldFn;
  loadColumnConfig: () => Promise<unknown>;
  saveColumnConfig: (cfg: unknown) => Promise<void>;
  loadTabConfig: () => Promise<unknown>;
  saveTabConfig: (cfg: unknown) => Promise<void>;
  historyApi: HistoryPanelApi;
  ownTieredFieldsPath: (kind: "contract" | "refund") => string;
  adapter: UnifiedDetailAdapter;
  hiddenSubTabs?: string[];
  hideSubTabBar?: boolean;
}) {
  const { SettlementInfoTab, MeetingsTab } = adapter.components;
  const [localRow, setLocalRow] = useState<Record<string, unknown>>(() => ({ ...domainRow.row }));
  const entryId = domainRow.entryId;

  // 저장 뒤 조용히 다시 읽은 행(서버가 다시 계산한 배분 등)을 화면 값에 맞춘다 — 전에는 처음 받은 행만 복사해
  // 새로고침해야 배분이 바뀌었다(2026-11-11 정산 요청 2 QA). 이전 서버 행 → 새 서버 행에서 실제 달라진 칸만 반영한다.
  // 저장 중이거나 잠깐 실패로 보관 중인 칸(heldKeys)은 입력을 지키고, 그동안 서버가 바꾼 칸(skippedKeys)은
  // 풀린 뒤 다음 서버 행에서 반드시 받는다.
  const serverRowRef = useRef({ entryId, row: domainRow.row });
  // 칸마다 아직 끝나지 않은 저장(입력 순서)과 첫 저장 직전 화면 값(base). 같은 칸 저장이 겹쳤다가 모두 거절되면
  // base 로 돌아간다 — 마지막 저장의 "입력 전 값"은 저장 안 된 앞 입력일 수 있다(2026-11-11 독립 리뷰 P3).
  const heldKeysRef = useRef(new Map<string, FieldHold>());
  const skippedKeysRef = useRef(new Set<string>());
  useEffect(() => {
    const seen = serverRowRef.current;
    const incoming = domainRow.row;
    if (seen.row === incoming && seen.entryId === domainRow.entryId) return;
    serverRowRef.current = { entryId: domainRow.entryId, row: incoming };
    if (seen.entryId !== domainRow.entryId) {
      heldKeysRef.current = new Map();
      skippedKeysRef.current = new Set();
      setLocalRow({ ...incoming });
      return;
    }
    const held = new Set(heldKeysRef.current.keys());
    const skipped = skippedKeysRef.current;
    const force: string[] = [];
    for (const key of skipped) if (!held.has(key)) force.push(key);
    for (const key of force) skipped.delete(key);
    for (const key of held) if (!sameFieldValue(seen.row[key], incoming[key])) skipped.add(key);
    setLocalRow((current) => {
      let next = mergeIncomingRow(current, seen.row, incoming, held);
      for (const key of force) {
        if (sameFieldValue(next[key], incoming[key])) continue;
        if (next === current) next = { ...current };
        if (Object.prototype.hasOwnProperty.call(incoming, key)) next[key] = incoming[key];
        else delete next[key];
      }
      return next;
    });
  }, [domainRow.entryId, domainRow.row]);

  // 세부 섹션(차수 나눠 관리) 목록 — 어댑터 loadColumnConfig 경유로 불러온다.
  const [subSections, setSubSections] = useState<Record<string, Array<{ id: string; label: string }>>>({});
  useEffect(() => {
    let cancelled = false;
    loadColumnConfig()
      .then((j) => {
        if (cancelled) return;
        const ds = (j as { data?: { detailSubSections?: unknown } })?.data?.detailSubSections;
        if (ds && typeof ds === "object" && !Array.isArray(ds)) {
          setSubSections(ds as Record<string, Array<{ id: string; label: string }>>);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [loadColumnConfig]);

  const handleUpdateSubSections = useCallback(
    async (prefix: string, list: Array<{ id: string; label: string }>) => {
      const next = { ...subSections, [prefix]: list };
      setSubSections(next);
      try {
        await saveColumnConfig({ detailSubSections: next });
      } catch {
        // 저장 실패해도 화면은 유지 — 다음 열람 때 서버 값으로 정렬됨
      }
    },
    [subSections, saveColumnConfig],
  );

  const handleUpdate = useCallback(
    async (key: string, newVal: string | number | boolean | null) => {
      setLocalRow((r) => ({ ...r, [key]: newVal }));
      // 이 저장이 끝나거나 되돌릴 때까지 다시 읽은 서버 행이 이 칸을 덮지 않게 지킨다(한 번만 푼다).
      const held = heldKeysRef.current;
      const hold = held.get(key) ?? { pending: [], base: localRow[key] };
      const mine = { value: newVal as unknown };
      hold.pending.push(mine);
      held.set(key, hold);
      let holding = true;
      const letGo = () => {
        if (!holding) return;
        holding = false;
        const at = hold.pending.indexOf(mine);
        if (at >= 0) hold.pending.splice(at, 1);
        if (hold.pending.length === 0 && held.get(key) === hold) held.delete(key);
      };
      // 저장이 서버에 들어갔다 — 겹친 다른 저장이 뒤에 거절되면 이 값으로 돌아간다.
      const settled = () => {
        hold.base = newVal;
        letGo();
      };
      // 되돌리기 — 같은 칸의 다른 저장이 남았으면 그중 가장 나중 입력을, 다 풀렸으면 지키는 동안 서버가 바꾼
      // 최신 서버 값이나 첫 저장 직전 값을 보인다.
      const revert = () => {
        letGo();
        if (held !== heldKeysRef.current) return; // 다른 항목으로 바뀐 뒤의 늦은 되돌리기
        const rest = held.get(key)?.pending ?? [];
        if (rest.length > 0) {
          const newest = rest[rest.length - 1].value;
          setLocalRow((r) => ({ ...r, [key]: newest }));
          return;
        }
        const latest = skippedKeysRef.current.delete(key);
        const server = serverRowRef.current.row;
        setLocalRow((r) => ({ ...r, [key]: latest ? server[key] : hold.base }));
      };
      try {
        await saveOwnField(entryId, key, newVal);
        settled();
        adapter.unsaved?.resolve(adapter.unsaved.makeId(adapter.unsaved.scope, entryId, key));
        onSaved?.();
      } catch (e) {
        // 서버가 준 사유를 그대로 보여준다 — 일반 문구로 뭉개지 않는다.
        const m = e instanceof Error ? e.message : "";
        const kind = saveFailureKindOf(e);
        const bridge = adapter.unsaved;
        // 잠깐 실패(배포 교체·통신 끊김)·로그인 만료면 ★값을 지우지 않는다★ — 앱의 저장 실패 막대에 담는다.
        if (bridge && kind !== "permanent") {
          const id = bridge.makeId(bridge.scope, entryId, key);
          bridge.report({
            id, scope: bridge.scope, rowId: entryId, fieldKey: key,
            rowLabel: String((localRow as Record<string, unknown>)["02상호명"] ?? "") || "이 항목",
            fieldLabel: key, value: newVal,
            error: m || `'${key}' 저장에 실패했습니다.`, kind,
            // 다시 저장이 성공하면 서버가 다시 계산한 값(배분 등)을 받도록 다시 읽는다.
            retry: async () => {
              try { await saveOwnField(entryId, key, newVal); } catch { return false; }
              settled();
              onSaved?.();
              return true;
            },
            revert,
            onCleanup: letGo,
          });
          return;
        }
        // 규칙상 저장할 수 없는 값은 다시 시도해도 소용없다 → 되돌리고 사유를 알린다.
        revert();
        alert(m || `'${key}' 저장에 실패했습니다. 다시 시도해 주세요.`);
      }
    },
    [entryId, localRow, onSaved, saveOwnField, adapter],
  );

  // 하이브 순서와 동일: 히스토리·계약정보·환불정보·미팅정보·파일
  // NO.150 — 정산정보 탭은 계약정보로 합쳐져 사라졌다(값·칸 모두 계약정보 탭 한 곳).
  // ※ SubTab 유니온의 "settlement" 는 아래 SectionDetailPanel(정부지원금·노무·기업인증·특허)이
  //   계속 쓰므로 그대로 둔다 — 경정청구 탭 목록에서만 뺀다.
  const SUB_TABS: { key: SubTab; label: string }[] = [
    { key: "history",    label: "히스토리" },
    { key: "contract",   label: "계약정보" },
    { key: "refund",     label: "환불정보" },
    { key: "meetings",   label: "미팅정보" },
  ];

  // ── "탭 편집" — 하위 탭 순서·이름 변경(관리자만, 모두에게 반영). 탭의 실제 기능·저장 위치는 그대로, 표시(순서·이름)만 바뀐다. ──
  const [subOrder, setSubOrder] = useState<string[]>([]);
  const [subLabels, setSubLabels] = useState<Record<string, string>>({});
  const [tabEditMode, setTabEditMode] = useState(false);
  useEffect(() => {
    let cancelled = false;
    loadTabConfig()
      .then((j) => {
        const d = (j as { data?: unknown })?.data;
        if (cancelled || !d || typeof d !== "object") return;
        const data = d as Record<string, unknown>;
        if (Array.isArray(data.subOrder)) {
          setSubOrder(data.subOrder.filter((k: unknown): k is string => typeof k === "string"));
        }
        if (data.subLabels && typeof data.subLabels === "object" && !Array.isArray(data.subLabels)) {
          setSubLabels(data.subLabels as Record<string, string>);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [loadTabConfig]);
  const handleSaveTabConfig = useCallback((bodyObj: Record<string, unknown>) => {
    saveTabConfig(bodyObj).catch(() => { /* 저장 실패해도 화면 유지 — 다음 열람 때 서버값으로 정렬됨 */ });
  }, [saveTabConfig]);
  // 저장된 순서·이름을 적용한 표시용 하위 탭 목록
  const orderedSubTabs = applyTabConfig(SUB_TABS, subOrder, subLabels);
  // hiddenSubTabs 미전달이면 같은 배열 참조 — compact 렌더 불변.
  const displaySubTabs = hiddenSubTabs?.length
    ? orderedSubTabs.filter((t) => !hiddenSubTabs.includes(t.key))
    : orderedSubTabs;
  // ★ 폴백은 hiddenSubTabs 를 넘긴 쪽(wide)에서만 — 미전달(compact·하이브·일루아)이면
  //   subTab 그대로다. 폴백을 무조건 걸면 "목록에 없는 subTab = 빈 본문"이던 기존 동작이
  //   "첫 탭을 렌더"로 바뀌어 스위치 안 켠 앱까지 달라진다(적대적 리뷰 지적).
  const shownSubTab: SubTab = !hiddenSubTabs?.length
    ? subTab
    : displaySubTabs.some((t) => t.key === subTab)
      ? subTab
      : ((displaySubTabs[0]?.key as SubTab | undefined) ?? subTab);
  const moveSubTab = (idx: number, dir: -1 | 1) => {
    const displayKeys = displaySubTabs.map((t) => t.key);
    const j = idx + dir;
    if (j < 0 || j >= displayKeys.length) return;
    [displayKeys[idx], displayKeys[j]] = [displayKeys[j], displayKeys[idx]];
    if (!hiddenSubTabs?.length) {
      setSubOrder(displayKeys);
      handleSaveTabConfig({ op: "order", which: "sub", order: displayKeys });
      return;
    }
    const full = orderedSubTabs.map((t) => t.key);
    let di = 0;
    const next = full.map((k) => (hiddenSubTabs.includes(k) ? k : displayKeys[di++]));
    setSubOrder(next);
    handleSaveTabConfig({ op: "order", which: "sub", order: next });
  };
  const resetTabs = () => {
    setSubOrder([]);
    setSubLabels({});
    setTabEditMode(false);
    // 하위 탭만 초기화 — 상단 분야 탭 설정은 보존(같은 row 공유).
    handleSaveTabConfig({ op: "reset", which: "sub" });
  };

  return (
    <div className="flex flex-col h-full">
      {/* 하위 탭 바 (오른쪽 한 줄로 끌어올린 경우 숨김) */}
      <div className={`items-center gap-1 px-4 py-2 border-b border-wedly-bd/60 bg-wedly-bg-gray/50 flex-shrink-0 ${hideSubTabBar ? "hidden" : "flex"}`}>
        <div className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0">
          {displaySubTabs.map(({ key, label }, i) => (
            tabEditMode && isAdmin ? (
              <div key={key} className="flex items-center gap-0.5 bg-white border border-wedly-bd rounded-full pl-1 pr-1.5 py-0.5 flex-shrink-0">
                <button type="button" onClick={() => moveSubTab(i, -1)} disabled={i === 0} title="왼쪽으로" className="px-1 text-[12px] text-wedly-muted disabled:opacity-30 hover:text-wedly-accent">◀</button>
                <input
                  value={subLabels[key] ?? label}
                  onChange={(e) => setSubLabels((prev) => ({ ...prev, [key]: e.target.value }))}
                  onBlur={(e) => {
                    const v = e.target.value.trim();
                    setSubLabels((prev) => { const nx = { ...prev }; if (v) nx[key] = v; else delete nx[key]; return nx; });
                    handleSaveTabConfig({ op: "label", which: "sub", id: key, label: v });
                  }}
                  title="이름 변경"
                  className="w-[72px] text-[13px] font-semibold text-wedly-t1 bg-transparent outline-none text-center"
                />
                <button type="button" onClick={() => moveSubTab(i, 1)} disabled={i === displaySubTabs.length - 1} title="오른쪽으로" className="px-1 text-[12px] text-wedly-muted disabled:opacity-30 hover:text-wedly-accent-ink">▶</button>
              </div>
            ) : (
              <button
                key={key}
                onClick={() => onSubTabChange(key)}
                className={`px-3 py-1.5 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors ${
                  shownSubTab === key
                    ? "bg-wedly-bg-blue text-wedly-accent-ink"
                    : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
                }`}
              >
                {label}
              </button>
            )
          ))}
        </div>
        {/* 탭 편집 — 관리자만. 순서(◀▶)·이름 변경 + 초기화. 하이브 '탭 편집'과 동일 개념. */}
        {isAdmin && (
          <div className="flex-shrink-0 flex items-center gap-1 ml-2">
            {tabEditMode && (
              <button type="button" onClick={resetTabs} className="px-2 py-1 text-[11px] rounded-md border border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1 transition-colors whitespace-nowrap">초기화</button>
            )}
            <button
              type="button"
              onClick={() => setTabEditMode((v) => !v)}
              title="탭 편집 — 순서·이름 변경"
              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                tabEditMode
                  ? "border-wedly-accent text-wedly-accent-ink bg-wedly-bg-blue/40"
                  : "border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1"
              }`}
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                <path d="M11.5 2L14 4.5L5.5 13L2 14L3 10.5L11.5 2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
              </svg>
              {tabEditMode ? "완료" : "탭 편집"}
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* 히스토리 */}
        {shownSubTab === "history" && (
          <HistoryPanel pageId={entryId} rowData={localRow} api={historyApi} />
        )}

        {/* 계약정보 차수 */}
        {shownSubTab === "contract" && (
          <div className="p-4">
            <SettlementInfoTab
              rawValue={localRow["계약정보_차수"] ?? null}
              row={localRow as Record<string, string | number | boolean | null>}
              onSave={(json: string) => handleUpdate("계약정보_차수", json)}
              isAdmin={isAdmin}
              storagePrefix="contract"
              entryId={entryId}
              fieldsApiPath={ownTieredFieldsPath("contract")}
              sectionTitle="계약정보"
              subSections={subSections.contract}
              onUpdateSubSections={isAdmin ? (list: Array<{ id: string; label: string }>) => handleUpdateSubSections("contract", list) : undefined}
            />
          </div>
        )}

        {/* 정산정보 차수 — NO.150 으로 계약정보 탭에 합쳐져 제거됨 */}

        {/* 환불정보 차수 */}
        {shownSubTab === "refund" && (
          <div className="p-4">
            <SettlementInfoTab
              rawValue={localRow["환불정보_차수"] ?? null}
              row={localRow as Record<string, string | number | boolean | null>}
              onSave={(json: string) => handleUpdate("환불정보_차수", json)}
              isAdmin={isAdmin}
              storagePrefix="refund"
              entryId={entryId}
              fieldsApiPath={ownTieredFieldsPath("refund")}
              sectionTitle="환불정보"
              subSections={subSections.refund}
              onUpdateSubSections={isAdmin ? (list: Array<{ id: string; label: string }>) => handleUpdateSubSections("refund", list) : undefined}
            />
          </div>
        )}

        {/* 미팅정보 */}
        {shownSubTab === "meetings" && (
          <div className="p-4">
            <MeetingsTab
              rawValue={localRow["_meetings"] ?? null}
              onSave={(json: string) => handleUpdate("_meetings", json)}
            />
          </div>
        )}

        {/* 파일 탭 제거 — 첨부파일은 기본정보 "파일" 칸(전체 모아보기 + 더보기 팝업)에서 통합 관리 */}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 분야(섹션)별 상세 패널 — 비-경정청구 분야가 경정청구와 같은 6칸 구조를 "분야별 독립" 데이터로 편집·저장.
// 저장은 모두 고객(경정청구) 기록에 분야 이름표(uc:{분야}:{항목}) 칸으로 — 기존 분야 페이지와 안 섞이고,
// 잘못된 표로 새지 않는다. 정산=독립 표(편집), 미팅·파일·히스토리=분야별 독립, 계약·환불=준비 중(3b).
// ─────────────────────────────────────────────────────────────────────────────
function SectionComingSoon({ title }: { title: string }) {
  return (
    <div className="p-4">
      <div className="rounded-xl border border-wedly-bd bg-white overflow-hidden">
        <div className="px-4 py-2.5 bg-wedly-bg-gray/50 border-b border-wedly-bd/60">
          <span className="text-[12px] font-semibold text-wedly-t2">{title}</span>
        </div>
        <div className="px-4 py-8 text-center text-[13px] text-wedly-muted">곧 분야별 회차 구조로 제공될 예정입니다.</div>
      </div>
    </div>
  );
}

function SectionDetailPanel({
  sectionKey,
  primaryId,
  primaryRow,
  subTab,
  onSubTabChange,
  onSaved,
  isAdmin = false,
  saveOwnField,
  sectionSettlementBase,
  adapter,
  hiddenSubTabs,
  hideSubTabBar,
}: {
  sectionKey: string;
  primaryId: string;
  primaryRow: Record<string, unknown>;
  subTab: SubTab;
  onSubTabChange: (t: SubTab) => void;
  onSaved?: () => void;
  isAdmin?: boolean;
  saveOwnField: SaveOwnFieldFn;
  sectionSettlementBase: string;
  adapter: UnifiedDetailAdapter;
  hiddenSubTabs?: string[];
  hideSubTabBar?: boolean;
}) {
  const { MeetingsTab, SectionSettlementTab } = adapter.components;
  const [localRow, setLocalRow] = useState<Record<string, unknown>>(() => ({ ...primaryRow }));
  // 최신 행 값 참조(롤백용) — handleUpdate 가 localRow 에 의존하지 않게 해 자식(히스토리 등) 재초기화를 막는다.
  const localRowRef = useRef(localRow);
  useEffect(() => {
    localRowRef.current = localRow;
  }, [localRow]);
  const nk = useCallback((k: string) => `uc:${sectionKey}:${k}`, [sectionKey]);
  // 조건별 수식 비교용 기본정보 칸 후보 (ERP만 게이트 ON일 때 의미 있음).
  // 어댑터가 칸 "정의"(표준+커스텀, 색 enrich) 기반 공급기를 주면 우선 사용,
  // 미공급(하이브·일루아)이면 행 기반 헬퍼로 폴백 — 기존 동작 100% 보존.
  const [condFromDefs, setCondFromDefs] = useState<Array<{ key: string; label: string; options?: Array<{ value: string; badgeClass?: string }> }> | null>(null);
  useEffect(() => {
    const fn = adapter.conditionFieldOptionsFor;
    const load = adapter.api.loadBasicFieldDefs;
    if (!adapter.enableConditionalFormula || !fn || !load) {
      setCondFromDefs(null);
      return;
    }
    let alive = true;
    Promise.resolve(load(sectionKey))
      .then((defs) => {
        if (alive) setCondFromDefs(fn(defs));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKey]);
  const condFieldOpts = useMemo(() => {
    const std = basicFieldOptionsFromRow(localRow); // 표준 기본정보 칸 {key,label}[]
    if (!condFromDefs) return std; // 폴백(어댑터 미공급=하이브·일루아) → 기존과 동일
    const customKeys = new Set(condFromDefs.map((o) => o.key));
    const stdExtra = std.filter((o) => !customKeys.has(o.key));
    return [...stdExtra, ...condFromDefs]; // 표준(겹치지 않는) + 커스텀(enrich)
  }, [condFromDefs, localRow]);

  // 사업자번호 — 있으면 3앱 공용 보관함, 없으면 기존 행 저장(레거시) 사용.
  const bizno = useMemo(() => normalizeBizno(primaryRow["15사업자번호"]), [primaryRow]);
  const shared = bizno.length > 0;
  // 공용 보관함 값: undefined=로딩중, 그 외=로딩완료(값 또는 폴백).
  const [secSettlement, setSecSettlement] = useState<unknown>(shared ? undefined : null);
  const [secHistory, setSecHistory] = useState<UnifiedComment[] | undefined>(
    shared ? undefined : [],
  );
  // ★불러오기 실패를 "행에 있던 옛 값"으로 덮지 않는다(2026-08-26). 값이 없는 것과 못 불러온 것은 다르다.
  const [secHistoryError, setSecHistoryError] = useState<string | null>(null);
  const [secContract, setSecContract] = useState<unknown>(shared ? undefined : null);
  const [secRefund, setSecRefund] = useState<unknown>(shared ? undefined : null);

  const handleUpdate = useCallback(
    async (key: string, newVal: string | number | boolean | null) => {
      if (!primaryId) return;
      const prev = localRowRef.current[key];
      setLocalRow((r) => ({ ...r, [key]: newVal }));
      try {
        await saveOwnField(primaryId, key, newVal);
        onSaved?.();
      } catch {
        setLocalRow((r) => ({ ...r, [key]: prev }));
        alert(`'${key.replace(/^uc:[^:]+:/, "")}' 저장에 실패했습니다. 다시 시도해 주세요.`);
      }
    },
    [primaryId, onSaved, saveOwnField],
  );

  // ★저장 실패를 **다시 던진다** — 전에는 handleUpdate 가 삼키고 자기가 알림창을 띄워,
  //  히스토리 부품은 실패를 몰랐고(친 글이 사라짐) 알림창이 두 번 뜰 수도 있었다.
  const onPersistHistory = useCallback(
    async (next: UnifiedComment[]) => {
      if (!primaryId) throw makePersistError("server", "저장 대상을 찾지 못했습니다.");
      const key = nk("_history");
      const prev = localRowRef.current[key];
      const val = JSON.stringify(next);
      setLocalRow((r) => ({ ...r, [key]: val }));
      try {
        await saveOwnField(primaryId, key, val);
        onSaved?.();
      } catch (e) {
        setLocalRow((r) => ({ ...r, [key]: prev }));
        throw e;
      }
    },
    [primaryId, nk, onSaved, saveOwnField],
  );

  const historyInitial = useMemo<UnifiedComment[]>(() => {
    const raw = localRow[nk("_history")];
    if (Array.isArray(raw)) return raw as UnifiedComment[];
    if (typeof raw === "string" && raw.trim()) {
      try {
        const a = JSON.parse(raw);
        return Array.isArray(a) ? (a as UnifiedComment[]) : [];
      } catch {
        return [];
      }
    }
    return [];
    // 섹션 전환은 key 로 재마운트되어 새로 읽힘 — primaryRow 최초값 기준.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKey]);

  // 사업자번호 있으면 공용 보관함에서 정산/히스토리를 불러온다. 비어 있으면 기존 행 값으로 폴백.
  useEffect(() => {
    if (!shared) {
      setSecSettlement(null);
      setSecHistory([]);
      setSecHistoryError(null);
      setSecContract(null);
      setSecRefund(null);
      return;
    }
    let alive = true;
    setSecSettlement(undefined);
    setSecHistory(undefined);
    setSecHistoryError(null);
    setSecContract(undefined);
    setSecRefund(undefined);
    const base = `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}`;
    fetch(`${base}?kind=settlement`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        const v = j?.success ? j.data : null;
        setSecSettlement(v ?? localRowRef.current[nk("정산정보")] ?? null);
      })
      .catch(() => {
        if (alive) setSecSettlement(localRowRef.current[nk("정산정보")] ?? null);
      });
    fetch(`${base}?kind=contract`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        const v = j?.success ? j.data : null;
        setSecContract(v ?? localRowRef.current[nk("계약정보_차수")] ?? null);
      })
      .catch(() => {
        if (alive) setSecContract(localRowRef.current[nk("계약정보_차수")] ?? null);
      });
    fetch(`${base}?kind=refund`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (!alive) return;
        const v = j?.success ? j.data : null;
        setSecRefund(v ?? localRowRef.current[nk("환불정보_차수")] ?? null);
      })
      .catch(() => {
        if (alive) setSecRefund(localRowRef.current[nk("환불정보_차수")] ?? null);
      });
    fetch(`${base}?kind=history`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!alive) return;
        const kind = checkApiResult(r, j);
        if (kind !== "none") {
          // 못 불러왔다 — 옛 값으로 위장하지 않는다. 부품이 입력을 잠그고 다시 시도를 띄운다.
          setSecHistoryError(failureReason(kind));
          setSecHistory([]);
          return;
        }
        setSecHistoryError(null);
        const v = j?.data ?? null;
        // ★값이 없는 것(아직 공용 보관함에 저장 안 함)은 실패가 아니다 — 기존 이사 통로 유지.
        setSecHistory(Array.isArray(v) ? (v as UnifiedComment[]) : historyInitial);
      })
      .catch(() => {
        if (!alive) return;
        setSecHistoryError(failureReason("network"));
        setSecHistory([]);
      });
    return () => {
      alive = false;
    };
    // historyInitial은 sectionKey 기준 안정값. bizno/sectionKey 바뀔 때만 재로드.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared, bizno, sectionKey]);

  const saveSecstore = useCallback(
    async (kind: "settlement" | "history" | "contract" | "refund", value: unknown) => {
      const base = `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}`;
      let res: Response;
      try {
        res = await fetch(`${base}?kind=${kind}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ value }),
        });
      } catch {
        // 통신 자체가 끊긴 경우 — 브라우저가 던지는 영어 문구가 그대로 안내에 새지 않게 감싼다.
        throw makePersistError("network", failureReason("network"));
      }
      const j = await res.json().catch(() => null);
      const bad = checkApiResult(res, j);
      // ★로그인 만료는 405 로도 온다(로그인 화면으로 넘겨져서) — 상태코드 한 곳에서 판정한다.
      if (bad !== "none") throw makePersistError(bad, failureReason(bad));
      onSaved?.();
    },
    [bizno, sectionKey, onSaved],
  );

  const onSaveSettlement = useCallback(
    (json: string) => {
      if (!shared) {
        handleUpdate(nk("정산정보"), json);
        return;
      }
      const prev = secSettlement;
      setSecSettlement(json);
      saveSecstore("settlement", json).catch((e: unknown) => {
        setSecSettlement(prev);
        alert(saveFailureMessage(e, "정산정보"));
      });
    },
    [shared, handleUpdate, nk, secSettlement, saveSecstore],
  );

  const onSaveContract = useCallback(
    (json: string) => {
      if (!shared) {
        handleUpdate(nk("계약정보_차수"), json);
        return;
      }
      const prev = secContract;
      setSecContract(json);
      saveSecstore("contract", json).catch((e: unknown) => {
        setSecContract(prev);
        alert(saveFailureMessage(e, "계약정보"));
      });
    },
    [shared, handleUpdate, nk, secContract, saveSecstore],
  );

  const onSaveRefund = useCallback(
    (json: string) => {
      if (!shared) {
        handleUpdate(nk("환불정보_차수"), json);
        return;
      }
      const prev = secRefund;
      setSecRefund(json);
      saveSecstore("refund", json).catch((e: unknown) => {
        setSecRefund(prev);
        alert(saveFailureMessage(e, "환불정보"));
      });
    },
    [shared, handleUpdate, nk, secRefund, saveSecstore],
  );

  // ★되돌리기만 하고 **다시 던진다** — 안내는 히스토리 부품 한 곳에서만(알림창 두 번 방지).
  const onPersistHistoryRouted = useCallback(
    async (next: UnifiedComment[]) => {
      if (!shared) {
        await onPersistHistory(next);
        return;
      }
      const prev = secHistory;
      setSecHistory(next);
      try {
        await saveSecstore("history", next);
      } catch (e) {
        setSecHistory(prev);
        throw e;
      }
    },
    [shared, onPersistHistory, secHistory, saveSecstore],
  );

  // "다시 불러오기"가 진짜 서버를 보게 한다(전에는 부품이 자기 목록을 돌려줬다).
  const reloadHistory = useCallback(async (): Promise<UnifiedComment[]> => {
    const base = `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}`;
    let res: Response;
    try {
      res = await fetch(`${base}?kind=history`, { cache: "no-store" });
    } catch {
      throw makePersistError("network", failureReason("network"));
    }
    const j = await res.json().catch(() => null);
    const bad = checkApiResult(res, j);
    if (bad !== "none") throw makePersistError(bad, failureReason(bad));
    const v = j?.data ?? null;
    // 값이 없으면 처음 불러올 때와 같은 규칙(옛 값 폴백)을 쓴다 — 다시 시도가 목록을 비우면 안 된다.
    const list = Array.isArray(v) ? (v as UnifiedComment[]) : historyInitial;
    setSecHistory(list);
    setSecHistoryError(null);
    return list;
  }, [bizno, sectionKey, historyInitial]);

  // 화면을 떠날 때 치던 글을 살려 보낸다(keepalive). 성공 여부는 알 수 없어 "보냈다"를 믿지 않는다 —
  // 다시 열 때 담아 둔 글을 서버 목록과 대조해 판정한다.
  // ★글은 부품이 만들어 완성된 목록으로 넘겨 준다 — 작성자 이름·출처(erp/hive/illua)를
  //  아는 곳이 부품이기 때문이다. 여기서 만들면 이름이 "나"로, 출처가 항상 erp 로 굳어
  //  하이브·일루아에서 남의 앱 글로 표시되고 본인이 고치지도 못한다(2026-08-26 점검에서 잡음).
  const sendHistoryOnLeave = useCallback(
    (next: UnifiedComment[]) => {
      if (!shared) return;
      const base = `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}`;
      const body = JSON.stringify({ value: next });
      // 떠나면서 보내는 요청은 64KB 상한이 있다 — 넘으면 브라우저가 조용히 거부한다.
      // 그럴 땐 오류를 던져 위쪽 부품이 "떠나도 괜찮냐" 경고를 띄우게 한다(글은 담아 둔 것으로 지킨다).
      if (new Blob([body]).size > 60_000) throw makePersistError("network", failureReason("network"));
      void fetch(`${base}?kind=history`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {
        /* 떠나는 중이라 결과를 알 수 없다 — 담아 둔 글로 다시 열 때 판정한다 */
      });
    },
    [shared, bizno, sectionKey],
  );

  const SUB_TABS: { key: SubTab; label: string }[] = [
    { key: "history", label: "히스토리" },
    { key: "contract", label: "계약정보" },
    { key: "settlement", label: "정산정보" },
    { key: "refund", label: "환불정보" },
    { key: "meetings", label: "미팅정보" },
  ];
  const displaySubTabs = hiddenSubTabs?.length
    ? SUB_TABS.filter((t) => !hiddenSubTabs.includes(t.key))
    : SUB_TABS;
  // ★ 폴백은 hiddenSubTabs 를 넘긴 쪽(wide)에서만 — 미전달(compact·하이브·일루아)이면
  //   subTab 그대로다. 폴백을 무조건 걸면 "목록에 없는 subTab = 빈 본문"이던 기존 동작이
  //   "첫 탭을 렌더"로 바뀌어 스위치 안 켠 앱까지 달라진다(적대적 리뷰 지적).
  const shownSubTab: SubTab = !hiddenSubTabs?.length
    ? subTab
    : displaySubTabs.some((t) => t.key === subTab)
      ? subTab
      : ((displaySubTabs[0]?.key as SubTab | undefined) ?? subTab);

  return (
    <div className="flex flex-col h-full">
      {/* 하위 탭 바 — 경정청구와 동일 6칸·동일 순서 (오른쪽 한 줄로 끌어올린 경우 숨김) */}
      <div className={`items-center gap-1 px-4 py-2 border-b border-wedly-bd/60 bg-wedly-bg-gray/50 flex-shrink-0 ${hideSubTabBar ? "hidden" : "flex"}`}>
        <div className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0">
          {displaySubTabs.map(({ key, label }) => (
            <button
              key={key}
              onClick={() => onSubTabChange(key)}
              className={`px-3 py-1.5 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors ${
                shownSubTab === key
                  ? "bg-wedly-bg-blue text-wedly-accent-ink"
                  : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        {/* 히스토리 — 분야별 독립(고객 기록 분야칸 저장) */}
        {shownSubTab === "history" && (
          <div className="p-4">
            {shared && secHistory === undefined ? (
              <Spinner />
            ) : (
              <>
                {!shared && <NoBiznoNotice />}
                <SectionHistoryPanel
                  key={shared ? "shared" : "legacy"}
                  storageId={`${bizno || primaryId}:${sectionKey}`}
                  initial={shared ? (secHistory ?? []) : historyInitial}
                  onPersist={onPersistHistoryRouted}
                  loadError={shared ? secHistoryError : null}
                  onRetryLoad={shared ? () => { void reloadHistory().catch(() => {}); } : undefined}
                  sendOnLeave={shared ? sendHistoryOnLeave : undefined}
                />
              </>
            )}
          </div>
        )}

        {/* 계약정보 — 분야별 독립 차수카드 */}
        {shownSubTab === "contract" && (
          <div className="p-4">
            {shared && secContract === undefined ? (
              <Spinner />
            ) : (
              <>
                {!shared && <NoBiznoNotice />}
                <SectionSettlementTab
                  section={sectionKey}
                  kind="contract"
                  rawValue={shared ? secContract : (localRow[nk("계약정보_차수")] ?? null)}
                  onSave={onSaveContract}
                  isAdmin={isAdmin}
                  sectionSettlementBase={sectionSettlementBase}
                  entryId={primaryId}
                  enableConditionalFormula={adapter.enableConditionalFormula}
                  conditionFieldOptions={condFieldOpts}
                  row={localRow}
                />
              </>
            )}
          </div>
        )}

        {/* 정산정보 — 분야별 독립 표(편집) */}
        {shownSubTab === "settlement" && (
          <div className="p-4">
            {shared && secSettlement === undefined ? (
              <Spinner />
            ) : (
              <>
                {!shared && <NoBiznoNotice />}
                <SectionSettlementTab
                  section={sectionKey}
                  rawValue={shared ? secSettlement : (localRow[nk("정산정보")] ?? null)}
                  onSave={onSaveSettlement}
                  isAdmin={isAdmin}
                  sectionSettlementBase={sectionSettlementBase}
                  entryId={primaryId}
                  enableConditionalFormula={adapter.enableConditionalFormula}
                  conditionFieldOptions={condFieldOpts}
                  row={localRow}
                />
              </>
            )}
          </div>
        )}

        {/* 환불정보 — 분야별 독립 차수카드 */}
        {shownSubTab === "refund" && (
          <div className="p-4">
            {shared && secRefund === undefined ? (
              <Spinner />
            ) : (
              <>
                {!shared && <NoBiznoNotice />}
                <SectionSettlementTab
                  section={sectionKey}
                  kind="refund"
                  rawValue={shared ? secRefund : (localRow[nk("환불정보_차수")] ?? null)}
                  onSave={onSaveRefund}
                  isAdmin={isAdmin}
                  sectionSettlementBase={sectionSettlementBase}
                  entryId={primaryId}
                  enableConditionalFormula={adapter.enableConditionalFormula}
                  conditionFieldOptions={condFieldOpts}
                  row={localRow}
                />
              </>
            )}
          </div>
        )}

        {/* 미팅정보 — 분야별 독립 */}
        {shownSubTab === "meetings" && (
          <div className="p-4">
            <MeetingsTab
              rawValue={localRow[nk("_meetings")] ?? null}
              onSave={(json: string) => handleUpdate(nk("_meetings"), json)}
            />
          </div>
        )}

        {/* 파일 탭 제거 — 첨부파일은 기본정보 "파일" 칸에서 통합 관리 */}
      </div>
    </div>
  );
}

// 사업자번호 없는 행 안내 — 공용 보관함을 쓸 수 없어 이 화면(ERP)에만 저장됨을 알린다.
function NoBiznoNotice() {
  return (
    <div className="mb-3 rounded-xl border border-[var(--wedly-gold)]/30 bg-wedly-bg-yellow px-3 py-2 text-[12px] text-wedly-t1">
      이 회사는 사업자번호가 없어 지금은 이 화면에만 저장됩니다. 사업자번호를 입력하면 하이브·일루아에서도 함께 보고 편집할 수 있어요.
    </div>
  );
}

// 위 줄에서 앞 묶음(기본정보·히스토리·파일·추가 탭)과 분야 알약을 가르는 구분 표식(사장님 2026-09-02).
function GroupDividerMark() {
  return (
    <span aria-hidden="true" title="분야" className="inline-flex items-center gap-1 ml-1 mr-1 pl-2.5 h-6 border-l border-wedly-bd-blue flex-shrink-0">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="text-wedly-accent-ink"><path d="m12 3 9 5-9 5-9-5 9-5z" /><path d="m3 13 9 5 9-5" /></svg>
    </span>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 기본정보 칸 편집 보조 — 추가 모달 / 편집·삭제 행
// ─────────────────────────────────────────────────────────────────────────────
function AddBasicColumnModal({ title = "기본정보에 칸 추가", onClose, onConfirm }: { title?: string; onClose: () => void; onConfirm: (label: string, type: string) => void }) {
  const [label, setLabel] = useState("");
  const [type, setType] = useState("text");
  const [typeOpen, setTypeOpen] = useState(false);
  const typeRef = useRef<HTMLDivElement>(null);
  const submit = () => { if (label.trim()) onConfirm(label.trim(), type); };
  const selectedTypeLabel = UNIFIED_TYPE_OPTIONS.find((o) => o.value === type)?.label ?? "글자";
  useEffect(() => {
    if (!typeOpen) return;
    const h = (e: MouseEvent) => { if (typeRef.current && !typeRef.current.contains(e.target as Node)) setTypeOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [typeOpen]);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" onClick={onClose}>
      <div className="absolute inset-0 bg-black/40" />
      <div className="relative bg-white rounded-xl shadow-2xl w-full max-w-xs p-4" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-wedly-sub font-bold text-wedly-navy mb-3">{title}</h3>
        <label className="block text-[11px] text-wedly-muted mb-1">칸 이름</label>
        <input
          autoFocus
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") submit(); }}
          placeholder="예: 비고"
          className="w-full text-[13px] border border-wedly-bd rounded-lg px-2.5 py-1.5 mb-3 outline-none focus:border-wedly-accent"
        />
        <label className="block text-[11px] text-wedly-muted mb-1">형식</label>
        <div ref={typeRef} className="relative mb-4">
          <button
            type="button"
            onClick={() => setTypeOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-[13px] border border-wedly-bd rounded-lg px-2.5 py-1.5 bg-white outline-none hover:border-wedly-accent focus:border-wedly-accent transition-colors"
          >
            <span className="text-wedly-t1">{selectedTypeLabel}</span>
            <svg width="12" height="12" viewBox="0 0 16 16" fill="none" className={`text-wedly-muted transition-transform ${typeOpen ? "rotate-180" : ""}`}>
              <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {typeOpen && (
            <div className="absolute left-0 right-0 top-full mt-1 z-10 max-h-[240px] overflow-y-auto rounded-lg border border-wedly-bd bg-white shadow-lg py-1">
              {UNIFIED_TYPE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => { setType(o.value); setTypeOpen(false); }}
                  className={`w-full text-left px-3 py-1.5 text-[13px] flex items-center justify-between gap-2 hover:bg-wedly-bg-gray transition-colors ${o.value === type ? "bg-wedly-bg-blue text-wedly-accent-ink font-medium" : "text-wedly-t1"}`}
                >
                  <span>{o.label}</span>
                  {o.value === type && <span className="text-wedly-accent-ink text-xs">✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-3 py-1.5 text-[12px] text-wedly-muted hover:text-wedly-t2">취소</button>
          <button
            onClick={submit}
            disabled={!label.trim()}
            className="px-3 py-1.5 text-[12px] font-bold text-white bg-wedly-accent rounded-lg hover:brightness-110 transition disabled:opacity-40 disabled:cursor-not-allowed"
          >
            추가
          </button>
        </div>
      </div>
    </div>
  );
}

function BasicEditRow({ field, editMode, isCustom, onRename, onChangeType, onHide, onDelete }: {
  field: ColumnLite;
  editMode: boolean;
  isCustom: boolean;
  onRename: (key: string, label: string) => void;
  onChangeType: (key: string, type: string) => void;
  onHide?: (key: string) => void; // 없으면 '숨기기' 버튼 미표시(새 분야 칸은 삭제만)
  onDelete: (key: string) => void;
}) {
  const [label, setLabel] = useState(field.label);
  useEffect(() => { setLabel(field.label); }, [field.label]);
  if (editMode) {
    return (
      <div className="flex items-center gap-2 px-1 py-1.5">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onBlur={() => { const v = label.trim(); if (v && v !== field.label) onRename(field.key, v); else setLabel(field.label); }}
          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
          className="flex-1 min-w-0 text-[13px] border-b border-wedly-bd focus:border-wedly-accent outline-none bg-transparent px-1 py-0.5"
        />
        <select
          value={field.type ?? "text"}
          onChange={(e) => onChangeType(field.key, e.target.value)}
          className="text-[12px] border border-wedly-bd rounded px-1.5 py-0.5 text-wedly-t2 bg-white outline-none focus:border-wedly-accent flex-shrink-0"
          title="데이터 형식"
        >
          {DEFAULT_COLUMN_TYPE_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>
    );
  }
  // 삭제 모드
  return (
    <div className="flex items-center gap-2 px-1 py-1.5">
      <span className="flex-1 min-w-0 text-[13px] text-wedly-t1 truncate">{field.label}</span>
      {onHide && (
        <button
          onClick={() => onHide(field.key)}
          className="text-[11px] text-wedly-muted hover:text-wedly-t1 px-1.5 py-0.5 rounded border border-wedly-bd flex-shrink-0"
        >
          숨기기
        </button>
      )}
      {isCustom && (
        <button
          onClick={() => onDelete(field.key)}
          className="text-[11px] text-wedly-red-ink hover:bg-wedly-bg-red/40 px-1.5 py-0.5 rounded border border-wedly-red/40 flex-shrink-0"
        >
          삭제
        </button>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// BasicInfoPanel — 기본 필드 (BASIC_FIELD_SPECS 기반 전체) + 하이브식 분야 현황 요약표
// ─────────────────────────────────────────────────────────────────────────────
// 신규 등록 폼에서 제외할 자동 생성·읽기전용 타입(등록일시·최종편집자 등) — 삭제된 CreateEntryModal 과 동일 정책.
const NEW_FORM_EXCLUDED_TYPES = new Set(["last_edited_time", "last_edited_by", "auto_increment_id", "formula"]);

function BasicInfoPanel({
  row,
  detail,
  loading,
  onOpenTab,
  onSaved,
  isAdmin = false,
  orderedGroups,
  isNew = false,
  draft,
  onDraftChange,
  saveOwnField,
  ownDomain,
  loadColumnConfig,
  saveColumnConfig,
  loadManagers,
  adapter,
  hiddenColumnKeys = [],
  stacked,
  hideHeader,
  toolsSlot,
}: {
  row: RowData;
  detail: CustomerDetailLite | null;
  loading: boolean;
  onOpenTab: (groupKey: string) => void;
  onSaved?: () => void;
  isAdmin?: boolean;
  orderedGroups: DomainGroup[];
  // 신규 등록 모드: 값은 서버 저장 대신 부모의 임시 보관(draft)으로
  isNew?: boolean;
  draft?: Record<string, unknown>;
  onDraftChange?: (key: string, val: unknown) => void;
  saveOwnField: SaveOwnFieldFn;
  ownDomain: string;
  loadColumnConfig: () => Promise<unknown>;
  saveColumnConfig: (cfg: unknown) => Promise<void>;
  loadManagers: () => Promise<{ id: string; name: string }[]>;
  adapter: UnifiedDetailAdapter;
  // 표 컬럼 표시 설정 OFF 칸 키(표준 칸 포함) — visibleBasicFields 에서 균일 제외(NO.56).
  hiddenColumnKeys?: string[];
  /** true면 라벨 위·값 아래. 미전달이면 기존 가로 배치 불변. */
  stacked?: boolean;
  /** true면 「기본정보」 머리띠를 그리지 않는다. 미전달이면 기존 그대로. */
  hideHeader?: boolean;
  /** 관리자 도구를 이 요소 안에 그린다(탭줄 오른쪽). 없으면 머리띠에 둔다. */
  toolsSlot?: HTMLElement | null;
}) {
  // 자기 주력 분야 칸 정의 — 어댑터 주입(ERP=COLUMNS). 앱별로 다른 자기분야 칸을 외부에서 받는다.
  const { ownColumns } = adapter;
  // ── 기본정보 기본 칸 목록 (사양 기반) ──
  const colsLite = useMemo<ColumnLite[]>(
    () => ownColumns.map((c) => ({ key: c.key, label: c.label, type: c.type, format: c.format })),
    [ownColumns],
  );
  // 상호명은 별도 헤더로 표시하므로 BASIC_FIELD_SPECS에서는 제외 (진행상태는 표시)
  const baseSection = useMemo(
    () => ensureBasicTeamFields(
      buildBasicSection(BASIC_FIELD_SPECS, colsLite, row as Record<string, unknown>),
      colsLite,
    ),
    [colsLite, row],
  );

  // ── 공용 기본정보 보관함 연결: 사업자번호 + 칸 키 → 공통 식별자(= 공통 스펙 라벨, 앱 중립) ──
  const bizno = useMemo(() => {
    let raw = "";
    for (const f of baseSection.fields) {
      if (f.label === "사업자번호") { raw = String((row as Record<string, unknown>)[f.key] ?? ""); break; }
    }
    if (!raw) raw = String(
      (row as Record<string, unknown>)["15사업자번호"] ??
      (row as Record<string, unknown>)["04사업자번호"] ??
      (row as Record<string, unknown>)["사업자번호"] ?? "",
    );
    return raw.replace(/\D/g, "");
  }, [baseSection, row]);
  // 공통/앱별 전역 설정(관리자 토글) — 색·공유 판정에 함께 반영. 상세창 열릴 때 1회 불러옴.
  const [commonOverride, setCommonOverride] = useState<CommonFieldOverride>(getCachedCommonOverride());
  useEffect(() => { fetchCommonFieldsOverride().then(setCommonOverride); }, []);
  // 3앱 공용 기본정보 추가 칸(공통). 같은 공용 부품을 쓰는 앱이면 같은 공용 칸을 본다.
  // 공통 칸 추가/변경 후 다시 불러오기 위한 새로고침 신호(reloadDefs).
  const [defsReloadKey, setDefsReloadKey] = useState(0);
  const [commonBasicFields, setCommonBasicFields] = useState<Array<{ key: string; label: string; type: string; options?: string[] }>>([]);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve(adapter.api.loadCommonBasicFields?.(ownDomain) ?? [])
      .then((list) => { if (!cancelled) setCommonBasicFields(Array.isArray(list) ? list : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [adapter, ownDomain, defsReloadKey]);
  // 이 앱(ERP)에서 관리자가 숨긴 기본정보 칸(라벨). 상세창 열릴 때 1회 불러옴.
  const [hiddenBasicCols, setHiddenBasicCols] = useState<string[]>([]);
  useEffect(() => {
    fetchHiddenBasicColumns().then(setHiddenBasicCols);
    return subscribeHiddenBasicColumns(setHiddenBasicCols);
  }, []);
  // ── 관리자 칸 편집 설정 — 공용 config 저장소 재사용 (표·경정청구와 같은 구조 본부) ──
  // basicAddedColumns: 기본정보에 추가한 사용자 칸 키 / basicHiddenColumns: 기본정보에서 숨긴 칸 키
  const [customColumns, setCustomColumns] = useState<Array<{ key: string; label: string; type: string }>>([]);
  const [colLabelOverrides, setColLabelOverrides] = useState<Record<string, string>>({});
  const [colTypeOverrides, setColTypeOverrides] = useState<Record<string, string>>({});
  const [basicAddedColumns, setBasicAddedColumns] = useState<string[]>([]);
  const [basicHiddenColumns, setBasicHiddenColumns] = useState<string[]>([]);
  const [deletedColumns, setDeletedColumns] = useState<string[]>([]);
  // 구조 설정 읽기 — 어댑터 loadColumnConfig 경유. 모든 사용자 대상(라벨·형식·숨김·추가 칸은 본부가 정한 구조라 비관리자도 같게 봐야 함). 쓰기는 ADMIN만(서버 검증).
  useEffect(() => {
    let cancelled = false;
    loadColumnConfig()
      .then((j) => {
        if (cancelled) return;
        const d = (j as { data?: unknown })?.data;
        if (!d || typeof d !== "object") return;
        const data = d as Record<string, unknown>;
        if (Array.isArray(data.customColumns)) {
          setCustomColumns(
            data.customColumns.filter(
              (c: unknown): c is { key: string; label: string; type: string } =>
                !!c && typeof (c as { key?: unknown }).key === "string",
            ),
          );
        }
        if (data.colLabelOverrides && typeof data.colLabelOverrides === "object") setColLabelOverrides(data.colLabelOverrides as Record<string, string>);
        if (data.colTypeOverrides && typeof data.colTypeOverrides === "object") setColTypeOverrides(data.colTypeOverrides as Record<string, string>);
        if (Array.isArray(data.basicAddedColumns)) setBasicAddedColumns(data.basicAddedColumns.filter((k: unknown): k is string => typeof k === "string"));
        if (Array.isArray(data.basicHiddenColumns)) setBasicHiddenColumns(data.basicHiddenColumns.filter((k: unknown): k is string => typeof k === "string"));
        if (Array.isArray(data.deletedColumns)) setDeletedColumns(data.deletedColumns.filter((k: unknown): k is string => typeof k === "string"));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [loadColumnConfig]);
  const saveConfig = useCallback((partial: Record<string, unknown>) => {
    saveColumnConfig(partial).catch(() => { /* 저장 실패해도 화면 유지 — 다음 열람 때 서버값으로 정렬됨 */ });
  }, [saveColumnConfig]);
  const isCustomKey = useCallback((k: string) => customColumns.some((c) => c.key === k), [customColumns]);

  // 기본 칸 + 추가 칸 → 라벨/형식 덮어쓰기 적용 (전체 목록)
  const allBasicFields = useMemo<ColumnLite[]>(() => {
    // 승격 키를 찾을 전체 명단: 사용자 생성 칸 + 정식 컬럼.
    // (기존엔 customColumns 에서만 찾아, 원래 있던 일반 칸을 공통으로 옮기면 누락됐다.)
    const lookup = new Map<string, { key: string; label: string; type: string }>();
    for (const c of [...customColumns, ...ownColumns]) {
      if (!lookup.has(c.key)) lookup.set(c.key, { key: c.key, label: c.label, type: c.type as string });
    }
    const baseKeys = new Set(baseSection.fields.map((f) => f.key));
    const added: ColumnLite[] = basicAddedColumns
      .map((k) => lookup.get(k))
      .filter((c): c is { key: string; label: string; type: string } => !!c && !baseKeys.has(c.key))
      .map((c) => ({ key: c.key, label: c.label, type: c.type as ColumnDef["type"] }));
    // 3앱 공용 칸: 표준·앱별 추가 칸에 없는 것만 뒤에 합친다(키 기준 중복 제거).
    const presentKeys = new Set([...baseSection.fields.map((f) => f.key), ...added.map((f) => f.key)]);
    const shared: ColumnLite[] = commonBasicFields
      .filter((c) => c && typeof c.key === "string" && !presentKeys.has(c.key))
      .map((c) => ({ key: c.key, label: c.label, type: c.type as ColumnDef["type"], options: Array.isArray(c.options) ? c.options : undefined }));
    const mapped = [...baseSection.fields, ...added, ...shared].map((f) => ({
      ...f,
      label: colLabelOverrides[f.key] ?? f.label,
      type: (colTypeOverrides[f.key] as ColumnDef["type"]) ?? f.type,
    }));
    // ERP 전용: 기본정보에 "택스봇 자동 리포트" 칸 추가(어댑터가 컨트롤을 줄 때만 — 하이브·일루아엔 미주입이라 불변).
    if (adapter.components.TaxbotReportControl) {
      mapped.push({ key: "__taxbot_report__", label: "택스봇 자동 리포트", type: "text" as ColumnDef["type"] });
    }
    return mapped;
  }, [baseSection, basicAddedColumns, customColumns, colLabelOverrides, colTypeOverrides, ownColumns, commonBasicFields, adapter]);
  // 값 연동 식별자 지도 — 표준 칸뿐 아니라 추가 공통 칸까지 라벨을 찾도록 전체 칸 기준.
  const keyToFieldId = useMemo(() => {
    const m = new Map<string, string>();
    for (const f of allBasicFields) m.set(f.key, f.label);
    return m;
  }, [allBasicFields]);
  // "표에서 불러오기" 후보로 넘길 칸 목록 — 표가 지금 쓰는 살아있는 목록과 일치시킨다.
  // (원래 칸 + 사람이 추가한 커스텀 칸) − 삭제된 칸, 표와 동일하게 라벨/형식 덮어쓰기 반영.
  // 이전엔 고정 ownColumns 만 넘겨, 커스텀 칸이 안 보이고 삭제된 칸이 그대로 남았다(표 컬럼설정과 불일치).
  // ownColumns 원본은 그대로 둬 기본정보 경로(colsLite·allBasicFields)에는 영향 없음.
  const pickerOwnColumns = useMemo(() => {
    const deletedSet = new Set(deletedColumns);
    const seen = new Set<string>();
    const merged: { key: string; label: string; type?: ColumnDef["type"]; options?: string[] }[] = [];
    for (const c of [...ownColumns, ...customColumns]) {
      if (!c || !c.key || seen.has(c.key) || deletedSet.has(c.key)) continue;
      seen.add(c.key);
      merged.push({
        key: c.key,
        label: colLabelOverrides[c.key] ?? c.label,
        type: (colTypeOverrides[c.key] as ColumnDef["type"]) ?? (c.type as ColumnDef["type"]),
        options: (c as { options?: string[] }).options,
      });
    }
    return merged;
  }, [ownColumns, customColumns, deletedColumns, colLabelOverrides, colTypeOverrides]);
  const commonFieldIdForKey = useCallback(
    (k: string) => resolveCommonFieldId(k, keyToFieldId.get(k) ?? "", commonOverride),
    [keyToFieldId, commonOverride],
  );
  const visibleBasicFields = useMemo(
    () => allBasicFields.filter((f) => {
      // 표시 설정(공통·앱별 칸 설정, 라벨 기준)에서 숨긴 칸은 공통·앱별 모두 제외.
      if (isBasicColumnHidden(f.label, hiddenBasicCols)) return false;
      // 공통 칸: 표시 설정만으로 노출 결정 — 키 기반 '이 앱만 숨김'(basicHidden/deleted)은 무시.
      //  같은 공통칸이 빈행(등록)·값있는행(상세)에서 서로 다른 키로 잡혀 한쪽만 사라지던 불일치 차단 → 등록=상세.
      //  (공통 칸 표시설정은 ERP 전용·3앱 공유 — NO.56. 표 '컬럼 표시 설정'은 기본정보 미영향 — 사장님 2026-06-19.)
      if (isCommonBasicLabel(f.label, commonOverride)) return true;
      // 앱 전용 칸: 기존대로 키 기반 '이 앱만 숨김'도 적용.
      return !basicHiddenColumns.includes(f.key) && !deletedColumns.includes(f.key);
    }),
    [allBasicFields, basicHiddenColumns, deletedColumns, hiddenBasicCols, commonOverride],
  );
  // 표에서 기본정보로 끌어온 칸(조회 담당자·진행상태 등 basicAddedColumns)의 라벨 —
  // '공통 컬럼 관리' 창에도 보여 공통/숨김 토글로 관리할 수 있게 한다(NO.73). 앱 전용칸·중복은 제외.
  const addedBasicLabels = useMemo(() => {
    const appLabels = new Set(ERP_APP_BASIC_FIELDS.map((f) => f.label));
    const seen = new Set<string>();
    const out: string[] = [];
    for (const f of allBasicFields) {
      if (!basicAddedColumns.includes(f.key)) continue;
      if (appLabels.has(f.label) || seen.has(f.label)) continue;
      seen.add(f.label);
      out.push(f.label);
    }
    return out;
  }, [allBasicFields, basicAddedColumns]);
  const hiddenBasicFields = useMemo(
    () => allBasicFields.filter((f) => basicHiddenColumns.includes(f.key)),
    [allBasicFields, basicHiddenColumns],
  );

  // 편집 상태 (관리자) — 한 모드 켜면 다른 모드는 끔
  const [editMode, setEditMode] = useState(false);    // 순서·이름·형식
  const [deleteMode, setDeleteMode] = useState(false); // 숨김·삭제
  const [showHidden, setShowHidden] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const toggleEditMode = useCallback(() => { setEditMode((v) => !v); setDeleteMode(false); setShowHidden(false); }, []);
  const toggleDeleteMode = useCallback(() => { setDeleteMode((v) => !v); setEditMode(false); setShowHidden(false); }, []);

  // 순서·드래그 — 같은 데이터원(경정청구)과 동일 scope/tab. 권한=관리자(서버도 ADMIN 재검증).
  // 드래그는 "수정 모드에서만 드래그 목록을 렌더"해 제한 → 순서 초기화는 모드와 무관하게 동작.
  const basicOrder = useFieldOrder<ColumnLite>("tax-amendment", "basic", visibleBasicFields, isAdmin);

  // ── 공통 칸 표시 순서(3앱 공유) — 본부(ERP)에서 바꾸면 하이브·일루아도 같은 순서로 보인다(NO.56). ──
  //   공유 보관함(common-basic-order)이 비어 있으면 아래 내장 표준 순서로 표시 = 기존 동작(무회귀).
  const canManageCommon = adapter.appName === "ERP";
  const [commonOrder, setCommonOrder] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/common-field-order", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return;
        if (j?.success && Array.isArray(j.data?.order)) {
          setCommonOrder((j.data.order as unknown[]).filter((s): s is string => typeof s === "string"));
        }
      })
      .catch(() => { /* 실패 → 표준 순서 사용 */ });
    return () => { cancelled = true; };
  }, []);
  // 공통 칸 순서 저장 — ERP만. 낙관적 반영 후 공유 보관함에 기록(3앱 적용). 파트너 앱은 서버가 403.
  const persistCommonOrder = useCallback((labels: string[]) => {
    setCommonOrder(labels);
    fetch("/api/common-field-order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ order: labels }),
    }).catch((err) => console.warn("[common-field-order PUT]", err));
  }, []);

  // 공통 칸은 항상 위, 커스텀 칸은 아래로 묶는다(NO.73). 공통 칸의 순서는 3앱이 항상 같도록
  // 공유 순서(ERP가 정함) → 없으면 내장 표준 순서로 정렬한다(NO.56). 앱별로 내부 칸 키·저장 순서가 달라도
  // 상세창 공통 칸 순서가 흐트러지지 않게 한다(표준 목록에 없는 공통 칸은 기존 순서대로 뒤에 붙임).
  // 커스텀 칸은 기존대로 저장 순서/드래그를 따른다.
  const groupedFields = useMemo<ColumnLite[]>(() => {
    const DEFAULT_COMMON_ORDER = [
      "대표자명", "연락처", "사업자번호", "사업장주소지", "사업자유형", "환급금여부",
      "리포트", "DB 분류", "영업 담당", "조회 담당자", "등록일시", "진행상태",
      "팀장", "팀원", "이메일", "내부 DB 분류",
    ];
    // 본부(ERP)가 정한 공유 순서가 있으면 그걸로, 없으면 내장 표준 순서로(무회귀).
    const order = commonOrder.length > 0 ? commonOrder : DEFAULT_COMMON_ORDER;
    const norm = (s?: string) => (s || "").replace(/\s+/g, "").toLowerCase();
    const ord = (label: string) => {
      const i = order.findIndex((c) => norm(c) === norm(label));
      return i < 0 ? order.length : i;
    };
    const common: ColumnLite[] = [];
    const custom: ColumnLite[] = [];
    for (const f of basicOrder.orderedFields) {
      (isCommonBasicLabel(f.label, commonOverride) ? common : custom).push(f);
    }
    const commonSorted = common
      .map((f, i) => ({ f, i }))
      .sort((a, b) => ord(a.f.label) - ord(b.f.label) || a.i - b.i)
      .map((x) => x.f);
    return [...commonSorted, ...custom];
  }, [basicOrder.orderedFields, commonOverride, commonOrder]);

  // 드래그 드롭 — ERP에서 "공통 칸끼리" 옮기면 공유 순서를 갱신(3앱 적용). 그 외(커스텀/파트너/교차)는 기존 동작 그대로.
  const handleBasicFieldDrop = useCallback(
    (targetKey: string) => (e: DragEvent) => {
      if (canManageCommon) {
        const fromKey = basicOrder.draggingKey;
        const fromField = groupedFields.find((f) => f.key === fromKey);
        const toField = groupedFields.find((f) => f.key === targetKey);
        const fromCommon = !!fromField && isCommonBasicLabel(fromField.label, commonOverride);
        const toCommon = !!toField && isCommonBasicLabel(toField.label, commonOverride);
        if (fromField && toField && fromCommon && toCommon && fromField.key !== toField.key) {
          e.preventDefault();
          const labels = groupedFields
            .filter((f) => isCommonBasicLabel(f.label, commonOverride))
            .map((f) => f.label);
          const fi = labels.indexOf(fromField.label);
          const ti = labels.indexOf(toField.label);
          if (fi >= 0 && ti >= 0 && fi !== ti) {
            const next = [...labels];
            next.splice(fi, 1);
            next.splice(ti, 0, fromField.label);
            persistCommonOrder(next);
          }
          basicOrder.handleDragEnd();
          return;
        }
      }
      // 그 외 모든 경우 — 기존 per-app 드래그 그대로.
      basicOrder.handleDrop(targetKey)(e);
    },
    [basicOrder, groupedFields, commonOverride, canManageCommon, persistCommonOrder],
  );

  // ── 칸 편집 핸들러 ──
  const handleAddColumn = useCallback((label: string, type: string) => {
    // custom_<시각> 키 — 혹시 같은 키가 이미 있으면 접미사로 충돌 회피
    const taken = new Set([...ownColumns.map((c) => c.key), ...customColumns.map((c) => c.key)]);
    let key = `custom_${Date.now()}`;
    if (taken.has(key)) key = `custom_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const nextCustom = [...customColumns, { key, label, type }];
    const nextAdded = [...basicAddedColumns, key];
    setCustomColumns(nextCustom);
    setBasicAddedColumns(nextAdded);
    saveConfig({ customColumns: nextCustom, basicAddedColumns: nextAdded });
    setAddOpen(false);
  }, [customColumns, basicAddedColumns, saveConfig, ownColumns]);
  const handleRename = useCallback((key: string, label: string) => {
    const next = label.trim();
    if (!next) return;
    if (isCustomKey(key)) {
      const nextCustom = customColumns.map((c) => (c.key === key ? { ...c, label: next } : c));
      setCustomColumns(nextCustom);
      saveConfig({ customColumns: nextCustom });
    } else {
      const nextLabels = { ...colLabelOverrides, [key]: next };
      setColLabelOverrides(nextLabels);
      saveConfig({ colLabelOverrides: nextLabels });
    }
  }, [customColumns, colLabelOverrides, isCustomKey, saveConfig]);
  const handleChangeType = useCallback((key: string, type: string) => {
    if (isCustomKey(key)) {
      const nextCustom = customColumns.map((c) => (c.key === key ? { ...c, type } : c));
      setCustomColumns(nextCustom);
      saveConfig({ customColumns: nextCustom });
    } else {
      const nextTypes = { ...colTypeOverrides, [key]: type };
      setColTypeOverrides(nextTypes);
      saveConfig({ colTypeOverrides: nextTypes });
    }
  }, [customColumns, colTypeOverrides, isCustomKey, saveConfig]);
  const handleHide = useCallback((key: string) => {
    if (basicHiddenColumns.includes(key)) return;
    const next = [...basicHiddenColumns, key];
    setBasicHiddenColumns(next);
    saveConfig({ basicHiddenColumns: next });
  }, [basicHiddenColumns, saveConfig]);
  const handleUnhide = useCallback((key: string) => {
    const next = basicHiddenColumns.filter((k) => k !== key);
    setBasicHiddenColumns(next);
    saveConfig({ basicHiddenColumns: next });
  }, [basicHiddenColumns, saveConfig]);
  const handleDelete = useCallback((key: string) => {
    if (!isCustomKey(key)) return; // 기본 칸은 삭제 불가(숨김만)
    if (!confirm("이 칸을 삭제하시겠습니까? (모든 사용자에게 적용됩니다)")) return;
    const nextCustom = customColumns.filter((c) => c.key !== key);
    const nextAdded = basicAddedColumns.filter((k) => k !== key);
    const nextLabels = { ...colLabelOverrides }; delete nextLabels[key];
    const nextTypes = { ...colTypeOverrides }; delete nextTypes[key];
    const nextHidden = basicHiddenColumns.filter((k) => k !== key);
    setCustomColumns(nextCustom);
    setBasicAddedColumns(nextAdded);
    setColLabelOverrides(nextLabels);
    setColTypeOverrides(nextTypes);
    setBasicHiddenColumns(nextHidden);
    saveConfig({ customColumns: nextCustom, basicAddedColumns: nextAdded, colLabelOverrides: nextLabels, colTypeOverrides: nextTypes, basicHiddenColumns: nextHidden });
  }, [customColumns, basicAddedColumns, colLabelOverrides, colTypeOverrides, basicHiddenColumns, isCustomKey, saveConfig]);

  // 기본정보 값 입력·저장 — 칸을 클릭해 바로 입력/수정. 저장은 경정청구 항목(_id)에 반영(표시 출처와 동일).
  const entryId = String((row as Record<string, unknown>)["_id"] ?? "");
  const [basicRow, setBasicRow] = useState<Record<string, unknown>>(() => ({ ...(row as Record<string, unknown>) }));
  // 현재 대상의 세대만 보관한다. 오래된 응답이 새 주소나 다른 회사에 적용되지 않게 한다.
  const loadAddressEdit = adapter.api.loadAddressEdit;
  const supportsAddressEdit = adapter.api.supportsAddressEdit;
  const addressEditSupported = !!loadAddressEdit && supportsAddressEdit?.(entryId) !== false;
  const addressKey = baseSection.fields.find((field) => ADDRESS_FIELD_KEYS.includes(field.key))?.key ?? "";
  const basicIdentity = basicRecoveryIdentity(row, ownDomain);
  const makeAddressOwner = () => {
    // 재열기 때 진행 중인 묶음을 즉시 보유한다. 다음 입력 전에 전역 lease가 끝나도 확정값은 이 owner에 남는다.
    // null은 새 관측이 적용됐다는 표시로, 아직 남은 옛 전역 lease를 다시 상속하지 못하게 한다.
    const retainedFieldEdits = new Map<string, BasicFieldEdit | null>();
    basicFieldIntents.forEach((intent, id) => {
      if (!intent.valid || !intent.edit?.open) return;
      const [rowId, key] = JSON.parse(id) as [string, string];
      const bridge = adapter.unsaved;
      if (bridge?.getBasicRecovery && bridge.getBasicRecovery(bridge.makeId(bridge.scope, rowId, key)) !== intent.edit.recovery) return;
      if (rowId === entryId) retainedFieldEdits.set(key, matchesBasicRecoveryIdentity(intent.edit.recovery, basicIdentity) ? intent.edit : null);
    });
    return {
      entryId, bizno, basicIdentity, adapter, source: saveOwnField, loadAddressEdit, supportsAddressEdit, addressEditSupported, addressKey, ownDomain,
      generation: 0, intent: 0, inputVersion: 0, hasValue: false, value: null as unknown, pending: false, active: true,
      // 주소가 아닌 칸의 입력 의도 — 주소 generation 과 무관하고, 소유자(회사)가 바뀌면 함께 버려진다.
      fieldEdits: new Map<string, BasicFieldEdit>(),
      retainedFieldEdits,
      preparation: null as AddressEditPreparation | null,
      preparing: null as Promise<AddressEditPreparation> | null,
      preparationEpoch: 0,
      multiDraft: null as {
        preparation: AddressEditPreparation; intent: number; ownership: AddressCaptureOwnership;
        value: string | number | boolean | null; inputVersion: number; savedInputVersion: number;
        pending: boolean; serial: Promise<AddressEditSaveResult> | null;
        serialVersion: number; failedAttemptId: string | null;
      } | null,
    };
  };
  const addressOwnerRef = useRef(makeAddressOwner());
  if (addressOwnerRef.current.entryId !== entryId || addressOwnerRef.current.bizno !== bizno
    || addressOwnerRef.current.basicIdentity !== basicIdentity
    || addressOwnerRef.current.adapter !== adapter || addressOwnerRef.current.source !== saveOwnField
    || addressOwnerRef.current.loadAddressEdit !== loadAddressEdit
    || addressOwnerRef.current.supportsAddressEdit !== supportsAddressEdit
    || addressOwnerRef.current.addressEditSupported !== addressEditSupported
    || (loadAddressEdit && (addressOwnerRef.current.addressKey !== addressKey || addressOwnerRef.current.ownDomain !== ownDomain))) {
    addressOwnerRef.current = makeAddressOwner();
  }
  const addressOwner = addressOwnerRef.current;
  // 입력 전에 표의 진행 중 복원 객체도 보유한다. 첫 입력 전에 표 lease가 끝나도 같은 객체의 ACK를 읽는다.
  // 뒤늦은 공통·커스텀 칸 정의와 row에 없는 키도 포함한다. 새 row/store를 적용한 null 표시는 다시 상속하지 않는다.
  const unsaved = adapter.unsaved;
  if (unsaved?.getBasicRecovery) {
    const keys = new Set([...Object.keys(row), ...ownColumns.map(field => field.key), ...allBasicFields.map(field => field.key)]);
    for (const key of keys) {
      if (ADDRESS_FIELD_KEYS.includes(key) || addressOwner.fieldEdits.has(key) || addressOwner.retainedFieldEdits.has(key)) continue;
      const recovery = unsaved.getBasicRecovery(unsaved.makeId(unsaved.scope, entryId, key));
      if (recovery) {
        const previousIdentity = recovery.identity;
        if (previousIdentity && !matchesBasicRecoveryIdentity(recovery, basicIdentity)) addressOwner.retainedFieldEdits.set(key, null);
        else {
          recovery.identity ??= basicIdentity;
          addressOwner.retainedFieldEdits.set(key, { latest: {}, open: true, recovery });
        }
      }
    }
  }
  // 복원 동작은 닫힌 창의 setState 대신 현재 열린 창에 연결한다. 정리할 때도 자신의 연결만 지운다.
  useEffect(() => {
    const bridge = unsaved;
    for (const key of new Set([...Object.keys(row), ...allBasicFields.map(field => field.key)])) {
      const id = bridge?.makeId(bridge.scope, entryId, key);
      const recovery = id ? bridge?.getBasicRecovery?.(id) : undefined;
      if (id && recovery?.identity && !matchesBasicRecoveryIdentity(recovery, basicIdentity)) bridge?.resolve(id);
    }
    const bindings = ([...addressOwner.retainedFieldEdits, ...addressOwner.fieldEdits].flatMap(([key, edit]) => edit ? [[key, edit.recovery] as const] : [])).map(([key, recovery]) => {
      const apply: NonNullable<BasicRecovery["applyToDetail"]> = original => {
        if (!(addressOwner.active && addressOwnerRef.current === addressOwner) || (recovery.identity && !matchesBasicRecoveryIdentity(recovery, basicIdentity))) return;
        const edit = addressOwner.fieldEdits.get(key) ?? addressOwner.retainedFieldEdits.get(key);
        if (edit) edit.open = false;
        setBasicRow(current => { const next = { ...current }; if (original.present) next[key] = original.value; else delete next[key]; return next; });
      };
      recovery.applyToDetail = apply;
      return { recovery, apply };
    });
    return () => { for (const { recovery, apply } of bindings) if (recovery.applyToDetail === apply) delete recovery.applyToDetail; };
  });

  // row 객체가 새로 들어오면(저장 후 갱신 등) 값 동기화 — 같은 객체면 입력 중 값 보존.
  // 같은 소유자(회사)면 이전 전달값과 새 전달값이 실제 다른 칸만 반영하고(저장 중인 칸은 현재 입력 유지),
  // 소유자가 바뀌었으면 이전 입력·보호를 버리고 새 row 로 통째로 바꾼다 — row 참조가 그대로여도 소유자(어댑터·저장 함수 등)가 바뀌면 같다.
  const basicRowRef = useRef({ row, owner: addressOwner, applied: row as Record<string, unknown> });
  useEffect(() => {
    const seen = basicRowRef.current;
    if (seen.row === row && seen.owner === addressOwner) return;
    const incoming = row as Record<string, unknown>;
    if (seen.owner !== addressOwner) {
      basicRowRef.current = { row, owner: addressOwner, applied: incoming };
      // 주소 표시의 보호는 행의 별칭 키가 아닌 canonical 값 하나에서 한다.
      setBasicRow((current) => addressOwnerRef.current === addressOwner ? { ...incoming } : current);
      return;
    }
    let previous = seen.applied;
    addressOwner.fieldEdits.forEach((edit, key) => {
      // ACK는 이전 창에서 끝날 수도 있다. 현재 창이 이미 관측한 값과 확정값이 같을 때만 기준을 옮긴다.
      const confirmed = edit.recovery.original;
      if (confirmed && confirmed.present === Object.prototype.hasOwnProperty.call(seen.row, key)
        && (!confirmed.present || sameFieldValue(confirmed.value, (seen.row as Record<string, unknown>)[key]))) {
        previous = { ...previous };
        if (confirmed.present) previous[key] = confirmed.value; else delete previous[key];
      }
    });
    const keep = new Set<string>();
    addressOwner.fieldEdits.forEach((edit, key) => { if (edit.open) keep.add(key); });
    // 보호 중 건너뛴 값은 적용한 비교 기준으로 소비하지 않는다. 완료 시 옛 응답을 재적용하지 않고,
    // 다음 새 row가 같은 값을 다시 주면 그때 실제 변경으로 반영한다.
    const comparisonKeep = new Set(keep);
    addressOwner.fieldEdits.forEach((edit, key) => {
      // 서버가 받아들인 값이 새 조회에도 실렸으면 비교 기준에만 반영한다.
      // 입력 표시는 계속 보호하되, 저장이 끝난 뒤 다른 사용자의 되돌림을 "변경 없음"으로 버리지 않는다.
      const confirmed = edit.recovery.original;
      if (edit.open && confirmed
        && confirmed.present === Object.prototype.hasOwnProperty.call(incoming, key)
        && (!confirmed.present || sameFieldValue(confirmed.value, incoming[key]))) comparisonKeep.delete(key);
    });
    // 이어받은 묶음은 복원 기준만 보유한다. 현재 창에서 입력하기 전 새 행 값이 적용되면 그 값을 우선한다.
    addressOwner.retainedFieldEdits.forEach((edit, key) => {
      if (Object.prototype.hasOwnProperty.call(previous, key) === Object.prototype.hasOwnProperty.call(incoming, key)
        && sameFieldValue(previous[key], incoming[key])) return;
      if (edit) {
        const draft = edit.recovery.draft;
        const hostRecovery = unsaved?.getBasicRecovery?.(unsaved.makeId(unsaved.scope, entryId, key));
        // 부모의 미저장 overlay는 서버의 새 확정값이 아니다. 실제 다른 관측값만 복원 기준으로 쓴다.
        if (hostRecovery === edit.recovery && draft
          && draft.present === Object.prototype.hasOwnProperty.call(incoming, key)
          && (!draft.present || sameFieldValue(draft.value, incoming[key]))) return;
        const value = incoming[key];
        edit.recovery.original = !Object.prototype.hasOwnProperty.call(incoming, key) ? { value: null, present: false }
          : value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean"
            ? { value, present: true } : undefined;
      }
    });
    basicRowRef.current = { row, owner: addressOwner, applied: mergeIncomingRow(previous, previous, incoming, comparisonKeep) };
    setBasicRow((current) => addressOwnerRef.current === addressOwner ? mergeIncomingRow(current, previous, incoming, keep) : current);
  }, [row, addressOwner, entryId, unsaved]);

  // 실제 앱 복구 항목에 연결된 입력만 재열기에 표시한다. 모듈의 진행 중 ACK는 복원 기준만 잇는다.
  useEffect(() => {
    const edits = [...addressOwner.retainedFieldEdits, ...addressOwner.fieldEdits];
    setBasicRow(current => {
      const next = { ...current };
      for (const [key, edit] of edits) if (edit?.open && edit.recovery.draft
        && unsaved?.getBasicRecovery?.(unsaved.makeId(unsaved.scope, entryId, key)) === edit.recovery
        && matchesBasicRecoveryIdentity(edit.recovery, addressOwner.basicIdentity)) {
        if (edit.recovery.draft.present) next[key] = edit.recovery.draft.value; else delete next[key];
      }
      return next;
    });
  }, [addressOwner, entryId, unsaved]);

  // ── 공용 보관함 읽기 — 변경 내역 표시 + 비어 있는 칸만 보관함 값으로 채움(기존 행 값은 보호) ──
  const [basicRecord, setBasicRecord] = useState<BasicRecord | null>(null);
  useEffect(() => {
    addressOwner.active = true;
    // 닫기만 했을 때는 보관함 복구를 유지한다. 고객 식별이 실제 바뀐 경우에만 옛 복구를 끝낸다.
    basicFieldIntents.forEach((intent, id) => {
      const [rowId, key] = JSON.parse(id) as [string, string];
      if (rowId !== entryId || (intent.edit ? matchesBasicRecoveryIdentity(intent.edit.recovery, basicIdentity) : intent.identity === basicIdentity)) return;
      const unsavedId = unsaved?.makeId(unsaved.scope, entryId, key);
      const oldRecovery = unsavedId ? unsaved?.getBasicRecovery?.(unsavedId) : undefined;
      intent.cancel?.();
      if (unsavedId && oldRecovery === intent.edit?.recovery) unsaved?.resolve(unsavedId);
    });
    setBasicRecord(null);
    return () => { addressOwner.active = false; };
  }, [addressOwner, basicIdentity, entryId, unsaved]);
  const [showBasicLog, setShowBasicLog] = useState(false);
  const appLabel = useCallback((a: string) => (a === "erp" ? "ERP" : a === "hive" ? "하이브" : a === "illua" ? "일루아" : a), []);
  const fmtVal = useCallback((v: unknown) => (v == null || v === "" ? "(빈값)" : typeof v === "object" ? JSON.stringify(v) : String(v)), []);
  const fmtAt = useCallback((iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }, []);
  useEffect(() => {
    if (!bizno) { setBasicRecord(null); return; }
    let cancelled = false;
    let generation = addressOwner.generation;
    let addressPending = false;
    // 조회가 출발한 시점의 칸별 입력 의도 — 열려 있던 칸은 null, 닫혀 있던 칸은 그때의 latest.
    const startedIntents = new Map<string, object | null>();
    const sameOwner = () => !cancelled && addressOwner.active && addressOwnerRef.current === addressOwner;
    const currentAddress = () => sameOwner() && addressOwner.generation === generation
      && !addressPending && !addressOwner.pending;
    Promise.resolve().then(() => {
      if (!sameOwner()) return null;
      // 조회가 실제 출발한 시점의 주소 세대로 응답을 대조한다.
      generation = addressOwner.generation; addressPending = addressOwner.pending;
      addressOwner.fieldEdits.forEach((edit, key) => { startedIntents.set(key, edit.open ? null : edit.latest); });
      return adapter.api.loadBasicStore(bizno);
    }).then((rec) => {
      if (!sameOwner() || !rec) return;
      // 저장 중이거나 이 조회가 출발한 뒤 입력 의도가 바뀐 비주소 칸(완료된 의도적 비우기 포함)은 오래된 보관함 값으로 다시 채우지 않는다.
      const editedKeys = new Set<string>();
      addressOwner.fieldEdits.forEach((edit, key) => {
        if (edit.open || startedIntents.get(key) !== edit.latest) editedKeys.add(key);
      });
      const field = addressFieldFromRecord(rec);
      const keepAddress = () => !currentAddress() || (addressOwner.hasValue && !field);
      if (addressOwner.hasValue && !keepAddress() && field) {
        generation = ++addressOwner.generation;
        addressOwner.value = field.value;
      }
      // 현재 GET은 기존 전체 기록을 소비한다. 오래된 주소만 보호하고 다른 칸·이력은 갱신한다.
      setBasicRecord((previous) => sameOwner() ? keepAddress() ? preserveAddressRecord(previous, rec) : rec : previous);
      setBasicRow((r) => {
        if (!sameOwner()) return r;
        const next = { ...r };
        // 표준칸뿐 아니라 공통추가·커스텀 칸까지(allBasicFields) 회사 보관소 값으로 빈칸을 채운다.
        // → 모든 기본정보가 회사 단위로 보관·표시(분야 기록 1순위, 보관소는 빈칸만).
        for (const f of allBasicFields) {
          if (ADDRESS_FIELD_KEYS.includes(f.key) && keepAddress()) continue;
          if (!ADDRESS_FIELD_KEYS.includes(f.key) && editedKeys.has(f.key)) continue;
          const entry = rec.fields[f.label];
          if (entry && entry.value != null && entry.value !== "") {
            const cur = next[f.key];
            // 진행상태는 3앱 완전 동기화(NO.56 사장님 결정 2026-06-21): 값이 있어도 공용 보관함 최신값으로 덮어쓴다.
            // 그 외 칸은 기존대로 '빈 칸만' 채워 기존 값을 보호.
            if (f.label === "진행상태" || cur == null || cur === "") {
              next[f.key] = entry.value;
              const retained = addressOwner.retainedFieldEdits.get(f.key);
              if (retained) {
                const value = entry.value;
                retained.recovery.original = value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? { value, present: true } : undefined;
              }
            }
          }
        }
        return next;
      });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [bizno, allBasicFields, adapter, addressOwner]);

  // 주소가 아닌 칸 저장. 입력은 바로 보이고, 같은 회사·같은 칸의 저장은 행 저장 → 공용 보관함 기록까지 끝난 뒤 다음 입력을 보낸다.
  // 이미 받아들인 입력은 화면(owner)이 닫히거나 바뀌어도 처음 고정한 회사·저장 함수로 끝까지 보낸다 — owner 에 묶는 것은
  // 화면 갱신·알림뿐이다. 앱 보관함 재시도는 화면 수명과 별개로 같은 회사·칸의 최신 입력만 움직인다.
  const saveBasicFieldIntent = useCallback(
    async (key: string, newVal: string | number | boolean | null, fieldId: string) => {
      const owner = addressOwner;
      const acceptedSave = adapter.api.captureOwnFieldSave?.(row) ?? saveOwnField;
      const acceptedStore = adapter.api.captureBasicFieldSave?.() ?? adapter.api.saveBasicField;
      const uiLive = () => owner.active && addressOwnerRef.current === owner;
      const unsaved = adapter.unsaved;
      const rowLabel = String(row["02상호명"] ?? "") || "이 항목";
      const unsavedId = unsaved?.makeId(unsaved.scope, entryId, key);
      const recovery = unsavedId ? unsaved?.getBasicRecovery?.(unsavedId) : undefined;
      const currentValue = basicRow[key];
      const renderedOriginal: BasicFieldOriginal | undefined = !Object.prototype.hasOwnProperty.call(basicRow, key)
        ? { value: null, present: false }
        : currentValue === null || ["string", "number", "boolean"].includes(typeof currentValue)
          ? { value: currentValue as BasicFieldValue, present: true } : undefined;
      // 끝나지 않은 앞선 입력이 있으면 같은 묶음으로 잇고(되돌림 기준 유지), 없으면 지금 화면 값을 기준으로 새로 연다.
      const chain = owner.fieldEdits.get(key);
      const retained = owner.retainedFieldEdits.get(key);
      const intentId = JSON.stringify([entryId, key]);
      const previousIntent = basicFieldIntents.get(intentId);
      // 이 화면에 열린 묶음이 없어도 다른(닫힌) 화면의 입력이 아직 진행 중이면 그 묶음을 잇는다 —
      // 앞 저장이 성공하면 이 입력의 실패도 그 값으로 되돌려야 한다(화면별 기준을 따로 두면 옛 값으로 돌아간다).
      const inherited = !chain?.open && retained !== null && previousIntent?.valid && previousIntent.edit?.open && matchesBasicRecoveryIdentity(previousIntent.edit.recovery, owner.basicIdentity)
        && (!unsaved?.getBasicRecovery || recovery === previousIntent.edit.recovery) ? previousIntent.edit : undefined;
      // 표 되돌리기는 지금 화면의 표 통로가 우선이다. 이전 화면(다른 페이지·닫힌 창)의 통로는 이미 사라진 표를 가리킬 수 있다.
      const hostApplyToTable = unsaved?.applyToTable;
      const applyToTable = (hostApplyToTable ? (original: BasicFieldOriginal) => hostApplyToTable(entryId, key, original) : undefined)
        ?? recovery?.applyToTable;
      const edit: BasicFieldEdit = chain?.open ? chain : retained ?? inherited ?? {
        latest: {}, open: true, recovery: retained === null || (recovery && (recovery.identity !== undefined) && !matchesBasicRecoveryIdentity(recovery, owner.basicIdentity))
          ? { original: renderedOriginal } : recovery ?? { original: renderedOriginal, sourceIdentity: chain?.recovery.sourceIdentity },
      };
      if (applyToTable) edit.recovery.applyToTable = applyToTable;
      if (previousIntent) previousIntent.valid = false;
      const acceptedIdentity = basicRecoveryIdentity({ ...row, ...basicRow, [key]: newVal }, ownDomain);
      const recoveryLifetime = beginRecoveryLifetime(edit.recovery, owner.basicIdentity);
      edit.recovery.draft = { value: newVal, present: true };
      edit.recovery.sourceIdentity ??= owner.basicIdentity;
      edit.recovery.identity = acceptedIdentity;
      const mine: BasicFieldIntent = { valid: true, identity: acceptedIdentity, edit };
      basicFieldIntents.set(intentId, mine);
      edit.latest = mine;
      edit.open = true;
      owner.fieldEdits.set(key, edit);
      owner.retainedFieldEdits.delete(key);
      let lease: ReturnType<NonNullable<UnsavedBridge["beginBasicEdit"]>> | undefined;
      const latest = () => mine.valid && (addressOwnerRef.current.entryId !== owner.entryId
        || matchesBasicRecoveryIdentity(edit.recovery, addressOwnerRef.current.basicIdentity))
        && basicFieldIntents.get(intentId) === mine && (lease?.isCurrent() ?? true);
      // 실패를 막대에 남겨도 되는가 — 페이지가 닫혀 보내기·게시는 막혀도 같은 계정의 실패 입력은 잃지 않는다.
      const reportable = () => mine.valid && (addressOwnerRef.current.entryId !== owner.entryId
        || matchesBasicRecoveryIdentity(edit.recovery, addressOwnerRef.current.basicIdentity))
        && basicFieldIntents.get(intentId) === mine && (lease?.mayReport ? lease.mayReport() : (lease?.isCurrent() ?? true));
      const uiLatest = () => owner.fieldEdits.get(key) === edit && edit.latest === mine;
      const release = () => {
        mine.valid = false;
        if (basicFieldIntents.get(intentId) === mine) basicFieldIntents.delete(intentId);
        lease?.release();
      };
      const finish = () => { if (uiLatest()) edit.open = false; endRecoveryLifetime(edit.recovery, recoveryLifetime); release(); };
      mine.cancel = finish;
      if (unsavedId) lease = unsaved?.beginBasicEdit?.(unsavedId, finish, edit.recovery);
      // 같은 칸의 새 입력은 이전 실패 항목을 먼저 없앤다. host의 old.revert 보존을 새 callback에 넘기지 않는다.
      if (unsavedId) unsaved?.resolve(unsavedId);
      const restore = (original: BasicFieldOriginal): boolean => {
        if (!latest()) return false;
        // 표의 낙관적 행도 함께 복원해야 닫았다 다시 열 때 미저장 값이 되살아나지 않는다.
        edit.recovery.applyToTable?.(original);
        edit.recovery.applyToDetail?.(original);
        if (!latest()) return false;
        finish();
        if (uiLive() && uiLatest()) setBasicRow((r) => {
          if (!uiLive() || !uiLatest()) return r;
          const next = { ...r };
          if (original.present) next[key] = original.value; else delete next[key];
          return next;
        });
        return true;
      };
      const revert = () => { if (edit.recovery.original) restore(edit.recovery.original); else finish(); };
      const fail = (e: unknown) => {
        // 더 새 입력 뒤의 실패는 버린다. 화면 종료만으로 현재 입력의 앱 전체 복구를 버리지 않는다.
        if (!reportable()) return;
        const kind = saveFailureKindOf(e);
        // 화면이 닫힌 뒤의 규칙상 거절은 되돌릴 화면이 없다 — 전처럼 아무것도 바꾸지 않고 막대 항목도 그대로 둔다.
        if (kind === "permanent" && !latest()) return;
        // 앞 입력은 서버에 저장됐는데 마지막 입력이 실패했다 — 부모 목록이 저장된 값을 다시 읽게 한 번 알린다.
        flushBasicRefresh(edit.recovery);
        // 서버가 준 사유(예: 'DB 분류' 위들리 잠금 안내)를 그대로 보여준다 — 일반 문구로 뭉개지 않는다.
        const m = e instanceof Error ? e.message : "";
        // 잠깐 실패(배포 교체·통신 끊김)·로그인 만료면 ★값을 지우지 않는다★ — 앱의 저장 실패 막대에 담아
        // 사용자가 '다시 저장'할 수 있게 한다. 지우면 배포 순간에 친 글자가 통째로 사라진다. 이 동안 칸은 보호(open)된다.
        if (unsaved && kind !== "permanent") {
          unsaved.report({
            id: unsaved.makeId(unsaved.scope, entryId, key), scope: unsaved.scope, rowId: entryId, fieldKey: key,
            rowLabel, fieldLabel: key, value: newVal,
            error: m || `'${key}' 저장에 실패했습니다.`, kind,
            retry: async () => latest() ? resend() : false,
            onCleanup: finish,
            basicRestore: Object.assign(edit.recovery, { apply: restore }),
            revert: edit.recovery.original ? revert : undefined,
          });
          return;
        }
        // 규칙상 저장할 수 없는 값(권한·잠긴 칸·값 오류)은 다시 시도해도 소용없다 → 되돌리고 사유를 알린다.
        revert();
        if (unsavedId) unsaved?.resolve(unsavedId);
        if (uiLive()) alert(m || `'${key}' 저장에 실패했습니다. 다시 시도해 주세요.`);
      };
      // 최초 저장과 보관함 재시도는 같은 한 걸음(행 저장 → 공용 보관함 기록 → onSaved)을 쓴다. 재시도는 같은 칸 줄을 한 번만 타며
      // (줄 안에서 send 를 다시 줄 세우지 않는다), 순서가 왔을 때도 더 새 입력이 없을 때만 원래 대상으로 보낸다.
      // 재시도 실패는 새로 알리지 않고 보관함 항목을 그대로 둔다. 이미 받아들인 최초 저장은 화면이 닫혀도 끝까지 간다.
      const attempt = async (retry: boolean): Promise<{ value: boolean; stored: Promise<void>; completed?: () => boolean }> => {
        const noMore = Promise.resolve();
        if (retry && !latest()) return { value: false, stored: noMore };
        let result: unknown;
        try {
          result = retry
            ? await acceptedSave(entryId, key, newVal, undefined, { shouldContinue: latest })
            : await acceptedSave(entryId, key, newVal);
        } catch (e) {
          if (!retry || saveFailureKindOf(e) === "permanent") fail(e);
          return { value: false, stored: noMore };
        }
        // 이미 출발한 요청은 취소한 척하지 않는다. 더 새 입력이 생긴 재시도라도 행 저장은 실제로 됐으니
        // 확정값은 그 값으로 맞춘다. 취소된 재시도는 새 공용 기록을 시작하지 않는다. 화면·막대는 바꾸지 않는다.
        // row ACK는 실제 확정 근거다. store 대기 중 막대의 되돌림도 같은 descriptor를 읽는다.
        edit.recovery.original = { value: newVal, present: true };
        acknowledgeBasicRecovery(edit.recovery, acceptedIdentity);
        // 저장 응답보다 먼저 이 값을 받은 경우에도 그 관측을 확정 뒤 비교 기준으로 쓴다.
        const observed = basicRowRef.current;
        if (observed.owner === owner && Object.prototype.hasOwnProperty.call(observed.row, key)
          && sameFieldValue((observed.row as Record<string, unknown>)[key], newVal)) {
          observed.applied = { ...observed.applied, [key]: newVal };
        }
        if (unsavedId) {
          const currentRecovery = unsaved?.getBasicRecovery?.(unsavedId);
          const currentIdentity = currentRecovery ? currentRecovery.identity : undefined;
          const ownsCurrentRecovery = !unsaved?.getBasicRecovery || currentRecovery === edit.recovery;
          if (ownsCurrentRecovery && (!currentIdentity || currentIdentity === owner.basicIdentity)
            && (!basicFieldIntents.get(intentId) || basicFieldIntents.get(intentId)?.identity === owner.basicIdentity)) {
            unsaved?.noteBasicServerValue?.(unsavedId, { value: newVal, present: true });
          }
        }
        if (result != null && typeof result === "object" && Object.prototype.hasOwnProperty.call(result, "atomicAddress")) {
          // 주소가 아닌 칸에 주소 확인증이 붙으면 칸이 맞지 않는다. 저장 실패로 바꾸거나 공용 PUT 으로 재전송하지 않는다.
          const read = uiLive() ? ++owner.generation : 0;
          const reread = (async () => {
            if (!read) return;
            alert("주소 저장 확인이 필요합니다. 현재 정보를 다시 불러옵니다.");
            try {
              const rec = await adapter.api.loadBasicStore(bizno);
              if (!addressFieldFromRecord(rec) || !uiLive() || owner.generation !== read) return;
              const applied = ++owner.generation;
              setBasicRecord((previous) => uiLive() && owner.generation === applied ? mergeAddressRecord(previous, rec as BasicRecord) : previous);
            } catch { /* 저장 확인 필요 상태 유지 */ }
          })();
          return { value: false, stored: reread.then(finish) };
        }
        // 공통·커스텀 칸 모두 회사 보관소(basic-store)에도 기록(누가·앱·이전→새값) — 실패해도 행 저장은 유지.
        // 커스텀칸은 그 칸의 라벨(keyToFieldId)을 보관소 키로 사용 → 읽기 빈칸채움(allBasicFields 루프)이 같은 라벨로 되읽음.
        // 이 기록이 끝나야 같은 칸의 다음 입력이 출발한다.
        if (retry && !latest()) return { value: false, stored: noMore };
        let stored: Promise<void> = noMore;
        if (fieldId && bizno) {
          // 행 저장 대기가 끝나고 공용 PUT이 실제 출발할 때 주소 세대를 관측한다.
          let putGeneration = owner.generation;
          const addressPending = owner.pending;
          const currentAddress = () => uiLive() && owner.generation === putGeneration && !addressPending && !owner.pending;
          stored = (async () => {
            try {
              const rec = await acceptedStore.call(adapter.api, bizno, "erp", fieldId, newVal);
              if (!uiLive() || !latest() || !rec) return;
              const field = addressFieldFromRecord(rec);
              const keepAddress = () => !currentAddress() || (owner.hasValue && !field);
              if (owner.hasValue && !keepAddress() && field) {
                putGeneration = ++owner.generation;
                owner.value = field.value;
              }
              setBasicRecord((previous) => uiLive() && latest() ? keepAddress() ? preserveAddressRecord(previous, rec) : rec : previous);
            } catch {
              // 행 저장은 유지한다. 공용 PUT 실패로 입력을 재전송하지 않는다.
            }
          })();
        }
        let completed = false;
        const finished = stored.then(() => {
          const current = latest();
          completed = !retry || current;
          // 재시도는 공용 기록까지 완료한 뒤 자신의 실패 항목을 정리한다. 최초 성공에는 실패 항목이 없다.
          if (retry && current && unsavedId) unsaved?.resolve(unsavedId);
          finish();
        });
        const saved = { value: true, stored: finished, completed: () => completed };
        if (!retry) {
          if (!(edit.recovery.lifetime !== recoveryLifetime && edit.recovery.lifetime?.active)) { delete edit.recovery.pendingRefresh; onSaved?.(); }
          else edit.recovery.pendingRefresh = onSaved;
        }
        return saved;
      };
      const host = unsavedId && unsaved?.runBasicWrite
        ? (task: () => Promise<void>) => unsaved.runBasicWrite!(unsavedId, task) : undefined;
      const send = (): Promise<boolean> => runBasicFieldSequence(entryId, key, () => attempt(false), host);
      // 한 실패 항목의 재시도는 공용 기록까지 하나만 허용한다. 중복 클릭을 뒤에 쌓으면 그 사이
      // 표에서 새 값을 저장해 막대가 없어져도 대기 중인 옛 값이 다시 전송될 수 있다.
      let retryInFlight = false;
      const resend = (): Promise<boolean> => {
        if (retryInFlight) return Promise.resolve(false);
        retryInFlight = true;
        let stored = Promise.resolve();
        let completed = () => false;
        return runBasicFieldSequence(entryId, key, async () => {
          const done = await attempt(true);
          stored = done.stored;
          completed = done.completed ?? (() => false);
          return done;
        }, host).then(async value => {
          await stored;
          const ok = value && completed();
          if (ok) { delete edit.recovery.pendingRefresh; onSaved?.(); }
          return ok;
        }).finally(() => { retryInFlight = false; });
      };
      setBasicRow((r) => uiLive() ? { ...r, [key]: newVal } : r);
      await send();
    },
    [addressOwner, adapter, basicRow, bizno, entryId, onSaved, ownDomain, row, saveOwnField],
  );

  const handleBasicUpdate = useCallback(
    async (key: string, newVal: string | number | boolean | null) => {
      if (isNew) { onDraftChange?.(key, newVal); return; } // 신규 등록: 서버 저장 대신 임시 보관
      if (!entryId) return;
      if (ADDRESS_FIELD_KEYS.includes(key) && addressEditSupported) {
        if (addressOwner.active && addressOwnerRef.current === addressOwner) alert("주소 편집 정보를 먼저 준비해 주세요.");
        return;
      }
      // await 전에 이번 대상과 값을 고정한다. 서버의 실제 키(27/52)는 같은 주소 의미로 대조한다.
      const fieldId = ADDRESS_FIELD_KEYS.includes(key) ? ADDRESS_FIELD_ID
        : commonFieldIdForKey(key) || keyToFieldId.get(key) || "";
      const target = { entryId, key, fieldId, bizno, value: String(newVal ?? "") };
      const owner = addressOwner;
      const sameOwner = () => owner.active && addressOwnerRef.current === owner;
      if (!sameOwner()) return;
      // 주소가 아닌 칸은 칸별 입력 의도·직렬 저장 경로로 보낸다. 아래는 주소 칸 전용(세대·확인증 규칙) — 기존 그대로.
      if (!ADDRESS_FIELD_KEYS.includes(key)) { await saveBasicFieldIntent(key, newVal, fieldId); return; }
      const isAddress = ADDRESS_FIELD_KEYS.includes(key);
      const prev = isAddress ? owner.hasValue ? owner.value
        : resolveBasicFieldValue(basicRow, detail, key, ADDRESS_FIELD_KEYS) : basicRow[key];
      if (isAddress) {
        owner.generation++; owner.hasValue = true; owner.value = newVal ?? ""; owner.pending = true;
      }
      let generation = owner.generation;
      const current = () => sameOwner() && owner.generation === generation;
      let finished = false;
      let inFlight = false;
      const settle = () => {
        generation = ++owner.generation;
        if (isAddress) owner.pending = false;
        finished = true;
      };
      const applyAddress = (rec: unknown) => {
        const field = addressFieldFromRecord(rec);
        if (!field || !current()) return;
        // 저장 중 시작한 조회/PUT 응답도 무효화하고, 과거 전체 기록 대신 주소만 갱신한다.
        settle();
        setBasicRecord((previous) => current() ? mergeAddressRecord(previous, rec as BasicRecord) : previous);
        if (isAddress) owner.value = field.value;
        if (isAddress) setBasicRow((r) => current() ? { ...r, [key]: field.value } : r);
      };
      const revert = () => {
        if (!sameOwner() || (isAddress && (!current() || finished))) return;
        if (isAddress) { settle(); owner.value = prev; }
        setBasicRow((r) => sameOwner() && (!isAddress || current()) ? { ...r, [key]: prev } : r);
      };
      setBasicRow((r) => sameOwner() && (!isAddress || current()) ? { ...r, [key]: newVal } : r);
      // 최초 저장과 retry가 같은 응답 검문/실패 경계를 실행한다. retry는 세대를 새로 만들지 않는다.
      const persist = async (): Promise<boolean> => {
        if (!sameOwner() || (isAddress && (!current() || finished || inFlight))) return false;
        inFlight = true;
        try {
          const result = await saveOwnField(target.entryId, target.key, newVal);
          const claimsAtomic = result != null && typeof result === "object"
            && Object.prototype.hasOwnProperty.call(result, "atomicAddress");
          if (claimsAtomic || (isAddress && result === null)) {
            const receipt = (result as { atomicAddress?: unknown } | null)?.atomicAddress;
            if (!matchesAddressReceipt(receipt, target)) {
              if (!current()) return false;
              settle();
              alert("주소 저장 확인이 필요합니다. 현재 정보를 다시 불러옵니다.");
              // 확인 실패를 저장 실패로 바꾸지 않는다. 재전송·되돌리기·실패 장부 등록도 하지 않는다.
              try { applyAddress(await adapter.api.loadBasicStore(target.bizno)); } catch { /* 저장 확인 필요 상태 유지 */ }
              return false;
            }
            if (!current()) return false;
            applyAddress(receipt.record);
            adapter.unsaved?.resolve(adapter.unsaved.makeId(adapter.unsaved.scope, target.entryId, target.key));
            onSaved?.();
            return true;
          }
          if (!sameOwner() || (isAddress && !current())) return false;
          if (isAddress) settle();
          adapter.unsaved?.resolve(adapter.unsaved.makeId(adapter.unsaved.scope, entryId, key));
          // 공통·커스텀 칸 모두 회사 보관소(basic-store)에도 기록(누가·앱·이전→새값) — 실패해도 행 저장은 유지.
          // 커스텀칸은 그 칸의 라벨(keyToFieldId)을 보관소 키로 사용 → 읽기 빈칸채움(allBasicFields 루프)이 같은 라벨로 되읽음.
          if (fieldId && bizno) {
            if (isAddress) owner.pending = true;
            // 행 저장 대기가 끝나고 공용 PUT이 실제 출발할 때 주소 세대를 관측한다.
            let putGeneration = owner.generation;
            const addressPending = owner.pending;
            const currentAddress = () => sameOwner() && owner.generation === putGeneration
              && !addressPending && !owner.pending;
            void adapter.api.saveBasicField(target.bizno, "erp", target.fieldId, newVal).then((rec) => {
              if (!sameOwner()) return;
              if (isAddress) {
                if (!current()) return;
                if (addressFieldFromRecord(rec)) applyAddress(rec);
                else settle();
              } else if (rec) {
                const field = addressFieldFromRecord(rec);
                const keepAddress = () => !currentAddress() || (owner.hasValue && !field);
                if (owner.hasValue && !keepAddress() && field) {
                  putGeneration = ++owner.generation;
                  owner.value = field.value;
                }
                setBasicRecord((previous) => sameOwner() ? keepAddress() ? preserveAddressRecord(previous, rec) : rec : previous);
              }
            }).catch(() => {
              if (isAddress && current()) settle();
              // 행 저장은 유지한다. 공용 PUT 실패로 입력을 재전송하지 않는다.
            });
          }
          if (sameOwner() && (!isAddress || current())) onSaved?.();
          return true;
        } catch (e) {
          if (!sameOwner() || (isAddress && !current())) return false;
          // 서버가 준 사유(예: 'DB 분류' 위들리 잠금 안내)를 그대로 보여준다 — 일반 문구로 뭉개지 않는다.
          const m = e instanceof Error ? e.message : "";
          const kind = saveFailureKindOf(e);
          const bridge = adapter.unsaved;
          // 잠깐 실패(배포 교체·통신 끊김)·로그인 만료면 ★값을 지우지 않는다★ — 앱의 저장 실패 막대에 담아
          // 사용자가 '다시 저장'할 수 있게 한다. 지우면 배포 순간에 친 글자가 통째로 사라진다.
          if (bridge && kind !== "permanent") {
            const id = bridge.makeId(bridge.scope, entryId, key);
            bridge.report({
              id, scope: bridge.scope, rowId: entryId, fieldKey: key,
              rowLabel: String(row["02상호명"] ?? "") || "이 항목",
              fieldLabel: key, value: newVal,
              error: m || `'${key}' 저장에 실패했습니다.`, kind,
              retry: isAddress ? persist : async () => {
                try { await saveOwnField(entryId, key, newVal); return true; } catch { return false; }
              },
              revert,
            });
            return false;
          }
          // 규칙상 저장할 수 없는 값(권한·잠긴 칸·값 오류)은 다시 시도해도 소용없다 → 되돌리고 사유를 알린다.
          revert();
          alert(m || `'${key}' 저장에 실패했습니다. 다시 시도해 주세요.`);
          return false;
        } finally {
          inFlight = false;
        }
      };
      await persist();
    },
    [basicRow, detail, entryId, onSaved, commonFieldIdForKey, keyToFieldId, bizno, isNew, onDraftChange, saveOwnField, adapter, addressOwner, addressEditSupported, saveBasicFieldIntent, row],
  );

  const [, setAddressPreparationVersion] = useState(0);
  const prepareAddress = useCallback((): Promise<AddressEditPreparation> => {
    const owner = addressOwner;
    const live = () => owner.active && addressOwnerRef.current === owner;
    if (!live() || !owner.addressEditSupported || !owner.loadAddressEdit || isNew || !owner.entryId || !owner.addressKey) {
      return Promise.reject(new Error("주소 편집 대상을 확인해 주세요."));
    }
    if (owner.preparation) return Promise.resolve(owner.preparation);
    if (owner.preparing) return owner.preparing;
    const epoch = ++owner.preparationEpoch;
    const promise = Promise.resolve().then(() => {
      if (!live() || owner.preparationEpoch !== epoch) throw new Error("주소 편집 대상이 바뀌었습니다.");
      return owner.loadAddressEdit!(owner.entryId, owner.addressKey, owner.bizno);
    }).then((result) => {
      if (!live() || owner.preparationEpoch !== epoch) throw new Error("주소 편집 대상이 바뀌었습니다.");
      const prepared = cloneAddressPreparation(result, {
        entryId: owner.entryId, key: owner.addressKey, bizno: owner.bizno,
      });
      if (!prepared) throw new Error("주소 편집 정보를 확인할 수 없습니다. 다시 열어 주세요.");
      owner.preparation = prepared;
      setAddressPreparationVersion((version) => version + 1);
      return prepared;
    }).finally(() => {
      if (owner.preparationEpoch === epoch) owner.preparing = null;
    });
    owner.preparing = promise;
    return promise;
  }, [addressOwner, isNew]);
  useEffect(() => {
    if (addressEditSupported && !isNew && entryId && addressKey) void prepareAddress().catch(() => {});
  }, [addressEditSupported, isNew, entryId, addressKey, prepareAddress]);

  const saveCapturedAddress = useCallback(async (
    preparation: AddressEditPreparation, intent: number, key: string,
    newVal: string | number | boolean | null, inputVersion: number,
    ownership: AddressCaptureOwnership,
    storeExpectation?: Readonly<{ attemptId: string | undefined }>, uiOpen?: () => boolean,
  ): Promise<AddressEditSaveResult> => {
    const owner = addressOwner;
    const stopped: AddressEditSaveResult = Object.freeze({ kind: "stopped" });
    if (!owner.active || !owner.addressEditSupported || addressOwnerRef.current !== owner || owner.intent !== intent) return stopped;
    const capturedDraft = owner.multiDraft;
    const { bridge, id, edit } = ownership;
    let attemptOwnership: AddressUnsavedAttemptOwnership | null = null;
    if (edit) {
      if (!addressOwnershipCurrent(edit)) return stopped;
      try { attemptOwnership = edit.beginAttempt(); } catch { return stopped; }
      if (!attemptOwnership) return stopped;
    }
    const priorAttemptId = edit ? undefined : storeExpectation ? storeExpectation.attemptId : id ? bridge?.getCurrentAttemptId?.(id) : undefined;
    // 값/대상/관측/전송 함수는 이 시도 하나에 고정한다. UI 수명과는 별개다.
    const attempt = Object.freeze({
      attemptId: globalThis.crypto.randomUUID(), entryId: owner.entryId, key, bizno: owner.bizno,
      fieldId: ADDRESS_FIELD_ID, value: newVal, context: preparation.editContext,
      previousValue: preparation.value, source: owner.source, intent, inputVersion, ownership: attemptOwnership,
    });
    const state = { inFlight: false, finished: false, reported: false,
      retryOwnership: attempt.ownership, execution: null as object | null };
    const transmissionCurrent = (handle: AddressUnsavedAttemptOwnership | null) => {
      if (addressOwnerRef.current !== owner || state.finished) return false;
      // Provider가 허용한 새 실행은 미사용 B의 UI intent와 별개다.
      if (handle) return addressOwnershipCurrent(handle);
      if (owner.intent !== attempt.intent) return false;
      if (!id || !bridge?.getCurrentAttemptId) return true;
      try {
        const stored = bridge.getCurrentAttemptId(id);
        return state.reported ? stored === attempt.attemptId
          : stored === undefined || stored === attempt.attemptId || stored === priorAttemptId;
      } catch { return false; }
    };
    const uiCurrent = () => owner.active && addressOwnerRef.current === owner && owner.intent === attempt.intent
      && owner.inputVersion === attempt.inputVersion && (!uiOpen || uiOpen());
    const persist = async (retry = false): Promise<AddressEditSaveResult> => {
      if (state.finished || state.inFlight || addressOwnerRef.current !== owner) return stopped;
      let handle = state.retryOwnership;
      if (retry && handle?.beginRetry) {
        try { handle = handle.beginRetry(); } catch { return stopped; }
        if (!handle) return stopped;
      }
      if (!transmissionCurrent(handle)) return stopped;
      // 최신 핸들은 다음 명시 호출에만 쓴다. 이미 시작한 실행은 자기 핸들을 끝까지 보유한다.
      const executionOwnership = handle;
      const executionId = Object.freeze({});
      let ended = false;
      state.retryOwnership = executionOwnership;
      state.execution = executionId;
      const current = () => !ended && state.execution === executionId && transmissionCurrent(executionOwnership);
      const execution: AddressSaveExecution = Object.freeze({ shouldContinue: current });
      const revert = () => {
        if (state.execution !== executionId || !transmissionCurrent(executionOwnership)) return;
        if (executionOwnership && !executionOwnership.resolve()) return;
        state.finished = true;
        if (!uiCurrent()) return;
        const revertedIntent = ++owner.intent;
        ++owner.generation; owner.pending = false; owner.value = attempt.previousValue;
        owner.multiDraft = null;
        setBasicRow((previous) => owner.active && addressOwnerRef.current === owner
          && owner.intent === revertedIntent && owner.inputVersion === attempt.inputVersion
          ? { ...previous, [key]: attempt.previousValue } : previous);
      };
      state.inFlight = true;
      try {
        if (!current()) return stopped;
        const result = await attempt.source(attempt.entryId, attempt.key, attempt.value, attempt.context, execution);
        if (!current()) return stopped;
        const receipt = result != null && typeof result === "object" && !Array.isArray(result)
          && Object.prototype.hasOwnProperty.call(result, "atomicAddress")
          ? (result as { atomicAddress?: unknown }).atomicAddress : undefined;
        if (!matchesPreparedAddressReceipt(receipt, {
          entryId: attempt.entryId, key: attempt.key, fieldId: attempt.fieldId, bizno: attempt.bizno,
          value: String(attempt.value ?? ""), context: attempt.context,
        })) {
          throw Object.assign(new Error("주소 저장 확인이 필요합니다. 입력값을 보관했습니다."), { saveFailureKind: "confirmation-needed" });
        }
        const nextPreparation = cloneAddressPreparation({
          value: receipt.value, editContext: { ...attempt.context, observation: receipt.observation },
        }, { entryId: attempt.entryId, key: attempt.key, bizno: attempt.bizno });
        if (!nextPreparation) throw Object.assign(new Error("주소 저장 확인이 필요합니다. 입력값을 보관했습니다."), {
          saveFailureKind: "confirmation-needed",
        });
        // 첫 성공은 앞 실패를, 재시도 성공은 자기 실패만 조건부로 정리한다.
        if (executionOwnership) {
          if (!executionOwnership.resolve()) return stopped;
        } else if (id) bridge?.resolve(id, state.reported ? attempt.attemptId : priorAttemptId ?? attempt.attemptId);
        state.finished = true;
        const draft = owner.multiDraft;
        if (draft && draft === capturedDraft && draft.intent === attempt.intent && draft.ownership === ownership) {
          // boolean retry 밖에서도 자기 receipt의 관측을 보존한다. A 성공은 최신 B 저장이 아니다.
          draft.preparation = nextPreparation;
          draft.savedInputVersion = Math.max(draft.savedInputVersion, attempt.inputVersion);
          draft.failedAttemptId = null;
          if (retry || (uiOpen && !uiOpen())) {
            ++draft.serialVersion;
            draft.serial = null;
            draft.pending = false;
          }
        }
        if (uiCurrent()) {
          ++owner.generation; owner.pending = false; owner.hasValue = true; owner.value = receipt.value;
          setBasicRecord((previous) => uiCurrent() ? mergeAddressRecord(previous, receipt.record) : previous);
          setBasicRow((previous) => uiCurrent() ? { ...previous, [key]: receipt.value } : previous);
          if (uiCurrent()) onSaved?.();
        }
        return Object.freeze({ kind: "saved", preparation: nextPreparation });
      } catch (error) {
        if (!current()) return stopped;
        const message = error instanceof Error ? error.message : "";
        if (bridge && id) {
          // 403/409와 확인 불가 응답도 고정 입력을 지우지 않는다. 옛 A는 후속 B를 재등록하지 못한다.
          const entry: Parameters<UnsavedBridge["report"]>[0] = {
            id, attemptId: attempt.attemptId, restorable: false,
            scope: bridge.scope, rowId: attempt.entryId, fieldKey: attempt.key,
            rowLabel: String(row["02상호명"] ?? "") || "이 항목", fieldLabel: key, value: attempt.value,
            error: message || "주소 저장에 실패했습니다.", kind: saveFailureKindOf(error),
            retry: async () => (await persist(true)).kind === "saved", revert,
          };
          if (executionOwnership) {
            if (!executionOwnership.report(entry)) { state.finished = true; return stopped; }
          } else bridge.report(entry);
          state.reported = true;
        } else if (uiCurrent()) alert(message || "주소 저장에 실패했습니다. 입력값을 확인해 주세요.");
        const draft = owner.multiDraft;
        if (draft && draft === capturedDraft && draft.intent === attempt.intent && draft.ownership === ownership) draft.failedAttemptId = attempt.attemptId;
        return stopped;
      } finally {
        ended = true;
        state.inFlight = false;
      }
    };
    return persist();
  }, [addressOwner, onSaved, row]);

  const captureAddressEdit = useCallback((key: string, isOpen: () => boolean = () => true): FieldEditCapture | null | Promise<FieldEditCapture | null> => {
    const owner = addressOwner;
    if (!owner.active || !owner.addressEditSupported || addressOwnerRef.current !== owner || !owner.loadAddressEdit || key !== owner.addressKey) return null;
    // 같은 소유자의 미전송 입력/진행 중 시도는 입력창 수명과 별개로 보존한다.
    const retained = owner.multiDraft && owner.multiDraft.intent === owner.intent
      && (owner.multiDraft.pending || owner.multiDraft.inputVersion !== owner.multiDraft.savedInputVersion)
      ? owner.multiDraft : null;
    let ownership = retained?.ownership;
    if (!ownership) {
      const bridge = owner.adapter.unsaved;
      const id = bridge?.makeId(bridge.scope, owner.entryId, key);
      let edit: AddressUnsavedEditOwnership | null = null;
      if (bridge && bridge.beginAddressEdit !== undefined) {
        if (typeof bridge.beginAddressEdit !== "function" || !id) return null;
        try { edit = freezeAddressEditOwnership(bridge.beginAddressEdit(id)); } catch { return null; }
        if (!edit) return null;
      }
      ownership = Object.freeze({ bridge, id, edit });
    }
    const fixedOwnership = ownership;
    if (fixedOwnership.edit && !addressOwnershipCurrent(fixedOwnership.edit)) {
      if (!retained) fixedOwnership.edit.cancelUnused();
      return null;
    }
    const intent = retained ? retained.intent : ++owner.intent;
    if (!retained) owner.multiDraft = null;
    const fixedSave = saveCapturedAddress;
    let used = false;
    let released = false;
    let unusedCancelled = false;
    const cancelUnused = () => {
      if (used || retained || unusedCancelled) return;
      unusedCancelled = true;
      fixedOwnership.edit?.cancelUnused();
    };
    const isCurrent = () => !released && isOpen() && owner.active && addressOwnerRef.current === owner && owner.intent === intent
      && (!fixedOwnership.edit || addressOwnershipCurrent(fixedOwnership.edit));
    const capture = (prepared: AddressEditPreparation): FieldEditCapture | null => {
      if (!isCurrent()) {
        cancelUnused();
        if (addressOwnerRef.current === owner && owner.intent === intent) {
          ++owner.preparationEpoch; owner.preparation = null; owner.preparing = null;
        }
        return null;
      }
      ++owner.generation; owner.pending = true; owner.hasValue = true; owner.value = retained ? retained.value : prepared.value;
      setAddressPreparationVersion((version) => version + 1);
      const draft = retained ?? {
        preparation: prepared, intent, ownership: fixedOwnership, value: prepared.value as string | number | boolean | null,
        inputVersion: owner.inputVersion, savedInputVersion: owner.inputVersion,
        pending: false, serial: null as Promise<AddressEditSaveResult> | null,
        serialVersion: 0, failedAttemptId: null as string | null,
      };
      const stopped: AddressEditSaveResult = Object.freeze({ kind: "stopped" });
      const publishInput = (value: string | number | boolean | null) => {
        const inputVersion = ++owner.inputVersion;
        ++owner.generation; owner.hasValue = true; owner.value = value ?? ""; owner.pending = true;
        setBasicRow((previous) => isCurrent() && owner.inputVersion === inputVersion ? { ...previous, [key]: value } : previous);
        return inputVersion;
      };
      return Object.freeze({
        initialValue: retained ? retained.value : prepared.value, isCurrent,
        onUpdate: (requestedKey: string, value: string | number | boolean | null) => {
          if (!isCurrent() || used || requestedKey !== key) return;
          used = true;
          const inputVersion = publishInput(value);
          return fixedSave(prepared, intent, key, value, inputVersion, fixedOwnership).then(() => {});
        },
        onToggle: (requestedKey: string, value: string | number | boolean | null) => {
          if (!isCurrent() || requestedKey !== key) return;
          used = true;
          // 입력은 지금 고정하고 관측은 직전의 검증된 자기 성공에서 한 번만 할당한다.
          const entered = Object.freeze({ value, inputVersion: publishInput(value) });
          draft.value = entered.value; draft.inputVersion = entered.inputVersion;
          owner.multiDraft = draft;
          const { bridge, id, edit } = fixedOwnership;
          // 같은 편집의 A 알림만 지운 경우에는 원래 준비값으로 다음 명시 CAS를 허용한다.
          // foreign 항목/편집은 isCurrent에서 거절하며 GET으로 관측을 바꾸지 않는다.
          const dismissed = draft.failedAttemptId !== null && edit && id && bridge?.getCurrentAttemptId
            && addressOwnershipCurrent(edit) && bridge.getCurrentAttemptId(id) === undefined;
          if (dismissed || (!draft.pending && draft.failedAttemptId === null)) {
            ++draft.serialVersion;
            draft.serial = null;
            draft.failedAttemptId = null;
          }
          draft.pending = true;
          const serialVersion = draft.serialVersion;
          const firstStoreAttempt = !edit && id ? bridge?.getCurrentAttemptId?.(id) : undefined;
          const send = (baseline: AddressEditPreparation, storeAttemptId: string | undefined): Promise<AddressEditSaveResult> => isCurrent() && draft.serialVersion === serialVersion
            ? fixedSave(baseline, intent, key, entered.value, entered.inputVersion, fixedOwnership, Object.freeze({ attemptId: storeAttemptId }), isCurrent)
            : Promise.resolve(stopped);
          const serial = draft.serial ? draft.serial.then((result) => result.kind === "saved"
            ? send(result.preparation, undefined) : stopped) : send(draft.preparation, firstStoreAttempt);
          draft.serial = serial;
          return serial.then((result) => {
            if (draft.serialVersion !== serialVersion) return;
            if (result.kind === "saved") {
              draft.preparation = result.preparation;
              draft.savedInputVersion = Math.max(draft.savedInputVersion, entered.inputVersion);
            }
            if (draft.serial === serial) draft.pending = false;
          });
        },
        release: () => {
          if (released) return;
          cancelUnused();
          released = true;
          if (addressOwnerRef.current !== owner || owner.intent !== intent) return;
          ++owner.preparationEpoch; owner.preparation = null; owner.preparing = null;
          // 저장을 시작한 입력기는 닫혀도 attempt를 취소하지 않는다.
          if (!used && !retained) {
            ++owner.intent; ++owner.generation; owner.pending = false;
            if (owner.active) setAddressPreparationVersion((version) => version + 1);
          }
        },
      });
    };
    if (retained) return capture(retained.preparation);
    if (owner.preparation) return capture(owner.preparation);
    return prepareAddress().then(capture).catch((error) => {
      const canAlert = isCurrent();
      cancelUnused();
      if (canAlert) alert(error instanceof Error ? error.message : "주소 편집 정보를 준비하지 못했습니다.");
      return null;
    });
  }, [addressOwner, prepareAddress, saveCapturedAddress]);

  return (
    <div className="p-4 space-y-4">
      {/* 기본 식별 정보 — 칸을 클릭해 값 입력·수정. 관리자는 우측 "탭 편집"으로 칸 추가·순서·이름·형식·숨김·삭제. */}
      <div className={stacked
        // 3분할에선 카드 안 머리가 아니라 **칸 전체 폭 머리 밴드**로 — 가운데 분야 탭 줄·레일 머리와
        // 같은 높이(48)·같은 위치에서 시작해야 세 칸 상단이 한 줄로 보인다(사장님 2026-08-30).
        ? "border border-wedly-bd bg-white overflow-hidden -mx-4 -mt-4 rounded-none border-x-0 border-t-0"
        : "rounded-xl border border-wedly-bd bg-white overflow-hidden"}>
        {stacked && hideHeader
          ? (toolsSlot
            ? createPortal(
                <div className="flex items-center gap-1.5">
                  {isAdmin && (
                    <>
                      <CommonFieldsLauncher
                        compact
                        appSpecificLabels={[...ERP_APP_BASIC_FIELDS.map((f) => f.label), ...addedBasicLabels]}
                        ownColumns={pickerOwnColumns}
                        reservedLabels={allBasicFields.map((f) => f.label)}
                        loadDefs={adapter.api.loadBasicFieldDefs ? () => adapter.api.loadBasicFieldDefs!(ownDomain) : undefined}
                        saveDefs={adapter.api.saveBasicFieldDefs ? (fields) => adapter.api.saveBasicFieldDefs!(ownDomain, fields as Array<Record<string, unknown>>) : undefined}
                        canManageCommon={adapter.appName === "ERP"}
                        onChanged={() => { setDefsReloadKey((k) => k + 1); refreshCommonFieldsOverride().then(setCommonOverride); }}
                      />
                      <SectionAdminMenu
                        compact
                        sectionId="basic"
                        sectionLabel={baseSection.label || "기본정보"}
                        onAddColumn={() => setAddOpen(true)}
                        onToggleEditMode={toggleEditMode}
                        editMode={editMode}
                        onShowHiddenColumns={() => { setShowHidden((v) => !v); setEditMode(false); setDeleteMode(false); }}
                        hiddenCount={hiddenBasicFields.length}
                        onToggleDeleteMode={toggleDeleteMode}
                        deleteMode={deleteMode}
                        onResetOrder={basicOrder.resetOrder}
                        hasCustomOrder={basicOrder.hasCustomOrder}
                      />
                    </>
                  )}
                </div>,
                toolsSlot,
              )
            : null)
          : (
        <div className={`px-4 ${stacked ? "bg-wedly-bg-gray" : "bg-wedly-bg-gray/50"} border-b border-wedly-bd/60 flex items-center justify-between gap-2 ${stacked ? "h-12" : "py-2.5"}`}>
          <span className="text-[12px] font-semibold text-wedly-t2">{baseSection.label || "기본정보"}</span>
          {isAdmin && (
            <div className="flex items-center gap-1.5">
              <CommonFieldsLauncher
                appSpecificLabels={[...ERP_APP_BASIC_FIELDS.map((f) => f.label), ...addedBasicLabels]}
                ownColumns={pickerOwnColumns}
                reservedLabels={allBasicFields.map((f) => f.label)}
                loadDefs={adapter.api.loadBasicFieldDefs ? () => adapter.api.loadBasicFieldDefs!(ownDomain) : undefined}
                saveDefs={adapter.api.saveBasicFieldDefs ? (fields) => adapter.api.saveBasicFieldDefs!(ownDomain, fields as Array<Record<string, unknown>>) : undefined}
                canManageCommon={adapter.appName === "ERP"}
                onChanged={() => { setDefsReloadKey((k) => k + 1); refreshCommonFieldsOverride().then(setCommonOverride); }}
              />
              <SectionAdminMenu
                sectionId="basic"
                sectionLabel={baseSection.label || "기본정보"}
                onAddColumn={() => setAddOpen(true)}
                onToggleEditMode={toggleEditMode}
                editMode={editMode}
                onShowHiddenColumns={() => { setShowHidden((v) => !v); setEditMode(false); setDeleteMode(false); }}
                hiddenCount={hiddenBasicFields.length}
                onToggleDeleteMode={toggleDeleteMode}
                deleteMode={deleteMode}
                onResetOrder={basicOrder.resetOrder}
                hasCustomOrder={basicOrder.hasCustomOrder}
              />
            </div>
          )}
        </div>
          )}

        {/* 숨긴 칸 복원 — 눌러서 다시 표시 */}
        {isAdmin && showHidden && (
          <div className="px-4 py-2.5 bg-wedly-bg-blue/15 border-b border-wedly-bd/60">
            <div className="text-[11px] font-semibold text-wedly-t2 mb-1.5">
              숨긴 칸{hiddenBasicFields.length > 0 ? " — 눌러서 복원" : ""}
            </div>
            {hiddenBasicFields.length === 0 ? (
              <div className="text-[11px] text-wedly-muted">숨긴 칸이 없습니다.</div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {hiddenBasicFields.map((f) => (
                  <button
                    key={f.key}
                    onClick={() => handleUnhide(f.key)}
                    className="px-2 py-0.5 text-[12px] rounded-md border border-wedly-accent/40 text-wedly-accent-ink hover:bg-wedly-bg-blue/40 transition"
                  >
                    + {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 앱이 끼우는 기본정보 상단 추가 부품(BasicInfoTopExtra) — 신규 등록 화면에는 안 그린다 */}
        {!isNew && adapter.components.BasicInfoTopExtra && (
          <div className={stacked ? "mx-3 mt-3" : "px-3 pt-3"}>
            <adapter.components.BasicInfoTopExtra row={row} />
          </div>
        )}

        <div className={stacked ? "mx-3 my-2 rounded-xl border border-wedly-bd px-3 py-1" : "px-3 py-1"}>
          {isAdmin && editMode ? (
            // 수정 모드 — 드래그로 순서 + 이름·형식 변경
            <DraggableFieldsSection<ColumnLite>
              sectionId="basic"
              isAdmin={isAdmin}
              editMode
              orderedFields={groupedFields}
              isOrderLoaded
              draggingKey={basicOrder.draggingKey}
              dragOverKey={basicOrder.dragOverKey}
              handleDragStart={basicOrder.handleDragStart}
              handleDragOver={basicOrder.handleDragOver}
              handleDragLeave={basicOrder.handleDragLeave}
              handleDrop={handleBasicFieldDrop}
              handleDragEnd={basicOrder.handleDragEnd}
              renderRow={(f) => (
                <BasicEditRow
                  field={f}
                  editMode
                  isCustom={isCustomKey(f.key)}
                  onRename={handleRename}
                  onChangeType={handleChangeType}
                  onHide={handleHide}
                  onDelete={handleDelete}
                />
              )}
            />
          ) : isAdmin && deleteMode ? (
            // 삭제 모드 — 숨기기 / (추가 칸)삭제 (드래그 없음)
            <div className="divide-y divide-wedly-bd">
              {groupedFields.map((f) => (
                <BasicEditRow
                  key={f.key}
                  field={f}
                  editMode={false}
                  isCustom={isCustomKey(f.key)}
                  onRename={handleRename}
                  onChangeType={handleChangeType}
                  onHide={handleHide}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          ) : (
            // 일반 모드 — 값 입력 (저장된 순서 반영)
            <div>
            <div className="divide-y divide-wedly-bd">
              {groupedFields.length === 0 && (
                <div className="py-4 text-center text-[12px] text-wedly-muted">표시할 칸이 없습니다.</div>
              )}
              {groupedFields.filter((f) => !isNew || !NEW_FORM_EXCLUDED_TYPES.has(f.type ?? "")).map((f) => {
                const col: ColumnDef = {
                  key: f.key,
                  label: f.label,
                  type: (f.type ?? "text") as ColumnDef["type"],
                  defaultVisible: true,
                  format: f.format,
                  options: f.options, // 공용 추가 칸의 드롭다운 선택지(셀 편집기 폴백)
                };
                // ERP 전용 "택스봇 자동 리포트" 칸: 압축 올리면 자동 생성→"리포트"에 첨부(어댑터가 컨트롤 줄 때만).
                // 신규 등록 모드는 아직 저장 대상이 없어 생략(저장 후 사용).
                if (col.key === "__taxbot_report__") {
                  if (isNew) return null;
                  const TaxbotCtl = adapter.components.TaxbotReportControl;
                  if (!TaxbotCtl) return null;
                  const r = row as Record<string, unknown>;
                  return (
                    <div key={f.key} className={stacked
                      ? "flex flex-col gap-1 px-1 py-2"
                      : "flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 px-1 py-2 sm:py-1.5"}>
                      <div className={stacked
                        ? "flex items-center gap-1"
                        : "w-full sm:w-[160px] sm:flex-shrink-0 flex items-center gap-1"}>
                        <BasicScopeBadge label={col.label} override={commonOverride} />
                        <span className={stacked
                          ? "text-[10.5px] text-wedly-muted mb-0.5"
                          : `text-[13px] font-medium sm:font-normal ${isCommonBasicLabel(col.label, commonOverride) ? "text-wedly-accent" : "text-wedly-muted"}`}>{col.label}</span>
                      </div>
                      <div className={stacked ? "w-full min-w-0" : "flex-1 min-w-0"}>
                        <TaxbotCtl row={r} entryId={String(r["_id"] ?? "")} onSaved={onSaved} />
                      </div>
                    </div>
                  );
                }
                // 파일 칸: 회사 전체 파일을 한곳에 모아 2개 미리보기 + "더 보기" 팝업으로 표시(공용 BasicFilesField).
                // 신규 등록 모드는 아직 항목(저장 대상)이 없어 생략한다.
                if (col.type === "file") {
                  // 신규 등록: 기존 파일 칸은 생략(중복 방지). 첨부는 아래 전용 "리포트" 칸이 담당(NO.56 #2).
                  if (isNew) return null;
                  const r = row as Record<string, unknown>;
                  return (
                    <div key={f.key} className={stacked
                      ? "flex flex-col gap-1 px-1 py-2"
                      : "flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 px-1 py-2 sm:py-1.5"}>
                      <div className={stacked
                        ? "flex items-center gap-1"
                        : "w-full sm:w-[160px] sm:flex-shrink-0 flex items-center gap-1"}>
                        <BasicScopeBadge label={col.label} override={commonOverride} />
                        <span className={stacked
                          ? "text-[10.5px] text-wedly-muted mb-0.5"
                          : `text-[13px] font-medium sm:font-normal ${isCommonBasicLabel(col.label, commonOverride) ? "text-wedly-accent" : "text-wedly-muted"}`}>{col.label}</span>
                      </div>
                      <div className={stacked ? "w-full min-w-0" : "flex-1 min-w-0"}>
                        {(() => {
                          const hasReportActions = Boolean((adapter.reportRegenerate || adapter.certReport) && isReportRegenerateColumn(col));
                          return (
                            <>
                              <BasicFilesField
                                row={r}
                                detail={detail}
                                adapter={adapter}
                                entryId={String(r["_id"] ?? "")}
                                saveOwnField={async (...args) => { await saveOwnField(...args); }}
                                onSaved={onSaved}
                                reportMode={hasReportActions}
                              />
                              {/* NO.611·NO.818: 「리포트」 칸 아래 통합 리포트 생성 액션 바 — 재생성·기업인증 생성을 한 덩어리로 정돈. */}
                              {hasReportActions && (
                                <ReportActionsPanel
                                  key={String(r["_id"] ?? "")}
                                  row={r}
                                  reportRegenerate={adapter.reportRegenerate}
                                  certReport={adapter.certReport}
                                  onSaved={onSaved}
                                />
                              )}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                  );
                }
                return (
                  <EditableFieldRow
                    key={f.key}
                    col={col}
                    value={isNew ? (draft?.[f.key] ?? null) : ADDRESS_FIELD_KEYS.includes(f.key) && addressOwner.hasValue
                      ? addressOwner.value ?? null
                      : ADDRESS_FIELD_KEYS.includes(f.key) && addressOwner.preparation
                        ? addressOwner.preparation.value
                      : (resolveBasicFieldValue(basicRow, detail, f.key, BASIC_FIELD_SPECS.find((s) => s.label === f.label)?.keys) ?? null)}
                    onUpdate={handleBasicUpdate}
                    captureEdit={!isNew && !!entryId && addressEditSupported && ADDRESS_FIELD_KEYS.includes(f.key)
                      ? (isOpen) => captureAddressEdit(f.key, isOpen) : undefined}
                    isAdmin={isAdmin}
                    colorCommon
                    commonOverride={commonOverride}
                    loadManagers={loadManagers}
                    stacked={stacked}
                  />
                );
              })}
              {/* 신규 등록 전용 "리포트" 첨부 칸 — 등록 단계에서 바로 파일 첨부(저장 시 함께 등록). NO.56 #2. */}
              {isNew && (
                <div className={stacked
                  ? "flex flex-col gap-1 px-1 py-2"
                  : "flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 px-1 py-2 sm:py-1.5"}>
                  <div className={stacked
                    ? "flex items-center gap-1"
                    : "w-full sm:w-[160px] sm:flex-shrink-0 flex items-center gap-1"}>
                    <BasicScopeBadge label="리포트" override={commonOverride} />
                    <span className={stacked
                      ? "text-[10.5px] text-wedly-muted mb-0.5"
                      : `text-[13px] font-medium sm:font-normal ${isCommonBasicLabel("리포트", commonOverride) ? "text-wedly-accent" : "text-wedly-muted"}`}>리포트</span>
                  </div>
                  <div className={stacked ? "w-full min-w-0" : "flex-1 min-w-0"}>
                    <NewEntryReportUpload
                      files={Array.isArray(draft?.["_files"]) ? (draft!["_files"] as DraftFile[]) : []}
                      onChange={(f) => onDraftChange?.("_files", f)}
                    />
                  </div>
                </div>
              )}
            </div>
            </div>
          )}
        </div>
      </div>

      {/* 앱이 끼우는 기본정보 추가 부품(BasicInfoExtra) — 신규 등록 화면에는 안 그린다 */}
      {!isNew && adapter.components.BasicInfoExtra && <adapter.components.BasicInfoExtra row={row} />}

      {/* 기본정보 변경 내역 — 공용 보관함에 기록된 칸 변경(누가·어느 앱·이전→새값) */}
      <div className="rounded-xl border border-wedly-bd/60 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setShowBasicLog((v) => !v)}
          className="w-full px-4 py-2.5 bg-wedly-bg-gray/50 border-b border-wedly-bd/60 flex items-center justify-between gap-2 text-left"
        >
          <span className="text-[12px] font-semibold text-wedly-t2">기본정보 변경 내역</span>
          <span className="text-[11px] text-wedly-muted">{showBasicLog ? "접기" : `펼치기${basicRecord?.log?.length ? ` (${basicRecord.log.length})` : ""}`}</span>
        </button>
        {showBasicLog && (
          <div className="px-3 py-2">
            {!basicRecord?.log?.length ? (
              <div className="py-3 text-center text-[12px] text-wedly-muted">변경 내역이 없습니다.</div>
            ) : (
              <div className="divide-y divide-wedly-bd/40">
                {basicRecord.log.map((e, i) => (
                  <div key={i} className="py-2 flex flex-col gap-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-wedly-muted">
                      <span>{fmtAt(e.at)}</span>
                      <span className="text-wedly-t2 font-medium">{e.fieldId}</span>
                      <span className="ml-auto">{e.user || "알수없음"} | <span className="text-wedly-accent font-medium">{appLabel(e.app)}</span></span>
                    </div>
                    <div className="text-[12px] text-wedly-t1">
                      <span className="text-wedly-muted line-through">{fmtVal(e.from)}</span>
                      <span className="mx-1.5 text-wedly-muted">→</span>
                      <span className="font-medium">{fmtVal(e.to)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 전체 영역 현황 요약표 — 하이브 UnifiedView 현황표 구조 이식 */}
      <div className="rounded-xl border border-wedly-bd bg-white overflow-hidden">
        <div className="px-4 py-2.5 bg-wedly-bg-gray/50 border-b border-wedly-bd/60">
          <span className="text-[12px] font-semibold text-wedly-t2">전체 영역 현황</span>
        </div>
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-wedly-muted">
            <svg className="animate-spin w-4 h-4" viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" strokeOpacity="0.25" />
              <path d="M12 2a10 10 0 0 1 10 10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
            </svg>
            영역 현황 불러오는 중...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px] min-w-[480px]">
              <thead className="text-wedly-tablehead">
                <tr className="border-b border-wedly-bd/60">
                  <th className="px-3 py-2 text-left font-semibold text-wedly-muted">영역</th>
                  <th className="px-3 py-2 text-left font-semibold text-wedly-muted">담당 파트너</th>
                  <th className="px-3 py-2 text-left font-semibold text-wedly-muted">진행상태</th>
                  <th className="px-3 py-2 text-left font-semibold text-wedly-muted">핵심 날짜</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-wedly-bd/50">
                {orderedGroups.map((group) => {
                  const rows = rowsOfGroup(detail, group);
                  const status = firstNonEmpty(rows, (r) => r.status ?? null);
                  // 점 색은 진행상태 글자와 따로 — 계약·정산·환불 차수 값이 없는 분야는 서버가 회색으로 보낸다(dotStatusOf).
                  const dot = firstNonEmpty(rows, dotStatusOf);
                  const partner = firstNonEmpty(rows, (r) => r.partner ?? null);
                  let keyDate: string | null = null;
                  for (const r of rows) {
                    const d = pickKeyDate(r.row as Record<string, unknown>);
                    if (d) { keyDate = d; break; }
                  }
                  const hasData = rows.length > 0;
                  const isOwn = group.key === ownDomain;

                  return (
                    <tr key={group.key} className="hover:bg-wedly-bg-gray/30">
                      <td className="px-3 py-2.5 font-medium text-wedly-navy">
                        <span className="inline-flex items-center gap-1.5">
                          <StatusDot status={dot} title={status} />
                          {group.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-wedly-t1">
                        {partner ?? <span className="text-wedly-muted">—</span>}
                      </td>
                      <td className="px-3 py-2.5">
                        {status ? (
                          <span className="inline-block px-1.5 py-0.5 rounded text-[11px] font-medium bg-wedly-bg-blue text-wedly-accent-ink">
                            {status}
                          </span>
                        ) : (
                          <span className="text-wedly-muted text-[12px]">{hasData ? "—" : "진행 없음"}</span>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-wedly-t2 text-[12px] whitespace-nowrap">
                        {fmtDate(keyDate)}
                      </td>
                      <td className="px-3 py-2.5">
                        {hasData ? (
                          <button
                            onClick={() => onOpenTab(group.key)}
                            className="text-[11px] text-wedly-accent hover:underline whitespace-nowrap"
                          >
                            탭 열기
                          </button>
                        ) : isOwn ? (
                          <button
                            onClick={() => onOpenTab(group.key)}
                            className="text-[11px] text-wedly-accent hover:underline whitespace-nowrap"
                          >
                            + 추가
                          </button>
                        ) : (
                          <span className="text-[11px] text-wedly-muted">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 기본정보 칸 추가 모달 */}
      {isAdmin && addOpen && (
        <AddBasicColumnModal onClose={() => setAddOpen(false)} onConfirm={handleAddColumn} />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// GroupDomainPanel — 분야 그룹 탭 내용 렌더
// 경정청구 그룹: TaxAmendmentPanel(자체 저장소·편집). 그 외 분야: SectionDetailPanel — 분야별 독립
// 정산/미팅/파일/히스토리(고객 기록에 분야 이름표 칸으로 저장). 계약·환불은 준비 중(3b).
// ─────────────────────────────────────────────────────────────────────────────
function GroupDomainPanel({
  group,
  rows,
  primaryRow,
  subTab,
  onSubTabChange,
  onSaved,
  isAdmin = false,
  saveOwnField,
  ownDomain,
  loadColumnConfig,
  saveColumnConfig,
  loadTabConfig,
  saveTabConfig,
  historyApi,
  ownTieredFieldsPath,
  sectionSettlementBase,
  allRows,
  adapter,
  hiddenSubTabs,
  hideSubTabBar,
  omitHeader,
}: {
  group: DomainGroup;
  rows: DomainRowLite[];
  primaryRow: RowData;
  subTab: SubTab;
  onSubTabChange: (t: SubTab) => void;
  onSaved?: () => void;
  isAdmin?: boolean;
  saveOwnField: SaveOwnFieldFn;
  ownDomain: string;
  loadColumnConfig: () => Promise<unknown>;
  saveColumnConfig: (cfg: unknown) => Promise<void>;
  loadTabConfig: () => Promise<unknown>;
  saveTabConfig: (cfg: unknown) => Promise<void>;
  historyApi: HistoryPanelApi;
  ownTieredFieldsPath: (kind: "contract" | "refund") => string;
  sectionSettlementBase: string;
  // NO.125 반려 재작업: 회사 전체 도메인 행(그룹 필터 전) — 커스텀 섹션 패널의 수식 평가 문맥용.
  // 카드 조건 기준 칸(DB분류·영업담당·주소지)은 경정청구 행에만 있어, 그룹 행만 주면 조건이 영영 미발동.
  allRows?: DomainRowLite[];
  adapter: UnifiedDetailAdapter;
  hiddenSubTabs?: string[];
  /** true 면 패널 자체의 하위 탭 줄을 그리지 않는다 — 오른쪽 한 줄로 끌어올렸을 때(중복 방지). */
  hideSubTabBar?: boolean;
  /** true 면 머리 조각(sectionPanelHeaders)을 그리지 않는다 — 오른쪽 「정보」 칸용(가운데와 중복 방지). */
  omitHeader?: boolean;
}) {
  const HeaderPanel = omitHeader ? undefined : adapter.components.sectionPanelHeaders?.[group.key];
  const header = HeaderPanel ? (
    <HeaderPanel
      rows={allRows && allRows.length > 0 ? allRows : rows}
      primaryRow={primaryRow as Record<string, unknown>}
      isAdmin={isAdmin}
      onSaved={onSaved}
      adapter={adapter}
    />
  ) : null;
  // 머리 조각이 있을 때만 세로 틀로 감싼다 — h-full 패널이 부모 높이를 넘겨 이중 스크롤이
  // 생기지 않게(적대적 리뷰 지적). 미제공이면 렌더 트리 완전 동일.
  const wrap = (panel: ReactNode) =>
    header ? (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex-shrink-0">{header}</div>
        <div className="flex min-h-0 flex-1 flex-col">{panel}</div>
      </div>
    ) : (
      panel
    );

  // 자기 분야 그룹은 기존 편집 패널(자체 저장소) — 그대로 유지
  if (group.key === ownDomain) {
    if (rows.length === 0) {
      return wrap(
        <div className="flex flex-col items-center justify-center py-16 gap-1 text-[13px] text-wedly-muted">
          <span>경정청구 데이터가 없습니다.</span>
        </div>,
      );
    }
    return wrap(
      <TaxAmendmentPanel
        key={group.key}
        domainRow={rows[0]}
        subTab={subTab}
        onSubTabChange={onSubTabChange}
        onSaved={onSaved}
        isAdmin={isAdmin}
        saveOwnField={saveOwnField}
        loadColumnConfig={loadColumnConfig}
        saveColumnConfig={saveColumnConfig}
        loadTabConfig={loadTabConfig}
        saveTabConfig={saveTabConfig}
        historyApi={historyApi}
        ownTieredFieldsPath={ownTieredFieldsPath}
        adapter={adapter}
        hiddenSubTabs={hiddenSubTabs}
        hideSubTabBar={hideSubTabBar}
      />,
    );
  }

  // 어댑터가 이 분야 그룹용 커스텀 패널을 제공하면 그것을 렌더(미제공이면 아래 기본 SectionDetailPanel).
  // 하이브·일루아는 sectionPanels 를 주입하지 않으므로 기존 동작 그대로.
  const CustomSectionPanel = adapter.components.sectionPanels?.[group.key];
  if (CustomSectionPanel) {
    return wrap(
      <CustomSectionPanel
        key={group.key}
        // 회사 전체 도메인 행을 넘긴다(NO.125 반려 재작업) — 패널은 스스로 자기 도메인을 거른다
        // (filterPolicyRows 등). 경정청구 행이 있어야 카드 수수료 조건이 전체 탭과 같이 평가된다.
        rows={allRows && allRows.length > 0 ? allRows : rows}
        primaryRow={primaryRow as Record<string, unknown>}
        isAdmin={isAdmin}
        onSaved={onSaved}
        adapter={adapter}
        // wide 에서 히스토리를 오른쪽 패널로 옮길 때 커스텀 패널도 자기 히스토리 탭을 숨길 수 있게.
        // prop 을 모르는 패널은 무시하므로 미대응 앱 불변.
        hiddenSubTabs={hiddenSubTabs}
        hideSubTabBar={hideSubTabBar}
        // 3분할에서 탭 줄은 바깥이 그리고 패널은 hideSubTabBar 로 자기 줄을 숨긴다 — 이 둘을 안 넘기면
        // 패널이 바깥 클릭을 못 받아 계약 카드에 고정된다(정산·환불·미팅 탭이 죽던 원인).
        // 공용 props 는 넓은 string 이라, 좁은 SubTab 을 받는 이쪽 함수는 감싸서 넘긴다(반변성).
        // 되돌아오는 값은 그냥 캐스트하지 않고 한 번 거른다 — 어느 앱이 자기만의 탭 키를 쓰는
        // 커스텀 패널을 주입하면 그 키가 상세창 공용 subTab 에 들어가, 다른 분야로 옮겼을 때
        // 오른쪽 줄 알약이 하나도 안 켜진 채 첫 탭이 열린다(적대적 리뷰 지적).
        subTab={subTab}
        onSubTabChange={(t: string) => { if (isSubTabKey(t)) onSubTabChange(t); }}
      />,
    );
  }

  // 그 외 분야: 분야별 독립 상세 패널. 저장은 고객(경정청구) 기록에 분야 이름표 칸으로.
  // 데이터 없는 분야(기업인증·특허)도 동일하게 동작(고객 기록에만 저장).
  const primaryId = String((primaryRow as Record<string, unknown>)["_id"] ?? "");
  return wrap(
    <SectionDetailPanel
      key={group.key}
      sectionKey={group.key}
      primaryId={primaryId}
      primaryRow={primaryRow as Record<string, unknown>}
      subTab={subTab}
      onSubTabChange={onSubTabChange}
      onSaved={onSaved}
      isAdmin={isAdmin}
      saveOwnField={saveOwnField}
      sectionSettlementBase={sectionSettlementBase}
      adapter={adapter}
      hiddenSubTabs={hiddenSubTabs}
      hideSubTabBar={hideSubTabBar}
    />,
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// CustomDomainPanel — 관리자가 만든 "새 분야" 탭의 내용.
//  · 이 분야의 칸 정의(이름·형식)는 공용 설정의 domainColumns[domainId] 에 보관 → 표에는 나타나지 않는다.
//  · 값은 경정청구 항목(_id)에 칸 키로 저장 — 기본정보 사용자 칸과 동일한 방식(adapter.api.saveOwnField).
//  · 칸 추가·이름변경·형식변경·삭제는 관리자만(공용 config 쓰기는 서버에서 ADMIN 재검증).
// ─────────────────────────────────────────────────────────────────────────────
type DomainField = { key: string; label: string; type: string };

function CustomDomainPanel({
  domainId,
  label,
  row,
  isAdmin = false,
  onSaved,
  saveOwnField,
  loadColumnConfig,
  saveColumnConfig,
  loadManagers,
  adapter,
}: {
  domainId: string;
  label: string;
  row: RowData;
  isAdmin?: boolean;
  onSaved?: () => void;
  saveOwnField: SaveOwnFieldFn;
  loadColumnConfig: () => Promise<unknown>;
  saveColumnConfig: (cfg: unknown) => Promise<void>;
  loadManagers: () => Promise<{ id: string; name: string }[]>;
  adapter: UnifiedDetailAdapter;
}) {
  const entryId = String((row as Record<string, unknown>)["_id"] ?? "");

  // 모든 분야의 칸 정의 묶음 — 어댑터 loadColumnConfig 경유. 저장할 때 다른 분야 칸을 덮어쓰지 않도록 전체를 들고 있다가 통째로 보낸다.
  const [allDomainColumns, setAllDomainColumns] = useState<Record<string, DomainField[]>>({});
  useEffect(() => {
    let cancelled = false;
    loadColumnConfig()
      .then((j) => {
        if (cancelled) return;
        const dc = (j as { data?: { domainColumns?: unknown } })?.data?.domainColumns;
        if (dc && typeof dc === "object" && !Array.isArray(dc)) {
          setAllDomainColumns(dc as Record<string, DomainField[]>);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [loadColumnConfig]);

  const fields = useMemo<DomainField[]>(() => {
    const list = allDomainColumns[domainId];
    return Array.isArray(list)
      ? list.filter((f): f is DomainField => !!f && typeof f.key === "string" && typeof f.label === "string")
      : [];
  }, [allDomainColumns, domainId]);

  const saveFields = useCallback((nextFields: DomainField[]) => {
    const nextMap = { ...allDomainColumns, [domainId]: nextFields };
    setAllDomainColumns(nextMap);
    saveColumnConfig({ domainColumns: nextMap }).catch(() => { /* 저장 실패해도 화면 유지 — 다음 열람 때 서버값으로 정렬됨 */ });
  }, [allDomainColumns, domainId, saveColumnConfig]);

  // 값 입력·저장 — 경정청구 항목(_id)에 칸 키로 반영. 같은 row 객체면 입력 중 값 보존.
  const [localRow, setLocalRow] = useState<Record<string, unknown>>(() => ({ ...(row as Record<string, unknown>) }));
  const rowRef = useRef(row);
  useEffect(() => {
    if (rowRef.current !== row) {
      rowRef.current = row;
      setLocalRow({ ...(row as Record<string, unknown>) });
    }
  }, [row]);
  const handleUpdate = useCallback(
    async (key: string, newVal: string | number | boolean | null) => {
      if (!entryId) return;
      const prev = localRow[key];
      setLocalRow((r) => ({ ...r, [key]: newVal }));
      try {
        await saveOwnField(entryId, key, newVal);
        adapter.unsaved?.resolve(adapter.unsaved.makeId(adapter.unsaved.scope, entryId, key));
        onSaved?.();
      } catch (e) {
        // 서버가 준 사유를 그대로 보여준다 — 일반 문구로 뭉개지 않는다.
        const m = e instanceof Error ? e.message : "";
        const kind = saveFailureKindOf(e);
        const bridge = adapter.unsaved;
        // 잠깐 실패(배포 교체·통신 끊김)·로그인 만료면 ★값을 지우지 않는다★ — 앱의 저장 실패 막대에 담는다.
        if (bridge && kind !== "permanent") {
          const id = bridge.makeId(bridge.scope, entryId, key);
          bridge.report({
            id, scope: bridge.scope, rowId: entryId, fieldKey: key,
            rowLabel: String((localRow as Record<string, unknown>)["02상호명"] ?? "") || "이 항목",
            fieldLabel: key, value: newVal,
            error: m || `'${key}' 저장에 실패했습니다.`, kind,
            retry: async () => { try { await saveOwnField(entryId, key, newVal); return true; } catch { return false; } },
            revert: () => setLocalRow((r) => ({ ...r, [key]: prev })),
          });
          return;
        }
        // 규칙상 저장할 수 없는 값은 다시 시도해도 소용없다 → 되돌리고 사유를 알린다.
        setLocalRow((r) => ({ ...r, [key]: prev }));
        alert(m || `'${key}' 저장에 실패했습니다. 다시 시도해 주세요.`);
      }
    },
    [entryId, localRow, onSaved, saveOwnField, adapter],
  );

  // 칸 편집(관리자) — 이름·형식 모드 / 삭제 모드
  const [editMode, setEditMode] = useState(false);
  const [deleteMode, setDeleteMode] = useState(false);
  const [addOpen, setAddOpen] = useState(false);

  const handleAddColumn = useCallback((lbl: string, type: string) => {
    // 같은 순간에 두 번 추가해도 겹치지 않도록 항상 임의 꼬리표를 붙여 고유 키를 만든다.
    const key = `dcol_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    saveFields([...fields, { key, label: lbl, type }]);
    setAddOpen(false);
  }, [fields, saveFields]);
  const handleRename = useCallback((key: string, lbl: string) => {
    const next = lbl.trim();
    if (!next) return;
    saveFields(fields.map((f) => (f.key === key ? { ...f, label: next } : f)));
  }, [fields, saveFields]);
  const handleChangeType = useCallback((key: string, type: string) => {
    saveFields(fields.map((f) => (f.key === key ? { ...f, type } : f)));
  }, [fields, saveFields]);
  const handleDelete = useCallback((key: string) => {
    if (!confirm("이 칸을 삭제하시겠습니까? (모든 사용자에게 적용됩니다)")) return;
    saveFields(fields.filter((f) => f.key !== key));
  }, [fields, saveFields]);

  const btnBase = "px-2 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap";
  return (
    <div className="p-4 space-y-4">
      <div className="rounded-xl border border-wedly-bd bg-white overflow-hidden">
        <div className="px-4 py-2.5 bg-wedly-bg-gray/50 border-b border-wedly-bd/60 flex items-center justify-between gap-2">
          <span className="text-[12px] font-semibold text-wedly-t2 truncate">{label}</span>
          {isAdmin && (
            <div className="flex items-center gap-1 flex-shrink-0">
              <button type="button" onClick={() => setAddOpen(true)} className={`${btnBase} border-wedly-accent/50 text-wedly-accent-ink hover:bg-wedly-bg-blue/40`}>＋ 칸 추가</button>
              <button type="button" onClick={() => { setEditMode((v) => !v); setDeleteMode(false); }} className={`${btnBase} ${editMode ? "border-wedly-accent text-wedly-accent-ink bg-wedly-bg-blue/40" : "border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1"}`}>{editMode ? "완료" : "이름·형식"}</button>
              <button type="button" onClick={() => { setDeleteMode((v) => !v); setEditMode(false); }} className={`${btnBase} ${deleteMode ? "border-wedly-red text-wedly-red-ink bg-wedly-bg-red/30" : "border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1"}`}>{deleteMode ? "완료" : "삭제"}</button>
            </div>
          )}
        </div>
        <div className="px-3 py-1">
          {fields.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-wedly-muted">
              {isAdmin ? "‘＋ 칸 추가’로 이 분야의 입력 칸을 만들어 주세요." : "표시할 정보가 없습니다."}
            </div>
          ) : isAdmin && (editMode || deleteMode) ? (
            <div className="divide-y divide-wedly-bd/60">
              {fields.map((f) => (
                <BasicEditRow
                  key={f.key}
                  field={{ key: f.key, label: f.label, type: f.type as ColumnLite["type"] }}
                  editMode={editMode}
                  isCustom
                  onRename={handleRename}
                  onChangeType={handleChangeType}
                  onDelete={handleDelete}
                />
              ))}
            </div>
          ) : (
            <div className="divide-y divide-wedly-bd/60">
              {fields.map((f) => {
                const col: ColumnDef = {
                  key: f.key,
                  label: f.label,
                  type: (f.type ?? "text") as ColumnDef["type"],
                  defaultVisible: true,
                };
                return (
                  <EditableFieldRow
                    key={f.key}
                    col={col}
                    value={localRow[f.key] ?? null}
                    onUpdate={handleUpdate}
                    isAdmin={isAdmin}
                    loadManagers={loadManagers}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>
      {isAdmin && addOpen && (
        <AddBasicColumnModal title={`${label}에 칸 추가`} onClose={() => setAddOpen(false)} onConfirm={handleAddColumn} />
      )}
    </div>
  );
}

// wide 오른쪽 — SectionDetailPanel 히스토리와 동일 props·저장 경로 (compact 경로는 그대로).
function WideSectionHistory({
  sectionKey,
  primaryId,
  primaryRow,
  saveOwnField,
  onSaved,
}: {
  sectionKey: string;
  primaryId: string;
  primaryRow: Record<string, unknown>;
  saveOwnField: SaveOwnFieldFn;
  onSaved?: () => void;
}) {
  const nk = useCallback((k: string) => `uc:${sectionKey}:${k}`, [sectionKey]);
  const bizno = useMemo(() => normalizeBizno(primaryRow["15사업자번호"]), [primaryRow]);
  const shared = bizno.length > 0;
  const [secHistory, setSecHistory] = useState<UnifiedComment[] | undefined>(
    shared ? undefined : [],
  );
  // ★불러오기 실패를 옛 값으로 위장하지 않는다(2026-08-26).
  const [secHistoryError, setSecHistoryError] = useState<string | null>(null);
  const historyInitial = useMemo<UnifiedComment[]>(() => {
    const raw = primaryRow[nk("_history")];
    if (Array.isArray(raw)) return raw as UnifiedComment[];
    if (typeof raw === "string" && raw.trim()) {
      try {
        const a = JSON.parse(raw);
        return Array.isArray(a) ? (a as UnifiedComment[]) : [];
      } catch {
        return [];
      }
    }
    return [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionKey]);

  const base = useMemo(
    () => `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}`,
    [bizno, sectionKey],
  );

  useEffect(() => {
    if (!shared) {
      setSecHistory([]);
      setSecHistoryError(null);
      return;
    }
    let alive = true;
    setSecHistory(undefined);
    setSecHistoryError(null);
    fetch(`${base}?kind=history`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (!alive) return;
        const kind = checkApiResult(r, j);
        if (kind !== "none") {
          setSecHistoryError(failureReason(kind));
          setSecHistory([]);
          return;
        }
        setSecHistoryError(null);
        const v = j?.data ?? null;
        // 값이 없는 것(아직 저장 안 함)은 실패가 아니다 — 옛 값 폴백 유지.
        setSecHistory(Array.isArray(v) ? (v as UnifiedComment[]) : historyInitial);
      })
      .catch(() => {
        if (!alive) return;
        setSecHistoryError(failureReason("network"));
        setSecHistory([]);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shared, base]);

  // ★삼키지 않고 다시 던진다 — 안내는 히스토리 부품 한 곳에서만.
  const onPersistHistory = useCallback(
    async (next: UnifiedComment[]) => {
      if (!primaryId) throw makePersistError("server", "저장 대상을 찾지 못했습니다.");
      await saveOwnField(primaryId, nk("_history"), JSON.stringify(next));
      onSaved?.();
    },
    [primaryId, nk, onSaved, saveOwnField],
  );

  const onPersistHistoryRouted = useCallback(
    async (next: UnifiedComment[]) => {
      if (!shared) {
        await onPersistHistory(next);
        return;
      }
      const prev = secHistory;
      setSecHistory(next);
      try {
        let res: Response;
        try {
          res = await fetch(`${base}?kind=history`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ value: next }),
          });
        } catch {
          throw makePersistError("network", failureReason("network"));
        }
        const j = await res.json().catch(() => null);
        const bad = checkApiResult(res, j);
        if (bad !== "none") throw makePersistError(bad, failureReason(bad));
        onSaved?.();
      } catch (e) {
        setSecHistory(prev);
        throw e;
      }
    },
    [shared, onPersistHistory, secHistory, base, onSaved],
  );

  const reloadHistory = useCallback(async (): Promise<UnifiedComment[]> => {
    let res: Response;
    try {
      res = await fetch(`${base}?kind=history`, { cache: "no-store" });
    } catch {
      throw makePersistError("network", failureReason("network"));
    }
    const j = await res.json().catch(() => null);
    const bad = checkApiResult(res, j);
    if (bad !== "none") throw makePersistError(bad, failureReason(bad));
    const v = j?.data ?? null;
    const list = Array.isArray(v) ? (v as UnifiedComment[]) : historyInitial;
    setSecHistory(list);
    setSecHistoryError(null);
    return list;
  }, [base, historyInitial]);

  // ★좁은 모드와 같은 이유 — 글은 부품이 만들어 완성된 목록으로 넘겨 준다.
  const sendHistoryOnLeave = useCallback(
    (next: UnifiedComment[]) => {
      if (!shared) return;
      const body = JSON.stringify({ value: next });
      // 떠나면서 보내는 요청은 64KB 상한이 있다 — 넘으면 브라우저가 조용히 거부한다.
      // 그럴 땐 오류를 던져 위쪽 부품이 "떠나도 괜찮냐" 경고를 띄우게 한다(글은 담아 둔 것으로 지킨다).
      if (new Blob([body]).size > 60_000) throw makePersistError("network", failureReason("network"));
      void fetch(`${base}?kind=history`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive: true,
      }).catch(() => {
        /* 떠나는 중이라 결과를 알 수 없다 — 다시 열 때 대조해 판정한다 */
      });
    },
    [shared, base],
  );

  return (
    <div className="p-4">
      {shared && secHistory === undefined ? (
        <Spinner />
      ) : (
        <>
          {!shared && <NoBiznoNotice />}
          <SectionHistoryPanel
            key={shared ? "shared" : "legacy"}
            storageId={`${bizno || primaryId}:${sectionKey}`}
            initial={shared ? (secHistory ?? []) : historyInitial}
            onPersist={onPersistHistoryRouted}
            loadError={shared ? secHistoryError : null}
            onRetryLoad={shared ? () => { void reloadHistory().catch(() => {}); } : undefined}
            sendOnLeave={shared ? sendHistoryOnLeave : undefined}
          />
        </>
      )}
    </div>
  );
}

function WideGroupHistory({
  group,
  rows,
  primaryRow,
  historyApi,
  ownDomain,
  saveOwnField,
  onSaved,
  hasCustomPanel = false,
}: {
  group: DomainGroup | null;
  rows: DomainRowLite[];
  primaryRow: RowData;
  historyApi: HistoryPanelApi;
  ownDomain: string;
  saveOwnField: SaveOwnFieldFn;
  onSaved?: () => void;
  /** 이 그룹에 커스텀 분야 패널(sectionPanels)이 있는가 — 그 패널은 자기 저장소의 히스토리를
   *  스스로 그리므로, 오른쪽에 다른 저장소(section-store) 히스토리를 겹쳐 띄우면 같은 이름의
   *  다른 기록 2개가 생겨 한쪽이 유실처럼 보인다(적대적 리뷰 치명 지적). */
  hasCustomPanel?: boolean;
}) {
  if (!group || group.domains.length === 0) {
    return <WideEmptyNote text="이 영역의 기록이 아직 없어요" />;
  }
  if (hasCustomPanel) {
    return <WideEmptyNote text="이 영역의 기록은 가운데 화면의 히스토리 탭에서 관리해요" />;
  }
  if (group.key === ownDomain) {
    if (rows.length === 0) return <WideEmptyNote text="이 영역의 기록이 아직 없어요" />;
    const domainRow = rows[0];
    return (
      <div className="flex-1 min-h-0 overflow-y-auto">
        <HistoryPanel pageId={domainRow.entryId} rowData={domainRow.row} api={historyApi} />
      </div>
    );
  }
  const primaryId = String((primaryRow as Record<string, unknown>)["_id"] ?? "");
  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <WideSectionHistory
        key={group.key}
        sectionKey={group.key}
        primaryId={primaryId}
        primaryRow={primaryRow as Record<string, unknown>}
        saveOwnField={saveOwnField}
        onSaved={onSaved}
      />
    </div>
  );
}

function WideFilesPane({
  row,
  detail,
  entryId,
  adapter,
  onSaved,
}: {
  row: RowData;
  detail: CustomerDetailLite | null;
  entryId: string;
  adapter: UnifiedDetailAdapter;
  onSaved?: () => void;
}) {
  const ErpFilesPanel = adapter.components.ErpFilesPanel;
  if (!ErpFilesPanel) {
    return <WideEmptyNote text="파일 패널이 없는 앱입니다" />;
  }
  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4">
      <ErpFilesPanel
        row={row}
        fields={adapter.ownFileFields}
        pageId={entryId}
        onPatchField={async (key: string, jsonValue: string) => {
          // 저장 성공 후 부모 재조회 — 안 부르면 패널을 다시 열 때 낡은 행으로 목록을 만들어
          // 방금 올린 파일이 사라진 것처럼 보인다(적대적 리뷰 지적).
          await adapter.api.saveOwnField(entryId, key, jsonValue);
          onSaved?.();
        }}
        // compact 파일 팝업(BasicFilesField)과 동일한 기본 분류 — 첫 파일 칸.
        defaultCategoryKey={adapter.ownFileFields[0]?.key ?? "첨부파일"}
        readOnly={false}
        includeSharedFiles
        // NO.611 §5 — 기본정보 파일 칸과 같은 회사 전체 목록(같은 업체의 모든 줄 합산).
        allFiles={adapter.getAllFiles(row, detail)}
      />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────
export default function UnifiedDetailView({
  row,
  onClose,
  onSaved,
  onCreated,
  isNew = false,
  initialDraft,
  newTitle,
  createLabel,
  validateCreate,
  hiddenColumnKeys,
  adapter,
  initialTab,
  openOnHistory = false,
  historyPreferredGroup,
  layout = "compact",
  headerChipKeys,
  initialWideSide,
  initialTrackRailOpen = false,
  initialTrackTab,
}: {
  row: RowData;
  onClose: () => void;
  onSaved?: () => void;
  // 신규 등록(isNew) 성공 시 호출 — 전달하면 창을 닫지 않고 부모가 방금 만든 회사의 상세로 이어간다(도메인 탭 항상 활성화).
  // 미전달 시 기존대로 onClose() — 다른 앱 동작 불변(앞호환).
  onCreated?: (newRow: RowData) => void;
  isNew?: boolean;
  // ── 신규 등록 모드를 다른 화면이 빌려 쓰기 위한 선택 입력 (안 넘기면 기존과 완전히 동일) ──
  // 예: ERP "택스봇 조회 현황"에서 상호명을 누르면 택스봇 값이 미리 채워진 "조회 DB 등록" 창이 뜬다.
  /** 신규 등록 모드에서 미리 채워 둘 값(사용자가 그대로 고칠 수 있는 초깃값일 뿐). */
  initialDraft?: Record<string, unknown>;
  /** 신규 등록 창 제목(기본 "새 업체 등록"). */
  newTitle?: string;
  /** 등록 버튼 글자(기본 "등록"). */
  createLabel?: string;
  /** 값이 있으면 등록 버튼을 잠그고 그 문구를 보여 준다(빌려 쓰는 화면의 추가 규칙). */
  validateCreate?: (draft: Record<string, unknown>) => string | null;
  // 표 "컬럼 표시 설정"에서 OFF(숨김)한 칸 키 목록 — 기본정보 섹션에서 표준 칸 포함 균일 제외(NO.56).
  hiddenColumnKeys?: string[];
  adapter: UnifiedDetailAdapter;
  // 처음 열 탭(선택). "__basic__"(기본정보·기본값)·"__history__"(히스토리)·분야 그룹 키(예: government-subsidy).
  // 미전달 시 기존과 동일하게 기본정보부터 — 다른 앱(하이브·일루아) 동작 불변(앞호환).
  initialTab?: string;
  // true면 열 때 히스토리로 시작(목록 말풍선 클릭용·NO.80). 기본 false=기존 동작.
  openOnHistory?: boolean;
  // 말풍선 히스토리로 열 때 우선 분야 그룹 키(ERP=tax-amendment, 일루아=government-subsidy). 없으면 히스토리 있는 첫 분야. NO.80b
  historyPreferredGroup?: string;
  /** 기본 compact. wide 는 3분할(기본정보 | 분야 | 히스토리·파일). 안 넘기면 기존 불변. */
  layout?: "compact" | "wide";
  /** wide 헤더에 값 칩으로 보여줄 행 칸 키 목록. */
  headerChipKeys?: string[];
  // wide 오른쪽 칸 첫 값(선택, NO.732 알림의 「상세창 파일 탭 열기」). 첫 값만 정하고 이후엔 단추대로 바뀐다.
  // 미전달 시 기존과 동일하게 「히스토리」(정보 배치 분야는 「정보」) — 다른 앱 동작 불변(앞호환).
  initialWideSide?: "info" | "history" | "files";
  // true 면 「컨설팅 업무 현황」을 펼친 채로 연다(좁은 화면은 그 칸으로 시작, NO.543 정책별 고객사의 상호명 누름).
  // 첫 값만 정하고 이후엔 단추대로 바뀐다. 미전달 시 기존과 동일하게 접힌 채 — 업무 현황 조각이 없는 앱(하이브·일루아)은 무시.
  initialTrackRailOpen?: boolean;
  // 업무 현황 조각의 처음 탭 키(NO.732 「사업계획서 탭 열기」) — 조각에 그대로 넘긴다. 미전달 시 조각 기본 탭(불변).
  initialTrackTab?: string;
}) {
  const entryId = String((row as Record<string, unknown>)["_id"] ?? "");
  const customerKey = customerKeyFromTaxRow(row, adapter.ownDomain);
  const detailOwner = useMemo(() => ({ entryId, customerKey, adapter }), [entryId, customerKey, adapter]);
  const detailOwnerRef = useRef(detailOwner);
  detailOwnerRef.current = detailOwner;
  const detailRequestRef = useRef(0);
  const [detail, setDetail] = useState<CustomerDetailLite | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // ★"행이 0건"과 "못 불러왔다"는 다르다 — 못 불러온 상태에서 첫 메모 입력칸이 열리면
  //  거기 저장할 때 새 계약 줄이 생긴다(자료 어긋남). 아래 부품이 이 값을 보고 그 통로를 닫는다.
  const [rowsLoadFailed, setRowsLoadFailed] = useState(false);
  // 합친 「히스토리」 탭에서 지금 눌린 분야 단추와 직접 고른 기록할 곳 — 탭이 사라졌다 다시 생겨도(위 탭 이동) 이어 가려고
  // 부모가 들고 있다. 히스토리 탭이 알려 주는 대로 맞추고, 탭을 새로 그릴 때 처음 값으로 되돌려 준다. 처음엔 「전체」·고른 곳 없음.
  // 목록 말풍선으로 열 때는 그 분야 단추가 눌린다. 창을 닫았다 다시 열면 부품이 새로 생겨 「전체」로 돌아온다.
  const [historyFilter, setHistoryFilter] = useState<string>(ALL_DOMAIN_FILTER);
  const [historyPicked, setHistoryPicked] = useState<string | null>(null);
  // 마지막으로 본 분야 — 합친 히스토리 「전체」에서 새 글을 쓸 곳의 기본값이 된다(아래에서 파생 갱신). 말풍선 효과가 먼저 쓰므로 여기 둔다.
  const [lastGroupKey, setLastGroupKey] = useState<string | null>(null);
  const [detailStateOwner, setDetailStateOwner] = useState(detailOwner);
  // 새 회사의 자식이 commit되기 전에 이전 자료·편집 경로를 제거한다. 늦은 effect에만 맡기지 않는다.
  if (detailStateOwner !== detailOwner) {
    setDetailStateOwner(detailOwner);
    setDetail(null);
    setLoading(true);
    setError(null);
    setRowsLoadFailed(false);
    // 다른 회사로 바뀌면 필터도 「전체」로 — 이전 회사에서 눌러 둔 분야·고른 기록할 곳·마지막으로 본 분야가 남지 않게.
    setHistoryFilter(ALL_DOMAIN_FILTER);
    setHistoryPicked(null);
    if (detailStateOwner.entryId !== detailOwner.entryId) setLastGroupKey(null);
  }
  // 3분할 내용을 쓰는 상태(넓은 화면 나란히 / 좁은 화면 전환) — 처음 탭을 정하는 데도 쓰려고 앞에서 계산한다.
  const threePane = layout === "wide" && !isNew;
  // 「히스토리」·「파일」 합친 위 탭 — 앱이 unifiedHistory 를 주고 새 등록이 아니며,
  // 좁은 화면(compact)이거나 가운데 고정 조각이 있는 넓은 3칸일 때만 켠다. 꺼지면 아래 합친 탭 코드는 하나도 안 탄다.
  const unifiedCfg = adapter.components.unifiedHistory;
  const unifiedOn = Boolean(unifiedCfg) && !isNew && (layout === "compact" || Boolean(threePane && adapter.components.wideCenterPanel));
  // 처음 탭: initialTab 이 먼저다. 합친 탭이 켜져 있으면 initialWideSide 의 히스토리·파일은 그 탭으로 연다
  // (기존 wideSide 처럼 목록 말풍선(openOnHistory)이 함께 오면 말풍선이 앞서므로 읽지 않는다).
  const initialActiveTab: TopTab =
    initialTab ??
    (unifiedOn && !openOnHistory && initialWideSide === "history"
      ? UNIFIED_HISTORY_TAB
      : unifiedOn && !openOnHistory && initialWideSide === "files"
        ? UNIFIED_FILES_TAB
        : "__basic__");
  const [activeTab, setActiveTab] = useState<TopTab>(initialActiveTab);
  const [subTab, setSubTab] = useState<SubTab>("history");
  const [isAdmin, setIsAdmin] = useState(false);
  // 상단 분야 탭 편집(관리자) — 순서·이름 변경. 하위 탭과 같은 설정 row(detail-tab-config:unified-collab) 공유.
  const [topOrder, setTopOrder] = useState<string[]>([]);
  const [topLabels, setTopLabels] = useState<Record<string, string>>({});
  const [topHidden, setTopHidden] = useState<string[]>([]);
  // 관리자가 만든 "새 분야" 탭 목록(id + 처음 이름). 기존 분야와 합쳐 상단 탭으로 표시.
  const [topCustom, setTopCustom] = useState<Array<{ id: string; label: string }>>([]);
  const [topTabEditMode, setTopTabEditMode] = useState(false);
  // 목록 말풍선(openOnHistory)이 함께 오면 히스토리가 앞선다.
  const [wideSide, setWideSide] = useState<"info" | "history" | "files">(
    openOnHistory ? "history" : (initialWideSide ?? "history"),
  );
  // 오른쪽 「업무 현황」 레일 — 접힌 채로 시작한다(요청서 「기본적으로는 접힌 상태로 표시」,
  // 사장님 결정 2026-08-27 「기억하지 않음」). 저장·복원 없음. 여는 화면이 initialTrackRailOpen 을 넘길 때만 펼쳐 연다.
  const openTrackFirst = initialTrackRailOpen && layout === "wide" && !isNew && Boolean(adapter.components.wideCenterPanel);
  const [trackRailOpen, setTrackRailOpen] = useState(openTrackFirst);
  const [basicToolsSlot, setBasicToolsSlot] = useState<HTMLElement | null>(null);
  const [wideViewport, setWideViewport] = useState(() => {
    if (layout !== "wide") return false;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia("(min-width:1024px)").matches;
  });
  useEffect(() => {
    if (layout !== "wide") {
      setWideViewport(false);
      return;
    }
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width:1024px)");
    const onChange = () => setWideViewport(mq.matches);
    onChange();
    if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
    else mq.addListener(onChange);
    return () => {
      if (typeof mq.removeEventListener === "function") mq.removeEventListener("change", onChange);
      else mq.removeListener(onChange);
    };
  }, [layout]);
  const wideActive = layout === "wide" && !isNew && wideViewport;
  // 좁은 화면(휴대폰)에서도 3분할 내용을 쓰되, 한 번에 한 칸만 보여 주고 아래 단추로 바꾼다
  // (2026-08-23 사장님 선택 — 세 칸을 나란히 넣으면 한 칸이 130px 안팎이라 못 읽는다).
  // 2026-09-02 사장님 결정으로 "항상 포커스 모드"를 시도했으나, 같은 날 재검토 후
  // 원래대로(넓은 화면=3분할 동시보기, 좁은 화면만 포커스 모드) 되돌림.
  const narrowSwitch = layout === "wide" && !isNew && !wideViewport;
  // ERP 2분할(2026-09-02 사장님 승인): 넓은 화면 + 업무 현황 레일이 있으면 기본정보를 가운데 탭줄에 합친다.
  // 레일 없는 앱(하이브·일루아)·좁은 화면(포커스 모드)·compact 는 그대로.
  const mergeBasic = threePane && !narrowSwitch && Boolean(adapter.components.wideCenterPanel);
  // 앱별 추가 위쪽 탭 — 넓은 3칸 화면에서만. 비어 있으면 아래 단추·내용 자리가 아무것도 그리지 않는다(다른 앱 화면 불변).
  const extraTopTabs = threePane ? (adapter.components.extraTopTabs ?? []) : [];
  const [narrowPane, setNarrowPane] = useState<"basic" | "center" | "side">(() => {
    // 펼쳐 열기는 좁은 화면에서만 「업무 현황」 칸으로 시작한다. 넓은 화면은 레일을 펼치는 것으로 충분하고,
    // 여기에도 "side" 를 심으면 「접기」 뒤 창을 좁혔다 넓힐 때 아래 효과가 레일을 다시 연다.
    if (openTrackFirst && !wideViewport) return "side";
    return initialActiveTab === "__basic__" ? "basic" : "center";
  });
  // 지금 업무 현황이 눈에 보이는가(넓은 화면=펼침 / 좁은 화면=그 탭 선택).
  const trackVisible = narrowSwitch ? narrowPane === "side" : trackRailOpen;
  // 한 번이라도 보인 뒤에는 계속 붙여 둔다 — 다시 펼칠 때 목록을 다시 부르지 않기 위해.
  // 펼쳐 열면 첫 그림부터 붙인다 — 넓어진 빈 칸이 한 프레임 보이지 않게(손잡이 누름과 같은 규칙).
  const [trackEverShown, setTrackEverShown] = useState(openTrackFirst);
  useEffect(() => {
    if (trackVisible && !trackEverShown) setTrackEverShown(true);
  }, [trackVisible, trackEverShown]);
  // 좁은 화면에서 「업무 현황」을 보다가 창이 넓어지면 그 칸이 사라지지 않게 레일을 연다.
  // 「상세창을 새로 열면 항상 접힘」은 초깃값 false 로 유지한다.
  useEffect(() => {
    if (!narrowSwitch && narrowPane === "side") setTrackRailOpen(true);
    // narrowPane 은 일부러 의존 목록에서 뺀다 — 넓은 화면에서 값이 남아 있다고 다시 열면 안 된다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrowSwitch]);

  // 상호명(회사 이름) 인라인 수정 — 사용자가 헤더 제목을 눌러 바로 고친다(보이면 수정 가능). 저장은 상세 항목(_id)에 반영.
  // 부모 목록 통지는 저장 당시 콜백으로 보낸다. 상세 내부 조회·상태는 현재 회사 소유권에서만 적용한다.
  const [nameValue, setNameValue] = useState(() => String(row["02상호명"] ?? ""));
  // ── 신규 등록 모드 상태 (isNew 일 때만 사용) ──
  // NO.56: 신규 등록은 어떤 칸도 자동 선택값을 넣지 않는다(영업담당 "하이브" 하드코딩 제거 — 안 골라도 저장되던 버그).
  // 단, 빌려 쓰는 화면이 initialDraft 로 명시한 값은 미리 채운다(사용자가 고칠 수 있는 초깃값일 뿐 — 자동 선택이 아니다).
  const [draft, setDraft] = useState<Record<string, unknown>>(() => ({
    ...(initialDraft ?? {}),
    "02상호명": String(initialDraft?.["02상호명"] ?? row["02상호명"] ?? ""),
  }));
  const [pendingComments, setPendingComments] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const mountedRef = useRef(true);
  // StrictMode 는 마운트 효과를 정리→재실행한다 — 재실행 때 다시 true 로 돌려야 이후 비동기 응답이 버려지지 않는다.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const company = nameValue.trim() || "통합 보기";
  const saveName = useCallback(async (v: string) => {
    const orig = String(row["02상호명"] ?? "");
    const next = v.trim();
    if (!next || next === orig) { setNameValue(orig); return; }
    setNameValue(next);
    try {
      await adapter.api.saveOwnField(entryId, "02상호명", next);
      adapter.unsaved?.resolve(adapter.unsaved.makeId(adapter.unsaved.scope, entryId, "02상호명"));
      onSaved?.();
    } catch (e) {
      const kind = saveFailureKindOf(e);
      const bridge = adapter.unsaved;
      const m = e instanceof Error ? e.message : "";
      // 잠깐 실패·로그인 만료면 친 이름을 지우지 않고 앱의 저장 실패 막대에 담는다.
      if (bridge && kind !== "permanent") {
        const id = bridge.makeId(bridge.scope, entryId, "02상호명");
        bridge.report({
          id, scope: bridge.scope, rowId: entryId, fieldKey: "02상호명",
          rowLabel: orig || "이 항목", fieldLabel: "상호명", value: next,
          error: m || "상호명을 저장하지 못했습니다.", kind,
          retry: async () => {
            try { await adapter.api.saveOwnField(entryId, "02상호명", next); return true; } catch { return false; }
          },
          revert: () => { if (mountedRef.current) setNameValue(orig); },
        });
        return;
      }
      // 창이 이미 닫혔으면 안내·상태변경 생략 — 닫힌 뒤 경고창이 뜨는 문제 방지.
      if (mountedRef.current) {
        setNameValue(orig);
        alert(m || "상호명 저장에 실패했습니다. 다시 시도해 주세요.");
      }
    }
  }, [entryId, onSaved, row, adapter]);

  // 운영자 여부 — 운영자면 차수 카드·세부섹션 편집 UI 노출 (일반 사용자는 읽기/값 입력만)
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!cancelled && d?.role === "ADMIN") setIsAdmin(true); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // HistoryPanel에 주입할 API 객체 — adapter.api.loadComments/addComment/uploadImage 위임.
  const historyApi = useMemo<HistoryPanelApi>(() => ({
    loadComments: (id) => adapter.api.loadComments(id),
    addComment: (id, body) => adapter.api.addComment(id, body),
    uploadImage: (file) => adapter.api.uploadImage(file),
    // ★어댑터가 실었을 때만 넘긴다. 여기서 빠뜨리면 「카톡 보고」가 늘 기계글만 낸다 —
    //  배선이 네 자리(앱 어댑터 → 여기 → HistoryPanel 래퍼 → 공용 패널)라 한 곳만 새도 조용히 죽는다.
    ...(adapter.api.buildKakaoReport
      ? { buildKakaoReport: (id: string, commentId: string) => adapter.api.buildKakaoReport!(id, commentId) }
      : {}),
  }), [adapter]);

  // 데이터 패치 — 처음 1회는 스피너와 함께, 저장 후 새로고침은 조용히(silent: 스피너 없이)
  // 비동기 로드는 adapter.api.loadDomainRows 경유(ERP 전용 경로 캡슐화).
  // 동기 캐시 읽기는 adapter.api.getCachedDomainRows 경유 — ERP 전용 캐시 모듈 직접 의존 제거.
  const loadDetail = useCallback((silent = false) => {
    if (!mountedRef.current || detailOwnerRef.current !== detailOwner) return;
    const request = ++detailRequestRef.current;
    const current = () => mountedRef.current && detailOwnerRef.current === detailOwner && detailRequestRef.current === request;
    const key = detailOwner.customerKey;
    if (!silent) {
      // 표에서 미리 받아둔 분야 현황이 있으면 즉시 표시(불러오는 중 없이), 없으면 로딩 표시.
      const cached = adapter.api.getCachedDomainRows(key);
      if (cached) {
        setDetail(cached);
        setLoading(false);
      } else {
        setLoading(true);
      }
      setError(null);
    }
    adapter.api.loadDomainRows(key)
      .then((data) => {
        if (!current()) return;
        setDetail(data);
        setRowsLoadFailed(false);
        setError(null);
        setLoading(false);
      })
      .catch(() => {
        if (!current()) return;
        // 조용한 새로고침이어도 "못 불러왔다"는 기억한다 — 이후 판정이 이 값을 본다.
        setRowsLoadFailed(true);
        if (!silent) {
          setError("정보를 불러오지 못했습니다. 다시 시도해 주세요.");
          // 「업무 현황」은 오류 때 비어 있다 — 좁은 화면은 오류가 보이는 「정보 · 기록」 칸으로 옮기고,
          // 넓은 화면은 레일을 접어 빈 칸을 남기지 않는다(실패한 그때 한 번).
          if (adapter.components.wideCenterPanel) {
            setNarrowPane((pane) => (pane === "side" ? "center" : pane));
            setTrackRailOpen(false);
          }
        }
        setLoading(false);
      });
  }, [adapter, detailOwner]);

  // 처음과 대상(회사·어댑터)이 바뀔 때마다 불러온다 — 이전 대상의 응답은 버리므로 새 대상 조회가 없으면 '불러오는 중'에 멈춘다.
  // 어댑터는 앱마다 고정(memo)이라 대상이 그대로면 다시 부르지 않는다.
  useEffect(() => {
    if (isNew) { setLoading(false); return; } // 신규 등록은 불러올 기존 데이터가 없음
    loadDetail(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detailOwner]);

  // 어떤 칸이든 저장되면: 모달의 분야 데이터(detail)를 조용히 새로고침
  //  → '전체 영역 현황' 요약표·상단 상태점·분야 탭 값이 그 자리에서 바로 반영된다.
  //  + 뒤에 있는 목록 표도 새로고침(onSaved)하여 표↔상세창이 어긋나지 않게 한다.
  const handleSaved = useCallback(() => {
    if (mountedRef.current && detailOwnerRef.current === detailOwner) loadDetail(true);
    onSaved?.();
  }, [detailOwner, loadDetail, onSaved]);
  // 합친 히스토리의 분야 연결부에는 바뀌지 않는 함수로 넘긴다 — handleSaved 는 부모 onSaved 가 바뀔 때마다 새로 생겨,
  // 그대로 넘기면 연결부가 매번 새로 만들어져 목록을 처음부터 다시 읽는다. 최신 handleSaved 는 렌더가 끝난 뒤 ref 에 담는다.
  const savedRef = useRef(handleSaved);
  useLayoutEffect(() => {
    savedRef.current = handleSaved;
  }, [handleSaved]);
  const stableSaved = useCallback(() => savedRef.current(), []);

  // ── 신규 등록: 입력값(draft) 전체를 한 번에 POST. adapter.api.createEntry 경유(ERP 전용 경로 캡슐화). ──
  // 성공 후 히스토리 임시 메모 등록은 adapter.api.addComment + auth/me(공용) 경유.
  const handleCreate = useCallback(async () => {
    if (creating) return;
    const name = String(draft["02상호명"] ?? "").trim();
    if (!name) { setCreateErr("상호명을 입력해 주세요."); return; }
    // 빌려 쓰는 화면의 추가 규칙(예: 사업자번호·연락처가 둘 다 없으면 등록 금지) — 안 넘기면 통과.
    const blocked = validateCreate?.(draft);
    if (blocked) { setCreateErr(blocked); return; }
    setCreating(true);
    setCreateErr(null);
    try {
      const { id: newId } = await adapter.api.createEntry({ ...draft, "02상호명": name });
      if (newId && pendingComments.length > 0) {
        const me = await adapter.api.currentUser();
        const userName = String(me?.name ?? me?.email ?? "사용자");
        for (const text of pendingComments) {
          if (!text.trim()) continue;
          await adapter.api.addComment(newId, { action: "append", comment: { text, name: userName } }).catch(() => {});
        }
      }
      onSaved?.();
      const newRow = { ...draft, "02상호명": name, _id: newId } as RowData;
      // onCreated 부모가 이 등록 화면을 언마운트하지 않는 경우에도 "등록 중…"으로 잠기지 않게 해제.
      setCreating(false);
      if (onCreated) onCreated(newRow);
      else onClose();
    } catch (e) {
      setCreating(false);
      // 앱이 "등록을 멈추기만 한다"는 뜻으로 던지는 신호(__ 로 시작)는 오류가 아니다.
      // 예: 중복 안내에서 '닫기'를 눌러 입력 화면을 그대로 두는 경우 — 여기서 빨간 실패 문구가
      // 뜨면 사용자가 저장이 깨진 줄 안다(3앱 공통으로 있던 헷갈림).
      const msg = e instanceof Error ? e.message : "";
      if (msg.startsWith("__")) { setCreateErr(null); return; }
      setCreateErr("등록에 실패했습니다. 다시 시도해 주세요.");
    }
  }, [creating, draft, pendingComments, onSaved, onClose, onCreated, adapter, validateCreate]);

  // 상단 분야 탭 — 저장된 순서·이름 불러오기(adapter.api.loadTabConfig 경유)
  useEffect(() => {
    let cancelled = false;
    adapter.api.loadTabConfig()
      .then((j) => {
        const d = (j as { data?: unknown })?.data;
        if (cancelled || !d || typeof d !== "object") return;
        const data = d as Record<string, unknown>;
        if (Array.isArray(data.topOrder)) {
          setTopOrder(data.topOrder.filter((k: unknown): k is string => typeof k === "string"));
        }
        if (data.topLabels && typeof data.topLabels === "object" && !Array.isArray(data.topLabels)) {
          setTopLabels(data.topLabels as Record<string, string>);
        }
        if (Array.isArray(data.topHidden)) {
          setTopHidden(data.topHidden.filter((k: unknown): k is string => typeof k === "string"));
        }
        if (Array.isArray(data.topCustom)) {
          setTopCustom(
            data.topCustom.filter(
              (c: unknown): c is { id: string; label: string } =>
                !!c && typeof (c as { id?: unknown }).id === "string" && typeof (c as { label?: unknown }).label === "string",
            ),
          );
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [adapter]);

  const saveTopTabConfig = useCallback((bodyObj: Record<string, unknown>) => {
    adapter.api.saveTabConfig(bodyObj).catch(() => { /* 저장 실패해도 화면 유지 — 다음 열람 때 서버값으로 정렬 */ });
  }, [adapter]);

  // 관리자가 만든 새 분야 → 기존 분야와 같은 모양(DomainGroup)으로 변환(데이터 영역은 없음).
  const customGroups = useMemo<DomainGroup[]>(
    () => topCustom.map((c) => ({ key: c.id, label: c.label, domains: [] }) as DomainGroup),
    [topCustom],
  );
  const customIdSet = useMemo(() => new Set(topCustom.map((c) => c.id)), [topCustom]);
  const allGroups = useMemo(() => [...DOMAIN_GROUPS, ...customGroups], [customGroups]);
  // 저장된 순서·이름을 적용한 표시용 분야 탭 목록(기본정보는 별도 고정이라 제외)
  const orderedGroups = useMemo(() => applyTabConfig(allGroups, topOrder, topLabels), [allGroups, topOrder, topLabels]);
  // 숨긴 분야를 뺀 실제 노출 목록(편집 모드에서는 숨긴 것도 보여줘 다시 켤 수 있게 함)
  const visibleGroups = useMemo(() => orderedGroups.filter((g) => !topHidden.includes(g.key)), [orderedGroups, topHidden]);

  // ── 합친 「히스토리」 탭 ──
  // 로그인 사용자 이름 — 켜졌을 때만 묻는다(안 켠 앱은 통신이 하나도 늘지 않는다).
  const [userName, setUserName] = useState<string | null>(null);
  useEffect(() => {
    if (!unifiedOn) return;
    let cancelled = false;
    void getAuthUserName().then((name) => {
      if (!cancelled) setUserName(name);
    });
    return () => { cancelled = true; };
  }, [unifiedOn]);

  // 분야 연결부 목록 — 아래 서명 글자가 바뀔 때만 새로 만든다(렌더 중 서명이 다르면 state 를 바꾸는 파생 상태 방식).
  // 서명에는 연결부 구성에 쓰이는 값만 넣는다. 분야 히스토리 칸(uc:*:_history)·_comments·_commentCount 는 뺀다 —
  // 저장할 때마다 상세가 조용히 다시 읽혀 행 객체가 바뀌는데, 그때마다 새로 만들면 목록을 처음부터 다시 읽고 입력 중 상태가 흔들린다.
  // 행을 못 불러온 동안 만든 연결부가 읽기 전용·실패 상태로 남지 않게 rowsLoadFailed 는 넣는다.
  // 대상이 막 바뀐 렌더(detailStateOwner 가 아직 옛것)에서는 detail 이 옛 회사 것이라 만들지 않는다.
  // 상세가 「못 찾음」(loadDomainRows 가 null — 실패 아님)으로 끝나도 불러오기가 끝났으면(!loading) 빈 줄로 만든다.
  // 전에는 detail 이 있어야만 만들어 그 경우 「히스토리」 탭이 영원히 Spinner 였다. 통합이 꺼진 옛 길은 rowsOfGroup(null)=[] 로 동작한다.
  let historySig: string | null = null;
  if (unifiedCfg && unifiedOn && (detail || !loading) && userName !== null && detailStateOwner === detailOwner) {
    historySig = JSON.stringify([
      entryId,
      normalizeBizno(row["15사업자번호"]),
      isAdmin,
      userName,
      rowsLoadFailed,
      visibleGroups.map((g) => [
        g.key,
        g.label,
        unifiedCfg.readOnlyGroups?.includes(g.key) ?? false,
        customIdSet.has(g.key),
        rowsOfGroup(detail, g).map((r) => r.entryId),
      ]),
    ]);
  }
  // 사업자번호 없는 분야가 방금 저장한 히스토리 칸 값 — 연결부는 저장 뒤 다시 만들지 않으므로 여기에 기억한다.
  // 열쇠에 entryId 가 들어가 회사가 바뀌어도 섞이지 않으니 비우지 않는다.
  const ownFieldCacheRef = useRef(new Map<string, OwnFieldMemory>());
  // 업체(entryId)별로 마지막에 받은 행. 사업자번호 없는 분야의 연결부는 저장마다 다시 만들지 않으므로(위 서명), 만들 때 받은 행이 아니라
  // 이 값으로 지금 행을 읽는다 — 상위 화면이 다른 직원의 메모가 든 새 행을 넘겨도 그 메모를 지우지 않게.
  // 업체별로 담아 다른 업체로 넘어간 뒤에도 옛 연결부가 자기 업체의 마지막 행을 읽는다.
  // 아래 연결부를 만드는 같은 렌더에서도 새 행을 보도록 렌더 중에 담는다(위 detailOwnerRef 와 같은 방식).
  const latestRowByIdRef = useRef(new Map<string, typeof row>());
  if (entryId) latestRowByIdRef.current.set(entryId, row);
  const [historyBuilt, setHistoryBuilt] = useState<{ sig: string; value: DetailHistorySources } | null>(null);
  if (historySig === null) {
    // 꺼졌거나 상세·이름이 아직 없다 — 옛 연결부를 비워, 다시 준비되면 새로 만든다(대상·어댑터가 바뀐 경우 포함).
    if (historyBuilt !== null) setHistoryBuilt(null);
  } else if (historyBuilt?.sig !== historySig && unifiedCfg && (detail || !loading) && userName !== null) {
    // 위 서명 조건과 같다 — 타입이 좁혀지도록 다시 적었다.
    // 만들 때의 업체·행 — 연결부가 읽는 「지금 행」은 이 업체의 마지막 행이다.
    const builtEntryId = entryId;
    const builtRow = row;
    setHistoryBuilt({
      sig: historySig,
      value: buildDetailHistorySources({
        groups: visibleGroups,
        customIds: customIdSet,
        rowsOf: (g) => rowsOfGroup(detail, g),
        allRows: detail && Array.isArray(detail.domainRows) ? detail.domainRows : [],
        primaryRow: row as Record<string, unknown>,
        getPrimaryRow: () =>
          ((builtEntryId ? latestRowByIdRef.current.get(builtEntryId) : undefined) ?? builtRow) as Record<string, unknown>,
        entryId,
        isAdmin,
        currentUserName: userName,
        onSaved: stableSaved,
        adapter,
        historyApi,
        config: unifiedCfg,
        rowsLoadFailed,
        ownFieldCache: ownFieldCacheRef.current,
      }),
    });
  }
  const unifiedSources = historySig !== null && historyBuilt?.sig === historySig ? historyBuilt.value : null;

  // 목록 말풍선(히스토리) 클릭으로 열렸으면(openOnHistory) — detail 로드 후 1회:
  //  선호 분야(historyPreferredGroup, ERP=경정청구·일루아=정부지원금)에 히스토리가 있으면 그 분야,
  //  없으면 "히스토리가 있는 첫 분야"로 이동(요청 3). 어디에도 히스토리가 없으면 "데이터 있는 첫 분야"로 폴백(회귀 방지).
  //  그 분야 하위 탭은 기본값이 "history"라 히스토리가 먼저 보인다. NO.80b
  const didInitHistoryRef = useRef(false);
  useEffect(() => {
    if (!openOnHistory || didInitHistoryRef.current || !detail) return;
    const orderedKeys = visibleGroups.map((g) => g.key);
    const byKey = new Map(visibleGroups.map((g) => [g.key, g] as const));
    const groupHasHistory = (key: string): boolean => {
      const g = byKey.get(key);
      if (!g) return false;
      // 분야에 히스토리(엔티티 댓글)가 있는지 — 그 분야 도메인 행들의 _commentCount 합으로 판정.
      // 서버는 댓글 수를 행 값(row) 안에 싣는다(ERP customer-360-fast). 바깥을 읽으면 늘 「없음」이라 우선 분야가 무시됐다.
      // 댓글 수를 행 바깥에 싣는 앱도 있어 row 에 없으면 행 바깥 값을 읽는다.
      return rowsOfGroup(detail, g).some(
        (r) => Number(r.row?._commentCount ?? Reflect.get(r, "_commentCount")) > 0,
      );
    };
    const target =
      pickHistoryTargetGroup(orderedKeys, groupHasHistory, historyPreferredGroup) ??
      visibleGroups.find((g) => rowsOfGroup(detail, g).length > 0)?.key ??
      null;
    if (unifiedOn) {
      // 합친 탭이 켜져 있으면 분야 탭 대신 「히스토리」 탭을 연다. 분야에 행이 하나도 없어도 연다(필터는 「전체」).
      // 목표가 이 앱의 히스토리 분야(사용자 정의 분야가 아닌 것)면 그 분야 단추를 눌러 둔다.
      // 연결부가 아직 없어도 정할 수 있게 연결부가 아니라 분야 목록으로 가린다 — 모르는 키는 탭이 「전체」로 본다.
      const isHistoryKey = target !== null && visibleGroups.some((g) => g.key === target && !customIdSet.has(g.key));
      setActiveTab(UNIFIED_HISTORY_TAB);
      setHistoryFilter(isHistoryKey && target ? target : ALL_DOMAIN_FILTER);
      setHistoryPicked(null);
      // 말풍선으로 연 분야가 「마지막으로 본 분야」다 — 나중에 「전체」를 눌러도 기록할 곳 기본값이 그 분야다.
      if (isHistoryKey && target) setLastGroupKey(target);
      setNarrowPane(threePane && adapter.components.wideCenterPanel ? "center" : "side");
      didInitHistoryRef.current = true;
      return;
    }
    if (target) {
      setActiveTab(target);
      setSubTab("history");
      setNarrowPane(threePane && adapter.components.wideCenterPanel ? "center" : "side");
      didInitHistoryRef.current = true;
    }
  }, [openOnHistory, detail, visibleGroups, historyPreferredGroup, threePane, adapter, unifiedOn, customIdSet]);

  // wide 에서는 기본정보가 왼쪽 고정이라 가운데 탭이 __basic__ 이면 첫 분야로 옮긴다. compact 영향 0.
  useEffect(() => {
    if (!threePane || mergeBasic) return;
    if (activeTab !== "__basic__") return;
    const first = visibleGroups[0];
    if (first) setActiveTab(first.key);
  }, [threePane, activeTab, visibleGroups, mergeBasic]);

  // 추가 탭이 켜진 채 그 탭이 사라지면(어댑터가 바뀌거나 넓은 3칸이 아니게 된 경우) 분야 탭처럼 다뤄져 빈 화면이 된다 — 기본정보/첫 분야로 되돌린다.
  useEffect(() => {
    const key = extraTopTabKeyOf(activeTab);
    if (key === null || extraTopTabs.some((t) => t.key === key)) return;
    setActiveTab(threePane && !mergeBasic ? (visibleGroups[0]?.key ?? "__basic__") : "__basic__");
  }, [activeTab, extraTopTabs, threePane, mergeBasic, visibleGroups]);

  // 합친 「히스토리」·「파일」 탭이 켜진 채 그 탭이 사라지면(어댑터가 바뀜 등) 분야 탭처럼 다뤄져 빈 화면이 된다 — 추가 탭과 같은 규칙으로 되돌린다.
  useEffect(() => {
    if (unifiedOn || !activeTab.startsWith(UNIFIED_TAB_PREFIX)) return;
    setActiveTab(threePane && !mergeBasic ? (visibleGroups[0]?.key ?? "__basic__") : "__basic__");
  }, [unifiedOn, activeTab, threePane, mergeBasic, visibleGroups]);

  const headerChips = useMemo(() => {
    if (!headerChipKeys || headerChipKeys.length === 0) return [] as Array<{ key: string; text: string }>;
    const out: Array<{ key: string; text: string }> = [];
    for (const key of headerChipKeys) {
      const text = formatHeaderChip((row as Record<string, unknown>)[key]);
      if (text) out.push({ key, text });
      if (out.length >= 5) break;
    }
    return out;
  }, [headerChipKeys, row]);

  const moveTopTab = useCallback((idx: number, dir: -1 | 1) => {
    const keys = orderedGroups.map((g) => g.key);
    const j = idx + dir;
    if (j < 0 || j >= keys.length) return;
    [keys[idx], keys[j]] = [keys[j], keys[idx]];
    setTopOrder(keys);
    saveTopTabConfig({ op: "order", which: "top", order: keys });
  }, [orderedGroups, saveTopTabConfig]);

  // 분야 탭 숨김/보임 토글
  const toggleHideTopTab = useCallback((key: string) => {
    setTopHidden((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      saveTopTabConfig({ op: "hidden", which: "top", hidden: next });
      return next;
    });
  }, [saveTopTabConfig]);

  // 상단 탭 초기화 — 상단 순서·이름·숨김만 되돌린다(하위 탭 설정은 보존). 서버에서 한 번에 처리(원자적).
  const resetTopTabs = useCallback(() => {
    setTopOrder([]);
    setTopLabels({});
    setTopHidden([]);
    setTopTabEditMode(false);
    saveTopTabConfig({ op: "reset", which: "top" });
  }, [saveTopTabConfig]);

  // 새 분야 탭 추가(관리자) — 빈 분야를 만든다. 이름은 편집 모드에서 인라인으로 바꾼다(기존 분야 이름변경과 동일).
  const addCustomDomain = useCallback(() => {
    // 같은 순간에 두 번 눌러도 겹치지 않도록 임의 꼬리표를 붙여 고유 id 를 만든다.
    const id = `dgrp_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
    const label = "새 분야";
    setTopCustom((prev) => [...prev, { id, label }]);
    saveTopTabConfig({ op: "addTop", id, label });
  }, [saveTopTabConfig]);

  // 새 분야 탭 삭제(관리자) — 관리자가 만든 분야만 삭제 가능. 순서·이름·숨김에서도 정리하고, 보던 탭이면 기본정보로 이동.
  const removeCustomDomain = useCallback((id: string) => {
    if (!confirm("이 분야 탭을 삭제하시겠습니까? (모든 사용자에게 적용됩니다)")) return;
    setTopCustom((prev) => prev.filter((c) => c.id !== id));
    setTopOrder((prev) => prev.filter((k) => k !== id));
    setTopLabels((prev) => { const nx = { ...prev }; delete nx[id]; return nx; });
    setTopHidden((prev) => prev.filter((k) => k !== id));
    setActiveTab((cur) => (cur === id ? "__basic__" : cur));
    saveTopTabConfig({ op: "removeTop", id });
  }, [saveTopTabConfig]);

  // 탭 이동 핸들러 (현황표 "탭 열기" 버튼에서 호출)
  const openGroupTab = useCallback((groupKey: string) => {
    setActiveTab(groupKey);
    setNarrowPane("center");
  }, []);

  // 현재 그룹 탭에 해당하는 도메인 행들
  const currentGroup = orderedGroups.find((g) => g.key === activeTab) ?? null;
  const currentRows = currentGroup ? rowsOfGroup(detail, currentGroup) : [];

  // 마지막으로 본 분야 — 렌더 중 달라졌으면 바로 맞춘다(파생 상태). 합친 탭·기본정보·추가 탭으로 가도 남는다.
  if (unifiedOn && currentGroup && currentGroup.key !== lastGroupKey) setLastGroupKey(currentGroup.key);
  // 「전체」가 눌린 채 분야 탭을 보면 직접 고른 기록할 곳은 지워진다 — 방금 본 분야가 기본이 된다(승인 시안).
  // 분야 단추가 눌려 있으면 지우지 않고, 기본정보·파일 탭은 분야 탭이 아니라서 둘 다 남는다. 분야 탭을 보는 동안은 히스토리 탭이 안 보인다.
  if (unifiedOn && currentGroup && historyFilter === ALL_DOMAIN_FILTER && historyPicked !== null) setHistoryPicked(null);
  // 기록할 곳 기본값: 마지막으로 본 분야 → 목록 말풍선의 우선 분야 → 쓸 수 있는 첫 분야 → 없음. 연결부에 있는 분야만 쓴다.
  const historySourceKeys = unifiedSources ? unifiedSources.sources.map((s) => s.key) : [];
  const contextDomain =
    lastGroupKey !== null && historySourceKeys.includes(lastGroupKey)
      ? lastGroupKey
      : historyPreferredGroup !== undefined && historySourceKeys.includes(historyPreferredGroup)
        ? historyPreferredGroup
        : (unifiedSources?.sources.find((s) => s.writable)?.key ?? null);
  // 합친 「히스토리」 탭 본문 — 그 탭을 보는 동안만 만든다. 넓은 화면·좁은 화면이 같이 쓴다.
  const unifiedHistoryBody =
    unifiedOn && unifiedCfg && activeTab === UNIFIED_HISTORY_TAB ? (
      unifiedSources && userName !== null ? (
        <>
          {/* 사업자번호가 없어 이 화면(행 칸)에만 저장하는 분야가 있으면 한 번만 알린다. */}
          {unifiedSources.ownFieldKeys.length > 0 && (
            <div className="px-4 pt-3 flex-shrink-0">
              <NoBiznoNotice />
            </div>
          )}
          <div className="flex flex-1 min-h-0 flex-col">
            <UnifiedHistoryTab
              key={entryId}
              sources={unifiedSources.sources}
              initialFilter={historyFilter}
              initialPicked={historyPicked}
              onViewChange={(view) => {
                setHistoryFilter(view.filter);
                setHistoryPicked(view.picked);
              }}
              contextDomain={contextDomain}
              currentUserName={userName}
              ownSource={unifiedCfg.ownSource ?? "erp"}
              isAdmin={isAdmin}
              timeFormatter={timeAgo}
              pollingIntervalMs={5000}
              enableImagePaste
              sourceBadge={unifiedCfg.sourceBadge ?? DEFAULT_UNIFIED_SOURCE_BADGE}
              foreignWriteHint={unifiedCfg.foreignWriteHint}
              itemFooter={unifiedCfg.itemFooter}
              collapsibleComposer={unifiedCfg.collapsibleComposer}
              draftId={entryId}
            />
          </div>
        </>
      ) : error ? null : (
        // 연결부는 상세와 사용자 이름이 다 와야 만든다. 상세를 못 읽었으면 오류 안내가 이미 떠 있으니 빈 칸으로 둔다.
        <Spinner />
      )
    ) : null;
  // 이 그룹의 본 패널(차수 카드 등)을 오른쪽 「정보」 칸으로 옮기는가 — 어댑터 옵트인(wide 전용).
  // 가운데 고정 조각 — 어느 분야 탭을 골라도 가운데는 이 한 벌만 그린다(2026-08-23 사장님 지시).
  // 미지정 앱(하이브·일루아)·compact 는 이 값이 없어 기존 동작 그대로.
  // 좁은 화면 전환 방식에서도 같은 배치를 쓴다 — 「업무 현황」 칸에 업무 현황이 나와야 한다.
  // 오른쪽 줄에 직접 그릴 세부 탭 — 경정청구(자기 분야)는 계약·환불·미팅, 그 외 분야는 정산까지.
  // 어댑터가 이 분야에서 숨기라고 한 하위 탭(hiddenSubTabsByGroup) — 단추만 가리고 값은 지우지 않는다.
  // 미지정이면 빈 목록이라 아래 거름이 같은 목록을 그대로 돌려준다(하이브·일루아 불변).
  const groupHidden = groupHiddenSubTabs(adapter, currentGroup?.key);
  const rightSubTabsAll =
    currentGroup?.key === adapter.ownDomain
      ? ([
          { key: "contract", label: "계약정보" },
          { key: "refund", label: "환불정보" },
          { key: "meetings", label: "미팅정보" },
        ] as const)
      : ([
          { key: "contract", label: "계약정보" },
          { key: "settlement", label: "정산정보" },
          { key: "refund", label: "환불정보" },
          { key: "meetings", label: "미팅정보" },
        ] as const);
  const rightSubTabs = filterRightSubTabs(rightSubTabsAll, groupHidden);
  const WideCenterPanel = threePane ? adapter.components.wideCenterPanel : undefined;
  const TrackRailBadge = adapter.components.trackRailBadge;
  // 직접 만든 분야 — 고정 조각이 가운데를 차지하면 이 조각도 오른쪽으로 옮겨야 한다.
  // (안 옮기면 그 탭을 골라도 아무 데도 안 그려져 빈 화면이 된다.)
  const customOnRight = Boolean(
    threePane && WideCenterPanel && currentGroup && customIdSet.has(currentGroup.key),
  );
  const infoOnRight = Boolean(
    threePane &&
      currentGroup &&
      !customIdSet.has(currentGroup.key) &&
      // 고정 조각이 있으면 모든 분야에서 본 패널을 오른쪽으로(가운데는 고정 조각 몫).
      // 없으면 예전대로 그룹별 지정(widePanelPlacement)만 따른다.
      (Boolean(WideCenterPanel) || adapter.components.widePanelPlacement?.[currentGroup.key] === "right"),
  );

  // 오른쪽 칸 세그먼트 보정 — 「정보」 배치가 없는 그룹에서 info 에 머물면 빈 칸이 된다.
  // 목록 말풍선(히스토리)으로 연 경우엔 첫 보정에서 히스토리 의도를 지킨다(적대적 리뷰 지적).
  // 첫 칸을 넘긴 경우(initialWideSide="files"·"history")도 같다 — 말풍선이 함께 오면 히스토리가 앞선다.
  // 의도는 그 보정을 부른 조건(sig)이 바뀔 때 버린다 — 개발 모드(StrictMode)는 같은 조건으로 효과를 두 번 부르므로
  // 첫 번에 지워 버리면 두 번째가 「정보」로 덮는다.
  const sideIntentRef = useRef<{ side: "history" | "files"; usedSig?: string } | null>(
    openOnHistory
      ? { side: "history" }
      : initialWideSide === "files" || initialWideSide === "history"
        ? { side: initialWideSide }
        : null,
  );
  useEffect(() => {
    if (!threePane) return;
    const sig = `${threePane}|${infoOnRight}|${customOnRight}|${currentGroup?.key}`;
    if (sideIntentRef.current?.usedSig !== undefined && sideIntentRef.current.usedSig !== sig) sideIntentRef.current = null;
    if (infoOnRight || customOnRight) {
      // 「정보」를 켜면서 세부 탭이 그 줄에 없는 값(history)으로 남으면 어느 단추도 안 켜진다.
      // 폴백은 거른 목록의 첫 탭 — 「계약정보」를 숨긴 분야(고용지원금 등)는 「정산정보」로 열린다. 목록이 비면 예전 값("contract").
      if (infoOnRight) {
        const fallbackSubTab = (rightSubTabs[0]?.key ?? "contract") as SubTab;
        setSubTab((cur) => (rightSubTabs.some((t) => t.key === cur) ? cur : fallbackSubTab));
      }
      if (sideIntentRef.current) {
        sideIntentRef.current.usedSig = sig;
        setWideSide(sideIntentRef.current.side);
      } else {
        setWideSide("info");
      }
    } else {
      setWideSide((cur) => (cur === "info" ? "history" : cur));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threePane, infoOnRight, customOnRight, currentGroup?.key]);


  // 창을 닫기 직전, 입력 중이던 칸의 포커스를 풀어 그 칸의 자동 저장(포커스가 빠질 때 실행)이
  // 먼저 일어나게 한다. 바깥 어두운 영역이나 ✕ 클릭은 칸의 포커스를 자동으로 풀어주지 않는
  // 브라우저가 있어, 이 처리가 없으면 방금 입력한 값이 저장되지 못한 채 창이 닫혀 값이 사라진다.
  const handleClose = async () => {
    const active = (typeof document !== "undefined" ? document.activeElement : null) as HTMLElement | null;
    if (active && typeof active.blur === "function" && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
      active.blur();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    onClose();
  };

  // ── 신규 등록 모드 — 별도 렌더(기존 상세창 경로는 건드리지 않아 회귀 없음) ──
  if (isNew) {
    const newName = String(draft["02상호명"] ?? "");
    // 빌려 쓰는 화면의 추가 규칙에 걸리면 등록 버튼을 잠그고 이유를 보여 준다(안 넘기면 항상 null).
    const blockedReason = validateCreate?.(draft) ?? null;
    const onHistoryTab = activeTab === "__history__";
    return (
      <FieldOptionsProvider value={adapter.fieldOptions}>
      <div className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center" onClick={onClose}>
        <div className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
        <div
          className="relative bg-white shadow-2xl w-full h-full sm:w-[90vw] sm:h-auto sm:max-w-[800px] sm:max-h-[92vh] flex flex-col rounded-none sm:rounded-2xl overflow-hidden animate-modal-in"
          onClick={(e) => e.stopPropagation()}
        >
          {/* 헤더 */}
          <div className="border-b border-wedly-bd/60 px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between flex-shrink-0 gap-2">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-wedly-navy flex items-center justify-center text-white text-base font-bold flex-shrink-0">＋</div>
              <span className="text-[15px] font-bold text-wedly-navy">{newTitle ?? "새 업체 등록"}</span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={handleCreate}
                disabled={creating || !newName.trim() || !!blockedReason}
                className="rounded-lg bg-wedly-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wedly-navy/90 disabled:opacity-40"
              >
                {creating ? "등록 중…" : (createLabel ?? "등록")}
              </button>
              <button
                onClick={onClose}
                className="flex items-center justify-center w-9 h-9 sm:w-8 sm:h-8 rounded-lg hover:bg-wedly-bg-gray text-wedly-t2 hover:text-wedly-t2 transition-colors flex-shrink-0"
                aria-label="닫기"
              >
                <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
                  <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          </div>

          {/* 상호명(필수) */}
          <div className="px-3 sm:px-6 py-3 border-b border-wedly-bd/60 flex-shrink-0">
            <label className="mb-1 block text-[12px] font-medium text-wedly-t2">
              상호명 <span className="text-wedly-red">*</span>
            </label>
            <input
              type="text"
              value={newName}
              onChange={(e) => setDraft((d) => ({ ...d, "02상호명": e.target.value }))}
              placeholder="상호명을 입력하세요"
              autoFocus
              className="w-full rounded-lg border border-wedly-bd px-3 py-2 text-sm focus:border-wedly-accent focus:outline-none"
            />
            {/* 등록을 눌러보기 전에도 막힌 이유가 보이게 한다(빌려 쓰는 화면 규칙). 오류 문구가 우선. */}
            {(createErr ?? blockedReason) && (
              <p className="mt-2 text-[13px] font-medium text-wedly-red">{createErr ?? blockedReason}</p>
            )}
          </div>

          {/* 탭바 — 기본정보 / 히스토리 */}
          <div className="flex items-center gap-1 bg-wedly-bg-gray/50 border-b border-wedly-bd/60 flex-shrink-0 px-3 sm:px-6 py-2">
            <button
              onClick={() => setActiveTab("__basic__")}
              className={`px-3 py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors ${
                !onHistoryTab ? "bg-wedly-bg-blue text-wedly-accent-ink" : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
              }`}
            >
              기본정보
            </button>
            <button
              onClick={() => setActiveTab("__history__")}
              className={`px-3 py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors ${
                onHistoryTab ? "bg-wedly-bg-blue text-wedly-accent-ink" : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
              }`}
            >
              히스토리
            </button>
          </div>

          {/* 본문 */}
          <div className="flex-1 min-h-0 overflow-y-auto">
            {!onHistoryTab ? (
              <BasicInfoPanel
                row={row}
                detail={null}
                loading={false}
                onOpenTab={() => {}}
                onSaved={() => {}}
                isAdmin={isAdmin}
                orderedGroups={[]}
                isNew
                draft={draft}
                onDraftChange={(key, val) => setDraft((d) => ({ ...d, [key]: val }))}
                saveOwnField={adapter.api.saveOwnField}
                ownDomain={adapter.ownDomain}
                loadColumnConfig={adapter.api.loadColumnConfig}
                saveColumnConfig={adapter.api.saveColumnConfig}
                loadManagers={adapter.api.loadManagers}
                adapter={adapter}
                hiddenColumnKeys={hiddenColumnKeys}
              />
            ) : (
              <div className="p-4 space-y-2">
                <textarea
                  placeholder="등록과 함께 남길 히스토리 메모 (선택) — Enter 로 추가"
                  rows={3}
                  className="w-full rounded-lg border border-wedly-bd px-3 py-2 text-sm focus:border-wedly-accent focus:outline-none"
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      const t = e.currentTarget;
                      const v = t.value.trim();
                      if (v) { setPendingComments((p) => [...p, v]); t.value = ""; }
                    }
                  }}
                />
                <div className="text-[11px] text-wedly-muted">저장 시 함께 등록됩니다</div>
                {pendingComments.map((c, i) => (
                  <div key={i} className="flex items-start gap-2 rounded-lg border border-wedly-bd/60 px-3 py-2 text-sm text-wedly-t1">
                    <span className="flex-1 whitespace-pre-wrap">{c}</span>
                    <button
                      onClick={() => setPendingComments((p) => p.filter((_, j) => j !== i))}
                      className="text-[12px] text-wedly-muted hover:text-wedly-red flex-shrink-0"
                    >
                      삭제
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
      </FieldOptionsProvider>
    );
  }

  if (wideActive || narrowSwitch) {
    // 합친 탭이 켜지면 오른쪽 칸은 늘 「정보」다(이때는 모든 분야가 정보·사용자 정의 칸으로 간다). 히스토리·파일은 위 줄 알약이 맡는다.
    // setWideSide 를 부르는 곳은 그대로 두고, 그리는 쪽에서만 이 값을 읽는다.
    const sideView: "info" | "history" | "files" = unifiedOn ? "info" : wideSide;
    // 오른쪽 줄 단추 — 두 줄로 쪼개지지 않게 whitespace-nowrap·shrink-0(2026-08-24 사장님 지적).
    const sideBtn = (key: "info" | "history" | "files", label: string) => (
      <button
        type="button"
        onClick={() => setWideSide(key)}
        className={sideView === key
          ? "bg-wedly-bg-blue text-wedly-accent-ink font-semibold rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"
          : "text-wedly-t2 hover:bg-wedly-bg-gray rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"}
      >
        {label}
      </button>
    );
    // 추가 위쪽 탭 단추 — 「기본정보」 단추와 같은 모양(아이콘 없이 글자만). 탭이 없으면 빈 목록이라 아무것도 안 그린다.
    const renderExtraTopTabButton = (tab: ExtraTopTab) => (
      <button
        key={`extra-${tab.key}`}
        type="button"
        // 히스토리로 열기 효과와 같은 규칙으로 narrowPane 을 맞춘다 — 좁은 화면 전환에서도 이 탭 줄이 있는 칸이 보이게.
        onClick={() => { setActiveTab(extraTopTabValue(tab.key)); setNarrowPane(threePane && adapter.components.wideCenterPanel ? "center" : "side"); }}
        className={`${mergeBasic ? "px-2" : "px-3"} py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 flex-shrink-0 ${
          activeTab === extraTopTabValue(tab.key) ? "bg-wedly-bg-blue text-wedly-accent-ink" : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
        }`}
      >
        {tab.useDot && <ExtraTopTabDotView key={`${tab.key}:${entryId}`} useDot={tab.useDot} primaryRow={row} entryId={entryId} isAdmin={isAdmin} />}
        {tab.label}
      </button>
    );
    // 자리 — 지정이 없으면 분야 알약 앞, "afterDomains" 면 분야 알약 뒤, { afterDomain } 이면 그 분야 알약 바로 뒤.
    // 모두 「탭 편집」 대상은 아니다(분야 알약 목록 밖).
    const extraTopTabButtons = extraTopTabs.filter((tab) => !tab.placement).map(renderExtraTopTabButton);
    const afterDomainTopTabButtons = extraTopTabs.filter((tab) => tab.placement === "afterDomains").map(renderExtraTopTabButton);
    const shownDomainGroups = isAdmin && topTabEditMode ? orderedGroups : visibleGroups;
    const besideDomainTopTabButtons = (domain: string) => extraTopTabs.filter((tab) => extraTopTabDomain(tab) === domain).map(renderExtraTopTabButton);
    // 붙을 분야가 화면에 없는 탭 — 사라지지 않게 분야 알약 맨 앞에 둔다.
    const strayTopTabButtons = extraTopTabs
      .filter((tab) => { const domain = extraTopTabDomain(tab); return domain !== null && !shownDomainGroups.some((g) => g.key === domain); })
      .map(renderExtraTopTabButton);
    // 「히스토리」·「파일」 알약 — 추가 탭 단추와 같은 모양. 합친 탭이 꺼져 있으면 null 이라 아무것도 안 그린다.
    // 관리자 「탭 편집」 모드에서도 이 두 알약은 편집 대상이 아니라 그대로 있다(분야 알약 목록 밖).
    const unifiedTabButtons = unifiedOn
      ? ([["history", "히스토리", UNIFIED_HISTORY_TAB], ["files", "파일", UNIFIED_FILES_TAB]] as const).map(([id, label, tab]) => (
          <button
            key={`unified-${id}`}
            type="button"
            data-unified-tab={id}
            // 추가 탭과 같은 규칙으로 narrowPane 을 맞춘다 — 좁은 화면 전환에서도 이 탭 줄이 있는 칸이 보이게.
            onClick={() => { setActiveTab(tab); setNarrowPane(threePane && adapter.components.wideCenterPanel ? "center" : "side"); }}
            className={`${mergeBasic ? "px-2" : "px-3"} py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 flex-shrink-0 ${
              activeTab === tab ? "bg-wedly-bg-blue text-wedly-accent-ink" : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
            }`}
          >
            {label}
          </button>
        ))
      : null;
    // 지금 켜진 추가 탭(없으면 undefined) — 켜졌을 때만 내용을 그려 누를 때만 자료를 부르게 한다.
    const activeExtraTab = extraTopTabs.find((tab) => extraTopTabValue(tab.key) === activeTab);
    // ERP 만 가운데 고정 조각을 넣는다. 없으면 지금 3분할 그대로(하이브·일루아 한 픽셀도 안 바뀜).
    const hasTrackRail = Boolean(WideCenterPanel);

    const errorBlock = (
      <>
                {error && (
                  <div className="p-6">
                    <div className="rounded-xl border border-wedly-bd-red bg-wedly-bg-red px-4 py-3 text-[13px] text-wedly-red-ink">
                      {error}
                      <div className="mt-3 border-t border-wedly-bd-red/60 pt-3 text-wedly-t2">
                        <span className="font-medium">경정청구 기본 정보:</span> {company}
                      </div>
                    </div>
                  </div>
                )}
      </>
    );

    const centerContent = (
      <>
              <div className="flex-1 min-h-0 overflow-y-auto">
                {error && (
                  <div className="p-6">
                    <div className="rounded-xl border border-wedly-bd-red bg-wedly-bg-red px-4 py-3 text-[13px] text-wedly-red-ink">
                      {error}
                      <div className="mt-3 border-t border-wedly-bd-red/60 pt-3 text-wedly-t2">
                        <span className="font-medium">경정청구 기본 정보:</span> {company}
                      </div>
                    </div>
                  </div>
                )}
                {!error && !WideCenterPanel && activeTab !== "__basic__" && customIdSet.has(activeTab) && currentGroup && (
                  <div className="flex flex-col h-full">
                    <CustomDomainPanel
                      key={activeTab}
                      domainId={activeTab}
                      label={currentGroup.label}
                      row={row}
                      isAdmin={isAdmin}
                      onSaved={handleSaved}
                      saveOwnField={adapter.api.saveOwnField}
                      loadColumnConfig={adapter.api.loadColumnConfig}
                      saveColumnConfig={adapter.api.saveColumnConfig}
                      loadManagers={adapter.api.loadManagers}
                      adapter={adapter}
                    />
                  </div>
                )}
                {/* 가운데 고정 조각(업무 현황) — 분야 탭을 바꿔도 다시 그리지 않는다(2026-08-24 사장님 지시).
                    key 를 고정값으로 두고 분야 조건 밖에 두어, 탭 전환에 영향받지 않게. */}
                {!error && WideCenterPanel && (
                  <div className="flex flex-col h-full">
                    <WideCenterPanel
                      key="wide-center"
                      rows={detail && Array.isArray(detail.domainRows) ? detail.domainRows : []}
                      primaryRow={row as Record<string, unknown>}
                      isAdmin={isAdmin}
                      onSaved={handleSaved}
                      adapter={adapter}
                      initialTrackTab={initialTrackTab}
                    />
                  </div>
                )}
                {!error && !WideCenterPanel && activeTab !== "__basic__" && !customIdSet.has(activeTab) && (
                  <>
                    {loading && <Spinner />}
                    {!loading && currentGroup && (
                      <div className="flex flex-col h-full">
                        {(() => {
                          // 고정 조각이 없는 앱: 그룹별 머리 조각, 그것도 없으면 기존 전체 패널(폴백).
                          const HeaderOnly = infoOnRight
                            ? adapter.components.sectionPanelHeaders?.[currentGroup.key]
                            : undefined;
                          if (HeaderOnly) {
                            return (
                              <HeaderOnly
                                key={currentGroup.key}
                                rows={detail && Array.isArray(detail.domainRows) ? detail.domainRows : currentRows}
                                primaryRow={row as Record<string, unknown>}
                                isAdmin={isAdmin}
                                onSaved={handleSaved}
                                adapter={adapter}
                              />
                            );
                          }
                          return (
                            <GroupDomainPanel
                              group={currentGroup}
                              rows={currentRows}
                              allRows={detail && Array.isArray(detail.domainRows) ? detail.domainRows : []}
                              primaryRow={row}
                              subTab={subTab}
                              onSubTabChange={setSubTab}
                              onSaved={handleSaved}
                              isAdmin={isAdmin}
                              saveOwnField={adapter.api.saveOwnField}
                              ownDomain={adapter.ownDomain}
                              loadColumnConfig={adapter.api.loadColumnConfig}
                              saveColumnConfig={adapter.api.saveColumnConfig}
                              loadTabConfig={adapter.api.loadTabConfig}
                              saveTabConfig={adapter.api.saveTabConfig}
                              historyApi={historyApi}
                              ownTieredFieldsPath={adapter.ownTieredFieldsPath}
                              sectionSettlementBase={adapter.sectionSettlementBase}
                              adapter={adapter}
                              hiddenSubTabs={["history", "files", ...groupHidden]}
                            />
                          );
                        })()}
                      </div>
                    )}
                  </>
                )}
              </div>
      </>
    );

    const basicInfoPanel = (
      <BasicInfoPanel
        row={row}
        detail={detail}
        loading={loading}
        onOpenTab={openGroupTab}
        onSaved={handleSaved}
        isAdmin={isAdmin}
        orderedGroups={orderedGroups}
        saveOwnField={adapter.api.saveOwnField}
        ownDomain={adapter.ownDomain}
        loadColumnConfig={adapter.api.loadColumnConfig}
        saveColumnConfig={adapter.api.saveColumnConfig}
        loadManagers={adapter.api.loadManagers}
        adapter={adapter}
        hiddenColumnKeys={hiddenColumnKeys}
        stacked
        hideHeader={mergeBasic}
        toolsSlot={mergeBasic ? basicToolsSlot : undefined}
      />
    );

    const sideContent = (
      <>
              {/* 분야 탭 줄 — 3분할에서는 오른쪽 패널 맨 위로(원래 상세창 모습을 통째로 오른쪽에). */}
              {/* 2분할(mergeBasic)도 한 줄 고정 — 넘치면 가로 스크롤, 알약만 px-2(2026-09-02 사장님 「둘째 줄로 내려가면 안 된다」). 그 외 앱은 문자열 그대로. */}
              <div className={`flex items-center gap-1 bg-wedly-bg-gray border-b border-wedly-bd/60 flex-shrink-0 ${mergeBasic ? "px-4 h-12" : "px-3 sm:px-6 h-12"}`}>
                <TabRowScroller arrows={!topTabEditMode} className={`flex items-center ${mergeBasic ? "gap-0.5" : "gap-1"} flex-1 min-w-0 overflow-x-auto`}>
                  {mergeBasic && (
                    <>
                      <button
                        type="button"
                        // narrowPane 도 함께 맞춘다 — 넓은 화면에서 기본정보를 보다가 창을 좁히면 그 칸이 그대로 보이게(코덱스 지적).
                        onClick={() => { setActiveTab("__basic__"); setNarrowPane("basic"); }}
                        className={`${mergeBasic ? "px-2" : "px-3"} py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 flex-shrink-0 ${
                          activeTab === "__basic__" ? "bg-wedly-bg-blue text-wedly-accent-ink" : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
                        }`}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                          <rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 17c.6-1.6 1.8-2.4 3-2.4s2.4.8 3 2.4M14 10h4M14 14h4" />
                        </svg>
                        기본정보
                      </button>
                      {unifiedTabButtons}
                      {extraTopTabButtons}
                      {/* 기본정보와 분야 탭이 다른 묶음임을 보이는 구분 표식 */}
                      <GroupDividerMark />
                    </>
                  )}
                  {/* 합친 탭이 켜지면 줄 맨 앞(분야 알약 앞)에 히스토리·파일, 이어서 추가 탭, 구분 표식. 꺼져 있으면 지금처럼 추가 탭만. */}
                  {!mergeBasic && unifiedTabButtons}
                  {!mergeBasic && extraTopTabButtons}
                  {!mergeBasic && unifiedOn && <GroupDividerMark />}
                  {strayTopTabButtons}
                  {shownDomainGroups.flatMap((group, gi) => {
                    const rows = rowsOfGroup(detail, group);
                    const dot = firstNonEmpty(rows, dotStatusOf); // 점 색 — 차수 값 없는 분야는 회색
                    const status = firstNonEmpty(rows, (r) => r.status ?? null); // 마우스 올림 글자는 진행상태
                    const hasData = rows.length > 0;
                    const active = activeTab === group.key;
                    if (isAdmin && topTabEditMode) {
                      const hidden = topHidden.includes(group.key);
                      return [
                        <div key={group.key} className={`flex items-center gap-0.5 bg-white border rounded-full pl-1 pr-1.5 py-0.5 flex-shrink-0 ${hidden ? "border-wedly-bd/40 opacity-50" : "border-wedly-bd"}`}>
                          <button type="button" onClick={() => moveTopTab(gi, -1)} disabled={gi === 0} title="왼쪽으로" className="px-1 text-[12px] text-wedly-muted disabled:opacity-30 hover:text-wedly-accent">◀</button>
                          <input
                            value={topLabels[group.key] ?? group.label}
                            onChange={(e) => setTopLabels((prev) => ({ ...prev, [group.key]: e.target.value }))}
                            onBlur={(e) => {
                              const v = e.target.value.trim();
                              setTopLabels((prev) => { const nx = { ...prev }; if (v) nx[group.key] = v; else delete nx[group.key]; return nx; });
                              saveTopTabConfig({ op: "label", which: "top", id: group.key, label: v });
                            }}
                            title="이름 변경"
                            className="w-[72px] text-[13px] font-semibold text-wedly-t1 bg-transparent outline-none text-center"
                          />
                          <button type="button" onClick={() => moveTopTab(gi, 1)} disabled={gi === orderedGroups.length - 1} title="오른쪽으로" className="px-1 text-[12px] text-wedly-muted disabled:opacity-30 hover:text-wedly-accent">▶</button>
                          <button type="button" onClick={() => toggleHideTopTab(group.key)} title={hidden ? "다시 보이기" : "이 탭 숨기기"} className="ml-0.5 pl-1 text-[11px] text-wedly-muted hover:text-wedly-accent border-l border-wedly-bd/60 whitespace-nowrap">{hidden ? "보임" : "숨김"}</button>
                          {customIdSet.has(group.key) && (
                            <button type="button" onClick={() => removeCustomDomain(group.key)} title="이 분야 삭제" className="ml-0.5 pl-1 text-[11px] text-wedly-red hover:text-wedly-red/80 border-l border-wedly-bd/60 whitespace-nowrap">삭제</button>
                          )}
                        </div>,
                        ...besideDomainTopTabButtons(group.key),
                      ];
                    }
                    return [
                      <button
                        key={group.key}
                        onClick={() => setActiveTab(group.key)}
                        className={`${mergeBasic ? "px-2" : "px-3"} py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 flex-shrink-0 ${
                          active
                            ? "bg-wedly-bg-blue text-wedly-accent-ink"
                            : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
                        }`}
                      >
                        <StatusDot status={hasData ? dot : undefined} title={hasData ? status : undefined} />
                        {group.label}
                      </button>,
                      ...besideDomainTopTabButtons(group.key),
                    ];
                  })}
                  {afterDomainTopTabButtons}
                  {isAdmin && topTabEditMode && (
                    <button
                      type="button"
                      onClick={addCustomDomain}
                      title="새 분야 탭 추가"
                      className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap border border-dashed border-wedly-accent/50 text-wedly-accent-ink hover:bg-wedly-bg-blue/40 transition-colors flex-shrink-0"
                    >
                      ＋ 새 분야
                    </button>
                  )}
                </TabRowScroller>
                {(mergeBasic || isAdmin) && (
                <div className="flex-shrink-0 flex items-center gap-1.5 ml-2">
                  {mergeBasic && <div ref={setBasicToolsSlot} className={activeTab === "__basic__" ? "flex items-center gap-1.5" : "hidden"} />}
                  {isAdmin && (!mergeBasic || activeTab !== "__basic__" || visibleGroups.length === 0) && (<>
                    {topTabEditMode && (
                      <button type="button" onClick={resetTopTabs} className="px-2 py-1 text-[11px] rounded-md border border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1 transition-colors whitespace-nowrap">초기화</button>
                    )}
                    <button
                      type="button"
                      onClick={() => setTopTabEditMode((v) => !v)}
                      title="탭 편집 — 분야 탭 순서·이름 변경"
                      className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                        topTabEditMode
                          ? "border-wedly-accent text-wedly-accent-ink bg-wedly-bg-blue/40"
                          : "border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1"
                      }`}
                    >
                      <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                        <path d="M11.5 2L14 4.5L5.5 13L2 14L3 10.5L11.5 2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                      </svg>
                      {topTabEditMode ? "완료" : mergeBasic ? null : "탭 편집"}
                    </button>
                  </>)}
                </div>
                )}
              </div>
              {mergeBasic && activeTab === "__basic__" ? (
                <div className="flex-1 min-h-0 overflow-y-auto">
                  {basicInfoPanel}
                </div>
              ) : unifiedOn && activeTab === UNIFIED_HISTORY_TAB ? (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  {unifiedHistoryBody}
                </div>
              ) : unifiedOn && activeTab === UNIFIED_FILES_TAB ? (
                <WideFilesPane row={row} detail={detail} entryId={entryId} adapter={adapter} onSaved={handleSaved} />
              ) : activeExtraTab ? (
                <div className="flex-1 min-h-0 overflow-y-auto">
                  {/* key 에 업체(entryId)를 함께 — 다른 업체로 바뀌면 새로 그려 옛 업체 자료가 남지 않게. */}
                  <activeExtraTab.Component
                    key={`${activeExtraTab.key}:${entryId}`}
                    primaryRow={row as Record<string, unknown>}
                    entryId={entryId}
                    isAdmin={isAdmin}
                  />
                </div>
              ) : (
                <>
              {/* 오른쪽 한 줄 — 히스토리 · 그 분야 세부 탭들 · 파일(원래 상세창 순서 그대로). */}
              <div className="p-2 border-b border-wedly-bd/60 flex-shrink-0 flex items-center gap-1 overflow-x-auto">
                {!unifiedOn && sideBtn("history", "히스토리")}
                {customOnRight && currentGroup && sideBtn("info", currentGroup.label)}
                {infoOnRight &&
                  rightSubTabs.map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => {
                        setWideSide("info");
                        setSubTab(key as SubTab);
                      }}
                      className={
                        sideView === "info" && subTab === key
                          ? "bg-wedly-bg-blue text-wedly-accent-ink font-semibold rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"
                          : "text-wedly-t2 hover:bg-wedly-bg-gray rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"
                      }
                    >
                      {label}
                    </button>
                  ))}
                {!unifiedOn && sideBtn("files", "파일")}
              </div>
              {customOnRight && currentGroup && (
                <div className={sideView === "info" ? "flex-1 min-h-0 overflow-y-auto" : "hidden"}>
                  <CustomDomainPanel
                    key={currentGroup.key}
                    domainId={currentGroup.key}
                    label={currentGroup.label}
                    row={row}
                    isAdmin={isAdmin}
                    onSaved={handleSaved}
                    saveOwnField={adapter.api.saveOwnField}
                    loadColumnConfig={adapter.api.loadColumnConfig}
                    saveColumnConfig={adapter.api.saveColumnConfig}
                    loadManagers={adapter.api.loadManagers}
                    adapter={adapter}
                  />
                </div>
              )}
              {infoOnRight && currentGroup && (
                <div className={sideView === "info" ? "flex-1 min-h-0 overflow-y-auto" : "hidden"}>
                  {loading ? (
                    <Spinner />
                  ) : (
                    <GroupDomainPanel
                      key={currentGroup.key}
                      group={currentGroup}
                      rows={currentRows}
                      allRows={detail && Array.isArray(detail.domainRows) ? detail.domainRows : []}
                      primaryRow={row}
                      subTab={subTab}
                      onSubTabChange={setSubTab}
                      onSaved={handleSaved}
                      isAdmin={isAdmin}
                      saveOwnField={adapter.api.saveOwnField}
                      ownDomain={adapter.ownDomain}
                      loadColumnConfig={adapter.api.loadColumnConfig}
                      saveColumnConfig={adapter.api.saveColumnConfig}
                      loadTabConfig={adapter.api.loadTabConfig}
                      saveTabConfig={adapter.api.saveTabConfig}
                      historyApi={historyApi}
                      ownTieredFieldsPath={adapter.ownTieredFieldsPath}
                      sectionSettlementBase={adapter.sectionSettlementBase}
                      adapter={adapter}
                      hiddenSubTabs={["history", "files", ...groupHidden]}
                      hideSubTabBar
                      omitHeader
                    />
                  )}
                </div>
              )}
              {sideView === "info" && (infoOnRight || customOnRight) ? null : sideView === "history" || sideView === "info" ? (
                (() => {
                  // 커스텀 패널 그룹은 앱이 준 오른쪽 히스토리 조각이 있으면 그것을 그린다
                  // (같은 저장소의 기록이 오른쪽으로 이사 — 2026-08-23 사장님 지시). 없으면 기존 안내문.
                  const SideHistory =
                    currentGroup && !customIdSet.has(currentGroup.key)
                      ? adapter.components.sectionHistoryPanels?.[currentGroup.key]
                      : undefined;
                  if (SideHistory && currentGroup) {
                    return (
                      <div className="flex-1 min-h-0 overflow-y-auto">
                        <SideHistory
                          key={currentGroup.key}
                          rows={detail && Array.isArray(detail.domainRows) ? detail.domainRows : currentRows}
                          primaryRow={row as Record<string, unknown>}
                          isAdmin={isAdmin}
                          onSaved={handleSaved}
                          adapter={adapter}
                        />
                      </div>
                    );
                  }
                  return (
                    <WideGroupHistory
                      group={currentGroup && !customIdSet.has(currentGroup.key) ? currentGroup : null}
                      rows={currentRows}
                      primaryRow={row}
                      historyApi={historyApi}
                      ownDomain={adapter.ownDomain}
                      saveOwnField={adapter.api.saveOwnField}
                      onSaved={handleSaved}
                      hasCustomPanel={Boolean(currentGroup && adapter.components.sectionPanels?.[currentGroup.key])}
                    />
                  );
                })()
              ) : (
                <WideFilesPane row={row} detail={detail} entryId={entryId} adapter={adapter} onSaved={handleSaved} />
              )}
                </>
              )}
      </>
    );

    return (
      <DetailLoadStateProvider rowsLoadFailed={rowsLoadFailed}>
      <FieldOptionsProvider value={adapter.fieldOptions}>
      <div
        className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center"
        onClick={handleClose}
      >
        <div className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />
        <div
          className={`relative bg-white shadow-2xl w-full h-full flex flex-col rounded-none overflow-hidden animate-modal-in ${modalBoxClass(narrowSwitch, mergeBasic, trackRailOpen)}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="border-b border-wedly-bd/60 px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between flex-shrink-0 gap-2">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-wedly-navy flex items-center justify-center text-white text-sm font-bold flex-shrink-0">
                {company.charAt(0) || "G"}
              </div>
              <EditableTitle
                value={nameValue}
                placeholder="통합 보기"
                onSave={(v) => saveName(v)}
              />
              {headerChips.length > 0 && (
                <div className="flex items-center gap-1 overflow-x-auto min-w-0">
                  {headerChips.map((chip) => (
                    <span
                      key={chip.key}
                      className="rounded-full bg-wedly-bg-gray border border-wedly-bd px-2.5 py-0.5 text-[11px] text-wedly-t2 whitespace-nowrap"
                    >
                      {chip.text}
                    </span>
                  ))}
                </div>
              )}
              {loading && (
                <span className="text-[11px] text-wedly-accent animate-pulse flex-shrink-0">불러오는 중...</span>
              )}
            </div>
            <button
              onClick={handleClose}
              className="flex items-center justify-center w-9 h-9 sm:w-8 sm:h-8 rounded-lg hover:bg-wedly-bg-gray text-wedly-t2 hover:text-wedly-t2 transition-colors flex-shrink-0"
              aria-label="닫기"
            >
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
                <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
            </button>
          </div>

          {/* 좁은 화면(휴대폰) — 위쪽 단추로 세 칸 전환(PC 와 같은 짜임: 위=고르기, 아래=내용). */}
          {narrowSwitch && (
            <div className="flex items-stretch gap-1 border-b border-wedly-bd/60 bg-white px-2 py-2 flex-shrink-0">
              {narrowPaneTabs(hasTrackRail).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setNarrowPane(key)}
                  className={`flex-1 rounded-xl px-2 py-2 text-[13px] font-semibold break-keep ${
                    narrowPane === key
                      ? "bg-wedly-bg-blue text-wedly-accent-ink"
                      : "text-wedly-t2 hover:bg-wedly-bg-gray"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <ThreePaneShell
            narrowSwitch={narrowSwitch}
            narrowPane={narrowPane}
            hasTrackRail={hasTrackRail}
            railOpen={trackRailOpen}
            mergeBasic={mergeBasic}
            basicPane={basicInfoPanel}
            detailPane={hasTrackRail ? <>{errorBlock}{sideContent}</> : sideContent}
            plainCenterPane={centerContent}
            // 첫 펼침 때 붙이고, 그 뒤엔 hidden 으로만 감춘다 — 접힌 채로 미리 마운트하면 헛통신·폭 0 측정이 난다.
            // (JSX 속성 자리에 {/* */} 주석을 두면 펼침 연산자로 해석돼 문법 오류가 난다 — 2026-08-27 ERP 빌드가 잡음)
            trackPane={
              !error && WideCenterPanel && trackEverShown && (
                <div className={trackVisible ? (mergeBasic ? "flex-1 min-w-0 min-h-0 overflow-y-auto" : "flex-1 min-h-0 overflow-y-auto") : "hidden"}>
                  <div className="flex flex-col h-full">
                    <WideCenterPanel
                      key="wide-center"
                      rows={detail && Array.isArray(detail.domainRows) ? detail.domainRows : []}
                      primaryRow={row as Record<string, unknown>}
                      isAdmin={isAdmin}
                      onSaved={handleSaved}
                      adapter={adapter}
                      initialTrackTab={initialTrackTab}
                    />
                  </div>
                </div>
              )
            }
            railHandle={
              // 좁은 화면은 위 3버튼이 이미 전환이라 손잡이를 그리지 않는다.
              // 접힘/펼침을 같은 <button> 루트로 그린다 — 루트가 바뀌면 전환 때 포커스가 사라진다(코덱스 2026-09-02).
              hasTrackRail && !narrowSwitch ? (
                    // 같은 렌더에서 붙여야 넓어진 빈 칸이 한 프레임 안 보인다
                    <button
                      type="button"
                      onClick={() => { setTrackRailOpen((v) => !v); setTrackEverShown(true); }}
                      aria-expanded={trackRailOpen}
                      aria-label={trackRailOpen ? "컨설팅 업무 현황 접기" : undefined}
                      title={trackRailOpen ? "컨설팅 업무 현황 접기" : "컨설팅 업무 현황 펼치기"}
                      className={trackRailOpen
                        ? "order-last w-11 flex-shrink-0 flex flex-col items-center bg-white border-l border-wedly-bd/60 pt-3 focus:outline-none group"
                        : "flex-1 w-full flex flex-col items-center bg-white pt-3 focus:outline-none group"}
                    >
                      {trackRailOpen ? (
                      <div className="flex w-9 flex-col items-center gap-2 rounded-l-xl rounded-r-md bg-wedly-accent px-2 py-3 text-white shadow-[0_2px_8px_rgba(0,106,255,0.35)] transition-all duration-150 ease-out group-hover:bg-wedly-accent-ink group-hover:translate-x-[3px] group-focus-visible:ring-[3px] group-focus-visible:ring-wedly-accent/40">
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                          <path d="M10 4l-4 4 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                        <span className="text-[12px] font-bold tracking-wide" style={{ writingMode: "vertical-rl" }}>접기</span>
                      </div>
                      ) : (
                      <>
                        <span className="sr-only">펼치기</span>
                        {/* A안(2026-09-02 사장님 승인): 흰 띠 + 진한 파랑 세로 탭 — 검수자 지적 「접힘 표시가 눈에 안 띔」. */}
                        <div className="motion-safe:animate-[wedly-nudge_1.2s_ease-in-out_3] flex w-9 flex-col items-center gap-2 rounded-l-xl rounded-r-md bg-wedly-accent px-2 py-3 text-white shadow-[0_2px_8px_rgba(0,106,255,0.35)] transition-all duration-150 ease-out group-hover:bg-wedly-accent-ink group-hover:-translate-x-[3px] group-focus-visible:ring-[3px] group-focus-visible:ring-wedly-accent/40">
                          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                            <path d="M6 4l4 4-4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          <span className="text-[12px] font-bold tracking-wide" style={{ writingMode: "vertical-rl" }}>컨설팅 업무 현황</span>
                          {TrackRailBadge && <TrackRailBadge primaryRow={row as Record<string, unknown>} />}
                        </div>
                      </>
                      )}
                    </button>
              ) : null
            }
          />
        </div>
      </div>
      </FieldOptionsProvider>
      </DetailLoadStateProvider>
    );
  }

  // ── 렌더 ──
  // 통합 「히스토리」 탭은 바깥 본문이 아니라 목록 안쪽만 스크롤되게 높이를 고정한다 —
  // 안 그러면 자동 맨 아래 스크롤이 위쪽 분야 단추 줄을 헤더 뒤로 밀어 올린다.
  const compactHistoryFixed = !error && unifiedOn && activeTab === UNIFIED_HISTORY_TAB;
  return (
    <DetailLoadStateProvider rowsLoadFailed={rowsLoadFailed}>
    <FieldOptionsProvider value={adapter.fieldOptions}>
    <div
      className="fixed inset-0 z-50 flex items-stretch sm:items-center justify-center"
      onClick={handleClose}
    >
      {/* 배경 */}
      <div className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" />

      <div
        className={`relative bg-white shadow-2xl w-full h-full sm:w-[90vw] ${compactHistoryFixed ? "sm:h-[92vh]" : "sm:h-auto"} sm:max-w-[800px] sm:max-h-[92vh] flex flex-col rounded-none sm:rounded-2xl overflow-hidden animate-modal-in`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* ── 헤더 ── */}
        <div className="border-b border-wedly-bd/60 px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between flex-shrink-0 gap-2">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-wedly-navy flex items-center justify-center text-white text-sm font-bold flex-shrink-0">
              {company.charAt(0) || "G"}
            </div>
            <EditableTitle
              value={nameValue}
              placeholder="통합 보기"
              onSave={(v) => saveName(v)}
            />
            {loading && (
              <span className="text-[11px] text-wedly-accent animate-pulse flex-shrink-0">불러오는 중...</span>
            )}
          </div>
          <button
            onClick={handleClose}
            className="flex items-center justify-center w-9 h-9 sm:w-8 sm:h-8 rounded-lg hover:bg-wedly-bg-gray text-wedly-t2 hover:text-wedly-t2 transition-colors flex-shrink-0"
            aria-label="닫기"
          >
            <svg width="18" height="18" viewBox="0 0 16 16" fill="none">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {/* ── 윗줄 탭 바 (기본정보 고정 + 분야 그룹) + 관리자 '탭 편집'(사용자 요청대로 이 줄에 위치) ── */}
        <div className="flex items-center gap-1 bg-wedly-bg-gray/50 border-b border-wedly-bd/60 flex-shrink-0 px-3 sm:px-6 py-2">
          <div className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0">
            {/* 기본정보 탭 — 맨 앞 고정(편집 대상 아님) */}
            <button
              onClick={() => setActiveTab("__basic__")}
              className={`px-3 py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors flex-shrink-0 ${
                activeTab === "__basic__"
                  ? "bg-wedly-bg-blue text-wedly-accent-ink"
                  : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
              }`}
            >
              기본정보
            </button>

            {/* 합친 「히스토리」·「파일」 탭 — 앱이 unifiedHistory 를 줬을 때만. 기본정보처럼 편집 대상이 아니다. */}
            {unifiedOn && (
              <>
                {([["history", "히스토리", UNIFIED_HISTORY_TAB], ["files", "파일", UNIFIED_FILES_TAB]] as const).map(([id, label, tab]) => (
                  <button
                    key={`unified-${id}`}
                    type="button"
                    data-unified-tab={id}
                    onClick={() => { setActiveTab(tab); setNarrowPane(threePane && adapter.components.wideCenterPanel ? "center" : "side"); }}
                    className={`px-3 py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors flex-shrink-0 ${
                      activeTab === tab
                        ? "bg-wedly-bg-blue text-wedly-accent-ink"
                        : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
                    }`}
                  >
                    {label}
                  </button>
                ))}
                <GroupDividerMark />
              </>
            )}

            {/* 분야 그룹 탭 — 저장된 순서·이름 반영. 관리자 편집 모드면 순서(◀▶)·이름 변경. */}
            {(isAdmin && topTabEditMode ? orderedGroups : visibleGroups).map((group, gi) => {
              const rows = rowsOfGroup(detail, group);
              const dot = firstNonEmpty(rows, dotStatusOf); // 점 색 — 차수 값 없는 분야는 회색
              const status = firstNonEmpty(rows, (r) => r.status ?? null); // 마우스 올림 글자는 진행상태
              const hasData = rows.length > 0;
              const active = activeTab === group.key;
              if (isAdmin && topTabEditMode) {
                const hidden = topHidden.includes(group.key);
                return (
                  <div key={group.key} className={`flex items-center gap-0.5 bg-white border rounded-full pl-1 pr-1.5 py-0.5 flex-shrink-0 ${hidden ? "border-wedly-bd/40 opacity-50" : "border-wedly-bd"}`}>
                    <button type="button" onClick={() => moveTopTab(gi, -1)} disabled={gi === 0} title="왼쪽으로" className="px-1 text-[12px] text-wedly-muted disabled:opacity-30 hover:text-wedly-accent">◀</button>
                    <input
                      value={topLabels[group.key] ?? group.label}
                      onChange={(e) => setTopLabels((prev) => ({ ...prev, [group.key]: e.target.value }))}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        setTopLabels((prev) => { const nx = { ...prev }; if (v) nx[group.key] = v; else delete nx[group.key]; return nx; });
                        saveTopTabConfig({ op: "label", which: "top", id: group.key, label: v });
                      }}
                      title="이름 변경"
                      className="w-[72px] text-[13px] font-semibold text-wedly-t1 bg-transparent outline-none text-center"
                    />
                    <button type="button" onClick={() => moveTopTab(gi, 1)} disabled={gi === orderedGroups.length - 1} title="오른쪽으로" className="px-1 text-[12px] text-wedly-muted disabled:opacity-30 hover:text-wedly-accent">▶</button>
                    <button type="button" onClick={() => toggleHideTopTab(group.key)} title={hidden ? "다시 보이기" : "이 탭 숨기기"} className="ml-0.5 pl-1 text-[11px] text-wedly-muted hover:text-wedly-accent border-l border-wedly-bd/60 whitespace-nowrap">{hidden ? "보임" : "숨김"}</button>
                    {customIdSet.has(group.key) && (
                      <button type="button" onClick={() => removeCustomDomain(group.key)} title="이 분야 삭제" className="ml-0.5 pl-1 text-[11px] text-wedly-red hover:text-wedly-red/80 border-l border-wedly-bd/60 whitespace-nowrap">삭제</button>
                    )}
                  </div>
                );
              }
              return (
                <button
                  key={group.key}
                  onClick={() => setActiveTab(group.key)}
                  className={`px-3 py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 flex-shrink-0 ${
                    active
                      ? "bg-wedly-bg-blue text-wedly-accent-ink"
                      : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
                  }`}
                >
                  <StatusDot status={hasData ? dot : undefined} title={hasData ? status : undefined} />
                  {group.label}
                </button>
              );
            })}

            {/* 새 분야 추가 — 편집 모드에서만. 누르면 빈 분야가 생기고, 이름은 바로 옆 입력칸에서 바꾼다. */}
            {isAdmin && topTabEditMode && (
              <button
                type="button"
                onClick={addCustomDomain}
                title="새 분야 탭 추가"
                className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[12px] font-semibold whitespace-nowrap border border-dashed border-wedly-accent/50 text-wedly-accent-ink hover:bg-wedly-bg-blue/40 transition-colors flex-shrink-0"
              >
                ＋ 새 분야
              </button>
            )}
          </div>

          {/* 관리자 — '탭 편집'(분야 탭 순서·이름). 탭 줄 오른쪽에 위치. */}
          {isAdmin && (
            <div className="flex-shrink-0 flex items-center gap-1 ml-2">
              {topTabEditMode && (
                <button type="button" onClick={resetTopTabs} className="px-2 py-1 text-[11px] rounded-md border border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1 transition-colors whitespace-nowrap">초기화</button>
              )}
              <button
                type="button"
                onClick={() => setTopTabEditMode((v) => !v)}
                title="탭 편집 — 분야 탭 순서·이름 변경"
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap ${
                  topTabEditMode
                    ? "border-wedly-accent text-wedly-accent-ink bg-wedly-bg-blue/40"
                    : "border-wedly-bd text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t1"
                }`}
              >
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                  <path d="M11.5 2L14 4.5L5.5 13L2 14L3 10.5L11.5 2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
                </svg>
                {topTabEditMode ? "완료" : "탭 편집"}
              </button>
            </div>
          )}
        </div>

        {/* ── 본문 ── */}
        <div className={compactHistoryFixed ? "flex-1 min-h-0 flex flex-col overflow-hidden" : "flex-1 min-h-0 overflow-y-auto"}>
          {/* 오류 */}
          {error && (
            <div className="p-6">
              <div className="rounded-xl border border-wedly-bd-red bg-wedly-bg-red px-4 py-3 text-[13px] text-wedly-red-ink">
                {error}
                <div className="mt-3 border-t border-wedly-bd-red/60 pt-3 text-wedly-t2">
                  <span className="font-medium">경정청구 기본 정보:</span> {company}
                </div>
              </div>
            </div>
          )}

          {/* 기본정보 탭 */}
          {!error && activeTab === "__basic__" && (
            <BasicInfoPanel
              row={row}
              detail={detail}
              loading={loading}
              onOpenTab={openGroupTab}
              onSaved={handleSaved}
              isAdmin={isAdmin}
              orderedGroups={orderedGroups}
              saveOwnField={adapter.api.saveOwnField}
              ownDomain={adapter.ownDomain}
              loadColumnConfig={adapter.api.loadColumnConfig}
              saveColumnConfig={adapter.api.saveColumnConfig}
              loadManagers={adapter.api.loadManagers}
              adapter={adapter}
              hiddenColumnKeys={hiddenColumnKeys}
            />
          )}

          {/* 합친 「히스토리」·「파일」 탭 — 오류가 있으면 위의 오류 안내만 보인다(기본정보 탭과 같은 규칙). */}
          {!error && unifiedOn && activeTab === UNIFIED_HISTORY_TAB && (
            <div className="flex flex-col flex-1 min-h-0">{unifiedHistoryBody}</div>
          )}
          {!error && unifiedOn && activeTab === UNIFIED_FILES_TAB && (
            <div className="flex flex-col h-full">
              <WideFilesPane row={row} detail={detail} entryId={entryId} adapter={adapter} onSaved={handleSaved} />
            </div>
          )}

          {/* 새 분야 탭(관리자가 만든 분야) — 칸 추가·값 입력 패널. 분야 데이터 로딩과 무관하게 바로 표시. */}
          {!error && activeTab !== "__basic__" && customIdSet.has(activeTab) && currentGroup && (
            <div className="flex flex-col h-full">
              <CustomDomainPanel
                key={activeTab}
                domainId={activeTab}
                label={currentGroup.label}
                row={row}
                isAdmin={isAdmin}
                onSaved={handleSaved}
                saveOwnField={adapter.api.saveOwnField}
                loadColumnConfig={adapter.api.loadColumnConfig}
                saveColumnConfig={adapter.api.saveColumnConfig}
                loadManagers={adapter.api.loadManagers}
                adapter={adapter}
              />
            </div>
          )}

          {/* 기존 분야 그룹 탭 — 합친 탭(__unified__:)을 볼 때는 그리지 않는다(Spinner 가 겹쳐 뜨지 않게). */}
          {!error && activeTab !== "__basic__" && !customIdSet.has(activeTab) && !activeTab.startsWith(UNIFIED_TAB_PREFIX) && (
            <>
              {loading && <Spinner />}
              {!loading && currentGroup && (
                <div className="flex flex-col h-full">
                  <GroupDomainPanel
                    group={currentGroup}
                    rows={currentRows}
                    allRows={detail && Array.isArray(detail.domainRows) ? detail.domainRows : []}
                    primaryRow={row}
                    subTab={subTab}
                    onSubTabChange={setSubTab}
                    onSaved={handleSaved}
                    isAdmin={isAdmin}
                    saveOwnField={adapter.api.saveOwnField}
                    ownDomain={adapter.ownDomain}
                    loadColumnConfig={adapter.api.loadColumnConfig}
                    saveColumnConfig={adapter.api.saveColumnConfig}
                    loadTabConfig={adapter.api.loadTabConfig}
                    saveTabConfig={adapter.api.saveTabConfig}
                    historyApi={historyApi}
                    ownTieredFieldsPath={adapter.ownTieredFieldsPath}
                    sectionSettlementBase={adapter.sectionSettlementBase}
                    adapter={adapter}
                    // 합친 탭이 켜지면 분야 안의 히스토리·파일 하위 탭은 숨기고, 어댑터가 이 분야에서 숨기라고 한 하위 탭(hiddenSubTabsByGroup)도 함께 숨긴다.
                    // 둘 다 없으면 지금처럼 속성을 넘기지 않는다(hiddenSubTabs 미전달이면 하위 패널이 폴백을 안 거는 설계).
                    {...(unifiedOn || groupHidden.length > 0
                      ? { hiddenSubTabs: [...(unifiedOn ? UNIFIED_HIDDEN_SUB_TABS : []), ...groupHidden] }
                      : {})}
                  />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
    </FieldOptionsProvider>
    </DetailLoadStateProvider>
  );
}
