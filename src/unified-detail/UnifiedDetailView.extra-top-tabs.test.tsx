// @vitest-environment jsdom
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowData } from "../collab/collab-table-core";
import type { ExtraTopTab, ExtraTopTabProps, FieldOptionsBundle, UnifiedDetailAdapter, UnifiedDetailApi } from "./adapter-types";
import type { CustomerDetailLite } from "./lib/customer-detail";
import { DOMAIN_GROUPS } from "./lib/domain-config";
import UnifiedDetailView from "./UnifiedDetailView";

// 하이브 갈래 상세창 — 앱이 더하는 「추가 위쪽 탭」(adapter.components.extraTopTabs).
//  - 위 줄의 분야 알약들 뒤(「＋ 새 분야」 앞)에 붙는다. placement 값과 상관없이 늘 분야 뒤다.
//  - 눌렀을 때만 그 내용을 그리고, 켜진 동안 본문은 그것뿐이다(ModalSubHeader·분야 본문·오류 상자 없음).
//  - 넘기지 않은 앱은 예전 그대로다. 새로 등록 화면에는 붙지 않는다.
// 진짜 UnifiedDetailView 를 쓰고, 이 시험과 무관한 곁가지만 비운다.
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
vi.mock("./NewEntryReportUpload", () => ({ default: () => null }));
vi.mock("./HistoryPanel", () => ({ default: () => null }));
vi.mock("./SectionHistoryPanel", () => ({ default: () => null }));
vi.mock("./CommonFieldsLauncher", () => ({ CommonFieldsLauncher: () => null }));
vi.mock("./UnifiedHistoryTab", async () => {
  const { createElement } = await import("react");
  return { UnifiedHistoryTab: () => createElement("div", { "data-fake-history": "" }) };
});
vi.mock("./lib/comment-history-adapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/comment-history-adapter")>();
  return { ...actual, getAuthUserName: async () => "테스터" };
});

const EXTRA_LABEL = "기장";
const GROUP_LABELS = DOMAIN_GROUPS.map((g) => g.label);
const LOAD_ERROR = "정보를 불러오지 못했습니다. 다시 시도해 주세요.";

// 추가 탭 내용 탐침 — 그려진 횟수와 마지막으로 받은 props 를 남긴다.
const probe: { mounts: number; unmounts: number; last: ExtraTopTabProps | null } = { mounts: 0, unmounts: 0, last: null };
function Probe(props: ExtraTopTabProps) {
  useEffect(() => {
    probe.last = props;
  });
  useEffect(() => {
    probe.mounts += 1;
    return () => {
      probe.unmounts += 1;
    };
  }, []);
  return <div data-extra-probe="">{`탐침 ${props.entryId}`}</div>;
}
const EXTRA: ExtraTopTab = { key: "bookkeeping", label: EXTRA_LABEL, Component: Probe, placement: "afterDomains" };
const PLAIN: ExtraTopTab = { key: "memo", label: "메모장", Component: () => null };

function SubHeaderProbe() {
  return <div data-sub-header="" />;
}
function SectionProbe() {
  return <div data-section-probe="" />;
}

function detailOf(): CustomerDetailLite {
  return {
    key: "i:tax-amendment:row-1",
    bizno: "",
    company: "가상 주식회사",
    ceo: "가상 대표",
    phone: "",
    domainRows: [{ domain: "tax-amendment", domainLabel: "경정청구", entryId: "row-1", row: { _id: "row-1" } }],
  };
}

function makeRow(id = "row-1"): RowData {
  return { _id: id, "02상호명": "가상 주식회사", "03대표자명": "가상 대표" } as unknown as RowData;
}

type AdapterOpts = {
  tabs?: ExtraTopTab[];
  unified?: boolean;
  /** 저장된 탭 설정(관리자가 숨긴 분야 등). */
  tabConfig?: Record<string, unknown>;
  loadDomainRows?: () => Promise<CustomerDetailLite>;
};

