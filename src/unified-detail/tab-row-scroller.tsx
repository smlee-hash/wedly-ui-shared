"use client";

import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from "react";

const STEP = 220; // 한 번에 탭 두세 개만큼

/**
 * 한 줄 탭이 칸보다 길 때만 양 끝에 「더 보기」 화살표를 띄우는 가로 스크롤 줄.
 * 막대가 숨는 화면에서도 오른쪽에 탭이 더 있음을 알 수 있게 한다. 다 들어가면 아무것도 그리지 않는다.
 * 탭은 이 줄의 바로 아래 자식으로 둔다(화살표는 줄 밖 겹침이라 자식 순서를 안 바꾼다).
 * arrows=false: 탭 편집 중에는 화살표를 끈다 — 끝에서 화살표가 사라진 자리를 한 번 더 누르면 「＋ 새 분야」가 눌려 바로 저장된다.
 */
export function TabRowScroller({ arrows = true, className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { arrows?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  // 탭 이름·개수가 바뀌면 줄 길이도 바뀐다 — 그릴 때마다 다시 잰다(값이 같으면 다시 그리지 않는다).
  useEffect(measure);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  const arrow = (side: "left" | "right") => (
    <button
      type="button"
      aria-label={side === "left" ? "왼쪽 탭 더 보기" : "오른쪽 탭 더 보기"}
      title={side === "left" ? "왼쪽 탭 더 보기" : "오른쪽 탭 더 보기"}
      onClick={() => ref.current?.scrollBy({ left: side === "left" ? -STEP : STEP })}
      className={`absolute top-1/2 z-10 inline-flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full border border-wedly-bd bg-white text-wedly-accent-ink shadow-sm hover:bg-wedly-bg-blue ${side === "left" ? "left-0" : "right-0"}`}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d={side === "left" ? "M10 4l-4 4 4 4" : "M6 4l4 4-4 4"} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );

  return (
    <div className="relative flex min-w-0 flex-1">
      <div {...rest} ref={ref} onScroll={measure} className={`motion-safe:scroll-smooth ${className ?? ""}`}>
        {children}
      </div>
      {arrows && more.left && arrow("left")}
      {arrows && more.right && arrow("right")}
    </div>
  );
}
