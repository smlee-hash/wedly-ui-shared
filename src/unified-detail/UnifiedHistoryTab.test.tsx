// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { HistoryFetchResult } from "../components/HistoryPanel";
import { draftKey } from "../lib/history-draft";
import type { UnifiedComment } from "../unified/history-core";
import {
  AMBIGUOUS_MODIFY_TITLE,
  DOMAIN_DELETE_TITLE,
  ambiguousModifyMessage,
  domainDeleteMessage,
  type MergedHistoryItem,
} from "../unified/unified-history";
import type { UnifiedHistorySource } from "./lib/unified-history-adapter";
import {
  HISTORY_LIST_MIN_HEIGHT,
  UnifiedHistoryTab,
  type UnifiedHistoryTabProps,
  type UnifiedHistoryTabSource,
} from "./UnifiedHistoryTab";

// 분야 단추 줄 + 공용 HistoryPanel 로 된 「히스토리」 탭 부품(NO.847 S5a).
// 진짜 HistoryPanel 을 jsdom 에 그리고, 분야 저장소는 호출 기록을 남기는 가짜 함수로 둔다.

type DomainAdapter = UnifiedHistorySource["adapter"];
type Fetch = DomainAdapter["fetch"];
type Create = DomainAdapter["create"];
type Edit = DomainAdapter["edit"];
type Remove = DomainAdapter["remove"];
type SendDraft = (text: string) => void;
type Props = Partial<UnifiedHistoryTabProps>;
type ConfirmDialog = NonNullable<UnifiedHistoryTabProps["confirmDialog"]>;
type AlertDialog = NonNullable<UnifiedHistoryTabProps["alertDialog"]>;
type OnSent = NonNullable<UnifiedHistoryTabProps["onSent"]>;
type ForeignWriteHint = NonNullable<UnifiedHistoryTabProps["foreignWriteHint"]>;
type BuildKakaoReport = NonNullable<UnifiedHistoryTabProps["buildKakaoReport"]>;

const iso = (i: number) => new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString();
const mk = (id: string, text: string, minute: number): UnifiedComment => ({ id, name: "나", text, createdAt: iso(minute) });
/** 경정청구·정부지원금 두 곳에 같은 기록으로 들어 있는 한 건. */
const SHARED = mk("c-shared", "두 곳에 남긴 기록", 1);
const TAX_ONLY = mk("c-tax", "경정청구에만 있는 기록", 2);
const GOV_ONLY = mk("c-gov", "정부지원금에만 있는 기록", 3);

const LABELS: Record<string, string> = { tax: "경정청구", gov: "정부지원금", cert: "인증" };
const labelOf = (key: string) => LABELS[key] ?? key;

type FakeSource = UnifiedHistoryTabSource & {
  fetch: Mock<Fetch>;
  create: Mock<Create>;
  edit: Mock<Edit>;
  remove: Mock<Remove>;
};

/** 분야 저장소 흉내 — 쓰기·고치기·지우기는 가진 목록을 바꿔 돌려준다. */
function makeSource(
  key: string,
  initial: UnifiedComment[],
  opts: {
    label?: string;
    writable?: boolean;
    poll?: boolean;
    seed?: UnifiedComment[];
    seedPending?: boolean;
    sendDraftOnLeave?: SendDraft;
    adminCanModify?: boolean;
  } = {},
): FakeSource {
  let list = [...initial];
  let serial = 0;
  const fetch = vi.fn<Fetch>(async () => ({ comments: [...list] }));
  const create = vi.fn<Create>(async ({ text }) => {
    serial += 1;
    list = [...list, mk(`new-${key}-${serial}`, text, 50 + serial)];
    return [...list];
  });
  const edit = vi.fn<Edit>(async ({ commentId, text }) => {
    list = list.map((c) => (c.id === commentId ? { ...c, text } : c));
    return [...list];
  });
  const remove = vi.fn<Remove>(async ({ commentId }) => {
    list = list.filter((c) => c.id !== commentId);
    return [...list];
  });
  return {
    key,
    label: opts.label ?? labelOf(key),
    adapter: { fetch, create, edit, remove },
    writable: opts.writable ?? true,
    poll: opts.poll,
    seed: opts.seed,
    seedPending: opts.seedPending,
    sendDraftOnLeave: opts.sendDraftOnLeave,
    adminCanModify: opts.adminCanModify,
    fetch,
    create,
    edit,
    remove,
  };
}

/** 기본 자료 — 경정청구(poll)·정부지원금·인증(빈 분야). 앞 둘에 같은 기록 하나. */
function makeSet(opts: { certWritable?: boolean; certList?: UnifiedComment[] } = {}) {
  const tax = makeSource("tax", [SHARED, TAX_ONLY], { poll: true });
  const gov = makeSource("gov", [SHARED, GOV_ONLY]);
  const cert = makeSource("cert", opts.certList ?? [], { writable: opts.certWritable ?? true });
  return { tax, gov, cert, sources: [tax, gov, cert] };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

let container: HTMLDivElement;
let root: Root;
let confirmDialog: Mock<ConfirmDialog>;
let alertDialog: Mock<AlertDialog>;
let lastRender: { sources: UnifiedHistoryTabSource[]; props: Props } | null = null;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  confirmDialog = vi.fn<ConfirmDialog>(async () => true);
  alertDialog = vi.fn<AlertDialog>();
  lastRender = null;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
});

const settle = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
/** 같은 sources 를 다시 쓰면 상태가 그대로 남은 채 속성만 바뀐다(부모가 sources 를 고정해 두는 것과 같다). */
const render = async (sources: UnifiedHistoryTabSource[], props: Props = {}) => {
  lastRender = { sources, props };
  await act(async () => {
    root.render(
      <UnifiedHistoryTab
        sources={sources}
        currentUserName="나"
        confirmDialog={confirmDialog}
        alertDialog={alertDialog}
        {...props}
      />,
    );
  });
  await settle(0);
};
const rerender = async (props: Props) => {
  if (!lastRender) throw new Error("먼저 render 로 그려야 합니다");
  await render(lastRender.sources, { ...lastRender.props, ...props });
};

