"use client";

// 기본정보 「리포트」 칸 아래의 「기업인증 리포트 생성」 단추 (노션 NO.818 2차 수정).
// PDF 를 브라우저로 내려받지 않고 서버가 생성해 해당 고객 DB 상세창 첨부 파일에 바로 올린다.
// 끝나면 onSaved() 를 불러 상세창 파일 목록을 새로 읽어 방금 올라간 리포트가 즉시 보이게 한다.

import { useEffect, useRef, useState } from "react";
import type { UnifiedDetailAdapter } from "./adapter-types";

type CertReportAdapter = NonNullable<UnifiedDetailAdapter["certReport"]>;

const FAILED_MESSAGE = "기업인증 리포트를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.";

export type CertReportState = {
  busy: boolean;
  doneFileName: string | null;
  error: string | null;
  handleClick: () => Promise<void>;
};

export function useCertReport({
  row,
  adapter,
  onSaved,
}: {
  row: Record<string, unknown>;
  adapter?: CertReportAdapter;
  onSaved?: () => void;
}): CertReportState | null {
  const [busy, setBusy] = useState(false);
  const [doneFileName, setDoneFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // 겹쳐 누르기 막기 — state 는 다음 렌더에야 바뀌므로 같은 틱의 두 번째 클릭은 ref 로 거른다.
  const busyRef = useRef(false);
  // 상세창이 닫히거나 다른 업체로 바뀐 뒤(부모가 key 로 다시 그림) 늦게 도착한 응답은 버린다.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  if (!adapter) return null;

  const handleClick = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setDoneFileName(null);
    setError(null);
    try {
      const res = await adapter.generate(row);
      if (!aliveRef.current) return;
      if (res.ok) {
        setDoneFileName(res.fileName);
        try {
          onSaved?.();
        } catch {
          // 목록 새로고침 오류가 이미 끝난 업로드 성공 안내를 덮지 않게 한다.
        }
      } else {
        setError(res.message);
      }
    } catch {
      if (aliveRef.current) setError(FAILED_MESSAGE);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  };

  return { busy, doneFileName, error, handleClick };
}

export function CertReportActionButton({ state }: { state: CertReportState }) {
  return (
    <button
      type="button"
      onClick={() => void state.handleClick()}
      disabled={state.busy}
      aria-busy={state.busy}
      className="inline-flex w-fit items-center gap-1.5 h-8 px-3 rounded-lg border border-wedly-bd bg-white hover:border-wedly-accent/60 hover:text-wedly-accent-ink hover:bg-wedly-bg-blue/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-wedly-accent focus-visible:ring-offset-1 transition-colors duration-150 text-[12.5px] text-wedly-t1 font-medium disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-wedly-bd disabled:hover:text-wedly-t1 disabled:hover:bg-white"
    >
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M9.5 2.25H4.75A1.25 1.25 0 0 0 3.5 3.5v9a1.25 1.25 0 0 0 1.25 1.25h6.5a1.25 1.25 0 0 0 1.25-1.25V5.25L9.5 2.25Z"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M9.5 2.25v3h3M6 9.5l1.5 1.5L10.5 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {state.busy ? "기업인증 리포트 만드는 중…" : "기업인증 리포트 생성"}
    </button>
  );
}

export function CertReportFeedback({ state }: { state: CertReportState }) {
  if (!state.busy && !state.doneFileName && !state.error) return null;
  return (
    <div className="flex flex-col gap-1">
      {state.busy && (
        <span role="status" aria-live="polite" className="text-[12px] text-wedly-muted">
          최대 2분 정도 걸릴 수 있습니다 · 끝나면 위 첨부 파일에 바로 올라갑니다
        </span>
      )}
      {state.doneFileName && (
        <span role="status" aria-live="polite" className="text-[12px] text-wedly-green-ink font-medium">
          첨부 파일에 업로드했습니다 ({state.doneFileName})
        </span>
      )}
      {state.error && (
        <span role="alert" className="text-[12px] text-wedly-red-ink">
          {state.error}
        </span>
      )}
    </div>
  );
}

export default function CertReportButton({
  row,
  adapter,
  onSaved,
}: {
  row: Record<string, unknown>;
  adapter: CertReportAdapter;
  onSaved?: () => void;
}) {
  const state = useCertReport({ row, adapter, onSaved });
  if (!state) return null;

  return (
    <div className="flex flex-col gap-1.5">
      <CertReportActionButton state={state} />
      <CertReportFeedback state={state} />
    </div>
  );
}
