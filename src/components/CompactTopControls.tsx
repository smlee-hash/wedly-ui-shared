"use client";

/**
 * 표 위 한 줄 배치 — 검색 · 필터 …… 표 설정 · 새 업체 (2027-01-02 사장님 지시).
 *
 * 칸 설정·정렬·표 최대화·새로고침(비관리자)·관리 도구는 「표 설정」 메뉴 하나에 모은다.
 * 건수·페이지·보기는 표 아래(TableFooterBar)에 있다. 예전 세 줄 배치는 TopControls 가 그대로 그린다.
 */
import { useState, type ComponentProps, type ReactNode } from "react";
import { cn } from "../lib/cn";
import { SortRuleEditor } from "../collab/SortPanel";
import type { SortRule } from "../collab/collab-table-core";
import { MaximizeButton } from "./MaximizeButton";
import { SettingsDropdown } from "./SettingsDropdown";
import { SelectionActions, type TopControlsProps } from "./TopControls";

type Props = Omit<
  TopControlsProps,
  | "mobileViewMode" | "setMobileView" | "pageSize" | "setPageSizeAndStore" | "currentPage" | "setCurrentPage"
  | "totalPages" | "totalRows" | "showPageBox" | "trailingControls"
> & {
  /** 검색 옆에 이어 둘 필터 단추. 칩 줄처럼 `order-last basis-full` 을 준 조각은 도구 줄 아래로 내려간다. */
  filters?: ReactNode;
  /** 칸 설정 창 열기. 바꿀 권한이 없는 화면이면 넘기지 않는다. */
  onOpenColumns?: () => void;
  /** 관리 항목 가운데 「칸 표시 설정」 — 맨 위 「칸 설정」과 같은 창이라 메뉴에서 뺀다. */
  columnMenuId: string;
  /** 정렬 기준. 정렬을 못 바꾸는 사람이면 넘기지 않는다. */
  sort?: { rules: SortRule[]; onSortChange: (rules: SortRule[]) => void; columns: { key: string; label: string }[] };
  maximized: boolean;
  onToggleMaximized: () => void;
};