/** 없으면 시험을 바로 실패시켜, 어디서 막혔는지 이름으로 알려 준다. */
function must<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} 을(를) 화면에서 찾지 못했습니다`);
  return value;
}
const q = (selector: string) => container.querySelector(selector);
const qAll = (selector: string, scope: ParentNode = container) => [...scope.querySelectorAll(selector)];
const items = () => qAll("div").filter((d) => d.className.includes("group/comment"));
const itemOf = (text: string) => must(items().find((i) => i.textContent?.includes(text)), `기록「${text}」`);
const bodyOf = (item: Element) => must(item.querySelector(".whitespace-pre-wrap"), "기록 본문").textContent;
/** 지금 목록에 보이는 기록 본문(오래된 순). */
const shownTexts = () => items().map(bodyOf);
const nameSpanOf = (item: Element, name: string) =>
  must(qAll("span", item).find((s) => s.className.includes("font-medium") && s.textContent === name), `이름 ${name}`);
const EDIT = 'button[aria-label="히스토리 수정"]';
const DELETE = 'button[aria-label="히스토리 삭제"]';
const KAKAO = 'button[aria-label="카톡 보고문 보기"]';

const filterButton = (key: string) => must(q(`[data-history-filter="${key}"]`), `분야 단추 ${key}`) as HTMLButtonElement;
const filterButtons = () => qAll("[data-history-filter]") as HTMLButtonElement[];
/** 단추 안쪽은 [점] 이름 + 숫자 칸 — 숫자 칸은 맨 뒤 span 이다. */
const countOf = (button: Element) => must(button.lastElementChild, "숫자 칸").textContent ?? "";
const labelOfButton = (button: Element) => (button.textContent ?? "").slice(0, (button.textContent ?? "").length - countOf(button).length);
const composeSelect = () => must(q('select[aria-label="기록할 곳"]'), "기록할 곳 고르기") as HTMLSelectElement;
const composeHint = () => q("[data-history-compose-hint]");
const toast = () => q("[data-history-toast]");
const composerTextarea = () => must(q("textarea"), "작성칸 입력칸") as HTMLTextAreaElement;

const click = async (el: Element | null | undefined, what: string) => {
  const target = must(el, what) as HTMLElement;
  await act(async () => {
    target.click();
  });
  await settle(0);
};
const pickCompose = async (value: string) => {
  const select = composeSelect();
  await act(async () => {
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settle(0);
};
const typeInto = async (el: HTMLTextAreaElement, value: string) => {
  const setValue = must(Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set, "textarea value 설정자");
  await act(async () => {
    setValue.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const sendButton = () =>
  must(qAll("button").find((b) => b.textContent === "등록"), "등록 단추") as HTMLButtonElement;
const send = async (text: string) => {
  await typeInto(composerTextarea(), text);
  await click(sendButton(), "등록 단추");
};

describe("UnifiedHistoryTab — 분야 단추 줄", () => {
  it("「전체」와 분야 단추가 sources 순서로 있고 숫자는 합친 건수·분야별 건수다 — 처음엔 전체가 눌려 있고 0건 분야는 흐리다", async () => {
    const set = makeSet();
    await render(set.sources);

    const group = must(q("[data-history-filters]"), "분야 단추 줄");
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe("분야 골라 보기");
    expect(group.className).toBe("shrink-0 flex flex-wrap gap-1.5 border-b border-wedly-bd/60 px-4 py-2.5");

    const buttons = filterButtons();
    expect(buttons.map((b) => b.getAttribute("data-history-filter"))).toEqual(["all", "tax", "gov", "cert"]);
    expect(buttons.map(labelOfButton)).toEqual(["전체", "경정청구", "정부지원금", "인증"]);
    // 합친 목록은 3건(같은 기록 하나는 한 건), 분야별은 2·2·0.
    expect(buttons.map(countOf)).toEqual(["3", "2", "2", "0"]);
    expect(buttons.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
    expect(buttons.map((b) => b.getAttribute("type"))).toEqual(["button", "button", "button", "button"]);
    expect(buttons.map((b) => b.className.includes("opacity-60"))).toEqual([false, false, false, true]);
  });

  it("눌린 단추와 안 눌린 단추의 모양 클래스가 기준 글자 그대로다", async () => {
    const set = makeSet();
    await render(set.sources);

    const common = "inline-flex h-[30px] items-center gap-1.5 rounded-full border px-[11px] text-[12px] font-semibold transition-colors";
    const pressed = " border-wedly-bd-blue bg-wedly-bg-blue text-wedly-accent-ink";
    const idle = " border-wedly-bd bg-white text-wedly-t2 hover:bg-wedly-bg-gray";
    expect(filterButton("all").className).toBe(common + pressed);
    expect(filterButton("tax").className).toBe(common + idle);
    expect(filterButton("cert").className).toBe(common + idle + " opacity-60");
    expect(filterButton("all").lastElementChild?.className).toBe("tabular-nums text-wedly-accent-ink");
    expect(filterButton("tax").lastElementChild?.className).toBe("tabular-nums text-wedly-muted");

    await click(filterButton("cert"), "인증 단추");
    // 0건이어도 누를 수 있고, 눌리면 눌린 모양에 흐림이 더해진다.
    expect(filterButton("cert").getAttribute("aria-pressed")).toBe("true");
    expect(filterButton("cert").className).toBe(common + pressed + " opacity-60");
    expect(filterButton("cert").lastElementChild?.className).toBe("tabular-nums text-wedly-accent-ink");
  });

  it("분야 단추의 점은 sources 순서대로 정해진 색을 쓴다", async () => {
    const set = makeSet();
    await render(set.sources);

    const dotOf = (key: string) => must(filterButton(key).querySelector('span[aria-hidden="true"]'), `${key} 점`);
    expect(dotOf("tax").className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-accent");
    expect(dotOf("gov").className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-green");
    expect(dotOf("cert").className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-purple");
    // 「전체」 단추에는 점이 없다.
    expect(filterButton("all").querySelector('span[aria-hidden="true"]')).toBeNull();
  });

  it("initialFilter 가 분야 키면 그 단추가 눌려 있고 목록이 그 분야 기록만이다", async () => {
    const set = makeSet();
    await render(set.sources, { initialFilter: "gov" });

    expect(filterButtons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["false", "false", "true", "false"]);
    expect(shownTexts()).toEqual([SHARED.text, GOV_ONLY.text]);
  });

  it("initialFilter 가 모르는 키면 전체가 눌려 있고 모든 기록이 보인다", async () => {
    const set = makeSet();
    await render(set.sources, { initialFilter: "nobody" });

    expect(filterButtons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text, GOV_ONLY.text]);
  });

  it("분야 단추를 누르면 목록이 그 분야 기록만으로 바뀌고, 단추를 눌러도 분야 저장소를 다시 읽지 않는다 — 다시 읽는 건 poll 분야만이다", async () => {
    const set = makeSet();
    await render(set.sources, { pollingIntervalMs: 1000 });
    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text, GOV_ONLY.text]);
    expect([set.tax.fetch, set.gov.fetch, set.cert.fetch].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);

    await click(filterButton("gov"), "정부지원금 단추");
    expect(filterButton("gov").getAttribute("aria-pressed")).toBe("true");
    expect(filterButton("all").getAttribute("aria-pressed")).toBe("false");
    expect(shownTexts()).toEqual([SHARED.text, GOV_ONLY.text]);
    expect([set.tax.fetch, set.gov.fetch, set.cert.fetch].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);

    await click(filterButton("tax"), "경정청구 단추");
    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text]);
    await click(filterButton("all"), "전체 단추");
    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text, GOV_ONLY.text]);
    expect([set.tax.fetch, set.gov.fetch, set.cert.fetch].map((f) => f.mock.calls.length)).toEqual([1, 1, 1]);

    // 주기가 되면 poll 인 경정청구만 다시 읽고, 목록은 지금 단추 그대로다.
    await click(filterButton("gov"), "정부지원금 단추");
    await settle(1000);
    expect([set.tax.fetch, set.gov.fetch, set.cert.fetch].map((f) => f.mock.calls.length)).toEqual([2, 1, 1]);
    expect(shownTexts()).toEqual([SHARED.text, GOV_ONLY.text]);
  });

  it("단추를 눌러도 치던 글이 그대로 남는다(작성칸을 다시 만들지 않는다)", async () => {
    const set = makeSet();
    await render(set.sources);
    const textareaBefore = composerTextarea();
    await typeInto(textareaBefore, "치던 글");

    await click(filterButton("tax"), "경정청구 단추");
    await click(filterButton("gov"), "정부지원금 단추");

    expect(composerTextarea()).toBe(textareaBefore);
    expect(composerTextarea().value).toBe("치던 글");
  });
});

describe("UnifiedHistoryTab — 분야 딱지", () => {
  it("기록마다 분야 딱지가 이름 바로 뒤에 있고, 두 분야 기록은 딱지가 sources 순서로 두 개다", async () => {
    const set = makeSet();
    await render(set.sources);

    const shared = itemOf(SHARED.text);
    const wrap = must(shared.querySelector("[data-history-badges]"), "딱지 묶음");
    expect(nameSpanOf(shared, "나").nextElementSibling).toBe(wrap);
    const badges = qAll("[data-history-domain]", wrap);
    expect(badges.map((b) => b.getAttribute("data-history-domain"))).toEqual(["tax", "gov"]);
    expect(badges.map((b) => b.textContent)).toEqual(["경정청구", "정부지원금"]);
    expect(badges[0]?.className).toBe(
      "inline-flex items-center gap-[5px] rounded-full border border-wedly-bd bg-white px-[7px] py-px text-[10.5px] font-medium text-wedly-t1",
    );
    // 딱지 안의 점은 단추 줄의 점과 같은 색이다.
    expect(badges[0]?.querySelector("span")?.className).toContain("bg-wedly-accent");
    expect(badges[1]?.querySelector("span")?.className).toContain("bg-wedly-green");

    const taxOnly = itemOf(TAX_ONLY.text);
    expect(qAll("[data-history-domain]", taxOnly).map((b) => b.getAttribute("data-history-domain"))).toEqual(["tax"]);
    const govOnly = itemOf(GOV_ONLY.text);
    expect(qAll("[data-history-domain]", govOnly).map((b) => b.getAttribute("data-history-domain"))).toEqual(["gov"]);
  });

  it("분야 단추를 눌러 걸러 봐도 두 분야 기록은 딱지가 둘 그대로다", async () => {
    const set = makeSet();
    await render(set.sources);
    await click(filterButton("gov"), "정부지원금 단추");

    const shared = itemOf(SHARED.text);
    expect(qAll("[data-history-domain]", shared).map((b) => b.getAttribute("data-history-domain"))).toEqual(["tax", "gov"]);
  });
});

describe("UnifiedHistoryTab — 본문 아래 앱 줄", () => {
  it("합친 항목(원래 기록 id·분야)을 받아 그 기록 아래에 그리고, 분야를 골라도 그대로다", async () => {
    const set = makeSet();
    const seen = new Map<string, MergedHistoryItem>();
    await render(set.sources, {
      itemFooter: (item) => {
        seen.set(item.originalId, item);
        return item.originalId === SHARED.id ? <span>앱 줄</span> : null;
      },
    });
    expect(seen.get(SHARED.id)?.domains).toEqual(["tax", "gov"]);
    expect([...container.querySelectorAll("[data-history-footer]")].map((el) => el.textContent)).toEqual(["앱 줄"]);
    await click(filterButton("gov"), "정부지원금 단추");
    expect(container.querySelectorAll("[data-history-footer]")).toHaveLength(1);
  });

  it("안 주면 그리지 않는다", async () => {
    await render(makeSet().sources);
    expect(container.querySelector("[data-history-footer]")).toBeNull();
  });
});

describe("UnifiedHistoryTab — 작성칸 접기", () => {
  const composerHidden = () => must(q("[data-history-composer]"), "작성칸").classList.contains("hidden");

  it("안 주면 접기 단추 없이 늘 펼쳐져 있다(하이브·일루아)", async () => {
    await render(makeSet().sources);
    expect(composerHidden()).toBe(false);
    expect(q("[data-history-composer-open]")).toBeNull();
    expect(q("[data-history-composer-close]")).toBeNull();
  });

  it("켜면 접힌 채 열리고, 펼치면 기록할 곳을 골라 그 분야에 등록된다", async () => {
    const set = makeSet();
    await render(set.sources, { collapsibleComposer: true, contextDomain: "tax" });
    expect(composerHidden()).toBe(true);
    await click(q("[data-history-composer-open]"), "기록 추가");
    expect(composerHidden()).toBe(false);
    await pickCompose("gov");
    await send("정부지원금에 남김");
    expect(set.gov.create).toHaveBeenCalledTimes(1);
    expect(set.tax.create).not.toHaveBeenCalled();
    expect(composerHidden()).toBe(false);
  });

  it("접은 채 다른 분야 단추를 눌러도 접힌 상태와 쓰던 글이 남는다", async () => {
    await render(makeSet().sources, { collapsibleComposer: true, contextDomain: "tax" });
    await click(q("[data-history-composer-open]"), "기록 추가");
    await typeInto(composerTextarea(), "쓰다 만 글");
    await click(q("[data-history-composer-close]"), "접기");
    await click(filterButton("gov"), "정부지원금 단추");
    expect(composerHidden()).toBe(true);
    expect(shownTexts()).toEqual([SHARED.text, GOV_ONLY.text]);
    expect(must(q("[data-history-composer-open]"), "기록 추가").textContent).toContain("쓰다 만 글");
    await click(q("[data-history-composer-open]"), "기록 추가");
    expect(composerTextarea().value).toBe("쓰다 만 글");
    expect(composeSelect().value).toBe("gov");
  });
});

describe("UnifiedHistoryTab — 기록할 곳", () => {
  it("「전체」에서는 contextDomain, 분야 단추에서는 그 분야, select 로 고르면 고른 값이다 — 단추를 다시 누르면 고른 값이 풀린다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });

    const row = must(q("[data-history-compose]"), "기록할 곳 줄");
    expect(row.className).toBe("flex flex-wrap items-center gap-2");
    expect(row.firstElementChild?.textContent).toBe("기록할 곳");
    expect(composeSelect().value).toBe("gov");
    expect(qAll("option", composeSelect()).map((o) => [(o as HTMLOptionElement).value, o.textContent])).toEqual([
      ["tax", "경정청구"],
      ["gov", "정부지원금"],
      ["cert", "인증"],
    ]);

    await click(filterButton("tax"), "경정청구 단추");
    expect(composeSelect().value).toBe("tax");

    await pickCompose("cert");
    expect(composeSelect().value).toBe("cert");
    // 걸러 보는 분야를 바꾸지는 않는다.
    expect(filterButton("tax").getAttribute("aria-pressed")).toBe("true");

    await click(filterButton("tax"), "경정청구 단추");
    expect(composeSelect().value).toBe("tax");

    await pickCompose("cert");
    await click(filterButton("all"), "전체 단추");
    expect(composeSelect().value).toBe("gov");
  });

  it("contextDomain 이 바뀌면(전체일 때) 기록할 곳도 따라간다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });
    expect(composeSelect().value).toBe("gov");

    await rerender({ contextDomain: "cert" });
    expect(composeSelect().value).toBe("cert");

    // 쓸 수 없거나 모르는 분야면 첫 쓰기 가능 분야로 간다.
    await rerender({ contextDomain: "nobody" });
    expect(composeSelect().value).toBe("tax");
  });

  it("쓰기 가능한 분야가 하나뿐이어도 같은 select 를 그린다(선택지 하나)", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY], { writable: false });
    await render([tax, gov]);

    expect(qAll("option", composeSelect()).map((o) => (o as HTMLOptionElement).value)).toEqual(["tax"]);
    expect(composeSelect().value).toBe("tax");
  });

  it("select 와 줄 안쪽 마크업이 기준 글자 그대로다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });

    const select = composeSelect();
    expect(select.className).toBe(
      "h-[30px] cursor-pointer appearance-none rounded-full border border-wedly-bd-blue bg-white pl-6 pr-7 text-[12px] font-semibold text-wedly-accent-ink",
    );
    const wrap = must(select.parentElement, "select 감싸개");
    expect(wrap.className).toBe("relative inline-flex items-center");
    const dot = must(wrap.firstElementChild, "기록할 곳 점");
    expect(dot.getAttribute("aria-hidden")).toBe("true");
    expect(dot.className).toBe("pointer-events-none absolute left-[11px] h-1.5 w-1.5 rounded-full bg-wedly-green");
    const arrow = must(wrap.querySelector("svg"), "화살표");
    expect(arrow.getAttribute("class")).toBe("pointer-events-none absolute right-2.5 text-wedly-accent-ink");
    expect(arrow.querySelector("path")?.getAttribute("d")).toBe("M3 4.5 6 7.5 9 4.5");
  });
});

describe("UnifiedHistoryTab — 목록 자리", () => {
  // 노션 43a7b6a9 — 높이가 정해진 히스토리 탭에서 작성칸이 목록을 1줄 남짓으로 누르지 않게 목록 최소 높이를 건다.
  it("목록에 최소 높이(짧은 기록 5건 안팎, 낮은 화면은 화면 높이의 40%·작성칸 몫을 뺀 높이)를 건다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });
    expect(HISTORY_LIST_MIN_HEIGHT).toBe("min(320px, 40vh, calc(100vh - 410px))");
    const list = must(q("div.overflow-y-auto.space-y-4"), "히스토리 목록") as HTMLDivElement;
    expect(list.style.minHeight).toBe(HISTORY_LIST_MIN_HEIGHT);
  });
});

describe("UnifiedHistoryTab — 입력칸 안내문", () => {
  it("입력칸 안내문이 기록할 곳 이름으로 바뀐다(이미지 붙여넣기 꺼짐)", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });
    expect(composerTextarea().placeholder).toBe("정부지원금 히스토리를 입력하세요... (Enter로 등록)");

    await click(filterButton("tax"), "경정청구 단추");
    expect(composerTextarea().placeholder).toBe("경정청구 히스토리를 입력하세요... (Enter로 등록)");

    await pickCompose("cert");
    expect(composerTextarea().placeholder).toBe("인증 히스토리를 입력하세요... (Enter로 등록)");
  });

  it("이미지 붙여넣기가 켜져 있으면 안내문 끝에 이미지 안내가 붙는다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov", enableImagePaste: true });
    expect(composerTextarea().placeholder).toBe(
      "정부지원금 히스토리를 입력하세요... (Enter로 등록) · 이미지 Ctrl+V로 붙여넣기",
    );

    await click(filterButton("tax"), "경정청구 단추");
    expect(composerTextarea().placeholder).toBe(
      "경정청구 히스토리를 입력하세요... (Enter로 등록) · 이미지 Ctrl+V로 붙여넣기",
    );
  });
});

describe("UnifiedHistoryTab — 보내기", () => {
  it("기록할 곳 분야의 create 가 1번·다른 분야는 0번이고, 알림이 보이며 onSent 가 (글, 분야)로 1번 불린다", async () => {
    const set = makeSet();
    const onSent = vi.fn<OnSent>();
    await render(set.sources, { contextDomain: "gov", onSent });
    expect(toast()).toBeNull();

    await send("새로 남기는 기록");

    expect(set.gov.create).toHaveBeenCalledTimes(1);
    expect(set.gov.create.mock.calls[0]?.[0]).toMatchObject({ text: "새로 남기는 기록" });
    expect(set.tax.create).toHaveBeenCalledTimes(0);
    expect(set.cert.create).toHaveBeenCalledTimes(0);

    const note = must(toast(), "등록 알림");
    expect(note.textContent).toBe("정부지원금 히스토리에 등록했습니다.");
    expect(note.getAttribute("role")).toBe("status");
    expect(note.className).toBe(
      "pointer-events-none absolute inset-x-3.5 bottom-[150px] z-[5] rounded-[10px] bg-wedly-navy px-3 py-2 text-[12px] text-white shadow-md",
    );
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith("새로 남기는 기록", "gov");

    // 새 기록은 목록에 보이고, 정부지원금 숫자가 하나 늘었다.
    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text, GOV_ONLY.text, "새로 남기는 기록"]);
    expect(countOf(filterButton("gov"))).toBe("3");
    expect(countOf(filterButton("all"))).toBe("4");
  });

  it("분야 단추를 누르고 보내면 그 분야로, select 로 고른 곳이 있으면 고른 곳으로 간다", async () => {
    const set = makeSet();
    const onSent = vi.fn<OnSent>();
    await render(set.sources, { contextDomain: "gov", onSent });

    await click(filterButton("tax"), "경정청구 단추");
    await send("경정청구 쪽 글");
    expect(set.tax.create).toHaveBeenCalledTimes(1);
    expect(set.gov.create).toHaveBeenCalledTimes(0);
    expect(must(toast(), "알림").textContent).toBe("경정청구 히스토리에 등록했습니다.");
    expect(onSent).toHaveBeenLastCalledWith("경정청구 쪽 글", "tax");

    await pickCompose("cert");
    await send("인증 쪽 글");
    expect(set.cert.create).toHaveBeenCalledTimes(1);
    expect(set.tax.create).toHaveBeenCalledTimes(1);
    expect(must(toast(), "알림").textContent).toBe("인증 히스토리에 등록했습니다.");
    expect(onSent).toHaveBeenLastCalledWith("인증 쪽 글", "cert");
  });

  it("contextDomain 이 바뀐 뒤 「전체」에서 보내면 바뀐 분야로 간다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });
    await rerender({ contextDomain: "cert" });

    await send("인증으로 가야 하는 글");

    expect(set.cert.create).toHaveBeenCalledTimes(1);
    expect(set.gov.create).toHaveBeenCalledTimes(0);
  });

  it("알림은 2200ms 뒤에 사라지고, 새 알림이 오면 앞 타이머를 지우고 다시 센다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });

    await send("첫 번째 글");
    expect(must(toast(), "알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
    await settle(2199);
    expect(must(toast(), "알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
    await settle(1);
    expect(toast()).toBeNull();

    await send("두 번째 글");
    await settle(1500);
    await send("세 번째 글");
    // 두 번째 알림 기준으로는 이미 지났을 때지만, 세 번째 알림이 다시 세기 시작했다.
    await settle(1000);
    expect(must(toast(), "알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
    await settle(1199);
    expect(must(toast(), "알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
    await settle(1);
    expect(toast()).toBeNull();
  });

  it("onSent 를 안 줘도 보내기와 알림이 된다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "tax" });

    await send("onSent 없는 글");

    expect(set.tax.create).toHaveBeenCalledTimes(1);
    expect(must(toast(), "알림").textContent).toBe("경정청구 히스토리에 등록했습니다.");
  });

  it("분야 sentToast 가 글을 주면 그 글, null 이면 알림 없음, undefined 면 기본 알림 — 분야 onSent 보다 먼저 불린다", async () => {
    const set = makeSet();
    const order: string[] = [];
    let next: string | null | undefined = "히스토리만 남았습니다";
    const sentToast = vi.fn((text: string) => {
      order.push(`toast:${text}`);
      return next;
    });
    const govOnSent = vi.fn(async (text: string) => {
      order.push(`onSent:${text}`);
    });
    const gov = { ...set.gov, sentToast, onSent: govOnSent };
    await render([set.tax, gov, set.cert], { contextDomain: "gov" });

    await send("앱이 고른 알림");
    expect(must(toast(), "알림").textContent).toBe("히스토리만 남았습니다");
    expect(order).toEqual(["toast:앱이 고른 알림", "onSent:앱이 고른 알림"]);

    await settle(2200);
    next = null;
    await send("알림 없는 등록");
    expect(toast()).toBeNull();
    expect(set.gov.create).toHaveBeenCalledTimes(2);
    expect(govOnSent).toHaveBeenLastCalledWith("알림 없는 등록");

    next = undefined;
    await send("기본 알림");
    expect(must(toast(), "알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
    expect(sentToast).toHaveBeenCalledTimes(3);
  });

  it("sentToast 는 그 분야에 쓸 때만 불린다 — 다른 분야 등록은 기본 알림", async () => {
    const set = makeSet();
    const sentToast = vi.fn(() => null);
    const gov = { ...set.gov, sentToast };
    await render([set.tax, gov, set.cert], { contextDomain: "cert" });

    await send("인증 쪽 글");

    expect(sentToast).toHaveBeenCalledTimes(0);
    expect(must(toast(), "알림").textContent).toBe("인증 히스토리에 등록했습니다.");
  });
});

describe("UnifiedHistoryTab — 쓸 수 있는 분야가 없을 때", () => {
  it("textarea 가 없고 「이 앱에서는 히스토리를 쓸 수 없습니다.」가 보인다", async () => {
    const tax = makeSource("tax", [TAX_ONLY], { writable: false });
    const gov = makeSource("gov", [GOV_ONLY], { writable: false });
    await render([tax, gov]);

    expect(q("textarea")).toBeNull();
    expect(q("select")).toBeNull();
    expect(q("[data-history-compose]")).toBeNull();
    expect(must(q("[data-history-readonly-notice]"), "보기 전용 안내").textContent).toBe(
      "이 앱에서는 히스토리를 쓸 수 없습니다.",
    );
    // 기록은 그대로 보인다.
    expect(shownTexts()).toEqual([TAX_ONLY.text, GOV_ONLY.text]);
  });

  it("쓰기 가능한 분야가 있으면 보기 전용 안내가 없다", async () => {
    const set = makeSet();
    await render(set.sources);

    expect(q("[data-history-readonly-notice]")).toBeNull();
    expect(q("textarea")?.tagName).toBe("TEXTAREA");
  });
});

describe("UnifiedHistoryTab — 쓸 수 없는 분야 단추의 안내", () => {
  it("쓸 수 없는 분야 단추에서는 기본 안내가 보인다 — 받침 없는 이름은 「로」", async () => {
    const set = makeSet({ certWritable: false });
    await render(set.sources, { contextDomain: "tax" });
    expect(composeHint()).toBeNull();

    await click(filterButton("cert"), "인증 단추");
    const hint = must(composeHint(), "쓸 수 없음 안내");
    expect(hint.textContent).toBe("인증 히스토리는 여기서 쓸 수 없어 경정청구로 남깁니다.");
    expect(hint.className).toBe("break-keep text-[11px] text-wedly-muted");
    expect(composeSelect().value).toBe("tax");
  });

  it("받침 있는 이름은 「으로」", async () => {
    const set = makeSet({ certWritable: false });
    await render(set.sources, { contextDomain: "gov" });

    await click(filterButton("cert"), "인증 단추");
    expect(must(composeHint(), "쓸 수 없음 안내").textContent).toBe(
      "인증 히스토리는 여기서 쓸 수 없어 정부지원금으로 남깁니다.",
    );
  });

  it("안내는 쓸 수 없는 분야 단추일 때만 보인다 — 「전체」와 쓸 수 있는 분야 단추에서는 없다", async () => {
    const set = makeSet({ certWritable: false });
    await render(set.sources, { contextDomain: "tax" });

    expect(composeHint()).toBeNull();
    await click(filterButton("gov"), "정부지원금 단추");
    expect(composeHint()).toBeNull();
    await click(filterButton("cert"), "인증 단추");
    expect(must(composeHint(), "쓸 수 없음 안내").textContent).toBe("인증 히스토리는 여기서 쓸 수 없어 경정청구로 남깁니다.");
    await click(filterButton("all"), "전체 단추");
    expect(composeHint()).toBeNull();
  });

  it("쓸 수 없는 분야 단추에서도 select 로 다른 쓰기 가능 분야를 고르면 그곳이 기록할 곳이고 안내도 그 이름을 따른다", async () => {
    const set = makeSet({ certWritable: false });
    await render(set.sources, { contextDomain: "tax" });
    await click(filterButton("cert"), "인증 단추");

    await pickCompose("gov");
    expect(must(composeHint(), "안내").textContent).toBe("인증 히스토리는 여기서 쓸 수 없어 정부지원금으로 남깁니다.");
    await send("고른 곳으로 가는 글");
    expect(set.gov.create).toHaveBeenCalledTimes(1);
    expect(set.tax.create).toHaveBeenCalledTimes(0);
  });

  it.each([
    ["경정청구", "로"],
    ["노무", "로"],
    ["인증", "으로"],
    ["특허", "로"],
    ["정부지원금", "으로"],
    ["서울", "로"],
    ["ERP", "로"],
  ])("기록할 곳 이름이 「%s」면 조사는 「%s」다(받침 없음·ㄹ 받침·한글이 아닌 끝글자는 로, 그 밖의 받침은 으로)", async (label, josa) => {
    const outside = makeSource("outside", [], { label: "외부", writable: false });
    const target = makeSource("target", [], { label });
    await render([outside, target]);

    await click(filterButton("outside"), "외부 단추");
    expect(must(composeHint(), "안내").textContent).toBe(`외부 히스토리는 여기서 쓸 수 없어 ${label}${josa} 남깁니다.`);
  });

  it("foreignWriteHint 를 주면 (분야 단추, 기록할 곳)으로 불러 그 결과를 보인다", async () => {
    const set = makeSet({ certWritable: false });
    const foreignWriteHint = vi.fn<ForeignWriteHint>((filterDomain, composeDomain) => (
      <b>{`${filterDomain} 대신 ${composeDomain}`}</b>
    ));
    await render(set.sources, { contextDomain: "tax", foreignWriteHint });
    expect(composeHint()).toBeNull();

    await click(filterButton("cert"), "인증 단추");

    const hint = must(composeHint(), "쓸 수 없음 안내");
    expect(hint.textContent).toBe("cert 대신 tax");
    expect(hint.querySelector("b")?.textContent).toBe("cert 대신 tax");
    expect(foreignWriteHint).toHaveBeenLastCalledWith("cert", "tax");
  });

  it("foreignWriteHint 가 null 을 주면 안내가 없다", async () => {
    const set = makeSet({ certWritable: false });
    const foreignWriteHint = vi.fn<ForeignWriteHint>(() => null);
    await render(set.sources, { contextDomain: "tax", foreignWriteHint });

    await click(filterButton("cert"), "인증 단추");

    expect(foreignWriteHint).toHaveBeenLastCalledWith("cert", "tax");
    expect(composeHint()).toBeNull();
  });
});

describe("UnifiedHistoryTab — 고치기·지우기", () => {
  // 앱이 창을 안 줄 때 탭 안에 뜨는 WEDLY 창 — 제목·안내 글·단추 글을 읽는다.
  const tabDialog = () => q("[data-history-dialog]");
  const tabDialogBox = () => must(tabDialog()?.querySelector('[role="dialog"]'), "탭 안 창 상자");
  const textOfLabel = (attribute: "aria-labelledby" | "aria-describedby") =>
    must(document.getElementById(must(tabDialogBox().getAttribute(attribute), attribute)), `탭 안 창 ${attribute}`).textContent;
  const tabDialogTexts = () => ({
    title: textOfLabel("aria-labelledby"),
    message: textOfLabel("aria-describedby"),
    buttons: qAll("button", tabDialogBox()).map((button) => button.textContent),
  });
  const tabDialogButton = (label: string) =>
    must(qAll("button", tabDialogBox()).find((button) => button.textContent === label), `탭 안 창의 「${label}」 단추`);

  it("「전체」에서 두 분야 기록의 수정 단추를 누르면 안내 창이 한 번 뜨고, 수정 칸은 안 열리며 어느 분야도 edit 되지 않는다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(itemOf(SHARED.text).querySelector(EDIT), "두 분야 기록의 수정 단추");

    expect(alertDialog).toHaveBeenCalledTimes(1);
    expect(alertDialog).toHaveBeenCalledWith(ambiguousModifyMessage(["tax", "gov"], labelOf), {
      title: AMBIGUOUS_MODIFY_TITLE,
    });
    // 작성칸 하나만 있다 — 수정 칸(textarea)은 열리지 않았다.
    expect(qAll("textarea")).toHaveLength(1);
    expect([set.tax.edit, set.gov.edit, set.cert.edit].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it("「전체」에서 두 분야 기록의 삭제 단추도 같은 안내만 뜨고 확인 창·remove 는 없다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(itemOf(SHARED.text).querySelector(DELETE), "두 분야 기록의 삭제 단추");

    expect(alertDialog).toHaveBeenCalledTimes(1);
    expect(alertDialog).toHaveBeenCalledWith(ambiguousModifyMessage(["tax", "gov"], labelOf), {
      title: AMBIGUOUS_MODIFY_TITLE,
    });
    expect(confirmDialog).toHaveBeenCalledTimes(0);
    expect([set.tax.remove, set.gov.remove, set.cert.remove].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it("alertDialog 를 안 주면 탭 안 창에 같은 제목·글을 보이고 window.alert 는 부르지 않으며 고치지 않는다", async () => {
    const set = makeSet();
    const windowAlert = vi.spyOn(window, "alert").mockImplementation(() => {});
    await render(set.sources, { alertDialog: undefined });

    await click(itemOf(SHARED.text).querySelector(EDIT), "두 분야 기록의 수정 단추");

    expect(tabDialogTexts()).toEqual({
      title: AMBIGUOUS_MODIFY_TITLE,
      message: ambiguousModifyMessage(["tax", "gov"], labelOf),
      buttons: ["확인"],
    });
    expect(windowAlert).toHaveBeenCalledTimes(0);
    // 작성칸 하나만 있다 — 수정 칸(textarea)은 열리지 않았고 어느 분야도 edit 되지 않았다.
    expect(qAll("textarea")).toHaveLength(1);
    expect([set.tax.edit, set.gov.edit, set.cert.edit].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);

    await click(tabDialogButton("확인"), "확인 단추");
    expect(tabDialog()).toBeNull();
    windowAlert.mockRestore();
  });

  it("confirmDialog 를 안 주면 한 분야 기록의 삭제 단추가 탭 안 창으로 묻고, 취소하면 지우지 않고 「지우기」를 누르면 그 분야만 지운다", async () => {
    const set = makeSet();
    const windowConfirm = vi.spyOn(window, "confirm").mockImplementation(() => true);
    await render(set.sources, { confirmDialog: undefined });

    await click(itemOf(GOV_ONLY.text).querySelector(DELETE), "정부지원금 기록의 삭제 단추");

    expect(tabDialogTexts()).toEqual({
      title: DOMAIN_DELETE_TITLE,
      message: "「정부지원금」 히스토리에서 지웁니다. 지운 기록은 되돌릴 수 없습니다.",
      buttons: ["취소", "지우기"],
    });
    expect(windowConfirm).toHaveBeenCalledTimes(0);

    await click(tabDialogButton("취소"), "취소 단추");
    expect(tabDialog()).toBeNull();
    expect([set.tax.remove, set.gov.remove, set.cert.remove].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);

    await click(itemOf(GOV_ONLY.text).querySelector(DELETE), "정부지원금 기록의 삭제 단추");
    await click(tabDialogButton("지우기"), "지우기 단추");

    expect(tabDialog()).toBeNull();
    expect(set.gov.remove).toHaveBeenCalledTimes(1);
    expect([set.tax.remove, set.cert.remove].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    expect(windowConfirm).toHaveBeenCalledTimes(0);
    windowConfirm.mockRestore();
  });

  it("confirmDialog 를 안 줘도 분야 단추에서 두 분야 기록을 지우려 하면 탭 안 창 글이 다른 곳에 남는다고 알린다", async () => {
    const set = makeSet();
    await render(set.sources, { confirmDialog: undefined });
    await click(filterButton("tax"), "경정청구 단추");

    const merged: MergedHistoryItem = { ...SHARED, originalId: SHARED.id, domains: ["tax", "gov"] };
    await click(itemOf(SHARED.text).querySelector(DELETE), "두 분야 기록의 삭제 단추");

    expect(tabDialogTexts()).toEqual({
      title: DOMAIN_DELETE_TITLE,
      message: domainDeleteMessage(merged, "tax", labelOf),
      buttons: ["취소", "지우기"],
    });

    await click(tabDialogButton("취소"), "취소 단추");
    expect(tabDialog()).toBeNull();
    expect([set.tax.remove, set.gov.remove, set.cert.remove].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
  });

  it("앱이 confirmDialog·alertDialog 를 주면 탭 안 창은 끝까지 나타나지 않는다 — 삭제 확인도 두 분야 안내도 앱 창으로만 간다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(itemOf(GOV_ONLY.text).querySelector(DELETE), "정부지원금 기록의 삭제 단추");
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(tabDialog()).toBeNull();
    expect(set.gov.remove).toHaveBeenCalledTimes(1);

    await click(itemOf(SHARED.text).querySelector(EDIT), "두 분야 기록의 수정 단추");
    expect(alertDialog).toHaveBeenCalledTimes(1);
    expect(tabDialog()).toBeNull();
  });

  it("「전체」에서도 한 분야에만 있는 기록은 안내 없이 바로 수정 칸이 열리고, 저장하면 그 분야 edit 만 불린다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(itemOf(TAX_ONLY.text).querySelector(EDIT), "경정청구 기록의 수정 단추");
    expect(alertDialog).toHaveBeenCalledTimes(0);
    expect(qAll("textarea")).toHaveLength(2);

    const editBox = must(qAll("textarea").find((t) => (t as HTMLTextAreaElement).value === TAX_ONLY.text), "수정 칸") as HTMLTextAreaElement;
    await typeInto(editBox, "고친 글");
    await click(qAll("button").find((b) => b.textContent === "저장"), "저장 단추");

    expect(set.tax.edit).toHaveBeenCalledTimes(1);
    expect(set.tax.edit.mock.calls[0]?.[0]).toMatchObject({ commentId: TAX_ONLY.id, text: "고친 글" });
    expect([set.gov.edit, set.cert.edit].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    expect(shownTexts()).toEqual([SHARED.text, "고친 글", GOV_ONLY.text]);
  });

  it("분야 단추에서 두 분야 기록을 지우면 확인 글에 다른 곳에 남는다고 알리고, 확인하면 그 분야 remove 만 1번 불린다", async () => {
    const set = makeSet();
    await render(set.sources);
    await click(filterButton("tax"), "경정청구 단추");

    const merged: MergedHistoryItem = { ...SHARED, originalId: SHARED.id, domains: ["tax", "gov"] };
    await click(itemOf(SHARED.text).querySelector(DELETE), "두 분야 기록의 삭제 단추");

    expect(alertDialog).toHaveBeenCalledTimes(0);
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(confirmDialog).toHaveBeenCalledWith(domainDeleteMessage(merged, "tax", labelOf), {
      title: DOMAIN_DELETE_TITLE,
      danger: true,
      confirmLabel: "지우기",
    });
    expect(set.tax.remove).toHaveBeenCalledTimes(1);
    expect(set.tax.remove).toHaveBeenCalledWith({
      commentId: SHARED.id,
      expected: { name: SHARED.name, text: SHARED.text, createdAt: SHARED.createdAt },
    });
    expect([set.gov.remove, set.cert.remove].map((f) => f.mock.calls.length)).toEqual([0, 0]);

    // 경정청구에서만 사라졌다 — 정부지원금에는 같은 기록이 남아 있다.
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
    await click(filterButton("gov"), "정부지원금 단추");
    expect(shownTexts()).toEqual([SHARED.text, GOV_ONLY.text]);
  });

  it("한 분야에만 있는 기록은 그 분야만 적은 확인 글로 묻는다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(itemOf(GOV_ONLY.text).querySelector(DELETE), "정부지원금 기록의 삭제 단추");

    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(confirmDialog).toHaveBeenCalledWith("「정부지원금」 히스토리에서 지웁니다. 지운 기록은 되돌릴 수 없습니다.", {
      title: DOMAIN_DELETE_TITLE,
      danger: true,
      confirmLabel: "지우기",
    });
    expect(set.gov.remove).toHaveBeenCalledTimes(1);
    expect([set.tax.remove, set.cert.remove].map((f) => f.mock.calls.length)).toEqual([0, 0]);
  });

  it("쓸 수 없는 분야에만 있는 내 기록에는 수정·삭제 단추가 없다 — 쓸 수 있는 분야의 내 기록에는 있다", async () => {
    const certOnly = mk("c-cert", "인증에만 있는 내 기록", 4);
    const set = makeSet({ certWritable: false, certList: [certOnly] });
    await render(set.sources);

    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text, GOV_ONLY.text, certOnly.text]);
    const certItem = itemOf(certOnly.text);
    expect(certItem.querySelector(EDIT)).toBeNull();
    expect(certItem.querySelector(DELETE)).toBeNull();
    expect(itemOf(TAX_ONLY.text).querySelector(EDIT)?.tagName).toBe("BUTTON");
    expect(itemOf(TAX_ONLY.text).querySelector(DELETE)?.tagName).toBe("BUTTON");

    // 인증 단추에서 봐도 마찬가지다.
    await click(filterButton("cert"), "인증 단추");
    expect(shownTexts()).toEqual([certOnly.text]);
    expect(qAll(EDIT)).toHaveLength(0);
    expect(qAll(DELETE)).toHaveLength(0);
  });

  it("쓸 수 있는 분야와 쓸 수 없는 분야에 같이 있는 기록은 「전체」에서도 쓸 수 있는 분야 하나로 바로 간다", async () => {
    const both = mk("c-both", "경정청구와 인증에 같이 있는 기록", 5);
    const tax = makeSource("tax", [both]);
    const cert = makeSource("cert", [both], { writable: false });
    await render([tax, cert]);

    await click(itemOf(both.text).querySelector(DELETE), "삭제 단추");

    expect(alertDialog).toHaveBeenCalledTimes(0);
    expect(confirmDialog).toHaveBeenCalledTimes(1);
    expect(tax.remove).toHaveBeenCalledTimes(1);
    expect(cert.remove).toHaveBeenCalledTimes(0);
  });
});

describe("UnifiedHistoryTab — 빈 목록 글", () => {
  it("전체는 「히스토리가 아직 없습니다.」, 분야는 「<이름> 히스토리가 아직 없습니다.」", async () => {
    const tax = makeSource("tax", []);
    const gov = makeSource("gov", []);
    const cert = makeSource("cert", []);
    await render([tax, gov, cert]);

    const paragraphs = () => qAll("p").map((p) => p.textContent);
    expect(paragraphs()).toContain("히스토리가 아직 없습니다.");

    await click(filterButton("tax"), "경정청구 단추");
    expect(paragraphs()).toContain("경정청구 히스토리가 아직 없습니다.");
    expect(paragraphs()).not.toContain("히스토리가 아직 없습니다.");

    await click(filterButton("cert"), "인증 단추");
    expect(paragraphs()).toContain("인증 히스토리가 아직 없습니다.");

    await click(filterButton("all"), "전체 단추");
    expect(paragraphs()).toContain("히스토리가 아직 없습니다.");
  });

  it("다른 분야에는 기록이 있어도 이 분야가 비면 이 분야 글이 뜬다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(filterButton("cert"), "인증 단추");

    expect(items()).toHaveLength(0);
    expect(qAll("p").map((p) => p.textContent)).toContain("인증 히스토리가 아직 없습니다.");
  });
});

describe("UnifiedHistoryTab — 읽기가 끝나기 전·첫 읽기가 모두 실패했을 때", () => {
  it("seed 를 준 분야의 기록은 읽기가 끝나기 전에 보이고 그때는 수정·삭제 단추가 없다 — 읽기가 끝나면 합친 목록으로 바뀐다", async () => {
    const taxGate = deferred<HistoryFetchResult>();
    const govGate = deferred<HistoryFetchResult>();
    const tax = makeSource("tax", [SHARED, TAX_ONLY], { seed: [SHARED, TAX_ONLY] });
    const gov = makeSource("gov", [SHARED, GOV_ONLY]);
    tax.fetch.mockImplementationOnce(() => taxGate.promise);
    gov.fetch.mockImplementationOnce(() => govGate.promise);
    await render([tax, gov]);

    // 읽기 전: 씨앗만 보인다.
    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text]);
    expect(qAll(EDIT)).toHaveLength(0);
    expect(qAll(DELETE)).toHaveLength(0);
    expect(filterButtons().map(countOf)).toEqual(["2", "2", "0"]);
    expect(qAll("[data-history-domain]", itemOf(SHARED.text)).map((b) => b.getAttribute("data-history-domain"))).toEqual(["tax"]);

    await act(async () => {
      taxGate.resolve({ comments: [SHARED, TAX_ONLY] });
      govGate.resolve({ comments: [SHARED, GOV_ONLY] });
    });
    await settle(0);

    // 읽은 뒤: 합친 목록, 단추가 생긴다.
    expect(shownTexts()).toEqual([SHARED.text, TAX_ONLY.text, GOV_ONLY.text]);
    expect(filterButtons().map(countOf)).toEqual(["3", "2", "2"]);
    expect(qAll("[data-history-domain]", itemOf(SHARED.text)).map((b) => b.getAttribute("data-history-domain"))).toEqual(["tax", "gov"]);
    expect(qAll(EDIT)).toHaveLength(3);
    expect(qAll(DELETE)).toHaveLength(3);
  });

  it("읽기가 끝나기 전에 분야 단추를 눌러도 씨앗이 그 분야 기록만으로 걸러진다", async () => {
    // 두 분야 모두 읽기가 끝나지 않는 채로 둔다.
    const pending = deferred<HistoryFetchResult>();
    const tax = makeSource("tax", [TAX_ONLY], { seed: [TAX_ONLY] });
    const gov = makeSource("gov", [GOV_ONLY], { seed: [GOV_ONLY] });
    tax.fetch.mockImplementationOnce(() => pending.promise);
    gov.fetch.mockImplementationOnce(() => pending.promise);
    await render([tax, gov]);
    expect(shownTexts()).toEqual([TAX_ONLY.text, GOV_ONLY.text]);

    await click(filterButton("gov"), "정부지원금 단추");

    expect(shownTexts()).toEqual([GOV_ONLY.text]);
    expect(qAll(EDIT)).toHaveLength(0);
  });

  it("모든 분야의 첫 fetch 가 실패해도 seed 를 준 분야의 기록이 그대로 보이고 수정·삭제 단추는 없다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY], { seed: [TAX_ONLY] });
    const gov = makeSource("gov", [GOV_ONLY]);
    tax.fetch.mockRejectedValue(new Error("경정청구 읽기 실패"));
    gov.fetch.mockRejectedValue(new Error("정부지원금 읽기 실패"));
    await render([tax, gov]);

    expect(shownTexts()).toEqual([TAX_ONLY.text]);
    expect(filterButtons().map(countOf)).toEqual(["1", "1", "0"]);
    expect(qAll(EDIT)).toHaveLength(0);
    expect(qAll(DELETE)).toHaveLength(0);
    errorSpy.mockRestore();
  });

  it("seed 가 없는 분야만 있고 첫 읽기가 모두 실패하면 목록은 비고 단추 건수는 가려진 채 흐려지지 않는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", []);
    tax.fetch.mockRejectedValue(new Error("읽기 실패"));
    await render([tax]);

    expect(items()).toHaveLength(0);
    const buttons = filterButtons();
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      const numberSpan = must(button.lastElementChild, "숫자 칸");
      expect(numberSpan.classList.contains("invisible")).toBe(true);
      expect(numberSpan.hasAttribute("data-count-pending")).toBe(true);
      expect(button.className).not.toContain("opacity-60");
    }
    errorSpy.mockRestore();
  });

  // ── 씨앗을 아직 모르는 분야(seedPending) — 목록이 메모 본문을 싣지 않게 되어(2026-12-07) 생긴 경우 ──
  // 사업자번호 없는 회사는 다른 분야가 행 칸에서 읽은 씨앗(빈 목록 포함)을 갖는다. 경정청구만 씨앗을 모를 때
  // 다른 분야 씨앗만 먼저 보이면 「기록 없음」이 잠깐 뜨거나 경정청구 글이 나중에 끼어들어 화면이 흔들린다.
  it("씨앗을 모르는 분야가 있으면 다른 분야의 씨앗이 먼저 보이지 않고 불러오는 중이다 — 읽기가 끝나면 한꺼번에 보인다", async () => {
    const taxGate = deferred<HistoryFetchResult>();
    const govGate = deferred<HistoryFetchResult>();
    const tax = makeSource("tax", [TAX_ONLY], { seedPending: true });
    const gov = makeSource("gov", [GOV_ONLY], { seed: [GOV_ONLY] });
    tax.fetch.mockImplementationOnce(() => taxGate.promise);
    gov.fetch.mockImplementationOnce(() => govGate.promise);
    await render([tax, gov]);

    // 읽기 전: 정부지원금 씨앗이 있어도 보이지 않고, 빙글 표시만 있다.
    expect(shownTexts()).toEqual([]);
    expect(q(".animate-spin")?.classList.contains("animate-spin")).toBe(true);
    expect(container.textContent).not.toContain("아직 히스토리가 없습니다");

    await act(async () => {
      taxGate.resolve({ comments: [TAX_ONLY] });
      govGate.resolve({ comments: [GOV_ONLY] });
    });
    await settle(0);

    expect(q(".animate-spin")).toBeNull();
    expect(shownTexts()).toEqual([TAX_ONLY.text, GOV_ONLY.text]);
    expect(filterButtons().map(countOf)).toEqual(["2", "1", "1"]);
  });

  it("다른 분야의 씨앗이 모두 빈 목록이어도 씨앗을 모르는 분야가 있으면 「기록 없음」이 잠깐 뜨지 않는다", async () => {
    const taxGate = deferred<HistoryFetchResult>();
    const tax = makeSource("tax", [TAX_ONLY], { seedPending: true });
    const gov = makeSource("gov", [], { seed: [] });
    tax.fetch.mockImplementationOnce(() => taxGate.promise);
    await render([tax, gov]);

    expect(q(".animate-spin")?.classList.contains("animate-spin")).toBe(true);
    expect(container.textContent).not.toContain("아직 히스토리가 없습니다");
    expect(container.textContent).not.toContain("히스토리가 아직 없습니다");

    await act(async () => {
      taxGate.resolve({ comments: [TAX_ONLY] });
    });
    await settle(0);

    expect(q(".animate-spin")).toBeNull();
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
  });

  it("씨앗을 모르는 분야의 첫 읽기가 실패해도 영원히 돌지 않는다 — 다른 분야를 읽었으면 그 기록이 보인다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY], { seedPending: true });
    const gov = makeSource("gov", [GOV_ONLY], { seed: [GOV_ONLY] });
    tax.fetch.mockRejectedValue(new Error("경정청구 읽기 실패"));
    await render([tax, gov]);

    expect(q(".animate-spin")).toBeNull();
    expect(shownTexts()).toEqual([GOV_ONLY.text]);
    errorSpy.mockRestore();
  });

  it("씨앗을 모른다는 표시가 없으면 지금처럼 씨앗 있는 분야만 먼저 보인다(보호선)", async () => {
    const pending = deferred<HistoryFetchResult>();
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY], { seed: [GOV_ONLY] });
    tax.fetch.mockImplementationOnce(() => pending.promise);
    gov.fetch.mockImplementationOnce(() => pending.promise);
    await render([tax, gov]);

    expect(shownTexts()).toEqual([GOV_ONLY.text]);
    expect(q(".animate-spin")).toBeNull();
  });

  it("건수를 아직 모르는 동안(읽기 전·씨앗 없음)에는 단추 숫자가 보이지 않고 0건처럼 흐려지지도 않는다 — 읽기가 끝나면 숫자가 나타나고 0건 분야만 흐려진다", async () => {
    const taxGate = deferred<HistoryFetchResult>();
    const govGate = deferred<HistoryFetchResult>();
    const certGate = deferred<HistoryFetchResult>();
    const tax = makeSource("tax", [TAX_ONLY], { seedPending: true });
    const gov = makeSource("gov", [GOV_ONLY], { seed: [GOV_ONLY] });
    const cert = makeSource("cert", []);
    tax.fetch.mockImplementationOnce(() => taxGate.promise);
    gov.fetch.mockImplementationOnce(() => govGate.promise);
    cert.fetch.mockImplementationOnce(() => certGate.promise);
    await render([tax, gov, cert]);

    // 읽기 전: 모든 단추(전체 + 분야 셋)의 숫자 칸이 자리는 두고 가려져 있고, 어느 단추도 흐리지 않다.
    const before = filterButtons();
    expect(before).toHaveLength(4);
    for (const button of before) {
      const numberSpan = must(button.lastElementChild, "숫자 칸");
      expect(numberSpan.classList.contains("invisible")).toBe(true);
      expect(numberSpan.hasAttribute("data-count-pending")).toBe(true);
      expect(button.className).not.toContain("opacity-60");
    }

    await act(async () => {
      taxGate.resolve({ comments: [TAX_ONLY] });
      govGate.resolve({ comments: [GOV_ONLY] });
      certGate.resolve({ comments: [] });
    });
    await settle(0);

    // 읽은 뒤: 가림이 사라지고 숫자가 맞으며, 0건인 분야(인증)만 흐리다.
    const after = filterButtons();
    expect(after.map(countOf)).toEqual(["2", "1", "1", "0"]);
    for (const button of after) {
      const numberSpan = must(button.lastElementChild, "숫자 칸");
      expect(numberSpan.classList.contains("invisible")).toBe(false);
      expect(numberSpan.hasAttribute("data-count-pending")).toBe(false);
    }
    expect(after.map((button) => button.className.includes("opacity-60"))).toEqual([false, false, false, true]);
  });

  it("씨앗을 모르는 분야와 씨앗 있는 분야의 첫 읽기가 모두 거절되어도 영원히 돌지 않고 「기록을 불러오지 못했어요」가 보인다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY], { seedPending: true });
    const gov = makeSource("gov", [GOV_ONLY], { seed: [GOV_ONLY] });
    tax.fetch.mockRejectedValue(new Error("경정청구 읽기 실패"));
    gov.fetch.mockRejectedValue(new Error("정부지원금 읽기 실패"));
    await render([tax, gov]);
    await settle(10_000);

    expect(q(".animate-spin")).toBeNull();
    expect(container.textContent).toContain("기록을 불러오지 못했어요");
    errorSpy.mockRestore();
  });
});

describe("UnifiedHistoryTab — 일부 분야만 읽기가 실패했을 때", () => {
  const failedNotice = () => q("[data-history-load-failed]");
  const emptyLine = () => qAll("p").map((p) => p.textContent);

  it("한 분야만 못 읽으면 목록 위에 그 분야 이름으로 안내가 뜨고, 읽은 분야 기록은 그대로 보인다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    gov.fetch.mockRejectedValue(new Error("정부지원금 읽기 실패"));
    await render([tax, gov]);

    const notice = must(failedNotice(), "일부 읽기 실패 안내");
    expect(notice.getAttribute("role")).toBe("status");
    expect(notice.getAttribute("data-history-load-failed")).toBe("gov");
    expect(notice.textContent).toBe(
      "정부지원금 히스토리를 불러오지 못했습니다. 지금 보이는 목록에 그 분야 기록이 빠져 있을 수 있습니다.",
    );
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
    errorSpy.mockRestore();
  });

  it("두 분야가 못 읽히면 sources 순서로 이름을 모두 적는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    const cert = makeSource("cert", []);
    gov.fetch.mockRejectedValue(new Error("정부지원금 읽기 실패"));
    cert.fetch.mockRejectedValue(new Error("인증 읽기 실패"));
    await render([tax, gov, cert]);

    expect(must(failedNotice(), "일부 읽기 실패 안내").textContent).toContain("정부지원금·인증 히스토리를 불러오지 못했습니다.");
    errorSpy.mockRestore();
  });

  it("못 읽은 분야 단추를 누르면 「아직 없습니다」가 아니라 못 불러왔다고 알린다 — 읽은 분야는 그대로 「아직 없습니다」", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", []);
    const gov = makeSource("gov", [GOV_ONLY]);
    gov.fetch.mockRejectedValue(new Error("정부지원금 읽기 실패"));
    await render([tax, gov]);

    await click(filterButton("gov"), "정부지원금 단추");
    expect(items()).toHaveLength(0);
    expect(emptyLine()).toContain("정부지원금 히스토리를 불러오지 못했습니다.");
    expect(emptyLine()).not.toContain("정부지원금 히스토리가 아직 없습니다.");

    await click(filterButton("tax"), "경정청구 단추");
    expect(emptyLine()).toContain("경정청구 히스토리가 아직 없습니다.");
    errorSpy.mockRestore();
  });

  it("모든 분야를 못 읽으면 공용 패널의 불러오기 실패만 뜨고 이 안내는 겹쳐 뜨지 않는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY], { seed: [TAX_ONLY] });
    const gov = makeSource("gov", [GOV_ONLY]);
    tax.fetch.mockRejectedValue(new Error("경정청구 읽기 실패"));
    gov.fetch.mockRejectedValue(new Error("정부지원금 읽기 실패"));
    await render([tax, gov]);

    expect(failedNotice()).toBeNull();
    expect(container.textContent).toContain("기록을 불러오지 못했어요");
    errorSpy.mockRestore();
  });

  it("다 읽혔으면 안내가 없다", async () => {
    const set = makeSet();
    await render(set.sources);

    expect(failedNotice()).toBeNull();
  });

  it("못 읽었던 분야가 다음 읽기에서 읽히면 안내가 사라지고 그 분야 기록이 보인다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    gov.fetch.mockRejectedValueOnce(new Error("정부지원금 읽기 실패"));
    await render([tax, gov], { pollingIntervalMs: 1000 });
    expect(must(failedNotice(), "일부 읽기 실패 안내").getAttribute("data-history-load-failed")).toBe("gov");
    expect(shownTexts()).toEqual([TAX_ONLY.text]);

    await settle(1000);

    expect(failedNotice()).toBeNull();
    expect(shownTexts()).toEqual([TAX_ONLY.text, GOV_ONLY.text]);
    errorSpy.mockRestore();
  });

  it("이미 읽어 둔 분야의 다시 읽기가 실패해도 이전 목록은 그대로 두고 안내를 띄운다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY], { poll: true });
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { pollingIntervalMs: 1000 });
    expect(failedNotice()).toBeNull();

    tax.fetch.mockRejectedValueOnce(new Error("경정청구 다시 읽기 실패"));
    await settle(1000);

    expect(must(failedNotice(), "일부 읽기 실패 안내").getAttribute("data-history-load-failed")).toBe("tax");
    expect(shownTexts()).toEqual([TAX_ONLY.text, GOV_ONLY.text]);
    // 이미 읽어 둔 분야라 단추를 눌러도 이전 목록이 보인다.
    await click(filterButton("tax"), "경정청구 단추");
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
    errorSpy.mockRestore();
  });
});

describe("UnifiedHistoryTab — 떠날 때 보내기·카톡 보고", () => {
  it("draftId 를 주고 글을 친 뒤 pagehide 를 보내면 기록할 곳 분야의 sendDraftOnLeave 가 그 글로 1번·다른 분야는 0번 불린다", async () => {
    const sendTax = vi.fn<SendDraft>();
    const sendGov = vi.fn<SendDraft>();
    const sendCert = vi.fn<SendDraft>();
    const tax = makeSource("tax", [TAX_ONLY], { sendDraftOnLeave: sendTax });
    const gov = makeSource("gov", [GOV_ONLY], { sendDraftOnLeave: sendGov });
    const cert = makeSource("cert", [], { sendDraftOnLeave: sendCert });
    await render([tax, gov, cert], { draftId: "uh-test-draft", contextDomain: "gov" });

    await typeInto(composerTextarea(), "치다 만 글");
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(sendGov).toHaveBeenCalledTimes(1);
    expect(sendGov).toHaveBeenCalledWith("치다 만 글");
    expect(sendTax).toHaveBeenCalledTimes(0);
    expect(sendCert).toHaveBeenCalledTimes(0);
  });

  it("분야 단추를 누르거나 select 로 고른 기록할 곳 분야로 보낸다", async () => {
    const sendTax = vi.fn<SendDraft>();
    const sendCert = vi.fn<SendDraft>();
    const tax = makeSource("tax", [TAX_ONLY], { sendDraftOnLeave: sendTax });
    const gov = makeSource("gov", [GOV_ONLY]);
    const cert = makeSource("cert", [], { sendDraftOnLeave: sendCert });
    await render([tax, gov, cert], { draftId: "uh-test-draft", contextDomain: "gov" });
    await click(filterButton("tax"), "경정청구 단추");
    await typeInto(composerTextarea(), "경정청구로 갈 글");
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(sendTax).toHaveBeenCalledTimes(1);
    expect(sendTax).toHaveBeenCalledWith("경정청구로 갈 글");
    expect(sendCert).toHaveBeenCalledTimes(0);

    // 글이 바뀌면 떠날 때 다시 보낼 수 있다 — 이번엔 select 로 고른 인증으로.
    await pickCompose("cert");
    await typeInto(composerTextarea(), "인증으로 갈 글");
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });
    expect(sendCert).toHaveBeenCalledTimes(1);
    expect(sendCert).toHaveBeenCalledWith("인증으로 갈 글");
    expect(sendTax).toHaveBeenCalledTimes(1);
  });

  it("기록할 곳 분야에 sendDraftOnLeave 가 없으면 아무 분야로도 보내지 않는다", async () => {
    const sendTax = vi.fn<SendDraft>();
    const tax = makeSource("tax", [TAX_ONLY], { sendDraftOnLeave: sendTax });
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { draftId: "uh-test-draft", contextDomain: "gov" });

    await typeInto(composerTextarea(), "보낼 곳 없는 글");
    await act(async () => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(sendTax).toHaveBeenCalledTimes(0);
  });

  // ── 다시 열었을 때 담아 둔 글 판정 — 첫 서버 읽기가 끝나기 전에는 판단하지 않는다(2026-12-07 화면 검토) ──
  // 경정청구는 씨앗이 있고(서버 읽기 결과에도 치다 만 글이 없다), 정부지원금은 씨앗이 없다(사업자번호 있는 회사의
  // 통합 히스토리에서 보관함 분야에 씨앗이 없는 모습). 두 분야 읽기를 약속으로 늦게 풀어, 첫 그림은 씨앗만 있는 상태로 둔다.
  const REOPEN_DRAFT_ID = "uh-test-draft";
  /** 담아 두는 열쇠는 부모가 준 번호 + 기록할 곳 분야(이 시험은 정부지원금이 기록할 곳). */
  const REOPEN_STORE_KEY = draftKey(`${REOPEN_DRAFT_ID}:gov`);
  const REOPEN_TEXT = "치다 만 글";
  async function renderReopened(serverHasText: boolean, props: Props = {}, opts: { taxWritable?: boolean } = {}) {
    // 떠날 때 담아 둔 글 — 저장 형식은 src/lib/history-draft.ts 의 writeDraft 와 같다(savedAt 은 ISO 글자).
    localStorage.setItem(
      REOPEN_STORE_KEY,
      JSON.stringify({ text: REOPEN_TEXT, savedAt: new Date().toISOString() }),
    );
    const sentOnLeave = mk("c-left-sent", REOPEN_TEXT, 4);
    const govServerList = serverHasText ? [GOV_ONLY, sentOnLeave] : [GOV_ONLY];
    const taxGate = deferred<HistoryFetchResult>();
    const govGate = deferred<HistoryFetchResult>();
    const tax = makeSource("tax", [TAX_ONLY], { seed: [TAX_ONLY], writable: opts.taxWritable ?? true });
    const gov = makeSource("gov", govServerList);
    tax.fetch.mockImplementationOnce(() => taxGate.promise);
    gov.fetch.mockImplementationOnce(() => govGate.promise);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov", ...props });
    /** 두 분야의 첫 읽기를 함께 푼다. */
    const resolveFirstReads = async () => {
      await act(async () => {
        taxGate.resolve({ comments: [TAX_ONLY] });
        govGate.resolve({ comments: govServerList });
      });
      await settle(0);
    };
    return { resolveFirstReads, tax, gov };
  }

  it("씨앗 있는 분야 + 씨앗 없는 분야: 떠날 때 보낸 글이 서버 목록에 있으면 다시 열어도 작성칸에 채우지 않고 담아 둔 글을 지운다", async () => {
    const { resolveFirstReads } = await renderReopened(true);

    // 첫 읽기 전: 씨앗만 보이고, 판단을 미뤘으니 작성칸은 비어 있고 담아 둔 글도 그대로 있다.
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
    expect(composerTextarea().value).toBe("");
    expect(JSON.parse(localStorage.getItem(REOPEN_STORE_KEY) ?? "null")?.text).toBe(REOPEN_TEXT);

    await resolveFirstReads();

    // 첫 읽기 뒤: 서버 목록에 같은 글이 있으니 되살리지 않고 담아 둔 글을 버린다 — Enter 한 번에 같은 글이 또 올라가는 길이 없다.
    expect(shownTexts()).toContain(REOPEN_TEXT);
    expect(composerTextarea().value).toBe("");
    expect(localStorage.getItem(REOPEN_STORE_KEY)).toBeNull();
  });

  it("서버 목록에 없는 글이면 첫 읽기 뒤 작성칸에 되살린다", async () => {
    const { resolveFirstReads } = await renderReopened(false);

    // 첫 읽기 전에는 되살리지 않는다.
    expect(composerTextarea().value).toBe("");

    await resolveFirstReads();

    expect(shownTexts()).not.toContain(REOPEN_TEXT);
    expect(composerTextarea().value).toBe(REOPEN_TEXT);
  });

  it("(다) 담아 둔 글이 있으면 첫 읽기가 끝나기 전에는 작성칸이 잠기고 치거나 Enter 를 눌러도 담아 둔 글이 덮이거나 서버에 쓰이지 않는다 — 읽기가 끝나면 되살리고 푼다", async () => {
    const { resolveFirstReads, tax, gov } = await renderReopened(false);
    const textarea = composerTextarea();

    // 첫 읽기 전: 잠겨 있고 왜 잠겼는지 안내가 보이며 등록 단추도 막혀 있다.
    expect(textarea.readOnly).toBe(true);
    expect(textarea.placeholder).toBe("쓰다 만 글을 확인하는 중입니다…");
    expect(sendButton().disabled).toBe(true);

    // 잠긴 칸에 치려 해도(change 이벤트) 담아 둔 글은 그대로다 — 400ms 이상 기다려 「잠깐 쉬었다 담기」가 돌 시간을 준다.
    await typeInto(textarea, "대조 중에 친 글");
    await settle(600);
    expect(JSON.parse(localStorage.getItem(REOPEN_STORE_KEY) ?? "null")?.text).toBe(REOPEN_TEXT);

    // Enter 를 눌러도 어느 분야에도 쓰지 않는다.
    await act(async () => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle(0);
    expect(gov.create).toHaveBeenCalledTimes(0);
    expect(tax.create).toHaveBeenCalledTimes(0);

    // 첫 읽기가 끝나고 서버에 없으니 되살린다 — 잠금도 풀린다.
    await resolveFirstReads();
    expect(composerTextarea().value).toBe(REOPEN_TEXT);
    expect(composerTextarea().readOnly).toBe(false);
    expect(composerTextarea().placeholder).toBe("정부지원금 히스토리를 입력하세요... (Enter로 등록)");
    expect(gov.create).toHaveBeenCalledTimes(0);
    expect(tax.create).toHaveBeenCalledTimes(0);
  });

  it("(라) 분야 단추로 거른 채 열려도 담아 둔 글은 읽은 분야 전부와 대조한다 — 다른 분야에 이미 들어간 글은 되살리지 않고 담아 둔 글을 지운다", async () => {
    // 보이는 목록은 경정청구(tax)만이고, 떠날 때 보낸 글은 정부지원금(gov) 서버 목록에만 들어 있다.
    // 경정청구가 읽기 전용이라 기록할 곳은 정부지원금으로 떨어지고, 담아 둔 글 열쇠도 정부지원금 것이다.
    const { resolveFirstReads } = await renderReopened(true, { initialFilter: "tax" }, { taxWritable: false });
    await resolveFirstReads();

    expect(filterButton("tax").getAttribute("aria-pressed")).toBe("true");
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
    expect(composerTextarea().value).toBe("");
    expect(composerTextarea().readOnly).toBe(false);
    expect(localStorage.getItem(REOPEN_STORE_KEY)).toBeNull();
  });

  // ── 담아 두는 열쇠는 업체 번호 + 기록할 곳 분야 — 다른 분야용으로 친 글이 엉뚱한 분야에서 되살아나지 않는다 ──
  const storedText = (key: string) => JSON.parse(localStorage.getItem(draftKey(key)) ?? "null")?.text ?? null;

  it("치던 글은 업체 번호만이 아니라 기록할 곳 분야까지 붙은 열쇠에 담긴다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });

    await typeInto(composerTextarea(), "정부지원금으로 갈 글");
    await settle(600);

    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("정부지원금으로 갈 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBeNull();
    // 업체 번호만 쓴 옛 열쇠에는 더 담지 않는다.
    expect(storedText(REOPEN_DRAFT_ID)).toBeNull();
  });

  it("다른 분야용으로 담아 둔 글은 기록할 곳이 정부지원금으로 열려도 작성칸에 되살리지 않고 그 분야 열쇠에 그대로 둔다", async () => {
    localStorage.setItem(
      draftKey(`${REOPEN_DRAFT_ID}:tax`),
      JSON.stringify({ text: "경정청구용으로 치던 글", savedAt: new Date().toISOString() }),
    );
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await settle(600);

    expect(composerTextarea().value).toBe("");
    expect(composerTextarea().readOnly).toBe(false);
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구용으로 치던 글");
  });

  it("치던 중 기록할 곳을 바꾸면 글은 작성칸에 남고 새 분야 열쇠로 옮겨 담긴다 — 옛 분야 열쇠는 비워져 글을 지워도 되살아나지 않는다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    const cert = makeSource("cert", []);
    await render([tax, gov, cert], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });

    await typeInto(composerTextarea(), "옮겨 갈 글");
    await pickCompose("cert");
    await settle(600);

    expect(composerTextarea().value).toBe("옮겨 갈 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:cert`)).toBe("옮겨 갈 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();

    // 작성칸을 비우면 새 열쇠도 비워지고, 옛 분야 열쇠는 이미 비어 있다.
    await typeInto(composerTextarea(), "");
    await settle(600);
    expect(storedText(`${REOPEN_DRAFT_ID}:cert`)).toBeNull();
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
  });

  it("옮겨 담긴 글을 등록하면 새 분야로 저장되고 그 열쇠가 비워진다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    const cert = makeSource("cert", []);
    await render([tax, gov, cert], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });

    await typeInto(composerTextarea(), "인증으로 보낼 글");
    await pickCompose("cert");
    await settle(600);
    await click(sendButton(), "등록 단추");

    expect(cert.create).toHaveBeenCalledTimes(1);
    expect(gov.create).toHaveBeenCalledTimes(0);
    expect(storedText(`${REOPEN_DRAFT_ID}:cert`)).toBeNull();
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
  });

  it("업체(draftId)가 바뀌면 앞 업체에서 치던 글은 그 업체 열쇠에 그대로 남는다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { draftId: "company-a", contextDomain: "gov" });
    await typeInto(composerTextarea(), "A 업체 글");
    await settle(600);
    expect(storedText("company-a:gov")).toBe("A 업체 글");

    await rerender({ draftId: "company-b" });
    await settle(600);

    expect(storedText("company-a:gov")).toBe("A 업체 글");
    // 앞 업체 글이 새 업체 열쇠로 옮겨지거나 작성칸에 남아 새 업체 기록으로 들어가지 않는다.
    expect(storedText("company-b:gov")).toBeNull();
    expect(composerTextarea().value).toBe("");
  });

  // ── 열쇠가 바뀔 때 담아 둔 글을 잃지 않는다(2026-12-11 리뷰) ──
  const stashDraft = (key: string, text: string) =>
    localStorage.setItem(draftKey(key), JSON.stringify({ text, savedAt: new Date().toISOString() }));

  it("다른 분야 열쇠에 담아 둔 글은 그 분야를 기록할 곳으로 고르면 작성칸에 되살아나고 지워지지 않는다", async () => {
    stashDraft(`${REOPEN_DRAFT_ID}:tax`, "경정청구용으로 치던 글");
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await settle(600);
    expect(composerTextarea().value).toBe("");

    await pickCompose("tax");
    await settle(600);

    expect(composerTextarea().value).toBe("경정청구용으로 치던 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구용으로 치던 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
  });

  it("새 분야에도 담아 둔 글이 있으면 치던 글은 옛 분야 열쇠에 남고 새 분야 글이 되살아난다 — 다시 돌아오면 치던 글이 돌아온다", async () => {
    stashDraft(`${REOPEN_DRAFT_ID}:tax`, "경정청구 글");
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await typeInto(composerTextarea(), "정부지원금 글");
    await settle(600);

    await pickCompose("tax");
    await settle(600);
    expect(composerTextarea().value).toBe("경정청구 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("정부지원금 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구 글");

    await pickCompose("gov");
    await settle(600);
    expect(composerTextarea().value).toBe("정부지원금 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("정부지원금 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구 글");
  });

  it("첫 읽기 전에 기록할 곳을 바꿔도 아직 대조하지 않은 옛 분야 글을 지우지 않고, 다시 돌아오면 대조해 되살린다", async () => {
    const { resolveFirstReads } = await renderReopened(false);
    expect(composerTextarea().readOnly).toBe(true);

    await pickCompose("tax");
    await settle(600);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe(REOPEN_TEXT);

    await resolveFirstReads();
    await settle(600);
    expect(composerTextarea().value).toBe("");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe(REOPEN_TEXT);

    await pickCompose("gov");
    await settle(600);
    expect(composerTextarea().value).toBe(REOPEN_TEXT);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe(REOPEN_TEXT);
  });

  it("모든 분야 읽기가 실패한 채 기록할 곳이 바뀌어도 옛 분야 글을 지우지 않는다", async () => {
    stashDraft(`${REOPEN_DRAFT_ID}:gov`, "실패 중에 남은 글");
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    tax.fetch.mockImplementation(async () => {
      throw new Error("읽기 실패");
    });
    gov.fetch.mockImplementation(async () => {
      throw new Error("읽기 실패");
    });
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await settle(600);

    // 작성칸은 실패 화면으로 숨지만 분야 단추로 기록할 곳(경정청구)이 바뀐다.
    await click(filterButton("tax"), "경정청구 단추");
    await settle(600);

    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("실패 중에 남은 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBeNull();
  });

  it("400ms 가 지나기 전에 창이 닫혀도 치던 글은 지금 열쇠에만 담긴다 — 옮긴 뒤 닫아도 옛 분야 열쇠에 다시 생기지 않는다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    const cert = makeSource("cert", []);
    await render([tax, gov, cert], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await typeInto(composerTextarea(), "닫기 전 글");
    await pickCompose("cert");
    await typeInto(composerTextarea(), "닫기 전 글 더");

    await act(async () => root.unmount());
    root = createRoot(container); // 뒷정리가 다시 닫을 수 있게 새로 만든다

    expect(storedText(`${REOPEN_DRAFT_ID}:cert`)).toBe("닫기 전 글 더");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
  });

  it("업체가 바뀌면 새 업체 열쇠에 담아 둔 글을 대조해 되살린다", async () => {
    stashDraft("company-b:gov", "B 업체 글");
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    await render([tax, gov], { draftId: "company-a", contextDomain: "gov" });
    await typeInto(composerTextarea(), "A 업체 글");
    await settle(600);

    await rerender({ draftId: "company-b" });
    await settle(600);

    expect(composerTextarea().value).toBe("B 업체 글");
    expect(storedText("company-a:gov")).toBe("A 업체 글");
    expect(storedText("company-b:gov")).toBe("B 업체 글");
  });

  it("전송 요청이 끝나기 전에 기록할 곳을 바꾸면 새 분야의 치던 글·보관함을 지우지 않고 전송한 분야 열쇠만 지운다", async () => {
    stashDraft(`${REOPEN_DRAFT_ID}:tax`, "경정청구 담아 둔 글");
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    const sendGate = deferred<UnifiedComment[]>();
    gov.create.mockImplementationOnce(() => sendGate.promise);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await typeInto(composerTextarea(), "정부지원금 보낼 글");
    await settle(600);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("정부지원금 보낼 글");

    // 등록 시작(응답 전)
    await click(sendButton(), "등록 단추");
    expect(gov.create).toHaveBeenCalledTimes(1);

    // 응답 전에 기록할 곳을 경정청구로 바꾼다 → 경정청구에 담아 둔 글이 작성칸에 되살아난다.
    await pickCompose("tax");
    await settle(0);
    expect(composerTextarea().value).toBe("경정청구 담아 둔 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구 담아 둔 글");

    // 이제 정부지원금 등록 응답이 돌아온다 → 경정청구 작성칸·보관함은 그대로, 정부지원금 열쇠만 비워진다.
    await act(async () => {
      sendGate.resolve([GOV_ONLY, mk("g-new", "정부지원금 보낼 글", 5)]);
    });
    await settle(600);

    expect(composerTextarea().value).toBe("경정청구 담아 둔 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구 담아 둔 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
  });

  it("전송 요청이 끝나기 전에 빈 다른 분야로 기록할 곳을 바꿔도 전송 중인 글이 새 분야로 옮겨지지 않는다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    const sendGate = deferred<UnifiedComment[]>();
    gov.create.mockImplementationOnce(() => sendGate.promise);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await typeInto(composerTextarea(), "정부지원금 전송 중 글");
    await settle(600);

    await click(sendButton(), "등록 단추");
    await pickCompose("tax");
    await settle(600);

    // 전송 중인 글이 경정청구 작성칸·보관함으로 옮겨지지 않아야 한다.
    expect(composerTextarea().value).toBe("");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBeNull();

    await act(async () => {
      sendGate.resolve([GOV_ONLY, mk("g-new", "정부지원금 전송 중 글", 5)]);
    });
    await settle(600);
    expect(composerTextarea().value).toBe("");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBeNull();
  });

  it("전송 요청이 실패했을 때 이미 다른 분야로 바꿨다면 새 분야 작성칸을 덮지 않고 원래 분야 열쇠에만 남겨 둔다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    stashDraft(`${REOPEN_DRAFT_ID}:tax`, "경정청구 글");
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    let rejectSend!: (err: Error) => void;
    gov.create.mockImplementationOnce(
      () =>
        new Promise<UnifiedComment[]>((_, reject) => {
          rejectSend = reject;
        }),
    );
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });
    await typeInto(composerTextarea(), "실패할 정부지원금 글");
    await settle(600);

    await click(sendButton(), "등록 단추");
    await pickCompose("tax");
    await settle(0);
    expect(composerTextarea().value).toBe("경정청구 글");

    await act(async () => {
      rejectSend(new Error("저장 실패"));
    });
    await settle(600);

    expect(composerTextarea().value).toBe("경정청구 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구 글");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("실패할 정부지원금 글");
    errorSpy.mockRestore();
  });

  it("전송 중 기록할 곳이 없어졌다가(보기 전용) 성공 뒤 돌아오면 방금 저장한 글이 작성칸·보관함에 남지 않는다", async () => {
    const tax = makeSource("tax", [TAX_ONLY], { writable: false });
    const gov = { ...makeSource("gov", []), createsOnFirstWrite: true };
    const sendGate = deferred<UnifiedComment[]>();
    gov.create.mockImplementationOnce(() => sendGate.promise);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });

    await click(filterButton("gov"), "정부지원금 단추");
    await typeInto(composerTextarea(), "첫 정부지원금 메모");
    await settle(600);

    await click(sendButton(), "등록 단추");
    await click(filterButton("all"), "전체 단추");
    expect(q("textarea")).toBeNull();

    await act(async () => {
      sendGate.resolve([mk("g-first", "첫 정부지원금 메모", 5)]);
    });
    await settle(600);

    await click(filterButton("gov"), "정부지원금 단추");
    await settle(600);

    expect(composerTextarea().value).toBe("");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
  });

  it("전송 중 기록할 곳이 없어진 사이 저장이 실패하면 다시 그 분야로 돌아왔을 때 실패한 글이 되살아난다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY], { writable: false });
    const gov = { ...makeSource("gov", []), createsOnFirstWrite: true };
    let rejectSend!: (err: Error) => void;
    gov.create.mockImplementationOnce(
      () =>
        new Promise<UnifiedComment[]>((_, reject) => {
          rejectSend = reject;
        }),
    );
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });

    await click(filterButton("gov"), "정부지원금 단추");
    await typeInto(composerTextarea(), "실패한 첫 정부지원금 메모");
    await settle(600);

    await click(sendButton(), "등록 단추");
    await click(filterButton("all"), "전체 단추");
    expect(q("textarea")).toBeNull();

    await act(async () => {
      rejectSend(new Error("저장 실패"));
    });
    await settle(600);

    await click(filterButton("gov"), "정부지원금 단추");
    await settle(600);

    expect(composerTextarea().value).toBe("실패한 첫 정부지원금 메모");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("실패한 첫 정부지원금 메모");
    errorSpy.mockRestore();
  });

  it("전송 중 다른 분야로 바꾼 뒤 보기 전용을 거쳤다 돌아와도 다른 분야의 치던 글이 지워지지 않는다", async () => {
    stashDraft(`${REOPEN_DRAFT_ID}:tax`, "경정청구 초안");
    const tax = { ...makeSource("tax", []), createsOnFirstWrite: true };
    const gov = { ...makeSource("gov", []), createsOnFirstWrite: true };
    const sendGate = deferred<UnifiedComment[]>();
    gov.create.mockImplementationOnce(() => sendGate.promise);
    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov" });

    await click(filterButton("gov"), "정부지원금 단추");
    await typeInto(composerTextarea(), "정부지원금 전송 글");
    await settle(600);

    await click(sendButton(), "등록 단추");
    await click(filterButton("tax"), "경정청구 단추");
    await settle(0);
    expect(composerTextarea().value).toBe("경정청구 초안");

    await click(filterButton("all"), "전체 단추");
    expect(q("textarea")).toBeNull();

    await act(async () => {
      sendGate.resolve([mk("g-first", "정부지원금 전송 글", 5)]);
    });
    await settle(600);

    await click(filterButton("tax"), "경정청구 단추");
    await settle(600);

    expect(composerTextarea().value).toBe("경정청구 초안");
    expect(storedText(`${REOPEN_DRAFT_ID}:tax`)).toBe("경정청구 초안");
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
  });

  it("창을 닫지 않고 업체(draftId·sources)만 바뀌면 옛 업체 목록이 아니라 새 업체 첫 읽기가 끝난 뒤 대조한다", async () => {
    const sameText = "공통 문구";
    stashDraft("company-b:gov", sameText);
    const aTax = makeSource("tax", [TAX_ONLY]);
    // A 업체 서버에는 B 업체가 쓰던 글과 우연히 같은 문구가 이미 있다.
    const aGov = makeSource("gov", [GOV_ONLY, mk("a-dup", sameText, 5)]);
    await render([aTax, aGov], { draftId: "company-a", contextDomain: "gov" });
    await settle(0);

    // B 업체로 전환 — B 업체의 첫 읽기는 아직 끝나지 않았고, B 서버에는 그 글이 없다.
    const bTaxGate = deferred<HistoryFetchResult>();
    const bGovGate = deferred<HistoryFetchResult>();
    const bTax = makeSource("tax", [TAX_ONLY], { seed: [TAX_ONLY] });
    const bGov = makeSource("gov", [GOV_ONLY]);
    bTax.fetch.mockImplementationOnce(() => bTaxGate.promise);
    bGov.fetch.mockImplementationOnce(() => bGovGate.promise);

    await rerender({ sources: [bTax, bGov], draftId: "company-b" });
    await settle(0);

    // 새 업체 첫 읽기 전: 옛 업체(A) 목록으로 지워지지 않고 대조 대기(잠금) 상태여야 한다.
    expect(composerTextarea().readOnly).toBe(true);
    expect(storedText("company-b:gov")).toBe(sameText);

    await act(async () => {
      bTaxGate.resolve({ comments: [TAX_ONLY] });
      bGovGate.resolve({ comments: [GOV_ONLY] });
    });
    await settle(0);

    // B 업체 서버에는 없으므로 정상적으로 되살아난다.
    expect(composerTextarea().readOnly).toBe(false);
    expect(composerTextarea().value).toBe(sameText);
    expect(storedText("company-b:gov")).toBe(sameText);
  });

  // ── 일부 분야 읽기만 실패했을 때 못 읽은 분야의 담아 둔 글을 되살려 두 번 올리지 않는다 ──
  it("다시 열 때 기록할 분야(정부지원금) 읽기만 실패하면 이미 올라간 쓰다 만 글을 되살리지 않고, 다음 읽기에서 확인되면 지운다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const alreadySent = mk("c-already", REOPEN_TEXT, 5);
    stashDraft(`${REOPEN_DRAFT_ID}:gov`, REOPEN_TEXT);
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY, alreadySent]);
    gov.fetch.mockRejectedValueOnce(new Error("정부지원금 일시 오류"));

    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov", pollingIntervalMs: 5000 });
    await settle(600);

    // 경정청구는 읽혔지만 정부지원금은 못 읽었다 — 정부지원금에 이미 올라간 글을 되살리지 않고 작성칸을 잠근 채 둔다.
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
    expect(composerTextarea().value).toBe("");
    expect(composerTextarea().readOnly).toBe(true);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe(REOPEN_TEXT);

    // 다음 주기 읽기에 정부지원금이 성공하면 서버 목록에 같은 글이 있으므로 담아 둔 글을 지우고 잠금을 푼다.
    await settle(5000);
    expect(shownTexts()).toContain(REOPEN_TEXT);
    expect(composerTextarea().value).toBe("");
    expect(composerTextarea().readOnly).toBe(false);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();
    errorSpy.mockRestore();
  });

  it("기록할 분야 읽기만 실패했다가 다음 읽기에서 서버에 없는 것으로 확인되면 그때 작성칸에 되살린다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    stashDraft(`${REOPEN_DRAFT_ID}:gov`, REOPEN_TEXT);
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    gov.fetch.mockRejectedValueOnce(new Error("정부지원금 일시 오류"));

    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov", pollingIntervalMs: 5000 });
    await settle(600);
    expect(composerTextarea().value).toBe("");
    expect(composerTextarea().readOnly).toBe(true);

    // 읽은 분야(경정청구)로 기록할 곳을 바꾸면 그 분야는 잠기지 않고 쓸 수 있으며, 못 읽은 정부지원금 글은 남는다.
    await pickCompose("tax");
    await settle(600);
    expect(composerTextarea().readOnly).toBe(false);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe(REOPEN_TEXT);

    // 다시 정부지원금으로 돌아와 다음 읽기가 성공하면 서버에 없으니 되살리고 잠금을 푼다.
    await pickCompose("gov");
    await settle(5000);
    expect(composerTextarea().value).toBe(REOPEN_TEXT);
    expect(composerTextarea().readOnly).toBe(false);
    errorSpy.mockRestore();
  });

  it("기록할 분야 읽기만 실패했지만 그 분야에 담아 둔 글이 없으면 작성칸이 잠기지 않고 입력·지우기가 정상 동작한다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = makeSource("gov", [GOV_ONLY]);
    gov.fetch.mockRejectedValueOnce(new Error("정부지원금 일시 오류"));

    await render([tax, gov], { draftId: REOPEN_DRAFT_ID, contextDomain: "gov", pollingIntervalMs: 5000 });
    await settle(600);
    expect(composerTextarea().readOnly).toBe(false);

    // 새로 쳤다가 전부 지운 뒤 정부지원금 읽기가 성공해도 지운 글이 되살아나지 않는다.
    await typeInto(composerTextarea(), "임시 입력");
    await settle(600);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBe("임시 입력");
    await typeInto(composerTextarea(), "");
    await settle(600);
    expect(storedText(`${REOPEN_DRAFT_ID}:gov`)).toBeNull();

    await settle(5000);
    expect(composerTextarea().value).toBe("");
    errorSpy.mockRestore();
  });
  it("buildKakaoReport 를 주면 카톡 보고 단추가 합친 항목(분야 정보 포함)으로 부른다", async () => {
    const set = makeSet();
    const buildKakaoReport = vi.fn<BuildKakaoReport>(async () => "대표님께 보낼 글");
    await render(set.sources, { buildKakaoReport });

    await click(itemOf(SHARED.text).querySelector(KAKAO), "카톡 보고 단추");

    expect(buildKakaoReport).toHaveBeenCalledTimes(1);
    expect(buildKakaoReport.mock.calls[0]?.[0]).toMatchObject({
      id: SHARED.id,
      originalId: SHARED.id,
      text: SHARED.text,
      domains: ["tax", "gov"],
    });
  });
});

