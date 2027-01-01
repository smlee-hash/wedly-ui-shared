"use client";

import { useEffect, useState, useCallback, useRef, useMemo, type DragEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { type RowData, type UnifiedComment, SectionAdminMenu, DEFAULT_COLUMN_TYPE_OPTIONS, EditableTitle, DraggableFieldsSection, fetchCommonFieldsOverride, refreshCommonFieldsOverride, getCachedCommonOverride, resolveCommonFieldId, type CommonFieldOverride, fetchHiddenBasicColumns, isBasicColumnHidden, subscribeHiddenBasicColumns } from "../index";
import { type ColumnDef } from "../types/columns";
import {
  customerKeyFromTaxRow,
  resolveBasicFieldValue,
  type CustomerDetailLite,
  type DomainRowLite,
} from "./lib/customer-detail";
import { checkApiResult, makePersistError, failureReason, saveFailureMessage } from "../lib/persist-failure";
import { DetailLoadStateProvider } from "./detail-load-state";
import { DOMAIN_GROUPS, type DomainGroup } from "./lib/domain-config";
import { dotStatusOf, getStatusDotClass } from "./lib/status-dot";
import { formatBasicLogValue } from "./lib/basic-log-value";
import { normalizeBizno } from "./lib/secstore";
import { pickHistoryTargetGroup } from "./lib/history-target";
import HistoryPanel, { type HistoryPanelApi } from "./HistoryPanel";
import { FieldOptionsProvider } from "./field-options-context";
import SectionHistoryPanel from "./SectionHistoryPanel";
import { EditableFieldRow, BasicScopeBadge } from "./editors";
import BasicFilesField from "./BasicFilesField";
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
import { isCommonBasicLabel } from "../unified/sections";
import { applyTabConfig } from "./lib/unified-tab-config";
import type { BasicRecord } from "./adapter-types";
import { saveFailureKindOf } from "./adapter-types";
import type { UnifiedDetailAdapter } from "./adapter-types";
import { modalBoxClass, narrowPaneTabs } from "./three-pane-layout";
import {
  OWN_DOMAIN_SUB_TABS,
  SECTION_SUB_TABS,
  rightRailSubTabs,
  subTabsOfGroup,
} from "./section-sub-tabs";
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
type SaveOwnFieldFn = (entryId: string, key: string, value: string | number | boolean | null) => Promise<void>;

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

// ─────────────────────────────────────────────────────────────────────────────
// StatusDot — 상태별 색점 (하이브 UnifiedView.tsx StatusDot 과 동일)
// ─────────────────────────────────────────────────────────────────────────────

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

// title 을 주면 마우스를 올렸을 때 그 글자(진행상태)를 보여 준다 — 점 색 글자(dotStatus)와 따로(42c7 12/15).
function StatusDot({ status, title }: { status: string | null | undefined; title?: string | null }) {
  const cls = getStatusDotClass(status ?? null);
  return <span className={`w-2 h-2 rounded-full inline-block flex-shrink-0 ${cls}`} title={(title === undefined ? status : title) ?? undefined} />;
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

  // 하이브 순서와 동일: 히스토리·계약정보·정산정보·환불정보·미팅정보·파일
  // ★ 배열 정본은 section-sub-tabs.ts — wide 오른쪽 줄이 같은 목록을 봐야 탭이 사라지지 않는다.
  const SUB_TABS: { key: SubTab; label: string }[] = OWN_DOMAIN_SUB_TABS;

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
  // ★ 폴백은 hiddenSubTabs 를 넘긴 쪽(wide)에서만 — 미전달(compact)이면 subTab 그대로다.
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
        {/* 히스토리 — 항목이 아직 없으면(빈 자기분야 첫 입력 전) 저장 대상이 없어 안내만. 입력해 항목이 생기면 정상 동작. */}
        {shownSubTab === "history" && (
          entryId ? (
            <HistoryPanel pageId={entryId} rowData={localRow} api={historyApi} />
          ) : (
            <div className="py-12 text-center text-[13px] text-wedly-muted">
              계약 정보를 입력하면 히스토리를 남길 수 있습니다.
            </div>
          )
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
              fieldsApiPath={ownTieredFieldsPath("contract")}
              sectionTitle="계약정보"
              subSections={subSections.contract}
              onUpdateSubSections={isAdmin ? (list: Array<{ id: string; label: string }>) => handleUpdateSubSections("contract", list) : undefined}
            />
          </div>
        )}

        {/* 정산정보 차수 */}
        {shownSubTab === "settlement" && (
          <div className="p-4">
            <SettlementInfoTab
              rawValue={localRow["정산정보"] ?? null}
              row={localRow as Record<string, string | number | boolean | null>}
              onSave={(json: string) => handleUpdate("정산정보", json)}
              isAdmin={isAdmin}
              subSections={subSections.settlement}
              onUpdateSubSections={isAdmin ? (list: Array<{ id: string; label: string }>) => handleUpdateSubSections("settlement", list) : undefined}
            />
          </div>
        )}

        {/* 환불정보 차수 */}
        {shownSubTab === "refund" && (
          <div className="p-4">
            <SettlementInfoTab
              rawValue={localRow["환불정보_차수"] ?? null}
              row={localRow as Record<string, string | number | boolean | null>}
              onSave={(json: string) => handleUpdate("환불정보_차수", json)}
              isAdmin={isAdmin}
              storagePrefix="refund"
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

const SEC_TIER_KINDS = ["settlement", "contract", "refund"] as const;
type SecTierKind = (typeof SEC_TIER_KINDS)[number];
type SecTierLoad = Partial<Record<SecTierKind, { error?: string; denied?: boolean }>>;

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
  // 차수 종류별 불러오기 결과 — error 가 있으면 편집 화면을 열지 않고, denied(403)면 보기만 하고 저장을 보내지 않는다.
  const [secTierLoad, setSecTierLoad] = useState<SecTierLoad>({});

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

  // 차수 한 종류를 공용 보관함에서 불러온다.
  // ★못 불러온 것을 "값이 없음"으로 바꾸지 않는다 — 빈 화면에서 저장한 한 줄이 기존 차수를 모두 덮는다.
  const loadTier = useCallback(
    async (kind: SecTierKind, isAlive: () => boolean) => {
      const { rowKey, set } = {
        settlement: { rowKey: "정산정보", set: setSecSettlement },
        contract: { rowKey: "계약정보_차수", set: setSecContract },
        refund: { rowKey: "환불정보_차수", set: setSecRefund },
      }[kind];
      const done = (value: unknown, load?: SecTierLoad[SecTierKind]) => {
        if (!isAlive()) return;
        set(value);
        setSecTierLoad((s) => ({ ...s, [kind]: load }));
      };
      done(undefined);
      try {
        const res = await fetch(
          `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}?kind=${kind}`,
          { cache: "no-store" },
        );
        const j = await res.json().catch(() => null);
        const rowValue = localRowRef.current[nk(rowKey)] ?? null;
        // 403 은 로그인 만료가 아니라 "이 회사 차수를 볼 권한이 없음"이다 — 행에 온 값은 그대로 보여 준다.
        if (res.status === 403) return done(rowValue, { denied: true });
        const bad = checkApiResult(res, j);
        if (bad !== "none") return done(undefined, { error: failureReason(bad) });
        done(j?.data ?? rowValue);
      } catch {
        done(undefined, { error: failureReason("network") });
      }
    },
    [bizno, sectionKey, nk],
  );

  // 다시 불러오기 — 그사이 화면을 떠났거나 회사가 바뀌었으면 늦게 온 답을 버린다.
  const tierTargetRef = useRef("");
  useEffect(() => {
    tierTargetRef.current = `${bizno}:${sectionKey}`;
    return () => {
      tierTargetRef.current = "";
    };
  }, [bizno, sectionKey]);
  const retryTier = (kind: SecTierKind) => {
    const target = `${bizno}:${sectionKey}`;
    void loadTier(kind, () => tierTargetRef.current === target);
  };

  // 사업자번호 있으면 공용 보관함에서 정산/히스토리를 불러온다. 비어 있으면 기존 행 값으로 폴백.
  useEffect(() => {
    if (!shared) {
      setSecSettlement(null);
      setSecHistory([]);
      setSecHistoryError(null);
      setSecContract(null);
      setSecRefund(null);
      setSecTierLoad({});
      return;
    }
    let alive = true;
    setSecHistory(undefined);
    setSecHistoryError(null);
    const base = `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}`;
    for (const kind of SEC_TIER_KINDS) void loadTier(kind, () => alive);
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
    async (kind: SecTierKind | "history", value: unknown) => {
      // 볼 권한이 없어 행 값만 보여 준 차수는 보내지 않는다 — 부르는 쪽이 화면을 되돌리고 안내한다.
      if (kind !== "history" && secTierLoad[kind]?.denied) throw new Error("이 회사의 차수를 고칠 권한이 없습니다.");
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
    [bizno, sectionKey, onSaved, secTierLoad],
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

  // ★ 배열 정본은 section-sub-tabs.ts (위 OwnDomainPanel 과 같은 이유).
  const SUB_TABS: { key: SubTab; label: string }[] = SECTION_SUB_TABS;
  const displaySubTabs = hiddenSubTabs?.length
    ? SUB_TABS.filter((t) => !hiddenSubTabs.includes(t.key))
    : SUB_TABS;
  // ★ 폴백은 hiddenSubTabs 를 넘긴 쪽(wide)에서만 — 미전달(compact)이면 subTab 그대로다.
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
            {shared && secTierLoad.contract?.error ? (
              <TierLoadFailure label="계약정보" reason={secTierLoad.contract.error} onRetry={() => retryTier("contract")} />
            ) : shared && secContract === undefined ? (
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
                />
              </>
            )}
          </div>
        )}

        {/* 정산정보 — 분야별 독립 표(편집) */}
        {shownSubTab === "settlement" && (
          <div className="p-4">
            {shared && secTierLoad.settlement?.error ? (
              <TierLoadFailure label="정산정보" reason={secTierLoad.settlement.error} onRetry={() => retryTier("settlement")} />
            ) : shared && secSettlement === undefined ? (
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
                />
              </>
            )}
          </div>
        )}

        {/* 환불정보 — 분야별 독립 차수카드 */}
        {shownSubTab === "refund" && (
          <div className="p-4">
            {shared && secTierLoad.refund?.error ? (
              <TierLoadFailure label="환불정보" reason={secTierLoad.refund.error} onRetry={() => retryTier("refund")} />
            ) : shared && secRefund === undefined ? (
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

// 차수를 못 불러왔을 때 — 편집 화면 대신 이유와 다시 불러오기만 보인다.
function TierLoadFailure({ label, reason, onRetry }: { label: string; reason: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-wedly-bd-red bg-wedly-bg-red px-3 py-3 text-[13px] text-wedly-red-ink">
      <p className="font-semibold">{label}를 불러오지 못했습니다.</p>
      <p className="mt-1">{reason} 저장된 내용을 지키려고 편집을 잠가 두었습니다.</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 rounded-lg border border-wedly-bd bg-white px-3 py-1.5 text-[12px] font-semibold text-wedly-t1 hover:bg-wedly-bg-gray transition-colors"
      >
        다시 불러오기
      </button>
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
  const baseSection = useMemo(() => {
    const withTeam = ensureBasicTeamFields(
      buildBasicSection(BASIC_FIELD_SPECS, colsLite, row as Record<string, unknown>),
      colsLite,
    );
    // 표 컬럼에 file타입 칸이 없는 앱(일루아)은 기본정보에 파일칸이 안 떠 회사 파일이 안 보인다.
    // 어댑터가 basicReportField 를 선언하고(일루아만) 아직 file타입 필드가 없으면 합성 "리포트" 파일칸을 보충.
    // ERP·하이브는 실제 file타입 칸 보유 → 미선언이라 이 가지를 타지 않음(무변화).
    const rf = adapter.basicReportField;
    if (rf && !withTeam.fields.some((f) => f.type === "file")) {
      return { ...withTeam, fields: [...withTeam.fields, { key: rf.key, label: rf.label ?? "리포트", type: "file" as const }] };
    }
    return withTeam;
  }, [colsLite, row, adapter]);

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
  // 공통 칸 추가/변경(공통 컬럼 관리) 후 다시 불러오기 위한 새로고침 신호.
  const [defsReloadKey, setDefsReloadKey] = useState(0);
  // 3앱 공용 기본정보 추가 칸(공통). ERP에서 추가한 공통 칸을 같은 공용 보관함에서 읽어 함께 표시·값연동.
  const [commonBasicFields, setCommonBasicFields] = useState<Array<{ key: string; label: string; type: string; options?: string[] }>>([]);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve(adapter.api.loadCommonBasicFields?.(ownDomain) ?? [])
      .then((list) => { if (!cancelled) setCommonBasicFields(Array.isArray(list) ? list : []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [adapter, ownDomain, defsReloadKey]);
  // 이 앱에서 관리자가 숨긴 기본정보 칸(라벨). 상세창 열릴 때 1회 불러옴.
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
    // 3앱 공용 칸: 표준·추가 칸에 없는 것만 뒤에 합친다(키 기준 중복 제거). ERP에서 추가한 공통 칸이
    // 같은 모양으로 일루아에도 뜬다(값연동은 keyToFieldId/commonFieldIdForKey 가 처리).
    const presentForShared = new Set([...baseSection.fields, ...added].map((f) => f.key));
    const shared: ColumnLite[] = commonBasicFields
      .filter((c) => c && typeof c.key === "string" && !presentForShared.has(c.key))
      .map((c) => ({ key: c.key, label: c.label, type: c.type as ColumnDef["type"], options: Array.isArray(c.options) ? c.options : undefined }));
    return [...baseSection.fields, ...added, ...shared].map((f) => ({
      ...f,
      label: colLabelOverrides[f.key] ?? f.label,
      type: (colTypeOverrides[f.key] as ColumnDef["type"]) ?? f.type,
    }));
  }, [baseSection, basicAddedColumns, customColumns, colLabelOverrides, colTypeOverrides, ownColumns, commonBasicFields]);
  // 값 연동 식별자 지도 — 표준 칸뿐 아니라 추가 공통 칸까지 라벨을 찾도록 전체 칸 기준(2A 다리).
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
  // row 객체가 새로 들어오면(저장 후 갱신 등) 값 동기화 — 같은 객체면 입력 중 값 보존.
  const basicRowRef = useRef(row);
  useEffect(() => {
    if (basicRowRef.current !== row) {
      basicRowRef.current = row;
      setBasicRow({ ...(row as Record<string, unknown>) });
    }
  }, [row]);

  // ── 공용 보관함 읽기 — 변경 내역 표시 + 비어 있는 칸만 보관함 값으로 채움(기존 행 값은 보호) ──
  const [basicRecord, setBasicRecord] = useState<BasicRecord | null>(null);
  const [showBasicLog, setShowBasicLog] = useState(false);
  const appLabel = useCallback((a: string) => (a === "erp" ? "ERP" : a === "hive" ? "하이브" : a === "illua" ? "일루아" : a), []);
  // 체크박스 칸의 기록은 글자 true/false 대신 체크/해제로 읽는다(기록의 칸 식별자 = 칸 이름).
  const checkboxLabels = useMemo(() => new Set(allBasicFields.filter((f) => f.type === "checkbox").map((f) => f.label)), [allBasicFields]);
  const fmtVal = useCallback((fieldId: string, v: unknown) => formatBasicLogValue(v, checkboxLabels.has(fieldId)), [checkboxLabels]);
  const fmtAt = useCallback((iso: string) => {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }, []);
  useEffect(() => {
    if (!bizno) { setBasicRecord(null); return; }
    let cancelled = false;
    adapter.api.loadBasicStore(bizno).then((rec) => {
      if (cancelled || !rec) return;
      setBasicRecord(rec);
      setBasicRow((r) => {
        const next = { ...r };
        // 표준칸뿐 아니라 공통추가·커스텀 칸까지(allBasicFields) 회사 보관소 값으로 빈칸을 채운다.
        // → 모든 기본정보가 회사 단위로 보관·표시(분야 기록 1순위, 보관소는 빈칸만).
        for (const f of allBasicFields) {
          const entry = rec.fields[f.label];
          if (entry && entry.value != null && entry.value !== "") {
            const cur = next[f.key];
            // 진행상태는 3앱 완전 동기화(NO.56 사장님 결정 2026-06-21): 값이 있어도 공용 보관함 최신값으로 덮어쓴다.
            // 그 외 칸은 기존대로 '빈 칸만' 채워 기존 값을 보호.
            if (f.label === "진행상태" || cur == null || cur === "") next[f.key] = entry.value;
          }
        }
        return next;
      });
    });
    return () => { cancelled = true; };
  }, [bizno, allBasicFields, adapter]);

  const handleBasicUpdate = useCallback(
    async (key: string, newVal: string | number | boolean | null) => {
      if (isNew) { onDraftChange?.(key, newVal); return; } // 신규 등록: 서버 저장 대신 임시 보관
      if (!entryId) return;
      const prev = basicRow[key];
      setBasicRow((r) => ({ ...r, [key]: newVal }));
      try {
        await saveOwnField(entryId, key, newVal);
        adapter.unsaved?.resolve(adapter.unsaved.makeId(adapter.unsaved.scope, entryId, key));
        // 공통·커스텀 칸 모두 회사 보관소(basic-store)에도 기록(누가·앱·이전→새값) — 실패해도 행 저장은 유지.
        // 커스텀칸은 그 칸의 라벨(keyToFieldId)을 보관소 키로 사용 → 읽기 빈칸채움(allBasicFields 루프)이 같은 라벨로 되읽음.
        const fieldId = commonFieldIdForKey(key) || keyToFieldId.get(key) || "";
        if (fieldId && bizno) {
          void adapter.api.saveBasicField(bizno, "erp", fieldId, newVal).then((rec) => { if (rec) setBasicRecord(rec); });
        }
        onSaved?.();
      } catch (e) {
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
            retry: async () => {
              try { await saveOwnField(entryId, key, newVal); return true; } catch { return false; }
            },
            revert: () => setBasicRow((r) => ({ ...r, [key]: prev })),
          });
          return;
        }
        // 규칙상 저장할 수 없는 값(권한·잠긴 칸·값 오류)은 다시 시도해도 소용없다 → 되돌리고 사유를 알린다.
        setBasicRow((r) => ({ ...r, [key]: prev }));
        alert(m || `'${key}' 저장에 실패했습니다. 다시 시도해 주세요.`);
      }
    },
    [basicRow, entryId, onSaved, commonFieldIdForKey, keyToFieldId, bizno, isNew, onDraftChange, saveOwnField, adapter],
  );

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
            <div className="divide-y divide-wedly-bd/60">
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
            <div className="divide-y divide-wedly-bd/60">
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
                        <BasicFilesField
                          row={r}
                          detail={detail}
                          adapter={adapter}
                          entryId={String(r["_id"] ?? "")}
                          saveOwnField={saveOwnField}
                          onSaved={onSaved}
                        />
                      </div>
                    </div>
                  );
                }
                return (
                  <EditableFieldRow
                    key={f.key}
                    col={col}
                    value={isNew ? (draft?.[f.key] ?? null) : (resolveBasicFieldValue(basicRow, detail, f.key, BASIC_FIELD_SPECS.find((s) => s.label === f.label)?.keys) ?? null)}
                    onUpdate={handleBasicUpdate}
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
                      <span className="text-wedly-muted line-through">{fmtVal(e.fieldId, e.from)}</span>
                      <span className="mx-1.5 text-wedly-muted">→</span>
                      <span className="font-medium">{fmtVal(e.fieldId, e.to)}</span>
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
// ─────────────────────────────────────────────────────────────────────────────
// EmptyOwnDomainPanel — 자기분야인데 항목이 0건일 때(예: 일루아 정부지원금) 막다른 화면 대신
//   다른 섹션·ERP처럼 입력 카드·탭을 바로 보여준다. 처음 입력하면 항목(entry)을 딱 한 번 자동 생성한 뒤 저장.
//   회사 식별값(상호명·사업자번호 등)을 prefill 로 넘겨 새 항목이 이 회사로 연결되게 한다.
//   경정청구(tax-amendment)가 자기분야인 ERP·하이브는 이 경로를 쓰지 않는다(GroupDomainPanel 분기).
// ─────────────────────────────────────────────────────────────────────────────
function EmptyOwnDomainPanel({
  group,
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
  adapter,
  hiddenSubTabs,
  hideSubTabBar,
}: {
  group: DomainGroup;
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
  adapter: UnifiedDetailAdapter;
  hiddenSubTabs?: string[];
  hideSubTabBar?: boolean;
}) {
  const pr = primaryRow as Record<string, unknown>;
  // 빈 상태에서 자동 생성한 항목 id 기억 + 진행 중 생성 약속 — 동시에 여러 칸을 저장해도 항목을 딱 한 번만 만든다.
  const createdIdRef = useRef<string>("");
  const createPromiseRef = useRef<Promise<string> | null>(null);
  // 다른 회사로 바뀌면 직전 회사에서 만든 항목 id를 잊는다(엉뚱한 항목에 저장 방지).
  const anchorKey = String(pr["15사업자번호"] ?? pr["_id"] ?? pr["02상호명"] ?? "");
  useEffect(() => {
    createdIdRef.current = "";
    createPromiseRef.current = null;
  }, [anchorKey]);

  const saveOwnFieldOrCreate = useCallback<SaveOwnFieldFn>(
    async (entryId, key, value) => {
      let id = entryId || createdIdRef.current;
      if (!id) {
        if (!createPromiseRef.current) {
          // 회사 식별값을 prefill — 새 항목이 이 회사로 연결되게.
          const prefill: Record<string, unknown> = {};
          for (const k of ["02상호명", "15사업자번호", "03대표자명", "04연락처"]) {
            const v = pr[k];
            if (v != null && String(v).trim() !== "") prefill[k] = v;
          }
          createPromiseRef.current = adapter.api
            .createEntry(prefill)
            .then((r) => {
              createdIdRef.current = r.id;
              return r.id;
            })
            .catch((e) => {
              createPromiseRef.current = null; // 실패 시 다음 저장에서 재시도 가능
              throw e;
            });
        }
        id = await createPromiseRef.current;
      }
      await saveOwnField(id, key, value);
    },
    [adapter, pr, saveOwnField],
  );

  const emptyRow: DomainRowLite = { domain: ownDomain, domainLabel: group.label, entryId: "", row: {} };

  return (
    <TaxAmendmentPanel
      key={group.key}
      domainRow={emptyRow}
      subTab={subTab}
      onSubTabChange={onSubTabChange}
      onSaved={onSaved}
      isAdmin={isAdmin}
      saveOwnField={saveOwnFieldOrCreate}
      loadColumnConfig={loadColumnConfig}
      saveColumnConfig={saveColumnConfig}
      loadTabConfig={loadTabConfig}
      saveTabConfig={saveTabConfig}
      historyApi={historyApi}
      ownTieredFieldsPath={ownTieredFieldsPath}
      adapter={adapter}
      hiddenSubTabs={hiddenSubTabs}
      hideSubTabBar={hideSubTabBar}
    />
  );
}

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
  wideLayout,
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
  /** wide(2·3분할)에서 부른 경우에만 true. 머리 조각은 wide 전용이다 — compact 불변 조건. */
  wideLayout?: boolean;
}) {
  // ★ 머리 조각은 layout="wide" 에서만. compact 는 스위치를 안 켠 앱까지 화면이 달라지면 안 된다
  //   (2026-09-03 적대적 리뷰: layout 검사 없이 compact GroupDomainPanel 에도 적용됐다).
  const HeaderPanel = wideLayout && !omitHeader ? adapter.components.sectionPanelHeaders?.[group.key] : undefined;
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
  // 어댑터가 이 분야 그룹용 커스텀 패널을 제공하면 자기영역 여부와 무관하게 그것을 최우선 렌더.
  // (일루아는 정부지원금이 자기영역이라, 이 검사가 ownDomain 분기보다 먼저 와야 공용 패널이 뜬다.)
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
        // 어댑터 주입 패널에도 지금 하위 탭을 넘긴다 — 바깥이 탭 줄을 그리는 배치에서 이 둘이 없으면
        // 패널이 클릭을 못 받아 한 탭에 고정된다(ERP NO.190: 정산·환불·미팅 탭이 죽어 있었다).
        // 되돌아오는 값은 캐스트하지 않고 거른다 — 패널이 자기만의 탭 키를 쓰면 공용 상태가 어긋난다.
        // wide 에서 히스토리를 오른쪽 패널로 옮길 때 커스텀 패널도 자기 히스토리 탭을 숨길 수 있게.
        // prop 을 모르는 패널은 무시하므로 미대응 앱 불변.
        hiddenSubTabs={hiddenSubTabs}
        hideSubTabBar={hideSubTabBar}
        subTab={subTab}
        onSubTabChange={(t: string) => { if (isSubTabKey(t)) onSubTabChange(t); }}
      />,
    );
  }

  // 자기 분야 그룹은 기존 편집 패널(자체 저장소) — 그대로 유지
  if (group.key === ownDomain) {
    if (rows.length === 0) {
      // 경정청구(tax-amendment)가 자기분야인 ERP·하이브는 기존 그대로 — 빈 안내.
      if (ownDomain === "tax-amendment") {
        return wrap(
          <div className="flex flex-col items-center justify-center py-16 gap-1 text-[13px] text-wedly-muted">
            <span>경정청구 데이터가 없습니다.</span>
          </div>,
        );
      }
      // 그 외 자기분야(예: 일루아 정부지원금)는 막다른 화면 대신 입력 카드·탭을 바로 보여주고,
      // 처음 입력 시 항목을 자동 생성한다(다른 섹션·ERP와 동일한 사용감).
      return wrap(
        <EmptyOwnDomainPanel
          group={group}
          primaryRow={primaryRow}
          subTab={subTab}
          onSubTabChange={onSubTabChange}
          onSaved={onSaved}
          isAdmin={isAdmin}
          saveOwnField={saveOwnField}
          ownDomain={ownDomain}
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

// ─────────────────────────────────────────────────────────────────────────────
// Main component
// ─────────────────────────────────────────────────────────────────────────────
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
  /** 분야 행 전체 — 파일이 분야별 행에 흩어진 앱(일루아)의 합산에 필요(compact 「리포트」와 같은 계산). */
  detail: CustomerDetailLite | null;
  entryId: string;
  adapter: UnifiedDetailAdapter;
  onSaved?: () => void;
}) {
  const ErpFilesPanel = adapter.components.ErpFilesPanel;
  // ★ 이 칸이 붙는 순간(파일 탭으로 전환) 최신 행을 한 번 다시 읽는다.
  //   패널이 자체 PATCH 로 저장하면 onPatchField 를 안 거쳐 부모 재조회가 안 일어나, 히스토리 탭을
  //   갔다 오면 낡은 row 로 다시 마운트돼 방금 올린 파일이 사라져 보였다(2026-09-03 적대적 리뷰).
  //   훅은 조기 반환보다 위에 둔다 — 아래로 내리면 패널 없는 앱에서 훅 개수가 달라져 화면이 죽는다.
  const refresh = onSaved;
  useEffect(() => {
    refresh?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!ErpFilesPanel) {
    return <WideEmptyNote text="파일 패널이 없는 앱입니다" />;
  }
  // 매 렌더 재계산(캐시 금지) — BasicFilesField 와 같은 규칙. detail 이 늦게 와도 그때 채워진다.
  const allFiles = adapter.getAllFiles(row as Record<string, unknown>, detail);
  // 패널이 스스로 저장한 뒤 알려 줄 수 있게 갱신 콜백도 함께 넘긴다(모르는 패널은 무시 → 미대응 앱 불변).
  const notifySaved = () => { onSaved?.(); };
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
        // compact 「리포트」 칸과 같은 합산 목록 — 분야 행에 흩어진 파일까지 보인다.
        allFiles={allFiles}
        onSaved={notifySaved}
        onChanged={notifySaved}
      />
    </div>
  );
}

export default function UnifiedDetailView({
  row,
  onClose,
  onSaved,
  onCreated,
  isNew = false,
  hiddenColumnKeys,
  adapter,
  openOnHistory = false,
  historyPreferredGroup,
  historyForcePreferred = false,
  layout = "compact",
  headerChipKeys,
  initialTrackRailOpen = false,
}: {
  row: RowData;
  onClose: () => void;
  onSaved?: () => void;
  // 신규 등록(isNew) 성공 시 호출 — 전달하면 창을 닫지 않고 부모가 방금 만든 회사의 상세로 이어간다(도메인 탭 항상 활성화).
  // 미전달 시 기존대로 onClose() — 다른 앱 동작 불변(앞호환).
  onCreated?: (newRow: RowData) => void;
  isNew?: boolean;
  // 표 "컬럼 표시 설정"에서 OFF(숨김)한 칸 키 목록 — 기본정보 섹션에서 표준 칸 포함 균일 제외(NO.56).
  hiddenColumnKeys?: string[];
  adapter: UnifiedDetailAdapter;
  // true면 열 때 히스토리로 시작(목록 말풍선 클릭용·NO.80). 기본 false=기존 동작.
  openOnHistory?: boolean;
  // 말풍선 히스토리로 열 때 우선 분야 그룹 키(ERP=tax-amendment, 일루아=government-subsidy). 없으면 히스토리 있는 첫 분야. NO.80b
  historyPreferredGroup?: string;
  // true면 historyPreferredGroup(일루아=정부지원금)으로 항상 연다 — 히스토리 유무와 무관·다른 분야로 폴백 안 함. 기본 false=preferred+폴백(ERP). NO.80c
  historyForcePreferred?: boolean;
  /** 기본 compact. wide 는 3분할(기본정보 | 분야 | 히스토리·파일). 안 넘기면 기존 불변. */
  layout?: "compact" | "wide";
  /** wide 헤더에 값 칩으로 보여줄 행 칸 키 목록. */
  headerChipKeys?: string[];
  // true 면 「컨설팅 업무 현황」을 펼친 채로 연다(좁은 화면은 그 칸으로 시작, NO.543 정책별 고객사의 상호명 누름).
  // 첫 값만 정하고 이후엔 단추대로 바뀐다. 미전달 시 기존과 동일하게 접힌 채 — 업무 현황 조각이 없는 앱은 무시.
  initialTrackRailOpen?: boolean;
}) {
  const [detail, setDetail] = useState<CustomerDetailLite | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // ★"행이 0건"과 "못 불러왔다"는 다르다 — 못 불러온 상태에서 첫 메모 입력칸이 열리면
  //  거기 저장할 때 새 계약 줄이 생긴다(자료 어긋남). 아래 부품이 이 값을 보고 그 통로를 닫는다.
  const [rowsLoadFailed, setRowsLoadFailed] = useState(false);
  const [activeTab, setActiveTab] = useState<TopTab>("__basic__");
  const [subTab, setSubTab] = useState<SubTab>("history");
  const [isAdmin, setIsAdmin] = useState(false);
  // 상단 분야 탭 편집(관리자) — 순서·이름 변경. 하위 탭과 같은 설정 row(detail-tab-config:unified-collab) 공유.
  const [topOrder, setTopOrder] = useState<string[]>([]);
  const [topLabels, setTopLabels] = useState<Record<string, string>>({});
  const [topHidden, setTopHidden] = useState<string[]>([]);
  // 관리자가 만든 "새 분야" 탭 목록(id + 처음 이름). 기존 분야와 합쳐 상단 탭으로 표시.
  const [topCustom, setTopCustom] = useState<Array<{ id: string; label: string }>>([]);
  const [topTabEditMode, setTopTabEditMode] = useState(false);
  const [wideSide, setWideSide] = useState<"info" | "history" | "files">("history");
  // 오른쪽 「업무 현황」 레일 — 접힌 채로 시작한다(사장님 결정 2026-08-27 「기억하지 않음」). 저장·복원 없음.
  // 여는 화면이 initialTrackRailOpen 을 넘길 때만 펼쳐 연다.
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
  // 좁은 화면(휴대폰)에서도 3분할 내용을 쓰되, 한 번에 한 칸만 보여 주고 위 단추로 바꾼다.
  const narrowSwitch = layout === "wide" && !isNew && !wideViewport;
  // 3분할 내용을 쓰는 상태(넓은 화면 나란히 / 좁은 화면 전환) — 선언 순서를 위해 여기서 계산.
  const threePane = layout === "wide" && !isNew;
  // 2분할: 넓은 화면 + 업무 현황 레일이 있으면 기본정보를 가운데 탭줄에 합친다.
  // 레일 없는 앱·좁은 화면(포커스 모드)·compact 는 그대로.
  const mergeBasic = threePane && !narrowSwitch && Boolean(adapter.components.wideCenterPanel);
  // 펼쳐 열기는 좁은 화면에서만 「업무 현황」 칸으로 시작한다. 넓은 화면은 레일을 펼치는 것으로 충분하고,
  // 여기에도 "side" 를 심으면 「접기」 뒤 창을 좁혔다 넓힐 때 아래 효과가 레일을 다시 연다.
  const [narrowPane, setNarrowPane] = useState<"basic" | "center" | "side">(() =>
    openTrackFirst && !wideViewport ? "side" : "basic",
  );
  // 지금 업무 현황이 눈에 보이는가(넓은 화면=펼침 / 좁은 화면=그 탭 선택).
  const trackVisible = narrowSwitch ? narrowPane === "side" : trackRailOpen;
  // 한 번이라도 보인 뒤에는 계속 붙여 둔다 — 다시 펼칠 때 목록을 다시 부르지 않기 위해.
  // 펼쳐 열면 첫 그림부터 붙인다 — 넓어진 빈 칸이 한 프레임 보이지 않게(손잡이 누름과 같은 규칙).
  const [trackEverShown, setTrackEverShown] = useState(openTrackFirst);
  useEffect(() => {
    if (trackVisible && !trackEverShown) setTrackEverShown(true);
  }, [trackVisible, trackEverShown]);
  // 좁은 화면에서 「업무 현황」을 보다가 창이 넓어지면 그 칸이 사라지지 않게 레일을 연다.
  useEffect(() => {
    if (!narrowSwitch && narrowPane === "side") setTrackRailOpen(true);
    // narrowPane 은 일부러 의존 목록에서 뺀다 — 넓은 화면에서 값이 남아 있다고 다시 열면 안 된다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [narrowSwitch]);

  // 상호명(회사 이름) 인라인 수정 — 사용자가 헤더 제목을 눌러 바로 고친다(보이면 수정 가능). 저장은 상세 항목(_id)에 반영.
  const entryId = String((row as Record<string, unknown>)["_id"] ?? "");
  const [nameValue, setNameValue] = useState(() => String(row["02상호명"] ?? ""));
  // ── 신규 등록 모드 상태 (isNew 일 때만 사용) ──
  // NO.56: 신규 등록은 어떤 칸도 자동 선택값을 넣지 않는다(영업담당 "하이브" 하드코딩 제거 — 안 골라도 저장되던 버그).
  const [draft, setDraft] = useState<Record<string, unknown>>(() => ({ "02상호명": String(row["02상호명"] ?? "") }));
  const [pendingComments, setPendingComments] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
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
  // 조회 기준(사업자번호 → 연락처 → 항목 번호 순)이 지금 무엇인가. 연락처·사업자번호를 처음 저장하면 기준이 바뀐다.
  //  행 객체만 새로 와서 기준이 같으면 다시 부르지 않고, 기준이 바뀐 뒤 늦게 도착한 옛 기준의 응답은 버린다
  //  (10/15 「테스트」 업체: 옛 기준 실패 응답이 「못 불러옴」으로 화면을 덮었다).
  const detailKey = customerKeyFromTaxRow(row, adapter.ownDomain);
  const detailKeyRef = useRef(detailKey);
  useEffect(() => { detailKeyRef.current = detailKey; }, [detailKey]);
  // 요청 순번 — 같은 기준으로 왕복(A → B → A)해도 먼저 나간 옛 A 응답이 새 A 응답을 덮지 않게 한다.
  const detailRequestRef = useRef(0);
  // 「불러오는 중」 표시가 떠 있는 동안은 조용한 재조회(silent)로 덮지 않는다 — 앞선 비조용히 요청이
  // 취소된 뒤 새 요청이 silent 로 끝나면 loading 이 영원히 꺼지지 않던 문제 방지.
  const loadingRef = useRef(true);

  const loadDetail = useCallback((silent = false) => {
    const key = customerKeyFromTaxRow(row, adapter.ownDomain);
    const requestId = ++detailRequestRef.current;
    const isCurrent = () =>
      mountedRef.current && detailKeyRef.current === key && detailRequestRef.current === requestId;
    const effectiveSilent = silent && !loadingRef.current;
    if (!effectiveSilent) {
      // 표에서 미리 받아둔 분야 현황이 있으면 즉시 표시(불러오는 중 없이), 없으면 로딩 표시.
      const cached = adapter.api.getCachedDomainRows(key);
      if (cached) {
        setDetail(cached);
        loadingRef.current = false;
        setLoading(false);
      } else {
        loadingRef.current = true;
        setLoading(true);
      }
      setError(null);
    }
    adapter.api.loadDomainRows(key)
      .then((data) => {
        if (!isCurrent()) return;
        if (data) setDetail(data);
        setRowsLoadFailed(false);
        setError(null);
        loadingRef.current = false;
        setLoading(false);
      })
      .catch(() => {
        if (!isCurrent()) return;
        // 조용한 새로고침이어도 "못 불러왔다"는 기억한다 — 이후 판정이 이 값을 본다.
        setRowsLoadFailed(true);
        if (!effectiveSilent) {
          setError("정보를 불러오지 못했습니다. 다시 시도해 주세요.");
          // 「업무 현황」은 오류 때 비어 있다 — 좁은 화면은 오류가 보이는 「정보 · 기록」 칸으로 옮기고,
          // 넓은 화면은 레일을 접어 빈 칸을 남기지 않는다(실패한 그때 한 번).
          if (adapter.components.wideCenterPanel) {
            setNarrowPane((pane) => (pane === "side" ? "center" : pane));
            setTrackRailOpen(false);
          }
        }
        loadingRef.current = false;
        setLoading(false);
      });
  }, [row, adapter]);

  useEffect(() => {
    if (isNew) { loadingRef.current = false; setLoading(false); return; } // 신규 등록은 불러올 기존 데이터가 없음
    loadDetail(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 조회 기준이 바뀌면 새 기준으로 다시 부른다. 이미 화면에 내용이 있고 오류가 없으며 불러오는 중이 아니면
  // 조용히(스피너 없이 — 입력하던 칸이 사라지지 않게), 아직 못 받았거나 오류·불러오는 중이면 처음처럼 부른다.
  const keyLoadedRef = useRef(detailKey);
  useEffect(() => {
    if (isNew || keyLoadedRef.current === detailKey) return;
    keyLoadedRef.current = detailKey;
    loadDetail(detail !== null && error === null && !loading);
  }, [detailKey, isNew, loadDetail, detail, error, loading]);

  // 어떤 칸이든 저장되면: 모달의 분야 데이터(detail)를 조용히 새로고침
  //  → '전체 영역 현황' 요약표·상단 상태점·분야 탭 값이 그 자리에서 바로 반영된다.
  //  + 뒤에 있는 목록 표도 새로고침(onSaved)하여 표↔상세창이 어긋나지 않게 한다.
  //  저장하는 사이 조회 기준이 바뀌었으면(= 이 함수는 저장을 시작할 때의 옛 기준을 들고 있다) 옛 기준으로 다시 부르지 않는다.
  //  기준이 바뀔 때 새 기준으로 이미 불렀고, 표 새로고침(onSaved)은 그래도 끝까지 부른다.
  const handleSaved = useCallback(() => {
    if (detailKeyRef.current === detailKey) loadDetail(true);
    onSaved?.();
  }, [loadDetail, onSaved, detailKey]);

  // ── 신규 등록: 입력값(draft) 전체를 한 번에 POST. adapter.api.createEntry 경유(ERP 전용 경로 캡슐화). ──
  // 성공 후 히스토리 임시 메모 등록은 adapter.api.addComment + auth/me(공용) 경유.
  const handleCreate = useCallback(async () => {
    if (creating) return;
    const name = String(draft["02상호명"] ?? "").trim();
    if (!name) { setCreateErr("상호명을 입력해 주세요."); return; }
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
    } catch {
      setCreating(false);
      setCreateErr("등록에 실패했습니다. 다시 시도해 주세요.");
    }
  }, [creating, draft, pendingComments, onSaved, onClose, onCreated, adapter]);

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
      return rowsOfGroup(detail, g).some((r) => Number((r as Record<string, unknown>)._commentCount) > 0);
    };
    const target =
      pickHistoryTargetGroup(orderedKeys, groupHasHistory, historyPreferredGroup, historyForcePreferred) ??
      visibleGroups.find((g) => rowsOfGroup(detail, g).length > 0)?.key ??
      null;
    if (target) {
      setActiveTab(target);
      setSubTab("history");
      setNarrowPane(threePane && adapter.components.wideCenterPanel ? "center" : "side");
      didInitHistoryRef.current = true;
    }
  }, [openOnHistory, detail, visibleGroups, historyPreferredGroup, historyForcePreferred, threePane, adapter]);

  // wide 에서는 기본정보가 왼쪽 고정이라 가운데 탭이 __basic__ 이면 첫 분야로 옮긴다. compact 영향 0.
  useEffect(() => {
    if (!threePane || mergeBasic) return;
    if (activeTab !== "__basic__") return;
    const first = visibleGroups[0];
    if (first) setActiveTab(first.key);
  }, [threePane, activeTab, visibleGroups, mergeBasic]);

  const headerChips = useMemo(() => {
    if (!headerChipKeys || headerChipKeys.length === 0) return [] as Array<{ key: string; text: string }>;
    const out: Array<{ key: string; text: string }> = [];
    for (const key of headerChipKeys) {
      const text = formatHeaderChip((row as Record<string, unknown>)[key]);
      if (text) out.push({ key, text });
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
    // 분야 본문(sideContent)이 사는 칸으로 — 레일이 있으면 가운데, 없으면 오른쪽(2981줄과 같은 규칙).
    setNarrowPane(adapter.components.wideCenterPanel ? "center" : "side");
  }, [adapter]);

  // 현재 그룹 탭에 해당하는 도메인 행들
  const currentGroup = orderedGroups.find((g) => g.key === activeTab) ?? null;
  const currentRows = currentGroup ? rowsOfGroup(detail, currentGroup) : [];
  // 오른쪽 줄에 직접 그릴 세부 탭 — 패널이 실제로 가진 목록(section-sub-tabs 정본)에서
  // 오른쪽 줄이 따로 가진 단추(히스토리·파일)만 뺀다. 「자기분야면 정산 없음」식 단정 금지 —
  // 일루아는 자기분야가 정부지원금이고 그 패널에 「정산정보」가 실제로 있다(2026-09-03 리뷰).
  // 어댑터가 자기 패널을 주입한 그룹은 탭을 알 수 없으므로 null → 빈 배열이 되고,
  // 아래 knownSubTabs 검사로 패널 안 탭 줄을 숨기지 않는다.
  const knownSubTabs = currentGroup
    ? subTabsOfGroup(
        currentGroup.key,
        adapter.ownDomain,
        Boolean(adapter.components.sectionPanels?.[currentGroup.key]),
        adapter.components.sectionSubTabs?.[currentGroup.key],
      )
    : null;
  // 어댑터가 이 분야에서 숨기라고 한 하위 탭(hiddenSubTabsByGroup) — 단추만 가리고 값은 지우지 않는다.
  // 미지정이면 빈 목록이라 아래 거름이 같은 목록을 그대로 돌려준다(미지정 앱 불변).
  const groupHidden = groupHiddenSubTabs(adapter, currentGroup?.key);
  const rightSubTabs = filterRightSubTabs(rightRailSubTabs(knownSubTabs), groupHidden);
  // 목록을 모르는 그룹(어댑터 자기 패널 + sectionSubTabs 미제공)은 오른쪽 줄에 세부 탭이 하나도
  // 안 그려진다 → 히스토리·파일을 누르면 그 분야로 되돌아올 단추가 없어진다(2026-09-03 리뷰).
  // ERP 가 커스텀 DB 분야에 쓰는 방식 그대로, 그룹 이름 단추 하나를 대신 그린다.
  const groupBtnOnRight = rightSubTabs.length === 0;
  // 가운데 고정 조각 — 어느 분야 탭을 골라도 가운데는 이 한 벌만 그린다. 미지정 앱·compact 는 기존 동작.
  const WideCenterPanel = threePane ? adapter.components.wideCenterPanel : undefined;
  const TrackRailBadge = adapter.components.trackRailBadge;
  // 직접 만든 분야 — 고정 조각이 가운데를 차지하면 이 조각도 오른쪽으로 옮겨야 한다.
  const customOnRight = Boolean(
    threePane && WideCenterPanel && currentGroup && customIdSet.has(currentGroup.key),
  );
  const infoOnRight = Boolean(
    threePane &&
      currentGroup &&
      !customIdSet.has(currentGroup.key) &&
      (Boolean(WideCenterPanel) || adapter.components.widePanelPlacement?.[currentGroup.key] === "right"),
  );
  // 오른쪽 칸 세그먼트 보정 — 「정보」 배치가 없는 그룹에서 info 에 머물면 빈 칸이 된다.
  // 목록 말풍선(히스토리)으로 연 경우엔 첫 보정에서 히스토리 의도를 지킨다.
  const historyIntentRef = useRef(openOnHistory);
  useEffect(() => {
    if (!threePane) return;
    if (infoOnRight || customOnRight) {
      // 목록을 모르는 그룹(어댑터 자기 패널)은 rightSubTabs 가 비어 있다 — 그때는 지금 탭을 건드리지 않는다.
      if (infoOnRight && rightSubTabs.length > 0) {
        // 폴백은 거른 목록의 첫 탭 — 「계약정보」를 숨긴 분야는 다음 탭으로 열린다. 목록이 비면 예전 값("contract").
        const fallbackSubTab = (rightSubTabs[0]?.key ?? "contract") as SubTab;
        setSubTab((cur) => (rightSubTabs.some((t) => t.key === cur) ? cur : fallbackSubTab));
      }
      if (historyIntentRef.current) {
        historyIntentRef.current = false;
        setWideSide("history");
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
              <span className="text-[15px] font-bold text-wedly-navy">새 업체 등록</span>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                onClick={handleCreate}
                disabled={creating || !newName.trim()}
                className="rounded-lg bg-wedly-navy px-4 py-2 text-sm font-semibold text-white hover:bg-wedly-navy/90 disabled:opacity-40"
              >
                {creating ? "등록 중…" : "등록"}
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
            {createErr && <p className="mt-2 text-[13px] font-medium text-wedly-red">{createErr}</p>}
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
    // 오른쪽 줄 단추 — 두 줄로 쪼개지지 않게 whitespace-nowrap·shrink-0(2026-08-24 사장님 지적).
    const sideBtn = (key: "info" | "history" | "files", label: string) => (
      <button
        type="button"
        onClick={() => setWideSide(key)}
        className={wideSide === key
          ? "bg-wedly-bg-blue text-wedly-accent-ink font-semibold rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"
          : "text-wedly-t2 hover:bg-wedly-bg-gray rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"}
      >
        {label}
      </button>
    );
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
                              wideLayout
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
              {/* 2분할(mergeBasic)도 한 줄 고정 — 넘치면 가로 스크롤, 알약만 px-2.5(2026-09-02 사장님 「둘째 줄로 내려가면 안 된다」). 그 외 앱은 문자열 그대로. */}
              <div className={`flex items-center gap-1 bg-wedly-bg-gray border-b border-wedly-bd/60 flex-shrink-0 ${mergeBasic ? "px-4 h-12" : "px-3 sm:px-6 h-12"}`}>
                <div className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto">
                  {mergeBasic && (
                    <>
                      <button
                        type="button"
                        // narrowPane 도 함께 맞춘다 — 넓은 화면에서 기본정보를 보다가 창을 좁히면 그 칸이 그대로 보이게(코덱스 지적).
                        onClick={() => { setActiveTab("__basic__"); setNarrowPane("basic"); }}
                        className={`${mergeBasic ? "px-2.5" : "px-3"} py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 flex-shrink-0 ${
                          activeTab === "__basic__" ? "bg-wedly-bg-blue text-wedly-accent-ink" : "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2"
                        }`}
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                          <rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M6 17c.6-1.6 1.8-2.4 3-2.4s2.4.8 3 2.4M14 10h4M14 14h4" />
                        </svg>
                        기본정보
                      </button>
                      {/* 기본정보와 분야 탭이 다른 묶음임을 보이는 구분 표식(사장님 2026-09-02) */}
                      <span aria-hidden="true" title="분야" className="inline-flex items-center gap-1 ml-1 mr-1 pl-2.5 h-6 border-l border-wedly-bd-blue flex-shrink-0">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" className="text-wedly-accent-ink"><path d="m12 3 9 5-9 5-9-5 9-5z" /><path d="m3 13 9 5 9-5" /></svg>
                      </span>
                    </>
                  )}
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
                        // narrowPane 도 이 줄이 사는 칸으로 맞춘다 — 안 맞추면 창을 좁혔을 때
                        // 보던 분야가 다른 칸에 가려 사라진다(2026-09-03 리뷰 P2).
                        // 이 줄(sideContent)은 레일이 있으면 가운데, 없으면 오른쪽 칸에 들어간다(ThreePaneShell).
                        onClick={() => { setActiveTab(group.key); setNarrowPane(hasTrackRail ? "center" : "side"); }}
                        className={`${mergeBasic ? "px-2.5" : "px-3"} py-1.5 rounded-full text-[14px] sm:text-[13px] font-semibold whitespace-nowrap transition-colors inline-flex items-center gap-1.5 flex-shrink-0 ${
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
              ) : (
                <>
              {/* 오른쪽 한 줄 — 히스토리 · 그 분야 세부 탭들 · 파일(원래 상세창 순서 그대로). */}
              <div className="p-2 border-b border-wedly-bd/60 flex-shrink-0 flex items-center gap-1 overflow-x-auto">
                {sideBtn("history", "히스토리")}
                {(customOnRight || (infoOnRight && groupBtnOnRight)) &&
                  currentGroup &&
                  sideBtn("info", currentGroup.label)}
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
                        wideSide === "info" && subTab === key
                          ? "bg-wedly-bg-blue text-wedly-accent-ink font-semibold rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"
                          : "text-wedly-t2 hover:bg-wedly-bg-gray rounded-lg px-2 py-1.5 text-[12px] whitespace-nowrap flex-shrink-0"
                      }
                    >
                      {label}
                    </button>
                  ))}
                {sideBtn("files", "파일")}
              </div>
              {customOnRight && currentGroup && (
                <div className={wideSide === "info" ? "flex-1 min-h-0 overflow-y-auto" : "hidden"}>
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
                <div className={wideSide === "info" ? "flex-1 min-h-0 overflow-y-auto" : "hidden"}>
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
                      wideLayout
                      // 오른쪽 줄이 패널의 실제 탭을 알 때만 패널 안 탭 줄을 숨긴다.
                      // 모르면(어댑터 자기 패널) 숨기지 않는다 — 숨기고 빈 목록을 그리면 탭이 통째로 사라진다.
                      // 그룹 숨김(hiddenSubTabsByGroup)은 탭 목록을 몰라도 함께 넘긴다 — 비면 예전처럼 미전달.
                      hiddenSubTabs={knownSubTabs ? ["history", "files", ...groupHidden] : groupHidden.length > 0 ? groupHidden : undefined}
                      hideSubTabBar={Boolean(knownSubTabs)}
                      omitHeader
                    />
                  )}
                </div>
              )}
              {wideSide === "info" && (infoOnRight || customOnRight) ? null : wideSide === "history" || wideSide === "info" ? (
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

    // ★ compact 경로와 똑같이 이 상자 안에서 그린다 — 분야 행 조회가 실패했는데도
    //    아래 분야 패널이 "행 0건"으로 보이면 사용자가 새 계약을 만들어 자료가 어긋난다
    //    (2026-09-03 적대적 리뷰 P0).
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
        className="relative bg-white shadow-2xl w-full h-full sm:w-[90vw] sm:h-auto sm:max-w-[800px] sm:max-h-[92vh] flex flex-col rounded-none sm:rounded-2xl overflow-hidden animate-modal-in"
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
        <div className="flex-1 min-h-0 overflow-y-auto">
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

          {/* 기존 분야 그룹 탭 */}
          {!error && activeTab !== "__basic__" && !customIdSet.has(activeTab) && (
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
                    // 그룹 숨김이 있을 때만 넘긴다 — 비면 prop 자체를 안 넘겨 기존 렌더를 그대로 둔다
                    // (hiddenSubTabs 미전달이면 하위 패널이 폴백을 안 거는 설계).
                    {...(groupHidden.length > 0 ? { hiddenSubTabs: groupHidden } : {})}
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
