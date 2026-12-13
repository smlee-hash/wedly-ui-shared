"use client";

/**
 * 카드 보기 리스트 — 카드 모드일 때 표시(모바일 세로, PC 격자), 표 모드면 숨김
 * (SubsidyClient.tsx 모듈화 B 1단계, 2026-05-25)
 *
 * 행 데이터를 카드 형식으로 표시. 카드 표시 항목 설정 4개까지 노출.
 * 빈 상태, 검색 결과 없음, 오류 상태 처리 포함.
 */

import type { ReactNode } from "react";
import { MessageSquare, Phone, User } from "lucide-react";
import { cn } from "../lib/cn";
import type { ColumnDef } from "../types/columns";
import { formatDate } from "../lib/utils";

// SubsidyClient.tsx 내부 타입과 동일하게 유지
type RowData = Record<string, string | number | boolean | null>;

// 카드 항목 칸 한 칸(두 칸 격자의 반)에 들어가는 글자 폭 — 13px 글자 기준 약 11자(한글).
// 넘으면 두 칸을 모두 써서 값이 잘리거나 세 줄로 접히지 않게 한다.
const HALF_CELL_EM = 11;

/** 한글·한자·전각은 1글자, 나머지는 0.58글자 폭으로 어림한다. */
function approxTextEm(s: string): number {
  let n = 0;
  for (const ch of s) n += /[\u1100-\u11FF\u3000-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFF00-\uFFEF]/.test(ch) ? 1 : 0.58;
  return n;
}

/**
 * 전화번호 꼴이면 tel: 주소에 넣을 숫자만 돌려준다. 아니면 null.
 * 국내 번호(0 으로 시작 9~11자리, 050x 안심번호 12자리)·전국 대표번호(15xx·16xx·18xx, 1588-1234 처럼 4-4 묶음)·
 * 국제번호(맨 앞 「+」 하나, 8~15자리)만 받는다.
 * 사업자번호(123-45-67890)·날짜(2026-12-11·1995-05-15)·법인번호처럼 숫자만 이어진 다른 값은 링크로 만들지 않는다.
 */
function telDigits(value: string): string | null {
  const v = value.trim();
  if (!/^\+?[\d\s\-()]+$/.test(v)) return null;
  const digits = v.replace(/\D/g, "");
  if (v.startsWith("+")) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : null;
  if (/^0\d{8,10}$/.test(digits) || /^050\d{9}$/.test(digits)) return digits;
  if (/^1[568]\d{2}[\s-]?\d{4}$/.test(v)) return digits;
  return null;
}

/** 값이 전화번호 꼴이어도 전화 링크로 만들지 않는 칸 종류. */
const NON_TEL_TYPES: ReadonlySet<ColumnDef["type"]> = new Set<ColumnDef["type"]>([
  "number",
  "percent",
  "date",
  "datetime",
  "last_edited_time",
  "auto_increment_id",
  "formula",
]);

/** "이름 <이메일>" → 이름만 — 표 칸(collab-cell personDisplayName)과 같은 규칙. */
function personDisplayName(v: string): string {
  return v.replace(/\s*<[^>]*>\s*/g, "").trim() || v;
}

/** 비었거나 공백만 있는 값 — 머리(cellText)와 항목 칸이 같은 규칙으로 빈 값으로 본다. */
function isBlank(v: unknown): boolean {
  return v == null || (typeof v === "string" && v.trim() === "");
}

function cellText(v: unknown): string {
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
}

