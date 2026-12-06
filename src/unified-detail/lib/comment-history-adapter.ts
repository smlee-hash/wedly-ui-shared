// 행 댓글 통로(경정청구 히스토리)를 HistoryAdapter 꼴로 감싼다. 화면 없음.
// 화면 부품(HistoryPanel)과 상세창의 분야별 연결부 목록이 같이 쓰도록 lib 로 옮겼다 — lib 가 화면 부품을 거꾸로 가져오지 않게.
import type { HistoryAdapter } from "../../components/HistoryPanel";
import type { UnifiedComment } from "../../unified/history-core";

// 로그인 사용자 이름 — auth/me는 공용 경로라 직접 fetch 유지(어댑터 currentUser 경유도 무방하나 모듈캐시 최적화 위해 유지).
let _cachedAuthUser: { name: string } | null = null;
export async function getAuthUserName(): Promise<string> {
  if (_cachedAuthUser) return _cachedAuthUser.name;
  try {
    const res = await fetch("/api/auth/me");
    const data = await res.json();
    if (data?.name) {
      _cachedAuthUser = { name: data.name };
      return data.name;
    }
  } catch {
    /* ignore */
  }
  return "나";
}

export type DbComment = {
  id: string;
  name: string;
  text: string;
  createdAt: string;
  source?: string;
  category?: string;
  /** AI 정리본. 씨앗에도 반드시 실어야 한다 — 아래 toUnifiedComments 주석 참고. */
  recap?: UnifiedComment["recap"];
  recapSkip?: boolean;
};

/**
 * 목록이 이미 갖고 있는 기록을 화면 모양으로 바꾼다(= 창을 열자마자 보여 줄 **씨앗**).
 *
 * ★`recap`·`recapSkip` 을 반드시 함께 넘긴다. 빠뜨리면 창을 열 때마다
 *  **원본이 먼저 보였다가 통신이 끝난 뒤 정리 카드로 바뀌어 깜빡인다.**
 *  게다가 목록이 갱신되면 이 씨앗이 다시 덮어써서 카드가 원본으로 되돌아간다
 *  (2026-08-29 사장님 지적: 「잠깐 원본이 보였다가 정리본이 보이고, 다시 열면 반복」).
 *  통신으로 받아 오는 쪽(앱별 어댑터)과 **같은 칸을 실어야** 두 번 그려도 모양이 안 바뀐다.
 */
export function toUnifiedComments(list: DbComment[]): UnifiedComment[] {
  return (list ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    text: c.text,
    createdAt: c.createdAt,
    category: c.category,
    source: c.source ?? "erp",
    recap: c.recap,
    recapSkip: c.recapSkip,
  }));
}

// HistoryPanel이 외부에서 주입받는 API — ERP 전용 경로를 숨기고 어댑터 경유로만 접근한다.
export type HistoryPanelApi = {
  loadComments: (entryId: string) => Promise<UnifiedComment[]>;
  addComment: (entryId: string, body: unknown) => Promise<UnifiedComment[]>;
  uploadImage: (file: File) => Promise<{ url: string }>;
  /**
   * 대표님께 보낼 카톡 보고문을 **서버에서** 만들어 온다(선택).
   * ★안 실은 앱(하이브·일루아)에서는 기계적으로 다듬은 글로 떨어진다 — 단추는 그대로 쓸 수 있다.
   *  말투를 다시 쓰는 일은 AI 가 해야 해서 앱마다 통로가 있어야 한다.
   */
  buildKakaoReport?: (entryId: string, commentId: string) => Promise<string | null>;
};

// source 는 새 글에 찍는 출처다. 안 주면 "erp" 라 지금 쓰임은 그대로.
// onSaved 를 주면 등록·수정·삭제가 서버에 성공한 뒤 부른다(상세 조용한 다시 읽기·목록 갱신).
export function makeCommentHistoryAdapter(
  pageId: string,
  userName: string,
  api: HistoryPanelApi,
  source = "erp",
  onSaved?: () => void,
): HistoryAdapter {
  // 원본과 동일: POST 응답이 곧 최신 목록(서버가 listComments 재호출해 반환) — 별도 GET 없이 1요청.
  const postJson = async (payload: unknown) => {
    const comments = await api.addComment(pageId, payload);
    onSaved?.();
    return comments;
  };
  return {
    fetch: async () => {
      const comments = await api.loadComments(pageId);
      return { comments };
    },
    create: ({ text, category }) =>
      postJson({ action: "append", comment: { name: userName, text, source, category } }),
    edit: ({ commentId, text }) =>
      postJson({ action: "edit", commentId, text }),
    remove: ({ commentId }) =>
      postJson({ action: "delete", commentId }),
    uploadImage: async (file: File) => {
      const { url } = await api.uploadImage(file);
      return url;
    },
  };
}
