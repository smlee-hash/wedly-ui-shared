// @vitest-environment jsdom
import { act, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowData } from "../collab/collab-table-core";
import type {
  FieldOptionsBundle,
  FileFieldDef,
  FileMetaLite,
  SectionPanelProps,
  UnifiedDetailAdapter,
  UnifiedDetailApi,
  UnifiedHistoryConfig,
  UnifiedHistoryGroupContext,
} from "./adapter-types";
import type { DetailHistorySourcesInput } from "./lib/detail-history-sources";
import type { CustomerDetailLite } from "./lib/customer-detail";
import type { UnifiedHistoryTabProps } from "./UnifiedHistoryTab";
import { ALL_DOMAIN_FILTER } from "../unified/unified-history";
import UnifiedDetailView from "./UnifiedDetailView";

// 하이브 상세창 NO.847 — 앱이 unifiedHistory 를 주면 위 줄에 「히스토리」 탭 하나를 더하고,
// 분야 안의 히스토리 하위 탭은 숨긴다. 안 주는 앱·새로 등록 화면은 지금 그대로다.
// 진짜 UnifiedDetailView·BasicInfoPanel·분야 연결부 만들기를 쓰고, 히스토리 탭 부품만 탐침으로 바꾼다.

// 탐침: 히스토리 탭 가짜가 받은 값, 연결부 만들기에 들어온 입력, 사용자 이름 읽기 횟수.
const probe = vi.hoisted(() => ({
  mounts: 0,
  latestSources: null as UnifiedHistoryTabProps["sources"] | null,
  last: null as UnifiedHistoryTabProps | null,
}));
const builderProbe = vi.hoisted(() => ({ inputs: [] as DetailHistorySourcesInput[] }));
const authProbe = vi.hoisted(() => ({ calls: 0, pending: null as Promise<string> | null }));
const panelProbe = vi.hoisted(() => ({ seen: [] as Array<string[] | undefined> }));
const roleProbe = vi.hoisted(() => ({ role: "USER" }));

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
vi.mock("./NewEntryReportUpload", () => ({ default: () => null }));
vi.mock("./HistoryPanel", () => ({ default: () => null }));
vi.mock("./SectionHistoryPanel", () => ({ default: () => null }));
vi.mock("./CommonFieldsLauncher", () => ({ CommonFieldsLauncher: () => null }));

// 히스토리 탭 가짜 — 받은 값을 data- 속성으로 그리고 마운트 횟수를 센다.
vi.mock("./UnifiedHistoryTab", async () => {
  const { createElement, useEffect } = await import("react");
  function FakeUnifiedHistoryTab(props: UnifiedHistoryTabProps) {
    useEffect(() => {
      probe.mounts += 1;
    }, []);
    useEffect(() => {
      probe.latestSources = props.sources;
      probe.last = props;
    });
    return createElement("div", {
      "data-fake-history": "",
      "data-keys": props.sources.map((s) => s.key).join(","),
      "data-initial-filter": props.initialFilter ?? "",
      "data-initial-picked": props.initialPicked ?? "",
      "data-context-domain": props.contextDomain ?? "",
      "data-draft-id": props.draftId ?? "",
      "data-user": props.currentUserName,
    });
  }
  return { UnifiedHistoryTab: FakeUnifiedHistoryTab };
});

// 사용자 이름 읽기만 가짜로 — 나머지(연결부 만들 때 쓰는 부품)는 진짜.
vi.mock("./lib/comment-history-adapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/comment-history-adapter")>();
  return {
    ...actual,
    getAuthUserName: () => {
      authProbe.calls += 1;
      return authProbe.pending ?? Promise.resolve("테스터");
    },
  };
});

// 연결부 만들기는 진짜를 부르되 받은 입력을 적어 둔다.
vi.mock("./lib/detail-history-sources", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/detail-history-sources")>();
  return {
    ...actual,
    buildDetailHistorySources: (input: DetailHistorySourcesInput) => {
      builderProbe.inputs.push(input);
      return actual.buildDetailHistorySources(input);
    },
  };
});

const UNIFIED: UnifiedHistoryConfig = {};

function makeDetail(comments: unknown[] = []): CustomerDetailLite {
  return {
    key: "i:tax-amendment:row-1",
    bizno: "",
    company: "가상 주식회사",
    ceo: "가상 대표",
    phone: "",
    domainRows: [
      { domain: "tax-amendment", domainLabel: "경정청구", entryId: "row-1", row: { _id: "row-1", _comments: comments } },
    ],
  };
}

function makeRow(extra: Record<string, unknown> = {}): RowData {
  return { _id: "row-1", "02상호명": "가상 주식회사", "03대표자명": "가상 대표", ...extra } as unknown as RowData;
}

type TabCfg = {
  topOrder?: string[];
  topCustom?: Array<{ id: string; label: string }>;
};

type BuildOpts = {
  unified?: UnifiedHistoryConfig;
  cfg?: TabCfg;
  saveTabConfig?: (cfg: unknown) => Promise<void>;
  sectionPanels?: Record<string, ComponentType<SectionPanelProps>>;
  // null = 「못 찾음」(실패 아님 — lib/customer-detail.ts)
  loadDomainRows?: () => Promise<CustomerDetailLite | null>;
  // 「파일」 탭 시험용 — 안 주면 지금처럼 빈 파일 패널·빈 목록.
  filesPanel?: ComponentType<Record<string, unknown>>;
  ownFileFields?: FileFieldDef[];
  getAllFiles?: UnifiedDetailAdapter["getAllFiles"];
  saveOwnField?: UnifiedDetailApi["saveOwnField"];
};

