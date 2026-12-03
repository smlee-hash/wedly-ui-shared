import { describe, expect, it, vi } from "vitest";
import type { CommentRecap, UnifiedComment } from "../../unified/history-core";
import {
  makeCommentHistoryAdapter,
  toUnifiedComments,
  type DbComment,
  type HistoryPanelApi,
} from "./comment-history-adapter";

// 행 댓글 통로(경정청구 히스토리) 연결부 — 화면 없이 도는 시험(NO.847 S5b).

const AT = "2026-12-02T00:00:00.000Z";
const SAVED: UnifiedComment = { id: "saved-1", name: "홍길동", text: "저장된 글", createdAt: AT, source: "erp" };

/** 호출 기록을 남기는 가짜 통로. */
function makeApi() {
  const loadComments = vi.fn<HistoryPanelApi["loadComments"]>(async () => [SAVED]);
  const addComment = vi.fn<HistoryPanelApi["addComment"]>(async () => [SAVED]);
  const uploadImage = vi.fn<HistoryPanelApi["uploadImage"]>(async () => ({ url: "/uploads/a.png" }));
  const api: HistoryPanelApi = { loadComments, addComment, uploadImage };
  return { api, loadComments, addComment, uploadImage };
}

describe("toUnifiedComments", () => {
  it("source 가 없으면 「erp」, recap·recapSkip·category 는 그대로 싣는다", () => {
    const recap: CommentRecap = {
      v: 1,
      kind: "call",
      headline: "통화했습니다",
      facts: [{ label: "상대", value: "대표님" }],
      nextSteps: ["다음 주 다시 통화"],
    };
    const list: DbComment[] = [
      { id: "a", name: "김담당", text: "첫 글", createdAt: AT, category: "policy", recap, recapSkip: false },
      { id: "b", name: "이담당", text: "둘째 글", createdAt: AT, source: "hive", recapSkip: true },
    ];

    const result = toUnifiedComments(list);

    expect(result).toEqual([
      { id: "a", name: "김담당", text: "첫 글", createdAt: AT, category: "policy", source: "erp", recap, recapSkip: false },
      { id: "b", name: "이담당", text: "둘째 글", createdAt: AT, category: undefined, source: "hive", recap: undefined, recapSkip: true },
    ]);
    // 정리본은 같은 객체를 그대로 싣는다 — 복사하면 두 번 그릴 때 모양이 달라질 수 있다.
    expect(result[0]?.recap).toBe(recap);
  });
});

describe("makeCommentHistoryAdapter", () => {
  it("create 는 addComment(pageId, { action: append, comment }) 로 보내고, 넷째 인자가 없으면 source 는 「erp」다", async () => {
    const { api, addComment } = makeApi();
    const adapter = makeCommentHistoryAdapter("page-1", "홍길동", api);

    const result = await adapter.create({ text: "새 글", category: "policy" });

    expect(addComment).toHaveBeenCalledTimes(1);
    expect(addComment).toHaveBeenCalledWith("page-1", {
      action: "append",
      comment: { name: "홍길동", text: "새 글", source: "erp", category: "policy" },
    });
    expect(result).toEqual([SAVED]);
  });

  it("넷째 인자로 「hive」 를 주면 create 가 그 source 로 보낸다", async () => {
    const { api, addComment } = makeApi();
    const adapter = makeCommentHistoryAdapter("page-1", "홍길동", api, "hive");

    await adapter.create({ text: "하이브 글" });

    expect(addComment).toHaveBeenCalledTimes(1);
    expect(addComment).toHaveBeenCalledWith("page-1", {
      action: "append",
      comment: { name: "홍길동", text: "하이브 글", source: "hive", category: undefined },
    });
  });

  it("edit·remove·fetch·uploadImage 는 지금과 같은 꼴로 통로를 부른다", async () => {
    const { api, addComment, loadComments, uploadImage } = makeApi();
    const adapter = makeCommentHistoryAdapter("page-1", "홍길동", api);

    await adapter.edit({ commentId: "c1", text: "고친 글" });
    expect(addComment).toHaveBeenLastCalledWith("page-1", { action: "edit", commentId: "c1", text: "고친 글" });

    await adapter.remove({ commentId: "c2" });
    expect(addComment).toHaveBeenLastCalledWith("page-1", { action: "delete", commentId: "c2" });
    expect(addComment).toHaveBeenCalledTimes(2);

    const fetched = await adapter.fetch();
    expect(loadComments).toHaveBeenCalledTimes(1);
    expect(loadComments).toHaveBeenCalledWith("page-1");
    expect(fetched).toEqual({ comments: [SAVED] });

    const upload = adapter.uploadImage;
    if (!upload) throw new Error("uploadImage 연결이 없습니다");
    const file = { name: "a.png" } as File;
    const url = await upload(file);
    expect(uploadImage).toHaveBeenCalledTimes(1);
    expect(uploadImage).toHaveBeenCalledWith(file);
    expect(url).toBe("/uploads/a.png");
  });
});
