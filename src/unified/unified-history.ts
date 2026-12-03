// 분야별 히스토리 통합 — 순수 로직·타입. React/DOM 의존 없음.
//
// 저장은 분야(경정청구·정부지원금 …)마다 따로 두고, 화면만 「히스토리」 하나로 합쳐 보여 준다.
// 여기서는 합치기·세기·거르기, 고칠 곳과 기록할 곳 정하기, 안내 문구만 담는다.

import type { UnifiedComment } from "./history-core";

/** 「전체」 단추 값. 분야 이름으로 "all" 은 쓰지 않는다. */
export const ALL_DOMAIN_FILTER = "all";

/** 한 분야 저장소의 히스토리 목록. */
export type DomainHistoryList = { domain: string; comments: UnifiedComment[] };

/** 합친 목록의 한 건. */
export type MergedHistoryItem = UnifiedComment & {
  /** 분야 저장소의 원래 id — 고치기·지우기는 이 id 로 한다. (id 는 합친 목록 안에서 겹치지 않는 화면용 열쇠) */
  originalId: string;
  /** 이 기록이 들어 있는 분야들(입력 목록 순서). */
  domains: string[];
};

/** 두 분야의 기록이 같은 기록인지 — id·이름·본문·작성 시각만 본다. */
export function sameHistoryContent(a: UnifiedComment, b: UnifiedComment): boolean {
  return a.id === b.id && a.name === b.name && a.text === b.text && a.createdAt === b.createdAt;
}

/** 분야별 목록을 하나로 합쳐 작성 시각 순으로 돌려준다. 여러 분야의 같은 기록은 한 건이 된다. */
export function mergeDomainHistories(lists: DomainHistoryList[]): MergedHistoryItem[] {
  const items: MergedHistoryItem[] = [];
  const byOriginalId = new Map<string, MergedHistoryItem[]>();

  for (const { domain, comments } of lists) {
    for (const comment of comments) {
      const group = byOriginalId.get(comment.id) ?? [];
      byOriginalId.set(comment.id, group);
      // 이 분야가 이미 든 항목에는 합치지 않는다 — 분야 숫자가 그 분야 목록 길이와 같아야 한다.
      const same = group.find((item) => !item.domains.includes(domain) && sameHistoryContent(item, comment));
      if (!same) {
        const item = { ...comment, originalId: comment.id, domains: [domain] };
        group.push(item);
        items.push(item);
        continue;
      }
      same.domains.push(domain);
      if (same.recap === undefined && comment.recap !== undefined) {
        same.recap = comment.recap;
        same.recapSkip = comment.recapSkip;
      }
    }
  }

  // 원래 id 가 겹치는 항목만 새 열쇠를 만든다. 혼자인 id 는 먼저 자리를 잡아 둔다.
  const used = new Set<string>();
  for (const [originalId, group] of byOriginalId) {
    if (group.length === 1) used.add(originalId);
  }
  for (const item of items) {
    if (byOriginalId.get(item.originalId)?.length === 1) continue;
    const base = `${item.originalId}::${item.domains.join("+")}`;
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}::${n}`;
    used.add(key);
    item.id = key;
  }

  return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** 「전체」와 분야별 단추에 붙일 건수. */
export function countByDomain(items: MergedHistoryItem[], domains: string[]): Record<string, number> {
  const counts: Record<string, number> = { [ALL_DOMAIN_FILTER]: items.length };
  for (const domain of domains) counts[domain] = filterByDomain(items, domain).length;
  return counts;
}

/** 고른 분야 단추에 맞는 기록만 남긴다. */
export function filterByDomain(items: MergedHistoryItem[], filter: string): MergedHistoryItem[] {
  if (filter === ALL_DOMAIN_FILTER) return items;
  return items.filter((item) => item.domains.includes(filter));
}

export type OwnerResolution =
  | { kind: "domain"; domain: string }
  | { kind: "ambiguous"; domains: string[] }
  | { kind: "none" };

/** 고치기·지우기를 어느 분야 저장소에 할지 정한다. */
export function resolveOwnerDomain(
  item: MergedHistoryItem,
  opts: { filter: string; writable: string[] },
): OwnerResolution {
  const { filter, writable } = opts;
  const owners = item.domains.filter(
    (domain) => (filter === ALL_DOMAIN_FILTER || domain === filter) && writable.includes(domain),
  );
  if (owners.length === 0) return { kind: "none" };
  if (owners.length === 1) return { kind: "domain", domain: owners[0] };
  return { kind: "ambiguous", domains: owners };
}

/**
 * 새 기록을 쓸 분야의 기본값. 아래 순서로 고르고, 모두 writable 안에서만 본다.
 * 1) 고른 값  2) 분야 단추(「전체」가 아닐 때) — 이 둘은 사람이 직접 고른 것이라 creating 분야여도 된다.
 * 3) 지금 보던 분야  4) 쓸 수 있는 첫 분야 — 이 둘에서는 creating 분야를 뺀다.
 * 5) 없으면 null.
 * creating 은 첫 글을 쓰면 새 항목을 만드는 분야다. 기본값으로 고르면 메모 하나로 몰래 항목이 생긴다.
 */
export function defaultComposeDomain(opts: {
  picked?: string | null;
  filter: string;
  contextDomain?: string | null;
  writable: string[];
  creating?: string[];
}): string | null {
  const { picked, filter, contextDomain, writable, creating = [] } = opts;
  const usable = (domain: string | null | undefined): domain is string =>
    typeof domain === "string" && writable.includes(domain);
  const chosen = [picked, filter === ALL_DOMAIN_FILTER ? null : filter].find(usable);
  if (chosen !== undefined) return chosen;
  const fallback = [contextDomain, ...writable].find(
    (domain): domain is string => usable(domain) && !creating.includes(domain),
  );
  return fallback ?? null;
}

export const AMBIGUOUS_MODIFY_TITLE = "두 곳에 함께 있는 기록입니다";

/** 「전체」에서 여러 곳에 있는 기록을 고치거나 지우려 할 때의 안내. */
export function ambiguousModifyMessage(domains: string[], labelOf: (domain: string) => string): string {
  return `이 기록은 ${domains.map(labelOf).join("·")} 히스토리에 같이 저장돼 있습니다. 위 단추에서 고칠 곳을 먼저 골라 주세요. 고른 곳의 기록만 바뀝니다.`;
}

export const DOMAIN_DELETE_TITLE = "이 기록을 지울까요?";

/** 한 분야에서 지우기 전에 묻는 글 — 다른 곳에 남는지 알려 준다. */
export function domainDeleteMessage(
  item: MergedHistoryItem,
  domain: string,
  labelOf: (domain: string) => string,
): string {
  const rest = item.domains.filter((k) => k !== domain);
  if (rest.length === 0) return `「${labelOf(domain)}」 히스토리에서 지웁니다. 지운 기록은 되돌릴 수 없습니다.`;
  return `「${labelOf(domain)}」 히스토리에서만 지웁니다. ${rest.map((k) => "「" + labelOf(k) + "」").join("·")} 히스토리의 같은 기록은 그대로 남습니다.`;
}

/** 한 분야의 목록만 갈아 끼운 새 배열을 돌려준다. 없는 분야면 끝에 더한다. */
export function replaceDomainComments(
  lists: DomainHistoryList[],
  domain: string,
  comments: UnifiedComment[],
): DomainHistoryList[] {
  const target = lists.findIndex((list) => list.domain === domain);
  if (target < 0) return [...lists, { domain, comments }];
  return lists.map((list, i) => (i === target ? { ...list, comments } : list));
}
