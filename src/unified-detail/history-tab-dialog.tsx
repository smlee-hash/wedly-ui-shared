"use client";

// 「히스토리」 탭 안에 띄우는 WEDLY 확인·안내 창(NO.847 S9).
// 브라우저 기본 창은 제목·단추 글을 못 바꿔서, 앱이 창을 안 줄 때 승인 시안과 같은 창을 탭 위에 대신 그린다.
// 부르는 쪽은 element 를 탭 맨 바깥(position: relative) 상자 안에 그대로 둔다.

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type ConfirmOptions = { title?: string; danger?: boolean; confirmLabel?: string };
type AlertOptions = { title?: string };

type DialogRequest =
  | {
      kind: "confirm";
      id: number;
      title: string;
      message: string;
      danger: boolean;
      confirmLabel: string;
      resolve: (ok: boolean) => void;
    }
  | { kind: "alert"; id: number; title: string; message: string };

const BUTTON_BASE = "rounded-lg px-3 py-[7px] text-[12px] font-semibold";
const CANCEL_BUTTON = `${BUTTON_BASE} border border-wedly-bd bg-white text-wedly-t1 hover:bg-wedly-bg-gray`;
const CONFIRM_BUTTON = `${BUTTON_BASE} bg-wedly-accent text-white hover:brightness-110`;
const DANGER_BUTTON = `${BUTTON_BASE} bg-wedly-red text-white hover:brightness-110`;

// 덮개 안쪽 여백(p-4, px).
const OVERLAY_PADDING = 16;
const SCROLLING_OVERFLOW = ["auto", "scroll", "overlay"];
// scroll 은 위로 번지지 않아, 어느 바깥 칸이 움직여도 잡으려면 capture 로 듣는다.
const SCROLL_LISTEN: AddEventListenerOptions = { capture: true, passive: true };

/**
 * 덮개 위 끝에서 상자 위 끝까지의 거리(px). null 이면 계산하지 않고 CSS 가운데 정렬을 그대로 쓴다.
 * 탭이 길게 늘고 바깥이 스크롤되면 덮개 한가운데는 화면 밖일 수 있어, 지금 보이는 띠의 가운데를 고른다.
 */
export function dialogBoxOffset(input: {
  overlayTop: number;
  overlayHeight: number;
  boxHeight: number;
  visibleTop: number;
  visibleBottom: number;
}): number | null {
  const { overlayTop, overlayHeight, boxHeight, visibleTop, visibleBottom } = input;
  if (visibleBottom - visibleTop <= 0) return null;
  if (visibleTop <= overlayTop && visibleBottom >= overlayTop + overlayHeight) return null;
  const max = overlayHeight - boxHeight - OVERLAY_PADDING;
  if (max < OVERLAY_PADDING) return OVERLAY_PADDING;
  const raw = (visibleTop + visibleBottom) / 2 - boxHeight / 2 - overlayTop;
  return Math.round(Math.min(Math.max(raw, OVERLAY_PADDING), max));
}

// 지금 눈에 보이는 세로 띠 — 화면과 덮개를 감싼 스크롤 칸들이 겹치는 곳.
function visibleBand(overlay: HTMLElement): { visibleTop: number; visibleBottom: number } {
  let visibleTop = 0;
  let visibleBottom = window.innerHeight;
  for (let node = overlay.parentElement; node !== null && node !== document.body; node = node.parentElement) {
    if (!SCROLLING_OVERFLOW.includes(window.getComputedStyle(node).overflowY)) continue;
    const rect = node.getBoundingClientRect();
    visibleTop = Math.max(visibleTop, rect.top);
    visibleBottom = Math.min(visibleBottom, rect.bottom);
  }
  return { visibleTop, visibleBottom };
}

