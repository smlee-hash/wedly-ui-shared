"use client";
import React, { useId, useMemo, useState } from "react";
import { cn } from "../lib/cn";
import type { ColumnDef } from "../types/columns";
import { EMPTY_OPTION_VALUE, type FilterOperator } from "./collab-filters";
import {
  type FilterItem, type FilterCategory,
  filterCategory, operatorsFor, defaultOperator, genItemId, isValueNeeded, reorderItems,
} from "./filter-items";

export type FilterField = {
  key: string;
  label: string;
  type: ColumnDef["type"] | string;
  /** 선택형 필터에서 빈 값('(미입력)') 선택지를 화면에 보여 줄 이름. 생략하면 '(미입력)'. */
  emptyOptionLabel?: string;
  /** 고르기만 하면 바로 걸리는 칸(조건·값이 없다). 한 번만 쓸 수 있고, 「+ 필터」가 처음 고르는 칸은 되지 않는다. */
  standalone?: boolean;
};

export type FilterBarProps = {
  fields: FilterField[];
  items: FilterItem[];
  onChange: (items: FilterItem[]) => void;
  visible: boolean;
  onToggleVisible: () => void;
  onReset: () => void;
  getOptions: (fieldKey: string) => string[];
  getOptionColorClass?: (opt: string) => string;
  isAdmin?: boolean;
  /** 관리자: 현재 필터들을 '기본 필터'로 서버 저장. 있으면 저장 버튼 노출. */
  onSaveAsDefault?: () => void;
  /** 관리자: 이 표(활성 탭)의 저장된 기본 필터를 해제(서버에서 비움). hasDefault true 일 때만 노출. */
  onReleaseDefault?: () => void;
  /** 이 표(활성 탭)에 저장된 관리자 기본 필터가 있는지. 있으면 '기본 필터 해제' 버튼 노출. */
  hasDefault?: boolean;
  savingDefault?: boolean;
  /**
   * "split" 이면 도구 줄(flex-wrap)에 「+ 필터」만 두고, 고른 칩과 초기화·기본 필터 단추는 있을 때만 그 아래 줄에 그린다.
   * 부모가 flex-wrap 줄이어야 한다. 기본 "inline" = 예전 한 묶음.
   */
  layout?: "inline" | "split";
};

const CHIP = "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[13px]";