function buildAdapter(opts: AdapterOpts = {}): UnifiedDetailAdapter {
  const api: Partial<UnifiedDetailApi> = {
    loadDomainRows: opts.loadDomainRows ?? (async () => detailOf()),
    getCachedDomainRows: () => null,
    loadTabConfig: async () => ({ success: true, data: opts.tabConfig ?? {} }),
    saveTabConfig: async () => {},
    loadColumnConfig: async () => ({ data: {} }),
    saveColumnConfig: async () => {},
    loadManagers: async () => [],
    saveOwnField: async () => {},
  };
  const adapter: Partial<UnifiedDetailAdapter> = {
    appName: "HIVE",
    ownDomain: "tax-amendment",
    ownColumns: [],
    configScope: "unified-collab",
    domains: [],
    api: api as UnifiedDetailApi,
    fieldOptions: {} as FieldOptionsBundle,
    ownTieredFieldsPath: () => "/api/test/tiered",
    sectionSettlementBase: "/api/test/section-settlement",
    components: {
      SettlementInfoTab: () => null,
      MeetingsTab: () => null,
      ErpFilesPanel: () => null,
      SectionSettlementTab: () => null,
      ModalSubHeader: SubHeaderProbe,
      sectionPanels: { "government-subsidy": SectionProbe },
      ...(opts.unified ? { unifiedHistory: {} } : {}),
      ...(opts.tabs ? { extraTopTabs: opts.tabs } : {}),
    } as UnifiedDetailAdapter["components"],
    ownFileFields: [],
    getAllFiles: () => [],
  };
  return adapter as UnifiedDetailAdapter;
}

const mounted: Array<{ root: Root; container: HTMLElement }> = [];
let savedMatchMedia: PropertyDescriptor | undefined;
let savedActEnv: boolean | undefined;
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const role = { current: "USER" };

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

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function mountView(adapter: UnifiedDetailAdapter, opts: { isNew?: boolean; admin?: boolean } = {}) {
  setViewport(true);
  role.current = opts.admin ? "ADMIN" : "USER";
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  const row = makeRow();
  const view = (a: UnifiedDetailAdapter, r: RowData) => (
    <UnifiedDetailView row={r} onClose={() => {}} adapter={a} isNew={opts.isNew} />
  );
  await act(async () => {
    root.render(view(adapter, row));
  });
  await settle();
  return {
    container,
    row,
    /** 같은 상세창에 다른 어댑터·row 를 다시 넘긴다. */
    async rerender(a: UnifiedDetailAdapter, r: RowData = row) {
      await act(async () => {
        root.render(view(a, r));
      });
      await settle();
    },
  };
}

async function click(el: Element | undefined | null) {
  if (!el) throw new Error("누를 단추를 찾지 못했습니다");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

const buttonsByText = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll("button")).filter((b) => (b.textContent ?? "").trim() === text);
const buttonByText = (container: HTMLElement, text: string) => buttonsByText(container, text)[0];
/** 위 줄의 단추·구분 표식을 차례로 적은 목록. */
const topBarOrder = (container: HTMLElement) =>
  Array.from(buttonByText(container, "기본정보")?.parentElement?.children ?? []).map((el) =>
    el.tagName === "SPAN" ? `span:${el.getAttribute("title")}` : (el.textContent ?? "").trim(),
  );
const isActive = (el: Element | undefined) => (el?.className ?? "").includes("bg-wedly-bg-blue");
const probeNodes = (container: HTMLElement) => container.querySelectorAll("[data-extra-probe]");
const subHeaders = (container: HTMLElement) => container.querySelectorAll("[data-sub-header]");
const sectionNodes = (container: HTMLElement) => container.querySelectorAll("[data-section-probe]");

beforeEach(() => {
  savedMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  probe.mounts = 0;
  probe.unmounts = 0;
  probe.last = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => (String(url).includes("/api/auth/me") ? { role: role.current } : { success: true, data: {} }),
    })),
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

