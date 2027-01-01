// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowData } from "../collab/collab-table-core";
import type { FieldOptionsBundle, UnifiedDetailAdapter, UnifiedDetailApi } from "./adapter-types";
import type { CustomerDetailLite } from "./lib/customer-detail";
import UnifiedDetailView from "./UnifiedDetailView";

// 차수(계약·정산·환불)를 못 읽었는데 빈 편집 화면을 열면, 거기서 저장한 한 줄이 기존 차수를 모두 덮는다.
vi.mock("../index", () => ({
  SectionAdminMenu: () => null,
  EditableTitle: () => null,
  DraggableFieldsSection: () => null,
  DEFAULT_COLUMN_TYPE_OPTIONS: [],
  getCachedCommonOverride: () => ({}),
  fetchCommonFieldsOverride: async () => ({}),
  refreshCommonFieldsOverride: async () => ({}),
  resolveCommonFieldId: () => "",
  fetchHiddenBasicColumns: async () => [],
  isBasicColumnHidden: () => false,
  subscribeHiddenBasicColumns: () => () => {},
}));
vi.mock("./editors", () => ({ EditableFieldRow: () => null, BasicScopeBadge: () => null }));
vi.mock("./BasicFilesField", () => ({ default: () => null }));
vi.mock("./HistoryPanel", () => ({ default: () => null }));
vi.mock("./SectionHistoryPanel", () => ({ default: () => null }));
vi.mock("./CommonFieldsLauncher", () => ({ CommonFieldsLauncher: () => null }));

const detail: CustomerDetailLite = {
  key: "b:1234567890",
  bizno: "1234567890",
  company: "가상 주식회사",
  ceo: "",
  phone: "",
  domainRows: [{ domain: "tax-amendment", domainLabel: "경정청구", entryId: "ta-1", status: "", row: { _id: "ta-1" } }],
};

type TierProps = { kind?: string; rawValue: unknown; onSave: (json: string) => void };
/** 차수 편집 화면 대역 — 받은 값을 글자로 보이고 누르면 저장한다. */
function TierTab({ rawValue, onSave }: TierProps) {
  return createElement("button", { "data-tier": "", onClick: () => onSave("[새 줄]") }, `차수값:${String(rawValue)}`);
}

const adapter = {
  appName: "ERP",
  ownDomain: "tax-amendment",
  ownColumns: [],
  configScope: "section-load-failure",
  domains: [
    { key: "tax-amendment", label: "경정청구", domains: ["tax-amendment"] },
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
    SectionSettlementTab: TierTab,
  },
  ownFileFields: [],
  getAllFiles: () => [],
} as Partial<UnifiedDetailAdapter> as UnifiedDetailAdapter;

const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
let container: HTMLElement;
let root: Root;
let readTier: () => unknown;
const puts: string[] = [];

beforeEach(() => {
  env.IS_REACT_ACT_ENVIRONMENT = true;
  puts.length = 0;
  vi.stubGlobal("alert", vi.fn());
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      puts.push(url);
      return reply(200, { success: true });
    }
    if (/section-store.*kind=(contract|settlement|refund)/.test(url)) return readTier();
    return reply(200, { success: true, data: null });
  }));
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, 0));
    });
  }
}
const button = (text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === text);
async function click(text: string) {
  const b = button(text);
  if (!b) throw new Error(`단추 「${text}」 없음: ${container.textContent}`);
  await act(async () => {
    b.click();
  });
  await settle();
}
const tier = () => container.querySelector<HTMLButtonElement>("[data-tier]");

async function openTier(subTab: string) {
  await act(async () => {
    root.render(
      <UnifiedDetailView
        row={{
          _id: "row-1",
          "02상호명": "가상 주식회사",
          "15사업자번호": "123-45-67890",
          "uc:cert:계약정보_차수": "옛값",
          "uc:cert:정산정보": "옛값",
          "uc:cert:환불정보_차수": "옛값",
        } as unknown as RowData}
        onClose={() => {}}
        adapter={adapter}
      />,
    );
  });
  await settle();
  await click("기업인증");
  await click(subTab);
}

describe("분야 차수 — 못 불러오면 편집을 잠근다", () => {
  const broken: Array<[string, () => unknown]> = [
    ["서버 오류(500)", () => reply(500, { success: false })],
    ["로그인 만료(401)", () => reply(401, { success: false })],
    ["success:false", () => reply(200, { success: false })],
    ["연결 끊김", () => { throw new TypeError("Failed to fetch"); }],
  ];
  for (const subTab of ["계약정보", "정산정보", "환불정보"]) {
    it.each(broken)(`${subTab} — %s 이면 안내만 보이고, 다시 불러오면 서버 값으로 연다`, async (_name, fail) => {
      readTier = fail;
      await openTier(subTab);
      expect(tier()).toBeNull();
      expect(container.querySelector('[role="alert"]')?.textContent).toContain(`${subTab}를 불러오지 못했습니다`);
      readTier = () => reply(200, { success: true, data: "서버값" });
      await click("다시 불러오기");
      expect(tier()?.textContent).toBe("차수값:서버값");
      expect(container.querySelector('[role="alert"]')).toBeNull();
    });
  }

  it("아직 저장한 적 없는 회사(data 없음)는 지금처럼 행 값으로 연다", async () => {
    readTier = () => reply(200, { success: true, data: null });
    await openTier("계약정보");
    expect(tier()?.textContent).toBe("차수값:옛값");
    await act(async () => {
      tier()!.click();
    });
    await settle();
    expect(puts).toHaveLength(1);
  });

  it("볼 권한이 없으면(403) 지금처럼 행 값을 보여 주되 저장은 보내지 않는다", async () => {
    readTier = () => reply(403, { success: false, error: "담당 컨설턴트로 배정된 회사만 볼 수 있습니다." });
    await openTier("계약정보");
    expect(tier()?.textContent).toBe("차수값:옛값");
    await act(async () => {
      tier()!.click();
    });
    await settle();
    expect(puts).toHaveLength(0);
    expect(globalThis.alert).toHaveBeenCalledWith(expect.stringContaining("고칠 권한이 없습니다"));
    expect(tier()?.textContent).toBe("차수값:옛값");
  });
});
