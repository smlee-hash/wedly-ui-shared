"use client";

// ERP 통합협업 히스토리 — 공용 부품(@wedly/ui-shared HistoryPanel)을 ERP 저장방식에 맞춰 감싸는 얇은 연결막.
//
// 하이브와 같은 공용 부품을 쓰되 ERP만의 차이를 설정/어댑터로 주입:
//   - 저장 주소: adapter.api.loadComments / addComment (어댑터 경유 — ERP 전용 경로 캡슐화)
//   - 이미지: adapter.api.uploadImage (공용 /api/upload 이지만 어댑터 경유로 일관)
//   - 출처 표시: 다른 앱(하이브) 글에 "HIVE" 배지
//   - 이미지 붙여넣기 사용, "3분 전" 상대시간, 5초 자동 새로고침
//   - 분류 탭: 공용 기본(통합/정책자금/무상지원금/인증제도) 노출. 분류값은 코멘트에 저장됨(저장 도구가 이미 지원).

import { useEffect, useMemo, useState } from "react";
import {
  HistoryPanel as SharedHistoryPanel,
  timeAgo,
  type UnifiedComment,
} from "../index";
import {
  getAuthUserName,
  makeCommentHistoryAdapter,
  toUnifiedComments,
  type DbComment,
  type HistoryPanelApi,
} from "./lib/comment-history-adapter";

// 앱들이 `import { type HistoryPanelApi } from "./HistoryPanel"` 로 쓰던 자리가 그대로 돌게 다시 내보낸다.
export type { HistoryPanelApi } from "./lib/comment-history-adapter";

export default function HistoryPanel({
  pageId,
  rowData,
  api,
  ownSource = "erp",
  isAdmin = false,
}: {
  pageId: string;
  rowData?: Record<string, unknown> | null;
  api: HistoryPanelApi;
  /** 이 앱이 쓴 글의 source 값(erp/hive/illua). 내가 쓴 글이면 수정·삭제 허용 판정에 사용. */
  ownSource?: string;
  /** 관리자면 남의 글도 수정·삭제 가능. */
  isAdmin?: boolean;
}) {
  const [userName, setUserName] = useState("");
  useEffect(() => {
    getAuthUserName().then(setUserName);
  }, []);

  // 줄이 메모 본문을 안 싣는 앱(ERP 목록, 2026-12-07)은 씨앗이 없다 — 빈 목록으로 대신하면 서버 읽기 전에 「기록 없음」이 잠깐 뜬다.
  // undefined 면 공용 패널이 불러오는 중으로 시작하고, 빈 배열([])은 기록이 정말 없는 줄이라 그대로 씨앗으로 쓴다.
  const seed = useMemo<UnifiedComment[] | undefined>(() => {
    const arr = rowData?._comments;
    return Array.isArray(arr) ? toUnifiedComments(arr as DbComment[]) : undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowData?._comments]);

  const name = userName || "나";
  const adapter = useMemo(() => makeCommentHistoryAdapter(pageId, name, api), [pageId, name, api]);

  // ★앱이 통로를 실었을 때만 넘긴다. 안 실으면 공용 패널이 기계글로 떨어진다.
  const 보고문만들기 = useMemo(
    () => (api.buildKakaoReport ? (c: UnifiedComment) => api.buildKakaoReport!(pageId, c.id).then((t) => t ?? "") : undefined),
    [api, pageId],
  );

  return (
    <SharedHistoryPanel
      pageId={pageId}
      adapter={adapter}
      currentUserName={name}
      isAdmin={isAdmin}
      ownSource={ownSource}
      enableImagePaste
      timeFormatter={timeAgo}
      pollingIntervalMs={5000}
      sourceBadge={{ label: ownSource === "erp" ? "HIVE" : "ERP", isForeign: (s) => !!s && s !== ownSource }}
      seedComments={seed}
      buildKakaoReport={보고문만들기}
      shareEnabled={false}
      hideCategories
      draftId={pageId}
    />
  );
}
