// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowData } from "../collab/collab-table-core";
import type { FieldOptionsBundle, UnifiedDetailAdapter, UnifiedDetailApi } from "./adapter-types";
import type { CustomerDetailLite } from "./lib/customer-detail";
import UnifiedDetailView, { filterRightSubTabs, groupHiddenSubTabs } from "./UnifiedDetailView";

// 분야(그룹)별 하위 탭 숨김(adapter.hiddenSubTabsByGroup) — ERP 가 고용지원금(노무, "labor-subsidy")의 「계약정보」를 가리는 데 쓴다.
//  - 3분할(넓은 화면 + 가운데 고정 조각) 오른쪽 줄과 좁은(compact) 화면 탭 줄 모두에서 그 분야에서만 단추가 사라진다.
//  - 숨긴 탭이 열려 있던 상태면 남은 첫 탭(3분할은 「정산정보」)으로 옮겨 간다. 값·자료는 건드리지 않는다.
//  - 옵션을 안 넘기면(하이브·일루아) 지금과 완전히 같다.
// 진짜 UnifiedDetailView 를 쓰고, 이 시험과 무관한 곁가지(배럴 ../index, 히스토리 패널, 값 입력기, 파일 칸)만 비운다.
vi.mock("../index", async () => {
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
const LABOR = "labor-subsidy"; // 노무(고용지원금)
const CERT = "cert"; // 기업인증 — 숨김이 없는 다른 분야

function CenterStub() {
  return <div data-center-stub="" />;
}

// 정산·계약 카드 탐침 — 지금 본문이 어느 종류(kind)·분야(section)를 그리는지 표식으로 남긴다.
function SettlementProbe({ section, kind }: { section?: string; kind?: string }) {
  return <div data-probe-section={section ?? ""} data-probe-kind={kind ?? "settlement"} />;
}

function detailOf(): CustomerDetailLite {
  return {
    key: "i:tax-amendment:row-1",
    bizno: "",
    company: "가상 주식회사",
    ceo: "가상 대표",
    phone: "",
    domainRows: [{ domain: OWN_DOMAIN, domainLabel: "경정청구", entryId: "ta-1", row: { _id: "ta-1" } }],
  };
}

function makeRow(): RowData {
  return { _id: "row-1", "02상호명": "가상 주식회사", "03대표자명": "가상 대표" } as unknown as RowData;
}

type SubTabKey = "contract" | "settlement" | "refund" | "meetings";
type AdapterOpts = { hidden?: Record<string, ReadonlyArray<SubTabKey>> };

function buildAdapter(opts: AdapterOpts = {}): UnifiedDetailAdapter {
  const components: UnifiedDetailAdapter["components"] = {
    SettlementInfoTab: () => null,
    MeetingsTab: () => null,
    ErpFilesPanel: () => null,
    SectionSettlementTab: SettlementProbe,
    wideCenterPanel: CenterStub,
  };
  const adapter: Partial<UnifiedDetailAdapter> = {
    appName: "ERP",
    ownDomain: OWN_DOMAIN,
    ownColumns: [],
    configScope: "group-hidden-subtabs",
    domains: [],
    api: {
      loadDomainRows: async () => detailOf(),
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
    sectionSettlementBase: "synthetic://section-settlement",
    components,
    ownFileFields: [],
    getAllFiles: () => [],
    ...(opts.hidden ? { hiddenSubTabsByGroup: opts.hidden } : {}),
  };
  return adapter as UnifiedDetailAdapter;
}

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
let savedMatchMedia: PropertyDescriptor | undefined;
let savedActEnv: boolean | undefined;
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };

function setViewport(desktop: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: desktop,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => (url === "/api/auth/me" ? { role: "USER" } : { success: true, data: {} }),
    })),
  );
}

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function click(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
  await settle();
}

// 분야 그룹 키 → 위 탭 단추 글자. 이 줄의 UnifiedDetailView 는 initialTab 을 받지 않아(main 에만 있음)
// 열고 나서 그 분야 단추를 눌러 옮긴다.
const GROUP_LABEL: Record<string, string> = { [LABOR]: "노무", [CERT]: "기업인증" };

