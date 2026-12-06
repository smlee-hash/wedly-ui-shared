// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowData } from "../collab/collab-table-core";
import type { FieldOptionsBundle, UnifiedDetailAdapter, UnifiedDetailApi } from "./adapter-types";
import type { CustomerDetailLite } from "./lib/customer-detail";
import UnifiedDetailView from "./UnifiedDetailView";

// NO.818 — 기본정보 탭 맨 아래(「기본정보 변경 내역」 바로 위)에 앱이 부품을 끼우는 자리(BasicInfoExtra).
// 하이브 계열(NO.663)에 이미 있는 자리를 ERP 계열에도 같은 이름·같은 뜻으로 둔다. 미제공이면 기존 동작 그대로다.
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
vi.mock("./editors", async () => {
  const { createElement } = await import("react");
  return {
    EditableFieldRow: ({ col }: { col: { key: string } }) => createElement("div", { "data-probe-row": col.key }),
    BasicScopeBadge: () => null,
  };
});
vi.mock("./BasicFilesField", () => ({ default: () => null }));
vi.mock("./HistoryPanel", () => ({ default: () => null }));
vi.mock("./SectionHistoryPanel", () => ({ default: () => null }));
vi.mock("./CommonFieldsLauncher", () => ({ CommonFieldsLauncher: () => null }));

const ROW_ID = "row-1";
/** 앱이 끼우는 부품 대신 — 받은 행의 _id 만 표시 속성으로 남긴다 */
const Extra = ({ row }: { row: Record<string, unknown> }) => <span data-basic-extra={String(row._id)} />;

const detail = (): CustomerDetailLite => ({
  key: `i:tax-amendment:${ROW_ID}`,
  bizno: "",
  company: "가상 주식회사",
  ceo: "가상 대표",
  phone: "",
  domainRows: [],
});

function TopExtra({ row }: { row: Record<string, unknown> }) {
  return <div data-basic-top-extra={String(row._id ?? "")}>상단 추가 부품</div>;
}

function buildAdapter(withExtra: boolean, withTopExtra = false): UnifiedDetailAdapter {
  const api: Partial<UnifiedDetailApi> = {
    loadDomainRows: async () => detail(),
    getCachedDomainRows: () => null,
    loadTabConfig: async () => ({ data: {} }),
    saveTabConfig: async () => {},
    loadColumnConfig: async () => ({ data: {} }),
    saveColumnConfig: async () => {},
    loadManagers: async () => [],
    saveOwnField: async () => {},
  };
  const adapter: Partial<UnifiedDetailAdapter> = {
    appName: "ERP",
    ownDomain: "tax-amendment",
    ownColumns: [],
    configScope: "unified-collab",
    domains: [],
    api: api as UnifiedDetailApi,
    fieldOptions: {} as FieldOptionsBundle,
    components: {
      SettlementInfoTab: () => null,
      MeetingsTab: () => null,
      ErpFilesPanel: () => null,
      SectionSettlementTab: () => null,
      ...(withTopExtra ? { BasicInfoTopExtra: TopExtra } : {}),
      ...(withExtra ? { BasicInfoExtra: Extra } : {}),
    },
    ownFileFields: [],
    getAllFiles: () => [],
  };
  return adapter as UnifiedDetailAdapter;
}

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
let savedMatchMedia: PropertyDescriptor | undefined;
let savedActEnv: boolean | undefined;
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mountView(withExtra: boolean, isNew = false, withTopExtra = false) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  const row = { _id: ROW_ID, "02상호명": "가상 주식회사", "03대표자명": "가상 대표" } as unknown as RowData;
  await act(async () => {
    root.render(<UnifiedDetailView row={row} onClose={() => {}} adapter={buildAdapter(withExtra, withTopExtra)} isNew={isNew} layout="compact" />);
  });
  await settle();
  return container;
}

/** 「기본정보 변경 내역」 제목 글자를 가진 요소 — 기본정보 탭이 그려졌다는 증거 */
function logTitle(container: HTMLElement): Element {
  const found = [...container.querySelectorAll("span")].filter((s) => s.textContent === "기본정보 변경 내역");
  expect(found.length, "기본정보 변경 내역 제목").toBe(1);
  return found[0];
}

beforeEach(() => {
  savedMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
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
  vi.unstubAllGlobals();
  if (savedMatchMedia) Object.defineProperty(window, "matchMedia", savedMatchMedia);
  else delete (window as { matchMedia?: unknown }).matchMedia;
  actEnv.IS_REACT_ACT_ENVIRONMENT = savedActEnv;
});

describe("UnifiedDetailView — 기본정보 추가 부품 자리(BasicInfoExtra)", () => {
  it("어댑터가 주면 열린 행을 받아 「기본정보 변경 내역」 바로 위에 한 번 그린다", async () => {
    const container = await mountView(true);
    const found = container.querySelectorAll(`[data-basic-extra="${ROW_ID}"]`);
    expect(found.length).toBe(1);
    expect(found[0].compareDocumentPosition(logTitle(container)) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("안 주면 아무것도 안 그리고 기본정보는 그대로 그려진다", async () => {
    const container = await mountView(false);
    expect(container.querySelectorAll("[data-basic-extra]").length).toBe(0);
    logTitle(container);
  });

  it("새 업체 등록(isNew)이면 줘도 안 그린다", async () => {
    const container = await mountView(true, true, true);
    logTitle(container);
    expect(container.querySelectorAll("[data-basic-extra]").length).toBe(0);
    expect(container.querySelectorAll("[data-basic-top-extra]").length).toBe(0);
  });

  it("BasicInfoTopExtra 를 주면 기본정보 상단(BasicInfoExtra 및 변경 내역보다 앞)에 한 번 그린다", async () => {
    const container = await mountView(true, false, true);
    const top = container.querySelectorAll(`[data-basic-top-extra="${ROW_ID}"]`);
    const bottom = container.querySelectorAll(`[data-basic-extra="${ROW_ID}"]`);
    expect(top.length).toBe(1);
    expect(bottom.length).toBe(1);
    expect(top[0].compareDocumentPosition(bottom[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(top[0].compareDocumentPosition(logTitle(container)) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
});