describe("UnifiedDetailView(하이브 갈래) — 추가 위쪽 탭", () => {
  it("분야 알약 뒤에 넘긴 순서대로 붙고(placement 없어도), 처음에는 내용을 그리지 않는다", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [PLAIN, EXTRA] }));

    expect(topBarOrder(container)).toEqual(["기본정보", ...GROUP_LABELS, "메모장", EXTRA_LABEL]);
    expect(probeNodes(container)).toHaveLength(0);
    expect(probe.mounts).toBe(0);
  });

  it("extraTopTabs 를 안 주면 위 줄과 분야 머리줄이 그대로다", async () => {
    const { container } = await mountView(buildAdapter());

    expect(topBarOrder(container)).toEqual(["기본정보", ...GROUP_LABELS]);
    expect(subHeaders(container)).toHaveLength(1);
  });

  it("누르면 본문은 그 내용뿐이고(분야 머리줄·분야 본문 없음) 받은 값이 맞으며, 분야 탭으로 돌아가면 되살아난다", async () => {
    const { container, row } = await mountView(buildAdapter({ tabs: [EXTRA] }));
    await click(buttonByText(container, "정부지원금"));
    expect(sectionNodes(container)).toHaveLength(1);
    expect(subHeaders(container)).toHaveLength(1);

    await click(buttonByText(container, EXTRA_LABEL));

    expect(probeNodes(container)).toHaveLength(1);
    expect(sectionNodes(container)).toHaveLength(0);
    expect(subHeaders(container)).toHaveLength(0);
    expect(probe.last?.primaryRow).toBe(row);
    expect(probe.last?.entryId).toBe("row-1");
    expect(probe.last?.isAdmin).toBe(false);
    expect(isActive(buttonByText(container, EXTRA_LABEL))).toBe(true);
    expect(isActive(buttonByText(container, "정부지원금"))).toBe(false);

    await click(buttonByText(container, "정부지원금"));

    expect(probeNodes(container)).toHaveLength(0);
    expect(probe.unmounts).toBe(1);
    expect(sectionNodes(container)).toHaveLength(1);
    expect(subHeaders(container)).toHaveLength(1);
  });

  it("합친 「히스토리」 탭이 있어도 분야 알약 뒤에 붙고, 누르면 히스토리가 내려간다", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [EXTRA], unified: true }));
    expect(topBarOrder(container)).toEqual(["기본정보", "히스토리", "파일", "span:분야", ...GROUP_LABELS, EXTRA_LABEL]);
    await click(buttonByText(container, "히스토리"));
    expect(container.querySelectorAll("[data-fake-history]")).toHaveLength(1);

    await click(buttonByText(container, EXTRA_LABEL));

    expect(probeNodes(container)).toHaveLength(1);
    expect(container.querySelectorAll("[data-fake-history]")).toHaveLength(0);
  });

  it("다른 업체로 바뀌면 내용을 새로 그려 새 entryId 를 받는다", async () => {
    const adapter = buildAdapter({ tabs: [EXTRA] });
    const { container, rerender } = await mountView(adapter);
    await click(buttonByText(container, EXTRA_LABEL));
    expect(probe.mounts).toBe(1);

    const nextRow = makeRow("row-2");
    await rerender(adapter, nextRow);

    expect(probeNodes(container)).toHaveLength(1);
    expect(probe.mounts).toBe(2);
    expect(probe.unmounts).toBe(1);
    expect(probe.last?.entryId).toBe("row-2");
    expect(probe.last?.primaryRow).toBe(nextRow);
  });

  it("켜 둔 탭이 어댑터에서 사라지면 기본정보로 돌아간다", async () => {
    const { container, rerender } = await mountView(buildAdapter({ tabs: [EXTRA] }));
    await click(buttonByText(container, EXTRA_LABEL));
    expect(probeNodes(container)).toHaveLength(1);

    await rerender(buildAdapter());

    expect(buttonsByText(container, EXTRA_LABEL)).toHaveLength(0);
    expect(probeNodes(container)).toHaveLength(0);
    expect(isActive(buttonByText(container, "기본정보"))).toBe(true);
  });

  it("분야 행을 못 불러와도 추가 탭 내용은 그리고, 그동안 오류 상자는 겹쳐 나오지 않는다", async () => {
    const { container } = await mountView(
      buildAdapter({
        tabs: [EXTRA],
        loadDomainRows: async () => {
          throw new Error("불러오기 실패");
        },
      }),
    );
    expect(container.textContent).toContain(LOAD_ERROR);

    await click(buttonByText(container, EXTRA_LABEL));

    expect(probeNodes(container)).toHaveLength(1);
    expect(container.textContent).not.toContain(LOAD_ERROR);
  });

  it("관리자 탭 편집 모드에서도 분야 뒤·「＋ 새 분야」 앞 그대로이고 편집 대상이 아니다", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [EXTRA] }), { admin: true });

    await click(container.querySelector('button[title="탭 편집 — 분야 탭 순서·이름 변경"]'));

    const extra = buttonByText(container, EXTRA_LABEL);
    expect(extra?.nextElementSibling?.getAttribute("title")).toBe("새 분야 탭 추가");
    expect(extra?.previousElementSibling?.querySelector("input")?.value).toBe(GROUP_LABELS[GROUP_LABELS.length - 1]);
  });

  it("새로 등록(isNew) 화면에는 붙지 않는다", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [EXTRA] }), { isNew: true });

    expect(buttonsByText(container, EXTRA_LABEL)).toHaveLength(0);
    expect(probeNodes(container)).toHaveLength(0);
  });
});