async function mountView(adapter: UnifiedDetailAdapter, opts: { layout: "wide" | "compact"; initialTab: string }) {
  setViewport(true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  await act(async () => {
    root.render(<UnifiedDetailView row={makeRow()} onClose={() => {}} adapter={adapter} layout={opts.layout} />);
  });
  await settle();
  await click(only(container, GROUP_LABEL[opts.initialTab]));
  return container;
}

const buttonsByText = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll("button")).filter((b) => b.textContent === text);

function only(container: HTMLElement, text: string): HTMLButtonElement {
  const found = buttonsByText(container, text);
  if (found.length !== 1) throw new Error(`「${text}」 단추가 ${found.length}개 — 화면 구성이 바뀌었는지 확인`);
  return found[0];
}

/** 3분할 오른쪽 한 줄(히스토리 · 하위 탭들 · 파일)의 단추 글자. 줄은 「히스토리」와 「파일」 단추를 함께 가진 부모다. */
function rightRow(container: HTMLElement): HTMLButtonElement[] {
  const rows = buttonsByText(container, "파일")
    .map((b) => b.parentElement)
    .filter((p): p is HTMLElement => p !== null && Array.from(p.children).some((c) => c.textContent === "히스토리"));
  if (rows.length !== 1) throw new Error(`오른쪽 한 줄이 ${rows.length}개 — 화면 구성이 바뀌었는지 확인`);
  return Array.from(rows[0].children).filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement);
}
const rightLabels = (container: HTMLElement) => rightRow(container).map((b) => b.textContent ?? "");
function rightButton(container: HTMLElement, text: string): HTMLButtonElement {
  const found = rightRow(container).filter((b) => b.textContent === text);
  if (found.length !== 1) throw new Error(`오른쪽 줄 「${text}」 단추가 ${found.length}개 — 화면 구성이 바뀌었는지 확인`);
  return found[0];
}
const ACTIVE = "bg-wedly-bg-blue";
const activeRightLabels = (container: HTMLElement) =>
  rightRow(container)
    .filter((b) => b.className.includes(ACTIVE))
    .map((b) => b.textContent ?? "");

/** 지금 본문이 그리는 정산·계약 카드의 종류들. */
const probeKinds = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("[data-probe-kind]")).map((el) => el.getAttribute("data-probe-kind"));

beforeEach(() => {
  savedMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  stubFetch();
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

const LABOR_HIDES_CONTRACT = { [LABOR]: ["contract"] as const };

describe("UnifiedDetailView — 분야별 하위 탭 숨김(3분할, 넓은 화면)", () => {
  it("a. 노무 분야 오른쪽 줄에 「계약정보」가 없고 「정산정보」 등은 있다 — 정보 칸은 「정산정보」로 열린다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_CONTRACT }), { layout: "wide", initialTab: LABOR });

    expect(rightLabels(c)).toEqual(["히스토리", "정산정보", "환불정보", "미팅정보", "파일"]);
    expect(buttonsByText(c, "계약정보")).toHaveLength(0); // 가려진 패널 안 탭 줄에도 없다
    expect(activeRightLabels(c)).toEqual(["정산정보"]);
    // 본문도 정산 카드 한 장 — 계약 카드는 그려지지 않는다.
    expect(probeKinds(c)).toEqual(["settlement"]);
  });

  it("a2. 다른 분야에서 「계약정보」가 열린 채 노무로 옮겨 가도 「정산정보」로 옮겨 간다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_CONTRACT }), { layout: "wide", initialTab: CERT });
    expect(activeRightLabels(c)).toEqual(["계약정보"]);
    expect(probeKinds(c)).toEqual(["contract"]);

    await click(only(c, "노무"));

    expect(rightLabels(c)).not.toContain("계약정보");
    expect(activeRightLabels(c)).toEqual(["정산정보"]);
    expect(probeKinds(c)).toEqual(["settlement"]);
  });

  it("b. 같은 어댑터의 다른 분야(기업인증)에는 「계약정보」가 그대로 있고 처음 탭도 「계약정보」다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_CONTRACT }), { layout: "wide", initialTab: CERT });

    expect(rightLabels(c)).toEqual(["히스토리", "계약정보", "정산정보", "환불정보", "미팅정보", "파일"]);
    expect(activeRightLabels(c)).toEqual(["계약정보"]);
    expect(probeKinds(c)).toEqual(["contract"]);
  });

  it("d. 옵션 미지정이면 노무에도 「계약정보」가 있고 처음 탭도 「계약정보」다(기존 동작)", async () => {
    const c = await mountView(buildAdapter(), { layout: "wide", initialTab: LABOR });

    expect(rightLabels(c)).toEqual(["히스토리", "계약정보", "정산정보", "환불정보", "미팅정보", "파일"]);
    expect(activeRightLabels(c)).toEqual(["계약정보"]);
    expect(probeKinds(c)).toEqual(["contract"]);
  });

  it("d2. 빈 목록이거나 다른 분야만 적은 옵션이면 노무는 옵션 미지정과 같다", async () => {
    const c = await mountView(buildAdapter({ hidden: { [LABOR]: [], [CERT]: ["refund"] } }), { layout: "wide", initialTab: LABOR });

    expect(rightLabels(c)).toEqual(["히스토리", "계약정보", "정산정보", "환불정보", "미팅정보", "파일"]);
    expect(activeRightLabels(c)).toEqual(["계약정보"]);
  });
});