type Props = {
  // 표시 모드 — 표 모드일 때 카드 숨김
  mobileViewMode: "card" | "table";
  // 데이터
  pagedData: RowData[];
  sortedDataLength: number; // 빈 상태 체크
  // 표시할 컬럼 키 (사용자 선택, 최대 4개)
  mobileCardFields: string[];
  allColumns: ColumnDef[];
  // 행 클릭 (상세 모달 또는 히스토리)
  openRow: (row: RowData, panel?: "history") => void;
  // 조건부 서식 — 행마다 클래스 반환
  getConditionalFormatClass: (row: RowData) => string | null;
  // 컬럼 라벨
  getColLabel: (col: ColumnDef) => string;
  // 도메인 — 상태 컬럼 키 + 상태값 색상 클래스 함수 (앱이 직접 전달)
  statusKey: string;
  getStatusClass: (status: string) => string;
  // 도메인 — 카드 머리/꼬리 칸에 표시할 컬럼 키 (회사명·대표자명·연락처 등 어떤 키가 들어갈지)
  titleKey: string;
  subtitleLeftKey: string;
  subtitleRightKey: string;
  // 빈/오류 상태 메시지
  error: string | null;
  searchQuery: string;
  // (선택) 셀 값 렌더러 — 앱이 표 셀과 동일한 형식·색으로 그려 넘기면 카드도 100% 같게 표시.
  // 없으면 기존 텍스트 방식으로 표시(렌더러를 안 넘기는 다른 앱 호환).
  renderFieldValue?: (col: ColumnDef, value: string | number | boolean | null, row: RowData) => ReactNode;
};