describe("UnifiedHistoryTab — sources 가 바뀔 때", () => {
  it("sources 에서 눌려 있던 분야가 없어지면 전체로 보고, 새 sources 로 다시 읽는다", async () => {
    const set = makeSet();
    await render(set.sources, { initialFilter: "cert" });
    expect(filterButton("cert").getAttribute("aria-pressed")).toBe("true");

    const nextTax = makeSource("tax", [TAX_ONLY]);
    const nextGov = makeSource("gov", [GOV_ONLY]);
    await render([nextTax, nextGov]);

    expect(filterButtons().map((b) => b.getAttribute("data-history-filter"))).toEqual(["all", "tax", "gov"]);
    expect(filterButtons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    expect(nextTax.fetch).toHaveBeenCalledTimes(1);
    expect(nextGov.fetch).toHaveBeenCalledTimes(1);
    expect(shownTexts()).toEqual([TAX_ONLY.text, GOV_ONLY.text]);
    expect(filterButtons().map(countOf)).toEqual(["2", "1", "1"]);
  });
});

// ── 분야마다 따로 받는 입력칸 조각·보낸 뒤 처리·카톡 보고문(NO.847 S5b) ──
// 정부지원금 「통화 예약」 같은 것은 그 분야에 쓸 때만 나와야 하고, 다른 분야에 쓸 때는 안 붙어야 한다.

type SourceOnSent = NonNullable<UnifiedHistoryTabSource["onSent"]>;
type SourceBuildKakao = NonNullable<UnifiedHistoryTabSource["buildKakaoReport"]>;
type SourceExtras = Pick<UnifiedHistoryTabSource, "composerExtra" | "onSent" | "buildKakaoReport">;

/** 같은 저장소 흉내에 분야 선택 칸만 얹는다 — 호출 기록은 그대로 이어진다. */
const withExtras = (source: FakeSource, extras: SourceExtras): FakeSource => ({ ...source, ...extras });
const reportBox = () => must(q('textarea[aria-label="보고문"]'), "카톡 보고문 글상자") as HTMLTextAreaElement;
const AI_FAILED_NOTICE = "AI 가 다시 쓰지 못해";

describe("UnifiedHistoryTab — 분야별 입력칸 조각", () => {
  it("정부지원금 연결부에만 composerExtra 를 주면 기록할 곳이 정부지원금일 때만 보이고, 경정청구 단추를 누르면 안 보인다", async () => {
    const set = makeSet();
    const gov = withExtras(set.gov, { composerExtra: <span>통화 예약 조각</span> });
    await render([set.tax, gov, set.cert], { contextDomain: "gov" });
    expect(composeSelect().value).toBe("gov");
    expect(container.textContent).toContain("통화 예약 조각");

    await click(filterButton("tax"), "경정청구 단추");
    expect(composeSelect().value).toBe("tax");
    expect(container.textContent).not.toContain("통화 예약 조각");

    // 단추는 그대로 두고 select 로 기록할 곳만 바꿔도 따라간다.
    await pickCompose("gov");
    expect(container.textContent).toContain("통화 예약 조각");
    await pickCompose("cert");
    expect(container.textContent).not.toContain("통화 예약 조각");
  });

  it("props.composerExtra 를 함께 주면 그 분야에 조각이 없는 곳에서는 그것이 보이고, 조각이 있는 분야에서는 그 분야 것이 보인다", async () => {
    const set = makeSet();
    const gov = withExtras(set.gov, { composerExtra: <span>통화 예약 조각</span> });
    await render([set.tax, gov, set.cert], { contextDomain: "gov", composerExtra: <span>공통 조각</span> });

    expect(container.textContent).toContain("통화 예약 조각");
    expect(container.textContent).not.toContain("공통 조각");

    await click(filterButton("tax"), "경정청구 단추");
    expect(container.textContent).toContain("공통 조각");
    expect(container.textContent).not.toContain("통화 예약 조각");
  });
});

describe("UnifiedHistoryTab — 분야별 보낸 뒤 처리", () => {
  it("정부지원금에 저장하면 그 연결부 onSent 가 (글)로 1번, props.onSent 가 (글, 분야)로 그 뒤에 1번 불린다", async () => {
    const set = makeSet();
    const order: string[] = [];
    const govOnSent = vi.fn<SourceOnSent>(() => {
      order.push("분야");
    });
    const onSent = vi.fn<OnSent>(() => {
      order.push("앱");
    });
    const gov = withExtras(set.gov, { onSent: govOnSent });
    await render([set.tax, gov, set.cert], { contextDomain: "gov", onSent });

    await send("통화하고 남기는 기록");

    expect(govOnSent).toHaveBeenCalledTimes(1);
    expect(govOnSent).toHaveBeenCalledWith("통화하고 남기는 기록");
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith("통화하고 남기는 기록", "gov");
    expect(order).toEqual(["분야", "앱"]);
    expect(must(toast(), "등록 알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
  });

  it("경정청구에 저장하면 정부지원금 onSent 는 0번이고 props.onSent 만 (글, 경정청구)로 불린다", async () => {
    const set = makeSet();
    const govOnSent = vi.fn<SourceOnSent>();
    const onSent = vi.fn<OnSent>();
    const gov = withExtras(set.gov, { onSent: govOnSent });
    await render([set.tax, gov, set.cert], { contextDomain: "gov", onSent });

    await click(filterButton("tax"), "경정청구 단추");
    await send("경정청구에 남기는 기록");

    expect(set.tax.create).toHaveBeenCalledTimes(1);
    expect(govOnSent).toHaveBeenCalledTimes(0);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith("경정청구에 남기는 기록", "tax");
  });

  it("정부지원금 onSent 가 실패해도 props.onSent 는 1번 불리고, 저장된 기록은 목록에 남으며, 저장 실패 안내는 뜨지 않는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const set = makeSet();
    const failure = new Error("통화 예약 실패");
    const govOnSent = vi.fn<SourceOnSent>(async () => {
      throw failure;
    });
    const onSent = vi.fn<OnSent>();
    const gov = withExtras(set.gov, { onSent: govOnSent });
    await render([set.tax, gov, set.cert], { contextDomain: "gov", onSent });

    await send("뒤따르는 일이 실패해도 남는 기록");

    expect(set.gov.create).toHaveBeenCalledTimes(1);
    expect(govOnSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith("뒤따르는 일이 실패해도 남는 기록", "gov");
    expect(shownTexts()).toContain("뒤따르는 일이 실패해도 남는 기록");
    expect(alertDialog).toHaveBeenCalledTimes(0);
    // 「저장은 됐고 뒤따르는 일만 실패」로 기록된다.
    expect(errorSpy).toHaveBeenCalledWith("onSent failed after comment save:", failure);
    errorSpy.mockRestore();
  });

  it("분야 onSent 와 props.onSent 가 모두 실패하면 앞선 분야 쪽 오류가 남는다", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const set = makeSet();
    const sourceFailure = new Error("분야 뒤처리 실패");
    const appFailure = new Error("앱 뒤처리 실패");
    const govOnSent = vi.fn<SourceOnSent>(async () => {
      throw sourceFailure;
    });
    const onSent = vi.fn<OnSent>(async () => {
      throw appFailure;
    });
    const gov = withExtras(set.gov, { onSent: govOnSent });
    await render([set.tax, gov, set.cert], { contextDomain: "gov", onSent });

    await send("둘 다 실패하는 기록");

    expect(govOnSent).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledWith("onSent failed after comment save:", sourceFailure);
    expect(errorSpy).not.toHaveBeenCalledWith("onSent failed after comment save:", appFailure);
    errorSpy.mockRestore();
  });
});

describe("UnifiedHistoryTab — 분야별 카톡 보고문", () => {
  it("정부지원금 기록의 카톡 단추를 누르면 정부지원금 연결부 buildKakaoReport 가 그 기록의 originalId 로 1번 불리고 돌려준 글이 창에 보인다", async () => {
    const set = makeSet();
    const buildGov = vi.fn<SourceBuildKakao>(async () => "정부지원금 보고문 글");
    const buildTax = vi.fn<SourceBuildKakao>(async () => "경정청구 보고문 글");
    const gov = withExtras(set.gov, { buildKakaoReport: buildGov });
    const tax = withExtras(set.tax, { buildKakaoReport: buildTax });
    await render([tax, gov, set.cert]);

    await click(itemOf(GOV_ONLY.text).querySelector(KAKAO), "정부지원금 기록의 카톡 단추");

    expect(buildGov).toHaveBeenCalledTimes(1);
    expect(buildGov).toHaveBeenCalledWith(GOV_ONLY.id);
    expect(buildTax).toHaveBeenCalledTimes(0);
    expect(reportBox().value).toBe("정부지원금 보고문 글");
    expect(container.textContent).not.toContain(AI_FAILED_NOTICE);
  });

  it("두 분야에 같이 있는 기록은 domains 첫 분야의 함수만 불린다", async () => {
    const set = makeSet();
    const buildGov = vi.fn<SourceBuildKakao>(async () => "정부지원금 보고문 글");
    const buildTax = vi.fn<SourceBuildKakao>(async () => "경정청구 보고문 글");
    const gov = withExtras(set.gov, { buildKakaoReport: buildGov });
    const tax = withExtras(set.tax, { buildKakaoReport: buildTax });
    await render([tax, gov, set.cert]);

    await click(itemOf(SHARED.text).querySelector(KAKAO), "두 분야 기록의 카톡 단추");

    expect(buildTax).toHaveBeenCalledTimes(1);
    expect(buildTax).toHaveBeenCalledWith(SHARED.id);
    expect(buildGov).toHaveBeenCalledTimes(0);
    expect(reportBox().value).toBe("경정청구 보고문 글");
  });

  it("함수가 없는 분야의 기록은 어떤 함수도 부르지 않고 기계로 다듬은 글이 바로 보이며 「AI 가 다시 쓰지 못해」 안내가 없다", async () => {
    const set = makeSet();
    const buildTax = vi.fn<SourceBuildKakao>(async () => "경정청구 보고문 글");
    const tax = withExtras(set.tax, { buildKakaoReport: buildTax });
    await render([tax, set.gov, set.cert]);

    await click(itemOf(GOV_ONLY.text).querySelector(KAKAO), "정부지원금 기록의 카톡 단추");

    expect(buildTax).toHaveBeenCalledTimes(0);
    // 기다리는 글(만드는 중)이 아니라 바로 기계로 다듬은 글이다.
    expect(reportBox().value).toContain(GOV_ONLY.text);
    expect(container.textContent).not.toContain(AI_FAILED_NOTICE);
    expect(container.textContent).toContain("기록을 그대로 정리했어요.");
  });

  it("함수가 없는 분야의 기록은 props.buildKakaoReport 가 있으면 그것을 합친 항목으로 부르고, 있는 분야의 기록은 분야 함수를 부른다", async () => {
    const set = makeSet();
    const buildTax = vi.fn<SourceBuildKakao>(async () => "경정청구 보고문 글");
    const buildApp = vi.fn<BuildKakaoReport>(async () => "앱 전체 보고문 글");
    const tax = withExtras(set.tax, { buildKakaoReport: buildTax });
    await render([tax, set.gov, set.cert], { buildKakaoReport: buildApp });

    await click(itemOf(GOV_ONLY.text).querySelector(KAKAO), "정부지원금 기록의 카톡 단추");
    expect(buildApp).toHaveBeenCalledTimes(1);
    expect(buildApp.mock.calls[0]?.[0]).toMatchObject({ id: GOV_ONLY.id, originalId: GOV_ONLY.id, domains: ["gov"] });
    expect(buildTax).toHaveBeenCalledTimes(0);
    expect(reportBox().value).toBe("앱 전체 보고문 글");

    await click(itemOf(TAX_ONLY.text).querySelector(KAKAO), "경정청구 기록의 카톡 단추");
    expect(buildTax).toHaveBeenCalledTimes(1);
    expect(buildTax).toHaveBeenCalledWith(TAX_ONLY.id);
    expect(buildApp).toHaveBeenCalledTimes(1);
    expect(reportBox().value).toBe("경정청구 보고문 글");
  });
});

// ── 첫 글이 새 항목을 만드는 분야(NO.847 S10) ──
// 계약 줄이 없는 업체의 정부지원금처럼 첫 메모가 새 항목을 만드는 분야는, 사람이 직접 고를 때만 기록할 곳이 된다.

/** 같은 저장소 흉내에 「첫 글이 새 항목을 만든다」 표시만 얹는다 — 호출 기록은 그대로 이어진다. */
const creatingOf = (source: FakeSource): FakeSource => ({ ...source, createsOnFirstWrite: true });
const composeCreate = () => q("[data-history-compose-create]");
const GOV_CREATE_NOTICE = "첫 메모를 남기면 정부지원금 항목이 자동으로 만들어집니다.";

describe("UnifiedHistoryTab — 첫 글이 새 항목을 만드는 분야", () => {
  it("쓸 수 있는 분야가 creating 정부지원금 하나뿐이고 「전체」면 기록할 곳 select 가 없고, 잠금 안내가 단추 안내이며 create 는 불리지 않는다", async () => {
    const tax = makeSource("tax", [TAX_ONLY], { writable: false });
    const gov = creatingOf(makeSource("gov", []));
    await render([tax, gov], { contextDomain: "gov" });

    expect(q("select")).toBeNull();
    expect(q("textarea")).toBeNull();
    expect(q("[data-history-compose]")).toBeNull();
    expect(composeCreate()).toBeNull();
    expect(must(q("[data-history-readonly-notice]"), "잠금 안내").textContent).toBe(
      "정부지원금 단추를 누르면 히스토리를 남길 수 있습니다. 첫 메모를 남기면 그 항목이 자동으로 만들어집니다.",
    );
    expect(gov.create).toHaveBeenCalledTimes(0);
    // 기록은 그대로 보인다.
    expect(shownTexts()).toEqual([TAX_ONLY.text]);
  });

  it("그 분야 단추를 누르면 기록할 곳이 그 분야가 되고 만들기 안내가 보이며, 글을 보내면 그 분야 create 가 1번 불린다", async () => {
    const tax = makeSource("tax", [TAX_ONLY], { writable: false });
    const gov = creatingOf(makeSource("gov", []));
    await render([tax, gov], { contextDomain: "gov" });

    await click(filterButton("gov"), "정부지원금 단추");

    expect(composeSelect().value).toBe("gov");
    expect(q("[data-history-readonly-notice]")).toBeNull();
    const notice = must(composeCreate(), "만들기 안내");
    expect(notice.textContent).toBe(GOV_CREATE_NOTICE);
    expect(notice.tagName).toBe("SPAN");
    expect(notice.className).toBe("break-keep text-[11px] text-wedly-muted");
    // 쓸 수 없는 분야 안내 칸과는 다른 칸이다 — 그 칸은 없다.
    expect(notice.hasAttribute("data-history-compose-hint")).toBe(false);
    expect(composeHint()).toBeNull();
    expect(notice.parentElement?.hasAttribute("data-history-compose")).toBe(true);
    expect(gov.create).toHaveBeenCalledTimes(0);

    await send("첫 메모");

    expect(gov.create).toHaveBeenCalledTimes(1);
    expect(gov.create.mock.calls[0]?.[0]).toMatchObject({ text: "첫 메모" });
    expect(tax.create).toHaveBeenCalledTimes(0);
    expect(must(toast(), "알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
  });

  it("경정청구(일반)와 정부지원금(creating)이 있고 「전체」·보던 분야가 정부지원금이면 기록할 곳은 경정청구이고 만들기 안내가 없으며, 보내면 경정청구 create 만 불린다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = creatingOf(makeSource("gov", []));
    await render([tax, gov], { contextDomain: "gov" });

    expect(composeSelect().value).toBe("tax");
    // 정부지원금도 고를 수는 있다.
    expect([...composeSelect().options].map((option) => option.value)).toEqual(["tax", "gov"]);
    expect(composeCreate()).toBeNull();
    expect(composerTextarea().placeholder).toBe("경정청구 히스토리를 입력하세요... (Enter로 등록)");

    await send("부재중");

    expect(tax.create).toHaveBeenCalledTimes(1);
    expect(tax.create.mock.calls[0]?.[0]).toMatchObject({ text: "부재중" });
    expect(gov.create).toHaveBeenCalledTimes(0);
    expect(must(toast(), "알림").textContent).toBe("경정청구 히스토리에 등록했습니다.");
  });

  it("같은 자리에서 select 로 정부지원금을 고르면 만들기 안내가 보이고, 보내면 정부지원금 create 가 불린다", async () => {
    const tax = makeSource("tax", [TAX_ONLY]);
    const gov = creatingOf(makeSource("gov", []));
    await render([tax, gov], { contextDomain: "gov" });

    await pickCompose("gov");

    expect(composeSelect().value).toBe("gov");
    expect(must(composeCreate(), "만들기 안내").textContent).toBe(GOV_CREATE_NOTICE);

    await send("정부지원금 첫 메모");

    expect(gov.create).toHaveBeenCalledTimes(1);
    expect(gov.create.mock.calls[0]?.[0]).toMatchObject({ text: "정부지원금 첫 메모" });
    expect(tax.create).toHaveBeenCalledTimes(0);
    expect(must(toast(), "알림").textContent).toBe("정부지원금 히스토리에 등록했습니다.");
  });

  it("createsOnFirstWrite 가 없는 분야들만 있으면 만들기 안내가 없고 기록할 곳·보내기가 지금 그대로다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov" });

    expect(composeSelect().value).toBe("gov");
    expect(composeCreate()).toBeNull();

    await send("보던 분야로 가는 글");
    expect(set.gov.create).toHaveBeenCalledTimes(1);
    expect(set.tax.create).toHaveBeenCalledTimes(0);
    expect(set.cert.create).toHaveBeenCalledTimes(0);

    await click(filterButton("tax"), "경정청구 단추");
    expect(composeSelect().value).toBe("tax");
    expect(composeCreate()).toBeNull();

    await pickCompose("cert");
    expect(composeSelect().value).toBe("cert");
    expect(composeCreate()).toBeNull();
  });

  it("creating 분야가 여럿이면 잠금 안내에 쓸 수 있는 것만 sources 순서로 「·」로 잇는다", async () => {
    const tax = creatingOf(makeSource("tax", [TAX_ONLY], { writable: false }));
    const gov = creatingOf(makeSource("gov", []));
    const cert = creatingOf(makeSource("cert", []));
    await render([tax, gov, cert]);

    expect(q("textarea")).toBeNull();
    expect(must(q("[data-history-readonly-notice]"), "잠금 안내").textContent).toBe(
      "정부지원금·인증 단추를 누르면 히스토리를 남길 수 있습니다. 첫 메모를 남기면 그 항목이 자동으로 만들어집니다.",
    );
  });

  it("쓸 수 없는 분야에만 createsOnFirstWrite 가 있으면 잠금 안내는 지금 문구 그대로다", async () => {
    const tax = makeSource("tax", [TAX_ONLY], { writable: false });
    const gov = creatingOf(makeSource("gov", [GOV_ONLY], { writable: false }));
    await render([tax, gov]);

    expect(must(q("[data-history-readonly-notice]"), "잠금 안내").textContent).toBe(
      "이 앱에서는 히스토리를 쓸 수 없습니다.",
    );
  });
});

