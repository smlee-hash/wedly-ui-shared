import * as React from "react";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { MobileCardList } from "./MobileCardList";
import { createColoredFieldRenderer } from "../collab/CollabCell";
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

  it("라벨-값은 dl·dt·dd 로 그려 화면 읽기 프로그램도 짝을 읽는다", () => {
    const html = render({ ...extra, mobileCardFields: ["created", "seen"] });
    expect(html).toMatch(/<dl[^>]*data-card-fields="true"/);
    expect(html).toMatch(/<dt[^>]*data-card-label="true"[^>]*>조회상태<\/dt><dd[^>]*>/);
  });

  it("머리가 그리지 못한 값(배열 대표자·빈 상태)은 항목 칸에서 빼지 않는다", () => {
    const html = render({
      ...extra,
      mobileCardFields: ["rep", "seen"],
      pagedData: [{ ...row, rep: ["홍길동", "김철수"] as never, status: "  " }],
    });
    expect(fieldLabels(html)).toEqual(["대표자명", "조회상태"]);
    expect(html).toContain("홍길동");
    // 빈 상태는 배지를 그리지 않는다
    expect(html).not.toContain("rounded-full px-2 py-0.5 text-xs");
  });

  it("일시는 표 칸과 같은 형식으로 줄이고, 줄인 글자 길이로 넓은 칸을 정한다", () => {
    const html = render({
      ...extra,
      allColumns: [...columns.filter((c) => c.key !== "created"), { key: "created", label: "등록일시", type: "datetime" }],
      mobileCardFields: ["created", "seen"],
      pagedData: [{ ...row, created: "2026-12-11T08:02:00.000Z" }],
    });
    expect(html).not.toMatch(/data-card-field="created"[^>]*class="[^"]*\bcol-span-2\b/);
  });

  it("공백만 있는 값은 머리에도 항목 칸에도 그리지 않는다", () => {
    const html = render({
      ...extra,
      mobileCardFields: ["status", "rep", "phone", "memo", "seen"],
      pagedData: [{ ...row, status: "  ", rep: " ", phone: "\t", memo: [" ", ""] as never }],
    });
    expect(fieldLabels(html)).toEqual(["조회상태"]);
    expect(html.split("<dd").length - 1).toBe(1);
  });

  it("사람 칸은 이메일을 뗀 이름 길이로 넓은 칸을 정한다", () => {
    const html = render({
      ...extra,
      allColumns: [...columns, { key: "owner", label: "담당자", type: "person" }],
      mobileCardFields: ["owner", "seen"],
      pagedData: [{ ...row, owner: "김혜나 <hyena.kim@wedly.kr>" }],
    });
    expect(html).not.toMatch(/data-card-field="owner"[^>]*class="[^"]*\bcol-span-2\b/);
  });
});

