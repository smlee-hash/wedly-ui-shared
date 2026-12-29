"use client";

// 기본정보 「리포트」 칸 아래의 「리포트 최신 버전으로 재생성」 단추 (노션 NO.611).
// 상태 읽기·시작은 앱이 준 adapter.reportRegenerate 로만 한다 — 이 부품은 화면과 폴링만 맡는다.
// ERP·하이브 공용: 앱 이름은 기록 줄에 그대로 보여 주기만 하고, 호출 경로는 모른다.
//
// 동작 요약
//  - 처음 그릴 때 load(row) 로 상태를 읽는다(읽는 동안 단추 잠금).
//  - 진행 중(running)이면 단추를 잠그고 5초마다 load 를 다시 불러 끝났는지 본다(겹치는 요청은 건너뜀).
//  - 진행 중 → 끝남으로 바뀌는 순간 onSaved 를 한 번 부른다(리포트 칸 파일 목록을 다시 읽도록).

import { useCallback, useEffect, useRef, useState } from "react";
import type { UnifiedDetailAdapter } from "./adapter-types";

export type ReportRegenStatus = {
  limit: number;
  used: number;
  remaining: number;
  running: null | { id: string; phase: string; phaseLabel: string; startedAt: string; app: "erp" | "hive"; actorName: string };
  last: null | { id: string; status: "success" | "failed"; reason: string | null; finishedAt: string | null };
  /** 최근 10건, 최신 먼저 */
  logs: Array<{
    id: string;
    createdAt: string;
    finishedAt: string | null;
    app: "erp" | "hive";
    actorName: string;
    status: "running" | "success" | "failed";
    reason: string | null;
  }>;
  disabledReason: string | null;
  /** 정책자금 체크리스트 저장 시각이 기존 리포트 생성 시각보다 최신이면 true (NO.1051 §7-6). */
  checklistChanged?: boolean;
  checklistSavedAt?: string | null;
  latestReportCreatedAt?: string | null;
};

type ReportRegenerateAdapter = NonNullable<UnifiedDetailAdapter["reportRegenerate"]>;

/** 진행 중일 때 상태를 다시 읽는 간격(밀리초). */
const POLL_INTERVAL_MS = 5000;

const LOAD_FAILED_MESSAGE = "남은 횟수를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.";
const START_FAILED_MESSAGE = "다시 만들기를 시작하지 못했습니다. 잠시 후 다시 시도해 주세요.";
/** 앱이 세금 체납으로 만들지 않은 사유에 붙이는 앞머리. */
const TAX_STOP_PREFIX = "세금 체납: ";

/** 기본정보 칸이 「리포트」 칸인지 — 칸 이름 또는 키가 정확히 「리포트」일 때. (택스봇 자동 리포트 칸 등 다른 파일 칸은 아님) */
export function isReportRegenerateColumn(col: { key: string; label: string }): boolean {
  return col.label === "리포트" || col.key === "리포트";
}

const APP_LABEL: Record<"erp" | "hive", string> = { erp: "ERP", hive: "하이브" };

const SEOUL_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Seoul",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** 한국 시간 기준 MM/DD HH:mm. 읽을 수 없는 값은 그대로 돌려준다. */
export function formatSeoulMinute(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const parts: Record<string, string> = {};
  for (const p of SEOUL_PARTS.formatToParts(new Date(ms))) parts[p.type] = p.value;
  return `${parts.month}/${parts.day} ${parts.hour}:${parts.minute}`;
}

function logLine(log: ReportRegenStatus["logs"][number]): string {
  const label = log.status === "success" ? "성공" : log.status === "failed" ? "실패" : "진행 중";
  const result = log.status !== "running" && log.reason ? `${label} — ${log.reason}` : label;
  return [formatSeoulMinute(log.createdAt), APP_LABEL[log.app] ?? log.app, log.actorName, result]
    .filter((part) => part !== "")
    .join(" · ");
}

type Result = { kind: "success" } | { kind: "failed"; reason: string | null };

export type ReportRegenerateState = {
  status: ReportRegenStatus | null;
  loading: boolean;
  starting: boolean;
  error: string | null;
  result: Result | null;
  showLogs: boolean;
  setShowLogs: React.Dispatch<React.SetStateAction<boolean>>;
  locked: boolean;
  running: ReportRegenStatus["running"];
  runningText: string | null;
  limitReached: boolean;
  loadStatus: () => Promise<void>;
  handleStart: () => Promise<void>;
};