describe("UnifiedHistoryTab — 관리자 고치기 범위(분야별 예전 규칙 그대로)", () => {
  // 남이 쓴 기록 — 경정청구는 예전 패널이 관리자 권한을 넘기지 않아 본인만, 정부지원금은 관리자도 고쳤다.
  const OTHER_TAX = { ...mk("o-tax", "남이 쓴 경정청구 기록", 6), name: "다른 사람" };
  const OTHER_GOV = { ...mk("o-gov", "남이 쓴 정부지원금 기록", 7), name: "다른 사람" };
  const OTHER_BOTH = { ...mk("o-both", "남이 두 곳에 쓴 기록", 8), name: "다른 사람" };
  const FOREIGN_TAX = { ...mk("f-tax", "다른 앱에서 쓴 경정청구 기록", 9), source: "hive" };
  const FOREIGN_GOV = { ...mk("f-gov", "다른 앱에서 쓴 정부지원금 기록", 10), source: "hive" };
  const adminSet = () => {
    const tax = makeSource("tax", [TAX_ONLY, OTHER_TAX, OTHER_BOTH, FOREIGN_TAX]);
    const gov = makeSource("gov", [GOV_ONLY, OTHER_GOV, OTHER_BOTH, FOREIGN_GOV], { adminCanModify: true });
    return { tax, gov, sources: [tax, gov] };
  };
  const buttonsOf = (text: string) => {
    const item = itemOf(text);
    return [item.querySelector(EDIT) !== null, item.querySelector(DELETE) !== null];
  };

  it("관리자라도 adminCanModify 가 없는 분야의 남의 기록·다른 앱 기록에는 단추가 없고, 허락한 분야에는 있다 — 내 기록은 늘 있다", async () => {
    const set = adminSet();
    await render(set.sources, { isAdmin: true, ownSource: "erp" });

    expect(buttonsOf(OTHER_TAX.text)).toEqual([false, false]);
    expect(buttonsOf(FOREIGN_TAX.text)).toEqual([false, false]);
    expect(buttonsOf(OTHER_GOV.text)).toEqual([true, true]);
    expect(buttonsOf(FOREIGN_GOV.text)).toEqual([true, true]);
    expect(buttonsOf(TAX_ONLY.text)).toEqual([true, true]);
    expect(buttonsOf(GOV_ONLY.text)).toEqual([true, true]);
  });

  it("관리자가 아니면 허락한 분야라도 남의 기록·다른 앱 기록에 단추가 없다", async () => {
    const set = adminSet();
    await render(set.sources, { isAdmin: false, ownSource: "erp" });

    expect(buttonsOf(OTHER_GOV.text)).toEqual([false, false]);
    expect(buttonsOf(FOREIGN_GOV.text)).toEqual([false, false]);
    expect(buttonsOf(OTHER_TAX.text)).toEqual([false, false]);
    expect(buttonsOf(TAX_ONLY.text)).toEqual([true, true]);
  });

  it("두 분야에 있는 남의 기록은 단추가 정한 분야의 규칙을 따른다 — 경정청구 단추에서는 없고 정부지원금 단추에서는 있다", async () => {
    const set = adminSet();
    await render(set.sources, { isAdmin: true, ownSource: "erp" });

    // 「전체」에서는 허락한 분야가 하나라도 있으면 단추가 있고, 누르면 분야를 먼저 고르라고 한다.
    expect(buttonsOf(OTHER_BOTH.text)).toEqual([true, true]);
    await click(filterButton("tax"), "경정청구 단추");
    expect(buttonsOf(OTHER_BOTH.text)).toEqual([false, false]);
    await click(filterButton("gov"), "정부지원금 단추");
    expect(buttonsOf(OTHER_BOTH.text)).toEqual([true, true]);
  });
});

