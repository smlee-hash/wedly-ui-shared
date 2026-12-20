// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowData } from "../collab/collab-table-core";
import type { FieldOptionsBundle, UnifiedDetailAdapter, UnifiedDetailApi } from "./adapter-types";
import type { CustomerDetailLite, DomainRowLite } from "./lib/customer-detail";
import UnifiedDetailView from "./UnifiedDetailView";

// 42c7 이아영 12/15 — 분야 탭 점은 그 분야 계약·정산·환불 차수에 값이 있을 때만 색(서버가 dotStatus 로 알림).
// (주)휴맥: 경정청구 계약이 없는데 진행상태 「계약완료(정책), 환급금X」 때문에 경정청구 탭 점이 초록이었다.
// 점만 회색이 되고, 전체 영역 현황의 진행상태 글자는 그대로 보여야 한다.
vi.mock("../index", async () => {
  const { createElement } = await import("react");
  const override = {};
  const hiddenColumns: string[] = [];
  return {
    SectionAdminMenu: () => null,
    EditableTitle: () => createElement("span", null, "상호명"),
    DraggableFieldsSection: () => null,
    DEFAULT_COLUMN_TYPE_OPTIONS: [],
    getCachedCommonOverride: () => override,
    fetchCommonFieldsOverride: async () => override,
    refreshCommonFieldsOverride: async () => override,
    resolveCommonFieldId: () => "",
    fetchHiddenBasicColumns: async () => hiddenColumns,
    isBasicColumnHidden: () => false,
    subscribeHiddenBasicColumns: () => () => {},
  };
});
vi.mock("./editors", () => ({ EditableFieldRow: () => null, BasicScopeBadge: () => null }));
vi.mock("./BasicFilesField", () => ({ default: () => null }));
vi.mock("./HistoryPanel", () => ({ default: () => null }));
vi.mock("./SectionHistoryPanel", () => ({ default: () => null }));
vi.mock("./CommonFieldsLauncher", () => ({ CommonFieldsLauncher: () => null }));

const OWN_DOMAIN = "tax-amendment";

function detailOf(rows: DomainRowLite[]): CustomerDetailLite {
  return { key: "b:1234567890", bizno: "1234567890", company: "가상 주식회사", ceo: "가상 대표", phone: "", domainRows: rows };
}

function buildAdapter(detail: CustomerDetailLite): UnifiedDetailAdapter {
  const adapter: Partial<UnifiedDetailAdapter> = {
    appName: "ERP",
    ownDomain: OWN_DOMAIN,
    ownColumns: [],
    configScope: "tab-dot",
    domains: [
      { key: OWN_DOMAIN, label: "경정청구", domains: [OWN_DOMAIN] },
      { key: "government-subsidy", label: "정부지원금", domains: ["policy-fund", "government-subsidy"] },
      { key: "cert", label: "기업인증", domains: ["cert"] },
    ],
    api: {
      loadDomainRows: async () => detail,
      getCachedDomainRows: () => null,
      loadTabConfig: async () => ({ data: {} }),
      saveTabConfig: async () => {},
      loadColumnConfig: async () => ({ data: {} }),
      saveColumnConfig: async () => {},
      loadManagers: async () => [],
      loadBasicStore: async () => null,
      saveOwnField: async () => {},
    } as Partial<UnifiedDetailApi> as UnifiedDetailApi,
    fieldOptions: {} as FieldOptionsBundle,
    ownTieredFieldsPath: () => "synthetic://contract-fields",
    components: {
      SettlementInfoTab: () => null,
      MeetingsTab: () => null,
      ErpFilesPanel: () => null,
      SectionSettlementTab: () => null,
    },
    ownFileFields: [],
    getAllFiles: () => [],
  };
  return adapter as UnifiedDetailAdapter;
}

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
let savedActEnv: boolean | undefined;
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mountView(rows: DomainRowLite[]) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(
      <UnifiedDetailView
        row={{ _id: "row-1", "02상호명": "가상 주식회사" } as unknown as RowData}
        onClose={() => {}}
        adapter={buildAdapter(detailOf(rows))}
      />,
    );
  });
  await settle();
  return container;
}