export function FilterBar({
  fields, items, onChange, visible, onToggleVisible, onReset,
  getOptions, getOptionColorClass, isAdmin, onSaveAsDefault, onReleaseDefault, hasDefault, savingDefault,
  layout = "inline",
}: FilterBarProps) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const fieldByKey = useMemo(() => {
    const m = new Map<string, FilterField>();
    for (const f of fields) m.set(f.key, f);
    return m;
  }, [fields]);

  const appliedCount = items.filter((it) => isComplete(it)).length;

  function patch(id: string, next: Partial<FilterItem>) {
    onChange(items.map((it) => (it.id === id ? { ...it, ...next } : it)));
  }
  function remove(id: string) {
    onChange(items.filter((it) => it.id !== id));
    if (openId === id) setOpenId(null);
  }
  function addNew() {
    const first = fields.find((f) => !f.standalone) ?? fields.find((f) => !items.some((it) => it.field === f.key));
    if (!first) return;
    const operator = first.standalone ? "is_not_empty" : defaultOperator(filterCategory(first.type));
    const it: FilterItem = { id: genItemId(), field: first.key, operator };
    onChange([...items, it]);
    setOpenId(it.id);
    // 접어 둔 채 더하면 새 칩이 바로 숨는다 — 함께 펼친다.
    if (layout === "split" && !visible) onToggleVisible();
  }

  const foldButton = (
    <button
      type="button"
      onClick={onToggleVisible}
      aria-label={visible ? "필터 접기" : "필터 펼치기"}
      className="flex h-8 w-8 items-center justify-center rounded-lg text-wedly-t2 transition-colors hover:bg-wedly-bg-blue/40 hover:text-wedly-navy"
      title={visible ? "필터 접기" : "필터 펼치기"}
    >
      {visible ? <EyeIcon /> : <EyeOffIcon />}
    </button>
  );
  const chips = items.map((it, idx) => {
    const field = fieldByKey.get(it.field);
    const cat: FilterCategory = field ? filterCategory(field.type) : "text";
    return (
      <div
        key={it.id}
        className={cn("relative", openId !== it.id && "cursor-move", dragIndex === idx && "opacity-40")}
        draggable={openId !== it.id}
        onDragStart={(e) => { setDragIndex(idx); e.dataTransfer.effectAllowed = "move"; }}
        onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
        onDrop={(e) => {
          e.preventDefault();
          if (dragIndex !== null && dragIndex !== idx) onChange(reorderItems(items, dragIndex, idx));
          setDragIndex(null);
        }}
        onDragEnd={() => setDragIndex(null)}
      >
        <button
          type="button"
          onClick={() => setOpenId(openId === it.id ? null : it.id)}
          className={cn(
            CHIP,
            it.pinned
              ? "border-wedly-bd-blue bg-wedly-bg-blue/40 text-wedly-navy"
              : isComplete(it)
                ? "border-wedly-bd bg-wedly-bg-gray text-wedly-t1"
                : "border-wedly-bd bg-white text-wedly-muted",
          )}
        >
          {it.pinned && <PinIcon />}
          <span>{field?.label || it.field}</span>
          <ChevronIcon />
        </button>
        {(!it.pinned || isAdmin) && (
          <button
            type="button"
            onClick={() => remove(it.id)}
            aria-label="필터 삭제"
            className="absolute -right-1.5 -top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-wedly-muted text-white hover:bg-wedly-red"
          >
            <XIcon />
          </button>
        )}
        {openId === it.id && field && (
          <FilterPopover
            item={it}
            field={field}
            cat={cat}
            fields={fields.filter((f) => !f.standalone || f.key === it.field || !items.some((x) => x.field === f.key))}
            getOptions={getOptions}
            getOptionColorClass={getOptionColorClass}
            onPatch={(n) => patch(it.id, n)}
            onClose={() => setOpenId(null)}
            onDelete={(!it.pinned || isAdmin) ? () => remove(it.id) : undefined}
          />
        )}
      </div>
    );
  });
  const addButton = (
    <button
      type="button"
      onClick={addNew}
      className={cn(
        "inline-flex items-center gap-1 rounded-lg border border-wedly-bd text-wedly-t2 transition-colors hover:bg-wedly-bg-gray",
        layout === "split" ? "h-10 px-3 text-[12px] font-medium md:h-8" : "px-2.5 py-1.5 text-[13px]",
      )}
    >
      <PlusIcon /> 필터
    </button>
  );
  const resetButton = (
    <button
      type="button"
      onClick={onReset}
      aria-label="필터 초기화"
      title="필터 초기화"
      className="flex h-8 w-8 items-center justify-center rounded-lg text-wedly-t2 transition-colors hover:bg-wedly-bg-gray hover:text-wedly-navy"
    >
      <RefreshIcon />
    </button>
  );
  const saveButton = isAdmin && onSaveAsDefault && (
    <button
      type="button"
      onClick={onSaveAsDefault}
      disabled={savingDefault}
      className="ml-auto rounded-lg border border-wedly-bd-blue px-2.5 py-1.5 text-[12px] text-wedly-navy transition-colors hover:bg-wedly-bg-blue/40 disabled:opacity-50"
      title="현재 필터를 이 표의 기본 필터로 저장(모든 사용자에게 고정 노출)"
    >
      {savingDefault ? "저장 중…" : "기본 필터로 저장"}
    </button>
  );
  const releaseButton = isAdmin && hasDefault && onReleaseDefault && (
    <button
      type="button"
      onClick={onReleaseDefault}
      disabled={savingDefault}
      className="rounded-lg border border-wedly-bd-red px-2.5 py-1.5 text-[12px] text-wedly-red-ink transition-colors hover:bg-wedly-bg-red disabled:opacity-50"
      title="이 탭의 저장된 기본 필터를 해제(모든 사용자 화면에서 제거)"
    >
      기본 필터 해제
    </button>
  );

  if (layout === "split") {
    const open = visible || items.length === 0;
    // 초기화는 고른 값만 비운다 — 「오늘」·「비어있음」처럼 값이 없는 조건만 있으면 눌러도 달라질 것이 없어 숨긴다.
    const canReset = items.some((it) => hasValue(it) || fieldByKey.get(it.field)?.standalone);
    // 칸만 꺼내 두고 값을 안 고른 채 접으면 걸린 필터가 0개다.
    const folded = appliedCount > 0 ? `필터 ${appliedCount}개 적용 중` : `접은 필터 ${items.length}개`;
    return (
      <>
        {addButton}
        {!open && (
          <button
            type="button"
            onClick={onToggleVisible}
            aria-label={`${folded} — 펼치기`}
            className="inline-flex h-10 items-center rounded-lg bg-wedly-bg-blue/50 px-2.5 text-[12px] text-wedly-accent-ink transition-colors hover:bg-wedly-bg-blue md:h-8"
          >
            {folded}
          </button>
        )}
        {open && (items.length > 0 || releaseButton) && (
          <div className="order-last flex basis-full flex-wrap items-center gap-2">
            {chips}
            {canReset && resetButton}
            {items.length > 0 && foldButton}
            {saveButton}
            {releaseButton && <div className={saveButton ? undefined : "ml-auto"}>{releaseButton}</div>}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 border-l-2 border-wedly-bd-blue/50 pl-2.5">
      {foldButton}

      {!visible && appliedCount > 0 && (
        <span className="rounded-lg bg-wedly-bg-blue/50 px-2 py-1 text-[12px] text-wedly-navy">
          필터 {appliedCount}개 적용 중
        </span>
      )}

      {visible && (
        <>
          {chips}
          {addButton}
          {resetButton}
          {saveButton}
          {releaseButton}
        </>
      )}
    </div>
  );
}

/** 고른 값이 남아 있나 — 입력칸을 손으로 비우면 undefined 가 아니라 ""·[]·["",""] 가 남는다. */
function hasValue({ value }: FilterItem): boolean {
  return Array.isArray(value) ? value.some((v) => v !== "") : value !== undefined && value !== "";
}

function isComplete(it: FilterItem): boolean {
  if (!isValueNeeded(it.operator)) return true;
  if (it.operator === "in" || it.operator === "not_in") return Array.isArray(it.value) && it.value.length > 0;
  if (it.operator === "date_between") return Array.isArray(it.value) && !!it.value[0] && !!it.value[1];
  return typeof it.value === "string" && it.value.trim() !== "";
}


function FilterPopover({
  item, field, cat, fields, getOptions, getOptionColorClass, onPatch, onClose, onDelete,
}: {
  item: FilterItem; field: FilterField; cat: FilterCategory; fields: FilterField[];
  getOptions: (k: string) => string[]; getOptionColorClass?: (o: string) => string;
  onPatch: (n: Partial<FilterItem>) => void; onClose: () => void; onDelete?: () => void;
}) {
  const ops = operatorsFor(cat);
  // 칸·조건 이름표를 선택 상자에 이어 둔다 — 안 이으면 화면 읽기 도구가 두 상자를 이름 없이 읽는다.
  const fieldSelectId = useId();
  const operatorSelectId = useId();
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="absolute left-0 top-full z-50 mt-1 w-64 rounded-xl border border-wedly-bd bg-white p-3 shadow-lg">
        <label htmlFor={fieldSelectId} className="mb-1 block text-[11px] text-wedly-muted">칸</label>
        <select
          id={fieldSelectId}
          disabled={item.pinned}
          value={item.field}
          onChange={(e) => {
            const nf = fields.find((f) => f.key === e.target.value);
            const ncat = nf ? filterCategory(nf.type) : "text";
            onPatch({ field: e.target.value, operator: nf?.standalone ? "is_not_empty" : defaultOperator(ncat), value: undefined });
            if (nf?.standalone) onClose(); // 더 고를 것이 없다
          }}
          className="mb-2 w-full rounded-lg border border-wedly-bd px-2 py-1.5 text-[13px] disabled:bg-wedly-bg-gray disabled:text-wedly-t2"
        >
          {fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
        </select>

        {!field.standalone && (<>
        <label htmlFor={operatorSelectId} className="mb-1 block text-[11px] text-wedly-muted">조건</label>
        <select
          id={operatorSelectId}
          value={item.operator}
          onChange={(e) => onPatch({ operator: e.target.value as FilterOperator, value: undefined })}
          className="mb-2 w-full rounded-lg border border-wedly-bd px-2 py-1.5 text-[13px]"
        >
          {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
        </select>

        <ValueEditor
          item={item}
          field={field}
          getOptions={getOptions}
          getOptionColorClass={getOptionColorClass}
          onPatch={onPatch}
        />
        </>)}

        <div className="mt-2 flex items-center justify-between">
          {onDelete ? (
            <button
              type="button"
              onClick={() => { onDelete(); onClose(); }}
              className="rounded-lg border border-wedly-bd-red px-2.5 py-1 text-[12px] text-wedly-red-ink hover:bg-wedly-bg-red"
            >
              필터 삭제
            </button>
          ) : <span />}
          <button type="button" onClick={onClose} className="rounded-lg border border-wedly-bd px-2.5 py-1 text-[12px] text-wedly-t2 hover:bg-wedly-bg-gray">닫기</button>
        </div>
      </div>
    </>
  );
}

function ValueEditor({
  item, field, getOptions, getOptionColorClass, onPatch,
}: {
  item: FilterItem; field: FilterField;
  getOptions: (k: string) => string[]; getOptionColorClass?: (o: string) => string;
  onPatch: (n: Partial<FilterItem>) => void;
}) {
  const op = item.operator;
  if (!isValueNeeded(op)) return null;

  if (op === "in" || op === "not_in") {
    // '(미입력)'을 맨 앞에 — 빈 값(미입력) 항목도 포함/제외로 고를 수 있게(탭 편집창과 동일).
    const base = getOptions(field.key);
    const opts = base.includes(EMPTY_OPTION_VALUE) ? base : [EMPTY_OPTION_VALUE, ...base];
    const selected = new Set(Array.isArray(item.value) ? item.value : []);
    const emptyLabel = field.emptyOptionLabel?.trim() || EMPTY_OPTION_VALUE;
    return (
      <div className="max-h-40 overflow-y-auto rounded-lg border border-wedly-bd p-1">
        {opts.length === 0 && <div className="px-2 py-1 text-[12px] text-wedly-muted">선택지 없음</div>}
        {opts.map((o) => {
          const displayLabel = o === EMPTY_OPTION_VALUE ? emptyLabel : o;
          return (
            <label key={o} className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-[13px] hover:bg-wedly-bg-gray">
              <input
                type="checkbox"
                className="shrink-0"
                checked={selected.has(o)}
                onChange={(e) => {
                  const next = new Set(selected);
                  if (e.target.checked) next.add(o); else next.delete(o);
                  onPatch({ value: [...next] });
                }}
              />
              <span title={displayLabel} className={cn("min-w-0 truncate rounded px-1.5 py-0.5", getOptionColorClass?.(o))}>{displayLabel}</span>
            </label>
          );
        })}
      </div>
    );
  }

  if (op === "date_between") {
    const v = Array.isArray(item.value) ? item.value : ["", ""];
    // 팝오버(w-64) 폭을 넘지 않도록 시작·종료 날짜칸을 세로로 쌓는다(가로 배치 시 네이티브 날짜칸이
    // 팝오버 밖으로 삐져나오던 문제, 2026-07-09 이아영 지적 해결).
    return (
      <div className="flex flex-col gap-1">
        <input type="date" value={v[0] || ""} onChange={(e) => onPatch({ value: [e.target.value, v[1] || ""] })}
          className="w-full rounded-lg border border-wedly-bd px-2 py-1.5 text-[13px]" />
        <span className="text-center text-[11px] leading-none text-wedly-muted">~</span>
        <input type="date" value={v[1] || ""} onChange={(e) => onPatch({ value: [v[0] || "", e.target.value] })}
          className="w-full rounded-lg border border-wedly-bd px-2 py-1.5 text-[13px]" />
      </div>
    );
  }

  if (op === "on_or_before" || op === "on_or_after") {
    return (
      <input type="date" value={typeof item.value === "string" ? item.value : ""}
        onChange={(e) => onPatch({ value: e.target.value })}
        className="w-full rounded-lg border border-wedly-bd px-2 py-1.5 text-[13px]" />
    );
  }

  return (
    <input type="text" value={typeof item.value === "string" ? item.value : ""} placeholder="값 입력"
      onChange={(e) => onPatch({ value: e.target.value })}
      className="w-full rounded-lg border border-wedly-bd px-2 py-1.5 text-[13px]" />
  );
}

// ── 아이콘(선 스타일, 공용 표 톤 유지) ─────────────────────────
const I = "h-4 w-4";
function EyeIcon() { return (<svg className={I} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" strokeLinecap="round" strokeLinejoin="round" /><circle cx="12" cy="12" r="3" /></svg>); }
function EyeOffIcon() { return (<svg className={I} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 3l18 18M10.6 10.6a3 3 0 004.2 4.2M9.9 4.6A9.7 9.7 0 0112 4.5c6.5 0 10 7 10 7a17 17 0 01-3.1 4M6.1 6.1A17 17 0 002 11.5s3.5 7 10 7c1 0 2-.15 2.9-.4" strokeLinecap="round" strokeLinejoin="round" /></svg>); }
function PinIcon() { return (<svg className="h-3 w-3" viewBox="0 0 24 24" fill="currentColor"><path d="M14 4v5l3 3v2h-5v6l-1 1-1-1v-6H4v-2l3-3V4H6V2h10v2z" /></svg>); }
function ChevronIcon() { return (<svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>); }
function XIcon() { return (<svg className="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3"><path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" /></svg>); }
function PlusIcon() { return (<svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>); }
function RefreshIcon() { return (<svg className={I} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 12a9 9 0 11-3-6.7L21 8m0-5v5h-5" strokeLinecap="round" strokeLinejoin="round" /></svg>); }

export default FilterBar;