describe("UnifiedHistoryTab — 고치기·지우기 뒤 알림", () => {
  it("고친 내용을 저장하면 「고친 내용을 저장했습니다.」, 지우면 「<분야> 히스토리에서 지웠습니다.」가 뜨고 2200ms 뒤 사라진다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(itemOf(TAX_ONLY.text).querySelector(EDIT), "경정청구 기록의 수정 단추");
    const editBox = must(
      qAll("textarea").find((t) => (t as HTMLTextAreaElement).value === TAX_ONLY.text),
      "수정 칸",
    ) as HTMLTextAreaElement;
    await typeInto(editBox, "고친 글");
    await click(qAll("button").find((b) => b.textContent === "저장"), "저장 단추");
    expect(must(toast(), "수정 알림").textContent).toBe("고친 내용을 저장했습니다.");
    await settle(2200);
    expect(toast()).toBeNull();

    await click(itemOf(GOV_ONLY.text).querySelector(DELETE), "정부지원금 기록의 삭제 단추");
    expect(must(toast(), "삭제 알림").textContent).toBe("정부지원금 히스토리에서 지웠습니다.");
  });

  it("고치기·지우기가 실패하면 알림이 뜨지 않는다", async () => {
    const set = makeSet();
    set.gov.remove.mockRejectedValueOnce(new Error("지우기 실패"));
    await render(set.sources);

    await click(itemOf(GOV_ONLY.text).querySelector(DELETE), "정부지원금 기록의 삭제 단추");
    expect(alertDialog).toHaveBeenCalledTimes(1);
    expect(toast()).toBeNull();
  });
});

