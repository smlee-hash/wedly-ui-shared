"use client";

// 기본정보 「리포트」 칸 아래의 「기업인증 리포트 생성」 단추 (노션 NO.818 2차 수정).
// PDF 를 브라우저로 내려받지 않고 서버가 생성해 해당 고객 DB 상세창 첨부 파일에 바로 올린다.
// 끝나면 onSaved() 를 불러 상세창 파일 목록을 새로 읽어 방금 올라간 리포트가 즉시 보이게 한다.
// NO.945: 어댑터가 supportsCertOnly 를 켜면 옆에 「인증 리포트(자금 제외) 생성」 단추가 더 붙는다.
// 두 단추는 잠금 하나를 같이 써서 한 번에 하나만 만들고, 만드는 중 문구는 누른 단추에만 뜬다.

import { useEffect, useRef, useState } from "react";
import type { CertReportEdition, UnifiedDetailAdapter } from "./adapter-types";

type CertReportAdapter = NonNullable<UnifiedDetailAdapter["certReport"]>;

const FAILED_MESSAGE = "기업인증 리포트를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.";

const BUTTON_TEXT: Record<CertReportEdition, { idle: string; busy: string; title?: string }> = {
  full: { idle: "기업인증 리포트 생성", busy: "기업인증 리포트 만드는 중…" },
  "cert-only": {
    idle: "인증 리포트(자금 제외) 생성",
    busy: "자금 제외 리포트 만드는 중…",
    title: "정책자금·무상지원금 쪽 없이 기업인증 내용만 담습니다",
  },
};

export type CertReportState = {
  busy: boolean;
  /** 지금 만드는 판(누른 단추). 쉬는 중이면 null. */
  busyEdition: CertReportEdition | null;
  /** 어댑터가 자금 제외판을 지원하면 true — 두 번째 단추를 그린다. */
  certOnly: boolean;
  doneFileName: string | null;
  error: string | null;
  handleClick: (edition?: CertReportEdition) => Promise<void>;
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
  const [busyEdition, setBusyEdition] = useState<CertReportEdition | null>(null);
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

  const certOnly = adapter.supportsCertOnly === true;

  const handleClick = async (edition: CertReportEdition = "full") => {
    if (busyRef.current) return;
    // 지원을 알리지 않은 어댑터에는 자금 제외 요청을 보내지 않는다(옛 어댑터는 판을 몰라 전체판을 만든다).
    if (edition === "cert-only" && !certOnly) return;
    busyRef.current = true;
    setBusyEdition(edition);
    setDoneFileName(null);
    setError(null);
    try {
      // 전체판은 지금과 똑같이 opts 없이 부른다.
      const res = edition === "cert-only" ? await adapter.generate(row, { edition }) : await adapter.generate(row);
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
      if (aliveRef.current) setBusyEdition(null);
    }
  };

  return { busy: busyEdition !== null, busyEdition, certOnly, doneFileName, error, handleClick };
}

export function CertReportActionButton({
  state,
  edition = "full",
}: {
  state: CertReportState;
  edition?: CertReportEdition;
}) {
  const text = BUTTON_TEXT[edition];
  const pressed = state.busyEdition === edition;
  return (
    <button
      type="button"
      onClick={() => void state.handleClick(edition)}
      disabled={state.busy}
      aria-busy={pressed}
      title={text.title}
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
      {pressed ? text.busy : text.idle}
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
      <div className="flex flex-wrap items-center gap-2">
        <CertReportActionButton state={state} />
        {state.certOnly && <CertReportActionButton state={state} edition="cert-only" />}
      </div>
      <CertReportFeedback state={state} />
    </div>
  );
}
