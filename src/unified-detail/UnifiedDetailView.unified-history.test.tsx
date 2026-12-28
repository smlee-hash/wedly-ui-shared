// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RowData } from "../collab/collab-table-core";
import { ALL_DOMAIN_FILTER } from "../unified/unified-history";
import type {
  ExtraTopTab,
  FieldOptionsBundle,
  SectionPanelProps,
  UnifiedDetailAdapter,
  UnifiedDetailApi,
  UnifiedHistoryConfig,
  UnifiedHistoryGroupContext,
  UnifiedHistorySourceSpec,
} from "./adapter-types";
import type { CustomerDetailLite } from "./lib/customer-detail";
import { DEFAULT_UNIFIED_SOURCE_BADGE, type DetailHistorySourcesInput } from "./lib/detail-history-sources";
import { DOMAIN_GROUPS } from "./lib/domain-config";
import type { UnifiedHistoryTabProps } from "./UnifiedHistoryTab";
import UnifiedDetailView from "./UnifiedDetailView";

// NO.847 S5c — 상세창 위 줄에 「히스토리」·「파일」 탭을 붙이는 일(adapter.components.unifiedHistory 가 있을 때만)을 잰다.
//  - 켜는 조건: 설정이 있고 새 등록이 아니며, 좁은 화면(compact)이거나 가운데 고정 조각이 있는 넓은 3칸일 때.
//  - 히스토리 탭은 UnifiedHistoryTab(여기서는 가짜), 연결부 목록은 진짜 buildDetailHistorySources, 파일 탭은 ErpFilesPanel(가짜).
// 진짜 UnifiedDetailView 를 쓰고, 이 시험과 무관한 곁가지(배럴 ../index, 히스토리 패널, 값 입력기, 파일 칸)만 비운다.
const mocks = vi.hoisted(() => ({
  getAuthUserName: vi.fn<() => Promise<string>>(),
  timeAgo: (iso: string) => `방금 ${iso}`,
  // 가짜 UnifiedHistoryTab 이 남기는 흔적 — 마운트·언마운트 횟수와 마지막으로 받은 props.
  tab: { mounts: 0, unmounts: 0, last: null as UnifiedHistoryTabProps | null },
  // 진짜 연결부 만들기에 들어온 입력을 부른 차례대로 적어 둔다.
  builds: [] as DetailHistorySourcesInput[],
}));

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
    timeAgo: mocks.timeAgo,
  };
});
vi.mock("./editors", () => ({ EditableFieldRow: () => null, BasicScopeBadge: () => null }));
vi.mock("./BasicFilesField", () => ({ default: () => null }));
vi.mock("./HistoryPanel", () => ({ default: () => null }));
vi.mock("./SectionHistoryPanel", () => ({ default: () => null }));
vi.mock("./CommonFieldsLauncher", () => ({ CommonFieldsLauncher: () => null }));
// 사용자 이름만 가짜로 바꾸고 나머지(연결부를 만드는 데 쓰는 함수들)는 진짜를 쓴다.
vi.mock("./lib/comment-history-adapter", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/comment-history-adapter")>();
  return { ...actual, getAuthUserName: mocks.getAuthUserName };
});
// 연결부 만들기는 진짜를 부르되 받은 입력을 적어 둔다.
vi.mock("./lib/detail-history-sources", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/detail-history-sources")>();
  return {
    ...actual,
    buildDetailHistorySources: (input: DetailHistorySourcesInput) => {
      mocks.builds.push(input);
      return actual.buildDetailHistorySources(input);
    },
  };
});
// 가짜 히스토리 탭 — 받은 값을 data- 속성으로 그리고, 마운트 횟수와 마지막 props 를 남긴다.
vi.mock("./UnifiedHistoryTab", async () => {
  const { createElement, useEffect } = await import("react");
  function FakeUnifiedHistoryTab(props: UnifiedHistoryTabProps) {
    useEffect(() => {
      mocks.tab.last = props;
    });
    useEffect(() => {
      mocks.tab.mounts += 1;
      return () => {
        mocks.tab.unmounts += 1;
      };
    }, []);
    return createElement(
      "div",
      {
        "data-fake-history": "",
        "data-keys": props.sources.map((s) => s.key).join(","),
        "data-initial-filter": props.initialFilter,
        "data-initial-picked": props.initialPicked ?? "",
        "data-context-domain": props.contextDomain ?? "",
        "data-draft-id": props.draftId,
      },
      `가짜 히스토리 ${props.currentUserName}`,
    );
  }
  return { UnifiedHistoryTab: FakeUnifiedHistoryTab };
});

const EXTRA_LABEL = "리포트·택스봇";
const OWN_DOMAIN = "tax-amendment";
const SUBSIDY = "government-subsidy";
const CUSTOM_ID = "dgrp_test";
const CUSTOM_LABEL = "새 분야";
const ACTIVE = "bg-wedly-bg-blue";
const GROUP_KEYS = DOMAIN_GROUPS.map((g) => g.key);
const GROUP_LABELS = DOMAIN_GROUPS.map((g) => g.label);

function labelOf(key: string): string {
  const group = DOMAIN_GROUPS.find((g) => g.key === key);
  if (!group) throw new Error(`분야 목록에 ${key} 가 없음`);
  return group.label;
}
const SUBSIDY_LABEL = labelOf(SUBSIDY);
const OWN_LABEL = labelOf(OWN_DOMAIN);

const EXTRA: ExtraTopTab = {
  key: "rt",
  label: EXTRA_LABEL,
  Component: () => <div data-extra-probe="">추가 탭 내용</div>,
};

function CenterStub() {
  return <div data-center-stub="" />;
}
function FilesStub() {
  return <div data-files-stub="" />;
}
// 정부지원금 분야만 앱 고유 패널로 바꾼다 — 받은 hiddenSubTabs 를 그대로 보여 준다(없으면 "none").
function SubsidyPanelStub(props: SectionPanelProps) {
  return <div data-fake-panel="" data-hidden-sub-tabs={props.hiddenSubTabs ? props.hiddenSubTabs.join(",") : "none"} />;
}

type DetailOpts = {
  /** 경정청구 행의 _commentCount */
  ownCommentCount?: number;
  /** 분야 행을 하나도 두지 않는다 */
  noRows?: boolean;
};

function detailOf(opts: DetailOpts = {}): CustomerDetailLite {
  return {
    key: "i:tax-amendment:row-1",
    bizno: "",
    company: "가상 주식회사",
    ceo: "가상 대표",
    phone: "",
    domainRows: opts.noRows
      ? []
      : [
          {
            domain: OWN_DOMAIN,
            domainLabel: OWN_LABEL,
            entryId: "ta-1",
            row: { _id: "ta-1", _commentCount: opts.ownCommentCount ?? 0 },
          },
          { domain: SUBSIDY, domainLabel: SUBSIDY_LABEL, entryId: "gs-1", row: { _id: "gs-1" } },
        ],
  };
}