describe("UnifiedDetailView — 분야별 하위 탭 숨김(좁은 화면, compact)", () => {
  it("c. 노무 탭 줄에 「계약정보」가 없고 「정산정보」는 있다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_CONTRACT }), { layout: "compact", initialTab: LABOR });

    expect(buttonsByText(c, "계약정보")).toHaveLength(0);
    expect(buttonsByText(c, "히스토리")).toHaveLength(1);
    expect(buttonsByText(c, "정산정보")).toHaveLength(1);
    expect(buttonsByText(c, "환불정보")).toHaveLength(1);
    expect(buttonsByText(c, "미팅정보")).toHaveLength(1);
  });

  it("c2. 다른 분야(기업인증)에서는 「계약정보」가 그대로 있다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_CONTRACT }), { layout: "compact", initialTab: CERT });

    expect(buttonsByText(c, "계약정보")).toHaveLength(1);
  });

  it("c3. 다른 분야에서 「계약정보」를 열어 둔 채 노무로 옮겨 가면 계약 카드를 그리지 않는다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_CONTRACT }), { layout: "compact", initialTab: CERT });
    await click(only(c, "계약정보"));
    expect(probeKinds(c)).toEqual(["contract"]);

    await click(only(c, "노무"));

    expect(buttonsByText(c, "계약정보")).toHaveLength(0);
    expect(probeKinds(c)).not.toContain("contract");
  });

  it("d3. 옵션 미지정이면 노무 탭 줄에도 「계약정보」가 있다(기존 동작)", async () => {
    const c = await mountView(buildAdapter(), { layout: "compact", initialTab: LABOR });

    expect(buttonsByText(c, "계약정보")).toHaveLength(1);
  });
});

// 일루아(컨설턴트 앱) 줄 — NO.771 12/14 이아영: 고용지원금은 환불이 생기지 않아 「환불정보」만 숨긴다(계약정보는 그대로).
const LABOR_HIDES_REFUND = { [LABOR]: ["refund"] as const };