export function MobileCardList({
  mobileViewMode,
  pagedData,
  sortedDataLength,
  mobileCardFields,
  allColumns,
  openRow,
  getConditionalFormatClass,
  getColLabel,
  statusKey,
  getStatusClass,
  titleKey,
  subtitleLeftKey,
  subtitleRightKey,
  error,
  searchQuery,
  renderFieldValue,
}: Props) {
  return (
    <div
      className={cn(
        // 카드 모드: 모든 화면폭에서 표시(모바일 세로 스택, PC 2~3열 격자).
        // 표 모드: 숨김. ⚠️ "hidden"과 "md:grid"를 함께 두면 PC에서 md:grid가 hidden을
        //   덮어써 카드가 안 숨겨진다 → 표 모드엔 md:grid 를 아예 내보내지 않도록 분기.
        // (과거엔 md:hidden 으로 PC 영구숨김이라 카드/표 토글이 PC에서 먹통이었음 — 그 버그 수정.)
        mobileViewMode === "table"
          ? "hidden"
          : "space-y-2 md:space-y-0 md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-3",
      )}
    >
      {/* 모바일 '카드 표시 항목 설정' 버튼은 관리 도구 드롭다운에서 호출 (2026-05-25) */}
      {sortedDataLength === 0 ? (
        <div className="md:col-span-2 lg:col-span-3 py-12 text-center text-sm text-wedly-muted">
          {error || (searchQuery ? "검색 결과가 없습니다" : "데이터가 없습니다")}
        </div>
      ) : (
        pagedData.map((row, idx) => {
          const status = typeof row[statusKey] === "string" ? (row[statusKey] as string).trim() : "";
          const statusColor = getStatusClass(status);
          const cfClass = getConditionalFormatClass(row);
          const subLeft = cellText(row[subtitleLeftKey]);
          const subRight = cellText(row[subtitleRightKey]);
          // 숫자·날짜·번호 칸 값(예: 금액 15881234)은 전화번호 꼴이어도 링크로 만들지 않는다.
          const subRightType = allColumns.find((c) => c.key === subtitleRightKey)?.type;
          const tel =
            subRight && typeof row[subtitleRightKey] === "string" && !(subRightType && NON_TEL_TYPES.has(subRightType))
              ? telDigits(subRight)
              : null;
          const commentCount = typeof row._commentCount === "number" && row._commentCount > 0 ? row._commentCount : 0;
          // 머리(상호·대표자·연락처·상태)에 실제로 그린 값만 항목 칸에서 뺀다 — 머리가 못 그린 값(배열 등)은 항목 칸에 남는다.
          const headerKeys = new Set(
            [titleKey, subLeft ? subtitleLeftKey : "", subRight ? subtitleRightKey : "", status ? statusKey : ""].filter(Boolean),
          );
          return (
            <div
              // 차수별로 펼친 줄은 _id 를 공유하므로 줄마다 다른 _rowKey 를 먼저 쓴다(카드 자리 섞임 방지).
              key={String(row._rowKey ?? row._id ?? idx)}
              className={cn(
                "rounded-xl border border-wedly-bd p-3.5 shadow-sm cursor-pointer active:bg-wedly-bg-gray transition-colors",
                cfClass ? cfClass : "bg-white",
              )}
              onClick={(e) => {
                const hit = (e.target as Element).closest?.("a, button, input, select, textarea, label");
                if (hit && hit !== e.currentTarget && e.currentTarget.contains(hit)) return;
                openRow(row);
              }}
            >
              {/* ① 눈이 먼저 갈 한 줄 — 상호(굵게) + 상태 배지 */}
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1 line-clamp-2 break-keep text-wedly-section font-bold text-wedly-t1 [overflow-wrap:anywhere]">
                  {String(row[titleKey] || "-")}
                </span>
                {status && (
                  <span
                    className={cn(
                      "mt-px max-w-[45%] shrink-0 truncate rounded-full px-2 py-0.5 text-xs font-semibold",
                      statusColor,
                    )}
                    title={status}
                  >
                    {status}
                  </span>
                )}
              </div>
              {/* ② 그 밑 한 단계 옅은 줄 — 대표자·연락처(눌러서 전화)·히스토리 */}
              <div className="mt-1 flex min-h-8 items-center gap-3 text-wedly-sub text-wedly-t2">
                {subLeft && (
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <User className="h-3.5 w-3.5 shrink-0 text-wedly-muted" aria-hidden="true" />
                    <span className="truncate">{subLeft}</span>
                  </span>
                )}
                {subRight &&
                  (tel ? (
                    <a
                      href={`tel:${tel}`}
                      className="inline-flex min-h-8 min-w-0 items-center gap-1 tabular-nums text-wedly-t2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Phone className="h-3.5 w-3.5 shrink-0 text-wedly-muted" aria-hidden="true" />
                      <span className="truncate">{subRight}</span>
                    </a>
                  ) : (
                    <span className="min-w-0 truncate">{subRight}</span>
                  ))}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openRow(row, "history");
                  }}
                  className="-mr-2 ml-auto inline-flex min-h-8 shrink-0 items-center gap-1 rounded-md px-2 text-wedly-muted"
                  title="히스토리"
                  aria-label={commentCount > 0 ? `히스토리 ${commentCount}건` : "히스토리"}
                >
                  <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                  {commentCount > 0 && <span className="tabular-nums font-medium">{commentCount}</span>}
                </button>
              </div>
              {mobileCardFields.length > 0 && (() => {
                const visible = mobileCardFields
                  .filter((k) => !headerKeys.has(k))
                  .map((k) => {
                    const col = allColumns.find((c) => c.key === k);
                    // 비어 있고 라벨이 팀장/팀원이면 같은 패턴의 다른 키에서 fallback (표 셀·상세 모달 같은 좁은 규칙)
                    let v: unknown = row[k];
                    if (isBlank(v) && col) {
                      const norm = (col.label || "").replace(/\s/g, "").toLowerCase();
                      const isLeader = norm === "팀장" || norm === "담당팀장" || norm === "담당사무장";
                      const isMember = norm === "팀원" || norm === "담당팀원";
                      if (isLeader || isMember) {
                        for (const rowKey of Object.keys(row)) {
                          if (rowKey === k || rowKey.startsWith("_")) continue;
                          const otherVal = row[rowKey];
                          if (isBlank(otherVal)) continue;
                          if (isLeader && (rowKey.startsWith("team_leader_") || rowKey === "team_leader")) {
                            v = otherVal;
                            break;
                          }
                          if (isMember && (rowKey.startsWith("team_member_") || rowKey === "team_member")) {
                            v = otherVal;
                            break;
                          }
                        }
                      }
                    }
                    if (isBlank(v)) return null;
                    if (typeof v === "object" && !Array.isArray(v)) return null;
                    // 라벨
                    let label: string;
                    if (col) {
                      label = getColLabel(col);
                    } else if (k.startsWith("team_member_") || k === "team_member") {
                      label = "팀원";
                    } else if (k.startsWith("team_leader_") || k === "team_leader") {
                      label = "팀장";
                    } else {
                      label = k;
                    }
                    // 표시 문자열(렌더러 미제공 앱용 기존 동작) + 렌더러용 원본값
                    let display: string;
                    let rawValue: string | number | boolean | null;
                    if (Array.isArray(v)) {
                      const items = v.map((x) => (x == null ? "" : String(x).trim())).filter(Boolean);
                      if (items.length === 0) return null;
                      display = items.join(", ");
                      rawValue = display;
                    } else if (col?.type === "number" && !isNaN(Number(v))) {
                      display = Number(v).toLocaleString() + (col.format === "currency" ? "원" : "");
                      rawValue = v as string | number | boolean;
                    } else if (
                      (col?.type === "date" || col?.type === "datetime" || col?.type === "last_edited_time") &&
                      typeof v === "string"
                    ) {
                      display = formatDate(v);
                      rawValue = v;
                    } else if (col?.type === "person" && typeof v === "string") {
                      display = personDisplayName(v);
                      rawValue = v;
                    } else {
                      display = String(v);
                      rawValue = v as string | number | boolean;
                    }
                    // 렌더러용 컬럼 — 매칭 컬럼이 없으면(팀장/팀원 fallback 키) 라벨로 사람 컬럼 합성
                    const effectiveCol: ColumnDef = col ?? ({ key: k, label, type: "person" } as ColumnDef);
                    const wide = approxTextEm(display) > HALF_CELL_EM;
                    return { key: k, label, display, col: effectiveCol, rawValue, wide };
                  })
                  .filter(
                    (
                      x,
                    ): x is {
                      key: string;
                      label: string;
                      display: string;
                      col: ColumnDef;
                      rawValue: string | number | boolean;
                      wide: boolean;
                    } => !!x,
                  );
                if (visible.length === 0) return null;

                // 렌더러 없는 앱(기존 방식)의 팀장·팀원 칩 — 이름마다 하나
                const renderLegacyValue = (v: (typeof visible)[number]): ReactNode => {
                  const norm = (v.label || "").replace(/\s/g, "").toLowerCase();
                  const isLeader = norm === "팀장" || norm === "담당팀장" || norm === "담당사무장";
                  const isMember = norm === "팀원" || norm === "담당팀원";
                  if (!isLeader && !isMember) return v.display;
                  const chipBg = isLeader ? "bg-wedly-bg-blue" : "bg-wedly-bg-green";
                  const chipText = isLeader ? "text-wedly-accent-ink" : "text-wedly-green-ink";
                  const dotColor = isLeader ? "bg-wedly-accent" : "bg-wedly-green";
                  const names = String(v.display).split(",").map((s) => s.trim()).filter(Boolean);
                  return (
                    <span className="inline-flex max-w-full flex-wrap items-center gap-1">
                      {names.map((n) => (
                        <span
                          key={n}
                          className={cn(
                            "inline-flex min-w-0 max-w-full items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold",
                            chipBg,
                            chipText,
                          )}
                        >
                          <span className={cn("inline-block h-1.5 w-1.5 shrink-0 rounded-full", dotColor)} aria-hidden="true" />
                          <span className="truncate">{n}</span>
                        </span>
                      ))}
                    </span>
                  );
                };

                // 라벨-값 격자: 두 칸, 칸마다 라벨(작고 옅게) 위·값(진하고 굵게) 아래 — 줄이 맞아 훑어 읽힌다.
                // 앱이 셀 렌더러를 넘기면 값은 표 셀과 같은 형식·색으로 그린다.
                return (
                  <dl
                    data-card-fields="true"
                    className="mt-2.5 grid grid-cols-2 gap-x-3 gap-y-2.5 border-t border-wedly-bd/60 pt-2.5"
                  >
                    {visible.map((v) => (
                      <div key={v.key} data-card-field={v.key} className={cn("min-w-0", v.wide && "col-span-2")}>
                        <dt data-card-label="true" className="truncate text-wedly-hint text-wedly-muted">
                          {v.label}
                        </dt>
                        <dd className="mt-0.5 min-w-0 overflow-hidden break-keep text-wedly-sub font-semibold tabular-nums text-wedly-t1 [overflow-wrap:anywhere] [&_[data-chip]]:max-w-full [&_[data-chip]]:truncate [&_[data-chip]]:align-top">
                          {renderFieldValue ? renderFieldValue(v.col, v.rawValue, row) : renderLegacyValue(v)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                );
              })()}
            </div>
          );
        })
      )}
    </div>
  );
}
