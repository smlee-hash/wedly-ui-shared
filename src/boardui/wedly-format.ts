/**
 * 금액/숫자 표시 헬퍼 (NO.1100 §5 · §12 — 빈 값은 「—」, 숫자는 고정 폭)
 * 순수 TypeScript 모듈로 분리해 React 런타임 없이도 테스트·서버에서 호출 가능하다.
 */
export function formatWedlyCellValue(
  value: unknown,
  options?: { type?: "text" | "currency" | "percent" | "number"; emptyText?: string },
): string {
  const empty = options?.emptyText ?? "—";
  if (value === null || value === undefined || value === "") return empty;
  if (options?.type === "currency" && typeof value === "number" && Number.isFinite(value)) {
    return `${value.toLocaleString("ko-KR")}원`;
  }
  if (options?.type === "percent" && typeof value === "number" && Number.isFinite(value)) {
    return `${value.toLocaleString("ko-KR")}%`;
  }
  if (options?.type === "number" && typeof value === "number" && Number.isFinite(value)) {
    return value.toLocaleString("ko-KR");
  }
  return String(value);
}
