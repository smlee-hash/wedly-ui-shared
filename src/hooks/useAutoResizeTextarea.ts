import { useLayoutEffect, type RefObject } from "react";

/**
 * 히스토리 입력칸 자동 확장 훅.
 * value 가 바뀔 때마다 textarea 높이를 (내용 높이, maxHeight) 중 작은 값으로 맞춘다.
 * value 가 비면 자동으로 기본(min-height)으로 복귀 — 전송 후 칸이 커진 채 남는 문제 방지.
 * 최소 높이는 CSS min-h-[..] 가 담당(빈 칸도 기본 높이 유지), 확장 상한은 maxHeight.
 * 재는 동안만 최소 높이를 끈다 — 누른 동안만 걸리는 min-h-[..] 가 scrollHeight 에 섞여
 * 인라인 높이로 굳으면, 초점을 빼도 평소 높이로 줄지 않는다(노션 43a7b6a9).
 * 숨은 칸(display:none)은 잴 수 없어 scrollHeight 가 0 이다 — 그때는 인라인 높이를 비워 rows 높이를 쓴다.
 * 숨었던 칸이 다시 보일 때처럼 글은 그대로인데 다시 재야 하면 remeasureKey 를 바꿔 넘긴다.
 */
export function useAutoResizeTextarea(
  ref: RefObject<HTMLTextAreaElement | null>,
  value: string,
  maxHeight = 320,
  remeasureKey?: unknown,
) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const prevMinHeight = el.style.minHeight;
    el.style.minHeight = "0px";
    el.style.height = "auto";
    const contentHeight = el.scrollHeight;
    el.style.minHeight = prevMinHeight;
    el.style.height = contentHeight > 0 ? `${Math.min(contentHeight, maxHeight)}px` : "";
  }, [ref, value, maxHeight, remeasureKey]);
}