export function CompactTopControls(props: Props) {
  const {
    isAdmin, canCreate = false, showSettings, settingsBaseMenus, onCreateNew, searchInput, setSearchInput,
    checkedCount, showBulkAlimtalk = true, onRefresh, loading,
    filters, onOpenColumns, columnMenuId, sort, maximized, onToggleMaximized,
  } = props;
  const sortCount = sort?.rules.length ?? 0;
  const managed = showSettings ?? isAdmin;
  return (
    <>
      <div className="relative flex shrink-0 flex-wrap items-center gap-2">
        <div className="relative w-full min-w-0 sm:w-auto sm:flex-[1_1_200px] sm:max-w-[300px]">
          <svg className="absolute left-3 top-1/2 -translate-y-1/2 text-wedly-muted" width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.5" />
            <path d="M11 11l3.5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            type="text"
            aria-label="업체 검색"
            placeholder="업체명, 대표자, 연락처, 사업자번호"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="h-10 w-full rounded-lg border border-wedly-bd bg-white pl-9 pr-3 text-[16px] md:h-8 md:text-[13px] focus:border-wedly-accent focus:outline-none focus:ring-2 focus:ring-wedly-accent/20"
          />
        </div>
        {filters}
        <div className="ml-auto flex items-center gap-2">
          {/* 최대화한 동안만 — 메뉴를 열지 않고도 바로 돌아갈 수 있게 밖에 둔다. */}
          {maximized && <MaximizeButton maximized onToggle={onToggleMaximized} />}
          <SettingsDropdown
            baseMenus={managed ? settingsBaseMenus.filter((m) => !onOpenColumns || m.id !== columnMenuId) : []}
            editable={managed && isAdmin}
            cfActiveCount={props.cfActiveCount}
            settingsMenuOrder={props.settingsMenuOrder}
            persistSettingsMenuOrder={props.persistSettingsMenuOrder}
            settingsMenuLabelOverrides={props.settingsMenuLabelOverrides}
            persistSettingsMenuLabel={props.persistSettingsMenuLabel}
            settingsMenuHidden={props.settingsMenuHidden}
            persistSettingsMenuHidden={props.persistSettingsMenuHidden}
            settingsMenuCustom={managed ? props.settingsMenuCustom : []}
            persistSettingsMenuCustom={props.persistSettingsMenuCustom}
            isSafeMenuUrl={props.isSafeMenuUrl}
            onToast={props.onToast}
            merged={{
              label: "표 설정",
              note: sortCount > 0 ? `정렬 ${sortCount}개 적용 중` : undefined,
              content: (close) => {
                const run = (action: () => void) => () => { action(); close(); };
                return (
                  <>
                    {onOpenColumns && (
                      <MenuRow onClick={run(onOpenColumns)} icon="M2.5 2.5h11v11h-11zM6.5 2.5v11M10 2.5v11">칸 설정</MenuRow>
                    )}
                    {sort && <SortMenu {...sort} />}
                    <MenuRow onClick={run(onToggleMaximized)} icon="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9">
                      {maximized ? "최대화 해제" : "표 최대화"}
                    </MenuRow>
                    {!isAdmin && (
                      <MenuRow onClick={run(onRefresh)} disabled={loading} icon="M14 8A6 6 0 114.8 3.8M14 2v4h-4">
                        {loading ? "새로고침 중..." : "새로고침"}
                      </MenuRow>
                    )}
                  </>
                );
              },
            }}
          />
          {(isAdmin || canCreate) && (
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex h-10 items-center gap-1 whitespace-nowrap rounded-lg bg-wedly-accent px-3 text-[12px] font-semibold text-white transition-colors hover:bg-wedly-accent/90 md:h-8"
            >
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              새 업체
            </button>
          )}
        </div>
      </div>
      {checkedCount > 0 && (isAdmin || showBulkAlimtalk) && (
        <div className="mt-2 shrink-0">
          <SelectionActions
            isAdmin={isAdmin}
            checkedCount={checkedCount}
            onBulkEdit={props.onBulkEdit}
            onBulkDelete={props.onBulkDelete}
            deleting={props.deleting}
            onBulkAlimtalk={props.onBulkAlimtalk}
            showBulkAlimtalk={showBulkAlimtalk}
          />
        </div>
      )}
    </>
  );
}

function MenuRow({ icon, children, ...button }: { icon: string; children: ReactNode } & Omit<ComponentProps<"button">, "type" | "className">) {
  return (
    <button
      type="button"
      {...button}
      className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] text-wedly-t1 transition-colors hover:bg-wedly-bg-blue/30 disabled:opacity-50"
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" className="shrink-0 text-wedly-t2" aria-hidden="true">
        <path d={icon} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </button>
  );
}

/** 「정렬」 줄 — 누르면 메뉴 안에서 기준 목록이 펼쳐진다(다른 창을 또 띄우지 않는다). */
function SortMenu({ rules, onSortChange, columns }: NonNullable<Props["sort"]>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <MenuRow onClick={() => setOpen((v) => !v)} aria-expanded={open} icon="M2 4h12M4 8h8M7 12h2">
        정렬
        {rules.length > 0 && <span className="text-wedly-accent-ink">{rules.length}개 적용 중</span>}
        <svg width="8" height="8" viewBox="0 0 12 12" fill="none" className={cn("ml-auto transition-transform", open && "rotate-180")} aria-hidden="true">
          <path d="M3 4.5l3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </MenuRow>
      {open && (
        <div className="border-y border-wedly-bd/60 bg-wedly-bg-gray/40">
          <SortRuleEditor rules={rules} onSortChange={onSortChange} columns={columns} />
        </div>
      )}
    </>
  );
}
