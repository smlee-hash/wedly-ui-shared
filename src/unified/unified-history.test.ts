import { describe, it, expect } from "vitest";
import type { CommentRecap, UnifiedComment } from "./history-core";
import {
  ALL_DOMAIN_FILTER,
  AMBIGUOUS_MODIFY_TITLE,
  DOMAIN_DELETE_TITLE,
  ambiguousModifyMessage,
  countByDomain,
  defaultComposeDomain,
  domainDeleteMessage,
  filterByDomain,
  mergeDomainHistories,
  replaceDomainComments,
  resolveOwnerDomain,
  sameHistoryContent,
  type MergedHistoryItem,
} from "./unified-history";

function c(id: string, partial: Partial<UnifiedComment> = {}): UnifiedComment {
  return { id, name: "홍길동", text: `내용 ${id}`, createdAt: "2026-01-01T00:00:00Z", ...partial };
}

function merged(domains: string[]): MergedHistoryItem {
  return { ...c("a"), originalId: "a", domains };
}

function recap(headline: string): CommentRecap {
  return { v: 1, kind: "call", headline, facts: [], nextSteps: [] };
}

const LABELS: Record<string, string> = { tax: "경정청구", gov: "정부지원금", labor: "노무" };
const labelOf = (domain: string) => LABELS[domain];

describe("sameHistoryContent — 같은 기록 판정", () => {
  it("id·이름·본문·작성 시각이 모두 같아야 같은 기록이고 다른 칸은 보지 않는다", () => {
    const base = c("a");
    expect(sameHistoryContent(base, c("a", { category: "x", source: "erp", recap: recap("정리"), recapSkip: true }))).toBe(true);
    expect(sameHistoryContent(base, c("b", { text: base.text }))).toBe(false);
    expect(sameHistoryContent(base, c("a", { name: "김철수" }))).toBe(false);
    expect(sameHistoryContent(base, c("a", { text: "다른 내용" }))).toBe(false);
    expect(sameHistoryContent(base, c("a", { createdAt: "2026-01-02T00:00:00Z" }))).toBe(false);
  });
});

