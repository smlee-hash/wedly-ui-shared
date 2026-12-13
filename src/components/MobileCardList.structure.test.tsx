import * as React from "react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MobileCardList } from "./MobileCardList";
import type { ColumnDef } from "../types/columns";

vi.stubGlobal("React", React);

// 2026-12-14 사장님 「카드뷰에서 보이는 값들이 구조화가 너무 덜 되어 있어 가독성이 떨어진다」.
// 카드 항목은 라벨 위·값 아래의 두 칸 격자로 줄을 맞추고, 머리(상호·대표자·연락처·상태)에
// 이미 보이는 값은 항목 칸에 다시 그리지 않는다.
const columns: ColumnDef[] = [
  { key: "name", label: "상호명", type: "text" },
  { key: "rep", label: "대표자명", type: "text" },
  { key: "phone", label: "연락처", type: "text" },
  { key: "status", label: "진행상태", type: "text" },
  { key: "created", label: "등록일시", type: "text" },
  { key: "seen", label: "조회상태", type: "text" },
  { key: "memo", label: "메모", type: "text" },
] as ColumnDef[];

const row = {
  _id: "r1",
  name: "예시상사",
  rep: "홍길동",
  phone: "010-1234-5678",
  status: "방문접수",
  created: "2026.12.11 17:02",
  seen: "미조회",
  memo: "다음 주 화요일 오후에 다시 연락하기로 약속함",
};

const fn = () => {};
const base = {
  mobileViewMode: "card" as const,
  pagedData: [row],
  sortedDataLength: 1,
  allColumns: columns,
  openRow: fn,
  getConditionalFormatClass: () => null,
  getColLabel: (c: ColumnDef) => c.label,
  statusKey: "status",
  getStatusClass: () => "bg-wedly-bg-green text-wedly-green-ink",
  titleKey: "name",
  subtitleLeftKey: "rep",
  subtitleRightKey: "phone",
  error: null,
  searchQuery: "",
};

function render(extra: Record<string, unknown>) {
  return renderToStaticMarkup(createElement(MobileCardList, { ...base, ...extra } as never));
}

function fieldLabels(html: string): string[] {
  return [...html.matchAll(/data-card-label="true"[^>]*>([^<]*)</g)].map((m) => m[1]);
}

describe.each([
  ["표 셀 렌더러를 넘기는 앱", { renderFieldValue: (_c: ColumnDef, v: unknown) => createElement("span", null, String(v)) }],
  ["렌더러가 없는 앱", {}],
])("카드 항목 구조 — %s", (_name, extra) => {
  it("머리에 이미 보이는 상태·상호·대표자·연락처는 항목 칸에 다시 그리지 않는다", () => {
    const html = render({ ...extra, mobileCardFields: ["status", "name", "rep", "phone", "created", "seen"] });
    expect(fieldLabels(html)).toEqual(["등록일시", "조회상태"]);
    // 보이는 상태 글자는 머리 배지 한 번만(배지의 title 속성은 잘린 값을 보여 주는 속성이라 세지 않는다)
    expect(html.split(">방문접수<").length - 1).toBe(1);
  });

  it("항목은 두 칸 격자이고 각 칸은 라벨 위·값 아래로 놓인다", () => {
    const html = render({ ...extra, mobileCardFields: ["created", "seen"] });
    expect(html).toMatch(/data-card-fields="true"[^>]*class="[^"]*\bgrid\b[^"]*\bgrid-cols-2\b/);
    const cell = html.match(/<div[^>]*data-card-field="seen"[^>]*>(.*?)<\/div>/)?.[1] ?? "";
    expect(cell.indexOf("조회상태")).toBeGreaterThanOrEqual(0);
    expect(cell.indexOf("미조회")).toBeGreaterThan(cell.indexOf("조회상태"));
  });

  it("긴 값은 두 칸을 모두 쓴다", () => {
    const html = render({ ...extra, mobileCardFields: ["seen", "memo"] });
    expect(html).toMatch(/data-card-field="memo"[^>]*class="[^"]*\bcol-span-2\b/);
    expect(html).not.toMatch(/data-card-field="seen"[^>]*class="[^"]*\bcol-span-2\b/);
  });
});

describe("카드 머리", () => {
  it("연락처는 숫자 폭을 맞추고 눌러서 바로 전화할 수 있다", () => {
    const html = render({ mobileCardFields: [] });
    expect(html).toMatch(/<a[^>]*href="tel:01012345678"[^>]*class="[^"]*\btabular-nums\b/);
  });

  it("전화번호 꼴이 아닌 값은 링크로 만들지 않는다", () => {
    const html = render({ mobileCardFields: [], pagedData: [{ ...row, phone: "문의 바람" }] });
    expect(html).not.toContain("tel:");
    expect(html).toContain("문의 바람");
  });

  it("긴 상호도 잘리지 않고 두 줄까지 보인다", () => {
    const html = render({ mobileCardFields: [] });
    expect(html).toMatch(/class="[^"]*\bline-clamp-2\b[^"]*"[^>]*>예시상사</);
  });
});