// ── 고른 분야 단추·기록할 곳을 부모가 기억하게 하는 선택 속성(NO.847) ──
// 상세창이 위 탭을 오가며 이 부품을 새로 만들어도 부모가 마지막 선택을 되돌려 줄 수 있게 한다.
describe("UnifiedHistoryTab — initialPicked·onViewChange(고른 선택 기억)", () => {
  it("initialPicked 가 쓸 수 있는 분야 키면 처음부터 그 곳이 기록할 곳이다 — 눌린 단추는 initialFilter 대로다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov", initialPicked: "cert" });

    expect(composeSelect().value).toBe("cert");
    expect(filterButtons().map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
    expect(composerTextarea().placeholder).toContain("인증 히스토리를 입력하세요");

    // 처음 그릴 때만 읽는다 — 나중에 값이 바뀌어도 따라가지 않는다.
    await rerender({ initialPicked: "tax" });
    expect(composeSelect().value).toBe("cert");
  });

  it("initialPicked 로 시작해 글을 보내면 고른 곳 저장소로 간다", async () => {
    const set = makeSet();
    await render(set.sources, { contextDomain: "gov", initialPicked: "cert" });

    await send("인증에 남김");

    expect(set.cert.create).toHaveBeenCalledTimes(1);
    expect([set.tax.create, set.gov.create].map((f) => f.mock.calls.length)).toEqual([0, 0]);
  });

  const badPicked: Array<[string, string | null | undefined]> = [
    ["쓸 수 없는 분야", "cert"],
    ["없는 분야 키", "nobody"],
    ["null", null],
    ["안 준 값", undefined],
  ];
  for (const [label, bad] of badPicked) {
    it(`initialPicked 가 ${label}면 무시하고 기본 기록할 곳을 쓴다`, async () => {
      const set = makeSet({ certWritable: false });
      await render(set.sources, { contextDomain: "gov", initialPicked: bad });
      expect(composeSelect().value).toBe("gov");

      // 보내도 정부지원금으로 간다 — 연결부가 읽는 값도 무시된 값이다.
      await send("정부지원금에 남김");
      expect(set.gov.create).toHaveBeenCalledTimes(1);
      expect([set.tax.create, set.cert.create].map((f) => f.mock.calls.length)).toEqual([0, 0]);
    });
  }

  it("onViewChange 는 단추를 누를 때와 기록할 곳을 고를 때만 지금 단추와 고른 곳으로 불린다 — 그리기만 해서는 안 불린다", async () => {
    const set = makeSet();
    const onViewChange = vi.fn<NonNullable<UnifiedHistoryTabProps["onViewChange"]>>();
    await render(set.sources, { onViewChange, contextDomain: "gov" });
    await settle(1000);
    expect(onViewChange).toHaveBeenCalledTimes(0);

    await click(filterButton("tax"), "경정청구 단추");
    expect(onViewChange).toHaveBeenLastCalledWith({ filter: "tax", picked: null });

    await pickCompose("cert");
    expect(onViewChange).toHaveBeenLastCalledWith({ filter: "tax", picked: "cert" });

    // 단추를 다시 누르면 고른 곳이 풀린 채 알린다 — 같은 단추여도 부른다.
    await click(filterButton("tax"), "경정청구 단추");
    expect(onViewChange).toHaveBeenLastCalledWith({ filter: "tax", picked: null });

    await click(filterButton("all"), "전체 단추");
    expect(onViewChange).toHaveBeenLastCalledWith({ filter: "all", picked: null });
    expect(onViewChange).toHaveBeenCalledTimes(4);
  });

  it("onViewChange 를 안 줘도 단추와 기록할 곳 고르기가 지금처럼 된다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(filterButton("gov"), "정부지원금 단추");
    await pickCompose("cert");
    expect(filterButton("gov").getAttribute("aria-pressed")).toBe("true");
    expect(composeSelect().value).toBe("cert");
  });

  it("단추를 누르면 열려 있던 고치기 칸이 저장 없이 닫힌다 — 같은 단추를 다시 눌러도 닫힌다", async () => {
    const set = makeSet();
    await render(set.sources);
    const editBoxes = () => qAll("textarea").length - 1; // 작성칸 입력칸 하나를 뺀 수정 칸 수

    await click(itemOf(TAX_ONLY.text).querySelector(EDIT), "경정청구 기록의 수정 단추");
    expect(editBoxes()).toBe(1);
    await click(filterButton("gov"), "정부지원금 단추");
    expect(editBoxes()).toBe(0);

    // 그 기록이 다시 보이는 「전체」로 돌아와도 칸은 닫혀 있다.
    await click(filterButton("all"), "전체 단추");
    expect(editBoxes()).toBe(0);
    await click(itemOf(TAX_ONLY.text).querySelector(EDIT), "경정청구 기록의 수정 단추");
    expect(editBoxes()).toBe(1);
    // 이미 눌려 있는 「전체」를 다시 눌러도 닫힌다.
    await click(filterButton("all"), "전체 단추");
    expect(editBoxes()).toBe(0);

    // 닫을 때 고치던 글은 버려지고, 저장소 edit 은 한 번도 안 불렸다.
    await click(itemOf(TAX_ONLY.text).querySelector(EDIT), "경정청구 기록의 수정 단추");
    const box = must(qAll("textarea").find((t) => (t as HTMLTextAreaElement).value === TAX_ONLY.text), "수정 칸") as HTMLTextAreaElement;
    await typeInto(box, "고치다 만 글");
    await click(filterButton("tax"), "경정청구 단추");
    expect(editBoxes()).toBe(0);
    expect(set.tax.edit).toHaveBeenCalledTimes(0);
    await click(itemOf(TAX_ONLY.text).querySelector(EDIT), "경정청구 기록의 수정 단추");
    expect((qAll("textarea") as HTMLTextAreaElement[]).map((t) => t.value)).toContain(TAX_ONLY.text);
  });

  it("기록할 곳을 고르는 것은 단추가 아니라서 열려 있던 고치기 칸을 닫지 않는다", async () => {
    const set = makeSet();
    await render(set.sources);

    await click(itemOf(TAX_ONLY.text).querySelector(EDIT), "경정청구 기록의 수정 단추");
    await pickCompose("cert");

    expect(qAll("textarea").length - 1).toBe(1);
  });
});

