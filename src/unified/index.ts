// 통합 보기 공용 로직 — 묶음·탭 계산, 탭 순서·이름 적용, 앱별 설정 틀.
export * from "./tab-config";
export * from "./sections";
export * from "./config";
export * from "./company-address";

// 통합 상세창 "값 표시" 순수 로직(분기·포맷 디스크립터). JSX 부품은 components/UnifiedFieldDisplay.
export * from "./field-display-core";

// 공용 히스토리(상담기록) 순수 로직 — 본문 파싱·권한·분류 집계/필터. JSX 부품은 components/HistoryPanel.
export * from "./history-core";
// 분야별 히스토리를 하나로 합치는 순수 함수 — 합치기·세기·거르기·고칠 곳·기록할 곳·안내 문구.
export * from "./unified-history";