function buildAdapter(opts: BuildOpts = {}): UnifiedDetailAdapter {
  const api: Partial<UnifiedDetailApi> = {
    loadDomainRows: opts.loadDomainRows ?? (async () => makeDetail()),
    getCachedDomainRows: () => null,
    loadTabConfig: async () => ({ success: true, data: opts.cfg ?? {} }),
    saveTabConfig: opts.saveTabConfig ?? (async () => {}),
    loadColumnConfig: async () => ({ data: {} }),
    saveColumnConfig: async () => {},
    loadManagers: async () => [],
    saveOwnField: opts.saveOwnField ?? (async () => {}),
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
      ErpFilesPanel: opts.filesPanel ?? (() => null),
      SectionSettlementTab: () => null,
      ...(opts.unified ? { unifiedHistory: opts.unified } : {}),
      ...(opts.sectionPanels ? { sectionPanels: opts.sectionPanels } : {}),
    } as UnifiedDetailAdapter["components"],
    ownFileFields: opts.ownFileFields ?? [],
    getAllFiles: opts.getAllFiles ?? (() => []),
  };
  return adapter as UnifiedDetailAdapter;
}

// 어댑터가 주는 분야 패널 가짜 — 받은 hiddenSubTabs 를 적어 둔다.
function ProbePanel(props: SectionPanelProps) {
  panelProbe.seen.push(props.hiddenSubTabs);
  return null;
}

// 파일 패널 탐침 — 받은 값을 적어 두고, 그렸다는 표시(data-fake-files)를 남긴다.
type FilesPanelProps = {
  row: Record<string, unknown>;
  fields: FileFieldDef[];
  pageId: string;
  onPatchField: (key: string, jsonValue: string) => Promise<void>;
  defaultCategoryKey: string;
  readOnly: boolean;
  allFiles: FileMetaLite[];
  includeSharedFiles?: boolean;
};
const filesProbe = { seen: [] as FilesPanelProps[] };
function FilesPanelProbe(props: Record<string, unknown>) {
  filesProbe.seen.push(props as unknown as FilesPanelProps);
  return <div data-fake-files="" data-page-id={String(props.pageId ?? "")} />;
}
const latestFilesProps = () => {
  const last = filesProbe.seen[filesProbe.seen.length - 1];
  if (!last) throw new Error("파일 패널이 그려지지 않았습니다");
  return last;
};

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

async function settle() {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    });
  }
}

type MountOpts = { initialView?: "history"; isNew?: boolean; onSaved?: () => void };

async function mountView(adapter: UnifiedDetailAdapter, opts: MountOpts = {}) {
  setViewport(true);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  // 행 객체는 한 번만 만든다 — 다시 그릴 때마다 새 행이 들어가면 시험이 보려는 것과 다른 일이 일어난다.
  const row = makeRow();
  const view = (a: UnifiedDetailAdapter, o: MountOpts, r: RowData = row) => (
    <UnifiedDetailView
      row={r}
      onClose={() => {}}
      adapter={a}
      initialView={o.initialView}
      isNew={o.isNew}
      onSaved={o.onSaved}
    />
  );
  await act(async () => {
    root.render(view(adapter, opts));
  });
  await settle();
  const rerender = async (a: UnifiedDetailAdapter, o: MountOpts = opts) => {
    await act(async () => {
      root.render(view(a, o));
    });
    await settle();
  };
  // 같은 회사의 새 행(다른 직원이 저장한 값이 든 행)이 상위 화면에서 내려오는 경우.
  const rerenderWithRow = async (a: UnifiedDetailAdapter, nextRow: RowData, o: MountOpts = opts) => {
    await act(async () => {
      root.render(view(a, o, nextRow));
    });
    await settle();
  };
  return { container, rerender, rerenderWithRow };
}

async function click(el: Element | undefined | null) {
  if (!el) throw new Error("누를 단추를 찾지 못했습니다");
  await act(async () => {
    (el as HTMLElement).click();
  });
  await settle();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const buttonByText = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === text);
const unifiedPill = (container: HTMLElement) => container.querySelector('[data-unified-tab="history"]');
const unifiedPillCount = (container: HTMLElement) => container.querySelectorAll("[data-unified-tab]").length;
const fakeTab = (container: HTMLElement) => container.querySelector("[data-fake-history]");
const filesPill = (container: HTMLElement) => container.querySelector('[data-unified-tab="files"]');
const fakeFiles = (container: HTMLElement) => container.querySelector("[data-fake-files]");
/** 분야 안 하위 탭 줄의 단추 글자(위 줄의 「히스토리」 알약은 뺀다). */
const subTabButtons = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("button"))
    .filter((b) => !b.hasAttribute("data-unified-tab"))
    .map((b) => (b.textContent ?? "").trim())
    .filter((t) => ["히스토리", "계약정보", "정산정보", "환불정보", "미팅정보"].includes(t));
/** 위 줄에서 단추·구분 표식을 차례로 적은 목록. */
const topBarOrder = (container: HTMLElement) => {
  const bar = buttonByText(container, "기본정보")?.parentElement;
  return Array.from(bar?.children ?? []).map((el) =>
    el.tagName === "SPAN" ? `span:${el.getAttribute("title")}` : (el.textContent ?? "").trim(),
  );
};
const isActive = (el: Element | undefined | null) => (el?.className ?? "").includes("bg-wedly-bg-blue");