export function useReportRegenerate({
  row,
  adapter,
  onSaved,
}: {
  row: Record<string, unknown>;
  adapter?: ReportRegenerateAdapter;
  onSaved?: () => void;
}): ReportRegenerateState | null {
  const enabled = adapter != null;
  const rowKey = String(row["_id"] ?? "");
  const [status, setStatus] = useState<ReportRegenStatus | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // 부모가 매 렌더 새 객체·함수를 줘도 효과가 다시 돌지 않도록 최신 값만 ref 로 들고 있는다.
  const rowRef = useRef(row);
  const adapterRef = useRef(adapter);
  const onSavedRef = useRef(onSaved);
  rowRef.current = row;
  adapterRef.current = adapter;
  onSavedRef.current = onSaved;

  // 세대 번호 — 업체가 바뀌거나 닫힌 뒤 늦게 도착한 응답을 버린다.
  const generationRef = useRef(0);
  // 직전에 반영한 상태가 진행 중이었는지 — 「진행 중 → 끝남」 전환을 한 번만 알아채기 위한 기준.
  const wasRunningRef = useRef(false);
  const startingRef = useRef(false);

  const applyStatus = useCallback((next: ReportRegenStatus) => {
    const wasRunning = wasRunningRef.current;
    const isRunning = next.running != null;
    wasRunningRef.current = isRunning;
    setStatus(next);
    setNowMs(Date.now());
    if (isRunning) {
      setResult(null);
      return;
    }
    if (wasRunning) {
      // 진행 중이던 재생성이 끝났다 — 결과를 알리고 리포트 칸 파일 목록을 다시 읽게 한다(한 번).
      if (next.last?.status === "failed") setResult({ kind: "failed", reason: next.last.reason });
      else if (next.last?.status === "success") setResult({ kind: "success" });
      else setResult(null);
      onSavedRef.current?.();
    }
  }, []);

  const loadStatus = useCallback(async () => {
    const currentAdapter = adapterRef.current;
    if (!currentAdapter) return;
    const generation = ++generationRef.current;
    wasRunningRef.current = false;
    startingRef.current = false;
    setStatus(null);
    setResult(null);
    setError(null);
    setStarting(false);
    setLoading(true);
    try {
      const next = await currentAdapter.load(rowRef.current);
      if (generationRef.current !== generation) return;
      applyStatus(next);
    } catch {
      if (generationRef.current !== generation) return;
      setError(LOAD_FAILED_MESSAGE);
    } finally {
      if (generationRef.current === generation) setLoading(false);
    }
  }, [applyStatus]);

  // 처음 그릴 때(그리고 다른 업체로 바뀔 때) 상태를 읽는다.
  useEffect(() => {
    if (!enabled) return;
    void loadStatus();
    return () => {
      generationRef.current += 1; // 닫히거나 업체가 바뀌면 늦게 오는 응답을 버린다.
    };
  }, [enabled, rowKey, loadStatus]);

  // 체크리스트 저장 이벤트 수신 시 상태를 다시 읽어 「체크리스트 변경 — 리포트 재생성 필요」 안내를 즉시 반영한다(NO.1051 §7-6).
  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const onChecklistSaved = () => {
      if (wasRunningRef.current || startingRef.current) return;
      void loadStatus();
    };
    window.addEventListener("wedly:checklist-saved", onChecklistSaved);
    return () => window.removeEventListener("wedly:checklist-saved", onChecklistSaved);
  }, [enabled, loadStatus]);

  // 진행 중이면 5초마다 다시 읽는다. 앞 요청이 끝나기 전에는 새 요청을 내지 않는다.
  const isRunning = enabled && status?.running != null;
  useEffect(() => {
    if (!isRunning) return;
    const generation = generationRef.current;
    let inFlight = false;
    const timer = setInterval(() => {
      const currentAdapter = adapterRef.current;
      if (inFlight || !currentAdapter) return;
      inFlight = true;
      currentAdapter
        .load(rowRef.current)
        .then((next) => {
          if (generationRef.current === generation) applyStatus(next);
        })
        .catch(() => {
          // 한 번 못 읽어도 다음 간격에 다시 읽는다.
        })
        .finally(() => {
          inFlight = false;
        });
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [isRunning, rowKey, applyStatus]);

  if (!enabled) return null;

  const hasLimit = status != null && status.limit > 0;
  const locked =
    loading || starting || status == null || status.running != null || (hasLimit && status.remaining <= 0) || status.disabledReason != null;

  const handleStart = async () => {
    const currentAdapter = adapterRef.current;
    if (!currentAdapter || locked || startingRef.current) return;
    startingRef.current = true;
    const generation = generationRef.current;
    setStarting(true);
    setError(null);
    setResult(null);
    try {
      const res = await currentAdapter.start(rowRef.current);
      if (generationRef.current !== generation) return;
      if (res.ok) {
        applyStatus(res.status);
      } else {
        setError(res.message);
        if (res.status) applyStatus(res.status);
      }
    } catch {
      if (generationRef.current !== generation) return;
      setError(START_FAILED_MESSAGE);
    } finally {
      if (generationRef.current === generation) {
        startingRef.current = false;
        setStarting(false);
      }
    }
  };

  const running = status?.running ?? null;
  let runningText: string | null = null;
  if (running) {
    const startedMs = Date.parse(running.startedAt);
    const minutes = Number.isFinite(startedMs) ? Math.max(0, Math.floor((nowMs - startedMs) / 60000)) : null;
    runningText = minutes == null ? running.phaseLabel : `${running.phaseLabel} — ${minutes === 0 ? "방금 시작" : `${minutes}분 지남`}`;
  }
  const limitReached = hasLimit && status.running == null && status.remaining <= 0;

  return {
    status,
    loading,
    starting,
    error,
    result,
    showLogs,
    setShowLogs,
    locked,
    running,
    runningText,
    limitReached,
    loadStatus,
    handleStart,
  };
}

export function ReportRegenActionButton({ state }: { state: ReportRegenerateState }) {
  const busy = state.loading || state.starting || state.running != null;
  return (
    <button
      type="button"
      onClick={() => void state.handleStart()}
      disabled={state.locked}
      aria-busy={busy}
      className="inline-flex w-fit items-center gap-1.5 h-8 px-3 rounded-lg border border-wedly-accent/50 bg-white hover:border-wedly-accent hover:bg-wedly-bg-blue/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-wedly-accent focus-visible:ring-offset-1 transition-colors duration-150 text-[12.5px] text-wedly-accent-ink font-medium disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:border-wedly-accent/50 disabled:hover:bg-white"
    >
      <svg
        width="13"
        height="13"
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={state.starting || state.running != null ? "animate-spin" : ""}
      >
        <path
          d="M13.25 8a5.25 5.25 0 1 1-1.3-3.46M13.25 2.75v2.75H10.5"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      리포트 최신 버전으로 재생성
    </button>
  );
}

export function ReportRegenMeta({ state }: { state: ReportRegenerateState }) {
  const { status, loading, showLogs, setShowLogs } = state;
  // 막힌 까닭이 있으면 남은 횟수를 빼고 까닭만 보인다 — 「2/2」가 함께 있으면 쓸 수 있는 것처럼 읽힌다.
  // 단추 잠금(locked)과 같은 판정(!= null)이라 빈 글자 까닭으로 잠겨도 횟수가 남지 않는다.
  const showRemaining = status != null && status.limit > 0 && status.disabledReason == null;
  const showLogsToggle = status != null;
  if (!showRemaining && !loading && !showLogsToggle) return null;

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]">
      {showRemaining ? (
        <span className="text-wedly-t2 tabular-nums">오늘 남은 횟수 {status.remaining}/{status.limit}</span>
      ) : loading ? (
        <span className="text-wedly-muted">불러오는 중…</span>
      ) : null}
      {showRemaining && showLogsToggle && <span aria-hidden className="text-wedly-bd">·</span>}
      {showLogsToggle && (
        <button
          type="button"
          onClick={() => setShowLogs((v) => !v)}
          aria-expanded={showLogs}
          className="inline-flex items-center gap-0.5 text-wedly-t2 hover:text-wedly-accent-ink font-medium hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-wedly-accent rounded transition-colors duration-150"
        >
          기록 보기
          <svg
            width="12"
            height="12"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
            className={`transition-transform duration-150 ${showLogs ? "rotate-180" : ""}`}
          >
            <path d="M4.5 6.5 8 10l3.5-3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
    </div>
  );
}

export function ReportRegenFeedback({ state }: { state: ReportRegenerateState }) {
  const { status, loading, running, runningText, limitReached, error, result, showLogs, loadStatus } = state;
  const checklistChanged = status?.checklistChanged === true && running == null;
  // 성공했어도 읽지 못한 서류가 있으면 앱이 reason 에 적어 준다 — 창을 다시 열어도 보이게 마지막 기록에서 읽는다.
  // 세금 체납으로 만들지 않은 업체도 마찬가지다 — 확인하고 요청할 일이 남아 있어 창을 열 때부터 보인다(방금 끝나 빨간 상자로 보이는 동안은 빼고).
  const last = running == null ? status?.last : null;
  const lastNotice =
    last?.status === "success" || (last?.status === "failed" && result == null && last.reason?.startsWith(TAX_STOP_PREFIX))
      ? last.reason
      : null;
  const hasAny =
    checklistChanged ||
    Boolean(runningText) ||
    Boolean(limitReached && status) ||
    Boolean(status?.disabledReason) ||
    Boolean(error) ||
    Boolean(result) ||
    Boolean(lastNotice) ||
    Boolean(status && showLogs);
  if (!hasAny) return null;

  return (
    <div className="flex flex-col gap-1.5">
      {checklistChanged && (
        <div role="status" className="rounded-lg border border-wedly-gold bg-wedly-bg-yellow px-3 py-2 text-[12px] font-medium text-wedly-gold-ink">
          체크리스트 변경 — 리포트 재생성 필요
        </div>
      )}
      {runningText && (
        <span role="status" aria-live="polite" className="text-[12px] text-wedly-t2">{runningText}</span>
      )}
      {limitReached && status && (
        <span className="text-[12px] text-wedly-muted">오늘 {status.limit}회 모두 사용 · 내일 다시 가능</span>
      )}
      {status?.disabledReason && (
        <span className="text-[12px] text-wedly-muted">{status.disabledReason}</span>
      )}

      {error && (
        <div role="alert" className="rounded-lg border border-wedly-bd-red bg-wedly-bg-red px-3 py-2 text-[12px] text-wedly-red-ink">
          <span>{error}</span>
          {status == null && !loading && (
            <button type="button" onClick={() => void loadStatus()} className="ml-2 font-medium underline">다시 읽기</button>
          )}
        </div>
      )}
      {result?.kind === "failed" && (
        <div role="alert" className="rounded-lg border border-wedly-bd-red bg-wedly-bg-red px-3 py-2 text-[12px] text-wedly-red-ink">
          {result.reason ? `다시 만들지 못했습니다 — ${result.reason}` : "다시 만들지 못했습니다"}
        </div>
      )}
      {result?.kind === "success" && (
        <div role="status" className="rounded-lg border border-wedly-bd-green bg-wedly-bg-green px-3 py-2 text-[12px] text-wedly-green-ink">
          최신 리포트를 붙였습니다
        </div>
      )}
      {lastNotice && (
        <div role="status" className="break-words rounded-lg border border-wedly-gold bg-wedly-bg-yellow px-3 py-2 text-[12px] text-wedly-gold-ink">
          {lastNotice}
        </div>
      )}

      {status && showLogs && (
        status.logs.length === 0 ? (
          <span className="text-[12px] text-wedly-muted">아직 기록이 없습니다</span>
        ) : (
          <ul className="flex flex-col divide-y divide-wedly-bd/40 rounded-lg border border-wedly-bd/60 bg-white px-3 py-1.5">
            {status.logs.map((log) => (
              <li
                key={log.id}
                className={`py-1 text-[12px] tabular-nums ${log.status === "failed" ? "text-wedly-red-ink" : "text-wedly-t2"}`}
              >
                {logLine(log)}
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}

export default function ReportRegenerateControl({
  row,
  adapter,
  onSaved,
}: {
  row: Record<string, unknown>;
  adapter: ReportRegenerateAdapter;
  onSaved?: () => void;
}) {
  const state = useReportRegenerate({ row, adapter, onSaved });
  if (!state) return null;

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <ReportRegenActionButton state={state} />
        <ReportRegenMeta state={state} />
      </div>
      <ReportRegenFeedback state={state} />
    </div>
  );
}