describe("UnifiedHistoryTab — 분야 점 색", () => {
  it("네 번째 분야 점은 글씨 색이 진한 금색(bg-wedly-gold-ink)이다 — 앞 셋은 그대로다", async () => {
    const set = makeSet();
    const extra = makeSource("extra", [], { label: "기업인증" });
    await render([...set.sources, extra]);

    const dotOf = (key: string) => must(filterButton(key).querySelector('span[aria-hidden="true"]'), `${key} 점`);
    expect(dotOf("tax").className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-accent");
    expect(dotOf("gov").className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-green");
    expect(dotOf("cert").className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-purple");
    expect(dotOf("extra").className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-gold-ink");
  });

  it("점 색 자리(dotIndex)를 받은 분야는 셋째로 보여도 단추·딱지·기록할 곳이 그 색이다", async () => {
    const set = makeSet({ certList: [mk("c-cert", "인증에만 있는 기록", 4)] });
    await render(set.sources.map((source) => (source.key === "cert" ? { ...source, dotIndex: 3 } : source)));

    const button = must(filterButton("cert").querySelector('span[aria-hidden="true"]'), "cert 점");
    expect(button.className).toBe("h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-gold-ink");
    const badges = qAll('span[data-history-domain="cert"] > span[aria-hidden="true"]');
    expect(badges.map((badge) => badge.className)).toEqual(["h-1.5 w-1.5 shrink-0 rounded-full bg-wedly-gold-ink"]);
    await pickCompose("cert");
    const compose = must(qAll("[data-history-compose] > span.relative > span")[0], "기록할 곳 점");
    expect(compose.className).toBe("pointer-events-none absolute left-[11px] h-1.5 w-1.5 rounded-full bg-wedly-gold-ink");
  });
});