describe("mergeDomainHistories — 분야별 목록 합치기", () => {
  it("시안 예시: 4건·4건·1건에 겹친 기록 1건이면 8건이고 분야 숫자는 4·4·1", () => {
    const shared = c("s");
    const items = mergeDomainHistories([
      { domain: "tax", comments: [c("t1"), c("t2"), c("t3"), shared] },
      { domain: "gov", comments: [{ ...shared }, c("g1"), c("g2"), c("g3")] },
      { domain: "labor", comments: [c("l1")] },
    ]);
    expect(items).toHaveLength(8);
    expect(countByDomain(items, ["tax", "gov", "labor"])).toEqual({ all: 8, tax: 4, gov: 4, labor: 1 });
    const both = items.filter((item) => item.originalId === "s");
    expect(both).toHaveLength(1);
    expect(both[0].domains).toEqual(["tax", "gov"]);
    expect(both[0].id).toBe("s");
  });

  it("같은 id 라도 내용이 다르면 따로 보이고 열쇠에 분야가 붙는다", () => {
    const items = mergeDomainHistories([
      { domain: "tax", comments: [c("a", { text: "경정 내용" })] },
      { domain: "gov", comments: [c("a", { text: "지원 내용" })] },
    ]);
    expect(items.map((item) => item.id)).toEqual(["a::tax", "a::gov"]);
    expect(items.map((item) => item.originalId)).toEqual(["a", "a"]);
    expect(items.map((item) => item.domains)).toEqual([["tax"], ["gov"]]);
  });

  it("같은 분야 안에 같은 기록이 두 번이면 두 건 그대로이고 뒤 열쇠에 ::2 가 붙는다", () => {
    const items = mergeDomainHistories([{ domain: "tax", comments: [c("a"), c("a")] }]);
    expect(items.map((item) => item.id)).toEqual(["a::tax", "a::tax::2"]);
    expect(countByDomain(items, ["tax"]).tax).toBe(2);
  });

  it("원래 id 가 만든 열쇠와 똑같아도 열쇠는 겹치지 않는다", () => {
    const items = mergeDomainHistories([
      { domain: "tax", comments: [c("a::tax"), c("a", { text: "경정 내용" })] },
      { domain: "gov", comments: [c("a", { text: "지원 내용" })] },
    ]);
    expect(items.map((item) => item.id)).toEqual(["a::tax", "a::tax::2", "a::gov"]);
  });

  it("작성 시각이 이른 순으로 놓고 같은 시각은 넣은 순서를 지킨다", () => {
    const early = "2026-01-01T00:00:00Z";
    const late = "2026-01-02T00:00:00Z";
    const items = mergeDomainHistories([
      { domain: "tax", comments: [c("a", { createdAt: late }), c("b", { createdAt: early })] },
      { domain: "gov", comments: [c("d", { createdAt: early }), c("e", { createdAt: late })] },
    ]);
    expect(items.map((item) => item.id)).toEqual(["b", "d", "a", "e"]);
  });

  it("입력 배열과 기록을 바꾸지 않는다", () => {
    const late = Object.freeze(c("late", { createdAt: "2026-01-02T00:00:00Z" }));
    const plain = Object.freeze(c("s"));
    const recapped = Object.freeze(c("s", { recap: recap("정리") }));
    const taxComments = [late, plain];
    const govComments = [recapped];
    const lists = [
      { domain: "tax", comments: taxComments },
      { domain: "gov", comments: govComments },
    ];
    const before = JSON.parse(JSON.stringify(lists));
    Object.freeze(taxComments);
    Object.freeze(govComments);
    lists.forEach((list) => Object.freeze(list));
    Object.freeze(lists);

    const items = mergeDomainHistories(lists);

    expect(items).toHaveLength(2);
    expect(items[0]).not.toBe(plain);
    expect(lists).toEqual(before);
  });

  it("먼저 본 쪽에 정리본이 없으면 뒤 쪽 정리본과 건너뜀 표시를 옮겨 쓴다", () => {
    const [item] = mergeDomainHistories([
      { domain: "tax", comments: [c("a", { recapSkip: true })] },
      { domain: "gov", comments: [c("a", { recap: recap("뒤 정리"), recapSkip: false })] },
    ]);
    expect(item.recap).toEqual(recap("뒤 정리"));
    expect(item.recapSkip).toBe(false);
    expect(item.domains).toEqual(["tax", "gov"]);
  });

  it("먼저 본 쪽에 정리본이 있으면 먼저 본 것을 쓴다", () => {
    const [item] = mergeDomainHistories([
      { domain: "tax", comments: [c("a", { recap: recap("먼저 정리") })] },
      { domain: "gov", comments: [c("a", { recap: recap("뒤 정리") })] },
    ]);
    expect(item.recap).toEqual(recap("먼저 정리"));
  });

  it("섞인 입력에서도 분야 숫자는 그 분야에 넣은 건수와 같고 열쇠는 모두 다르다", () => {
    const items = mergeDomainHistories([
      { domain: "tax", comments: [c("a"), c("b"), c("b"), c("x", { text: "경정 내용" })] },
      { domain: "gov", comments: [c("a"), c("b"), c("x", { text: "지원 내용" })] },
      { domain: "labor", comments: [c("a", { text: "노무 내용" })] },
      { domain: "tax", comments: [c("a")] },
    ]);
    expect(countByDomain(items, ["tax", "gov", "labor"])).toEqual({ all: 7, tax: 5, gov: 3, labor: 1 });
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
  });
});

describe("filterByDomain — 분야 단추로 거르기", () => {
  it("「전체」는 전부, 분야를 고르면 그 분야 기록만 순서대로 보여 준다", () => {
    const items = mergeDomainHistories([
      { domain: "tax", comments: [c("a"), c("b")] },
      { domain: "gov", comments: [c("b"), c("d")] },
    ]);
    expect(filterByDomain(items, ALL_DOMAIN_FILTER)).toBe(items);
    expect(filterByDomain(items, "tax").map((item) => item.id)).toEqual(["a", "b"]);
    expect(filterByDomain(items, "gov").map((item) => item.id)).toEqual(["b", "d"]);
  });
});

