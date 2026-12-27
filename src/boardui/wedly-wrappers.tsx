"use client";

import type { ReactNode } from "react";
import { cx } from "@wedly/ui-shared/boardui/utils/cx";
import { formatWedlyCellValue } from "./wedly-format";

export { formatWedlyCellValue };

/**
 * WEDLY 브랜드 로고 마크 (NO.1100 §11 — 로고만 WEDLY로 교체, 크기·비율 보존)
 */
export function WedlyLogoMark({
  size = 32,
  mono = false,
  className,
}: {
  size?: number;
  mono?: boolean;
  className?: string;
}) {
  const bg = mono ? "currentColor" : "var(--color-accent-500, #006AFF)";
  const fg = mono ? "var(--color-background-primary-default, #FFFFFF)" : "#FFFFFF";
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      role="img"
      aria-label="WEDLY"
      className={cx("shrink-0", className)}
    >
      <rect width="32" height="32" rx="8" fill={bg} />
      <path
        d="M7.5 10.5L11.2 21.5H13.4L16 14.1L18.6 21.5H20.8L24.5 10.5H22L19.6 18.2L17.1 11H14.9L12.4 18.2L10 10.5H7.5Z"
        fill={fg}
      />
    </svg>
  );
}

/**
 * 선택 줄 합계 + 일괄 작업 막대 (NO.1100 §3 · §5 표 원칙)
 */
export interface BulkActionItem<T> {
  id: string;
  label: string;
  variant?: "primary" | "secondary" | "danger";
  onRun: (rows: readonly T[]) => void;
}

export function WedlySelectionSummaryBar<T>({
  selectedRows,
  sumLabel = "선택 합계",
  getSumValue,
  formatSum = (n) => `${n.toLocaleString("ko-KR")}원`,
  bulkActions = [],
  onClear,
  extra,
}: {
  selectedRows: readonly T[];
  sumLabel?: string;
  getSumValue?: (row: T) => number;
  formatSum?: (total: number) => string;
  bulkActions?: readonly BulkActionItem<T>[];
  onClear?: () => void;
  extra?: ReactNode;
}) {
  if (selectedRows.length === 0) return null;
  const total = getSumValue
    ? selectedRows.reduce((acc, row) => acc + (Number.isFinite(getSumValue(row)) ? getSumValue(row) : 0), 0)
    : null;

  return (
    <div
      role="region"
      aria-label="선택한 줄 일괄 작업"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-card bg-background-secondary-default px-4 py-2.5 text-sm shadow-xs"
    >
      <div className="flex flex-wrap items-center gap-3">
        <span className="font-semibold text-text-primary tabular-nums">
          {selectedRows.length.toLocaleString("ko-KR")}건 선택됨
        </span>
        {total !== null && (
          <span className="text-text-secondary tabular-nums">
            {sumLabel}: <strong className="font-semibold text-text-primary">{formatSum(total)}</strong>
          </span>
        )}
        {extra}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {bulkActions.map((action) => (
          <button
            key={action.id}
            type="button"
            onClick={() => action.onRun(selectedRows)}
            className={cx(
              "inline-flex h-8 items-center rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring",
              action.variant === "danger"
                ? "bg-button-danger text-text-white"
                : action.variant === "primary"
                  ? "bg-button-primary text-text-white"
                  : "border border-border-button-default bg-background-primary-default text-text-primary hover:bg-background-primary-hover",
            )}
          >
            {action.label}
          </button>
        ))}
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs font-medium text-text-secondary hover:bg-background-primary-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
          >
            선택 해제
          </button>
        )}
      </div>
    </div>
  );
}
