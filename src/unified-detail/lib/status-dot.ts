// 상태 문자열 → 색 클래스 반환 — 순수 함수(서버·클라이언트 공용).
//
// 하이브 UnifiedView.tsx 의 StatusDot 색 결정 규칙을 그대로 이식.
// 컴포넌트(StatusDot)는 Phase 1에서 별도로 만들되, 색 판단 로직은 이 함수를 참조.

/**
 * 상태 문자열을 받아 Tailwind 색 클래스를 반환한다.
 *
 * - 초록(완료·확정·승인·성공·done·complete)
 * - 파랑(진행·처리·검토·신청·progress·review) → wedly-accent 계열
 * - 빨강(취소·반려·실패·fail)
 * - 노랑(그 외 값 있음)
 * - 회색(없음·null·빈 문자열)
 *
 * 판정은 소문자 변환 후 포함(includes) 매칭.
 */
export function getStatusDotClass(status: string | null | undefined): string {
  if (!status || !status.trim()) return "bg-wedly-bd"; // 회색

  const s = status.toLowerCase();

  if (
    s.includes("완료") ||
    s.includes("확정") ||
    s.includes("승인") ||
    s.includes("성공") ||
    s.includes("done") ||
    s.includes("complete")
  ) {
    return "bg-wedly-green"; // 초록
  }

  if (
    s.includes("진행") ||
    s.includes("처리") ||
    s.includes("검토") ||
    s.includes("신청") ||
    s.includes("progress") ||
    s.includes("review")
  ) {
    return "bg-wedly-accent"; // 파랑
  }

  if (
    s.includes("취소") ||
    s.includes("반려") ||
    s.includes("실패") ||
    s.includes("fail")
  ) {
    return "bg-wedly-red"; // 빨강
  }

  return "bg-wedly-gold"; // 노랑 (그 외 값 있음)
}

/**
 * 분야 탭·전체 영역 현황 점에 칠할 글자.
 *
 * 서버가 `dotStatus` 를 보내면(null 포함) 그 값을 쓰고, 안 보내면(옛 서버) 진행상태(`status`)를 쓴다.
 * 진행상태 글자 표시(현황표 진행상태 칸)는 계속 `status` 를 쓴다 — 점 색만 분리한다.
 * 예: 계약·정산·환불 차수가 모두 빈 분야는 서버가 `dotStatus: null` 을 보내 진행상태가 「계약완료」여도 회색.
 */
export function dotStatusOf(row: { status?: string | null; dotStatus?: string | null }): string | null | undefined {
  return row.dotStatus !== undefined ? row.dotStatus : row.status;
}