/** 윗줄 분야 탭 단추의 점 색 클래스. */
function tabDotClass(c: HTMLElement, label: string): string {
  const btn = Array.from(c.querySelectorAll("button")).find((b) => b.textContent?.trim() === label);
  if (!btn) throw new Error(`탭 단추 「${label}」 없음`);
  const dot = btn.querySelector("span.rounded-full");
  if (!dot) throw new Error(`탭 「${label}」 점 없음`);
  return dot.className;
}

/** 윗줄 분야 탭 점에 마우스를 올렸을 때 보이는 글자(title). */
function tabDotTitle(c: HTMLElement, label: string): string | null {
  const btn = Array.from(c.querySelectorAll("button")).find((b) => b.textContent?.trim() === label);
  return btn?.querySelector("span.rounded-full")?.getAttribute("title") ?? null;
}

/** 전체 영역 현황 표의 한 줄(영역 이름으로 찾음). */
function summaryRow(c: HTMLElement, label: string): HTMLTableRowElement {
  const tr = Array.from(c.querySelectorAll("tbody tr")).find((r) => r.querySelector("td")?.textContent?.trim() === label);
  if (!tr) throw new Error(`현황 줄 「${label}」 없음`);
  return tr as HTMLTableRowElement;
}

beforeEach(() => {
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: {} }) })),
  );
});

afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  actEnv.IS_REACT_ACT_ENVIRONMENT = savedActEnv;
});

describe("UnifiedDetailView — 분야 탭 점은 차수 값이 있을 때만 색(dotStatus, 42c7 12/15)", () => {
  const humac: DomainRowLite[] = [
    // 경정청구: 진행상태 글자는 있으나 계약·정산·환불 차수가 비어 서버가 점을 회색으로 보냄
    { domain: OWN_DOMAIN, domainLabel: "경정청구", entryId: "ta-1", status: "계약완료(정책), 환급금X", dotStatus: null, row: { _id: "ta-1" } },
    // 정부지원금: 차수 값이 있어 서버가 진행상태를 그대로 점 글자로 보냄
    { domain: "government-subsidy", domainLabel: "정부지원금", entryId: "gov-1", status: "계약완료", dotStatus: "계약완료", row: { _id: "gov-1" } },
    // 기업인증: 진행상태는 비었지만 차수 값이 있어 서버가 만든 글자로 칠함
    { domain: "cert", domainLabel: "기업인증", entryId: "cert-1", status: "", dotStatus: "계약 진행", row: { _id: "cert-1" } },
  ];

  it("탭 점: 차수 빈 경정청구는 회색, 값 있는 정부지원금은 초록, 진행상태 빈 기업인증은 서버 글자로 파랑", async () => {
    const c = await mountView(humac);
    expect(tabDotClass(c, "경정청구")).toContain("bg-wedly-bd");
    expect(tabDotClass(c, "경정청구")).not.toContain("bg-wedly-green");
    expect(tabDotClass(c, "정부지원금")).toContain("bg-wedly-green");
    expect(tabDotClass(c, "기업인증")).toContain("bg-wedly-accent");
  });

  it("점에 마우스를 올리면 점 색과 상관없이 진행상태 글자를 보여 준다", async () => {
    const c = await mountView(humac);
    expect(tabDotTitle(c, "경정청구")).toBe("계약완료(정책), 환급금X");
    expect(tabDotTitle(c, "기업인증")).toBeNull(); // 진행상태가 비면 글자도 없다(서버가 만든 점 글자를 띄우지 않는다)
    expect(summaryRow(c, "경정청구").querySelector("span.rounded-full")?.getAttribute("title")).toBe("계약완료(정책), 환급금X");
  });

  it("전체 영역 현황: 점은 회색이어도 진행상태 글자는 그대로 보인다", async () => {
    const c = await mountView(humac);
    const tr = summaryRow(c, "경정청구");
    expect(tr.querySelector("span.rounded-full")?.className).toContain("bg-wedly-bd");
    expect(tr.textContent).toContain("계약완료(정책), 환급금X");
  });

  it("dotStatus 를 안 보내는 옛 서버면 지금처럼 진행상태로 칠한다", async () => {
    const legacy: DomainRowLite[] = [
      { domain: OWN_DOMAIN, domainLabel: "경정청구", entryId: "ta-1", status: "계약완료(정책), 환급금X", row: { _id: "ta-1" } },
    ];
    const c = await mountView(legacy);
    expect(tabDotClass(c, "경정청구")).toContain("bg-wedly-green");
  });
});
