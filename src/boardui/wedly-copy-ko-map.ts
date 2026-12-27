/**
 * BoardUI 전체 컴포넌트 기본 영어 문구 → WEDLY 한국어 사전 (NO.1100 §3 · §10 · §11)
 *
 * 순수 TypeScript 모듈로 분리해 React 런타임 없이도 단위 테스트 및 서버 검사에서 사용할 수 있다.
 */
export const BOARDUI_KO_EXACT: Readonly<Record<string, string>> = {
  // Date / Range Picker
  "Select date range": "기간 선택",
  "Select date": "날짜 선택",
  "Date": "날짜",
  "Start date": "시작일",
  "End date": "종료일",
  "Today": "오늘",
  "Yesterday": "어제",
  "Last week": "지난주",
  "This week": "이번 주",
  "This month": "이번 달",
  "Last month": "지난달",
  "This year": "올해",
  "Last year": "작년",
  "All time": "전체 기간",
  "Cancel": "취소",
  "Apply": "적용",
  "Clear": "초기화",
  "Reset": "초기화",
  "Done": "완료",
  "Save": "저장",
  "Save changes": "변경 저장",
  "Confirm": "확인",
  "Close": "닫기",
  "Back": "이전",
  "Next": "다음",
  "Previous": "이전",
  "Continue": "계속",
  "Submit": "제출",
  "Retry": "다시 시도",
  "Try again": "다시 시도",
  "Loading...": "불러오는 중...",
  "Loading": "불러오는 중",

  // Data Grid / Data Table
  "Search": "검색",
  "Search...": "검색...",
  "Filter": "필터",
  "Filtered": "필터 적용됨",
  "Filter column": "열 필터",
  "Filter rows": "행 필터",
  "Sort": "정렬",
  "Columns": "열 표시",
  "Visible columns": "표시할 열",
  "Row density": "행 밀도",
  "Density": "밀도",
  "Compact": "촘촘하게",
  "Comfortable": "보통",
  "Normal": "보통",
  "Undo": "되돌리기",
  "Undo edit": "수정 되돌리기",
  "Redo": "다시 실행",
  "Redo edit": "수정 다시 실행",
  "Copy": "복사",
  "Copy selected rows": "선택한 줄 복사",
  "Delete": "삭제",
  "Delete selected rows": "선택한 줄 삭제",
  "Export": "내보내기",
  "Download": "내려받기",
  "Clear row selection": "선택 해제",
  "Select all": "전체 선택",
  "Select all filtered rows": "필터된 줄 전체 선택",
  "All prices": "전체 금액",
  "All products": "전체 항목",
  "All regions": "전체 지역",
  "All": "전체",
  "Total Results": "전체 결과",
  "Rows per page": "쪽당 줄 수",
  "No results": "결과가 없습니다",
  "No results found": "검색 결과가 없습니다",
  "No data": "자료가 없습니다",
  "Empty": "비어 있음",
  "Actions": "작업",
  "Edit": "수정",
  "Duplicate": "복제",
  "Archive": "보관",
  "View": "보기",
  "Details": "상세",
  "Status": "상태",

  // Combobox / Select / Command Palette
  "Assignee": "담당자",
  "Assignees": "담당자",
  "Search people": "담당자 검색",
  "Type a command or search…": "명령이나 업체·화면을 검색하세요…",
  "Type a command or search...": "명령이나 업체·화면을 검색하세요...",
  "Navigation": "화면 이동",
  "Suggestions": "추천 작업",
  "Arrow up": "위로 이동",
  "Arrow down": "아래로 이동",
  "Enter": "선택",
  "Escape": "닫기",
  "Select an option": "항목을 선택하세요",
  "Choose an option": "항목을 선택하세요",

  // Number / File Upload / Notifications / Settings
  "Price": "금액",
  "Seats": "수량",
  "Choose a file to upload": "올릴 파일을 선택하세요",
  "Upload a file": "파일 올리기",
  "Drag and drop files here": "파일을 여기에 끌어다 놓으세요",
  "Notifications": "알림",
  "Mark all as read": "모두 읽음 처리",
  "Settings": "설정",
  "Account": "계정",
  "Profile": "프로필",
  "Security": "보안",
  "Team": "팀",
  "Billing": "결제",
  "Integrations": "연동",
  "Sign in": "로그인",
  "Sign out": "로그아웃",
  "Sign up": "회원가입",
  "Email": "이메일",
  "Password": "비밀번호",
  "Forgot password?": "비밀번호를 잊으셨나요?",

  // AI Components (Subscription CLI mode — no API key instructions)
  "Thinking": "생각 중",
  "Thinking...": "생각 중...",
  "Thought for": "생각한 시간",
  "Searching the web": "자료 확인 중",
  "Sources": "출처",
  "Steps": "진행 단계",
  "Tasks": "작업 목록",
  "Agent log": "AI 작업 기록",
  "Ask anything...": "무엇이든 물어보세요...",
  "Send": "보내기",
  "Stop": "중지",
  "Attach file": "파일 첨부",
  "Demo mode: the answers are scripted. Add AI_API_KEY for a real model.":
    "미리보기 모드입니다. 실제 AI 연결은 WEDLY 구독 실행 경로를 사용합니다.",

  // DataGrid toolbar & summary (non-duplicate additions)
  "Clear filters": "필터 초기화",
  "Read-only": "읽기 전용",
  "Count": "건수",
  "Sum": "합계",
  "Avg": "평균",
};

const DYNAMIC_RULES: ReadonlyArray<[RegExp, (...args: string[]) => string]> = [
  [/^([\d,]+)\s+days?\s+selected$/i, (_m, n) => `${n}일 선택됨`],
  [/^([\d,]+)\s+rows?\s+selected$/i, (_m, n) => `${n}줄 선택됨`],
  [/^([\d,]+)\s+rows?$/i, (_m, n) => `${n}줄`],
  [/^([\d,]+)\s+items?\s+selected$/i, (_m, n) => `${n}개 선택됨`],
  [/^([\d,]+)\s+selected$/i, (_m, n) => `${n}건 선택됨`],
  [/^([\d,]+)\s+customers?$/i, (_m, n) => `${n}개 업체`],
  [/^([\d,]+)\s+results?$/i, (_m, n) => `${n}건`],
  [/^Page\s+(\d+)\s+of\s+(\d+)$/i, (_m, cur, tot) => `${cur} / ${tot}쪽`],
  [/^Showing\s+(\d+)\s*[-–]\s*(\d+)\s+of\s+(\d+)$/i, (_m, a, b, c) => `전체 ${c}건 중 ${a}~${b}`],
  [/^(\d+)\s+of\s+(\d+)\s+completed$/i, (_m, a, b) => `${b}단계 중 ${a}단계 완료`],
  [/^Thought for\s+(\d+)\s*s(?:econds?)?$/i, (_m, s) => `${s}초 동안 검토함`],
];

export function translateBoardUiToKo(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return text;
  if (Object.hasOwn(BOARDUI_KO_EXACT, trimmed)) {
    return text.replace(trimmed, BOARDUI_KO_EXACT[trimmed]);
  }
  for (const [pattern, formatter] of DYNAMIC_RULES) {
    const match = trimmed.match(pattern);
    if (match) {
      const translated = formatter(...match);
      return text.replace(trimmed, translated);
    }
  }
  return text;
}
