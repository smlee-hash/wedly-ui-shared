"use client";

/**
 * 표 아래 줄 — 건수 · 한 번에 볼 개수 · 페이지 이동 · 보기(카드/표). 한 줄 배치(CompactTopControls)와 짝이다.
 * 휴대폰에서는 카드를 길게 내려도 페이지를 넘길 수 있게 화면 아래에 붙어 있는다.
 * 좁은 폭(360px 안팎)은 간격을 줄여 한 줄에 담고, 그래도 모자라면 보기 단추가 다음 줄로 내려간다 — 화면 밖으로 잘리지 않는다.
 */
import type { ComponentProps } from "react";
import { cn } from "../lib/cn";
import type { TopControlsProps } from "./TopControls";

type Props = Pick<
  TopControlsProps,
  "mobileViewMode" | "setMobileView" | "pageSize" | "setPageSizeAndStore" | "currentPage" | "setCurrentPage" | "totalPages" | "totalRows"
>;

const SIZES = [10, 50, 100];
const ALL = "all";
const count = (n: number) => n.toLocaleString("ko-KR");

export function TableFooterBar({
  mobileViewMode, setMobileView, pageSize, setPageSizeAndStore, currentPage, setCurrentPage, totalPages, totalRows,
}: Props) {
  const all = pageSize === Infinity;
  const paged = !all && totalPages > 1;
  // 저장된 개수가 목록에 없으면(옛 저장값) 그 값도 골라진 채로 보인다.
  const sizes = all || SIZES.includes(pageSize) ? SIZES : [...SIZES, pageSize].sort((a, b) => a - b);
  return (
    <div className="mt-2 flex shrink-0 flex-wrap items-center gap-x-1 gap-y-1 sm:gap-x-2 text-[12px] text-wedly-t2 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:-mx-1 max-md:bg-white max-md:px-1 max-md:py-1.5">
      <span className="whitespace-nowrap tabular-nums">
        {paged && (
          <span className="hidden md:inline">
            {count((currentPage - 1) * pageSize + 1)}–{count(Math.min(currentPage * pageSize, totalRows))} /{" "}
          </span>
        )}
        {count(totalRows)}건
      </span>
      <select
        aria-label="한 번에 볼 개수"
        value={all ? ALL : String(pageSize)}
        onChange={(e) => setPageSizeAndStore(e.target.value === ALL ? Infinity : Number(e.target.value))}
        className="h-9 rounded-lg border border-wedly-bd bg-white px-1.5 text-[12px] text-wedly-t2 focus:border-wedly-accent focus:outline-none max-sm:pr-6! md:h-7"
      >
        {sizes.map((n) => <option key={n} value={n}>{n}개씩</option>)}
        <option value={ALL}>전체</option>
      </select>
      <div className="flex flex-1 items-center justify-center gap-0.5">
        {paged && (
          <>
            <PageButton title="처음 페이지" edge disabled={currentPage === 1} onClick={() => setCurrentPage(1)}>«</PageButton>
            <PageButton title="이전 페이지" disabled={currentPage === 1} onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}>‹</PageButton>
            <span className="min-w-[44px] whitespace-nowrap text-center font-semibold tabular-nums text-wedly-t1 sm:min-w-[52px] sm:px-1">
              {count(currentPage)} / {count(totalPages)}
            </span>
            <PageButton title="다음 페이지" disabled={currentPage === totalPages} onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}>›</PageButton>
            <PageButton title="끝 페이지" edge disabled={currentPage === totalPages} onClick={() => setCurrentPage(totalPages)}>»</PageButton>
          </>
        )}
      </div>
      <div role="group" aria-label="보기" className="ml-auto inline-flex items-center rounded-lg border border-wedly-bd p-0.5">
        {([["card", "카드"], ["table", "표"]] as const).map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            aria-pressed={mobileViewMode === mode}
            onClick={() => setMobileView(mode)}
            className={cn(
              "h-8 whitespace-nowrap rounded-md px-2 text-[12px] font-medium leading-none transition-colors sm:px-2.5 md:h-6",
              mobileViewMode === mode ? "bg-wedly-bg-blue text-wedly-accent-ink" : "text-wedly-t2 hover:bg-wedly-bg-gray",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

function PageButton({ edge, children, ...button }: { edge?: boolean } & ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...button}
      className={cn(
        "h-9 min-w-9 items-center justify-center rounded-lg text-[18px] font-bold leading-none text-wedly-t2 transition-colors hover:bg-wedly-bg-gray hover:text-wedly-accent-ink disabled:cursor-not-allowed disabled:opacity-40 md:h-7 md:min-w-7",
        // 처음·끝은 좁은 화면에서 감춘다 — 한 줄에 다 안 들어간다.
        edge ? "hidden sm:inline-flex" : "inline-flex",
      )}
    >
      {children}
    </button>
  );
}