describe("UnifiedDetailView — 분야별 하위 탭 숨김: 「환불정보」만(일루아 고용지원금)", () => {
  it("f. 넓은 화면: 노무 오른쪽 줄에 「환불정보」만 없고 「계약정보」로 열린다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_REFUND }), { layout: "wide", initialTab: LABOR });

    expect(rightLabels(c)).toEqual(["히스토리", "계약정보", "정산정보", "미팅정보", "파일"]);
    expect(buttonsByText(c, "환불정보")).toHaveLength(0); // 가려진 패널 안 탭 줄에도 없다
    expect(activeRightLabels(c)).toEqual(["계약정보"]);
    expect(probeKinds(c)).toEqual(["contract"]);
  });

  it("f2. 넓은 화면: 다른 분야에서 「환불정보」를 연 채 노무로 옮기면 첫 탭(「계약정보」)으로 옮겨 가고 환불 카드는 그리지 않는다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_REFUND }), { layout: "wide", initialTab: CERT });
    // 넓은 화면은 가려진 패널 안 탭 줄(hidden)에도 같은 글자 단추가 있어 오른쪽 줄 안에서만 찾는다.
    await click(rightButton(c, "환불정보"));
    expect(activeRightLabels(c)).toEqual(["환불정보"]);
    expect(probeKinds(c)).toEqual(["refund"]);

    await click(only(c, "노무"));

    expect(rightLabels(c)).not.toContain("환불정보");
    expect(activeRightLabels(c)).toEqual(["계약정보"]);
    expect(probeKinds(c)).toEqual(["contract"]);
  });

  it("f3. 좁은 화면: 노무 탭 줄에 「환불정보」가 없고, 다른 분야에서 「환불정보」를 열어 둔 채 옮겨도 환불 카드를 그리지 않는다", async () => {
    const c = await mountView(buildAdapter({ hidden: LABOR_HIDES_REFUND }), { layout: "compact", initialTab: CERT });
    expect(buttonsByText(c, "환불정보")).toHaveLength(1);
    await click(only(c, "환불정보"));
    expect(probeKinds(c)).toEqual(["refund"]);

    await click(only(c, "노무"));

    expect(buttonsByText(c, "환불정보")).toHaveLength(0);
    expect(buttonsByText(c, "계약정보")).toHaveLength(1);
    expect(probeKinds(c)).not.toContain("refund");
  });
});

describe("groupHiddenSubTabs · filterRightSubTabs (순수 함수)", () => {
  it("e. 미지정·빈 값·없는 분야·분야 키 없음이면 빈 목록", () => {
    expect(groupHiddenSubTabs({}, LABOR)).toEqual([]);
    expect(groupHiddenSubTabs({ hiddenSubTabsByGroup: {} }, LABOR)).toEqual([]);
    expect(groupHiddenSubTabs({ hiddenSubTabsByGroup: { [LABOR]: [] } }, LABOR)).toEqual([]);
    expect(groupHiddenSubTabs({ hiddenSubTabsByGroup: LABOR_HIDES_CONTRACT }, CERT)).toEqual([]);
    expect(groupHiddenSubTabs({ hiddenSubTabsByGroup: LABOR_HIDES_CONTRACT }, undefined)).toEqual([]);
    expect(groupHiddenSubTabs({ hiddenSubTabsByGroup: LABOR_HIDES_CONTRACT }, null)).toEqual([]);
  });

  it("e. 그 분야에 적은 키만 돌려주고, 어댑터 값을 고치지 않게 복사본을 준다", () => {
    const adapter = { hiddenSubTabsByGroup: { [LABOR]: ["contract", "refund"] as const } };
    const got = groupHiddenSubTabs(adapter, LABOR);
    expect(got).toEqual(["contract", "refund"]);
    got.push("meetings");
    expect(adapter.hiddenSubTabsByGroup[LABOR]).toEqual(["contract", "refund"]);
  });

  it("e. filterRightSubTabs — 숨길 것이 없으면 같은 목록 그대로, 있으면 그 키만 뺀다", () => {
    const tabs = [
      { key: "contract", label: "계약정보" },
      { key: "settlement", label: "정산정보" },
    ] as const;
    expect(filterRightSubTabs(tabs, [])).toBe(tabs);
    expect(filterRightSubTabs(tabs, ["contract"]).map((t) => t.key)).toEqual(["settlement"]);
    expect(filterRightSubTabs(tabs, ["history", "files"]).map((t) => t.key)).toEqual(["contract", "settlement"]);
    expect(filterRightSubTabs(tabs, ["contract", "settlement"])).toEqual([]);
  });
});