function makeRow(id = "row-1", extra: Record<string, unknown> = {}): RowData {
  return { _id: id, "02상호명": "가상 주식회사", "03대표자명": "가상 대표", ...extra } as unknown as RowData;
}

function fakeSpec(): UnifiedHistorySourceSpec {
  return {
    adapter: {
      fetch: async () => ({ comments: [] }),
      create: async () => [],
      edit: async () => [],
      remove: async () => [],
    },
    writable: true,
  };
}

/** 정부지원금 연결부 함수가 받은 값을 남긴다 — 연결부를 몇 번 만들었는지와 마지막 ctx 를 본다. */
type Seen = { ctx: UnifiedHistoryGroupContext | null; builds: number };
function spyConfig(seen: Seen): UnifiedHistoryConfig {
  return {
    sources: {
      [SUBSIDY]: (ctx) => {
        seen.ctx = ctx;
        seen.builds += 1;
        return fakeSpec();
      },
    },
  };
}
function newSeen(): Seen {
  return { ctx: null, builds: 0 };
}

type AdapterOpts = {
  /** 통합 히스토리 설정 — 안 주면 설정이 없는 앱 */
  unified?: UnifiedHistoryConfig;
  /** 가운데 고정 조각 유무 — 기본 있음 */
  centerPanel?: boolean;
  extraTopTabs?: ExtraTopTab[];
  /** 정부지원금을 앱 고유 패널로 바꾼다 */
  subsidyPanel?: boolean;
  loadDomainRows?: UnifiedDetailApi["loadDomainRows"];
  /** 사업자번호 없는 분야의 행 칸 저장 — 안 주면 아무 일도 안 한다 */
  saveOwnField?: UnifiedDetailApi["saveOwnField"];
  /** 관리자가 만든 새 분야 */
  topCustom?: Array<{ id: string; label: string }>;
};

