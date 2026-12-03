// 「목록 통째 저장」 히스토리 저장소(분야 공용 보관함·행 칸)를 HistoryAdapter 꼴로 감싼다. 화면 없음.
import type { HistoryAdapter, HistoryFetchResult } from "../../components/HistoryPanel";
import type { UnifiedComment } from "../../unified/history-core";
import { checkApiResult, failureReason, makePersistError } from "../../lib/persist-failure";

export const LIST_STORE_NOT_LOADED_MESSAGE =
  "히스토리를 아직 불러오지 못해 저장하지 않았습니다. 다시 불러온 뒤 시도해 주세요.";
export const LIST_STORE_ITEM_MISSING_MESSAGE =
  "이 기록을 찾지 못했습니다. 다른 사람이 먼저 고쳤거나 지웠을 수 있습니다. 다시 불러온 뒤 시도해 주세요.";

export type ListStoreIO = {
  /** 서버의 지금 목록. 실패하면 던진다. */
  load(): Promise<UnifiedComment[]>;
  /** 목록 통째 저장. 실패하면 던진다. */
  persist(next: UnifiedComment[]): Promise<void>;
  /** 화면을 떠날 때 보내기. 너무 크면 던진다. */
  sendOnLeave?(next: UnifiedComment[]): void;
  /**
   * 손에 있는 최신 목록을 바로 읽는 길(통신 없음). 있으면 저장 직전에 마지막으로 읽은 목록 대신 이것을 바탕으로 쓴다 —
   * 그 사이 위 화면이 새 행을 넘겨 다른 사람의 글이 늘었어도 지우지 않게.
   */
  loadNow?(): UnifiedComment[];
};

export type ListStoreHistoryOptions = {
  io: ListStoreIO;
  /** 새 글 출처("erp"·"hive") */
  ownSource: string;
  /** 새 글 작성자 이름(비면 "나") */
  currentUserName: string;
  uploadImage?: (file: File) => Promise<string>;
  newId?: () => string;
  now?: () => Date;
};

/** 같은 id 가 둘일 때 어느 글인지 가리는 내용. */
type ExpectedComment = Pick<UnifiedComment, "name" | "text" | "createdAt">;

export type ListStoreHistoryAdapter = Omit<HistoryAdapter, "edit" | "remove"> & {
  edit: (i: { commentId: string; text: string; expected?: ExpectedComment }) => Promise<UnifiedComment[]>;
  remove: (i: { commentId: string; expected?: ExpectedComment }) => Promise<UnifiedComment[]>;
  /** 마지막 확정 목록 */
  current: () => UnifiedComment[];
  /** 읽기나 쓰기가 한 번이라도 확정됐나 */
  isLoaded: () => boolean;
  sendDraftOnLeave?: (text: string) => void;
};

/** 고치거나 지울 한 건의 자리. 하나만 골라야 서버의 「두 건 이상 삭제 거절」에 안 걸린다. */
function findTarget(
  list: readonly UnifiedComment[],
  commentId: string,
  expected?: ExpectedComment,
): number {
  const index = list.findIndex(
    (c) =>
      String(c.id) === String(commentId) &&
      (!expected ||
        (c.name === expected.name &&
          c.text === expected.text &&
          c.createdAt === expected.createdAt)),
  );
  if (index < 0) throw new Error(LIST_STORE_ITEM_MISSING_MESSAGE);
  return index;
}

export function createListStoreHistoryAdapter(
  opts: ListStoreHistoryOptions,
): ListStoreHistoryAdapter {
  const {
    io,
    ownSource,
    currentUserName,
    uploadImage,
    newId = () => `c_${Date.now()}_${Math.floor(Math.random() * 1e6)}`,
    now = () => new Date(),
  } = opts;

  let cache: UnifiedComment[] = [];
  let loaded = false;
  let clock = 0;
  let settledAt = 0;
  let writeTail: Promise<unknown> = Promise.resolve();
  // 지금 저장하는 중인 목록. 저장이 끝나면(성공이든 실패든) 비운다.
  let pending: UnifiedComment[] | null = null;

  // 더 새 결과가 이미 확정됐으면 버린다 — 늦게 온 읽기가 방금 쓴 글을 지우지 않게.
  const settle = (list: UnifiedComment[], at: number) => {
    if (at <= settledAt) return;
    settledAt = at;
    cache = [...list];
    loaded = true;
  };

  // 못 읽은 채 저장하면 빈 목록이 서버 기록을 덮는다.
  const assertLoaded = () => {
    if (!loaded) throw new Error(LIST_STORE_NOT_LOADED_MESSAGE);
  };

  const makeComment = (text: string, category?: string): UnifiedComment => ({
    id: newId(),
    name: currentUserName || "나",
    text,
    createdAt: now().toISOString(),
    source: ownSource,
    ...(category === undefined ? {} : { category }),
  });

  // 통째 저장은 겹치면 서로 지우므로 한 줄로 세운다. 성공한 저장만 확정한다.
  const write = (build: (base: UnifiedComment[]) => UnifiedComment[]) => {
    const run = writeTail.then(async () => {
      assertLoaded();
      // 최신 목록을 바로 읽는 길이 있으면 그것이 바탕이다(마지막 읽기 때의 cache 는 옛 것일 수 있다).
      const base = io.loadNow ? io.loadNow() : cache;
      const next = build(base);
      pending = next;
      try {
        await io.persist(next);
      } finally {
        // 그 사이 다른 목록으로 바뀌었으면 건드리지 않는다.
        if (pending === next) pending = null;
      }
      settle(next, ++clock);
      return [...next];
    });
    // 앞 저장이 실패해도 뒤 저장은 돌아야 한다.
    writeTail = run.catch(() => undefined);
    return run;
  };

  const adapter: ListStoreHistoryAdapter = {
    fetch: async (): Promise<HistoryFetchResult> => {
      const at = ++clock;
      settle(await io.load(), at);
      return { comments: [...cache] };
    },
    create: ({ text, category }) => write((base) => [...base, makeComment(text, category)]),
    edit: ({ commentId, text, expected }) =>
      write((base) => {
        const target = findTarget(base, commentId, expected);
        return base.map((c, i) => (i === target ? { ...c, text } : c));
      }),
    remove: ({ commentId, expected }) =>
      write((base) => {
        const target = findTarget(base, commentId, expected);
        return base.filter((_, i) => i !== target);
      }),
    current: () => [...cache],
    isLoaded: () => loaded,
  };

  if (uploadImage) adapter.uploadImage = uploadImage;
  if (io.sendOnLeave) {
    adapter.sendDraftOnLeave = (text) => {
      assertLoaded();
      // 기존 패널은 저장 전에 목록을 먼저 바꿔 두고 떠날 때 그 목록을 보낸다.
      // 확정 목록만 보내면 저장 중인 글이 덮여 사라진다.
      // 저장이 실패한 뒤에는 pending 이 비어 확정 목록이 바탕이다.
      io.sendOnLeave?.([...(pending ?? cache), makeComment(text)]);
    };
  }
  return adapter;
}