// placement: { afterDomain } — 그 분야 알약 바로 뒤에 붙는 추가 탭(ERP 갈래와 같은 규칙).
const BESIDE_KEY = "tax-amendment";
const BESIDE: ExtraTopTab = { ...EXTRA, placement: { afterDomain: BESIDE_KEY } };
const besideIndex = DOMAIN_GROUPS.findIndex((g) => g.key === BESIDE_KEY);

describe("UnifiedDetailView(하이브 갈래) — 특정 분야 바로 뒤 추가 탭", () => {
  it("그 분야 알약과 다음 분야 알약 사이에 붙고, 누르면 내용이 그려진다", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [PLAIN, BESIDE] }));

    expect(besideIndex).toBeLessThan(GROUP_LABELS.length - 1);
    expect(topBarOrder(container)).toEqual([
      "기본정보", ...GROUP_LABELS.slice(0, besideIndex + 1), EXTRA_LABEL, ...GROUP_LABELS.slice(besideIndex + 1), "메모장",
    ]);

    await click(buttonByText(container, EXTRA_LABEL));
    expect(probeNodes(container)).toHaveLength(1);
  });

  it("그 분야가 숨겨져 있으면 분야 알약 맨 앞에 붙는다(탭이 사라지지 않는다)", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [BESIDE], tabConfig: { topHidden: [BESIDE_KEY] } }));

    expect(topBarOrder(container)).toEqual(["기본정보", EXTRA_LABEL, ...GROUP_LABELS.filter((_, i) => i !== besideIndex)]);
  });

  it("관리자 탭 편집 모드에서도 그 분야 편집 알약 바로 뒤이고 편집 대상이 아니다", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [BESIDE] }), { admin: true });

    await click(container.querySelector('button[title="탭 편집 — 분야 탭 순서·이름 변경"]'));

    const tab = buttonByText(container, EXTRA_LABEL);
    expect(tab?.previousElementSibling?.querySelector("input")?.value).toBe(GROUP_LABELS[besideIndex]);
    expect(tab?.nextElementSibling?.querySelector("input")?.value).toBe(GROUP_LABELS[besideIndex + 1]);
  });
});

describe("UnifiedDetailView(하이브 갈래) — 추가 탭 색점(useDot)", () => {
  const dotOf = (container: HTMLElement) => buttonByText(container, EXTRA_LABEL)?.querySelector("span.rounded-full") ?? null;

  it("useDot 을 안 주면 점 없이 글자만 그린다", async () => {
    const { container } = await mountView(buildAdapter({ tabs: [EXTRA] }));

    expect(dotOf(container)).toBeNull();
  });

  it.each([
    ["진행 글자는 파랑, 올림 글자는 따로", { status: "계약 진행", title: "계약완료(기장)" }, "bg-wedly-accent", "계약완료(기장)"],
    ["값이 없으면 회색이고 올림 글자가 없다", { status: null }, "bg-wedly-bd", null],
  ] as const)("%s", async (_name, dot, cls, title) => {
    const { container } = await mountView(buildAdapter({ tabs: [{ ...EXTRA, useDot: () => dot }] }));

    expect(dotOf(container)?.className.split(" ")).toContain(cls);
    expect(dotOf(container)?.getAttribute("title")).toBe(title);
  });

  it("탭 내용과 같은 값을 받고, 훅으로 값이 바뀌면 점도 바뀌며, 업체가 바뀌면 새로 시작한다", async () => {
    let mark: (v: string) => void = () => {};
    const seen: ExtraTopTabProps[] = [];
    const useDot = (props: ExtraTopTabProps) => {
      const [status, setStatus] = useState<string | null>(null);
      useEffect(() => {
        seen.push(props);
        mark = setStatus;
      }, [props]);
      return { status };
    };
    const adapter = buildAdapter({ tabs: [{ ...EXTRA, useDot }] });
    const { container, row, rerender } = await mountView(adapter);
    expect(seen.at(-1)).toEqual({ primaryRow: row, entryId: "row-1", isAdmin: false });
    expect(dotOf(container)?.className).toContain("bg-wedly-bd");

    await act(async () => mark("계약 진행"));
    expect(dotOf(container)?.className).toContain("bg-wedly-accent");

    await rerender(adapter, makeRow("row-2"));
    expect(seen.at(-1)?.entryId).toBe("row-2");
    expect(dotOf(container)?.className).toContain("bg-wedly-bd");
  });
});