describe("resolveOwnerDomain — 고치거나 지울 곳 정하기", () => {
  const item = merged(["tax", "gov"]);

  it("분야를 골랐고 그곳에 쓸 수 있으면 그 분야다", () => {
    expect(resolveOwnerDomain(item, { filter: "gov", writable: ["tax", "gov"] })).toEqual({ kind: "domain", domain: "gov" });
  });

  it("고른 분야에 쓸 수 없거나 그 분야에 없는 기록이면 고칠 곳이 없다", () => {
    expect(resolveOwnerDomain(item, { filter: "gov", writable: ["tax"] })).toEqual({ kind: "none" });
    expect(resolveOwnerDomain(item, { filter: "labor", writable: ["tax", "gov", "labor"] })).toEqual({ kind: "none" });
  });

  it("「전체」에서는 쓸 수 있는 곳이 0·1·2개인지에 따라 갈린다", () => {
    expect(resolveOwnerDomain(item, { filter: ALL_DOMAIN_FILTER, writable: ["labor"] })).toEqual({ kind: "none" });
    expect(resolveOwnerDomain(item, { filter: ALL_DOMAIN_FILTER, writable: ["gov"] })).toEqual({ kind: "domain", domain: "gov" });
    expect(resolveOwnerDomain(item, { filter: ALL_DOMAIN_FILTER, writable: ["gov", "labor", "tax"] })).toEqual({
      kind: "ambiguous",
      domains: ["tax", "gov"],
    });
  });

  it("하이브처럼 정부지원금이 읽기 전용이면 두 곳에 있는 기록은 경정청구에서 고친다", () => {
    expect(resolveOwnerDomain(item, { filter: ALL_DOMAIN_FILTER, writable: ["tax", "labor"] })).toEqual({
      kind: "domain",
      domain: "tax",
    });
  });
});

describe("defaultComposeDomain — 새 기록을 쓸 곳 기본값", () => {
  const writable = ["tax", "gov", "labor"];

  it("사용자가 고른 값이 가장 먼저다", () => {
    expect(defaultComposeDomain({ picked: "gov", filter: "tax", contextDomain: "labor", writable })).toBe("gov");
  });

  it("고른 값에 쓸 수 없으면 무시한다", () => {
    expect(
      defaultComposeDomain({ picked: "gov", filter: ALL_DOMAIN_FILTER, contextDomain: "labor", writable: ["tax", "labor"] }),
    ).toBe("labor");
  });

  it("고른 값이 없으면 분야 단추 값을 쓴다", () => {
    expect(defaultComposeDomain({ picked: null, filter: "gov", contextDomain: "labor", writable })).toBe("gov");
  });

  it("「전체」면 지금 보던 분야를 쓴다", () => {
    expect(defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, contextDomain: "gov", writable })).toBe("gov");
  });

  it("분야 단추와 지금 보던 분야를 쓸 수 없으면 첫 분야를 쓴다", () => {
    expect(defaultComposeDomain({ filter: "gov", contextDomain: "labor", writable: ["tax"] })).toBe("tax");
    expect(defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, writable: ["gov", "tax"] })).toBe("gov");
  });

  it("쓸 수 있는 곳이 없으면 null 이다", () => {
    expect(defaultComposeDomain({ picked: "tax", filter: "gov", contextDomain: "labor", writable: [] })).toBeNull();
  });
});