function buildAdapter(opts: AdapterOpts = {}): UnifiedDetailAdapter {
  const components: UnifiedDetailAdapter["components"] = {
    SettlementInfoTab: () => null,
    MeetingsTab: () => null,
    ErpFilesPanel: FilesStub,
    SectionSettlementTab: () => null,
  };
  if (opts.centerPanel !== false) components.wideCenterPanel = CenterStub;
  if (opts.extraTopTabs) components.extraTopTabs = opts.extraTopTabs;
  if (opts.unified) components.unifiedHistory = opts.unified;
  if (opts.subsidyPanel) components.sectionPanels = { [SUBSIDY]: SubsidyPanelStub };
  const adapter: Partial<UnifiedDetailAdapter> = {
    appName: "ERP",
    ownDomain: OWN_DOMAIN,
    ownColumns: [],
    configScope: "unified-history",
    domains: [{ key: OWN_DOMAIN, label: OWN_LABEL, domains: [OWN_DOMAIN] }],
    api: {
      loadDomainRows: opts.loadDomainRows ?? (async () => detailOf()),
      getCachedDomainRows: () => null,
      loadTabConfig: async () => ({ data: opts.topCustom ? { topCustom: opts.topCustom } : {} }),
      saveTabConfig: async () => {},
      loadColumnConfig: async () => ({ data: {} }),
      saveColumnConfig: async () => {},
      loadManagers: async () => [],
      loadBasicStore: async () => null,
      saveOwnField: opts.saveOwnField ?? (async () => {}),
    } as Partial<UnifiedDetailApi> as UnifiedDetailApi,
    fieldOptions: {} as FieldOptionsBundle,
    ownTieredFieldsPath: () => "synthetic://contract-fields",
    components,
    ownFileFields: [],
    getAllFiles: () => [],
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

// 운영자 여부는 상세창이 /api/auth/me 로 직접 묻는다 — 그 답만 시험이 정한다.
function stubFetch(admin: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => ({
      ok: true,
      status: 200,
      json: async () => (url === "/api/auth/me" ? { role: admin ? "ADMIN" : "USER" } : { success: true, data: {} }),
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

type ViewProps = Partial<ComponentProps<typeof UnifiedDetailView>>;
type MountOpts = { layout?: "wide" | "compact"; desktop?: boolean; isNew?: boolean; admin?: boolean; view?: ViewProps };

async function mountView(adapter: UnifiedDetailAdapter, opts: MountOpts = {}) {
  setViewport(opts.desktop ?? true);
  stubFetch(opts.admin ?? false);
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ root, container });
  const row = opts.isNew ? ({} as RowData) : makeRow();
  const view = (nextRow: RowData, nextAdapter: UnifiedDetailAdapter, nextView: ViewProps) => (
    <UnifiedDetailView
      row={nextRow}
      onClose={() => {}}
      adapter={nextAdapter}
      isNew={opts.isNew}
      layout={opts.layout ?? "wide"}
      {...nextView}
    />
  );
  await act(async () => {
    root.render(view(row, adapter, opts.view ?? {}));
  });
  await settle();
  return {
    container,
    row,
    /** 같은 상세창에 다른 row·어댑터·속성을 다시 넘긴다. */
    async rerender(nextRow: RowData, nextAdapter: UnifiedDetailAdapter, nextView: ViewProps = opts.view ?? {}) {
      await act(async () => {
        root.render(view(nextRow, nextAdapter, nextView));
      });
      await settle();
    },
  };
}

const buttonsByText = (container: HTMLElement, text: string) =>
  Array.from(container.querySelectorAll("button")).filter((b) => b.textContent === text);

function only(container: HTMLElement, text: string): HTMLButtonElement {
  const found = buttonsByText(container, text);
  if (found.length !== 1) throw new Error(`「${text}」 단추가 ${found.length}개 — 화면 구성이 바뀌었는지 확인`);
  return found[0];
}

/** 위 줄의 「히스토리」·「파일」 알약. */
function pill(container: HTMLElement, id: "history" | "files"): HTMLButtonElement {
  const el = container.querySelector(`[data-unified-tab="${id}"]`);
  if (!(el instanceof HTMLButtonElement)) throw new Error(`data-unified-tab="${id}" 알약이 없음`);
  return el;
}
const pillCount = (container: HTMLElement) => container.querySelectorAll("[data-unified-tab]").length;

/** 위쪽 탭 줄 — 「분야」 구분 표식(◆)의 부모. */
function tabRow(container: HTMLElement): HTMLElement {
  const row = container.querySelector('span[title="분야"]')?.parentElement;
  if (!row) throw new Error("위쪽 탭 줄(분야 구분 표식)이 없음 — 화면 구성이 바뀌었는지 확인");
  return row;
}
const rowButtons = (row: HTMLElement) =>
  Array.from(row.children).filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement);
const rowLabels = (container: HTMLElement) => rowButtons(tabRow(container)).map((b) => b.textContent ?? "");

/** 넓은 화면 오른쪽 둘째 줄 — 「계약정보」 단추의 부모. */
function sideRowLabels(container: HTMLElement): string[] {
  const row = only(container, "계약정보").parentElement;
  if (!row) throw new Error("오른쪽 둘째 줄이 없음");
  return rowButtons(row).map((b) => b.textContent ?? "");
}

const fakeCount = (container: HTMLElement) => container.querySelectorAll("[data-fake-history]").length;
function fakeHistory(container: HTMLElement): HTMLElement {
  const el = container.querySelector("[data-fake-history]");
  if (!(el instanceof HTMLElement)) throw new Error("가짜 히스토리 탭이 없음");
  return el;
}
const spinnerCount = (container: HTMLElement) => container.querySelectorAll("svg.animate-spin").length;

function lastProps(): UnifiedHistoryTabProps {
  if (!mocks.tab.last) throw new Error("가짜 히스토리 탭이 받은 값이 없음");
  return mocks.tab.last;
}

beforeEach(() => {
  savedMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");
  savedActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = true;
  mocks.tab.mounts = 0;
  mocks.tab.unmounts = 0;
  mocks.tab.last = null;
  mocks.builds.length = 0;
  mocks.getAuthUserName.mockReset();
  mocks.getAuthUserName.mockResolvedValue("테스터");
  stubFetch(false);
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

describe("UnifiedDetailView — 통합 「히스토리」·「파일」 위 탭", () => {
  it("1. 넓은 화면(2분할)에서 위 줄 순서가 기본정보 → 히스토리 → 파일 → 추가 탭 → ◆ → 분야 알약이다", async () => {
    const h = await mountView(buildAdapter({ unified: {}, extraTopTabs: [EXTRA] }));

    expect(rowLabels(h.container)).toEqual(["기본정보", "히스토리", "파일", EXTRA_LABEL, ...GROUP_LABELS]);
    const history = pill(h.container, "history");
    const files = pill(h.container, "files");
    expect(history.textContent).toBe("히스토리");
    expect(history.getAttribute("type")).toBe("button");
    expect(files.textContent).toBe("파일");
    expect(files.getAttribute("type")).toBe("button");
    expect(pillCount(h.container)).toBe(2);
    // 기본정보 → 히스토리 → 파일 → 추가 탭 → ◆ 표식이 바로 이어진다.
    expect(only(h.container, "기본정보").nextElementSibling).toBe(history);
    expect(history.nextElementSibling).toBe(files);
    expect(files.nextElementSibling?.textContent).toBe(EXTRA_LABEL);
    expect(only(h.container, EXTRA_LABEL).nextElementSibling?.getAttribute("title")).toBe("분야");
    // 모양은 추가 탭 단추와 같다(둘 다 꺼진 상태).
    expect(history.className).toBe(only(h.container, EXTRA_LABEL).className);
  });

  it("2. 좁은 창(narrowSwitch)에서는 위 줄 맨 앞이 히스토리 → 파일 → 추가 탭 → ◆ → 분야 알약이다", async () => {
    const h = await mountView(buildAdapter({ unified: {}, extraTopTabs: [EXTRA] }), { desktop: false });

    expect(rowLabels(h.container)).toEqual(["히스토리", "파일", EXTRA_LABEL, ...GROUP_LABELS]);
    expect(pill(h.container, "history").previousElementSibling).toBeNull();
    expect(only(h.container, EXTRA_LABEL).nextElementSibling?.getAttribute("title")).toBe("분야");
  });

  it("2. 가운데 고정 조각이 없는 넓은 화면은 unifiedHistory 를 줘도 지금 화면 그대로다", async () => {
    const h = await mountView(buildAdapter({ unified: {}, centerPanel: false }));

    expect(pillCount(h.container)).toBe(0);
    expect(h.container.querySelector('span[title="분야"]')).toBeNull();
    // 오른쪽 둘째 줄의 「히스토리」·「파일」 단추도 그대로다.
    expect(buttonsByText(h.container, "히스토리").length).toBeGreaterThan(0);
    expect(buttonsByText(h.container, "파일").length).toBeGreaterThan(0);
    expect(mocks.getAuthUserName).toHaveBeenCalledTimes(0);
  });

  it("3. 좁은 화면(compact)에서 위 줄 순서가 기본정보 → 히스토리 → 파일 → ◆ → 분야 알약이고 모양은 기본정보 단추와 같다", async () => {
    const h = await mountView(buildAdapter({ unified: {} }), { layout: "compact" });

    expect(rowLabels(h.container)).toEqual(["기본정보", "히스토리", "파일", ...GROUP_LABELS]);
    const history = pill(h.container, "history");
    const files = pill(h.container, "files");
    expect(files.nextElementSibling?.getAttribute("title")).toBe("분야");
    // 기본정보 단추(켜진 상태)에서 켜짐 글자만 꺼짐 글자로 바꾸면 알약과 같다.
    const basic = only(h.container, "기본정보");
    expect(basic.className).toContain(ACTIVE);
    expect(basic.className.replace("bg-wedly-bg-blue text-wedly-accent-ink", "text-wedly-t2 hover:bg-wedly-bg-gray hover:text-wedly-t2")).toBe(
      history.className,
    );
    expect(files.className).toBe(history.className);
  });

  it("4. unifiedHistory 를 안 주면 알약이 하나도 없고 오른쪽 둘째 줄에 「히스토리」·「파일」 단추가 지금처럼 있다", async () => {
    const h = await mountView(buildAdapter({ subsidyPanel: true }));
    await click(only(h.container, SUBSIDY_LABEL));

    expect(pillCount(h.container)).toBe(0);
    expect(sideRowLabels(h.container)).toEqual(["히스토리", "계약정보", "정산정보", "환불정보", "미팅정보", "파일"]);
    expect(rowLabels(h.container)).toEqual(["기본정보", ...GROUP_LABELS]);
    expect(mocks.getAuthUserName).toHaveBeenCalledTimes(0);
  });

  it("4. 설정이 없는 compact 도 알약이 없고 분야 패널에 hiddenSubTabs 를 넘기지 않는다", async () => {
    const h = await mountView(buildAdapter({ subsidyPanel: true }), { layout: "compact" });
    await click(only(h.container, SUBSIDY_LABEL));

    expect(pillCount(h.container)).toBe(0);
    expect(h.container.querySelector("[data-fake-panel]")?.getAttribute("data-hidden-sub-tabs")).toBe("none");
  });

  it("5. 새 등록(isNew)이면 unifiedHistory 를 줘도 알약이 없고 사용자 이름도 묻지 않는다", async () => {
    const h = await mountView(buildAdapter({ unified: {} }), { isNew: true });

    expect(pillCount(h.container)).toBe(0);
    expect(mocks.getAuthUserName).toHaveBeenCalledTimes(0);
  });

  it("6. 히스토리 알약을 누르면 가짜 탭이 보이고, 받은 sources 는 화면 분야 순서(사용자 정의 분야 뺀)이며 draftId 가 entryId 다", async () => {
    const h = await mountView(buildAdapter({ unified: {}, topCustom: [{ id: CUSTOM_ID, label: CUSTOM_LABEL }] }));
    expect(fakeCount(h.container)).toBe(0);
    // 사용자 정의 분야는 알약으로는 보이지만 연결부에서는 빠진다.
    expect(rowLabels(h.container)).toEqual(["기본정보", "히스토리", "파일", ...GROUP_LABELS, CUSTOM_LABEL]);

    await click(pill(h.container, "history"));

    expect(fakeCount(h.container)).toBe(1);
    expect(fakeHistory(h.container).getAttribute("data-keys")).toBe(GROUP_KEYS.join(","));
    expect(fakeHistory(h.container).getAttribute("data-draft-id")).toBe("row-1");
    expect(fakeHistory(h.container).getAttribute("data-initial-filter")).toBe(ALL_DOMAIN_FILTER);
    expect(pill(h.container, "history").className).toContain(ACTIVE);
    expect(only(h.container, "기본정보").className).not.toContain(ACTIVE);
    const props = lastProps();
    expect(props.sources.map((s) => s.key)).toEqual(GROUP_KEYS);
    expect(props.currentUserName).toBe("테스터");
    expect(props.ownSource).toBe("erp");
    expect(props.isAdmin).toBe(false);
    expect(props.pollingIntervalMs).toBe(5000);
    expect(props.enableImagePaste).toBe(true);
    expect(props.timeFormatter).toBe(mocks.timeAgo);
    expect(props.sourceBadge).toBe(DEFAULT_UNIFIED_SOURCE_BADGE);
    // 앱이 켜지 않으면 작성칸은 늘 펼쳐져 있다.
    expect(props.collapsibleComposer).toBeUndefined();
    // 카톡 보고문·대화창 통로는 분야 연결부가 갖는다 — 탭에는 안 넘긴다.
    expect(props.buildKakaoReport).toBeUndefined();
    expect(props.confirmDialog).toBeUndefined();
    expect(props.alertDialog).toBeUndefined();
  });

  it("6. 앱 설정의 ownSource·sourceBadge·foreignWriteHint·itemFooter·collapsibleComposer 를 그대로 넘긴다", async () => {
    const badge = { label: "ERP", isForeign: (s?: string) => s === "erp" };
    const hint = () => "안내";
    const footer = () => "통화 줄";
    const h = await mountView(
      buildAdapter({
        unified: { ownSource: "hive", sourceBadge: badge, foreignWriteHint: hint, itemFooter: footer, collapsibleComposer: true },
      }),
    );

    await click(pill(h.container, "history"));

    const props = lastProps();
    expect(props.ownSource).toBe("hive");
    expect(props.sourceBadge).toBe(badge);
    expect(props.foreignWriteHint).toBe(hint);
    expect(props.itemFooter).toBe(footer);
    expect(props.collapsibleComposer).toBe(true);
  });

  it("6. 사업자번호가 없으면 「이 화면에만 저장」 안내를 한 번 보이고, 있으면 보이지 않는다", async () => {
    const noBizno = await mountView(buildAdapter({ unified: {} }));
    await click(pill(noBizno.container, "history"));
    expect((noBizno.container.textContent ?? "").split("사업자번호가 없어 지금은 이 화면에만 저장됩니다").length - 1).toBe(1);

    const withBizno = await mountView(buildAdapter({ unified: {} }), {
      view: { row: makeRow("row-1", { "15사업자번호": "123-45-67890" }) },
    });
    await click(pill(withBizno.container, "history"));
    expect(fakeCount(withBizno.container)).toBe(1);
    expect(withBizno.container.textContent ?? "").not.toContain("사업자번호가 없어 지금은 이 화면에만 저장됩니다");
  });

  it("7. 사용자 이름이 오기 전에는 가짜가 안 보이고 Spinner 가 보이며, 오면 가짜가 나타난다", async () => {
    let release: (name: string) => void = () => {};
    mocks.getAuthUserName.mockReturnValue(
      new Promise<string>((resolve) => {
        release = resolve;
      }),
    );
    const h = await mountView(buildAdapter({ unified: {} }));

    await click(pill(h.container, "history"));
    expect(fakeCount(h.container)).toBe(0);
    expect(h.container.textContent ?? "").toContain("불러오는 중...");

    await act(async () => {
      release("테스터");
    });
    await settle();

    expect(fakeCount(h.container)).toBe(1);
    expect(h.container.textContent ?? "").not.toContain("불러오는 중...");
    expect(fakeHistory(h.container).textContent).toBe("가짜 히스토리 테스터");
  });

  it("8. openOnHistory 이고 자기 분야에 댓글이 있으면 히스토리 탭이 열리고 처음 필터가 자기 분야 키다", async () => {
    const adapter = buildAdapter({ unified: {}, loadDomainRows: async () => detailOf({ ownCommentCount: 2 }) });
    const h = await mountView(adapter, { view: { openOnHistory: true } });

    expect(fakeCount(h.container)).toBe(1);
    expect(lastProps().initialFilter).toBe(OWN_DOMAIN);
    expect(fakeHistory(h.container).getAttribute("data-initial-filter")).toBe(OWN_DOMAIN);
    expect(pill(h.container, "history").className).toContain(ACTIVE);
  });

  it("8. openOnHistory 인데 히스토리도 행도 없으면 히스토리 탭이 열리고 처음 필터가 「전체」다", async () => {
    const adapter = buildAdapter({ unified: {}, loadDomainRows: async () => detailOf({ noRows: true }) });
    const h = await mountView(adapter, { view: { openOnHistory: true } });

    expect(fakeCount(h.container)).toBe(1);
    expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
    expect(pill(h.container, "history").className).toContain(ACTIVE);
  });

  it("8. openOnHistory 의 우선 분야(historyPreferredGroup)에 댓글이 있으면 그 분야 단추가 눌린 채 열린다", async () => {
    const adapter = buildAdapter({
      unified: {},
      loadDomainRows: async () => {
        const base = detailOf({ ownCommentCount: 2 });
        base.domainRows[1].row = { _id: "gs-1", _commentCount: 1 };
        return base;
      },
    });
    const h = await mountView(adapter, { view: { openOnHistory: true, historyPreferredGroup: SUBSIDY } });

    expect(fakeCount(h.container)).toBe(1);
    expect(lastProps().initialFilter).toBe(SUBSIDY);
  });

  it("9. 넓은 화면에서 분야 알약을 누르면 오른쪽 둘째 줄에 「히스토리」·「파일」 단추가 없고 세부 탭만 있다", async () => {
    const h = await mountView(buildAdapter({ unified: spyConfig(newSeen()), subsidyPanel: true }));

    await click(only(h.container, SUBSIDY_LABEL));

    expect(sideRowLabels(h.container)).toEqual(["계약정보", "정산정보", "환불정보", "미팅정보"]);
    // 위 줄 알약은 그대로 있다.
    expect(pillCount(h.container)).toBe(2);
    expect(h.container.querySelector("[data-fake-panel]")?.getAttribute("data-hidden-sub-tabs")).toBe("history,files");
    expect(only(h.container, SUBSIDY_LABEL).className).toContain(ACTIVE);
    expect(pill(h.container, "history").className).not.toContain(ACTIVE);
  });

  it("10. compact 에서 분야 패널은 히스토리·파일 하위 탭을 숨기라는 값을 받는다", async () => {
    const h = await mountView(buildAdapter({ unified: spyConfig(newSeen()), subsidyPanel: true }), { layout: "compact" });

    await click(only(h.container, SUBSIDY_LABEL));

    expect(h.container.querySelector("[data-fake-panel]")?.getAttribute("data-hidden-sub-tabs")).toBe("history,files");
    // 통합 탭 쪽 알약은 그대로 둘 다 있다.
    expect(pillCount(h.container)).toBe(2);
  });

  it("10. compact 에서 통합 탭을 보는 동안 분야 탭의 Spinner 가 겹쳐 뜨지 않는다", async () => {
    const pending = vi.fn<UnifiedDetailApi["loadDomainRows"]>(() => new Promise<CustomerDetailLite | null>(() => {}));
    const h = await mountView(buildAdapter({ unified: {}, loadDomainRows: pending }), { layout: "compact" });

    await click(pill(h.container, "history"));

    // 상세를 아직 못 읽어 연결부가 없다 — Spinner 는 통합 탭 것 하나뿐이다.
    expect(fakeCount(h.container)).toBe(0);
    expect(spinnerCount(h.container)).toBe(1);
  });

  it("10. compact 에서 상세를 못 읽어 오류가 있으면 오류 안내만 보이고 히스토리 블록은 그리지 않는다", async () => {
    const failing = vi.fn<UnifiedDetailApi["loadDomainRows"]>(async () => {
      throw new Error("읽기 실패");
    });
    const h = await mountView(buildAdapter({ unified: {}, loadDomainRows: failing }), { layout: "compact" });

    await click(pill(h.container, "history"));

    expect(h.container.textContent ?? "").toContain("정보를 불러오지 못했습니다");
    expect(fakeCount(h.container)).toBe(0);
    expect(spinnerCount(h.container)).toBe(0);
  });

  it.each([
    { name: "넓은 화면", layout: "wide" as const },
    { name: "compact", layout: "compact" as const },
  ])("11. $name 에서 파일 알약을 누르면 ErpFilesPanel 이 보이고 히스토리 탭은 내려간다", async ({ layout }) => {
    const h = await mountView(buildAdapter({ unified: {} }), { layout });
    await click(pill(h.container, "history"));
    expect(fakeCount(h.container)).toBe(1);

    await click(pill(h.container, "files"));

    expect(h.container.querySelectorAll("[data-files-stub]")).toHaveLength(1);
    expect(fakeCount(h.container)).toBe(0);
    expect(pill(h.container, "files").className).toContain(ACTIVE);
    expect(pill(h.container, "history").className).not.toContain(ACTIVE);
  });

  it("12. row 의 _id 가 바뀌면 가짜 탭이 새로 마운트되고 처음 필터가 「전체」로 돌아온다", async () => {
    const adapter = buildAdapter({ unified: {}, loadDomainRows: async () => detailOf({ ownCommentCount: 2 }) });
    const h = await mountView(adapter, { view: { openOnHistory: true } });
    expect(mocks.tab.mounts).toBe(1);
    expect(lastProps().initialFilter).toBe(OWN_DOMAIN);
    expect(lastProps().draftId).toBe("row-1");

    await h.rerender(makeRow("row-2"), adapter);

    expect(fakeCount(h.container)).toBe(1);
    expect(mocks.tab.mounts).toBe(2);
    expect(mocks.tab.unmounts).toBe(1);
    expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
    expect(lastProps().draftId).toBe("row-2");
  });

  it("13. 저장 뒤 상세가 조용히 다시 읽혀도(같은 분야 행) 가짜가 새로 마운트되지 않고 sources 는 같은 배열이다", async () => {
    const seen = newSeen();
    const load = vi.fn<UnifiedDetailApi["loadDomainRows"]>(async () => detailOf());
    const h = await mountView(buildAdapter({ unified: spyConfig(seen), loadDomainRows: load }));
    await click(pill(h.container, "history"));
    const before = lastProps().sources;
    const buildsBefore = seen.builds;
    const loadsBefore = load.mock.calls.length;
    expect(mocks.tab.mounts).toBe(1);

    // 저장 뒤 다시 읽은 상세는 행 id 가 같고 댓글 칸만 다르다.
    load.mockImplementation(async () => detailOf({ ownCommentCount: 7 }));
    await act(async () => {
      seen.ctx?.onSaved();
    });
    await settle();

    // 상세는 다시 읽었지만(조용히) 연결부는 그대로다.
    expect(load.mock.calls.length).toBeGreaterThan(loadsBefore);
    expect(mocks.tab.mounts).toBe(1);
    expect(mocks.tab.unmounts).toBe(0);
    expect(lastProps().sources).toBe(before);
    expect(seen.builds).toBe(buildsBefore);
  });

  it("13. 부모의 onSaved 가 새 함수로 바뀌어도 연결부는 새로 안 만들어지고, 저장 뒤 처리는 새 onSaved 를 부른다", async () => {
    const seen = newSeen();
    const oldSaved = vi.fn<() => void>();
    const newSaved = vi.fn<() => void>();
    const adapter = buildAdapter({ unified: spyConfig(seen) });
    const h = await mountView(adapter, { view: { onSaved: oldSaved } });
    await click(pill(h.container, "history"));
    const before = lastProps().sources;
    const buildsBefore = seen.builds;

    await h.rerender(h.row, adapter, { onSaved: newSaved });

    expect(lastProps().sources).toBe(before);
    expect(seen.builds).toBe(buildsBefore);
    expect(mocks.tab.mounts).toBe(1);

    await act(async () => {
      seen.ctx?.onSaved();
    });
    await settle();

    expect(newSaved).toHaveBeenCalledTimes(1);
    expect(oldSaved).toHaveBeenCalledTimes(0);
  });

  it("14. 정부지원금 분야 알약을 눌렀다가 히스토리 알약을 누르면 contextDomain 이 그 분야 키다", async () => {
    const h = await mountView(buildAdapter({ unified: spyConfig(newSeen()), subsidyPanel: true }));
    await click(only(h.container, SUBSIDY_LABEL));

    await click(pill(h.container, "history"));
    expect(lastProps().contextDomain).toBe(SUBSIDY);
    expect(fakeHistory(h.container).getAttribute("data-context-domain")).toBe(SUBSIDY);

    // 기본정보·추가 탭을 거쳐 와도 마지막으로 본 분야는 남는다.
    await click(only(h.container, "기본정보"));
    await click(pill(h.container, "history"));
    expect(lastProps().contextDomain).toBe(SUBSIDY);
  });

  it("14. 분야를 본 적이 없으면 contextDomain 은 우선 분야, 그것도 없으면 쓸 수 있는 첫 분야다", async () => {
    const preferred = await mountView(buildAdapter({ unified: {} }), { view: { historyPreferredGroup: "cert" } });
    await click(pill(preferred.container, "history"));
    expect(lastProps().contextDomain).toBe("cert");

    const first = await mountView(buildAdapter({ unified: { readOnlyGroups: [OWN_DOMAIN] } }));
    await click(pill(first.container, "history"));
    expect(lastProps().contextDomain).toBe(SUBSIDY);
  });

  describe("14b. 고른 분야 단추·기록할 곳이 창을 닫을 때까지 남는다(NO.847)", () => {
    /** 히스토리 탭 안에서 사람이 단추를 누르거나 기록할 곳을 고른 것을 흉내 낸다 — 가짜 탭이 받은 onViewChange 를 부른다. */
    async function press(view: { filter: string; picked: string | null }) {
      const onViewChange = lastProps().onViewChange;
      if (!onViewChange) throw new Error("히스토리 탭이 onViewChange 를 받지 못함");
      await act(async () => {
        onViewChange(view);
      });
      await settle();
    }
    const CERT_LABEL = labelOf("cert");

    it("처음 열면 「전체」·고른 곳 없음으로 시작하고, 단추를 고른 뒤 기본정보를 갔다 와도 그 단추가 눌려 있다", async () => {
      const h = await mountView(buildAdapter({ unified: {}, subsidyPanel: true }));
      await click(pill(h.container, "history"));
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked ?? null).toBeNull();
      expect(typeof lastProps().onViewChange).toBe("function");
      expect(mocks.tab.mounts).toBe(1);

      await press({ filter: SUBSIDY, picked: null });
      await click(only(h.container, "기본정보"));
      expect(fakeCount(h.container)).toBe(0);
      await click(pill(h.container, "history"));

      // 부품이 새로 만들어졌는데도 마지막으로 누른 단추가 이어진다.
      expect(mocks.tab.mounts).toBe(2);
      expect(mocks.tab.unmounts).toBe(1);
      expect(lastProps().initialFilter).toBe(SUBSIDY);
      expect(fakeHistory(h.container).getAttribute("data-initial-filter")).toBe(SUBSIDY);
      expect(lastProps().initialPicked ?? null).toBeNull();
    });

    it("「전체」에서 기록할 곳을 고른 뒤 기본정보·파일 탭을 갔다 오면 고른 곳이 남는다", async () => {
      const h = await mountView(buildAdapter({ unified: {}, subsidyPanel: true }));
      await click(pill(h.container, "history"));
      await press({ filter: ALL_DOMAIN_FILTER, picked: "cert" });

      await click(only(h.container, "기본정보"));
      await click(pill(h.container, "history"));
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked).toBe("cert");
      expect(fakeHistory(h.container).getAttribute("data-initial-picked")).toBe("cert");

      await click(pill(h.container, "files"));
      await click(pill(h.container, "history"));
      expect(mocks.tab.mounts).toBe(3);
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked).toBe("cert");
    });

    it("「전체」가 눌린 채 기록할 곳을 고르고 분야 탭을 보고 오면, 고른 곳은 지워지고 방금 본 분야가 기본 기록할 곳이다", async () => {
      // 정부지원금은 앱 고유 패널이라 연결부를 직접 줘야 기록할 곳 목록에 든다(안 주면 contextDomain 이 첫 분야로 빠진다).
      const h = await mountView(buildAdapter({ unified: spyConfig(newSeen()), subsidyPanel: true }));
      await click(pill(h.container, "history"));
      await press({ filter: ALL_DOMAIN_FILTER, picked: "cert" });

      await click(only(h.container, SUBSIDY_LABEL));
      await click(pill(h.container, "history"));

      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked ?? null).toBeNull();
      expect(lastProps().contextDomain).toBe(SUBSIDY);
      expect(fakeHistory(h.container).getAttribute("data-initial-picked")).toBe("");
    });

    it("분야 단추가 눌린 채 기록할 곳을 고르고 분야 탭을 보고 오면 단추도 고른 곳도 남는다", async () => {
      const h = await mountView(buildAdapter({ unified: spyConfig(newSeen()), subsidyPanel: true }));
      await click(pill(h.container, "history"));
      await press({ filter: OWN_DOMAIN, picked: "cert" });

      await click(only(h.container, SUBSIDY_LABEL));
      await click(pill(h.container, "history"));

      expect(lastProps().initialFilter).toBe(OWN_DOMAIN);
      expect(lastProps().initialPicked).toBe("cert");
      // 마지막으로 본 분야는 그대로 갱신된다.
      expect(lastProps().contextDomain).toBe(SUBSIDY);
    });

    it("분야 단추를 눌러 고른 곳이 풀린 뒤에는 분야 탭을 다녀와도 고른 곳이 없다", async () => {
      const h = await mountView(buildAdapter({ unified: {}, subsidyPanel: true }));
      await click(pill(h.container, "history"));
      await press({ filter: ALL_DOMAIN_FILTER, picked: "cert" });
      await press({ filter: SUBSIDY, picked: null });

      await click(only(h.container, CERT_LABEL));
      await click(pill(h.container, "history"));

      expect(lastProps().initialFilter).toBe(SUBSIDY);
      expect(lastProps().initialPicked ?? null).toBeNull();
    });

    it("목록 말풍선으로 열면 그 분야가 마지막으로 본 분야다 — 우선 분야에 기록이 없어 다른 분야가 골라져도 「전체」를 누르면 기록할 곳이 말풍선 분야다", async () => {
      const adapter = buildAdapter({ unified: {}, loadDomainRows: async () => detailOf({ ownCommentCount: 2 }) });
      const h = await mountView(adapter, { view: { openOnHistory: true, historyPreferredGroup: SUBSIDY } });

      // 우선 분야(정부지원금)에는 기록이 없어 기록이 있는 경정청구가 골라진다.
      expect(lastProps().initialFilter).toBe(OWN_DOMAIN);
      expect(lastProps().initialPicked ?? null).toBeNull();
      expect(lastProps().contextDomain).toBe(OWN_DOMAIN);

      await press({ filter: ALL_DOMAIN_FILTER, picked: null });
      await click(only(h.container, "기본정보"));
      await click(pill(h.container, "history"));
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().contextDomain).toBe(OWN_DOMAIN);
    });

    it("다른 회사(행)로 바뀌면 눌린 단추도 고른 곳도 「전체」·없음으로 돌아온다", async () => {
      const adapter = buildAdapter({ unified: {}, subsidyPanel: true });
      const h = await mountView(adapter);
      await click(pill(h.container, "history"));
      await press({ filter: SUBSIDY, picked: "cert" });

      await h.rerender(makeRow("row-2"), adapter);

      expect(fakeCount(h.container)).toBe(1);
      expect(lastProps().draftId).toBe("row-2");
      expect(lastProps().initialFilter).toBe(ALL_DOMAIN_FILTER);
      expect(lastProps().initialPicked ?? null).toBeNull();
    });

    it("다른 회사(행)로 바뀌면 앞 회사에서 마지막으로 본 분야가 기록할 곳 기본값으로 남지 않는다", async () => {
      const adapter = buildAdapter({ unified: spyConfig(newSeen()), subsidyPanel: true });
      const h = await mountView(adapter);
      await click(pill(h.container, "history"));
      const firstDefault = lastProps().contextDomain;
      expect(firstDefault).not.toBe(SUBSIDY);
      await click(only(h.container, SUBSIDY_LABEL));
      await click(pill(h.container, "history"));
      expect(lastProps().contextDomain).toBe(SUBSIDY);

      await h.rerender(makeRow("row-2"), adapter);

      expect(lastProps().draftId).toBe("row-2");
      expect(lastProps().contextDomain).toBe(firstDefault);
    });
  });

  it("15. 추가 탭 단추는 그대로 동작한다 — 누르면 내용이 보이고 히스토리 알약을 누르면 내려간다", async () => {
    const h = await mountView(buildAdapter({ unified: {}, extraTopTabs: [EXTRA] }));

    await click(only(h.container, EXTRA_LABEL));
    expect(h.container.querySelectorAll("[data-extra-probe]")).toHaveLength(1);
    expect(only(h.container, EXTRA_LABEL).className).toContain(ACTIVE);
    expect(pill(h.container, "history").className).not.toContain(ACTIVE);
    expect(fakeCount(h.container)).toBe(0);

    await click(pill(h.container, "history"));
    expect(h.container.querySelectorAll("[data-extra-probe]")).toHaveLength(0);
    expect(fakeCount(h.container)).toBe(1);
  });

  it.each([
    { name: "2분할(기본정보를 합친 화면)", desktop: true, backLabel: "기본정보" },
    { name: "좁은 창(첫 분야로 돌아간다)", desktop: false, backLabel: OWN_LABEL },
  ])("16. $name 에서 히스토리 탭을 보다가 unifiedHistory 없는 어댑터로 바뀌면 알약이 사라지고 기본 탭으로 돌아간다", async ({ desktop, backLabel }) => {
    const h = await mountView(buildAdapter({ unified: {} }), { desktop });
    await click(pill(h.container, "history"));
    expect(fakeCount(h.container)).toBe(1);

    await h.rerender(h.row, buildAdapter());

    expect(pillCount(h.container)).toBe(0);
    expect(fakeCount(h.container)).toBe(0);
    expect(only(h.container, backLabel).className).toContain(ACTIVE);
  });

  it("17. 상세 읽기가 성공이면 연결부 함수가 받는 rowsLoadFailed 는 false 다", async () => {
    const seen = newSeen();
    const h = await mountView(buildAdapter({ unified: spyConfig(seen) }));

    await click(pill(h.container, "history"));

    expect(seen.ctx?.rowsLoadFailed).toBe(false);
    expect(seen.ctx?.entryId).toBe("row-1");
    expect(seen.ctx?.currentUserName).toBe("테스터");
    expect(seen.ctx?.isAdmin).toBe(false);
    expect(seen.ctx?.group.key).toBe(SUBSIDY);
    expect(seen.ctx?.rows.map((r) => r.entryId)).toEqual(["gs-1"]);
    expect(seen.ctx?.allRows.map((r) => r.entryId)).toEqual(["ta-1", "gs-1"]);
  });

  it("17. 저장 뒤 다시 읽기가 실패하면 연결부를 새로 만들어 rowsLoadFailed 가 true 가 되고, 다시 읽으면 false 로 되돌린다", async () => {
    const seen = newSeen();
    const load = vi.fn<UnifiedDetailApi["loadDomainRows"]>(async () => detailOf());
    const h = await mountView(buildAdapter({ unified: spyConfig(seen), loadDomainRows: load }));
    await click(pill(h.container, "history"));
    const first = lastProps().sources;
    expect(seen.ctx?.rowsLoadFailed).toBe(false);

    load.mockRejectedValue(new Error("읽기 실패"));
    await act(async () => {
      seen.ctx?.onSaved();
    });
    await settle();

    expect(seen.ctx?.rowsLoadFailed).toBe(true);
    const failed = lastProps().sources;
    expect(failed).not.toBe(first);
    expect(mocks.tab.mounts).toBe(1);

    load.mockResolvedValue(detailOf());
    await act(async () => {
      seen.ctx?.onSaved();
    });
    await settle();

    expect(seen.ctx?.rowsLoadFailed).toBe(false);
    expect(lastProps().sources).not.toBe(failed);
  });

  it("18. 상세가 「못 찾음」(loadDomainRows 가 null)이어도 「히스토리」 탭은 영원히 돌지 않고 빈 줄로 열린다", async () => {
    // 못 찾음은 실패가 아니다(rowsLoadFailed 가 아님) — 통합이 꺼진 옛 길은 같은 상태에서 빈 줄로 동작한다.
    const seen = newSeen();
    const h = await mountView(buildAdapter({ unified: spyConfig(seen), loadDomainRows: async () => null }));

    await click(pill(h.container, "history"));
    await settle();

    expect(spinnerCount(h.container)).toBe(0);
    expect(h.container.textContent ?? "").not.toContain("불러오는 중...");
    expect(fakeCount(h.container)).toBe(1);
    // 행이 하나도 없어도 연결부는 만들어진다. 자기 분야는 행이 없으면 빠지는 게 원래 규칙이라 나머지 분야만 남는다.
    expect(fakeHistory(h.container).getAttribute("data-keys")).toBe(GROUP_KEYS.filter((k) => k !== OWN_DOMAIN).join(","));
    expect(seen.ctx?.rows).toEqual([]);
    expect(seen.ctx?.allRows).toEqual([]);
    expect(seen.ctx?.rowsLoadFailed).toBe(false);
    expect(seen.ctx?.currentUserName).toBe("테스터");
  });

  it("관리자 「탭 편집」 모드에서도 두 알약은 자리를 지키고 편집 대상이 아니다", async () => {
    const h = await mountView(buildAdapter({ unified: {} }), { layout: "compact", admin: true });

    await click(only(h.container, "탭 편집"));

    expect(pillCount(h.container)).toBe(2);
    expect(rowLabels(h.container).slice(0, 3)).toEqual(["기본정보", "히스토리", "파일"]);
    // 이름 변경 입력칸은 분야 수만큼이고, 두 알약에는 없다.
    expect(h.container.querySelectorAll('input[title="이름 변경"]')).toHaveLength(GROUP_KEYS.length);
    expect(pill(h.container, "history").querySelector("input")).toBeNull();
    expect(pill(h.container, "files").querySelector("input")).toBeNull();
  });

  it("initialWideSide 가 히스토리·파일이면 통합 탭으로 열리고, initialTab 이 있으면 initialTab 이 먼저다", async () => {
    const history = await mountView(buildAdapter({ unified: {} }), { view: { initialWideSide: "history" } });
    expect(fakeCount(history.container)).toBe(1);
    expect(pill(history.container, "history").className).toContain(ACTIVE);

    const files = await mountView(buildAdapter({ unified: {} }), { view: { initialWideSide: "files" } });
    expect(files.container.querySelectorAll("[data-files-stub]")).toHaveLength(1);
    expect(pill(files.container, "files").className).toContain(ACTIVE);

    const withTab = await mountView(buildAdapter({ unified: {} }), { view: { initialWideSide: "files", initialTab: OWN_DOMAIN } });
    expect(withTab.container.querySelectorAll("[data-files-stub]")).toHaveLength(0);
    expect(fakeCount(withTab.container)).toBe(0);
    expect(only(withTab.container, OWN_LABEL).className).toContain(ACTIVE);
  });

  // 사업자번호가 빈 회사의 분야 기록은 행 칸(uc:<분야>:_history)에 저장된다. 연결부는 저장마다 다시 만들지 않으므로
  // 상위 화면이 다른 직원의 메모가 담긴 새 행을 넘겨도 옛 행을 읽다가 그 메모를 지워 버리던 결함을 막는다.
  describe("19. 사업자번호 없는 회사 — 새 행이 와도 다른 직원의 메모를 지우지 않는다", () => {
    const FIELD = `uc:${SUBSIDY}:_history`;
    const memo = (id: string, name: string, text: string) => ({
      id,
      name,
      text,
      createdAt: "2026-12-02T00:00:00.000Z",
      source: "erp",
    });
    const B_MEMO = memo("b-1", "직원 B", "B 의 메모");
    const rowWithB = () => makeRow("row-1", { [FIELD]: JSON.stringify([B_MEMO]) });
    const savedTexts = (saveOwnField: ReturnType<typeof vi.fn<UnifiedDetailApi["saveOwnField"]>>) => {
      expect(saveOwnField).toHaveBeenCalledTimes(1);
      expect(saveOwnField.mock.calls[0]?.[0]).toBe("row-1");
      expect(saveOwnField.mock.calls[0]?.[1]).toBe(FIELD);
      return (JSON.parse(String(saveOwnField.mock.calls[0]?.[2])) as Array<{ text: string }>).map((c) => c.text);
    };
    const subsidySource = () => {
      const found = lastProps().sources.find((s) => s.key === SUBSIDY);
      if (!found) throw new Error("정부지원금 연결부가 없음");
      return found;
    };

    it("새 행이 온 뒤 분야 기록을 읽고 메모를 등록하면 B 의 메모와 새 메모가 둘 다 저장된다", async () => {
      const saveOwnField = vi.fn<UnifiedDetailApi["saveOwnField"]>(async () => {});
      const adapter = buildAdapter({ unified: {}, loadDomainRows: async () => null, saveOwnField });
      const h = await mountView(adapter);
      await click(pill(h.container, "history"));
      const before = lastProps().sources;

      // 같은 회사의 새 행 — 연결부는 다시 만들어지지 않는다(저장 때마다 다시 읽는 일을 막으려고 그 칸은 서명에서 뺀다).
      await h.rerender(rowWithB(), adapter);
      expect(lastProps().sources).toBe(before);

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

    it("탭을 먼저 열어 읽어 둔 뒤 새 행이 와도, 저장은 마지막으로 읽은 목록이 아니라 지금 행 위에 쓴다", async () => {
      const saveOwnField = vi.fn<UnifiedDetailApi["saveOwnField"]>(async () => {});
      const adapter = buildAdapter({ unified: {}, loadDomainRows: async () => null, saveOwnField });
      const h = await mountView(adapter);
      await click(pill(h.container, "history"));
      const source = subsidySource();
      await act(async () => {
        const { comments } = await source.adapter.fetch();
        expect(comments).toEqual([]);
      });

      await h.rerender(rowWithB(), adapter);
      await act(async () => {
        await source.adapter.create({ text: "A 의 새 메모" });
      });

      expect(savedTexts(saveOwnField)).toEqual(["B 의 메모", "A 의 새 메모"]);
    });

    it("같은 업체 행이 바뀐 뒤 다른 업체 행이 와도, 처음 만든 연결부의 getPrimaryRow() 는 그 업체의 마지막 행을 돌려준다", async () => {
      const adapter = buildAdapter({ unified: {}, loadDomainRows: async () => null });
      const h = await mountView(adapter);
      await click(pill(h.container, "history"));
      const built = mocks.builds[0];
      expect(built?.entryId).toBe("row-1");
      expect(built?.primaryRow).toBe(h.row);

      // 다른 직원 메모가 든 같은 업체의 새 행 → 이어서 다른 업체 행. 그 사이 이 연결부가 행을 읽은 적은 없다.
      const withB = rowWithB();
      await h.rerender(withB, adapter);
      await h.rerender(makeRow("row-2", { [FIELD]: JSON.stringify([memo("x-1", "직원 X", "남의 메모")]) }), adapter);

      expect(built?.getPrimaryRow?.()).toBe(withB);
    });
  });

  describe("통합 히스토리 탭은 바깥 본문이 아닌 목록 안쪽만 스크롤되게 높이를 고정한다", () => {
    it("wide 와 compact 모두 히스토리 탭 조상에 overflow-y-auto 가 없고, compact 는 히스토리 탭에서만 sm:h-[92vh] 를 쓴다", async () => {
      const wide = await mountView(buildAdapter({ unified: {} }));
      await click(pill(wide.container, "history"));
      expect(fakeHistory(wide.container).closest(".overflow-y-auto")).toBeNull();

      const compact = await mountView(buildAdapter({ unified: {} }), { layout: "compact" });
      const modal = compact.container.querySelector<HTMLElement>(".animate-modal-in");
      expect(modal?.className).toContain("sm:h-auto");
      await click(pill(compact.container, "history"));
      expect(modal?.className).toContain("sm:h-[92vh]");
      expect(modal?.className).not.toContain("sm:h-auto");
      expect(fakeHistory(compact.container).closest(".overflow-y-auto")).toBeNull();
    });
  });
});