describe("좁은 폭(320px)의 색 배지", () => {
  const chipColumns = [
    ...columns,
    { key: "stage", label: "단계", type: "select" },
    { key: "tags", label: "분류", type: "multi_select" },
  ] as ColumnDef[];

  it("표 셀 색 배지는 칸 폭을 넘지 않고 말줄임으로 줄인다", () => {
    const html = render({
      allColumns: chipColumns,
      mobileCardFields: ["stage", "tags"],
      pagedData: [{ ...row, stage: "사업자등록증 미제출건", tags: "서류 보완 요청 받음, 재방문 일정 조율 중" }],
      renderFieldValue: createColoredFieldRenderer({}),
    });
    // 배지에는 표시가 붙고, 카드 칸이 그 배지를 칸 폭·말줄임으로 묶는다(표 화면 배지는 그대로).
    expect(html.match(/data-chip="true"/g)?.length).toBe(3);
    // 서버 그리기는 class 속 「&」 를 「&amp;」 로 적는다
    const dd = (html.match(/<dd class="([^"]*)"/)?.[1] ?? "").replace(/&amp;/g, "&");
    expect(dd.split(" ")).toEqual(
      expect.arrayContaining(["[&_[data-chip]]:max-w-full", "[&_[data-chip]]:truncate"]),
    );
    // 배지 여러 개를 감싼 줄도 칸 폭을 넘지 않는다
    expect(html).toMatch(/<span class="[^"]*\bmax-w-full\b[^"]*"><span data-chip="true"/);
  });

  it("렌더러 없는 앱의 팀장·팀원 칩 줄도 칸 폭을 넘지 않는다", () => {
    const html = render({
      allColumns: [...columns, { key: "leader", label: "팀장", type: "text" }],
      mobileCardFields: ["leader"],
      pagedData: [{ ...row, leader: "아주아주긴이름의팀장님, 김철수" }],
    });
    // 칩 하나하나가 아니라 칩들을 감싼 줄(flex-wrap)이 칸 폭을 넘지 않아야 한다
    expect(html).toMatch(/<span class="inline-flex[^"]*\bmax-w-full\b[^"]*\bflex-wrap\b/);
  });
});

describe("렌더러가 없는 앱의 값 글자", () => {
  it("일시는 2026.12.11 17:02, 사람은 이름만 보인다", () => {
    const html = render({
      allColumns: [
        ...columns.filter((c) => c.key !== "created"),
        { key: "created", label: "등록일시", type: "datetime" },
        { key: "owner", label: "담당자", type: "person" },
      ],
      mobileCardFields: ["created", "owner"],
      pagedData: [{ ...row, created: "2026-12-11T08:02:00.000Z", owner: "김혜나 <hyena.kim@wedly.kr>" }],
    });
    expect(html).toContain(">2026.12.11 17:02<");
    expect(html).toContain(">김혜나<");
    expect(html).not.toContain("hyena.kim@wedly.kr");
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
    // 띄어쓰기 없는 긴 상호도 칸 안에서 줄을 바꾼다
    expect(html).toMatch(/class="[^"]*\[overflow-wrap:anywhere\][^"]*"[^>]*>예시상사</);
  });

  it.each([
    ["02-123-4567", "tel:021234567"],
    ["1588-1234", "tel:15881234"],
    ["+82 10-1234-5678", "tel:+821012345678"],
    ["031) 123-4567", "tel:0311234567"],
    ["0507-1234-5678", "tel:050712345678"],
    ["1644 1234", "tel:16441234"],
    ["+49 1512 3456 7890", "tel:+49151234567890"],
  ])("전화번호 %s 는 눌러서 전화(%s)", (phone, href) => {
    const html = render({ mobileCardFields: [], pagedData: [{ ...row, phone }] });
    expect(html).toContain(`href="${href}"`);
  });

  it.each([
    "123-45-67890",
    "2026.12.11",
    "2026-12-11",
    "1995-05-15",
    "1899-01-01",
    "1588-12-34",
    "1700-1234",
    "010+1234-5678",
    "110111-1234567",
    "1234-5678",
  ])(
    "전화번호가 아닌 값 %s 는 링크·전화 아이콘 없이 글자만",
    (phone) => {
      const html = render({ mobileCardFields: [], pagedData: [{ ...row, phone }] });
      expect(html).not.toContain("tel:");
      expect(html).not.toContain("lucide-phone");
      expect(html).toContain(phone);
    },
  );

  it("숫자 칸 값은 대표번호 꼴이어도 링크로 만들지 않는다", () => {
    const html = render({
      mobileCardFields: [],
      allColumns: [...columns.filter((c) => c.key !== "phone"), { key: "phone", label: "금액", type: "number" }],
      pagedData: [{ ...row, phone: "15881234" }],
    });
    expect(html).not.toContain("tel:");
  });

  it("숫자로 저장된 값은 링크로 만들지 않는다", () => {
    const html = render({ mobileCardFields: [], pagedData: [{ ...row, phone: 15881234 }] });
    expect(html).not.toContain("tel:");
  });
});