describe("defaultComposeDomain — 첫 글이 새 항목을 만드는 분야(creating)", () => {
  it("creating 을 주지 않으면 지금 결과와 같다 — 보던 분야, 그다음 첫 분야", () => {
    expect(defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, contextDomain: "gov", writable: ["tax", "gov"] })).toBe("gov");
    expect(defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, contextDomain: null, writable: ["gov", "tax"] })).toBe("gov");
    // 빈 목록을 줘도 같다.
    expect(
      defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, contextDomain: "gov", writable: ["tax", "gov"], creating: [] }),
    ).toBe("gov");
    expect(
      defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, contextDomain: null, writable: ["gov", "tax"], creating: [] }),
    ).toBe("gov");
  });

  it("보던 분야가 creating 이면 건너뛰고, creating 이 아닌 쓸 수 있는 첫 분야를 쓴다", () => {
    expect(
      defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, contextDomain: "gov", writable: ["gov", "tax"], creating: ["gov"] }),
    ).toBe("tax");
  });

  it("쓸 수 있는 분야가 모두 creating 이고 「전체」면 null 이다", () => {
    expect(
      defaultComposeDomain({ filter: ALL_DOMAIN_FILTER, contextDomain: "gov", writable: ["gov"], creating: ["gov"] }),
    ).toBeNull();
  });

  it("분야 단추가 creating 분야면 그 분야다", () => {
    expect(
      defaultComposeDomain({ filter: "gov", contextDomain: "tax", writable: ["tax", "gov"], creating: ["gov"] }),
    ).toBe("gov");
  });

  it("사람이 고른 값이 creating 분야면 그 분야다", () => {
    expect(
      defaultComposeDomain({
        picked: "gov",
        filter: ALL_DOMAIN_FILTER,
        contextDomain: "tax",
        writable: ["tax", "gov"],
        creating: ["gov"],
      }),
    ).toBe("gov");
  });
});

describe("안내 문구", () => {
  it("두 곳에 있는 기록을 고치려 할 때의 제목과 글", () => {
    expect(AMBIGUOUS_MODIFY_TITLE).toBe("두 곳에 함께 있는 기록입니다");
    expect(ambiguousModifyMessage(["tax", "gov"], labelOf)).toBe(
      "이 기록은 경정청구·정부지원금 히스토리에 같이 저장돼 있습니다. 위 단추에서 고칠 곳을 먼저 골라 주세요. 고른 곳의 기록만 바뀝니다.",
    );
  });

  it("두 곳 이상에 있는 기록을 한 곳에서 지울 때의 제목과 글", () => {
    expect(DOMAIN_DELETE_TITLE).toBe("이 기록을 지울까요?");
    expect(domainDeleteMessage(merged(["tax", "gov"]), "tax", labelOf)).toBe(
      "「경정청구」 히스토리에서만 지웁니다. 「정부지원금」 히스토리의 같은 기록은 그대로 남습니다.",
    );
    expect(domainDeleteMessage(merged(["tax", "gov", "labor"]), "gov", labelOf)).toBe(
      "「정부지원금」 히스토리에서만 지웁니다. 「경정청구」·「노무」 히스토리의 같은 기록은 그대로 남습니다.",
    );
  });

  it("한 곳에만 있는 기록을 지울 때의 글", () => {
    expect(domainDeleteMessage(merged(["tax"]), "tax", labelOf)).toBe(
      "「경정청구」 히스토리에서 지웁니다. 지운 기록은 되돌릴 수 없습니다.",
    );
  });
});

describe("replaceDomainComments — 한 분야 목록 갈아 끼우기", () => {
  const lists = [
    { domain: "tax", comments: [c("a")] },
    { domain: "gov", comments: [c("b")] },
  ];
  const before = JSON.parse(JSON.stringify(lists));

  it("있는 분야는 그 목록만 바꾸고 입력은 그대로 둔다", () => {
    const next = replaceDomainComments(lists, "gov", [c("n")]);
    expect(next).not.toBe(lists);
    expect(next).toEqual([
      { domain: "tax", comments: [c("a")] },
      { domain: "gov", comments: [c("n")] },
    ]);
    expect(lists).toEqual(before);
  });

  it("같은 분야 목록이 두 개면 첫 목록만 바꾼다", () => {
    const next = replaceDomainComments([...lists, { domain: "tax", comments: [c("d")] }], "tax", [c("n")]);
    expect(next.map((list) => list.comments.map((comment) => comment.id))).toEqual([["n"], ["b"], ["d"]]);
  });

  it("없는 분야는 끝에 더하고 입력은 그대로 둔다", () => {
    const next = replaceDomainComments(lists, "labor", [c("n")]);
    expect(next).toEqual([...before, { domain: "labor", comments: [c("n")] }]);
    expect(lists).toEqual(before);
  });
});

describe("빈 입력", () => {
  it("목록이 없으면 결과도 없고 숫자는 모두 0 이다", () => {
    expect(mergeDomainHistories([])).toEqual([]);
    expect(countByDomain([], ["a"])).toEqual({ all: 0, a: 0 });
  });
});