function HistoryTabDialogView({
  request,
  onClose,
}: {
  request: DialogRequest;
  onClose: (request: DialogRequest, answer: boolean) => void;
}) {
  const titleId = useId();
  const messageId = useId();
  const focusRef = useRef<HTMLButtonElement>(null);
  // 상자 안에서 누르기 시작했는지 — 글을 끌어 고르다 상자 밖에서 놓아도 창이 닫히지 않게 한다.
  const downInBoxRef = useRef(false);
  const overlayRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxOffset, setBoxOffset] = useState<number | null>(null);

  // 눈에 보이기 전에 자리를 잡고, 열려 있는 동안 스크롤·창 크기가 바뀌면 다시 잡는다.
  useLayoutEffect(() => {
    const measure = () => {
      const overlay = overlayRef.current;
      const box = boxRef.current;
      if (overlay === null || box === null) return;
      const { top, height } = overlay.getBoundingClientRect();
      const boxHeight = box.getBoundingClientRect().height;
      setBoxOffset(dialogBoxOffset({ overlayTop: top, overlayHeight: height, boxHeight, ...visibleBand(overlay) }));
    };
    // 스크롤은 한 프레임에 여러 번 오므로, 예약이 남아 있으면 더 잡지 않는다.
    let waiting = false;
    let frame = 0;
    const schedule = () => {
      if (waiting) return;
      waiting = true;
      frame = window.requestAnimationFrame(() => {
        waiting = false;
        measure();
      });
    };
    measure();
    document.addEventListener("scroll", schedule, SCROLL_LISTEN);
    window.addEventListener("resize", schedule);
    return () => {
      document.removeEventListener("scroll", schedule, SCROLL_LISTEN);
      window.removeEventListener("resize", schedule);
      if (waiting) window.cancelAnimationFrame(frame);
    };
  }, []);

  // 지우기 같은 위험한 확인은 「취소」에 초점을 둔다 — Enter 한 번에 지워지지 않게.
  const dangerous = request.kind === "confirm" && request.danger;
  useEffect(() => {
    focusRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div
      ref={overlayRef}
      data-history-dialog=""
      className={`absolute inset-0 z-[130] flex ${boxOffset === null ? "items-center" : "items-start"} justify-center bg-wedly-navy/25 p-4`}
      onMouseDown={(e) => {
        downInBoxRef.current = e.target !== e.currentTarget;
      }}
      onClick={(e) => {
        const startedInBox = downInBoxRef.current;
        downInBoxRef.current = false;
        if (e.target === e.currentTarget && !startedInBox) onClose(request, false);
      }}
    >
      <div
        ref={boxRef}
        // 덮개 안쪽 여백 아래에서 시작하므로 그만큼 뺀다.
        style={boxOffset === null ? undefined : { marginTop: boxOffset - OVERLAY_PADDING }}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        // 상자 안 글을 눌러 초점이 빠져도 Escape 를 상자가 받게 한다.
        tabIndex={-1}
        // 상세창 전체가 같이 닫히지 않게, 받은 Escape 는 여기서 멈춘다.
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.stopPropagation();
          e.preventDefault();
          onClose(request, false);
        }}
        className="w-full max-w-[320px] rounded-[14px] bg-white p-4 shadow-xl outline-none animate-modal-in"
      >
        <div id={titleId} className="text-[13px] font-bold text-wedly-t1">
          {request.title}
        </div>
        <p id={messageId} className="mt-1.5 select-text whitespace-pre-line break-keep text-[12px] text-wedly-t2">
          {request.message}
        </p>
        <div className="mt-3 flex justify-end gap-1.5">
          {request.kind === "confirm" && (
            <button
              type="button"
              ref={dangerous ? focusRef : undefined}
              className={CANCEL_BUTTON}
              onClick={() => onClose(request, false)}
            >
              취소
            </button>
          )}
          <button
            type="button"
            ref={dangerous ? undefined : focusRef}
            className={dangerous ? DANGER_BUTTON : CONFIRM_BUTTON}
            onClick={() => onClose(request, true)}
          >
            {request.kind === "confirm" ? request.confirmLabel : "확인"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function useHistoryTabDialog(): {
  confirm: (message: string, opts?: ConfirmOptions) => Promise<boolean>;
  alert: (message: string, opts?: AlertOptions) => void;
  element: ReactNode;
} {
  // 아직 닫히지 않은 요청 전부, 들어온 순서대로. 맨 앞이 지금 보이는 창이다.
  const queueRef = useRef<DialogRequest[]>([]);
  const serialRef = useRef(0);
  const aliveRef = useRef(true);
  const [head, setHead] = useState<DialogRequest | null>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      // 사라진 뒤에는 답할 사람이 없다 — 기다리는 쪽이 멈춰 있지 않게 줄 선 것까지 모두 false 로 끝낸다.
      aliveRef.current = false;
      const unanswered = queueRef.current;
      queueRef.current = [];
      for (const request of unanswered) {
        if (request.kind === "confirm") request.resolve(false);
      }
    };
  }, []);

  const enqueue = useCallback((request: DialogRequest) => {
    queueRef.current = [...queueRef.current, request];
    // 열린 창이 없을 때만 바로 연다. 있으면 버리지 않고 줄에 세운다.
    if (queueRef.current.length === 1) setHead(request);
  }, []);

  // 같은 창을 두 번 닫아도(빠른 두 번 누름) 다음 창을 건너뛰지 않게, 몇 번을 불러도 결과가 같게 만든다.
  const close = useCallback((request: DialogRequest, answer: boolean) => {
    queueRef.current = queueRef.current.filter((item) => item !== request);
    if (request.kind === "confirm") request.resolve(answer);
    setHead(queueRef.current[0] ?? null);
  }, []);

  const openConfirm = useCallback(
    (message: string, opts?: ConfirmOptions): Promise<boolean> => {
      // 이미 사라진 부품이면 답이 올 길이 없다 — 기다리게 두지 않고 바로 false.
      if (!aliveRef.current) return Promise.resolve(false);
      return new Promise<boolean>((resolve) => {
        serialRef.current += 1;
        enqueue({
          kind: "confirm",
          id: serialRef.current,
          title: opts?.title ?? "확인",
          message,
          danger: opts?.danger === true,
          confirmLabel: opts?.confirmLabel ?? "확인",
          resolve,
        });
      });
    },
    [enqueue],
  );

  const openAlert = useCallback(
    (message: string, opts?: AlertOptions): void => {
      if (!aliveRef.current) return;
      serialRef.current += 1;
      enqueue({ kind: "alert", id: serialRef.current, title: opts?.title ?? "알림", message });
    },
    [enqueue],
  );

  // 요청마다 key 가 달라 새로 만들어지므로 창이 뜰 때마다 초점이 다시 간다.
  const element: ReactNode =
    head === null ? null : <HistoryTabDialogView key={head.id} request={head} onClose={close} />;

  return { confirm: openConfirm, alert: openAlert, element };
}