export function sectionStoreHistoryUrl(bizno: string, sectionKey: string): string {
  return `/api/section-store/${encodeURIComponent(bizno)}/${encodeURIComponent(sectionKey)}?kind=history`;
}

// 떠나면서 보내는 요청은 64KB 상한이 있고, 넘으면 브라우저가 조용히 거절한다.
const LEAVE_BODY_LIMIT = 60000;

/** 분야 공용 보관함 저장소. */
export function createSectionStoreHistoryIO({
  bizno,
  sectionKey,
  fallback,
  onSaved,
  // 전역 fetch 를 객체 속성으로 떼어 부르면 브라우저가 거절해서 한 번 감싼다.
  fetchImpl = (input, init) => fetch(input, init),
}: {
  bizno: string;
  sectionKey: string;
  /** 보관함에 아직 저장 전일 때 보여 줄 옛 목록 */
  fallback: () => UnifiedComment[];
  onSaved?: () => void;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
}): ListStoreIO {
  const url = sectionStoreHistoryUrl(bizno, sectionKey);
  const putInit = (body: string): RequestInit => ({
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body,
  });

  const request = async (init: RequestInit): Promise<unknown> => {
    let res: Response;
    try {
      res = await fetchImpl(url, init);
    } catch {
      // 브라우저의 영어 문구가 안내에 새지 않게 바꿔 던진다.
      throw makePersistError("network", failureReason("network"));
    }
    const json: unknown = await res.json().catch(() => null);
    const kind = checkApiResult(res, json);
    if (kind !== "none") throw makePersistError(kind, failureReason(kind));
    return json;
  };

  return {
    load: async () => {
      const json = await request({ cache: "no-store" });
      const data = (json as { data?: unknown }).data;
      // 값이 없는 것은 실패가 아니다 — 아직 보관함에 저장한 적이 없는 회사다.
      return Array.isArray(data) ? (data as UnifiedComment[]) : [...fallback()];
    },
    persist: async (next) => {
      await request(putInit(JSON.stringify({ value: next })));
      onSaved?.();
    },
    sendOnLeave: (next) => {
      const body = JSON.stringify({ value: next });
      // 못 보낼 크기면 던져서 화면이 "떠나도 괜찮냐"고 묻게 한다.
      if (new TextEncoder().encode(body).length > LEAVE_BODY_LIMIT) {
        throw makePersistError("network", failureReason("network"));
      }
      // 떠나는 중이라 결과를 기다리지도, 실패를 알리지도 못한다.
      try {
        void fetchImpl(url, { ...putInit(body), keepalive: true }).catch(() => undefined);
      } catch {
        // 위와 같은 이유로 삼킨다.
      }
    },
  };
}

/** 행 칸 저장소. 떠날 때 보내기는 없다. */
export function createOwnFieldHistoryIO({
  read,
  write,
}: {
  /** 행의 히스토리 칸 값 */
  read: () => unknown;
  write: (json: string) => Promise<void>;
}): ListStoreIO {
  return {
    load: async () => parseHistoryValue(read()),
    loadNow: () => parseHistoryValue(read()),
    persist: async (next) => {
      await write(JSON.stringify(next));
    },
  };
}

/** 칸 값(배열 또는 JSON 문자열)을 목록으로. 알 수 없는 값은 빈 목록. */
export function parseHistoryValue(raw: unknown): UnifiedComment[] {
  if (Array.isArray(raw)) return [...(raw as UnifiedComment[])];
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as UnifiedComment[]) : [];
  } catch {
    return [];
  }
}