beforeEach(() => {
  savedMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  probe.mounts = 0;
  probe.latestSources = null;
  probe.last = null;
  builderProbe.inputs = [];
  authProbe.calls = 0;
  authProbe.pending = null;
  panelProbe.seen = [];
  filesProbe.seen = [];
  roleProbe.role = "USER";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (String(url).includes("/api/auth/me") ? { role: roleProbe.role } : { success: true, data: {} }),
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

describe("UnifiedDetailView(하이브) — 통합 「히스토리」 위 탭", () => {
  it("1 unifiedHistory 를 주면 위 줄이 기본정보 → 히스토리 → 파일 → 구분 표식(분야) → 분야 알약 순서다", async () => {
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }));

    expect(topBarOrder(container)).toEqual([
      "기본정보",
      "히스토리",
      "파일",
      "span:분야",
      "경정청구",
      "정부지원금",
      "노무",
      "기업인증",
      "특허",
    ]);
    const pill = unifiedPill(container);
    expect(pill?.getAttribute("type")).toBe("button");
    expect(pill?.textContent).toBe("히스토리");
  });

  it("2 unifiedHistory 를 안 주면 알약·구분 표식이 없고 분야 탭 하위 탭 줄에 「히스토리」가 지금처럼 있다", async () => {
    const { container } = await mountView(buildAdapter());

    expect(unifiedPillCount(container)).toBe(0);
    expect(container.querySelectorAll('span[title="분야"]').length).toBe(0);
    expect(topBarOrder(container)).toEqual(["기본정보", "경정청구", "정부지원금", "노무", "기업인증", "특허"]);

    await click(buttonByText(container, "경정청구"));
    expect(subTabButtons(container)).toEqual(["히스토리", "계약정보", "환불정보", "미팅정보"]);
    expect(authProbe.calls).toBe(0);
  });

  it("3 새로 등록(isNew)이면 unifiedHistory 를 줘도 알약이 없고 신규 등록의 히스토리 단추는 지금처럼 있다", async () => {
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }), { isNew: true });

    expect(unifiedPillCount(container)).toBe(0);
    expect(container.querySelectorAll('span[title="분야"]').length).toBe(0);
    expect(buttonByText(container, "히스토리")?.hasAttribute("data-unified-tab")).toBe(false);
    expect(buttonByText(container, "기본정보")?.textContent).toBe("기본정보");
    expect(authProbe.calls).toBe(0);
  });

  it("4 히스토리 알약을 누르면 탭이 보이고, 분야 순서대로(사용자 정의 분야 빼고) 연결부가 넘어가며 draftId 는 entryId 다", async () => {
    const { container } = await mountView(
      buildAdapter({
        unified: UNIFIED,
        cfg: {
          topOrder: ["government-subsidy", "tax-amendment", "labor-subsidy", "cert", "patent"],
          topCustom: [{ id: "dgrp_x", label: "새 분야" }],
        },
      }),
    );
    expect(fakeTab(container)).toBe(null);

    await click(unifiedPill(container));

    const tab = fakeTab(container);
    expect(tab?.getAttribute("data-keys")).toBe("government-subsidy,tax-amendment,labor-subsidy,cert,patent");
    expect(tab?.getAttribute("data-draft-id")).toBe("row-1");
    expect(tab?.getAttribute("data-user")).toBe("테스터");
    // 아직 어느 분야도 안 봤으니 기록할 곳 기본값은 자기 분야다.
    expect(tab?.getAttribute("data-context-domain")).toBe("tax-amendment");
    expect(isActive(unifiedPill(container))).toBe(true);

    const last = builderProbe.inputs[builderProbe.inputs.length - 1];
    expect(last.entryId).toBe("row-1");
    expect(last.currentUserName).toBe("테스터");
    expect(last.isAdmin).toBe(false);
    expect(Array.from(last.customIds)).toEqual(["dgrp_x"]);
  });

  it("5 사용자 이름을 기다리는 동안은 가짜가 안 보이고 Spinner 가 보이며, 이름이 오면 나타난다", async () => {
    const name = deferred<string>();
    authProbe.pending = name.promise;
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }));

    await click(unifiedPill(container));
    expect(fakeTab(container)).toBe(null);
    expect(container.querySelectorAll("svg.animate-spin").length).toBe(1);
    expect(builderProbe.inputs.length).toBe(0);

    await act(async () => {
      name.resolve("늦게 온 이름");
    });
    await settle();
    expect(container.querySelectorAll("svg.animate-spin").length).toBe(0);
    expect(fakeTab(container)?.getAttribute("data-user")).toBe("늦게 온 이름");
  });

  it("6 initialView=history + unifiedHistory: 처음부터 히스토리 탭이 열리고 initialFilter 는 자기 분야다", async () => {
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }), { initialView: "history" });

    expect(isActive(unifiedPill(container))).toBe(true);
    expect(isActive(buttonByText(container, "기본정보"))).toBe(false);
    expect(fakeTab(container)?.getAttribute("data-initial-filter")).toBe("tax-amendment");
  });

  it("7 initialView=history + unifiedHistory 없음: 지금처럼 자기 분야 탭이 열린다", async () => {
    const { container } = await mountView(buildAdapter(), { initialView: "history" });

    expect(unifiedPillCount(container)).toBe(0);
    expect(fakeTab(container)).toBe(null);
    expect(isActive(buttonByText(container, "경정청구"))).toBe(true);
    expect(isActive(buttonByText(container, "기본정보"))).toBe(false);
    expect(subTabButtons(container)).toEqual(["히스토리", "계약정보", "환불정보", "미팅정보"]);
    expect(isActive(buttonByText(container, "히스토리"))).toBe(true);
  });

  it("8 unifiedOn 에서 경정청구 분야 탭: 하위 탭 줄에 히스토리가 없고 계약정보가 활성이다", async () => {
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }));

    await click(buttonByText(container, "경정청구"));

    expect(subTabButtons(container)).toEqual(["계약정보", "환불정보", "미팅정보"]);
    expect(isActive(buttonByText(container, "계약정보"))).toBe(true);
    expect(isActive(buttonByText(container, "환불정보"))).toBe(false);
  });

  it("9 unifiedOn 에서 기본 분야 패널(노무) 탭: 하위 탭 줄에 히스토리가 없고 계약정보가 활성이다", async () => {
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }));

    await click(buttonByText(container, "노무"));

    expect(subTabButtons(container)).toEqual(["계약정보", "정산정보", "환불정보", "미팅정보"]);
    expect(isActive(buttonByText(container, "계약정보"))).toBe(true);
  });

  it("10 unifiedOn 이면 어댑터 분야 패널이 hiddenSubTabs=[history] 를 받는다", async () => {
    const { container } = await mountView(
      buildAdapter({ unified: UNIFIED, sectionPanels: { "government-subsidy": ProbePanel } }),
    );
    await click(buttonByText(container, "정부지원금"));

    expect(panelProbe.seen.length > 0).toBe(true);
    expect(panelProbe.seen[panelProbe.seen.length - 1]).toEqual(["history"]);
  });

  it("10 unifiedHistory 가 없으면 어댑터 분야 패널은 hiddenSubTabs 를 받지 않는다(undefined)", async () => {
    const { container } = await mountView(buildAdapter({ sectionPanels: { "government-subsidy": ProbePanel } }));
    await click(buttonByText(container, "정부지원금"));

    expect(panelProbe.seen.length > 0).toBe(true);
    expect(panelProbe.seen.every((v) => v === undefined)).toBe(true);
  });

  it("11 저장 뒤 상세를 조용히 다시 읽어도 가짜가 새로 마운트되지 않고 sources 는 같은 참조이며, 저장 뒤 처리는 늘 최신 onSaved 로 간다", async () => {
    let savedByConnector: (() => void) | null = null;
    let loads = 0;
    const config: UnifiedHistoryConfig = {
      sources: {
        "government-subsidy": (ctx: UnifiedHistoryGroupContext) => {
          savedByConnector = ctx.onSaved;
          return null;
        },
      },
    };
    const first = vi.fn();
    const second = vi.fn();
    const { container, rerender } = await mountView(
      buildAdapter({
        unified: config,
        // 두 번째 읽기부터는 경정청구 행의 댓글 칸 값이 바뀐다 — 연결부는 새로 만들면 안 된다.
        loadDomainRows: async () => {
          loads += 1;
          return makeDetail(loads > 1 ? [{ id: "c1", name: "가", text: "새 글", createdAt: "2026-12-02T00:00:00Z" }] : []);
        },
      }),
      { onSaved: first },
    );
    await click(unifiedPill(container));
    expect(probe.mounts).toBe(1);
    const sourcesBefore = probe.latestSources;
    const buildsBefore = builderProbe.inputs.length;
    const notify = savedByConnector as (() => void) | null;
    if (!notify) throw new Error("분야 연결부 함수가 불리지 않았습니다");

    await act(async () => {
      notify();
    });
    await settle();

    expect(loads).toBe(2);
    expect(first).toHaveBeenCalledTimes(1);
    expect(probe.mounts).toBe(1);
    expect(builderProbe.inputs.length).toBe(buildsBefore);
    expect(probe.latestSources).toBe(sourcesBefore);

    // 부모가 onSaved 를 바꿔도 연결부가 쥔 함수는 그대로이고, 부르면 새 onSaved 로 간다.
    await rerender(buildAdapter({ unified: config }), { onSaved: second });
    await act(async () => {
      notify();
    });
    await settle();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });

  it("12 분야 알약(정부지원금)을 눌렀다가 히스토리 알약을 누르면 기록할 곳 기본값이 그 분야다", async () => {
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }));

    await click(buttonByText(container, "정부지원금"));
    await click(unifiedPill(container));

    expect(fakeTab(container)?.getAttribute("data-context-domain")).toBe("government-subsidy");
  });

  it("13 통합 탭을 보다가 어댑터가 unifiedHistory 없는 것으로 바뀌면 기본정보로 돌아간다", async () => {
    const { container, rerender } = await mountView(buildAdapter({ unified: UNIFIED }));
    await click(unifiedPill(container));
    expect(fakeTab(container)?.getAttribute("data-draft-id")).toBe("row-1");

    await rerender(buildAdapter());

    expect(fakeTab(container)).toBe(null);
    expect(unifiedPillCount(container)).toBe(0);
    expect(isActive(buttonByText(container, "기본정보"))).toBe(true);
    expect((container.textContent ?? "").includes("전체 영역 현황")).toBe(true);
  });

  it("14 분야 연결부 함수가 받는 ctx.rowsLoadFailed 는 상세 읽기에 성공하면 false 다", async () => {
    const seen: boolean[] = [];
    const config: UnifiedHistoryConfig = {
      sources: {
        "government-subsidy": (ctx: UnifiedHistoryGroupContext) => {
          seen.push(ctx.rowsLoadFailed);
          return null;
        },
      },
    };
    const { container } = await mountView(buildAdapter({ unified: config }));
    await click(unifiedPill(container));

    expect(Array.from(new Set(seen))).toEqual([false]);
    expect(builderProbe.inputs[builderProbe.inputs.length - 1].rowsLoadFailed).toBe(false);
  });

  it("15 관리자 탭 편집에서 경정청구 하위 탭 순서를 바꿔도 저장되는 order 에서 history 는 원래 자리를 지킨다", async () => {
    roleProbe.role = "ADMIN";
    const saveTabConfig = vi.fn(async () => {});
    const { container } = await mountView(buildAdapter({ unified: UNIFIED, saveTabConfig }));

    await click(buttonByText(container, "경정청구"));
    await click(container.querySelector('button[title="탭 편집 — 순서·이름 변경"]'));

    const rights = Array.from(container.querySelectorAll<HTMLButtonElement>('button[title="오른쪽으로"]'));
    const lefts = Array.from(container.querySelectorAll<HTMLButtonElement>('button[title="왼쪽으로"]'));
    // 보이는 하위 탭은 계약정보·환불정보·미팅정보 셋 — 끝 위치도 보이는 목록 기준이다.
    expect(rights.map((b) => b.disabled)).toEqual([false, false, true]);
    expect(lefts.map((b) => b.disabled)).toEqual([true, false, false]);

    await click(rights[0]);

    expect(saveTabConfig).toHaveBeenCalledWith({
      op: "order",
      which: "sub",
      order: ["history", "refund", "contract", "meetings"],
    });
  });

  it("16 unifiedHistory 가 있으면 위 줄 순서는 기본정보 → 히스토리(history) → 파일(files) → 분야 탭들이다", async () => {
    const { container } = await mountView(buildAdapter({ unified: UNIFIED }));

    expect(topBarOrder(container)).toEqual([
      "기본정보",
      "히스토리",
      "파일",
      "span:분야",
      "경정청구",
      "정부지원금",
      "노무",
      "기업인증",
      "특허",
    ]);
    expect(Array.from(container.querySelectorAll("[data-unified-tab]")).map((el) => el.getAttribute("data-unified-tab"))).toEqual([
      "history",
      "files",
    ]);
    const pill = filesPill(container);
    expect(pill?.getAttribute("type")).toBe("button");
    expect(pill?.textContent).toBe("파일");
    expect(isActive(pill)).toBe(false);
  });

  it("17 「파일」을 누르면 파일 패널이 기본정보 「파일」 칸 팝업과 같은 목록·칸·분류로 그려지고 단추가 눌린다", async () => {
    const files: FileMetaLite[] = [{ name: "가상 서류.pdf", url: "https://example.test/a.pdf", category: "첨부파일" }];
    const ownFileFields: FileFieldDef[] = [{ key: "_files", label: "첨부파일" }];
    const getAllFiles = vi.fn<UnifiedDetailAdapter["getAllFiles"]>(() => files);
    const { container } = await mountView(
      buildAdapter({ unified: UNIFIED, filesPanel: FilesPanelProbe, ownFileFields, getAllFiles }),
    );
    expect(fakeFiles(container)).toBe(null);

    await click(filesPill(container));

    expect(isActive(filesPill(container))).toBe(true);
    expect(isActive(unifiedPill(container))).toBe(false);
    expect(isActive(buttonByText(container, "기본정보"))).toBe(false);
    expect(fakeFiles(container)?.getAttribute("data-page-id")).toBe("row-1");
    const props = latestFilesProps();
    expect(props.pageId).toBe("row-1");
    expect(props.fields).toBe(ownFileFields);
    expect(props.allFiles).toBe(files);
    expect(props.defaultCategoryKey).toBe("_files");
    expect(props.readOnly).toBe(false);
    // 기본정보 팝업이 안 넘기는 값은 여기서도 안 넘긴다 — 두 곳의 목록이 같아야 한다.
    expect(props.includeSharedFiles).toBeUndefined();
    const lastCall = getAllFiles.mock.calls[getAllFiles.mock.calls.length - 1];
    expect(lastCall[0]["_id"]).toBe("row-1");
  });

  it("18 파일 패널이 저장을 부르면 같은 저장 통로(saveOwnField)로 가고, 끝난 뒤 상세를 다시 읽고 부모 onSaved 를 부른다", async () => {
    let loads = 0;
    const saveOwnField = vi.fn<UnifiedDetailApi["saveOwnField"]>(async () => {});
    const onSaved = vi.fn();
    const { container } = await mountView(
      buildAdapter({
        unified: UNIFIED,
        filesPanel: FilesPanelProbe,
        saveOwnField,
        loadDomainRows: async () => {
          loads += 1;
          return makeDetail();
        },
      }),
      { onSaved },
    );
    await click(filesPill(container));
    const loadsBefore = loads;
    expect(saveOwnField).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();

    const patch = latestFilesProps().onPatchField;
    await act(async () => {
      await patch("_files", '[{"name":"가상 서류.pdf"}]');
    });
    await settle();

    expect(saveOwnField).toHaveBeenCalledTimes(1);
    expect(saveOwnField).toHaveBeenCalledWith("row-1", "_files", '[{"name":"가상 서류.pdf"}]');
    expect(loads).toBe(loadsBefore + 1);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("18-2 파일 패널이 onPatchField 를 안 불러도(하이브) 「파일」 탭을 떠나면 부모 onSaved 와 상세 다시 읽기가 불린다", async () => {
    let loads = 0;
    const onSaved = vi.fn();
    const { container } = await mountView(
      buildAdapter({
        unified: UNIFIED,
        filesPanel: FilesPanelProbe,
        loadDomainRows: async () => {
          loads += 1;
          return makeDetail();
        },
      }),
      { onSaved },
    );
    expect(onSaved).not.toHaveBeenCalled();

    await click(filesPill(container));
    expect(fakeFiles(container)).not.toBe(null);
    // 파일 탭을 연 것만으로는 부르지 않는다 — onPatchField 도 안 불렀으므로 아직 0번.
    expect(onSaved).not.toHaveBeenCalled();
    const loadsBefore = loads;

    // 다른 탭(기본정보)으로 가면 파일 탭 부품이 사라지며 한 번 새로고침한다.
    await click(buttonByText(container, "기본정보"));

    expect(fakeFiles(container)).toBe(null);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(loads).toBe(loadsBefore + 1);
  });

  it("19 unifiedHistory 가 없으면 「파일」 위 단추가 없고 파일 패널도 그려지지 않는다", async () => {
    const { container } = await mountView(buildAdapter({ filesPanel: FilesPanelProbe }));

    expect(filesPill(container)).toBe(null);
    expect(buttonByText(container, "파일")).toBeUndefined();
    expect(fakeFiles(container)).toBe(null);
    expect(filesProbe.seen.length).toBe(0);
  });

  it("20 「파일」 탭을 보는 동안 분야 탭 내용(하위 탭 줄·분야 패널·Spinner·히스토리)이 같이 그려지지 않는다", async () => {
    const pending = deferred<CustomerDetailLite>();
    const { container } = await mountView(
      buildAdapter({
        unified: UNIFIED,
        filesPanel: FilesPanelProbe,
        sectionPanels: { "government-subsidy": ProbePanel },
        // 상세를 아직 못 읽은 동안 — 분야 탭 쪽이 그려지면 Spinner 가 보인다.
        loadDomainRows: () => pending.promise,
      }),
    );

    await click(filesPill(container));

    expect(fakeFiles(container)).not.toBe(null);
    expect(container.querySelectorAll("svg.animate-spin").length).toBe(0);
    expect(fakeTab(container)).toBe(null);

    await act(async () => {
      pending.resolve(makeDetail());
    });
    await settle();

    expect(fakeFiles(container)).not.toBe(null);
    expect(panelProbe.seen.length).toBe(0);
    expect(subTabButtons(container)).toEqual([]);
    expect(fakeTab(container)).toBe(null);
    for (const label of ["경정청구", "정부지원금", "노무", "기업인증", "특허"]) {
      expect(isActive(buttonByText(container, label))).toBe(false);
    }

    // 분야 알약을 누르면 파일 패널은 사라지고 그 분야 내용이 나온다.
    await click(buttonByText(container, "정부지원금"));
    expect(fakeFiles(container)).toBe(null);
    expect(panelProbe.seen.length > 0).toBe(true);
  });

  it("21 상세가 「못 찾음」(loadDomainRows 가 null)이어도 「히스토리」 탭은 영원히 돌지 않고 빈 줄로 열린다", async () => {
    // 못 찾음은 실패가 아니다(rowsLoadFailed 가 아님) — 통합이 꺼진 옛 길은 같은 상태에서 빈 줄로 동작한다.
    const { container } = await mountView(
      buildAdapter({ unified: UNIFIED, loadDomainRows: async () => null }),
    );

    await click(unifiedPill(container));
    await settle();

    expect(container.querySelectorAll("svg.animate-spin").length).toBe(0);
    const tab = fakeTab(container);
    expect(tab).not.toBe(null);
    // 행이 하나도 없어도 연결부는 만들어진다. 자기 분야(경정청구)는 행이 없으면 빠지는 게 원래 규칙이라 나머지 분야만 남는다.
    expect(tab?.getAttribute("data-keys")).toBe("government-subsidy,labor-subsidy,cert,patent");
    expect(tab?.getAttribute("data-user")).toBe("테스터");
    const last = builderProbe.inputs[builderProbe.inputs.length - 1];
    expect(last.allRows).toEqual([]);
    expect(last.rowsLoadFailed).toBe(false);
  });

  // 사업자번호가 빈 회사의 분야 기록은 행 칸(uc:<분야>:_history)에 저장된다. 연결부는 저장마다 다시 만들지 않으므로
  // 상위 화면이 다른 직원의 메모가 담긴 새 행을 넘겨도 옛 행을 읽다가 그 메모를 지워 버리던 결함을 막는다.
  describe("22 사업자번호 없는 회사 — 새 행이 와도 다른 직원의 메모를 지우지 않는다", () => {
    const SUBSIDY = "government-subsidy";
    const FIELD = `uc:${SUBSIDY}:_history`;
    const B_MEMO = {
      id: "b-1",
      name: "직원 B",
      text: "B 의 메모",
      createdAt: "2026-12-02T00:00:00.000Z",
      source: "erp",
    };
    const rowWithB = () => makeRow({ [FIELD]: JSON.stringify([B_MEMO]) });
    const savedTexts = (saveOwnField: ReturnType<typeof vi.fn<UnifiedDetailApi["saveOwnField"]>>) => {
      expect(saveOwnField).toHaveBeenCalledTimes(1);
      expect(saveOwnField.mock.calls[0]?.[0]).toBe("row-1");
      expect(saveOwnField.mock.calls[0]?.[1]).toBe(FIELD);
      return (JSON.parse(String(saveOwnField.mock.calls[0]?.[2])) as Array<{ text: string }>).map((c) => c.text);
    };
    const subsidySource = () => {
      const found = probe.latestSources?.find((s) => s.key === SUBSIDY);
      if (!found) throw new Error("정부지원금 연결부가 없음");
      return found;
    };

    it("22-1 새 행이 온 뒤 분야 기록을 읽고 메모를 등록하면 B 의 메모와 새 메모가 둘 다 저장된다", async () => {
      const saveOwnField = vi.fn<UnifiedDetailApi["saveOwnField"]>(async () => {});
      const adapter = buildAdapter({ unified: UNIFIED, loadDomainRows: async () => null, saveOwnField });
      const h = await mountView(adapter);
      await click(unifiedPill(h.container));
      const before = probe.latestSources;

      // 같은 회사의 새 행 — 연결부는 다시 만들어지지 않는다(저장 때마다 다시 읽는 일을 막으려고 그 칸은 서명에서 뺀다).
      await h.rerenderWithRow(adapter, rowWithB());
      expect(probe.latestSources).toBe(before);

      const source = subsidySource();
      await act(async () => {
        const { comments } = await source.adapter.fetch();
        expect(comments.map((c) => c.text)).toEqual(["B 의 메모"]);
      });
      await act(async () => {
        await source.adapter.create({ text: "A 의 새 메모" });
      });

      expect(savedTexts(saveOwnField)).toEqual(["B 의 메모", "A 의 새 메모"]);
    });

    it("22-2 탭을 먼저 열어 읽어 둔 뒤 새 행이 와도, 저장은 마지막으로 읽은 목록이 아니라 지금 행 위에 쓴다", async () => {
      const saveOwnField = vi.fn<UnifiedDetailApi["saveOwnField"]>(async () => {});
      const adapter = buildAdapter({ unified: UNIFIED, loadDomainRows: async () => null, saveOwnField });
      const h = await mountView(adapter);
      await click(unifiedPill(h.container));
      const source = subsidySource();
      await act(async () => {
        const { comments } = await source.adapter.fetch();
        expect(comments).toEqual([]);
      });

      await h.rerenderWithRow(adapter, rowWithB());
      await act(async () => {
        await source.adapter.create({ text: "A 의 새 메모" });
      });

      expect(savedTexts(saveOwnField)).toEqual(["B 의 메모", "A 의 새 메모"]);
    });

    it("22-3 같은 업체 행이 바뀐 뒤 다른 업체 행이 와도, 처음 만든 연결부의 getPrimaryRow() 는 그 업체의 마지막 행을 돌려준다", async () => {
      const adapter = buildAdapter({ unified: UNIFIED, loadDomainRows: async () => null });
      const h = await mountView(adapter);
      await click(unifiedPill(h.container));
      const built = builderProbe.inputs[0];
      expect(built?.entryId).toBe("row-1");

      // 다른 직원 메모가 든 같은 업체의 새 행 → 이어서 다른 업체 행. 그 사이 이 연결부가 행을 읽은 적은 없다.
      const withB = rowWithB();
      await h.rerenderWithRow(adapter, withB);
      const other = { ...B_MEMO, id: "x-1", name: "직원 X", text: "남의 메모" };
      await h.rerenderWithRow(adapter, makeRow({ _id: "row-2", [FIELD]: JSON.stringify([other]) }));

      expect(built?.getPrimaryRow?.()).toBe(withB);
    });
  });

  describe("23 고른 분야 단추·기록할 곳이 창을 닫을 때까지 남는다", () => {
    const OWN = "tax-amendment";
    const SUBSIDY = "government-subsidy";
    const lastProps = () => {
      if (!probe.last) throw new Error("히스토리 탭이 그려지지 않음");
      return probe.last;
    };
    /** 히스토리 탭 안에서 사람이 단추를 누르거나 기록할 곳을 고른 것을 흉내 낸다 — 가짜 탭이 받은 onViewChange 를 부른다. */
    async function press(view: { filter: string; picked: string | null }) {
      const onViewChange = lastProps().onViewChange;
      if (!onViewChange) throw new Error("히스토리 탭이 onViewChange 를 받지 못함");
      await act(async () => {
        onViewChange(view);
      });
      await settle();
    }

    it("23-1 처음은 「전체」·고른 곳 없음이고, 단추를 고른 뒤 기본정보를 갔다 와도 그 단추가 눌려 있다", async () => {
      const h = await mountView(buildAdapter({ unified: UNIFIED }));
      await click(unifiedPill(h.container));
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked ?? null).toBeNull();
      expect(probe.mounts).toBe(1);

      await press({ filter: SUBSIDY, picked: null });
      await click(buttonByText(h.container, "기본정보"));
      expect(fakeTab(h.container)).toBe(null);
      await click(unifiedPill(h.container));

      // 부품이 새로 만들어졌는데도 마지막으로 누른 단추가 이어진다.
      expect(probe.mounts).toBe(2);
      expect(fakeTab(h.container)?.getAttribute("data-initial-filter")).toBe(SUBSIDY);
      expect(lastProps().initialPicked ?? null).toBeNull();
    });

    it("23-2 「전체」에서 고른 기록할 곳은 기본정보·파일 탭을 갔다 와도 남는다", async () => {
      const h = await mountView(buildAdapter({ unified: UNIFIED, filesPanel: FilesPanelProbe }));
      await click(unifiedPill(h.container));
      await press({ filter: ALL_DOMAIN_FILTER, picked: SUBSIDY });

      await click(buttonByText(h.container, "기본정보"));
      await click(unifiedPill(h.container));
      expect(fakeTab(h.container)?.getAttribute("data-initial-picked")).toBe(SUBSIDY);

      await click(filesPill(h.container));
      await click(unifiedPill(h.container));
      expect(probe.mounts).toBe(3);
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked).toBe(SUBSIDY);
    });

    it("23-3 「전체」인 채 분야 탭을 보고 오면 고른 곳은 지워지고 방금 본 분야가 기본 기록할 곳이다", async () => {
      const h = await mountView(buildAdapter({ unified: UNIFIED }));
      await click(unifiedPill(h.container));
      await press({ filter: ALL_DOMAIN_FILTER, picked: OWN });

      await click(buttonByText(h.container, "정부지원금"));
      await click(unifiedPill(h.container));

      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked ?? null).toBeNull();
      expect(lastProps().contextDomain).toBe(SUBSIDY);
    });

    it("23-4 분야 단추가 눌린 채면 분야 탭을 보고 와도 단추도 고른 곳도 남는다", async () => {
      const h = await mountView(buildAdapter({ unified: UNIFIED }));
      await click(unifiedPill(h.container));
      await press({ filter: OWN, picked: SUBSIDY });

      await click(buttonByText(h.container, "노무"));
      await click(unifiedPill(h.container));

      expect(lastProps().initialFilter).toBe(OWN);
      expect(lastProps().initialPicked).toBe(SUBSIDY);
      // 마지막으로 본 분야는 그대로 갱신된다.
      expect(lastProps().contextDomain).toBe("labor-subsidy");
    });

    it("23-5 말풍선으로 열고 「전체」를 누르면 기록할 곳 기본값이 말풍선의 분야이고, 탭을 다녀와도 「전체」가 남는다", async () => {
      const h = await mountView(buildAdapter({ unified: UNIFIED }), { initialView: "history" });
      expect(lastProps().initialFilter).toBe(OWN);

      await press({ filter: ALL_DOMAIN_FILTER, picked: null });
      await click(buttonByText(h.container, "기본정보"));
      await click(unifiedPill(h.container));

      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().contextDomain).toBe(OWN);
    });

    it("23-6 다른 업체(행)로 바뀌면 눌린 단추·고른 곳·마지막으로 본 분야가 남지 않는다", async () => {
      const adapter = buildAdapter({ unified: UNIFIED });
      const h = await mountView(adapter);
      await click(buttonByText(h.container, "정부지원금"));
      await click(unifiedPill(h.container));
      expect(lastProps().contextDomain).toBe(SUBSIDY);
      await press({ filter: SUBSIDY, picked: OWN });

      await h.rerenderWithRow(adapter, makeRow({ _id: "row-2" }));

      expect(lastProps().draftId).toBe("row-2");
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked ?? null).toBeNull();
      expect(lastProps().contextDomain).toBe(OWN);
    });

    it("23-7 같은 업체의 새 행이 내려와도 눌린 단추·고른 곳은 그대로다", async () => {
      const adapter = buildAdapter({ unified: UNIFIED });
      const h = await mountView(adapter);
      await click(unifiedPill(h.container));
      await press({ filter: SUBSIDY, picked: OWN });

      await h.rerenderWithRow(adapter, makeRow({ "03대표자명": "새 대표" }));
      await click(buttonByText(h.container, "기본정보"));
      await click(unifiedPill(h.container));

      expect(lastProps().initialFilter).toBe(SUBSIDY);
      expect(lastProps().initialPicked).toBe(OWN);
    });
  });

  describe("24 통합 히스토리 탭은 바깥 본문이 아닌 목록 안쪽만 스크롤되게 높이를 고정한다", () => {
    it("24-1 히스토리 탭에서는 모달 높이가 sm:h-[92vh]·본문이 overflow-hidden 이고, 기본정보로 옮기면 sm:h-auto·overflow-y-auto 로 돌아간다", async () => {
      const h = await mountView(buildAdapter({ unified: UNIFIED }));
      const modal = h.container.querySelector<HTMLElement>(".animate-modal-in");
      expect(modal?.className).toContain("sm:h-auto");
      expect(modal?.className).not.toContain("sm:h-[92vh]");

      await click(unifiedPill(h.container));
      const tab = fakeTab(h.container);
      expect(tab).not.toBeNull();
      expect(modal?.className).toContain("sm:h-[92vh]");
      expect(modal?.className).not.toContain("sm:h-auto");
      expect(tab?.closest(".overflow-y-auto")).toBeNull();

      await click(buttonByText(h.container, "기본정보"));
      expect(modal?.className).toContain("sm:h-auto");
      expect(modal?.className).not.toContain("sm:h-[92vh]");
    });
  });
});
